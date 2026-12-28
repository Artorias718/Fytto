// Server per lo sviluppo su questo computer: niente login, dati in data/. Online si usa api/index.js.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandler } from '../lib/handler.js';
import { createFileStore } from '../lib/store.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
try { process.loadEnvFile(join(ROOT, '.env')); } catch (e) { if (e.code !== 'ENOENT') throw e; }

const PORT = Number(process.env.PORT || 5173);
const ORIGIN = `http://localhost:${PORT}`;
const PUBLIC = join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
// Le stesse intestazioni di Vercel, così un blocco della CSP si nota già qui.
const HEADERS = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8')).headers[0].headers;

const handler = createHandler({
  store: createFileStore(join(ROOT, 'data')),
  config: { local: true, origin: ORIGIN, clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, secret: randomBytes(32).toString('hex') },
});

async function readFileFor(pathname) {
  const file = normalize(join(PUBLIC, pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC + sep)) return null;
  try { return { data: await readFile(file), type: MIME[extname(file)] ?? 'application/octet-stream' }; }
  catch (e) { if (['ENOENT', 'EISDIR'].includes(e.code)) return null; throw e; }
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    for (const { key, value } of HEADERS) res.setHeader(key, value);
    if (/^\/(api|oauth)\//.test(url.pathname)) {
      const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Response(req).arrayBuffer();
      const out = await handler(new Request(url, { method: req.method, headers: req.headers, body }));
      res.statusCode = out.status;
      out.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v); });
      const cookies = out.headers.getSetCookie();
      if (cookies.length) res.setHeader('Set-Cookie', cookies);
      return res.end(Buffer.from(await out.arrayBuffer()));
    }
    const file = await readFileFor(url.pathname);
    res.writeHead(file ? 200 : 404, { 'Content-Type': file?.type ?? 'text/plain', 'Cache-Control': 'no-cache' });
    res.end(file?.data ?? 'Non trovato');
  } catch (e) {
    console.error(e);
    res.writeHead(400).end();
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Fytto: ${ORIGIN}`));
