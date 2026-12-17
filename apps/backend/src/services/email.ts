import { env } from "../config/env.js";
import { extractRecipientAddress, isEmailRecipient } from "../lib/email-address.js";
import { logger } from "../lib/logger.js";
import { smtp2goId } from "../lib/smtp2go-id.js";
import { recordBackgroundError } from "./background-errors.js";

/**
 * SMTP2GO send endpoint. The EU host keeps message processing and data within
 * the Amsterdam data center (EU residency), which the global host would not
 * guarantee.
 */
const SMTP2GO_ENDPOINT = "https://eu-api.smtp2go.com/v3/email/send";

const database = env.NODE_ENV === "development" ? URL.parse(env.DATABASE_URL) : null;
const stagingDatabase =
  database?.hostname === "macserver.fritz.box" && database.pathname === "/lmaa";
const isolated =
  env.NODE_ENV === "development" &&
  (process.env.LOCAL_STAGING === "true" ||
    stagingDatabase ||
    process.env.OPERATOR_STAGING_CODE_ENABLED === "true");
const generalKey = isolated ? undefined : env.SMTP2GO_API_KEY;
const FROM = env.EMAIL_FROM;

logger.info({ configured: Boolean(generalKey) }, "email service initialized");

type CodeShop = { id: number; contactEmail: string | null };
const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);

function localHttpUrl(value: string) {
  const url = URL.parse(value);
  return !!url && ["http:", "https:"].includes(url.protocol) && loopback.has(url.hostname);
}

// An isolated process must never fall back to the general SMTP key, even
// when the shop, recipient or staging configuration is incomplete.
export function stagingCodeAllowed(shop: CodeShop): boolean {
  if (!isolated || !stagingDatabase || process.env.OPERATOR_STAGING_CODE_ENABLED !== "true")
    return false;
  const target = process.env.OPERATOR_STAGING_CODE_TO;
  return (
    ["postgres:", "postgresql:"].includes(database.protocol) &&
    (database.port || "5432") === "5432" &&
    !database.search &&
    !database.hash &&
    localHttpUrl(env.FRONTEND_URL) &&
    localHttpUrl(env.DASHBOARD_URL) &&
    Number.isSafeInteger(shop.id) &&
    shop.id > 0 &&
    String(shop.id) === process.env.OPERATOR_STAGING_CODE_SHOP_ID &&
    !!target &&
    extractRecipientAddress(target) === target &&
    shop.contactEmail === target &&
    !!process.env.OPERATOR_STAGING_SMTP2GO_API_KEY?.trim()
  );
}

export async function sendStagingCode(
  shop: CodeShop,
  to: string,
  subject: string,
  html: string,
  onUnknown: () => void,
) {
  if (!stagingCodeAllowed(shop) || to !== shop.contactEmail) return false;
  return postMail(process.env.OPERATOR_STAGING_SMTP2GO_API_KEY, to, subject, html, {
    errorSource: "operator-code",
    onUnknown,
  });
}

/**
 * Shape of the SMTP2GO `/v3/email/send` response we care about. An HTTP 200 can
 * still report per-recipient failures, so `succeeded`/`failed` must be inspected
 * — a plain `response.ok` check is not sufficient.
 */
interface Smtp2goResponse {
  data?: {
    email_id?: unknown;
    succeeded?: number;
    failed?: number;
    failures?: unknown[];
    error?: string;
    error_code?: string;
  };
}

/**
 * Sends a plain email via SMTP2GO's EU HTTP API.
 *
 * The sender is taken from `EMAIL_FROM` and the API key from `SMTP2GO_API_KEY`.
 * When the key is unset (e.g. local dev) sending is skipped rather than failing.
 * An empty or malformed recipient is treated as a no-op, not a provider error.
 *
 * @param to - Recipient address. Must be a single well-formed address; anything else is refused without contacting the provider.
 * @param subject - Email subject.
 * @param html - Rendered HTML body.
 * @param options.replyTo - Optional Reply-To address, sent as a custom header. Dropped when it is not a single well-formed address.
 * @param options.errorSource - Tag used when persisting a failure to background errors. Defaults to `"email"`.
 * @returns `true` if SMTP2GO accepted the message (delivery is not confirmed), `false` on error or when mail is disabled.
 *
 * @remarks
 * Both `to` and `replyTo` become mail headers and may carry values submitted
 * through a public form, so both pass {@link isEmailRecipient} first. An
 * unusable `to` stops the send; an unusable `replyTo` is dropped and logged so
 * the message still goes out without it.
 */
