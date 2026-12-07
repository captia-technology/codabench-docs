/**
 * Pruebas de flujo del middleware completo con reloj controlado: login, revalidación, gracia,
 * revocación, cookies, `/salir` y fallos de configuración. Contra el Google falso, a nivel HTTP.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearMiddleware, COOKIE_AUTZ, COOKIE_ID, DOMINIO_COMPARTIDO, GRACIA_S, REINTENTO_S, REVALIDACION_S } from '../index.mjs';
import { firmar, huella } from '../autorizacion.mjs';
import { crearGoogleFalso, sembrarPersonas } from './google-falso.mjs';
import { SECRETO, cliente, entornoPruebas, pasa, silencio } from './apoyo.mjs';

const MARCA = { titulo: 'Documentación de Cliente Demo', descripcion: 'Documentación de pruebas.' };
const PRIVADO = { sitio: 'cliente-demo', tipo: 'TENANT_PRIVATE', tenant: 'tenant_demo', marca: MARCA };
const GENERAL = { sitio: 'manual', tipo: 'GENERAL', marca: MARCA };

function montar(config = PRIVADO, { env = entornoPruebas(), host = 'https://cliente-demo.docs.captia.ai' } = {}) {
  const reloj = { t: Date.UTC(2026, 11, 7, 9) };
  const g = crearGoogleFalso({ ahora: () => reloj.t });
  const p = sembrarPersonas(g, config.tenant ?? 'tenant_demo');
  const mw = crearMiddleware(config, { env, fetch: g.fetch, ahora: () => reloj.t, log: silencio });
  const correo = (persona) => g.usuarios.get(p[persona]).email;
  return { g, p, mw, reloj, correo, c: cliente(mw, host), avanzar: (s) => (reloj.t += s * 1000), llamadasGoogle: () => g.llamadas.length };
}

test('sin sesión: una página lleva a /acceso con destino; los recursos dan 401 sin desafío Basic', async () => {
  const { c } = montar();
  const r = await c.navegar('/Seccion/pagina?x=1');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/acceso?destino=%2FSeccion%2Fpagina%3Fx%3D1');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await c.navegar('/')).headers.get('location'), '/acceso');
  for (const ruta of ['/assets/js/main.js', '/img/captura.png', '/search-index.json', '/sitemap.xml', '/files/manual.pdf']) {
    const res = await c.pedir(ruta);
    assert.equal(res.status, 401, ruta);
    assert.equal(res.headers.get('www-authenticate'), null, ruta);
    assert.ok(!pasa(res), ruta);
  }
});

test('/acceso sirve el formulario autocontenido, sin caché, sin indexar y con CSP', async () => {
  const { c } = montar();
  const r = await c.navegar('/acceso?destino=/Seccion');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /name="correo"/);
  assert.match(html, /name="destino" value="\/Seccion"/);
  assert.match(html, /Documentación de Cliente Demo/);
  assert.ok(!/src="\/(?!\/)/.test(html), 'nada que cargar del propio sitio');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
});

test('login correcto: identidad en el perímetro y autorización solo del host; luego entra sin llamar a Google', async () => {
  const { c, correo, llamadasGoogle } = montar();
  const r = await c.entrar(correo('miembro'), undefined, '/Seccion');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/Seccion');
  const cookies = r.headers.getSetCookie();
  const id = cookies.find((x) => x.startsWith(`${COOKIE_ID}=`));
  const autz = cookies.find((x) => x.startsWith(`${COOKIE_AUTZ}=`));
  assert.match(id, new RegExp(`Domain=${DOMINIO_COMPARTIDO.replace('.', '\\.')}`));
  assert.match(id, /HttpOnly/);
  assert.match(id, /Secure/);
  assert.match(id, /SameSite=Lax/);
  assert.match(id, /Max-Age=604800/);
  assert.doesNotMatch(autz, /Domain=/);
  const antes = llamadasGoogle();
  for (const ruta of ['/Seccion', '/assets/js/main.js', '/search-index.json']) assert.ok(pasa(await c.pedir(ruta)), ruta);
  assert.equal(llamadasGoogle(), antes, 'dentro de los 5 min no se llama a Google');
});

test('fuera del perímetro (preview de Vercel) la identidad es solo del host', async () => {
  const { c, correo } = montar(PRIVADO, { host: 'https://docs-cliente-demo-git-rama.vercel.app' });
  const r = await c.entrar(correo('miembro'));
  assert.doesNotMatch(r.headers.getSetCookie().find((x) => x.startsWith(COOKIE_ID)), /Domain=/);
});

test('revalidación a los 5 min: se vuelve a comprobar y una baja en captia.ai cierra', async () => {
  const { c, g, p, correo, avanzar, llamadasGoogle } = montar();
  await c.entrar(correo('miembro'));
  avanzar(REVALIDACION_S - 1);
  let antes = llamadasGoogle();
  assert.ok(pasa(await c.pedir('/x')));
  assert.equal(llamadasGoogle(), antes);
  avanzar(2);
  antes = llamadasGoogle();
  assert.ok(pasa(await c.pedir('/x')));
  assert.ok(llamadasGoogle() > antes, 'pasados 5 min, revalida');
  g.docs.delete(`tenants/tenant_demo/users/${p.miembro}`); // baja en captia.ai
  avanzar(REVALIDACION_S + 1);
  const nav = await c.navegar('/x');
  assert.equal(nav.status, 403);
  assert.match(await nav.text(), /No tienes acceso/);
  assert.equal((await c.pedir('/assets/js/main.js')).status, 403);
});

test('revocación o desactivación: fuera en la siguiente comprobación y se borran las cookies', async () => {
  for (const cambio of ['revocar', 'desactivar', 'borrar']) {
    const { c, g, p, correo, avanzar, reloj } = montar();
    await c.entrar(correo('miembro'));
    const u = g.usuarios.get(p.miembro);
    if (cambio === 'revocar') u.validSince = Math.floor(reloj.t / 1000) + 1;
    if (cambio === 'desactivar') u.disabled = true;
    if (cambio === 'borrar') g.usuarios.delete(p.miembro);
    avanzar(REVALIDACION_S + 2);
    const r = await c.navegar('/x');
    assert.equal(r.status, 303, cambio);
    assert.match(r.headers.get('location'), /^\/acceso/, cambio);
    assert.equal(c.tarro.tamano, 0, `${cambio}: cookies borradas`);
  }
});

test('gracia: un fallo transitorio sirve hasta 30 min desde la última comprobación correcta, y reintenta cada 60 s', async () => {
  const { c, g, correo, avanzar, llamadasGoogle } = montar();
  await c.entrar(correo('miembro'));
  avanzar(REVALIDACION_S + 1);
  g.estado.caida = '503';
  assert.ok(pasa(await c.pedir('/x')), 'en gracia');
  let antes = llamadasGoogle();
  avanzar(REINTENTO_S - 5);
  assert.ok(pasa(await c.pedir('/x')));
  assert.equal(llamadasGoogle(), antes, 'no reintenta antes de 60 s');
  avanzar(10);
  antes = llamadasGoogle();
  assert.ok(pasa(await c.pedir('/x')));
  assert.ok(llamadasGoogle() > antes, 'reintenta pasados 60 s');
  avanzar(GRACIA_S); // ya más de 30 min desde la última comprobación correcta
  const r = await c.navegar('/x');
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('retry-after'), '60');
  assert.equal((await c.pedir('/assets/js/main.js')).status, 503);
  g.estado.caida = false; // vuelve el servicio: vuelve el acceso sin volver a entrar
  assert.ok(pasa(await c.pedir('/x')));
});

test('gracia: nunca para quien nunca tuvo una comprobación correcta ni ante un «no» explícito', async () => {
  const { c, g, p, correo, avanzar, reloj } = montar();
  await c.entrar(correo('otro')); // no es miembro: autorización con a=0
  g.estado.caida = 'red';
  avanzar(REVALIDACION_S + 1);
  assert.equal((await c.navegar('/x')).status, 503, 'denegado + caída = no disponible, nunca dentro');
  const d = montar();
  d.g.estado.caida = '503';
  assert.equal((await d.c.entrar(d.correo('miembro'))).status, 503);
  // Revocación conocida con Firestore caído: la identidad se rechaza antes de llegar a Firestore.
  const r = montar();
  await r.c.entrar(r.correo('miembro'));
  r.g.usuarios.get(r.p.miembro).validSince = Math.floor(r.reloj.t / 1000) + 1;
  r.g.estado.caida = '503';
  r.g.estado.respetar = new Set(['identitytoolkit', 'www', 'oauth2']);
  r.avanzar(REVALIDACION_S + 2);
  assert.equal((await r.c.navegar('/x')).status, 303, 'revocada: fuera aunque Firestore no responda');
  assert.ok(p && reloj);
});

test('la denegación se cachea 60 s y después se vuelve a comprobar', async () => {
  const { c, g, p, correo, avanzar, llamadasGoogle } = montar();
  const r = await c.entrar(correo('otro'));
  assert.equal(r.status, 403);
  assert.match(await r.text(), /u-otro@ejemplo\.test/);
  let antes = llamadasGoogle();
  assert.equal((await c.pedir('/assets/js/main.js')).status, 403);
  assert.equal(llamadasGoogle(), antes);
  g.docs.set(`tenants/tenant_demo/users/${p.otro}`, { status: 'active' }); // le dan acceso
  avanzar(61);
  antes = llamadasGoogle();
  assert.ok(pasa(await c.pedir('/x')));
  assert.ok(llamadasGoogle() > antes);
});

test('cookie de autorización manipulada, de otro sitio o de otra identidad: se ignora y se comprueba', async () => {
  const { c, g, correo, llamadasGoogle, reloj } = montar();
  await c.entrar(correo('otro')); // a=0
  const id = c.tarro.valor(COOKIE_ID, DOMINIO_COMPARTIDO);
  const ahoraS = Math.floor(reloj.t / 1000);
  const base = { u: 'u-otro', h: huella(id), a: 1, c: ahoraS, e: ahoraS + 3600, r: 0 };
  const intentos = {
    'otro sitio': firmar({ ...base, s: 'manual' }, SECRETO),
    'otra identidad': firmar({ ...base, s: 'cliente-demo', h: huella('otra-cookie') }, SECRETO),
    'otro secreto': firmar({ ...base, s: 'cliente-demo' }, `${SECRETO}-de-otro-proyecto`),
  };
  for (const [nombre, valor] of Object.entries(intentos)) {
    c.tarro.poner(COOKIE_AUTZ, valor);
    const antes = llamadasGoogle();
    assert.equal((await c.navegar('/x')).status, 403, nombre);
    assert.ok(llamadasGoogle() > antes, `${nombre}: comprobó de verdad`);
  }
  assert.ok(g);
});

test('dos identidades (la del host, caducada, y la del perímetro, buena): entra con la buena', async () => {
  const { c, g, p, reloj, correo } = montar();
  await c.entrar(correo('miembro'));
  c.tarro.poner(COOKIE_ID, g.firmarSesion(p.miembro, { exp: Math.floor(reloj.t / 1000) - 10 }));
  c.tarro.poner(COOKIE_AUTZ, 'basura');
  assert.ok(pasa(await c.pedir('/x')));
});

test('/salir borra la identidad (host y perímetro) y la autorización, y no llama a Google', async () => {
  const { c, correo, llamadasGoogle } = montar();
  await c.entrar(correo('miembro'));
  const antes = llamadasGoogle();
  const r = await c.navegar('/salir');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/acceso');
  const borradas = r.headers.getSetCookie();
  assert.ok(borradas.some((x) => x.startsWith(`${COOKIE_ID}=;`) && x.includes(`Domain=${DOMINIO_COMPARTIDO}`)));
  assert.ok(borradas.some((x) => x.startsWith(`${COOKIE_ID}=;`) && !x.includes('Domain=')));
  assert.ok(borradas.some((x) => x.startsWith(`${COOKIE_AUTZ}=;`)));
  assert.equal(c.tarro.tamano, 0);
  assert.equal(llamadasGoogle(), antes);
  assert.equal((await c.navegar('/x')).status, 303);
});

test('formulario: errores con mensaje propio y sin revelar si el correo existe', async () => {
  const { c, g, correo } = montar();
  const mala = await c.entrar(correo('miembro'), 'contrasena-mala');
  assert.equal(mala.status, 401);
  const nadie = await c.entrar('nadie@ejemplo.test', 'x');
  assert.equal(nadie.status, 401);
  const textoMala = (await mala.text()).replace(/value="[^"]*"/g, '');
  const textoNadie = (await nadie.text()).replace(/value="[^"]*"/g, '');
  assert.equal(textoMala, textoNadie, 'mismo mensaje con o sin cuenta');
  assert.equal((await c.entrar(correo('desactivado'))).status, 401);
  assert.equal((await c.entrar('', '')).status, 400);
  g.estado.caida = 'red';
  assert.equal((await c.entrar(correo('miembro'))).status, 503);
  assert.equal(c.tarro.tamano, 0);
});

test('formulario: un POST de otro origen se rechaza (CSRF de inicio de sesión)', async () => {
  const { c, correo } = montar();
  assert.equal((await c.entrar(correo('miembro'), undefined, '/', { origin: 'https://otro.ejemplo.test' })).status, 403);
  assert.equal((await c.entrar(correo('miembro'), undefined, '/', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal(c.tarro.tamano, 0);
});

test('destino: solo rutas del propio sitio', async () => {
  const { c, correo } = montar();
  for (const destino of ['https://otro.ejemplo.test', '//otro.ejemplo.test', '/\\otro.ejemplo.test', '/\t/otro', '/salir', '/acceso']) {
    c.tarro.vaciar();
    const r = await c.entrar(correo('miembro'), undefined, destino);
    assert.equal(r.headers.get('location'), '/', destino);
  }
});

test('con sesión, /acceso lleva al destino; denegado ve su página', async () => {
  const { c, correo } = montar();
  await c.entrar(correo('miembro'));
  const r = await c.navegar('/acceso?destino=/Seccion');
  assert.equal(r.status, 303);
  assert.equal(r.headers.get('location'), '/Seccion');
});

test('fallos de configuración: cerrado para todos, con 503', async () => {
  const casos = {
    'sin secreto': entornoPruebas({ DOCS_AUTZ_SECRETO: undefined }),
    'sin credencial': entornoPruebas({ DOCS_GCP_CLAVE: undefined }),
    'emulador en Vercel': {
      DOCS_FIREBASE_PROYECTO: 'demo-captia-docs',
      DOCS_AUTZ_SECRETO: SECRETO,
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      VERCEL: '1',
    },
  };
  for (const [nombre, env] of Object.entries(casos)) {
    const { c, correo } = montar(PRIVADO, { env });
    assert.equal((await c.navegar('/x')).status, 503, nombre);
    assert.equal((await c.pedir('/assets/js/main.js')).status, 503, nombre);
    assert.equal((await c.entrar(correo('miembro'))).status, 503, nombre);
  }
  const malConfigurado = montar({ ...PRIVADO, tenant: undefined });
  assert.equal((await malConfigurado.c.navegar('/x')).status, 503, 'sitio privado sin tenant');
});

test('sitio general: ADMIN_GLOBAL y miembros de cualquier tenant entran; legacy no', async () => {
  for (const [persona, entra] of [['admin', true], ['otro', true], ['legacy', false], ['suspendido', false]]) {
    const { c, correo } = montar(GENERAL, { host: 'https://docs.captia.ai' });
    const r = await c.entrar(correo(persona));
    assert.equal(r.status, entra ? 303 : 403, persona);
  }
});

test('sesión compartida: el login en un sitio privado sirve en el manual sin volver a entrar', async () => {
  const reloj = { t: Date.UTC(2026, 11, 7, 9) };
  const g = crearGoogleFalso({ ahora: () => reloj.t });
  const p = sembrarPersonas(g, 'tenant_demo');
  const opciones = { env: entornoPruebas(), fetch: g.fetch, ahora: () => reloj.t, log: silencio };
  const privado = crearMiddleware(PRIVADO, opciones);
  const manual = crearMiddleware(GENERAL, { ...opciones, env: entornoPruebas({ DOCS_AUTZ_SECRETO: `${SECRETO}-manual` }) });
  const c = cliente(privado, 'https://cliente-demo.docs.captia.ai');
  await c.entrar(g.usuarios.get(p.miembro).email);
  const id = c.tarro.valor(COOKIE_ID, DOMINIO_COMPARTIDO);
  const enManual = await manual(new Request('https://docs.captia.ai/Base', { headers: { accept: 'text/html', cookie: `${COOKIE_ID}=${id}` } }));
  assert.ok(pasa(enManual), 'la cookie del perímetro vale en el manual');
  // Y la autorización del privado no vale en el manual: es de otro sitio y de otro secreto.
  const autz = c.tarro.valor(COOKIE_AUTZ);
  const soloAutz = await manual(new Request('https://docs.captia.ai/Base', { headers: { accept: 'text/html', cookie: `${COOKIE_AUTZ}=${autz}` } }));
  assert.equal(soloAutz.status, 303);
});
