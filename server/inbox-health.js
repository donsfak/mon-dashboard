// Gmail inboxes through network blips: the last good count is served for 30 min, and an
// inbox is "unreachable" only once Google has failed for that long — counted from the last
// success, or from the first failure when none happened since the server started (else a
// restart during a blip said "no answer for 30 minutes" at once).

export const STALE_MAX_MS = 30 * 60 * 1000;

export function createInboxHealth(now = Date.now) {
  const lastGood = new Map();      // email → { count, at }
  const failingSince = new Map();  // email → first failure since the last success
  return {
    ok(email, count) {
      lastGood.set(email, { count, at: now() });
      failingSince.delete(email);
      return { count, status: 'ok' };
    },
    failed(email) {
      if (!failingSince.has(email)) failingSince.set(email, now());
      const last = lastGood.get(email);
      const since = last?.at ?? failingSince.get(email);
      if (now() - since < STALE_MAX_MS) return { count: last?.count ?? 0, status: 'ok', stale: true };
      return { count: last?.count ?? 0, status: 'unreachable' };
    }
  };
}
