// Genera in dist/ una demo statica: una pagina autonoma, senza login né server.
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const dist = new URL('dist/', root);
await mkdir(new URL('fonts/', dist), { recursive: true });
for (const f of ['app.js', 'theme.js', 'health.js', 'demo.js', 'charts.js', 'icons.js', 'measures.js', 'food.js', 'favicon.svg', 'fonts/google-sans-flex.woff2']) await cp(new URL(`public/${f}`, root), new URL(f, dist));
await writeFile(new URL('style.css', dist), (await readFile(new URL('public/style.css', root), 'utf8')).replace('url(/fonts/', 'url(fonts/'));
await writeFile(new URL('index.html', dist), (await readFile(new URL('public/index.html', root), 'utf8'))
  .replace(/<link rel="(preload|manifest|apple-touch-icon)".*\n/g, '')
  .replace(', viewport-fit=cover', '')
  .replace('<title>Fytto</title>', '<title>Fytto demo</title>\n<meta name="claude:search" content="Demo di una dashboard della salute con dati inventati: sonno, passi, calorie, attività sportive e misure corporee inserite a mano. Si sceglie il giorno e il periodo e si apre ogni metrica per vedere grafico e tabella. Card colorate, anello e pillole, in italiano. Fitness tracker, health dashboard.">')
  .replace('href="/favicon.svg"', 'href="favicon.svg"').replace('href="/style.css"', 'href="style.css"').replace('src="/theme.js"', 'src="theme.js"').replace('src="/app.js"', 'src="main.js"'));
await writeFile(new URL('main.js', dist), "globalThis.fyttoDemo = true;\nawait import('./app.js');\n");
console.log('Demo statica in dist/');
