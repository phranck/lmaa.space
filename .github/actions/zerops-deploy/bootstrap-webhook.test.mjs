import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parse } from "yaml";

const service = "s".repeat(22);
const processId = "p".repeat(22);
const key = "SMTP2GO_WEBHOOK_TOKEN";
const content = "x".repeat(64);
const env = {
  BOOTSTRAP_SMTP2GO_WEBHOOK_TOKEN: content,
  ZEROPS_BACKEND_SERVICE_ID: service,
  ZEROPS_TOKEN: "fixture",
};
const stack = { id: service, name: "backend", project: { name: "lmaa.space" } };
const row = { key, serviceStackId: service, sensitive: true, content };
const empty = { list: [], total: 0 };
const listed = (record) => ({ list: [record], total: 1 });
const pending = { id: processId, status: "PENDING" };
const finished = { ...pending, status: "FINISHED" };

async function simulate(responses, input = env) {
  const { bootstrap } = await import("./bootstrap-webhook.mjs");
  const calls = [];
  const result = await bootstrap(
    input,
    async (url, options) => {
      calls.push({ url, ...options });
      const data = responses.shift();
      if (data instanceof Error) throw data;
      return Response.json(data, { status: data?.code ?? 200 });
    },
    async () => {},
  );
  return { calls, result };
}

test("only main pushes pass the temporary secret to the backend before deployment", () => {
  const yaml = readFileSync(new URL("../../workflows/deploy.yml", import.meta.url), "utf8");
  const steps = parse(yaml).jobs["deploy-backend"].steps;
  const step = steps.at(-2);
  assert.equal(step.run, "node .github/actions/zerops-deploy/bootstrap-webhook.mjs");
  assert.equal(step.if, "github.event_name == 'push' && github.ref == 'refs/heads/main'");
  assert.equal(steps.at(-1).uses, "./.github/actions/zerops-deploy");
  for (const name of Object.keys(env)) assert.equal(step.env[name], "${{ secrets." + name + " }}");
  assert.equal(yaml.split("secrets.BOOTSTRAP_SMTP2GO_WEBHOOK_TOKEN").length, 2);
});

test("no secret is a no-op; invalid configuration never contacts Zerops", async () => {
  assert.deepEqual(await simulate([], {}), { calls: [], result: true });
  for (const bad of [
    { ZEROPS_TOKEN: "" },
    { ZEROPS_BACKEND_SERVICE_ID: "../" },
    { BOOTSTRAP_SMTP2GO_WEBHOOK_TOKEN: content + "\n" },
  ]) {
    assert.deepEqual(await simulate([], { ...env, ...bad }), {
      calls: [],
      result: false,
    });
  }
});

test("creates one sensitive key, waits for completion and checks metadata", async () => {
  const { calls, result } = await simulate([
    stack,
    empty,
    pending,
    finished,
    listed({ ...row, content: "***" }),
  ]);
  assert.equal(result, true);
  const base = "https://api.app-prg1.zerops.io/api/rest/public";
  const target = base + "/service-stack/" + service;
  const list = target + "/user-data?keyContains=" + key;
  assert.deepEqual(
    calls.map((c) => [c.method, c.url]),
    [
      ["GET", target],
      ["GET", list],
      ["POST", target + "/user-data"],
      ["GET", base + "/process/" + processId],
      ["GET", list],
    ],
  );
  assert.deepEqual(JSON.parse(calls[2].body), {
    key,
    sensitive: true,
    content,
  });
  for (const call of calls) {
    assert.equal(call.redirect, "error");
    assert.equal(call.headers.Authorization, "Bearer fixture");
  }
});

test("restarts accept only a provable match and never overwrite", async () => {
  for (const record of [
    row,
    { ...row, content: "***" },
    { ...row, sensitive: false },
    { ...row, serviceStackId: "wrong" },
  ]) {
    const { calls, result } = await simulate([stack, listed(record)]);
    assert.equal(result, record === row);
    assert.ok(calls.every((c) => c.method === "GET"));
  }
});

test("wrong targets, partial lists, provider errors and failed verification stop deployment", async () => {
  for (const replies of [
    [{ ...stack, name: "website" }],
    [{ ...stack, project: { name: "staging" } }],
    [stack, { ...empty, total: 1 }],
    [stack, empty, { code: 403 }],
    [stack, empty, new Error(content)],
    [stack, empty, pending, { ...finished, status: "FAILED" }],
    [stack, empty, finished, empty],
    [stack, empty, finished, listed({ ...row, sensitive: false })],
  ]) {
    const count = replies.length;
    const { calls, result } = await simulate(replies);
    assert.equal(result, false);
    assert.equal(calls.length, count);
    assert.ok(calls.filter((c) => c.method !== "GET").length <= 1);
  }
});
