const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return EMAIL_RE.test(email) ? email : null;
}

/** Codes pasted from email often contain spaces ("123 456"). */
export function cleanOtp(code: string): string {
  return code.replace(/\s+/g, "");
}

export function isValidOtp(code: string): boolean {
  return /^\d{6}$/.test(cleanOtp(code));
}

/** Only allow same-origin, in-app paths after sign-in (no open redirects). */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  return next;
}
