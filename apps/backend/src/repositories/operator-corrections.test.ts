import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, expect, it } from "vitest";

import { installCorrectionFunctions } from "./operator-corrections.fixture.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const old = digest("old@example.test");
const current = digest("new@example.test");
let fixture: DatabaseSync;
const db = drizzle(async (query, params) => {
  const stmt = fixture.prepare(query.replace(/\$\d+/g, "?"));
  stmt.setReturnArrays(true);
  return { rows: stmt.all(...params) };
});
beforeEach(() => {
  fixture = new DatabaseSync(":memory:");
  installCorrectionFunctions(fixture);
  fixture.exec(`
 CREATE TABLE shops(id integer primary key,name text,contact_email text,is_active boolean,visibility text);
 CREATE TABLE shop_slugs(shop_id integer,slug text);
 CREATE TABLE operator_profiles(shop_id integer,invitation_sent boolean,invitation_state text);
 CREATE TABLE operator_mail(id integer primary key,shop_id integer,kind text,outcome text,recipient_digest text);
 CREATE TABLE operator_bounces(shop_id integer,event_key text,mail_id integer,occurred_at integer);
 INSERT INTO shops VALUES(1,'One','  Shop < New@example.test > ',true,'public');
 INSERT INTO shop_slugs VALUES(1,'one');
 INSERT INTO operator_profiles VALUES(1,true,'accepted');
 INSERT INTO operator_mail VALUES(10,1,'invitation','accepted','${old}');
 INSERT INTO operator_bounces VALUES(1,'b',10,2),(1,'a',NULL,2),(1,'z',NULL,1);
 `);
});
afterEach(() => fixture.close());

async function both(lastAttemptId: number | null = null, eligible = true) {
  const { correctedBouncePredicate, listCorrectedInvitations } =
    await import("./operator-corrections.js");
  const query = new PgDialect().sqlToQuery(
    sql`SELECT id FROM shops s WHERE ${correctedBouncePredicate(sql`s.id`, sql`s.contact_email`)}`,
  );
  expect(
    fixture.prepare(query.sql.replace(/\$\d+/g, "?")).all(...query.params.map(String)),
  ).toEqual(eligible ? [{ id: 1 }] : []);
  const expected = eligible
    ? [
        {
          shopId: 1,
          name: "One",
          recipient: "New@example.test",
          eventKey: "b",
          mailId: 10,
          lastAttemptId,
        },
      ]
    : [];
  expect(await listCorrectedInvitations(db)).toEqual(expected);
  expect(await listCorrectedInvitations(db, 1)).toEqual(expected);
  expect(await listCorrectedInvitations(db, 2)).toEqual([]);
}
it("hashes the trimmed lowercase recipient as UTF-8", async () => {
  const { recipientDigest } = await import("./operator-corrections.js");
  expect(recipientDigest("  NÉW@example.test ")).toBe(digest("néw@example.test"));
});
it("keeps the latest bounce, retries failed repeats and drops accepted repeats without erasing history", async () => {
  await both();
  fixture.exec(
    `INSERT INTO operator_mail VALUES(11,1,'notification-repeat','failed','${current}'),(12,1,'code','unknown',NULL),(13,2,'invitation','sending',NULL)`,
  );
  await both(11);
  fixture.exec("UPDATE operator_mail SET outcome='accepted' WHERE id=11");
  await both(null, false);
  expect(fixture.prepare("SELECT count(*) AS n FROM operator_bounces").get()).toEqual({ n: 3 });
});
it.each([
  "UPDATE operator_bounces SET mail_id=NULL",
  "UPDATE operator_mail SET shop_id=2",
  "UPDATE operator_mail SET kind='code'",
  "UPDATE operator_mail SET outcome='failed'",
  "UPDATE operator_mail SET recipient_digest=NULL",
  "UPDATE shops SET visibility='onhold'",
  "UPDATE shops SET is_active=false",
  "UPDATE shop_slugs SET slug=NULL",
  "UPDATE operator_profiles SET invitation_state='unknown'",
  "UPDATE shops SET contact_email='Old <OLD@example.test>'",
  "UPDATE shops SET contact_email='invalid'",
  "UPDATE shops SET contact_email='two@example.test,other@example.test'",
  "UPDATE shops SET contact_email='new@example.test'||char(10)||'Bcc: <mail@example.test>'",
  "UPDATE shops SET contact_email=NULL",
  "INSERT INTO operator_bounces VALUES(1,'c',NULL,3)",
  "INSERT INTO operator_mail VALUES(11,1,'notification-repeat','sending',NULL)",
  "INSERT INTO operator_mail VALUES(11,1,'notification-repeat','unknown',NULL)",
  "INSERT INTO operator_mail VALUES(11,1,'notification-repeat','accepted',NULL)",
])("excludes unsafe corrections in both filters: %s", async (statement) => {
  expect.assertions(4);
  fixture.exec(statement);
  await both(null, false);
});

it("retires the old bounce after acceptance even if the contact changes again", async () => {
  expect.assertions(4);
  fixture.exec(
    `INSERT INTO operator_mail VALUES(11,1,'notification-repeat','accepted','${digest("middle@example.test")}')`,
  );
  await both(null, false);
});
it("ignores late events from superseded invitations when the latest invitation bounced", async () => {
  expect.assertions(4);
  fixture.exec(`INSERT INTO operator_mail VALUES(9,1,'approval','accepted','${current}');
 INSERT INTO operator_bounces VALUES(1,'d',9,4)`);
  await both();
});

it.each(["İ", "ΟΣ"])("uses Unicode casing for the same recipient %s", async (local) => {
  const { correctedBouncePredicate } = await import("./operator-corrections.js");
  const predicate = correctedBouncePredicate(sql`s.id`, sql`s.contact_email`);
  expect(new PgDialect().sqlToQuery(predicate).sql).not.toMatch(/COLLATE|regexp_like/i);
  const address = local + "@example.test";
  fixture.prepare("UPDATE shops SET contact_email=?").run("N <" + address + ">");
  fixture.prepare("UPDATE operator_mail SET recipient_digest=?").run(digest(address.toLowerCase()));
  await both(null, false);
});

it("rechecks the original digest in JS if database casing differs", async () => {
  const { listCorrectedInvitations } = await import("./operator-corrections.js");
  fixture.function("lower", (value) => value);
  fixture.prepare("UPDATE operator_mail SET recipient_digest=?").run(current);
  expect(await listCorrectedInvitations(db)).toEqual([]);
});
