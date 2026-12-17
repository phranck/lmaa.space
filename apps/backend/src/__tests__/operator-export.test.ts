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
  operatorDeliveries,
  deadLinkReports,
  shopConcernReports,
  submissions,
  submissionCategories,
  submissionHeadquarters,
  reviewJobs,
  reviewEvents,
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
    operatorDeliveries,
    deadLinkReports,
    shopConcernReports,
    submissions,
    submissionCategories,
    submissionHeadquarters,
    reviewJobs,
    reviewEvents,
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
 values (1,'One','https://shop.test','["AT"]','Post','Self','Text','owner@shop.test','public',1,'${now}','${now}',2,'[]','[]','{"brandsOrProducts":["Tea"],"focus":["Tea shop"],"companyPresentation":"Family business","internal":"private"}','private','{"apiKey":"private"}'),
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
    submission: null,
    reports: { deadLinks: 0, concerns: 0 },
    history: [],
  });
  expect(JSON.stringify(data)).not.toMatch(
    /private|invitation|accepted|delivery|delivered|bounce|550|failed|other@|digest|token|binding|revision/i,
  );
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
 (6,1,'invitation','failed','2026-01-01T00:00:00',null),
 (5,2,'code','failed','2026-01-01T00:00:00',null);
 insert into operator_deliveries(mail_id,delivered_at) values(3,'2026-01-03T00:00:00Z');
 insert into operator_bounces(shop_id,event_key,occurred_at,type,reason) values
 (1,'private','2026-01-02T00:00:00Z','hard','550 User unknown private@shop.test'),
 (2,'other','2026-01-01T00:00:00Z','soft','private');
 `);
  const res = await request();
  expect(res.status).toBe(200);
  const { data } = await res.json();
  expect(data.history).toMatchObject([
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
  expect(JSON.stringify(data)).not.toMatch(
    /private|invitation|accepted|delivery|delivered|bounce|550|failed|other@|digest|token|binding|revision/i,
  );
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

it("includes stored shop facts, the approved proposal and its assessments, never mail or third-party records", async () => {
  const criteria = {
    independentOnlinePresence: "pass",
    basedInEurope: "pass",
    notALargeCompany: "unclear",
    notAMarketplace: "pass",
    notDropshipping: "pass",
    notAChain: "pass",
    notAnAffiliatePortal: "pass",
    noFarRightTies: "pass",
  };
  fixture.exec(`
 update shops set submission_id=4,needs_review=1 where id=1;
 update shop_headquarters set address_source='Impressum', geo_source='Photon',created_at='${now}';
 update shop_slugs set created_at='${now}';
 insert into submissions(id,shop_name,shop_url,status,created_at,reviewed_at,description,contact_email,submitter_email,submitter_note,admin_note,feedback_sent)
 values(4,'Original','https://old.test','approved','2025-01-01T00:00:00','2025-02-01T00:00:00','Tea house','private@old.test','private@other.test','private','private',1),
 (5,'private','https://shop.test','approved','2025-01-01T00:00:00','2025-02-01T00:00:00','private',null,null,null,null,0);
 insert into submission_categories values(4,8),(5,9);
 insert into submission_headquarters(submission_id,country_code,street,notes) values(4,'AT','private','private');
 insert into review_jobs(id,submission_id,state,verdict,created_at,synthetic,result) values
 (10,4,'completed','onhold','${now}',0,'{"criteria":${JSON.stringify(criteria)},"companySize":{"employees":6,"revenueEur":null,"referenceYear":2025,"isEstimate":true,"assessment":"private","sources":[]},"notes":"private"}'),
 (11,4,'failed',null,'${now}',1,null),(12,5,'failed',null,'${now}',0,null);
 insert into review_events(job_id,event,created_at,detail) values(10,'result.enriched','${now}','private'),(10,'mail.failed','${now}','private');
 insert into dead_link_reports(shop_id,ip_hash) values(1,'private'),(2,'private');
 insert into shop_concern_reports(shop_id,reason,ip_hash) values(1,'private','private'),(1,'private','private');
 insert into operator_history(shop_id,actor,created_at,changes) values(1,'editorial','${now}','{"logoBackgroundColor":{"before":"#ff0000","after":"#ffffff"}}');
 `);
  const { data } = await (await request()).json();
  expect(data).toMatchObject({
    shop: {
      needsReview: true,
      slugCreatedAt: now + ".000Z",
      shopCheckNotes: { focus: ["Tea shop"], companyPresentation: "Family business" },
      headquarters: { addressSource: "Impressum", geoSource: "Photon", createdAt: now + ".000Z" },
    },
    reports: { deadLinks: 1, concerns: 2 },
    submission: {
      id: 4,
      status: "approved",
      submittedAt: "2025-01-01T00:00:00.000Z",
      approvedAt: "2025-02-01T00:00:00.000Z",
      name: "Original",
      description: "Tea house",
      categories: [{ name: "Tea" }],
      headquarters: { countryCode: "AT", street: null },
      reviews: [
        {
          state: "completed",
          verdict: "onhold",
          criteria,
          companySize: { employees: 6 },
          events: [{ event: "result.enriched", at: now + ".000Z" }],
        },
      ],
    },
    history: [{ changes: [{ field: "logoBackgroundColor", before: "#ff0000", after: "#ffffff" }] }],
  });
  expect(JSON.stringify(data)).not.toMatch(
    /private|feedback|failed|submitter|ipHash|adminNote|assessment|sources/,
  );
  fixture.exec("update submissions set status='pending' where id=4");
  expect((await (await request()).json()).data.submission).toBeNull();
});

it("normalizes legacy category edits and never exports arbitrary nested values", async () => {
  fixture.exec(
    `insert into operator_history(shop_id,actor,created_at,changes) values (1,'operator','${now}','{"categories":{"before":[7,{"notes":"private"}],"after":[8]}}')`,
  );
  const { data } = await (await request()).json();
  expect(data.history[0]?.changes).toEqual([{ field: "categoryIds", before: [7], after: [8] }]);
});
