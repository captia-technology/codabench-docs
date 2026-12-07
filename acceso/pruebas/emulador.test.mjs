/**
 * Batería con emuladores (docs-meta/13, sección 10): el `middleware.js` y el `acceso.config.mjs`
 * REALES del repo contra Firebase Authentication y Firestore EMULADOS, sin dobles.
 *
 *     npm run verificar:emulador
 *
 * que es `firebase emulators:exec` con el proyecto `demo-captia-docs` (no existe en Google: un
 * proyecto `demo-*` solo vive en el emulador) y `acceso/pruebas/firebase.json` (puertos propios en
 * 127.0.0.1). Sin emuladores, estas pruebas se saltan y lo dicen.
 *
 * Lo que comprueba que los dobles no pueden: el login real por formulario, las session cookies que
 * emite Firebase, `accounts:lookup` con revocación y desactivación, y las lecturas de Firestore con
 * sus formatos reales. Lo que NO comprueba: la firma RS256 de producción (el emulador firma con
 * `alg: none`) ni WIF; eso lo cubren las pruebas unitarias y la preview.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { firmar, huella } from '../autorizacion.mjs';
import { COOKIE_AUTZ, COOKIE_ID, DOMINIO_COMPARTIDO } from '../cookies.mjs';
import { ESPERADO, CONTRASENA } from './google-falso.mjs';
import { SECRETO, cliente, pasa } from './apoyo.mjs';

const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FS = process.env.FIRESTORE_EMULATOR_HOST;
const PROYECTO = 'demo-captia-docs';
const SIN = !AUTH || !FS ? 'sin emuladores: ejecútalo con «npm run verificar:emulador»' : false;

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const config = (await import(pathToFileURL(join(RAIZ, 'acceso.config.mjs')).href)).default;
const TENANT = config.tenant ?? 'tenant_demo_emulador';
const OTRO = `${TENANT}_otro`;
const HOST = config.tipo === 'GENERAL' ? 'https://docs.captia.ai' : `https://${config.sitio}.docs.captia.ai`;

const OWNER = { authorization: 'Bearer owner', 'content-type': 'application/json' };
const it = (ruta) => `http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROYECTO}${ruta}`;
const doc = (ruta) => `http://${FS}/v1/projects/${PROYECTO}/databases/(default)/documents/${ruta}`;

async function llamar(url, opciones) {
  const r = await fetch(url, opciones);
  if (!r.ok) throw new Error(`${opciones?.method ?? 'GET'} ${url}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}
const ponerDoc = (ruta, campos) =>
  llamar(doc(ruta), {
    method: 'PATCH',
    headers: OWNER,
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, { stringValue: v }])) }),
  });
const quitarDoc = (ruta) => llamar(doc(ruta), { method: 'DELETE', headers: OWNER });
const usuario = (uid, extra = {}) =>
  llamar(it('/accounts'), { method: 'POST', headers: OWNER, body: JSON.stringify({ localId: uid, email: `${uid}@ejemplo.test`, password: CONTRASENA, ...extra }) });
const actualizar = (uid, cambios) => llamar(it('/accounts:update'), { method: 'POST', headers: OWNER, body: JSON.stringify({ localId: uid, ...cambios }) });

let middleware;

before(async () => {
  if (SIN) return;
  Object.assign(process.env, { DOCS_FIREBASE_PROYECTO: PROYECTO, DOCS_AUTZ_SECRETO: SECRETO });
  for (const n of ['DOCS_GCP_CLAVE', 'DOCS_GCP_WIF_PROVEEDOR', 'DOCS_GCP_CUENTA_SERVICIO', 'VERCEL', 'VERCEL_ENV']) delete process.env[n];
  await fetch(`http://${AUTH}/emulator/v1/projects/${PROYECTO}/accounts`, { method: 'DELETE' });
  await fetch(`http://${FS}/emulator/v1/projects/${PROYECTO}/databases/(default)/documents`, { method: 'DELETE' });

  await ponerDoc(`tenants/${TENANT}`, { status: 'active' });
  await ponerDoc(`tenants/${OTRO}`, { status: 'active' });
  const ficha = (uid, extra = {}) => ponerDoc(`tenant_users/${uid}`, { role: 'USER', ...extra });
  const miembro = (uid, t, status = 'active') => ponerDoc(`tenants/${t}/users/${uid}`, status ? { status } : {});
  await usuario('u-miembro'); await ficha('u-miembro'); await miembro('u-miembro', TENANT);
  await usuario('u-otro'); await ficha('u-otro'); await miembro('u-otro', OTRO);
  await usuario('u-multi'); await ficha('u-multi'); await miembro('u-multi', OTRO); await miembro('u-multi', TENANT);
  await usuario('u-admin'); await ficha('u-admin', { role: 'ADMIN_GLOBAL' });
  await usuario('u-suspendido'); await ficha('u-suspendido'); await miembro('u-suspendido', TENANT, 'suspended');
  await usuario('u-invitado'); await ficha('u-invitado'); await miembro('u-invitado', TENANT, 'invited');
  await usuario('u-sin-estado'); await ficha('u-sin-estado'); await miembro('u-sin-estado', TENANT, null);
  await usuario('u-legacy'); await ficha('u-legacy', { tenant_id: TENANT });
  await usuario('u-sin-ficha'); await miembro('u-sin-ficha', TENANT);
  await usuario('workflow-service-pruebas', { customAttributes: JSON.stringify({ is_service_account: true }) });
  await ficha('workflow-service-pruebas'); await miembro('workflow-service-pruebas', TENANT);
  await usuario('u-desactivado'); await ficha('u-desactivado'); await miembro('u-desactivado', TENANT);
  await actualizar('u-desactivado', { disableUser: true });

  console.warn = () => {};
  console.info = () => {};
  middleware = (await import(pathToFileURL(join(RAIZ, 'middleware.js')).href)).default;
});

const UID = {
  miembro: 'u-miembro', otro: 'u-otro', multi: 'u-multi', admin: 'u-admin', suspendido: 'u-suspendido',
  invitado: 'u-invitado', sinEstado: 'u-sin-estado', legacy: 'u-legacy', sinFicha: 'u-sin-ficha',
  servicio: 'workflow-service-pruebas', desactivado: 'u-desactivado',
};
const correo = (persona) => `${UID[persona]}@ejemplo.test`;

/** Simula que han pasado más de 5 min: una autorización con la comprobación vieja (secreto de pruebas). */
function envejecer(c, uid) {
  const id = c.tarro.valor(COOKIE_ID, HOST.endsWith(DOMINIO_COMPARTIDO) ? DOMINIO_COMPARTIDO : '');
  const ahoraS = Math.floor(Date.now() / 1000);
  c.tarro.poner(COOKIE_AUTZ, firmar({ u: uid, s: config.sitio, h: huella(id), a: 1, c: ahoraS - 301, e: ahoraS + 3600, r: 0 }, SECRETO));
}

