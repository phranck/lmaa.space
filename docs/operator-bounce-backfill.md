# Historical invitation bounces on MacServer staging

Use this CLI only for reviewed invitation bounces that predate provider message correlation. It accepts a private JSON array outside the checkout. The file must belong to the current user, with mode 0600. Keep it out of Git and logs.

```json
[
  {
    "shopId": 42,
    "recipient": "owner@example.test",
    "acceptedAt": "2026-01-02T03:04:04+01:00",
    "occurredAt": "2026-01-02T03:04:05+01:00",
    "type": "hard",
    "reason": "550 Mailbox unavailable"
  }
]
```

Record the independently reviewed invitation acceptance time in `acceptedAt` to whole seconds with an explicit UTC offset. Use the provider event time with its explicit UTC offset and the provider's classification (`hard` or `soft`). Use only the diagnostic text for `reason`. Never include raw payloads or credentials.

From the repository root, set `BOUNCE_FILE` to the absolute path and run the read-only check.

```sh
NODE_ENV=development LOCAL_STAGING=true node_modules/.bin/tsx --env-file=apps/backend/.env.local apps/backend/src/scripts/backfill-operator-bounces.ts "$BOUNCE_FILE"
```

The target must be the project's MacServer staging database. Each recipient must match exactly one current contact and the supplied shop ID. Exactly one accepted invitation for the same shop must fall in the recorded UTC second. The CLI reports unmatched and ambiguous mail counts and rejects the whole batch before writing if any event is unresolved. A mismatched contact or duplicate input event also blocks the file. The check reports aggregate counts only. It does not predict which entries already exist.

After the staging migration and explicit import approval, append `--apply` to the same command. One serializable transaction checks every contact before inserting through the shared bounce repository. The repository sanitizes reasons. A repeated shop ID and normalized event instant produce the same event key, so rerunning the import counts existing records as duplicates. For historical invitations without a stored provider digest, the mail reference stays null. An existing provider digest and its matching mail ID take precedence when available. The import leaves invitation states and mail history untouched and sends no email.

## Link the historical invitations and apply reviewed corrections

After the recipient digest migration, use the original 22-event file and a second private JSON array of 15 reviewed replacements. Each replacement has the form `{"shopId":42,"recipient":"updated@example.test"}`. Keep both files outside the checkout with owner-only permissions. Do not edit the original evidence to reflect a new contact.

From the repository root, set `CORRECTIONS_FILE` to the absolute path of the replacements. Run a read-only check first.

```sh
NODE_ENV=development LOCAL_STAGING=true node_modules/.bin/tsx --env-file=apps/backend/.env.local apps/backend/src/scripts/backfill-operator-corrections.ts "$BOUNCE_FILE" "$CORRECTIONS_FILE"
```

Check the totals against the reviewed snapshot. A fresh staging copy with the original contacts should report 22 verified events, 22 pending links and 15 pending contact changes. A copy with all reviewed addresses already present should report zero pending contact changes. Any other address, conflicting identity or ambiguous historical match stops the transaction.

After a verified backup and explicit approval, append `--apply`. The serializable transaction locks the shops, links each legacy event to the unique accepted invitation in the recorded UTC second, and stores the digest of the original recipient. It updates only the reviewed contacts still at their original values and advances their edit revisions. Open access records, active sends or staged reviews block contact changes. It leaves provider IDs, bounce details, profile flags and delivery outcomes intact. It sends no email. Repeat the read-only check to confirm zero pending links and zero pending contacts.
