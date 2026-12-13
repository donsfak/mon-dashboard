// Per-request timeout: answers 408 when a handler hangs, so the connection is freed.
// Routes that legitimately run longer (the ~30 s speedtest) get their own limit.

export function requestTimeout(defaultMs, overrides = {}) {
  return (req, res, next) => {
    // Express routing ignores case: match overrides the same way
    const ms = overrides[req.path.toLowerCase()] ?? defaultMs;
    res.setTimeout(ms, () => {
      if (!res.headersSent) res.status(408).json({ error: 'Request timeout' });
    });
    next();
  };
}
