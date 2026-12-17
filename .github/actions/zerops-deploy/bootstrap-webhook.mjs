import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const api = "https://api.app-prg1.zerops.io/api/rest/public";
const key = "SMTP2GO_WEBHOOK_TOKEN";
const validId = (id) => typeof id === "string" && /^[A-Za-z0-9]{22}$/.test(id);

export async function bootstrap(env, request = fetch, wait = sleep) {
  const content = env.BOOTSTRAP_SMTP2GO_WEBHOOK_TOKEN;
  if (!content) return true;
  const service = env.ZEROPS_BACKEND_SERVICE_ID;
  if (!validId(service) || !env.ZEROPS_TOKEN || !/^[A-Za-z0-9_-]{64}$/.test(content)) return false;

  const target = api + "/service-stack/" + service;
  const endpoint = target + "/user-data";
  async function call(url, body) {
    const response = await request(url, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + env.ZEROPS_TOKEN,
        "Content-Type": "application/json",
      },
      body,
    });
    if (response.status !== 200) throw new Error();
    return response.json();
  }

  async function lookup() {
    const { list, total } = await call(endpoint + "?keyContains=" + key);
    if (!Array.isArray(list) || list.length !== total || total > 1) throw new Error();
    if (!total) return null;
    const [row] = list;
    if (row.key !== key || row.serviceStackId !== service || row.sensitive !== true)
      throw new Error();
    return row;
  }

  try {
    const stack = await call(target);
    if (stack.id !== service || stack.name !== "backend" || stack.project?.name !== "lmaa.space")
      return false;
    const existing = await lookup();
    // A masked existing value cannot establish ownership on a rerun. Never replace it.
    if (existing) return existing.content === content;

    const created = await call(endpoint, JSON.stringify({ key, content, sensitive: true }));
    if (!validId(created.id)) return false;
    let job = created;
    for (let i = 0; i < 60 && ["PENDING", "RUNNING"].includes(job.status); i++) {
      await wait(2000);
      job = await call(api + "/process/" + created.id);
      if (job.id !== created.id) return false;
    }
    return job.status === "FINISHED" && Boolean(await lookup());
  } catch {
    // Network, response and JSON diagnostics may contain credentials.
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!(await bootstrap(process.env))) {
    console.error(
      "Could not verify the Zerops backend webhook secret. Check configuration before retrying.",
    );
    process.exitCode = 1;
  }
}
