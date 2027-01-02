import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createHandler } from '../lib/handler.js';
import { seal, unseal } from '../lib/seal.js';

const ORIGIN = 'https://fytto.example';
const SECRET = 's'.repeat(40);
const config = { local: false, origin: ORIGIN, clientId: 'id', clientSecret: 'cs', secret: SECRET, allowedEmail: 'Io@Example.com' };

function memoryStore() {
  const kv = new Map();
  const days = new Map();
  const workouts = new Map();
  const foods = new Map();
  const meals = new Map();
  return { kv, get: async k => kv.get(k) ?? null, set: async (k, v) => { kv.set(k, v); }, remove: async k => { kv.delete(k); },
    listMeasures: async () => [...days.values()], putMeasure: async r => { days.set(r.date, r); }, removeMeasure: async d => { days.delete(d); },
    listWorkouts: async () => [...workouts.values()], putWorkout: async r => { workouts.set(r.id, r); }, removeWorkout: async id => { workouts.delete(id); },
    listFoods: async () => [...foods.values()], putFood: async r => { foods.set(r.id, r); }, removeFood: async id => { foods.delete(id); },
    listMeals: async d => [...meals.values()].filter(m => m.date === d), putMeal: async r => { meals.set(r.id, r); }, removeMeal: async id => { meals.delete(id); } };
}
function client(handle, base = ORIGIN) {
  const jar = new Map();
  return { jar, async go(path, { method = 'GET', body, origin = ORIGIN } = {}) {
    const res = await handle(new Request(base + path, { method, body, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(method !== 'GET' && origin && { origin }) } }));
    for (const c of res.headers.getSetCookie()) {
      assert.match(c, /^__Host-.*HttpOnly; SameSite=Lax; Secure$/);
      const [k, v] = c.split(';')[0].split('=');
      if (v) jar.set(k, v); else jar.delete(k);
    }
    return res;
  } };
}
const idToken = claims => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.y`;
function fakeGoogle(t, claims = {}) {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, opt) => Response.json(String(url).includes('/token')
    ? { access_token: 'segretissimo', refresh_token: 'rinnovo', expires_in: 3600, id_token: idToken({ aud: 'id', iss: 'https://accounts.google.com', exp: Date.now() / 1000 + 60, email: 'io@example.com', email_verified: true, nonce: globalThis.testNonce, ...claims }) }
    : { opt: Boolean(opt) });
}
async function signIn(c, path = '/oauth/login') {
  const auth = new URL((await c.go(path)).headers.get('location'));
  globalThis.testNonce = auth.searchParams.get('nonce');
  return c.go(`/oauth/callback?code=c&state=${auth.searchParams.get('state')}`);
}

test('senza login non si legge né si scrive nulla', async () => {
  const c = client(createHandler({ config, store: memoryStore() }));
  for (const [path, method] of [['/api/dashboard?date=2026-01-01&days=7&tz=Europe/Rome', 'GET'], ['/api/measures', 'GET'], ['/api/measures/2026-01-01', 'PUT'], ['/api/measures/2026-01-01', 'DELETE'], ['/api/workouts', 'GET'], ['/api/workouts/0f8fad5b-d9cb-469f-a165-70867728950e', 'PUT'], ['/api/workouts/0f8fad5b-d9cb-469f-a165-70867728950e', 'DELETE'], ['/api/foods', 'GET'], ['/api/meals?date=2026-01-01', 'GET'], ...['foods', 'meals'].flatMap(k => ['PUT', 'DELETE'].map(m => [`/api/${k}/0f8fad5b-d9cb-469f-a165-70867728950e`, m])), ['/api/disconnect', 'POST'], ['/api/index?route=/api/measures', 'GET']]) {
    const res = await c.go(path, { method, body: method === 'PUT' ? '{"weight":70}' : undefined });
    assert.equal(res.status, 401, path);
    assert.equal((await res.json()).reason, 'LOGIN');
  }
  const status = await (await c.go('/api/status')).json();
  assert.deepEqual([status.signedIn, status.connected], [false, false]);
  assert.equal((await c.go('/oauth/start')).headers.get('location'), `${ORIGIN}/`);
});

test('il proprietario entra, collega Google e gestisce le misure', async t => {
  fakeGoogle(t);
  const store = memoryStore();
  const c = client(createHandler({ config, store }));
  assert.equal((await signIn(c)).headers.get('location'), `${ORIGIN}/`);
  assert.equal((await (await c.go('/api/status')).json()).signedIn, true);

  await signIn(c, '/oauth/start');
  assert.equal((await (await c.go('/api/status')).json()).connected, true);
  assert.ok(!store.kv.get('google').includes('segretissimo'), 'nel database il token è cifrato');

  const put = (body, opt) => c.go('/api/index?route=/api/measures/2026-01-01', { method: 'PUT', body, ...opt });
  assert.equal((await put('{"weight":70.5}')).status, 200);
  assert.deepEqual(await (await c.go('/api/measures')).json(), [{ date: '2026-01-01', weight: 70.5 }]);
  assert.equal((await put('{"weight":7000}')).status, 400);
  assert.equal((await put('{')).status, 400);
  assert.equal((await put('x'.repeat(20000))).status, 413);
  assert.equal((await put('{"weight":1}', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await put('{"weight":1}', { origin: null })).status, 403);
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
  const rep = (body, to = id) => c.go(`/api/workouts/${to}`, { method: 'PUT', body: JSON.stringify(body) });
  assert.equal((await rep({ date: '2026-01-01', time: '18:30', pullups: 12, dips: 0, altro: 1 })).status, 200);
  assert.deepEqual(await (await c.go('/api/workouts')).json(), [{ id, date: '2026-01-01', pullups: 12, time: '18:30' }]);
  for (const bad of [{ date: '2026-01-01' }, { date: '2026-02-31', dips: 5 }, { date: '2026-01-01', dips: 2.5 }, { date: '2026-01-01', dips: -1 }, { date: '2026-01-01', dips: '5' }, null]) assert.equal((await rep(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await rep({ date: '2026-01-01', dips: 5 }, 'abc')).status, 400);
  assert.equal((await c.go(`/api/workouts/${id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual(await (await c.go('/api/workouts')).json(), []);

  const send = (kind, body, to = id) => c.go(`/api/${kind}/${to}`, { method: 'PUT', body: JSON.stringify(body) });
  const rice = { name: ' Riso  basmati ', kcal: 350, protein: 7, fat: 0.6 };
  assert.equal((await send('foods', { ...rice, altro: 1 })).status, 200);
  assert.deepEqual(await (await c.go('/api/foods')).json(), [{ id, name: 'Riso basmati', kcal: 350, protein: 7, fat: 0.6 }]);
  for (const bad of [null, { ...rice, name: ' ' }, { ...rice, name: 'x'.repeat(61) }, { ...rice, kcal: undefined }, { ...rice, kcal: '350' }, { ...rice, fat: -1 }, { ...rice, protein: 60, fat: 60 }, { ...rice, kcal: 20, protein: 30 }, { ...rice, name: 'kJ', kcal: 900, protein: 7, fat: 1 }]) assert.equal((await send('foods', bad)).status, 400, JSON.stringify(bad));
  for (const bad of [{ ...rice, carbs: '78' }, { ...rice, carbs: -1 }, { ...rice, carbs: 95 }]) assert.equal((await send('foods', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await send('foods', { ...rice, carbs: 78 })).status, 200);
  assert.equal((await (await c.go('/api/foods')).json())[0].carbs, 78);
  const entry = { ...rice, date: '2026-01-01', meal: 'lunch', grams: 80 };
  assert.equal((await send('meals', entry)).status, 200);
  for (const bad of [{ ...entry, meal: 'toString' }, { ...entry, grams: 0 }, { ...entry, grams: '80' }, { ...entry, date: '2026-02-31' }]) assert.equal((await send('meals', bad)).status, 400, JSON.stringify(bad));
  assert.equal((await send('meals', entry, 'abc')).status, 400);
  assert.equal((await c.go(`/api/foods/${id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await (await c.go('/api/meals?date=2026-01-01')).json())[0].name, 'Riso basmati', 'il pasto resta anche senza l\'alimento');
  assert.deepEqual(await (await c.go('/api/meals?date=2026-01-02')).json(), []);
  assert.equal((await c.go('/api/meals')).status, 400);
  assert.equal((await c.go(`/api/meals/${id}`, { method: 'DELETE' })).status, 200);
  assert.deepEqual(await (await c.go('/api/meals?date=2026-01-01')).json(), []);
  assert.equal((await c.go('/api/dashboard?date=2026-01-01&days=7&tz=Marte/Base')).status, 400);
  assert.equal((await c.go('/api/dashboard?date=2026-01-01&days=7&tz=Europe/Rome')).status, 200);

  await c.go('/api/logout', { method: 'POST' });
  assert.equal((await c.go('/api/measures')).status, 401);
});

test('altri account e risposte non valide vengono respinti', async t => {
  for (const claims of [{ email: 'altro@example.com' }, { email_verified: false }, { aud: 'altra-app' }, { nonce: 'x' }, { exp: 1 }, { iss: 'https://evil.example' }]) {
    fakeGoogle(t, claims);
    const c = client(createHandler({ config, store: memoryStore() }));
    assert.match((await signIn(c)).headers.get('location'), /\?error=/, JSON.stringify(claims));
    assert.equal((await c.go('/api/measures')).status, 401);
  }
  fakeGoogle(t);
  const c = client(createHandler({ config, store: memoryStore() }));
  await c.go('/oauth/login');
  assert.match((await c.go('/oauth/callback?code=c&state=falso')).headers.get('location'), /\?error=/);
  assert.equal((await c.go('/api/measures')).status, 401);
});

test('cookie falsificati, scaduti o di altro tipo non valgono', async () => {
  const c = client(createHandler({ config, store: memoryStore() }));
  const me = { email: 'io@example.com' };
  for (const cookie of ['abc', seal('altro-segreto', 'session', me, 60), seal(SECRET, 'flow', me, 60), seal(SECRET, 'session', me, -1), seal(SECRET, 'session', { email: 'altro@example.com' }, 60)]) {
    c.jar.set('__Host-fytto_session', cookie);
    assert.equal((await c.go('/api/measures')).status, 401);
  }
  c.jar.set('__Host-fytto_session', seal(SECRET, 'session', me, 60));
  assert.equal((await c.go('/api/measures')).status, 200);
  assert.equal(unseal(SECRET, 'x', undefined), null);
});

test('senza email autorizzata non entra nessuno', async () => {
  const c = client(createHandler({ config: { ...config, allowedEmail: '' }, store: memoryStore() }));
  for (const email of ['', undefined]) {
    c.jar.set('__Host-fytto_session', seal(SECRET, 'session', { email }, 60));
    assert.equal((await c.go('/api/measures')).status, 401);
  }
});

test('in locale: nessun login, ma solo da questo computer', async () => {
  const handle = createHandler({ config: { ...config, local: true, origin: 'http://localhost:5173' }, store: memoryStore() });
  assert.equal((await handle(new Request('http://localhost:5173/api/measures'))).status, 200);
  assert.equal((await handle(new Request('http://evil.example/api/measures'))).status, 403);
});

test('il service worker conosce tutti i file dell\'interfaccia', async () => {
  const sw = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const f of await readdir(new URL('../public/', import.meta.url))) {
    if (/\.(js|css)$/.test(f) && f !== 'sw.js') assert.ok(sw.includes(`'/${f}'`), f);
  }
});
