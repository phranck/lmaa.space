import { Hono, type Context, type MiddlewareHandler, type ErrorHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";

import { env } from "../config/env.js";
import { CACHE_NONE } from "../lib/cache-control.js";
import { HttpError, ok } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { resolveClientIp } from "../middleware/rate-limit.js";
import {
  editorialDenied,
  exchangeEditorTicket,
  logoutEditorial,
  type EditorSession,
} from "../services/editorial-access.js";
import {
  denied,
  limitAccess,
  limitPasskey,
  login,
  logout,
  requestCode,
  secret,
} from "../services/operator-access.js";
import { passkeyAction } from "../services/operator-passkeys.js";

export const operatorRoutes = new Hono<{ Variables: { requestId: string } }>();
export const operatorError: ErrorHandler = (err, c) => {
  const expected = err instanceof HttpError && err.status < 500;
  const safe = expected || (err instanceof HttpError && err.code === "OPERATOR_DELETE_MAIL");
  const status = safe ? err.status : 500;
  const code = safe ? (err.code ?? "OPERATOR_INVALID") : "OPERATOR_ERROR";
  const message = safe ? err.message : "Der Shop-Zugang ist derzeit nicht verfügbar.";
  const errorId = crypto.randomUUID();
  const details = {
    requestId: c.get("requestId"),
    errorId,
    code,
    status,
    operation: c.req.routePath,
    outcome: expected ? "rejected" : "failed",
    cause: safe ? code : "Operator operation failed",
  };
  if (expected) logger.info(details, "Operator request rejected");
  else logger.error(details, "Operator request failed");
  c.header("Cache-Control", CACHE_NONE);
  c.status(status);
  return c.json({ error: { code, message, errorId } });
};
export const editorGuard: MiddlewareHandler = async (c, next) => {
  c.header("Cache-Control", CACHE_NONE);
  const origin = c.req.header("origin");
  const local = env.NODE_ENV !== "production" && origin === "http://localhost:3000";
  if (
    (origin !== undefined || !["GET", "HEAD"].includes(c.req.method)) &&
    !local &&
    origin !== new URL(env.FRONTEND_URL).origin
  )
    throw new HttpError(403, "Ungültiger Ursprung.", "OPERATOR_ORIGIN");
  await next();
};
export const operatorGuard: MiddlewareHandler = async (c, next) => {
  if (c.req.header("authorization") !== undefined) throw editorialDenied();
  return editorGuard(c, next);
};
operatorRoutes.onError(operatorError);

export function operatorId(c: Context) {
  const value = c.req.param("id") ?? "";
  if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647)
    throw new HttpError(400, "Ungültiger Shop.", "OPERATOR_ID");
  return Number(value);
}
type CookieKind = "challenge" | "session" | "passkey";
const cookieName = (kind: CookieKind, id: number) => "operator_" + kind + "_" + id;
function writeCookie(c: Context, id: number, kind: CookieKind, value: string) {
  setCookie(c, cookieName(kind, id), value, {
    path: "/api/v1/operator/" + id,
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    maxAge: value ? (kind === "session" ? 1800 : kind === "passkey" ? 120 : 600) : 0,
  });
}
function readCookie(c: Context, id: number, kind: CookieKind) {
  const value = getCookie(c, cookieName(kind, id)) ?? "";
  return /^[a-f0-9]{64}$/.test(value) ? value : "";
}
export const operatorSession = (c: Context, id: number) => readCookie(c, id, "session");

export function editorSession(c: Context, id: number): EditorSession {
  const header = c.req.header("authorization");
  if (header === undefined) return operatorSession(c, id);
  const match = /^Bearer ([a-f0-9]{64})$/i.exec(header);
  if (!match) throw editorialDenied();
  return { editorial: match[1] };
}

operatorRoutes.post("/:id/editorial", operatorGuard, async (c) => {
  const body = await c.req.json<{ ticket?: unknown }>().catch(() => null);
  if (typeof body?.ticket !== "string" || !/^[a-f0-9]{64}$/.test(body.ticket)) throw denied();
  return ok(c, await exchangeEditorTicket(operatorId(c), body.ticket));
});
operatorRoutes.post("/:id/passkeys", operatorGuard, async (c) => {
  const id = operatorId(c);
  const input = await c.req.json().catch(() => null);
  if (input?.action === "login" || input?.action === "register")
    await limitPasskey(resolveClientIp(c.req.raw.headers));
  const result = await passkeyAction(
    id,
    operatorSession(c, id),
    readCookie(c, id, "passkey"),
    input,
    c.req.header("origin")!,
  );
  if (result.nonce) writeCookie(c, id, "passkey", result.nonce);
  if (result.token) writeCookie(c, id, "session", result.token);
  if (input?.action === "authenticate" || input?.action === "add")
    writeCookie(c, id, "passkey", "");
  return ok(c, result.data);
});
operatorRoutes.post("/:id/request", operatorGuard, async (c) => {
  const id = operatorId(c);
  await limitAccess("request", id, resolveClientIp(c.req.raw.headers));
  const challenge = secret();
  await requestCode(id, challenge, c.get("requestId"));
  writeCookie(c, id, "challenge", challenge);
  return ok(c, { ok: true });
});
operatorRoutes.post("/:id/verify", operatorGuard, async (c) => {
  const id = operatorId(c);
  await limitAccess("verify", id, resolveClientIp(c.req.raw.headers));
  const challenge = readCookie(c, id, "challenge");
  const body = await c.req.json<{ code?: unknown }>().catch(() => null);
  if (!challenge || typeof body?.code !== "string" || !/^\d{8}$/.test(body.code)) throw denied();
  const token = await login(id, challenge, body.code);
  writeCookie(c, id, "challenge", "");
  writeCookie(c, id, "session", token);
  return ok(c, { ok: true });
});
export function clearOperatorCookies(c: Context, id: number) {
  writeCookie(c, id, "session", "");
  writeCookie(c, id, "passkey", "");
  writeCookie(c, id, "challenge", "");
}
operatorRoutes.post("/:id/logout", editorGuard, async (c) => {
  const id = operatorId(c);
  const session = editorSession(c, id);
  if (typeof session !== "string") {
    await logoutEditorial(id, session.editorial);
    return ok(c, { ok: true });
  }
  await logout(id, session);
  clearOperatorCookies(c, id);
  return ok(c, { ok: true });
});
