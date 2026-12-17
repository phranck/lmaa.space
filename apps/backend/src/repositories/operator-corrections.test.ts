import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, expect, it } from "vitest";

import { installCorrectionFunctions } from "./operator-corrections.fixture.js";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const old = digest("old@example.test");
const current = digest("new@example.test");
let fixture: DatabaseSync;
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

async function expectCorrected(eligible = true) {
  const { correctedBouncePredicate } = await import("./operator-corrections.js");
  const query = new PgDialect().sqlToQuery(
    sql`SELECT id FROM shops s WHERE ${correctedBouncePredicate(sql`s.id`, sql`s.contact_email`)}`,
  );
  expect(
    fixture.prepare(query.sql.replace(/\$\d+/g, "?")).all(...query.params.map(String)),
  ).toEqual(eligible ? [{ id: 1 }] : []);
}
it("hashes the trimmed lowercase recipient as UTF-8", async () => {
  const { recipientDigest } = await import("./operator-corrections.js");
  expect(recipientDigest("  NÉW@example.test ")).toBe(digest("néw@example.test"));
});
it("keeps the latest bounce, retries failed repeats and drops accepted repeats without erasing history", async () => {
  await expectCorrected();
  fixture.exec(
    `INSERT INTO operator_mail VALUES(11,1,'notification-repeat','failed','${current}'),(12,1,'code','unknown',NULL),(13,2,'invitation','sending',NULL)`,
  );
  await expectCorrected();
  fixture.exec("UPDATE operator_mail SET outcome='accepted' WHERE id=11");
  await expectCorrected(false);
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
])("excludes unsafe corrections in the shop filter: %s", async (statement) => {
  expect.assertions(1);
  fixture.exec(statement);
  await expectCorrected(false);
});

it("retires the old bounce after acceptance even if the contact changes again", async () => {
  expect.assertions(1);
  fixture.exec(
    `INSERT INTO operator_mail VALUES(11,1,'notification-repeat','accepted','${digest("middle@example.test")}')`,
  );
  await expectCorrected(false);
});
it("ignores late events from superseded invitations when the latest invitation bounced", async () => {
  expect.assertions(1);
  fixture.exec(`INSERT INTO operator_mail VALUES(9,1,'approval','accepted','${current}');
 INSERT INTO operator_bounces VALUES(1,'d',9,4)`);
  await expectCorrected();
});

it.each(["İ", "ΟΣ"])("uses Unicode casing for the same recipient %s", async (local) => {
  const { correctedBouncePredicate } = await import("./operator-corrections.js");
  const predicate = correctedBouncePredicate(sql`s.id`, sql`s.contact_email`);
  expect(new PgDialect().sqlToQuery(predicate).sql).not.toMatch(/COLLATE|regexp_like/i);
  const address = local + "@example.test";
  fixture.prepare("UPDATE shops SET contact_email=?").run("N <" + address + ">");
  fixture.prepare("UPDATE operator_mail SET recipient_digest=?").run(digest(address.toLowerCase()));
  await expectCorrected(false);
});
