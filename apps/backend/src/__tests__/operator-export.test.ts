import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import {
  shops,
  shopSlugs,
  categories,
  shopCategories,
  shopHeadquarters,
  shopGeoCities,
  shopGeoRegions,
  operatorAccess,
  operatorProfiles,
  operatorMail,
  operatorHistory,
  operatorBounces,
} from "../db/schema.js";
import { operatorEditorRoutes } from "../routes/operator-editor.js";
import { digest } from "../services/operator-access.js";
import { operatorMessage } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../config/env.js", () => ({
  env: { NODE_ENV: "test", FRONTEND_URL: "https://site.test", IP_HASH_SALT: "fixture" },
}));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({ operatorMessage: vi.fn() }));
vi.mock("../services/operator-logo.js", () => ({ compactLogo: vi.fn() }));
let fixture: DatabaseSync;
const token = "c".repeat(64);
const now = "2026-01-02T03:04:05";
const contact = "owner@shop.test";
const request = (id = 1, session = token, origin = "https://site.test", body: unknown = {}) =>
  operatorEditorRoutes.request("/" + id + "/export", {
    method: "POST",
    headers: {
      origin,
      cookie: "operator_session_" + id + "=" + session,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  fixture = new DatabaseSync(":memory:");
  for (const t of [
    shops,
    shopSlugs,
    categories,
    shopCategories,
    shopHeadquarters,
    shopGeoCities,
    shopGeoRegions,
    operatorAccess,
    operatorProfiles,
    operatorMail,
    operatorHistory,
    operatorBounces,
  ]) {
    fixture.exec(
      "create table " +
        getTableName(t) +
        " (" +
        Object.values(getTableColumns(t))
          .map((c) => '"' + c.name + '"')
          .join(",") +
        ")",
    );
  }
  fixture.exec(`
 insert into shops(id,name,url,region,shipping,pickup,description,contact_email,visibility,is_active,created_at,updated_at,like_count,social_media,payment_methods,shop_check_notes,rejection_token,review_data)
 values (1,'One','https://shop.test','["AT"]','Post','Self','Text','owner@shop.test','public',1,'${now}','${now}',2,'[]','[]','{"brandsOrProducts":["Tea"],"focus":["private"]}','private','{"apiKey":"private"}'),
 (2,'private','https://shop.test','[]','','','','other@shop.test','public',1,'${now}','${now}',1,'[]','[]',null,null,null);
 insert into shop_slugs(shop_id,slug) values(1,'one'),(2,'private');
 insert into categories(id,name,slug) values(8,'Tea','tea'),(9,'private','private');
 insert into shop_categories(shop_id,category_id) values(1,8),(2,9);
 insert into shop_headquarters(shop_id,country_code,street,notes) values(1,'AT','Weg 1','private');
 insert into operator_profiles(shop_id,logo) values(1,'data:image/webp;base64,UklGRgAAAABXRUJQ');
 `);
  fixture
    .prepare(
      "insert into operator_access(shop_id,kind,digest,binding,expires_at) values(1,'session',?,?,?)",
    )
    .run(digest(token), digest(JSON.stringify([1, contact, null])), "2099-01-01T00:00:00");
  const proxy = drizzle(async (sql, params) => {
    if (!sql.startsWith("select ")) throw new Error("Export must be read only");
    const stmt = fixture.prepare(sql.replace(/ for update$/, "").replace(/\$\d+/g, "?"));
    stmt.setReturnArrays(true);
    return { rows: stmt.all(...params) };
  });
  Object.assign(db, { transaction: (work: (tx: typeof proxy) => Promise<unknown>) => work(proxy) });
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  fixture.close();
  vi.unstubAllGlobals();
});
it("exports only stored shop data, including an offline logo and empty history", async () => {
  const res = await request();
  expect(res.status).toBe(200);
  expect(operatorMessage).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(res.headers.get("cache-control")).toContain("no-store");
  const { data } = await res.json();
  expect(data).toMatchObject({
    exportedAt: expect.any(String),
    shop: {
      id: 1,
      name: "One",
      slug: "one",
      contactEmail: contact,
      categories: [{ id: 8, name: "Tea", slug: "tea" }],
      headquarters: { countryCode: "AT", street: "Weg 1" },
      brandsOrProducts: ["Tea"],
      logo: "data:image/webp;base64,UklGRgAAAABXRUJQ",
    },
    history: [],
  });
  expect(JSON.stringify(data)).not.toMatch(/private|other@|digest|token|binding|revision/i);
});
it.each(["missing", "expired", "revoked", "cross-shop", "changed", "inactive", "foreign-origin"])(
  "denies %s without disclosure",
  async (mode) => {
    if (mode === "expired") fixture.exec("update operator_access set expires_at='2000-01-01'");
    if (mode === "revoked") fixture.exec("delete from operator_access");
    if (mode === "changed") fixture.exec("update shops set contact_email='changed@shop.test'");
    if (mode === "inactive") fixture.exec("update shops set is_active=0");
    const res = await request(
      mode === "cross-shop" ? 2 : 1,
      mode === "missing" ? "" : token,
      mode === "foreign-origin" ? "https://other.test" : undefined,
    );
    expect(res.status).toBe(mode === "foreign-origin" ? 403 : 401);
    expect(await res.json()).toEqual({
      error: { code: expect.any(String), message: expect.any(String), errorId: expect.any(String) },
    });
  },
);
it("requires a POST with an empty object", async () => {
  expect((await operatorEditorRoutes.request("/1/export")).status).toBe(404);
  expect((await request(1, token, undefined, { shopId: 2 })).status).toBe(422);
});
it("orders and deduplicates own events without raw diagnostics or third-party secrets", async () => {
  fixture.exec(`
 insert into operator_history(id,shop_id,created_at,changes) values
 (1,1,'2026-01-03T00:00:00','{"name":{"before":"Old","after":"One"},"contactEmail":{"before":"private@shop.test","after":"owner@shop.test"},"notes":{"before":"private","after":"private"}}'),
 (2,2,'2026-01-04T00:00:00','{"name":{"before":"private","after":"private"}}');
 update operator_history set actor='operator';
 insert into operator_history(id,shop_id,created_at,changes,actor) values
 (3,1,'2026-01-03T00:00:00','{"name":{"before":"Old","after":"One"},"contactEmail":{"before":"private@shop.test","after":"owner@shop.test"},"notes":{"before":"private","after":"private"}}','editorial');
 insert into operator_mail(id,shop_id,kind,outcome,created_at,recipient_digest) values
 (3,1,'approval','accepted','2026-01-01T00:00:00','private'),
 (4,1,'approval','accepted','2026-01-01T00:00:00','private'),
 (5,2,'code','failed','2026-01-01T00:00:00',null);
 insert into operator_bounces(shop_id,event_key,occurred_at,type,reason) values
 (1,'private','2026-01-02T00:00:00Z','hard','550 User unknown private@shop.test'),
 (2,'other','2026-01-01T00:00:00Z','soft','private');
 `);
  const res = await request();
  expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(data.history).toMatchObject([
    { type: "mail", at: "2026-01-01T00:00:00.000Z", kind: "approval", outcome: "accepted" },
    {
      type: "bounce",
      at: "2026-01-02T00:00:00.000Z",
      bounceType: "hard",
      reason: "550 User unknown",
    },
    {
      type: "edit",
      at: "2026-01-03T00:00:00.000Z",
      role: "operator",
      changes: expect.arrayContaining([{ field: "name", before: "Old", after: "One" }]),
    },
    {
      type: "edit",
      at: "2026-01-03T00:00:00.000Z",
      role: "editorial",
      changes: expect.arrayContaining([{ field: "name", before: "Old", after: "One" }]),
    },
  ]);
  expect(JSON.stringify(data)).not.toMatch(/private|other@|digest|token|binding|revision/i);
});
it("removes nested legacy data and secrets in URL paths and queries", async () => {
  fixture.exec(`
    update shops set payment_methods='["paypal",{"notes":"private"}]',
      logo_background_color='private', og_image='https://cdn.test/private%40shop.test',
      url='https://shop.test/store?token=private',description='see private@shop.test' where id=1;
  `);
  const { data } = await (await request()).json();
  expect(data.shop).toMatchObject({
    paymentMethods: ["paypal"],
    logoBackgroundColor: null,
    ogImage: null,
    url: "https://shop.test/store",
  });
  expect(JSON.stringify(data)).not.toContain("private");
});

it("keeps contact field changes private even without a recorded dashboard handover", async () => {
  const links = (suffix: string) => [
    { platform: "whatsapp", url: "https://wa.me/000000" + suffix },
  ];
  fixture.prepare("update shops set social_media=? where id=1").run(JSON.stringify(links("03")));
  fixture
    .prepare("insert into operator_history(id,shop_id,created_at,changes) values (1,1,?,?)")
    .run(
      now,
      JSON.stringify({
        socialMedia: { before: links("01"), after: links("02") },
        headquarters: {
          before: { street: "Earlier 1", city: "Oldtown" },
          after: { street: "Earlier 2", city: "Oldtown" },
        },
      }),
    );
  const { data } = await (await request()).json();
  expect(data.shop).toMatchObject({ headquarters: { street: "Weg 1" }, socialMedia: links("03") });
  expect(data.history).toMatchObject([
    {
      type: "edit",
      changes: [
        { field: "socialMedia", before: null, after: null },
        { field: "headquarters", before: null, after: null },
      ],
    },
  ]);
});
