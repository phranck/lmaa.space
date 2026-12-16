import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { parse } from "yaml";

const script = fileURLToPath(new URL("./prepare-bindings.mjs", import.meta.url));
const source = new URL("../../../zerops.yml", import.meta.url);
const fixture = Object.fromEntries(
  ["invitation", "code", "confirm", "changed", "revoke", "deletion"].map((key, index) => [
    key,
    { id: index + 1, fingerprint: String(index).repeat(64) },
  ]),
);
fixture.approval = fixture.invitation;

function prepare(t, value) {
  const cwd = mkdtempSync(join(tmpdir(), "operator-bindings-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  mkdirSync(join(cwd, "apps/backend"), { recursive: true });
  const yaml = join(cwd, "zerops.yml");
  copyFileSync(source, yaml);
  const result = spawnSync(process.execPath, [script], {
    cwd,
    env: { OPERATOR_TEMPLATE_BINDINGS: value },
    encoding: "utf8",
  });
  assert.equal(result.stdout, "");
  assert.doesNotMatch(result.stderr, /fingerprint|injected|[a-f0-9]{64}/);
  return {
    cwd,
    yaml,
    status: result.status,
    file: join(cwd, "apps/backend/operator-bindings.env"),
  };
}

test("ordinary deployments leave the checkout untouched", (t) => {
  const { yaml, file, status } = prepare(t, "");
  assert.equal(status, 0);
  assert.deepEqual(readFileSync(yaml), readFileSync(source));
  assert.equal(existsSync(file), false);
});

test("only the backend migration command receives the reviewed mapping", (t) => {
  const { cwd, yaml, status } = prepare(t, JSON.stringify(fixture));
  assert.equal(status, 0);
  const expected = parse(readFileSync(source, "utf8"));
  const backend = expected.zerops.find((s) => s.setup === "backend");
  backend.build.deployFiles.push("apps/backend/operator-bindings.env");
  backend.run.initCommands[1] =
    "node --env-file=apps/backend/operator-bindings.env apps/backend/dist/db/migrate.js";
  assert.deepEqual(parse(readFileSync(yaml, "utf8")), expected);
  const check = spawnSync(
    process.execPath,
    [
      "--env-file=apps/backend/operator-bindings.env",
      "-e",
      "process.stdout.write(process.env.OPERATOR_TEMPLATE_BINDINGS)",
    ],
    { cwd, env: {}, encoding: "utf8" },
  );
  assert.equal(check.status, 0);
  assert.deepEqual(JSON.parse(check.stdout), fixture);
});

test("reject malformed, conflicting and injected input without writing or logging it", (t) => {
  for (const value of [
    "{injected",
    JSON.stringify({ ...fixture, code: undefined }),
    JSON.stringify({ ...fixture, code: fixture.changed }),
    JSON.stringify({ ...fixture, approval: fixture.code }),
    JSON.stringify({ ...fixture, injected: true }),
    JSON.stringify({ ...fixture, code: { ...fixture.code, id: "1; injected" } }),
    JSON.stringify({
      ...fixture,
      code: { ...fixture.code, fingerprint: "a".repeat(64) + "\ninjected" },
    }),
    JSON.stringify({ ...fixture, code: { ...fixture.code, injected: "x" } }),
  ]) {
    const { yaml, file, status } = prepare(t, value);
    assert.equal(status, 1);
    assert.equal(existsSync(file), false);
    assert.deepEqual(readFileSync(yaml), readFileSync(source));
  }
});
