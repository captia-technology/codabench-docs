/**
 * Batería obligatoria del SITIO (docs-meta/13, sección 10): el `middleware.js` y el
 * `acceso.config.mjs` REALES de este repositorio, tal como los ejecuta Vercel, con Google sustituido
 * a nivel HTTP por el doble de `google-falso.mjs`.
 *
 * Es la misma en todas las documentaciones; lo que cambia es lo que se espera, según el tipo del
 * sitio. Cada persona de prueba es un caso de la regla de acceso.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { crearGoogleFalso, sembrarPersonas, ESPERADO } from './google-falso.mjs';
import { cliente, entornoPruebas, pasa } from './apoyo.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const config = (await import(pathToFileURL(join(RAIZ, 'acceso.config.mjs')).href)).default;
const TENANT = config.tenant ?? 'tenant_pruebas';
const HOST = config.tipo === 'GENERAL' ? 'https://docs.captia.ai' : `https://${config.sitio}.docs.captia.ai`;

const g = crearGoogleFalso();
const p = sembrarPersonas(g, TENANT);
let middleware;

before(async () => {
  // El middleware real lee process.env y globalThis.fetch en su primera petición.
  Object.assign(process.env, entornoPruebas());
  for (const n of ['FIREBASE_AUTH_EMULATOR_HOST', 'FIRESTORE_EMULATOR_HOST', 'VERCEL', 'VERCEL_ENV', 'DOCS_GCP_WIF_PROVEEDOR', 'DOCS_GCP_CUENTA_SERVICIO']) {
    delete process.env[n];
  }
  globalThis.fetch = g.fetch;
  const silenciar = () => {};
  console.warn = silenciar;
  console.info = silenciar;
  console.error = silenciar;
  middleware = (await import(pathToFileURL(join(RAIZ, 'middleware.js')).href)).default;
});

const correo = (persona) => g.usuarios.get(p[persona]).email;

test(`${config.sitio} (${config.tipo}${config.tenant ? `, ${config.tenant}` : ''}): sin sesión no se sirve nada`, async () => {
  const c = cliente(middleware, HOST);
  assert.equal((await c.navegar('/')).status, 303);
  for (const ruta of ['/assets/js/main.js', '/img/logo.png', '/search-index.json', '/sitemap.xml', '/files/documento.pdf', '/404.html']) {
    const r = await c.pedir(ruta);
    assert.equal(r.status, 401, ruta);
    assert.equal(r.headers.get('www-authenticate'), null, ruta);
  }
  const acceso = await c.navegar('/acceso');
  assert.equal(acceso.status, 200);
  assert.match(await acceso.text(), new RegExp(config.marca.titulo));
});

for (const [persona, entra] of Object.entries(ESPERADO[config.tipo])) {
  test(`${config.sitio}: ${persona} ${entra ? 'entra' : 'NO entra'}`, async () => {
    const c = cliente(middleware, HOST);
    const r = await c.entrar(correo(persona), undefined, '/pagina');
    assert.equal(r.status, entra ? 303 : 403, persona);
    for (const ruta of ['/pagina', '/assets/js/main.js', '/search-index.json']) {
      const res = await c.pedir(ruta);
      assert.equal(pasa(res), entra, `${persona} ${ruta}`);
    }
  });
}

test(`${config.sitio}: una cuenta desactivada no puede entrar`, async () => {
  const c = cliente(middleware, HOST);
  assert.equal((await c.entrar(correo('desactivado'))).status, 401);
  assert.equal(c.tarro.tamano, 0);
});

if (config.tipo === 'TENANT_PRIVATE') {
  test(`${config.sitio}: un tenant suspendido cierra su documentación`, async () => {
    const antes = g.docs.get(`tenants/${TENANT}`);
    g.docs.set(`tenants/${TENANT}`, { status: 'suspended' });
    try {
      assert.equal((await cliente(middleware, HOST).entrar(correo('miembro'))).status, 403);
    } finally {
      g.docs.set(`tenants/${TENANT}`, antes);
    }
  });
}

test(`${config.sitio}: /salir cierra la sesión del sitio`, async () => {
  const c = cliente(middleware, HOST);
  await c.entrar(correo('miembro'));
  assert.ok(pasa(await c.pedir('/pagina')));
  await c.navegar('/salir');
  assert.equal(c.tarro.tamano, 0);
  assert.equal((await c.pedir('/assets/js/main.js')).status, 401);
});