export async function sendMail(
  to: string,
  subject: string,
  html: string,
  options?: {
    automatedOperatorInvitation?: boolean;
    onAcceptedId?: (id: string) => void;
    replyTo?: string;
    errorSource?: string;
    onUnknown?: () => void;
  },
): Promise<boolean> {
  if (isolated) return false;
  return postMail(generalKey, to, subject, html, options);
}

async function postMail(
  apiKey: string | undefined,
  to: string,
  subject: string,
  html: string,
  options: Parameters<typeof sendMail>[3],
): Promise<boolean> {
  if (!apiKey) {
    logger.warn("email skipped: SMTP2GO_API_KEY not set");
    return false;
  }

  // An empty or malformed recipient is a caller no-op, not a provider failure:
  // do not call the provider (it returns a 422) and do not record an error.
  if (!isEmailRecipient(to)) {
    logger.warn("email skipped: invalid recipient address");
    return false;
  }

  // A Reply-To that is not a single well-formed address is dropped rather than
  // sent. The value can come from a public form field, and it would otherwise
  // reach the provider as a header value.
  const replyTo = options?.replyTo;
  const usableReplyTo = isEmailRecipient(replyTo) ? replyTo : undefined;
  if (replyTo !== undefined && usableReplyTo === undefined) {
    logger.warn("email reply-to dropped: invalid address");
  }

  const customHeaders = usableReplyTo ? [{ header: "Reply-To", value: usableReplyTo }] : [];
  if (options?.automatedOperatorInvitation) {
    customHeaders.push(
      { header: "Auto-Submitted", value: "auto-generated" },
      { header: "X-Auto-Response-Suppress", value: "OOF, AutoReply" },
    );
  }

  const errorSource = options?.errorSource ?? "email";
  logger.info({ operation: errorSource }, "sending email");

  try {
    const response = await fetch(SMTP2GO_ENDPOINT, {
      method: "POST",
      redirect: "error",
      ...(options?.onUnknown ? { signal: AbortSignal.timeout(15000) } : {}),
      headers: {
        "X-Smtp2go-Api-Key": apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: FROM,
        to: [to],
        subject,
        html_body: html,
        ...(customHeaders.length ? { custom_headers: customHeaders } : {}),
      }),
    });

    const result = (await response.json().catch(() => null)) as Smtp2goResponse | null;
    const data = result?.data;
    const accepted =
      response.ok &&
      data?.succeeded === 1 &&
      data.failed === 0 &&
      !data.error &&
      !data.error_code &&
      (data.failures === undefined || (Array.isArray(data.failures) && data.failures.length === 0));

    if (!accepted) {
      // A single recipient cannot both succeed and fail. Only a clear rejection
      // is retryable. Missing counts, contradictions and upstream outages are not.
      const rejected =
        response.status < 500 &&
        response.status !== 408 &&
        (data?.succeeded === 0 || data?.succeeded === undefined) &&
        (data?.failed === 1 || (typeof data?.error === "string" && data.error.length > 0));
      if (!rejected) options?.onUnknown?.();
      if (options?.onUnknown) {
        recordOperatorError(errorSource, rejected ? "failed" : "unknown", response.status);
      } else {
        void recordBackgroundError(
          errorSource,
          {
            name: data?.error_code ?? "smtp2go_error",
            message: data?.error ?? "SMTP2GO did not confirm acceptance",
            status: response.status,
          },
          { to, subject },
        );
      }
      return false;
    }

    const id = smtp2goId(data.email_id);
    if (id) options?.onAcceptedId?.(id);
    else if (options?.onAcceptedId) {
      logger.warn(
        {
          operation: errorSource,
          code: "SMTP2GO_MISSING_EMAIL_ID",
          errorId: crypto.randomUUID(),
          status: response.status,
          outcome: "accepted_without_correlation",
          cause: "Missing or invalid SMTP2GO email ID",
        },
        "Email accepted without bounce correlation",
      );
    }
    logger.info({ succeeded: data?.succeeded }, "email accepted by SMTP2GO");
    return true;
  } catch (err) {
    options?.onUnknown?.();
    if (options?.onUnknown) recordOperatorError(errorSource, "unknown", 502);
    else void recordBackgroundError(errorSource, err, { to, subject });
    return false;
  }
}

// The provider or transport may echo the entire payload, including credentials.
function recordOperatorError(operation: string, outcome: "failed" | "unknown", status: number) {
  void recordBackgroundError(
    operation,
    { name: "SMTP2GO_UNCONFIRMED", message: "SMTP2GO did not confirm acceptance", status },
    { operation, outcome, errorId: crypto.randomUUID() },
  );
}
