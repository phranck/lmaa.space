import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serve: vi.fn(),
  runMigrations: vi.fn(async () => {}),
  transaction: vi.fn(),
}));

vi.mock("@hono/node-server", () => ({ serve: mocks.serve }));
vi.mock("../db/run-migrations.js", () => ({ runMigrations: mocks.runMigrations }));
vi.mock("../db/client.js", () => ({ client: {}, db: { transaction: mocks.transaction } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each(["false", "true"])("delegates DB setup only to enabled migrations (%s)", async (flag) => {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("LOCAL_STAGING", "true");
  vi.stubEnv("RUN_MIGRATIONS_ON_STARTUP", flag);
  vi.spyOn(process, "on").mockReturnValue(process);
  await import("../index.js");
  expect(mocks.serve).toHaveBeenCalledOnce();
  expect(mocks.transaction).not.toHaveBeenCalled();
  expect(mocks.runMigrations).toHaveBeenCalledTimes(flag === "true" ? 1 : 0);
  if (flag === "true") expect(mocks.serve).toHaveBeenCalledAfter(mocks.runMigrations);
});
