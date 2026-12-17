import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

// Only PostgreSQL built-ins are replaced. Both queries run unchanged against fixture rows.
export function installCorrectionFunctions(db: DatabaseSync) {
  db.function("lower", (value) =>
    value == null ? null : Array.from(String(value), (c) => c.toLowerCase()[0]).join(""),
  );
  db.function("convert_to", (value, _encoding) => value);
  db.function("sha256", (value) =>
    value == null ? null : createHash("sha256").update(String(value)).digest("hex"),
  );
  db.function("encode", (value, _encoding) => value);
  db.function("regexp_match", (value, pattern) =>
    value != null && new RegExp(String(pattern)).test(String(value)) ? 1 : null,
  );
  db.function("regexp_replace", (value, pattern, replacement, flags) =>
    value == null
      ? null
      : String(value).replace(
          new RegExp(String(pattern).replaceAll("[[:alpha:]]", "\\p{L}"), String(flags) + "u"),
          String(replacement).replace("\\1", "$1"),
        ),
  );
}
