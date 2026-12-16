import { readFileSync, writeFileSync } from "node:fs";

const purposes = ["invitation", "code", "confirm", "changed", "revoke", "deletion", "approval"];

function validate(raw) {
  const data = JSON.parse(raw);
  if (!data || Object.keys(data).length !== purposes.length) throw new Error();
  const ids = new Set();
  for (const purpose of purposes) {
    const row = data[purpose];
    if (
      !row ||
      Object.keys(row).length !== 2 ||
      !Number.isInteger(row.id) ||
      row.id < 1 ||
      row.id > 2147483647 ||
      typeof row.fingerprint !== "string" ||
      !/^[0-9a-f]{64}$/.test(row.fingerprint)
    )
      throw new Error();
    if (purpose === "approval") {
      if (row.id !== data.invitation.id || row.fingerprint !== data.invitation.fingerprint)
        throw new Error();
    } else if (ids.has(row.id)) throw new Error();
    ids.add(row.id);
  }
  return JSON.stringify(data);
}

// The deployment job has no npm install. Match only the reviewed backend
// layout and fail closed on drift. Never interpolate data into a shell or YAML.
function prepare(raw) {
  const payload = validate(raw);
  const yaml = readFileSync("zerops.yml", "utf8");
  const parts = yaml.split(/(?=^  - setup: )/m);
  const backend = parts.findIndex((part) => part.startsWith("  - setup: backend\n"));
  if (backend < 0) throw new Error();
  const file = "apps/backend/operator-bindings.env";
  const config = parts[backend];
  const cache = "      cache:\n";
  const migrate = "        - node apps/backend/dist/db/migrate.js\n";
  if (
    config.split(cache).length !== 2 ||
    config.split(migrate).length !== 2 ||
    !config.includes("      deployFiles:\n") ||
    !config.includes("      initCommands:\n") ||
    yaml.includes(file) ||
    yaml.includes("OPERATOR_TEMPLATE_BINDINGS")
  )
    throw new Error();
  parts[backend] = config
    .replace(cache, "        - " + file + "\n" + cache)
    .replace(migrate, "        - node --env-file=" + file + " apps/backend/dist/db/migrate.js\n");
  writeFileSync(file, "OPERATOR_TEMPLATE_BINDINGS='" + payload + "'\n", {
    flag: "wx",
    mode: 0o600,
  });
  writeFileSync("zerops.yml", parts.join(""));
}

const raw = process.env.OPERATOR_TEMPLATE_BINDINGS;
if (raw) {
  try {
    prepare(raw);
  } catch {
    // JSON parser diagnostics can contain the original input.
    console.error("Could not prepare the reviewed operator bindings for backend initialization.");
    process.exitCode = 1;
  }
}
