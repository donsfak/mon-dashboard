// Tailscale API credentials. An OAuth client (Settings → OAuth clients, read-only "devices:core"
// scope) never expires: the dashboard trades it for an access token valid one hour and renews it
// before it lapses. An API key works too, but expires after at most 90 days — then the VPN tile
// stops until a new key is pasted. The OAuth client wins when both are set.

const TOKEN_URL = 'https://api.tailscale.com/api/v2/oauth/token';
const RENEW_BEFORE_MS = 5 * 60 * 1000;   // renew a little before the hour is up

const oauthClient = () => {
  const id = process.env.TAILSCALE_OAUTH_CLIENT_ID;
  const secret = process.env.TAILSCALE_OAUTH_CLIENT_SECRET;
  return id && secret ? { id, secret } : null;
};

// With an OAuth client, "-" names the client's own tailnet
export const tailscaleTailnet = () => process.env.TAILSCALE_TAILNET || (oauthClient() ? '-' : null);

export const tailscaleConfigured = () => Boolean(tailscaleTailnet() && (oauthClient() || process.env.TAILSCALE_API_KEY));

// Thrown when Tailscale refuses the credentials themselves: reported at once, retrying won't help
export class TailscaleAuthError extends Error {}

export function createTailscaleAuth({ fetchImpl = fetch, now = Date.now } = {}) {
  let token = null;      // { value, expiresAt }
  let pending = null;    // token request in flight, shared by concurrent callers

  const requestToken = async ({ id, secret }) => {
    const r = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(10_000)
    });
    if (r.status === 400 || r.status === 401) throw new TailscaleAuthError(`Tailscale OAuth client refused (HTTP ${r.status})`);
    if (!r.ok) throw new Error(`Tailscale OAuth HTTP ${r.status}`);
    const data = await r.json();
    if (!data.access_token) throw new Error('Tailscale OAuth: no access token');
    return { value: data.access_token, expiresAt: now() + (Number(data.expires_in) || 3600) * 1000 };
  };

  return {
    // Value for the Authorization header of a Tailscale API request
    async header() {
      const client = oauthClient();
      if (!client) {
        const key = process.env.TAILSCALE_API_KEY;
        if (!key) throw new Error('Tailscale not configured');
        return `Basic ${Buffer.from(`${key}:`).toString('base64')}`;
      }
      if (!token || token.expiresAt - RENEW_BEFORE_MS <= now()) {
        pending ??= requestToken(client).finally(() => { pending = null; });
        token = await pending;
      }
      return `Bearer ${token.value}`;
    },
    // The API refused a token (revoked client…): ask for a new one next time
    invalidate() { token = null; }
  };
}

export const tailscaleAuth = createTailscaleAuth();
