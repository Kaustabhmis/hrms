/**
 * Current time for server-rendered pages that must reflect the moment of the request
 * (open-attempt checks, timer expiry). Kept in one helper so the intent is explicit.
 */
export function requestTimeMs(): number {
  return Date.now();
}
