// Tutte le rotte dinamiche, come funzione standard Request -> Response: la usano sia Vercel sia il server locale.
import { getDashboard } from '../public/health.js';
import { cleanEntry, cleanFood } from '../public/food.js';
import { cleanRecord, cleanWorkout, isDate } from '../public/measures.js';
import { ApiError, createGoogle } from './google.js';
import { seal, unseal } from './seal.js';

const MONTH = 30 * 86_400;

/**
 * config: { local, origin, clientId, clientSecret, secret, allowedEmail }
 * Con local = true non c'è login: il server ascolta solo su questo computer.
 */
export function createHandler({ config, store }) {
  const { local, origin, clientId, clientSecret, secret } = config;
  const host = new URL(origin).host;
  const origins = local ? [origin, origin.replace('localhost', '127.0.0.1')] : [origin];
  const secure = origin.startsWith('https:');
  const cookieName = name => `${secure ? '__Host-' : ''}fytto_${name}`;
  const setCookie = (name, value, maxAge) => `${cookieName(name)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  const readCookie = (req, name) => {
    const prefix = `${cookieName(name)}=`;
    const found = (req.headers.get('cookie') ?? '').split('; ').find(c => c.startsWith(prefix));
    return found ? unseal(secret, name, found.slice(prefix.length)) : null;
  };
  const isOwner = email => Boolean(email && config.allowedEmail) && email.toLowerCase() === config.allowedEmail.trim().toLowerCase();

  // Online i token di Google sono cifrati: chi leggesse il database non potrebbe usarli.
  const vault = local
    ? { get: () => store.get('google'), set: v => store.set('google', v), remove: () => store.remove('google') }
    : { get: async () => unseal(secret, 'google', await store.get('google')), set: v => store.set('google', seal(secret, 'google', v)), remove: () => store.remove('google') };

  function reply(status, body, headers = {}) {
    return new Response(body == null ? null : JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
    });
  }
  function redirect(to, ...cookies) {
    const headers = new Headers({ Location: to, 'Cache-Control': 'no-store' });
    for (const c of cookies) headers.append('Set-Cookie', c);
    return new Response(null, { status: 302, headers });
  }

  async function readJson(req) {
    const text = await req.text();
    if (text.length > 10_000) throw new ApiError('Richiesta troppo grande.', 413);
    try { return JSON.parse(text); } catch { throw new ApiError('Richiesta non valida.', 400); }
  }

  async function route(req) {
    const url = new URL(req.url);
    const q = url.searchParams;
    const path = q.get('route') ?? url.pathname; // "route" viene dal rewrite in vercel.json
    const google = createGoogle({ clientId, clientSecret, redirectUri: `${origin}/oauth/callback`, vault });
    const signedIn = local || isOwner(readCookie(req, 'session')?.email);

    if (local && ![host, host.replace('localhost', '127.0.0.1')].includes(url.host)) throw new ApiError('Host non consentito.', 403);
    if (req.method !== 'GET' && !origins.includes(req.headers.get('origin'))) throw new ApiError('Origine non consentita.', 403);
    if (path.startsWith('/oauth/') && url.host !== host) return redirect(`${origin}${path === '/oauth/callback' ? '/' : path}`);
    const is = (method, p) => req.method === method && path === p;

    if (is('GET', '/api/status')) {
      return reply(200, { local, configured: google.configured, signedIn, connected: signedIn && await google.connected(), redirectUri: `${origin}/oauth/callback` });
    }
    if (is('GET', '/oauth/login') || is('GET', '/oauth/start')) {
      if (!google.configured || (local && path === '/oauth/login')) return redirect(`${origin}/`);
      if (!signedIn && path === '/oauth/start') return redirect(`${origin}/`);
      const start = google.startAuth(path === '/oauth/login' ? 'login' : 'health');
      return redirect(start.url, setCookie('flow', seal(secret, 'flow', start.flow, 600), 600));
    }
    if (is('GET', '/oauth/callback')) {
      const done = setCookie('flow', '', 0);
      try {
        if (q.get('error')) throw new ApiError(q.get('error') === 'access_denied' ? 'Accesso negato dalla schermata di Google.' : 'Google ha interrotto l\'accesso: riprova.', 400);
        const flow = readCookie(req, 'flow');
        if (flow?.kind === 'health' && !signedIn) throw new ApiError('Prima accedi a Fytto.', 401);
        const email = await google.finishAuth(q.get('code'), q.get('state'), flow);
        if (flow.kind === 'health') return redirect(`${origin}/`, done);
        if (!isOwner(email)) throw new ApiError('Questo account non è autorizzato.', 403);
        return redirect(`${origin}/`, done, setCookie('session', seal(secret, 'session', { email }, MONTH), MONTH));
      } catch (e) {
        if (!(e instanceof ApiError)) console.error(e);
        return redirect(`${origin}/?error=${encodeURIComponent(e instanceof ApiError ? e.message : 'Accesso non riuscito: riprova.')}`, done);
      }
    }
    if (is('POST', '/api/logout')) return reply(200, { ok: true }, { 'Set-Cookie': setCookie('session', '', 0) });

    // Da qui in poi serve il login: ogni nuova rotta va aggiunta sotto questa riga.
    if (!signedIn) throw new ApiError('Accedi per vedere i tuoi dati.', 401, 'LOGIN');

    if (is('GET', '/api/dashboard')) {
      const [date, days, tz] = [q.get('date'), Number(q.get('days')), q.get('tz')];
      let zone;
      try { zone = tz && new Intl.DateTimeFormat('en', { timeZone: tz }).resolvedOptions().timeZone; } catch { /* fuso sconosciuto */ }
      if (!isDate(date) || ![7, 30, 90].includes(days) || !zone) throw new ApiError('Parametri non validi.', 400);
      return reply(200, await getDashboard(google, date, days, zone));
    }
    if (is('GET', '/api/measures')) return reply(200, await store.listMeasures());
    const day = path.match(/^\/api\/measures\/([\d-]+)$/)?.[1];
    if (day && req.method === 'PUT') {
      const input = await readJson(req);
      let record;
      try { record = cleanRecord(day, input); } catch (e) { throw new ApiError(e.message, 400); }
      await store.putMeasure(record);
      return reply(200, { ok: true });
    }
    if (day && req.method === 'DELETE') {
      await store.removeMeasure(day);
      return reply(200, { ok: true });
    }
    if (is('GET', '/api/workouts')) return reply(200, await store.listWorkouts());
    const workout = path.match(/^\/api\/workouts\/([\da-f-]+)$/)?.[1];
    if (workout && req.method === 'PUT') {
      const input = await readJson(req);
      let record;
      try { record = cleanWorkout(workout, input); } catch (e) { throw new ApiError(e.message, 400); }
      await store.putWorkout(record);
      return reply(200, { ok: true });
    }
    if (workout && req.method === 'DELETE') {
      await store.removeWorkout(workout);
      return reply(200, { ok: true });
    }
    if (is('GET', '/api/foods')) return reply(200, await store.listFoods());
    if (is('GET', '/api/meals')) {
      if (!isDate(q.get('date'))) throw new ApiError('Data non valida.', 400);
      return reply(200, await store.listMeals(q.get('date')));
    }
    const [, kind, id] = path.match(/^\/api\/(foods|meals)\/([\da-f-]+)$/) ?? [];
    if (kind && req.method === 'PUT') {
      const input = await readJson(req);
      let record;
      try { record = (kind === 'foods' ? cleanFood : cleanEntry)(id, input); } catch (e) { throw new ApiError(e.message, 400); }
      await (kind === 'foods' ? store.putFood(record) : store.putMeal(record));
      return reply(200, { ok: true });
    }
    if (kind && req.method === 'DELETE') {
      await (kind === 'foods' ? store.removeFood(id) : store.removeMeal(id));
      return reply(200, { ok: true });
    }
    if (is('POST', '/api/disconnect')) {
      await google.disconnect();
      return reply(200, { ok: true });
    }
    throw new ApiError('Non trovato.', 404);
  }

  return async req => {
    try { return await route(req); } catch (e) {
      if (e instanceof ApiError) return reply(e.status, { error: e.message, reason: e.reason });
      console.error(e);
      return reply(500, { error: 'Errore interno: riprova fra poco.' });
    }
  };
}
