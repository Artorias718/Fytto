// Client OAuth + REST per la Google Health API (https://developers.google.com/health).
import { createHash, randomBytes } from 'node:crypto';

const API = 'https://health.googleapis.com/';
const PREFIX = 'https://www.googleapis.com/auth/googlehealth.';
export const SCOPES = [
  // settings serve solo per la batteria del dispositivo
  'activity_and_fitness', 'sleep', 'mindfulness', 'settings',
].map(s => `${PREFIX}${s}.readonly`);

export class ApiError extends Error {
  constructor(message, status, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

/** Limita le richieste contemporanee per non incappare nei 429. */
function limiter(max) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= max || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => { active--; next(); });
  };
  return fn => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

/**
 * Da creare per ogni richiesta: su Vercel più istanze condividono lo stesso archivio, quindi i token non si tengono in memoria.
 * vault: { get, set, remove } per i token.
 */
export function createGoogle({ clientId, clientSecret, redirectUri, vault }) {
  const limit = limiter(6);
  let tokens; // undefined = non ancora letti
  let refreshing;

  const load = async () => (tokens === undefined ? (tokens = await vault.get()) : tokens);
  async function save(next) {
    tokens = next;
    await vault.set(next);
  }

  async function tokenRequest(params) {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
      signal: AbortSignal.timeout(20_000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (json.error === 'invalid_grant') {
        throw new ApiError('Accesso a Google scaduto o revocato: ricollega l\'account.', 401, 'RECONNECT');
      }
      throw new ApiError(json.error_description || json.error || `Errore OAuth ${res.status}`, 502);
    }
    return json;
  }
  const toTokens = json => ({
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? tokens?.refresh_token,
    expires_at: Date.now() + (json.expires_in - 60) * 1000,
  });

  async function accessToken(force = false) {
    const t = await load();
    if (!t) throw new ApiError('Account Google non collegato.', 401, 'RECONNECT');
    if (!force && t.expires_at > Date.now()) return t.access_token;
    // Un solo refresh alla volta, condiviso fra le richieste parallele.
    refreshing ??= tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token })
      .then(json => save(toTokens(json))).finally(() => { refreshing = undefined; });
    await refreshing;
    return tokens.access_token;
  }

  async function send(method, path, { query, body } = {}) {
    const url = new URL(path, API);
    for (const [k, v] of Object.entries(query ?? {})) if (v != null) url.searchParams.set(k, v);
    let token = await accessToken();
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body && { 'Content-Type': 'application/json' }),
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return res.json();
      if (res.status === 401 && !renewed) {
        renewed = true;
        token = await accessToken(true);
        continue;
      }
      if ([429, 500, 503, 504].includes(res.status) && attempt < 3) {
        await res.body?.cancel();
        await new Promise(r => setTimeout(r, 2 ** attempt * 700 + Math.random() * 400));
        continue;
      }
      const err = (await res.json().catch(() => ({}))).error ?? {};
      const reason = err.details?.find(d => d.reason)?.reason;
      const message = reason === 'ACCOUNT_NOT_LINKED'
        ? 'Questo account Google non è collegato a Google Health: apri l\'app sul telefono e accedi con lo stesso account.'
        : err.message || `Errore Google Health ${res.status}`;
      throw new ApiError(message, res.status, reason);
    }
  }

  return {
    configured: Boolean(clientId && clientSecret),
    connected: async () => Boolean(await load()),
    request: (...args) => limit(() => send(...args)),

    /** kind: 'login' (solo identità) oppure 'health' (lettura dei dati). `flow` va conservato fino al ritorno da Google. */
    startAuth(kind) {
      const random = () => randomBytes(32).toString('base64url');
      const flow = { kind, state: random(), verifier: random(), nonce: random() };
      const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        state: flow.state,
        code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
        code_challenge_method: 'S256',
        ...(kind === 'login' ? { scope: 'openid email', nonce: flow.nonce, prompt: 'select_account' }
          : { scope: SCOPES.join(' '), access_type: 'offline', prompt: 'consent' }),
      })}`;
      return { url, flow };
    },

    /** Conclude il flusso. Per 'login' restituisce l'email verificata, per 'health' salva i token. */
    async finishAuth(code, state, flow) {
      if (!code || !flow || !state || state !== flow.state) throw new ApiError('Richiesta di accesso non valida o scaduta: riprova.', 400);
      const json = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: flow.verifier });
      if (flow.kind === 'health') return save(toTokens(json));
      // Il token arriva direttamente da Google via HTTPS: basta controllarne il contenuto, non la firma.
      const id = JSON.parse(Buffer.from((json.id_token ?? '').split('.')[1] ?? 'e30', 'base64url').toString('utf8'));
      const valid = id.aud === clientId && ['https://accounts.google.com', 'accounts.google.com'].includes(id.iss)
        && id.exp * 1000 > Date.now() && id.nonce === flow.nonce && id.email_verified === true;
      if (!valid) throw new ApiError('Google non ha confermato la tua identità: riprova.', 401);
      return id.email;
    },

    async disconnect() {
      const t = await load();
      tokens = null;
      await vault.remove();
      if (t?.refresh_token) {
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST', body: new URLSearchParams({ token: t.refresh_token }), signal: AbortSignal.timeout(10_000),
        }).catch(() => {}); // il token locale è comunque già stato eliminato
      }
    },
  };
}
