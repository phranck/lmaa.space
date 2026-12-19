import { DatabaseSync } from "node:sqlite";

import { drizzle } from "drizzle-orm/pg-proxy";
import { expect, it, vi } from "vitest";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { logger } from "../lib/logger.js";
import { startSessionCleanupJob } from "../services/sessions.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

it("periodically removes expired access across shops including pending contact data", async () => {
  vi.useFakeTimers();
  const fixture = new DatabaseSync(":memory:");
  const timer = startSessionCleanupJob();
  try {
    fixture.exec(`
      create table operator_passkey_challenges (expires_at text);
      create table sessions (id text, expires_at text);
      create table operator_access (shop_id integer, kind text, next_email text, expires_at text);
    `);
    const interval = env.SESSION_CLEANUP_INTERVAL_MS;
    const cutoff = Date.now() + interval;
    const expired = new Date(cutoff - 1).toISOString();
    const current = new Date(cutoff).toISOString();
    const future = new Date(cutoff + 1).toISOString();
    fixture.prepare("insert into sessions values ('old', ?), ('active', ?)").run(expired, future);
    const insert = fixture.prepare("insert into operator_access values (?, ?, ?, ?)");
    insert.run(1, "code", null, expired);
    insert.run(2, "session", null, expired);
    insert.run(3, "contact", "expired@example.invalid", current);
    insert.run(4, "contact", "pending@example.invalid", future);
    const mock = drizzle(async (query, params) => {
      const statement = fixture.prepare(query.replace(/\$\d+/g, "?"));
      return { rows: Object.assign([], { count: statement.run(...params).changes }) };
    });
    Object.assign(db, { delete: mock.delete.bind(mock) });
    const remaining = () => fixture.prepare("select next_email from operator_access").all();
    await vi.advanceTimersByTimeAsync(interval);
    expect(logger.info).toHaveBeenCalledWith({ purged: 1, operatorPurged: 3 }, expect.any(String));
    expect(remaining()).toEqual([{ next_email: "pending@example.invalid" }]);
    expect(fixture.prepare("select id from sessions").all()).toEqual([{ id: "active" }]);
    await vi.advanceTimersByTimeAsync(interval);
    expect(remaining()).toEqual([]);
    expect(logger.error).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain("@example.invalid");
  } finally {
    clearInterval(timer);
    fixture.close();
    vi.useRealTimers();
  }
});
