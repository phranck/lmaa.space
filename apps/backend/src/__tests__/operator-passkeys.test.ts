import { PGlite } from "@electric-sql/pglite";
import { pushSchema } from "drizzle-kit/api";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { Hono } from "hono";
import { beforeAll, afterAll, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import * as schema from "../db/tables.js";
import { operatorEditorRoutes } from "../routes/operator-editor.js";
import { operatorRoutes } from "../routes/operator.js";
import { issueSession, secret } from "../services/operator-access.js";
import { operatorMessage } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({ operatorMessage: vi.fn(async () => "accepted") }));

const pg = new PGlite();
const memory = drizzle(pg);
const origin = "http://localhost:3000";
const app = new Hono()
  .route("/api/v1/operator", operatorRoutes)
  .route("/api/v1/operator", operatorEditorRoutes);
const path = "/api/v1/operator/1/passkeys";
beforeAll(async () => {
  const plan = await pushSchema(schema, memory);
  if (plan.hasDataLoss) throw Error("Expected empty test database");
  await plan.apply();
  Object.assign(db, {
    transaction: memory.transaction.bind(memory),
    insert: memory.insert.bind(memory),
  });
  for (const id of [1, 2]) {
    await memory.insert(schema.shops).values({
      id,
      name: "Grünfaden",
      url: "https://shop" + id + ".example",
      contactEmail: "kontakt" + id + "@example.org",
    });
    await memory.insert(schema.shopSlugs).values({ shopId: id, slug: "shop" + id });
  }
}, 20000);
afterAll(() => pg.close());
const post = (body: object, cookie = "", headers: Record<string, string> = {}, url = path) =>
  app.request(url, {
    method: "POST",
    headers: { origin, cookie, ...headers },
    body: JSON.stringify(body),
  });
it("requires a fresh operator session for changes and rejects editorial or foreign requests", async () => {
  const token = secret();
  const [shop] = await memory.select().from(schema.shops).where(eq(schema.shops.id, 2));
  await db.transaction((tx) => issueSession(tx, shop, token));
  const cookie = "operator_session_2=" + token;
  const url = path.replace("/1/", "/2/");
  const register = { action: "register" };
  expect((await post(register, cookie)).status).toBe(401);
  expect((await post(register, cookie, { authorization: "Bearer " + secret() }, url)).status).toBe(
    403,
  );
  expect((await post(register, cookie, { origin: "https://example.org" }, url)).status).toBe(403);
  expect((await post(register, cookie, {}, url)).status).toBe(200);
  await memory
    .update(schema.operatorAccess)
    .set({ expiresAt: new Date(Date.now() + 20 * 60000) })
    .where(eq(schema.operatorAccess.shopId, 2));
  expect((await post({ action: "list" }, cookie, {}, url)).status).toBe(200);
  for (const body of [register, { action: "remove", keyId: 1 }])
    expect((await post(body, cookie, {}, url)).status).toBe(401);
});

