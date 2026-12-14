// A message for the sign-in screen after the app signed the person out on purpose (S18-D: after withdrawing).
// Kept in memory only, for 10 minutes, and dropped at the next sign-in.
let pending: { text: string; until: number } | null = null;

export function leaveAuthNotice(text: string, now = Date.now()) {
  pending = { text, until: now + 10 * 60 * 1000 };
}

export function pendingAuthNotice(now = Date.now()): string | undefined {
  return pending && pending.until > now ? pending.text : undefined;
}

export function clearAuthNotice() {
  pending = null;
}