for (const [persona, entra] of Object.entries(ESPERADO[config.tipo])) {
  test(`emulador ${config.sitio}: ${persona} ${entra ? 'entra' : 'NO entra'}`, { skip: SIN }, async () => {
    const c = cliente(middleware, HOST);
    const r = await c.entrar(correo(persona), CONTRASENA, '/pagina');
    assert.equal(r.status, entra ? 303 : 403, `${persona}: ${r.status}`);
    assert.equal(pasa(await c.pedir('/assets/js/main.js')), entra);
  });
}

test(`emulador ${config.sitio}: cuenta desactivada y contraseña mala no entran`, { skip: SIN }, async () => {
  const c = cliente(middleware, HOST);
  assert.equal((await c.entrar(correo('desactivado'))).status, 401);
  assert.equal((await c.entrar(correo('miembro'), 'contrasena-mala')).status, 401);
});

test(`emulador ${config.sitio}: retirar la membresía en caliente cierra en la siguiente revalidación`, { skip: SIN }, async () => {
  await usuario('u-baja'); await ponerDoc('tenant_users/u-baja', { role: 'USER' }); await ponerDoc(`tenants/${TENANT}/users/u-baja`, { status: 'active' });
  const c = cliente(middleware, HOST);
  assert.equal((await c.entrar('u-baja@ejemplo.test')).status, 303);
  assert.ok(pasa(await c.pedir('/x')));
  await quitarDoc(`tenants/${TENANT}/users/u-baja`);
  assert.ok(pasa(await c.pedir('/x')), 'dentro de los 5 min sigue la decisión cacheada');
  envejecer(c, 'u-baja');
  assert.equal((await c.navegar('/x')).status, 403);
});

test(`emulador ${config.sitio}: suspender la membresía cierra`, { skip: SIN }, async () => {
  await usuario('u-susp2'); await ponerDoc('tenant_users/u-susp2', { role: 'USER' }); await ponerDoc(`tenants/${TENANT}/users/u-susp2`, { status: 'active' });
  const c = cliente(middleware, HOST);
  assert.equal((await c.entrar('u-susp2@ejemplo.test')).status, 303);
  await ponerDoc(`tenants/${TENANT}/users/u-susp2`, { status: 'suspended' });
  envejecer(c, 'u-susp2');
  assert.equal((await c.navegar('/x')).status, 403);
});

test(`emulador ${config.sitio}: revocar las sesiones o desactivar la cuenta saca al usuario`, { skip: SIN }, async () => {
  for (const [uid, cambio] of [['u-rev', { validSince: String(Math.floor(Date.now() / 1000) + 2) }], ['u-des', { disableUser: true }]]) {
    await usuario(uid); await ponerDoc(`tenant_users/${uid}`, { role: 'USER' }); await ponerDoc(`tenants/${TENANT}/users/${uid}`, { status: 'active' });
    const c = cliente(middleware, HOST);
    assert.equal((await c.entrar(`${uid}@ejemplo.test`)).status, 303, uid);
    await actualizar(uid, cambio);
    envejecer(c, uid);
    const r = await c.navegar('/x');
    assert.equal(r.status, 303, `${uid}: ${r.status}`);
    assert.match(r.headers.get('location'), /^\/acceso/);
    assert.equal(c.tarro.tamano, 0, `${uid}: cookies borradas`);
  }
});

if (config.tipo === 'TENANT_PRIVATE') {
  test(`emulador ${config.sitio}: un tenant suspendido cierra su documentación`, { skip: SIN }, async () => {
    await ponerDoc(`tenants/${TENANT}`, { status: 'suspended' });
    try {
      assert.equal((await cliente(middleware, HOST).entrar(correo('miembro'))).status, 403);
    } finally {
      await ponerDoc(`tenants/${TENANT}`, { status: 'active' });
    }
  });
}
