# SMTP2GO invitation bounces

The backend records one final bounce per accepted operator invitation. A bounce leaves the original acceptance, invitation flag and retry policy unchanged. No email is sent by this endpoint.

## Setup

1. Deploy the backend with the project's Drizzle migration for `operator_bounces` and `operator_mail.provider_message_digest`. Verify migration readiness before enabling the webhook.
2. Generate a dedicated random secret, for example 32 random bytes encoded as hex. Store it as `SMTP2GO_WEBHOOK_TOKEN` in the backend secret manager. Keep it separate from the sending API key and out of URLs, logs and Git. Without this setting the route returns 503.
3. In SMTP2GO **Settings > Webhooks**, configure a POST to `https://<backend-host>/api/v1/webhooks/smtp2go`. Use the direct HTTPS backend origin. Select **Bearer** authorization and enter the secret as the token. Preserve the Authorization header through the reverse proxy. Restrict users to the sending API key, choose **JSON** explicitly and select only the email **Bounce** event. No extra email headers are needed.
4. Configure the edge and application monitoring to omit authorization, request bodies and query strings. Restrict access to provider failure details. Rotate the token on both sides if exposed. Bearer authentication depends on the secrecy of this credential and does not sign the body.

See [SMTP2GO webhook settings](https://developers.smtp2go.com/reference/add-webhook), [event fields and retries](https://developers.smtp2go.com/docs/webhooks-overview) and [the send response](https://developers.smtp2go.com/docs/send-an-email).

## Correlation and privacy

For a confirmed acceptance, the backend hashes the trimmed UTF-8 `data.email_id` using SHA-256 and stores the lowercase hex digest on the mail record. Eligible kinds are `approval`, `invitation`, `notification` and `notification-repeat`. An absent or unusable ID leaves the acceptance intact without a correlation key. Staging test mail, codes and contact changes are excluded.

The webhook expects a single JSON object with `event` set to `bounce`, `email_id`, `bounce` set to `hard` or `soft`, and the UTC event timestamp `time`. Optional fields include `sendtime` and `message`. The backend accepts UTC date-time strings and Unix seconds. Only the stored digest determines the mail and shop. The webhook ID, recipient, subject and any supplied shop ID cannot establish a match.

The digest also serves as the unique event key. Replays preserve the first record. The repository retains only a recognized diagnosis and SMTP status codes or a generic failure reason. It discards raw diagnostics. The dashboard shows the latest event to authorized staff. Deleting the shop removes its bounces. Deleting a mail record clears its link to the retained event.

## Verification and failures

Run the isolated tests from the repository root with a shell supporting brace expansion.

```sh
cd apps/backend
../../node_modules/.bin/vitest run src/__tests__/{smtp2go-webhook,email-service,env,operator-mail,operator-admin-surface,operator-notification}.test.ts src/repositories/operator-bounces.test.ts
```

These tests stub network access and exercise a synthetic acceptance, both bounce types, an incorrect token, unrelated IDs, duplicate delivery, redaction and storage failure. No live send is required.

- HTTP 204 acknowledges a successful insert, a duplicate, an unrelated event or a persistent unmatched ID. A provider test event alone cannot establish that an invitation was matched.
- HTTP 503 with `WEBHOOK_PENDING` allows SMTP2GO to retry if a bounce arrives before the acceptance commits. This applies to unmatched messages sent less than two minutes ago, allowing one minute of clock skew. The event timestamp substitutes for missing send time. An unrelated recent message may therefore trigger a retry too.
- HTTP 503 also covers disabled configuration and storage failures. Check the error ID and SMTP2GO **Failed Notifications**. SMTP2GO documents a ten-second default timeout and up to 35 retries over 48 hours.
- HTTP 401 indicates incorrect authorization. HTTP 400, 413 and 415 indicate malformed data, a payload over 64 KiB or an incompatible media type.

Unmatched events are never linked by recipient. Historical cases require a [separately reviewed backfill](operator-bounce-backfill.md).
