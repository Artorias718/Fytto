import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGoogle } from '../lib/google.js';

const reply = (status, body) => new Response(JSON.stringify(body), { status });

test('OAuth: scambio del codice, refresh condiviso, 401 e scollegamento', async t => {
  let saved = null;
  const vault = { get: async () => saved, set: async v => { saved = v; }, remove: async () => { saved = null; } };
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const g = createGoogle({ clientId: 'id', clientSecret: 'segreto', redirectUri: 'http://localhost/cb', vault });

  const { url: authUrl, flow } = g.startAuth('health');
  const url = new URL(authUrl);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.ok(url.searchParams.get('scope').split(' ').every(s => s.endsWith('.readonly')));
  await assert.rejects(g.finishAuth('codice', 'state-falso', flow), /non valida/);

  let refreshes = 0;
  let valid = 'a0';
  globalThis.fetch = async (u, opt) => {
    if (String(u).includes('/token')) {
      if (opt.body.get('grant_type') === 'authorization_code') {
        assert.ok(opt.body.get('code_verifier'));
        return reply(200, { access_token: 'a0', refresh_token: 'r', expires_in: 3600 });
      }
      refreshes++;
      valid = `a${refreshes}`;
      return reply(200, { access_token: valid, expires_in: 3600 });
    }
    return opt.headers?.Authorization === `Bearer ${valid}` ? reply(200, { ok: true }) : reply(401, { error: { message: 'scaduto' } });
  };
  await g.finishAuth('codice', url.searchParams.get('state'), flow);
  assert.equal(await g.connected(), true);
  assert.deepEqual(await g.request('GET', 'v4/x'), { ok: true });

  valid = 'revocato'; // il token salvato smette di valere: tutte le richieste devono riprendersi
  const results = await Promise.all([1, 2, 3].map(() => g.request('GET', 'v4/x')));
  assert.equal(results.length, 3);
  assert.equal(refreshes, 1, 'le richieste parallele condividono un solo refresh');
  assert.equal(saved.refresh_token, 'r', 'il refresh token viene conservato');

  await g.disconnect();
  assert.equal(await g.connected(), false);
  await assert.rejects(g.request('GET', 'v4/x'), e => e.reason === 'RECONNECT');
});
