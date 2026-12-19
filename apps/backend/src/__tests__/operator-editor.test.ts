import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import { shops, type OperatorDiff } from "../db/schema.js";
import { geocode } from "../lib/geocoding.js";
import { operatorEditorRoutes } from "../routes/operator-editor.js";
import { confirmContact, digest } from "../services/operator-access.js";
import { readOperatorEditor, saveOperatorEditor } from "../services/operator-editor.js";
import { compactLogo } from "../services/operator-logo.js";
import { operatorMessage } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../services/domain-alert-rules.js", () => ({ findMatchingDomainAlertRule: vi.fn() }));
vi.mock("../services/operator-mail.js", () => ({ operatorMessage: vi.fn(async () => "preview") }));
vi.mock("../services/operator-logo.js", () => ({
  compactLogo: vi.fn(async (source) => (source ? "data:image/webp;base64,private" : null)),
}));
vi.mock("../lib/geocoding.js", () => ({ geocode: vi.fn() }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
const fixture = () => ({
  shop: {
    id: 1,
    name: "Shop",
    url: "https://shop.test",
    contactEmail: "old@shop.test",
    visibility: "public",
    isActive: true,
    updatedAt: "2026-01-01T00:00:00",
    region: ["AT"],
    shipping: "",
    description: "",
    paymentMethods: [],
    socialMedia: [],
    ogImage: "original",
    reviewData: { secret: "private" },
    shopCheckNotes: { focus: ["Focus"], companyPresentation: "Info" },
  },
  ids: [1],
  logo: null as null | string,
  hq: [] as unknown[][],
  history: [] as OperatorDiff[],
  pending: null as null | { digest: string; binding: string; nextEmail: string; expiresAt: string },
});
let state = fixture();
const buckets = new Map<string, number>();
let failHistory = false;
const addressWrite = vi.fn();
const session = "a".repeat(64);
const read = () => readOperatorEditor(1, session);
const save = (revision: string, fields: object) =>
  saveOperatorEditor(1, session, { revision, ...fields });
const address = {
  street: "Weg 5",
  postalCode: "1010",
  city: "Wien",
  state: "Wien",
  countryCode: "AT",
};
const columns = Object.keys(getTableColumns(shops));
const row = () =>
  columns.map((key) =>
    key === "updatedAt"
      ? state.shop.updatedAt.replace(/Z$/, "")
      : (Reflect.get(state.shop, key) ?? null),
  );

// Drizzle generates the real statements, with only the in-memory rows below
// available to them. Serialize transactions and discard all writes on error.
const mock = drizzle(async (q, p) => {
  if (q.includes('from "shop_deletions"'))
    return { rows: p[0] === "blocked.test/path" ? [["removed"]] : [] };
  if (q.endsWith("for update")) return { rows: [row()] };
  if (q.startsWith('insert into "rate_limit_entries"')) {
    const count = buckets.get(p[0]) ?? 0;
    if (count >= p.at(-1)) return { rows: [] };
    buckets.set(p[0], count + 1);
    return { rows: [[p[0]]] };
  }
  if (q.startsWith('delete from "operator_passkey')) return { rows: [] };
  if (q.startsWith('delete from "operator_access"')) {
    if (!p[2] || p[2] === state.pending?.digest) state.pending = null;
    return { rows: [] };
  }
  if (q.includes('from "operator_access"')) {
    if (p[1] === "session") return { rows: [["fixture"]] };
    const row = state.pending;
    if (!row || row.expiresAt <= p.at(-1)) return { rows: [] };
    if (q.startsWith('select "binding", "next_email"'))
      return { rows: [[row.binding, row.nextEmail]] };
    return {
      rows:
        row.digest === p[2]
          ? [[row.digest, 1, "contact", row.binding, row.nextEmail, 0, row.expiresAt]]
          : [],
    };
  }
  if (q.includes('from "shop_slugs"')) return { rows: [["canonical"]] };
  if (q.includes('from "operator_profiles"')) return { rows: [[state.logo]] };
  if (q.startsWith('insert into "operator_profiles"')) state.logo = p[1];
  else if (q.startsWith("select") && q.includes('from "shop_categories"'))
    return { rows: state.ids.map((id) => [id]) };
  else if (q.includes('from "shop_headquarters"')) return { rows: state.hq };
  else if (q.includes('from "categories"'))
    return { rows: p.filter((id) => id <= 2).map((id) => [id]) };
  else if (q.startsWith('insert into "shop_categories"'))
    state.ids = p.filter((_, i) => i % 2 === 1);
  else if (q.startsWith('delete from "shop_categories"')) state.ids = [];
  else if (q.includes('from "shop_geo_')) return { rows: [[1]] };
  else if (q.startsWith('insert into "shop_headquarters"')) {
    addressWrite(q, p.slice(4, 8));
    state.hq = [[1, ...p.slice(4, 8), p[1], "Wien", "Wien"]];
  } else if (q.startsWith("select pg_advisory") || q.includes('from "submissions"'))
    return { rows: [] };
  else if (q.includes('from "shops"')) return { rows: [["https://www.taken.test/path"]] };
  else if (q.startsWith('insert into "operator_access"'))
    state.pending = { digest: p[0], binding: p[3], nextEmail: p[4], expiresAt: p[5] };
  else if (q.startsWith('update "shops"')) {
    for (const [, column, n] of q.matchAll(/"(\w+)" = \$(\d+)/g)) {
      const key = columns.find((k) => Reflect.get(shops, k).name === column)!;
      const value = p[Number(n) - 1];
      Reflect.set(
        state.shop,
        key,
        Reflect.get(shops, key).dataType === "json" ? JSON.parse(value) : value,
      );
    }
    return { rows: [row()] };
  } else if (q.startsWith('insert into "operator_history"')) {
    if (failHistory) throw Error("history failed");
    state.history.push(JSON.parse(p[1]));
  } else throw Error(q);
  return { rows: [] };
});
beforeEach(() => {
  state = fixture();
  failHistory = false;
  buckets.clear();
  vi.clearAllMocks();
  vi.mocked(geocode).mockResolvedValue({
    latitude: 48,
    longitude: 16,
    source: "Fixture",
    displayName: "Wien",
  });
  let tail = Promise.resolve();
  Object.assign(db, {
    insert: mock.insert.bind(mock),
    transaction: (work: (tx: typeof mock) => Promise<unknown>) => {
      const result = tail.then(async () => {
        const previous = structuredClone(state);
        try {
          return await work(mock);
        } catch (error) {
          state = previous;
          throw error;
        }
      });
      tail = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  });
});
it("publishes only normalized fields, stages contact and keeps editorial values and the canonical path", async () => {
  const initial = await read();
  expect(initial).not.toHaveProperty("reviewData");
  expect(initial).not.toHaveProperty("shopCheckNotes");
  const data = await save(initial.revision, {
    name: " Neu ",
    url: "https://new.test",
    categoryIds: [2, 2],
    headquarters: address,
    contactEmail: "new@shop.test",
    shipping: " Paket ",
    region: ["DE"],
    paymentMethods: ["paypal"],
    socialMedia: [{ platform: "instagram", url: "@shop" }],
    brandsOrProducts: [" Marke "],
    description: "Text",
    logo: "https://images.test/a.png",
  });
  expect(data).toMatchObject({
    name: "Neu",
    slug: "canonical",
    ogImage: "original",
    categoryIds: [2],
    headquarters: address,
    contactEmail: "old@shop.test",
    contactPending: true,
    shipping: "Paket",
    region: ["DE"],
    paymentMethods: ["paypal"],
    socialMedia: [{ platform: "instagram", url: "https://instagram.com/shop" }],
    brandsOrProducts: ["Marke"],
    description: "Text",
  });
  expect(addressWrite).toHaveBeenCalledWith(
    expect.stringContaining('on conflict ("shop_id") do update'),
    ["Weg 5", "1010", 48, 16],
  );
  expect(addressWrite.mock.calls[0][0]).not.toContain('"notes" =');
  expect(geocode).toHaveBeenCalledWith("Weg 5, 1010, Wien, Wien", "AT");
  expect(state.shop.shopCheckNotes).toMatchObject(fixture().shop.shopCheckNotes);
  expect(state.shop.reviewData).toEqual(fixture().shop.reviewData);
  expect(state.history).toHaveLength(1);
  expect(state.history[0].name).toEqual({ before: "Shop", after: "Neu" });
  expect(state.history[0].logo.after).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(state.history)).not.toMatch(/private|contactEmail|images.test|base64/);
  expect(operatorMessage).toHaveBeenCalledWith(
    expect.objectContaining({ id: 1 }),
    "new@shop.test",
    "confirm",
    { token: expect.any(String) },
  );
  expect((await read()).revision).toBe(data.revision);
  await save(data.revision, {
    logo: null,
    brandsOrProducts: [],
    socialMedia: [],
    paymentMethods: [],
    categoryIds: [],
  });
  expect(await read()).toMatchObject({
    logo: null,
    ogImage: "original",
    brandsOrProducts: [],
    socialMedia: [],
    paymentMethods: [],
    categoryIds: [],
  });
});
it.each([
  { needsReview: true },
  { visibility: "deleted" },
  { ogImage: "x" },
  { shopCheckNotes: {} },
  { slug: "x" },
  { headquarters: { ...address, latitude: 1 } },
  { headquarters: { ...address, street: "Weg" } },
  { url: "javascript:alert(1)" },
  { url: "https://user:pass@shop.test" },
  { url: "https://127.0.0.1" },
  { socialMedia: [{ platform: "website", url: "https://localhost" }] },
  { categoryIds: [99] },
  { region: ["XX"] },
  { paymentMethods: ["unknown"] },
  { description: "x".repeat(5001) },
  { contactEmail: "bad" },
])("rejects protected or invalid input %#", async (fields) => {
  await expect(save((await read()).revision, fields)).rejects.toMatchObject({ status: 422 });
  expect(state).toEqual(fixture());
});
it("rejects a conflicting registered domain", async () => {
  await expect(
    save((await read()).revision, { url: "https://new.taken.test" }),
  ).rejects.toMatchObject({ status: 409 });
  expect(state).toEqual(fixture());
});
it("does not write or dispatch on geocoding failure", async () => {
  vi.mocked(geocode).mockResolvedValueOnce(null);
  await expect(
    save((await read()).revision, {
      headquarters: address,
      name: "Other",
      contactEmail: "new@shop.test",
    }),
  ).rejects.toMatchObject({ code: "GEOCODING_FAILED" });
  expect(state).toEqual(fixture());
  expect(operatorMessage).not.toHaveBeenCalled();
});
it("rolls back related records when history persistence fails", async () => {
  failHistory = true;
  await expect(
    save((await read()).revision, {
      name: "Other",
      contactEmail: "new@shop.test",
      logo: "upload",
      categoryIds: [2],
    }),
  ).rejects.toThrow(/operator_history/);
  expect(state).toEqual(fixture());
  expect(operatorMessage).not.toHaveBeenCalled();
});
it("skips normalized no-ops", async () => {
  const { revision } = await read();
  await save(revision, {
    name: " Shop ",
    categoryIds: [1, 1],
    logo: null,
    contactEmail: "OLD@shop.test",
  });
  expect(state).toEqual(fixture());
  expect(compactLogo).not.toHaveBeenCalled();
});
it("rejects a stale concurrent writer", async () => {
  const { revision } = await read();
  const results = await Promise.allSettled(["One", "Two"].map((name) => save(revision, { name })));
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  expect(results).toContainEqual(
    expect.objectContaining({ reason: expect.objectContaining({ code: "OPERATOR_STALE" }) }),
  );
  expect(state.history).toHaveLength(1);
});
const app = new Hono().route("/api/v1/operator", operatorEditorRoutes);
it.each([
  [null, "US"],
  ["AT", "JP"],
  ["US", "CA"],
  ["DE", "EU"],
  [null, "ZZ"],
] as const)(
  "rejects an unsupported country change from %s to %s before geocoding",
  async (previous, countryCode) => {
    if (previous) state.hq = [[1, "Weg 5", "1010", 48, 16, previous, "Wien", "Wien"]];
    const before = structuredClone(state);
    const response = await app.request("/api/v1/operator/1", {
      method: "POST",
      headers: { cookie: "operator_session_1=" + session, origin: "http://localhost:3000" },
      body: JSON.stringify({
        revision: (await read()).revision,
        headquarters: { ...address, countryCode },
      }),
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      error: { code: "OPERATOR_INVALID", errorId: expect.any(String) },
    });
    expect(geocode).not.toHaveBeenCalled();
    expect(buckets.has("operator:editor:geo:shop:1")).toBe(false);
    expect(state).toEqual(before);
  },
);
it.each(["US", "ZZ"])(
  "preserves a stored country %s when editing the street and allows switching to a listed country",
  async (countryCode) => {
    state.hq = [[1, "Weg 4", "1010", 48, 16, countryCode, "Wien", "Wien"]];
    const saved = await save((await read()).revision, {
      headquarters: { ...address, countryCode },
    });
    expect(geocode).toHaveBeenCalledWith("Weg 5, 1010, Wien, Wien", countryCode);
    expect(saved.headquarters).toEqual({ ...address, countryCode });
    const changed = await save(saved.revision, {
      headquarters: { ...address, countryCode: "tr" },
      region: ["EU", "WORLD"],
    });
    expect(changed.headquarters?.countryCode).toBe("TR");
    expect(changed.region).toEqual(["EU", "WORLD"]);
  },
);
it("requires a scoped session, checks origin and never caches editor data", async () => {
  const path = "/api/v1/operator/1";
  expect((await app.request(path)).status).toBe(401);
  const headers = { cookie: "operator_session_1=" + session, origin: "http://localhost:3000" };
  const response = await app.request(path, { headers });
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { data } = await response.json();
  const body = JSON.stringify({ revision: data.revision, name: "Changed" });
  expect(
    (
      await app.request(path, {
        method: "POST",
        headers: { ...headers, origin: "https://other.test" },
        body,
      })
    ).status,
  ).toBe(403);
  const saved = await app.request(path, { method: "POST", headers, body });
  expect(await saved.json()).toMatchObject({ data: { name: "Changed", contactPending: false } });
  const stale = await app.request(path, { method: "POST", headers, body });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({
    error: { code: "OPERATOR_STALE", errorId: expect.any(String) },
  });
});
it("reports post-commit delivery failure without leaking the token or reverting edits", async () => {
  vi.mocked(operatorMessage).mockResolvedValueOnce("failed");
  const data = await save((await read()).revision, {
    name: "Saved",
    contactEmail: "new@shop.test",
  });
  expect(data).toMatchObject({
    name: "Saved",
    contactPending: false,
    contactError: { code: "OPERATOR_MAIL_FAILED", errorId: expect.any(String) },
  });
  expect(data).not.toHaveProperty("token");
  expect(state.pending).toBeNull();
  expect(state.history).toEqual([{ name: { before: "Shop", after: "Saved" } }]);
});
it("blocks editor reads for inactive public shops", async () => {
  state.shop.isActive = false;
  await expect(read()).rejects.toMatchObject({ status: 401 });
});
it.each([{ isActive: false }, { visibility: "onhold" }])(
  "rechecks session authority after external work with %j",
  async (change) => {
    vi.mocked(compactLogo).mockImplementationOnce(async () => {
      Object.assign(state.shop, change);
      return "new image";
    });
    await expect(
      save((await read()).revision, { logo: "upload", name: "Other" }),
    ).rejects.toMatchObject({ status: 401 });
    expect(state.history).toEqual([]);
    expect(state.shop.name).toBe("Shop");
  },
);
it("does not commit or log an attempted credential in a public link", async () => {
  await expect(
    save((await read()).revision, { url: "https://shop.test/?token=private" }),
  ).rejects.toMatchObject({ status: 422 });
  expect(state).toEqual(fixture());
});
it("checks normalized hostnames before allowing a change of domain", async () => {
  await expect(
    save((await read()).revision, { url: "https://%74aken.test" }),
  ).rejects.toMatchObject({ status: 409 });
});

const preview = (
  body: unknown,
  cookie = "operator_session_1=" + session,
  origin = "http://localhost:3000",
  ip = "192.0.2.1",
) =>
  app.request("/api/v1/operator/1/logo-preview", {
    method: "POST",
    headers: {
      cookie,
      origin,
      "x-forwarded-for": ip,
      "x-real-ip": ip,
      "cf-connecting-ip": ip,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
it("previews a compact logo without publishing or caching it", async () => {
  const source = "https://images.test/example.png";
  const res = await preview({ source });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ data: { logo: "data:image/webp;base64,private" } });
  expect(compactLogo).toHaveBeenCalledWith(source);
  expect(state).toEqual(fixture());
});
it("denies logo previews without a matching session, trusted origin and valid body", async () => {
  const body = { source: "https://images.test/example.png" };
  expect((await preview(body, "operator_session_2=" + session)).status).toBe(401);
  expect((await preview(body, undefined, "https://other.test")).status).toBe(403);
  expect((await preview({ ...body, visibility: "public" })).status).toBe(422);
  expect((await preview({ source: null })).status).toBe(422);
  expect(compactLogo).not.toHaveBeenCalled();
});
it("limits logo previews before processing another image", async () => {
  const request = () =>
    preview({ source: "https://images.test/example.png" }, undefined, undefined, "192.0.2.2");
  for (let i = 0; i < 10; i++) expect((await request()).status).toBe(200);
  const rejected = await request();
  expect(rejected.status).toBe(429);
  expect(rejected.headers.get("cache-control")).toBe("no-store");
  expect(await rejected.json()).toMatchObject({
    error: { code: "OPERATOR_RATE_LIMIT", errorId: expect.any(String) },
  });
  expect(compactLogo).toHaveBeenCalledTimes(10);
});
it("keeps an uncertain confirmation valid through GET and unrelated saves until confirmation", async () => {
  vi.mocked(operatorMessage).mockResolvedValueOnce("unknown");
  const saved = await save((await read()).revision, { contactEmail: "new@shop.test" });
  expect(saved).toMatchObject({
    contactPending: true,
    contactError: { code: "OPERATOR_MAIL_UNKNOWN", errorId: expect.any(String) },
  });
  const token = vi.mocked(operatorMessage).mock.calls[0][3]!.token;
  expect(await read()).toMatchObject({ contactPending: true, contactEmail: "old@shop.test" });
  expect(await save(saved.revision, { name: "Other" })).toMatchObject({ contactPending: true });
  expect(operatorMessage).toHaveBeenCalledTimes(1);
  await confirmContact(1, token);
  expect(state.pending).toBeNull();
  expect(state.shop.contactEmail).toBe("new@shop.test");
  expect(await read()).toMatchObject({ contactPending: false });
});
it("excludes expired or invalidated contact requests", async () => {
  await save((await read()).revision, { contactEmail: "new@shop.test" });
  state.shop.contactEmail = "changed@shop.test";
  expect(await read()).toMatchObject({ contactPending: false });
  state.shop.contactEmail = "old@shop.test";
  state.pending!.expiresAt = "2000-01-01";
  expect(await read()).toMatchObject({ contactPending: false });
});
it("preserves a newer confirmation when an earlier delivery fails", async () => {
  vi.mocked(operatorMessage).mockImplementationOnce(async () => {
    await save((await read()).revision, { contactEmail: "replacement@shop.test" });
    return "failed";
  });
  const result = await save((await read()).revision, { contactEmail: "first@shop.test" });
  expect(state.pending?.nextEmail).toBe("replacement@shop.test");
  expect(result).toMatchObject({ contactPending: true });
});
it.each([
  ["save:shop:1", 30, {}],
  ["geo:shop:1", 10, { headquarters: address }],
  ["logo:shop:1", 10, { logo: "upload" }],
  ["confirm:shop:1", 3, { contactEmail: "new@shop.test" }],
  ["confirm:recipient:" + digest("new@shop.test"), 3, { contactEmail: "NEW@shop.test" }],
] as const)("limits %s before the operation", async (key, max, fields) => {
  buckets.set("operator:editor:" + key, max);
  await expect(save((await read()).revision, fields)).rejects.toMatchObject({
    status: 429,
    code: "OPERATOR_RATE_LIMIT",
  });
  expect(geocode).not.toHaveBeenCalled();
  expect(compactLogo).not.toHaveBeenCalled();
  expect(operatorMessage).not.toHaveBeenCalled();
  expect(state).toEqual(fixture());
  expect([...buckets.keys()].join()).not.toContain("@");
});

it.each([
  "[Shop](/shop/test)",
  "- **[Shop][ziel]**\n\n[ziel]: /shop/test",
  "[Name][ref]",
  "[ref]: /ziel",
  "<https://shop.test>",
  "www.shop.test",
  "https://shop.test",
  "name@shop.test",
  "![Bild](/bild.jpg)",
  "Spalte | Wert\n--- | ---\nA | B",
  "<u>Text</u>",
  "<script>alert(1)</script>",
  "# Titel",
  "> Zitat",
  "~~entfernt~~",
  "`Code`",
  "    Code",
  "- [x] erledigt",
  "[[image:logo]]",
])("rejects unsupported shop description markup %# before writing", async (description) => {
  await expect(
    save((await read()).revision, { description, name: "Changed" }),
  ).rejects.toMatchObject({ status: 422, code: "OPERATOR_DESCRIPTION" });
  expect(state).toEqual(fixture());
});
it("keeps unchanged legacy descriptions and accepts basic Markdown replacements", async () => {
  const legacy = " [Link](/shop/test) ";
  state.shop.description = legacy;
  const other = await save((await read()).revision, { name: "Other", description: legacy });
  expect(other.description).toBe(legacy);
  expect(state.history[0]).not.toHaveProperty("description");
  const description =
    "**Fett** __fett__ *kursiv* _kursiv_ ++Text++\nZeile\n\n- A\n- B\n\n1. Eins\n2. Zwei";
  expect((await save(other.revision, { description })).description).toBe(description);
});
it("rejects changing the URL to a permanently deleted shop", async () => {
  await expect(
    save((await read()).revision, { url: "https://www.blocked.test/path/" }),
  ).rejects.toMatchObject({ code: "DOMAIN_CONFLICT" });
  expect(state).toEqual(fixture());
});
