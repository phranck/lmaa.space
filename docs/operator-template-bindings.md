# Operator template bindings

Each installation stores its defaults in `operator_template_bindings`. Each purpose has one template ID. Approval and invitation share the reviewed second template, even when `isSystemTemplate` is false. Leave the first template unused and unchanged. Display names, suffixes and flags do not determine identity. Explicit per-feature selections still use their own IDs.

## Prepare the first rollout

Review the templates on the target installation. Obtain each ID and its exact fields from the authenticated `GET /api/v1/admin/email-templates/:id` detail response. The regular ZIP export omits IDs. Keep the six JSON response envelopes in a local owner-only directory outside the repository (directory mode 0700, files 0600). Name them `invitation.json`, `code.json`, `confirm.json`, `changed.json`, `revoke.json` and `deletion.json`. Use the reviewed shared template for `invitation.json`.

Each fingerprint is lowercase SHA-256 over the UTF-8 bytes of the exact JSON array below. Preserve nulls, whitespace and line endings. This example keeps the configuration in memory without printing any IDs or content.

```sh
set +x
OPERATOR_TEMPLATE_BINDINGS="$(node -e '
  const reviewed = {}
  for (const purpose of ["invitation", "code", "confirm", "changed", "revoke", "deletion"]) {
    const path = process.env.HOME + "/.private/operator/" + purpose + ".json"
    const { data: row } = JSON.parse(require("node:fs").readFileSync(path, "utf8"))
    const fields = [row.id, row.name, row.subject, row.headerBannerUrl, row.headerText,
      row.bodyText, row.footerBannerUrl, row.footerText]
    if (!Number.isSafeInteger(row.id) || fields.includes(undefined)) process.exit(1)
    const fingerprint = require("node:crypto").createHash("sha256")
      .update(JSON.stringify(fields)).digest("hex")
    reviewed[purpose] = { id: row.id, fingerprint }
  }
  reviewed.approval = reviewed.invitation
  process.stdout.write(JSON.stringify(reviewed))
')" || exit 1
export OPERATOR_TEMPLATE_BINDINGS
```

Supply this protected variable directly to the **guarded migration runner** in the target environment before migration 0108 and registration. Grat sets `RUN_MIGRATIONS_ON_STARTUP=false`, so restarting the local backend skips migration and registration. Keep the configuration and response files out of logs and Git. Never reuse IDs or fingerprints across installations.

## Verify the transition

Registration checks the entire mapping before writing. A malformed configuration or stale fingerprint blocks all new assignments. Only an empty installation without configured bindings receives new templates. Existing templates require explicit database IDs for each purpose, even if every field matches a shipped default. Fingerprints only verify the selected rows. Unconfigured purposes stay unbound. Check for `OPERATOR_TEMPLATE_BINDING_UNRESOLVED` and supply verified bindings for unresolved purposes.

Use an authorized read-only check after registration. Confirm all seven purposes against the reviewed IDs, six distinct targets, the shared ID for approval and invitation, and no reference to the unused first template. Confirm that the template contents and flags stayed unchanged. Remove the one-time variable from the runner after verification. Later runs retain existing assignments across edits and renames.
