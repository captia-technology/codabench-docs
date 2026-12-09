#!/usr/bin/env node
/**
 * Sirve `build/` en local DETRÁS del `middleware.js` real, como haría Vercel, contra los emuladores.
 *
 *     FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:19099 FIRESTORE_EMULATOR_HOST=127.0.0.1:18080 \
 *     DOCS_FIREBASE_PROYECTO=demo-captia-docs DOCS_AUTZ_SECRETO=<32+ caracteres> \
 *     node acceso/pruebas/servidor-local.mjs [--puerto 3999] [--build build]
 *
 * Solo para pruebas: se niega a arrancar sin emuladores, así que nunca habla con Firebase real.
 * `npm start` de Docusaurus NO ejecuta el middleware; este servidor sí.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.xml': 'application/xml',
  '.pdf': 'application/pdf', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

/** Resuelve una ruta como `cleanUrls` + `trailingSlash: false` de Vercel. */
function fichero(build, ruta) {
  const limpia = normalize(decodeURIComponent(ruta)).replace(/^([/\\])+/, '');
  const base = resolve(build, limpia);
  if (!base.startsWith(resolve(build))) return null;
  for (const c of [base, `${base}.html`, join(base, 'index.html')]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

export async function arrancar({ raiz = process.cwd(), puerto = 3999, build = 'build' } = {}) {
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST || !process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error('servidor-local: solo arranca con los emuladores (FIREBASE_AUTH_EMULATOR_HOST y FIRESTORE_EMULATOR_HOST)');
  }
  const middleware = (await import(pathToFileURL(join(raiz, 'middleware.js')).href)).default;
  const dirBuild = resolve(raiz, build);
  const servidor = createServer(async (req, res) => {
    try {
      const cuerpo = req.method === 'POST' ? await new Promise((ok) => { const t = []; req.on('data', (d) => t.push(d)); req.on('end', () => ok(Buffer.concat(t))); }) : undefined;
      const cabeceras = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') cabeceras.set(k, v);
      const url = `http://${req.headers.host}${req.url}`;
      const r = await middleware(new Request(url, { method: req.method, headers: cabeceras, body: cuerpo }));
      const cookies = r.headers.getSetCookie();
      if (r.headers.get('x-middleware-next') === '1') {
        const f = fichero(dirBuild, new URL(url).pathname);
        const contenido = f ? readFileSync(f) : (existsSync(join(dirBuild, '404.html')) ? readFileSync(join(dirBuild, '404.html')) : Buffer.from('404'));
        res.writeHead(f ? 200 : 404, { 'content-type': TIPOS[extname(f ?? '.html')] ?? 'application/octet-stream', 'set-cookie': cookies });
        res.end(contenido);
        return;
      }
      const salida = {};
      r.headers.forEach((v, k) => { if (k !== 'set-cookie') salida[k] = v; });
      res.writeHead(r.status, { ...salida, 'set-cookie': cookies });
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(`error del servidor local: ${e.message}\n`);
    }
  });
  await new Promise((ok) => servidor.listen(puerto, '127.0.0.1', ok));
  return servidor;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
  const puerto = Number(arg('--puerto', 3999));
  arrancar({ puerto, build: arg('--build', 'build') }).then(
    () => console.log(`Sirviendo build/ detrás del middleware en http://127.0.0.1:${puerto} (Ctrl+C para parar)`),
    (e) => { console.error(e.message); process.exit(2); },
  );
}
