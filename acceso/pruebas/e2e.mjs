#!/usr/bin/env node
/**
 * Prueba de extremo a extremo en local: `build/` servido detrás del `middleware.js` real
 * (`servidor-local.mjs`), Firebase emulado y `scripts/check_dominio.py --local` entrando por el
 * formulario como lo haría una persona, con una cuenta con acceso y otra sin él.
 *
 *     npm run build && npm run verificar:e2e
 *
 * Necesita Python (check_dominio.py), firebase-tools y Java 21, y un build previo.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { arrancar } from './servidor-local.mjs';
import { CONTRASENA } from './google-falso.mjs';
import { SECRETO } from './apoyo.mjs';

const RAIZ = process.cwd();
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FS = process.env.FIRESTORE_EMULATOR_HOST;
const PROYECTO = 'demo-captia-docs';
const PUERTO = Number(process.env.PUERTO_E2E ?? 3998);

if (!AUTH || !FS) {
  console.error('e2e: sin emuladores. Ejecútalo con «npm run verificar:e2e».');
  process.exit(2);
}
if (!existsSync(join(RAIZ, 'build', 'index.html'))) {
  console.error('e2e: falta build/. Ejecuta antes «npm run build».');
  process.exit(2);
}

const config = (await import(pathToFileURL(join(RAIZ, 'acceso.config.mjs')).href)).default;
const tenant = config.tenant ?? 'tenant_e2e';
const OWNER = { authorization: 'Bearer owner', 'content-type': 'application/json' };
const pedir = async (url, init) => {
  const r = await fetch(url, init);
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`);
};
const doc = (ruta, campos) =>
  pedir(`http://${FS}/v1/projects/${PROYECTO}/databases/(default)/documents/${ruta}`, {
    method: 'PATCH',
    headers: OWNER,
    body: JSON.stringify({ fields: Object.fromEntries(Object.entries(campos).map(([k, v]) => [k, { stringValue: v }])) }),
  });
const usuario = (uid) =>
  pedir(`http://${AUTH}/identitytoolkit.googleapis.com/v1/projects/${PROYECTO}/accounts`, {
    method: 'POST',
    headers: OWNER,
    body: JSON.stringify({ localId: uid, email: `${uid}@ejemplo.test`, password: CONTRASENA }),
  });

await doc(`tenants/${tenant}`, { status: 'active' });
await doc(`tenants/${tenant}_otro`, { status: 'active' });
await usuario('e2e-con-acceso');
await doc('tenant_users/e2e-con-acceso', { role: 'USER' });
await doc(`tenants/${tenant}/users/e2e-con-acceso`, { status: 'active' });
await usuario('e2e-sin-acceso');
await doc('tenant_users/e2e-sin-acceso', { role: 'USER' }); // ficha sin membresía: no entra en ningún tipo

Object.assign(process.env, { DOCS_FIREBASE_PROYECTO: PROYECTO, DOCS_AUTZ_SECRETO: SECRETO });
console.info = () => {};
const servidor = await arrancar({ raiz: RAIZ, puerto: PUERTO });
const python = process.platform === 'win32' ? 'python' : 'python3';
// spawn y no spawnSync: el servidor corre en ESTE proceso y tiene que poder responder mientras tanto.
const hijo = spawn(python, ['scripts/check_dominio.py', '--url', `http://127.0.0.1:${PUERTO}`, '--local'], {
  cwd: RAIZ,
  stdio: 'inherit',
  env: {
    ...process.env,
    DOCS_CORREO: 'e2e-con-acceso@ejemplo.test',
    DOCS_CONTRASENA: CONTRASENA,
    DOCS_CORREO_SIN_ACCESO: 'e2e-sin-acceso@ejemplo.test',
    DOCS_CONTRASENA_SIN_ACCESO: CONTRASENA,
  },
});
const codigo = await new Promise((ok) => hijo.on('close', ok));
servidor.close();
process.exit(codigo ?? 1);
