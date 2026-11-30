/**
 * Wrong API tokens, counted per caller address for one hour, in this process's memory.
 *
 * Tokens are long random strings, so guessing one is not practical; this is a second line. After
 * LIMIT wrong tokens from one address, every API call from that address is refused until the hour
 * is up, valid token or not, so a guesser learns nothing more. Each app process counts for itself.
 */
export const BAD_TOKEN_LIMIT = 30;
const HOUR = 3_600_000;
const failures = new Map<string, { start: number; count: number }>();

function current(address: string, now: number) {
  const entry = failures.get(address);
  if (!entry || now - entry.start >= HOUR) return null;
  return entry;
}

/** Seconds until this address may call again, or 0 when it is not blocked. */
export function badTokenBlock(address: string | null, now = Date.now()) {
  const entry = current(address ?? "unknown", now);
  if (!entry || entry.count < BAD_TOKEN_LIMIT) return 0;
  return Math.max(1, Math.ceil((entry.start + HOUR - now) / 1000));
}

export function recordBadToken(address: string | null, now = Date.now()) {
  const key = address ?? "unknown";
  if (failures.size > 5000)
    for (const [k, entry] of failures)
      if (now - entry.start >= HOUR) failures.delete(k);
  const entry = current(key, now);
  if (entry) entry.count++;
  else failures.set(key, { start: now, count: 1 });
}

/** Tests only. */
export const resetBadTokens = () => failures.clear();
