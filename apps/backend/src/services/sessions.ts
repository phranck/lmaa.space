import { lt, lte } from "drizzle-orm";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { passkeyChallenges } from "../db/passkey-schema.js";
import { operatorAccess, sessions } from "../db/schema.js";
import { logger } from "../lib/logger.js";

/** Remove expired credentials without fetching identifiers or pending email addresses. */
async function cleanupExpiredSessions() {
  const now = new Date();
  const [admin, operator] = await Promise.all([
    db.delete(sessions).where(lt(sessions.expiresAt, now)),
    db.delete(operatorAccess).where(lte(operatorAccess.expiresAt, now)),
    db.delete(passkeyChallenges).where(lte(passkeyChallenges.expiresAt, now)),
  ]);
  return { purged: admin.count, operatorPurged: operator.count };
}

/**
 * Start automatic session cleanup job.
 * Runs every 1 hour (configurable via env var).
 */
export function startSessionCleanupJob(): NodeJS.Timeout {
  const intervalMs = env.SESSION_CLEANUP_INTERVAL_MS;

  const timer = setInterval(async () => {
    try {
      const { purged, operatorPurged } = await cleanupExpiredSessions();
      if (purged > 0 || operatorPurged > 0) {
        logger.info({ purged, operatorPurged }, "Purged expired sessions and operator credentials");
      }
    } catch (error) {
      logger.error({ err: error }, "session cleanup error");
    }
  }, intervalMs);

  logger.info({ intervalMs }, "session cleanup job started");
  return timer;
}
