// After the provider timeout a crashed worker can leave an orphaned claim.
// Expiry permits erasure, never a retry or an assumption of non-delivery.
export const staleAfter = 10 * 60_000;
export const repeatKind = "notification-repeat";
export const testKind = "notification-test";
