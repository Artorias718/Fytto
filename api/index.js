// Punto di ingresso su Vercel: vercel.json manda qui /api/* e /oauth/*.
import { neon } from '@neondatabase/serverless';
import { createHandler } from '../lib/handler.js';
import { createPgStore } from '../lib/store.js';

const env = process.env;
const REQUIRED = ['DATABASE_URL', 'SESSION_SECRET', 'ALLOWED_EMAIL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'VERCEL_PROJECT_PRODUCTION_URL'];
const missing = REQUIRED.filter(k => !env[k]?.trim());
if (env.SESSION_SECRET && env.SESSION_SECRET.trim().length < 32) missing.push('SESSION_SECRET (almeno 32 caratteri)');

function build() {
  const sql = neon(env.DATABASE_URL);
  return createHandler({
    store: createPgStore((text, params) => sql.query(text, params)),
    config: {
      local: false,
      origin: `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`,
      clientId: env.GOOGLE_CLIENT_ID.trim(),
      clientSecret: env.GOOGLE_CLIENT_SECRET.trim(),
      secret: env.SESSION_SECRET.trim(),
      allowedEmail: env.ALLOWED_EMAIL,
    },
  });
}
// Con la configurazione incompleta non si espone nulla.
const handle = missing.length
  ? () => Response.json({ error: `Configurazione incompleta su Vercel. Mancano: ${missing.join(', ')}` }, { status: 500 })
  : build();

export default { fetch: request => handle(request) };