// Run against the local frontend with PASSKEY_CHROME set to Chrome's executable.
// All operator requests go directly to Hono with private in-memory persistence.
it.runIf(process.env.PASSKEY_CHROME)(
  "enrolls and signs back in with Chrome WebAuthn without another email",
  async () => {
    const { default: puppeteer } = await import("puppeteer-core");
    const browser = await puppeteer.launch({
      executablePath: process.env.PASSKEY_CHROME,
      headless: true,
    });
    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1200, height: 840 });
      const cdp = await page.createCDPSession();
      await cdp.send("WebAuthn.enable");
      const device = () =>
        cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        });
      const first = await device();
      await page.setRequestInterception(true);
      let replay: Request | undefined;
      page.on("request", async (request) => {
        const url = new URL(request.url());
        if (url.origin !== origin && url.protocol !== "data:") return request.abort();
        if (url.pathname.startsWith("/api/v1/operator/")) {
          const headers = request.headers();
          headers.cookie = (await page.cookies(request.url()))
            .map((c) => c.name + "=" + c.value)
            .join("; ");
          const req = new Request(request.url(), {
            method: request.method(),
            headers,
            body: request.postData(),
          });
          if (request.postData()?.includes('"authenticate"')) replay = req.clone();
          const res = await app.request(req);
          return request.respond({
            status: res.status,
            headers: {
              ...Object.fromEntries(res.headers),
              "set-cookie": res.headers.getSetCookie(),
            },
            body: await res.text(),
          });
        }
        if (url.pathname === "/api/v1/categories")
          return request.respond({ contentType: "application/json", body: '{"data":[]}' });
        if (request.method() !== "GET") return request.abort();
        return request.continue();
      });
      page.setDefaultTimeout(7500);
      const wait = async (text: string) => {
        await page.waitForFunction((t) => document.body.innerText.includes(t), {}, text);
      };
      const click = async (text: string) => {
        await page.waitForFunction(
          (t) =>
            Array.from(document.querySelectorAll("button")).some(
              (b) => b.innerText.trim() === t && !b.disabled,
            ),
          {},
          text,
        );
        await page.evaluate(
          (t) =>
            Array.from(document.querySelectorAll("button"))
              .find((b) => b.innerText.trim() === t)
              ?.click(),
          text,
        );
      };
      const shot = async (name: string) => {
        if (!process.env.PASSKEY_PREVIEW) return;
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await page.screenshot({
          path: (process.env.PASSKEY_PREVIEW + "/" + name + ".png") as `${string}.png`,
        });
      };
      await page.goto(origin + "/edit-shop/1", { waitUntil: "domcontentloaded" });
      await wait("Mit Passkey anmelden");
      await shot("login");
      await page.evaluate(() => {
        Object.defineProperty(navigator.credentials, "get", {
          configurable: true,
          value: () => Promise.reject(new DOMException("Cancelled", "NotAllowedError")),
        });
      });
      await click("Mit Passkey anmelden");
      await wait("Anmeldung mit Passkey nicht abgeschlossen");
      await page.evaluate(() => Reflect.deleteProperty(navigator.credentials, "get"));
      const codeLogin = async () => {
        await click("Einmalcode per E-Mail anfordern");
        await page.waitForSelector('input[name="code"]');
        const code = vi.mocked(operatorMessage).mock.calls.at(-1)?.[3]?.code;
        if (!code) throw Error("No simulated email");
        await page.type('input[name="code"]', code);
        await click("Code prüfen");
        await wait("Beim nächsten Mal einfacher anmelden");
      };
      await codeLogin();
      await click("Vielleicht später");
      await click("Abmelden");
      await memory.delete(schema.rateLimitEntries);
      await memory
        .insert(schema.operatorHistory)
        .values({ shopId: 1, changes: { name: { before: "Alt", after: "Grünfaden" } } });
      await codeLogin();
      const label = 'input[placeholder="z. B. Laptop im Büro"]';
      await page.type(label, "Laptop im Büro");
      await shot("setup");
      await click("Passkey einrichten");
      await wait("Dein Passkey ist eingerichtet.");
      await click("Abmelden");
      await click("Mit Passkey anmelden");
      await wait("Zugang verwalten");
      expect(operatorMessage).toHaveBeenCalledTimes(2);
      if (!replay) throw Error("No assertion");
      const assertion = (await replay.clone().json()) as object;
      const other = path.replace("/1/", "/2/");
      const foreign = await post({ action: "login" }, "", {}, other);
      expect(
        (await post(assertion, foreign.headers.getSetCookie()[0].split(";")[0], {}, other)).status,
      ).toBe(400);
      expect((await app.request(replay)).status).toBe(400);
      await page.reload({ waitUntil: "domcontentloaded" });
      await click("Zugang verwalten");
      await wait("Laptop im Büro");
      await cdp.send("WebAuthn.removeVirtualAuthenticator", first);
      await device();
      await page.type(label, "Telefon");
      await click("Passkey hinzufügen");
      await wait("Telefon");
      await shot("manage");
      await click("Entfernen");
      await click("Entfernen bestätigen");
      await wait("Passkey entfernt.");
      const keys = await memory.select().from(schema.operatorPasskeys);
      expect(keys.map((k) => k.label)).toEqual(["Telefon"]);
      await click("Zurück zum Editor");
      await click("Abmelden");
      await click("Mit Passkey anmelden");
      await wait("Zugang verwalten");
      expect(operatorMessage).toHaveBeenCalledTimes(2);
      await click("Zugang verwalten");
      await click("Entfernen");
      await click("Entfernen bestätigen");
      await wait("Passkey entfernt.");
      await click("Zurück zum Editor");
      await click("Abmelden");
      await memory.delete(schema.rateLimitEntries);
      await codeLogin();
      await click("Vielleicht später");
      await click("Abmelden");
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(window, "PublicKeyCredential", { value: undefined });
      });
      await page.reload({ waitUntil: "domcontentloaded" });
      await wait("Code anfordern");
      expect(await page.evaluate(() => document.body.innerText)).not.toContain(
        "Mit Passkey anmelden",
      );
    } finally {
      await browser.close();
    }
  },
  55000,
);
