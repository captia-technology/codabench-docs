/**
 * Pruebas unitarias del módulo `acceso/`: política, cookie de autorización, entorno, AuthProvider,
 * credenciales de Google e IdentityAccessRepository.
 *
 *     node --test "acceso/pruebas/*.test.mjs"
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { decidir, esCuentaServicio, GENERAL, TENANT_PRIVATE } from '../politica.mjs';
import { firmar, huella, leer } from '../autorizacion.mjs';
import { leerEntorno } from '../entorno.mjs';
import { ErrorConfiguracion, ErrorExplicito, ErrorTransitorio } from '../errores.mjs';
import { crearProveedorFirebase } from '../firebase.mjs';
import { crearCredencial } from '../google.mjs';
import { crearRepositorioFirestore } from '../firestore.mjs';
import { validarSitio } from '../sitio.mjs';
import { crearGoogleFalso, CONTRASENA } from './google-falso.mjs';
import { SECRETO, entornoPruebas } from './apoyo.mjs';

const PRIVADO = { sitio: 'cliente', tipo: TENANT_PRIVATE, tenant: 't1' };
const GENERAL_ = { sitio: 'manual', tipo: GENERAL, tenant: null };
const ficha = (rol = 'USER') => ({ existe: true, rol });
const yo = { uid: 'u1', claims: {} };

// --- Política -----------------------------------------------------------------------------------

test('política: la tabla de la sección 2 del estándar', () => {
  const casos = [
    // [descripción, sitio, datos, permitido]
    ['miembro del tenant, privado', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't1', estado: 'active' }], tenants: { t1: { existe: true, estado: 'active' } } }, true],
    ['miembro sin status, privado', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't1' }], tenants: { t1: { existe: true } } }, true],
    ['invitado, privado (captia.ai lo cuenta)', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't1', estado: 'invited' }], tenants: { t1: { existe: true } } }, true],
    ['miembro de otro tenant, privado', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't2', estado: 'active' }], tenants: { t1: { existe: true } } }, false],
    ['ADMIN_GLOBAL sin membresía, privado', PRIVADO, { ficha: ficha('ADMIN_GLOBAL'), membresias: [], tenants: { t1: { existe: true } } }, false],
    ['membresía suspendida, privado', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't1', estado: 'suspended' }], tenants: { t1: { existe: true } } }, false],
    ['tenant suspendido, privado', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't1', estado: 'active' }], tenants: { t1: { existe: true, estado: 'suspended' } } }, false],
    ['tenant inexistente, privado', PRIVADO, { ficha: ficha(), membresias: [{ tenant: 't1', estado: 'active' }], tenants: { t1: { existe: false } } }, false],
    ['sin ficha, privado', PRIVADO, { ficha: { existe: false }, membresias: [{ tenant: 't1', estado: 'active' }], tenants: { t1: { existe: true } } }, false],
    ['ADMIN_GLOBAL, general', GENERAL_, { ficha: ficha('ADMIN_GLOBAL'), membresias: [], tenants: {} }, true],
    ['miembro de cualquier tenant, general', GENERAL_, { ficha: ficha(), membresias: [{ tenant: 't9', estado: 'active' }], tenants: {} }, true],
    ['solo membresías suspendidas, general', GENERAL_, { ficha: ficha(), membresias: [{ tenant: 't9', estado: 'suspended' }], tenants: {} }, false],
    ['ficha sin membresías (legacy), general', GENERAL_, { ficha: ficha(), membresias: [], tenants: {} }, false],
    ['sin ficha, general', GENERAL_, { ficha: { existe: false }, membresias: [{ tenant: 't9' }], tenants: {} }, false],
  ];
  for (const [nombre, sitio, datos, esperado] of casos) assert.equal(decidir(sitio, yo, datos).permitir, esperado, nombre);
});

test('política: las cuentas de servicio no entran nunca, ni siendo miembros', () => {
  const datos = { ficha: ficha('ADMIN_GLOBAL'), membresias: [{ tenant: 't1' }], tenants: { t1: { existe: true } } };
  assert.equal(esCuentaServicio({ uid: 'workflow-service-x' }), true);
  assert.equal(esCuentaServicio({ uid: 'u', claims: { is_service_account: true } }), true);
  assert.equal(decidir(GENERAL_, { uid: 'workflow-service-x' }, datos).motivo, 'cuenta-servicio');
  assert.equal(decidir(PRIVADO, { uid: 'u', claims: { is_service_account: true } }, datos).permitir, false);
});

test('política: sin identidad o con tipo desconocido, cerrado', () => {
  assert.equal(decidir(PRIVADO, null, {}).permitir, false);
  assert.equal(decidir({ tipo: 'OTRO' }, yo, { ficha: ficha('ADMIN_GLOBAL') }).permitir, false);
});

// --- Cookie de autorización ---------------------------------------------------------------------

const DATOS_AUTZ = { u: 'u1', s: 'cliente', h: huella('cookie-id'), a: 1, c: 100, e: 200, r: 0 };

test('autorización: firma y lectura de ida y vuelta', () => {
  assert.deepEqual(leer(firmar(DATOS_AUTZ, SECRETO), SECRETO), DATOS_AUTZ);
});

test('autorización: manipulada, con otro secreto o mal formada, no vale', () => {
  const v = firmar(DATOS_AUTZ, SECRETO);
  const [ver, cuerpo, mac] = v.split('.');
  const otroCuerpo = Buffer.from(JSON.stringify({ ...DATOS_AUTZ, a: 1, u: 'otro' })).toString('base64url');
  assert.equal(leer(`${ver}.${otroCuerpo}.${mac}`, SECRETO), null);
  assert.equal(leer(v, `${SECRETO}-otro`), null);
  assert.equal(leer(`${ver}.${cuerpo}.${mac.slice(1)}`, SECRETO), null);
  assert.equal(leer(`a0.${cuerpo}.${mac}`, SECRETO), null);
  assert.equal(leer(firmar({ ...DATOS_AUTZ, a: 2 }, SECRETO), SECRETO), null);
  assert.equal(leer(firmar({ ...DATOS_AUTZ, c: -1 }, SECRETO), SECRETO), null);
  assert.equal(leer(v, 'corto'), null);
  assert.equal(leer(undefined, SECRETO), null);
});

test('autorización: la huella distingue identidades y no expone la cookie', () => {
  assert.notEqual(huella('a'), huella('b'));
  assert.equal(huella('a').length, 22);
  assert.ok(!huella('cookie-id').includes('cookie'));
});

// --- Entorno ------------------------------------------------------------------------------------

const motivos = (env) => {
  try {
    leerEntorno(env);
    return [];
  } catch (e) {
    assert.ok(e instanceof ErrorConfiguracion);
    return e.motivos;
  }
};

test('entorno: completo con clave transitoria, y WIF preferido si están los dos', () => {
  assert.equal(leerEntorno(entornoPruebas()).modo, 'clave');
  const wif = entornoPruebas({
    DOCS_GCP_WIF_PROVEEDOR: '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/vercel/providers/vercel',
    DOCS_GCP_CUENTA_SERVICIO: 'docs-auth@captia-pruebas.iam.gserviceaccount.com',
  });
  assert.equal(leerEntorno(wif).modo, 'wif');
});

test('entorno: cada fallo de configuración cierra y se nombra sin enseñar valores', () => {
  assert.ok(motivos({}).length >= 3);
  const corto = motivos(entornoPruebas({ DOCS_AUTZ_SECRETO: 'corto' }));
  assert.ok(corto.some((m) => m.includes('DOCS_AUTZ_SECRETO')));
  assert.ok(!corto.join(' ').includes('corto'), 'el motivo no enseña el valor');
  assert.ok(motivos(entornoPruebas({ DOCS_GCP_CLAVE: '{"type":"x"}' })).some((m) => m.includes('DOCS_GCP_CLAVE')));
  assert.ok(motivos(entornoPruebas({ DOCS_GCP_CLAVE: undefined })).some((m) => m.includes('credencial')));
  assert.ok(motivos(entornoPruebas({ DOCS_GCP_WIF_PROVEEDOR: 'x' })).length > 0);
  assert.ok(motivos(entornoPruebas({ DOCS_FIREBASE_PROYECTO: 'demo-captia-docs' })).some((m) => m.includes('demo')));
  const b64 = entornoPruebas();
  b64.DOCS_GCP_CLAVE = Buffer.from(b64.DOCS_GCP_CLAVE).toString('base64');
  assert.equal(leerEntorno(b64).modo, 'clave', 'la clave también vale en base64');
});

test('entorno: el emulador solo con demo-*, en local y nunca en Vercel', () => {
  const emu = {
    DOCS_FIREBASE_PROYECTO: 'demo-captia-docs',
    DOCS_AUTZ_SECRETO: SECRETO,
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  };
  assert.equal(leerEntorno(emu).modo, 'emulador');
  assert.ok(motivos({ ...emu, VERCEL: '1' }).some((m) => m.includes('Vercel')));
  assert.ok(motivos({ ...emu, VERCEL_ENV: 'preview' }).some((m) => m.includes('Vercel')));
  assert.ok(motivos({ ...emu, DOCS_FIREBASE_PROYECTO: 'captiaai-prod' }).some((m) => m.includes('demo-*')));
  assert.ok(motivos({ ...emu, FIRESTORE_EMULATOR_HOST: 'emulador.ejemplo.test:8080' }).some((m) => m.includes('local')));
  assert.ok(motivos({ ...emu, FIRESTORE_EMULATOR_HOST: undefined }).length > 0, 'solo uno de los dos emuladores: cerrado');
});

// --- Sitio --------------------------------------------------------------------------------------

test('sitio: configuración válida y cada error con su clave', () => {
  const marca = { titulo: 'Doc', descripcion: 'Desc.' };
  assert.equal(validarSitio({ sitio: 'cliente', tipo: TENANT_PRIVATE, tenant: 'tenant_x', marca }).tenant, 'tenant_x');
  assert.equal(validarSitio({ sitio: 'manual', tipo: GENERAL, marca }).tenant, null);
  const mal = (c) => assert.throws(() => validarSitio(c), ErrorConfiguracion);
  mal({ sitio: 'cliente', tipo: TENANT_PRIVATE, marca });
  mal({ sitio: 'manual', tipo: GENERAL, tenant: 't', marca });
  mal({ sitio: 'Cliente', tipo: GENERAL, marca });
  mal({ sitio: 'c', tipo: 'ROLES', marca });
  mal({ sitio: 'c', tipo: TENANT_PRIVATE, tenant: '../t', marca });
  mal({ sitio: 'c', tipo: GENERAL, marca, extra: 1 });
  mal({ sitio: 'c', tipo: GENERAL, marca: { ...marca, cliente: { alt: 'X', claro: 'https://x/logo.png', oscuro: 'x' } } });
});

// --- AuthProvider -------------------------------------------------------------------------------

function proveedor(g, ahora = () => Date.now()) {
  const cfg = leerEntorno(entornoPruebas());
  return crearProveedorFirebase(cfg, crearCredencial(cfg, { fetch: g.fetch, ahora }), { fetch: g.fetch, ahora });
}

test('AuthProvider: entrar crea una session cookie de 7 días que luego verifica', async () => {
  const g = crearGoogleFalso();
  g.anadirUsuario('u1');
  const p = proveedor(g);
  const s = await p.entrar('u1@ejemplo.test', CONTRASENA);
  const ahoraS = Math.floor(Date.now() / 1000);
  assert.ok(Math.abs(s.expiraS - (ahoraS + 7 * 24 * 3600)) <= 2);
  const id = await p.verificar(s.cookie);
  assert.equal(id.uid, 'u1');
  assert.equal(id.claims.email, 'u1@ejemplo.test');
});

test('AuthProvider: credenciales, bloqueo y caídas se distinguen', async () => {
  const g = crearGoogleFalso();
  g.anadirUsuario('u1');
  g.anadirUsuario('u2', { disabled: true });
  const p = proveedor(g);
  await assert.rejects(p.entrar('u1@ejemplo.test', 'mala'), (e) => e instanceof ErrorExplicito && e.motivo === 'credenciales');
  await assert.rejects(p.entrar('nadie@ejemplo.test', 'x'), (e) => e.motivo === 'credenciales');
  await assert.rejects(p.entrar('u2@ejemplo.test', CONTRASENA), (e) => e.motivo === 'credenciales', 'desactivada: mismo mensaje');
  const original = g.fetch;
  const demasiados = async (u, i) =>
    String(u).includes('signInWithPassword')
      ? new Response(JSON.stringify({ error: { message: 'TOO_MANY_ATTEMPTS_TRY_LATER : bloqueado' } }), { status: 400 })
      : original(u, i);
  const p2 = crearProveedorFirebase(leerEntorno(entornoPruebas()), crearCredencial(leerEntorno(entornoPruebas()), { fetch: g.fetch }), { fetch: demasiados });
  await assert.rejects(p2.entrar('u1@ejemplo.test', CONTRASENA), (e) => e.motivo === 'demasiados-intentos');
  g.estado.caida = '503';
  await assert.rejects(p.entrar('u1@ejemplo.test', CONTRASENA), (e) => e instanceof ErrorTransitorio);
  g.estado.caida = 'red';
  await assert.rejects(p.entrar('u1@ejemplo.test', CONTRASENA), (e) => e instanceof ErrorTransitorio);
});

test('AuthProvider: firma, emisor, audiencia y fechas se comprueban', async () => {
  const g = crearGoogleFalso();
  g.anadirUsuario('u1');
  const p = proveedor(g);
  const ahoraS = Math.floor(Date.now() / 1000);
  const otraClave = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const rechaza = (cookie, motivo) => assert.rejects(p.verificar(cookie), (e) => e instanceof ErrorExplicito && e.motivo === motivo, motivo);
  await rechaza(g.firmarSesion('u1', { claveFirma: otraClave }), 'sesion-firma');
  await rechaza(g.firmarSesion('u1', { alg: 'none' }), 'sesion-alg');
  await rechaza(g.firmarSesion('u1', { aud: 'otro-proyecto' }), 'sesion-audiencia');
  await rechaza(g.firmarSesion('u1', { iss: 'https://securetoken.google.com/captia-pruebas' }), 'sesion-emisor');
  await rechaza(g.firmarSesion('u1', { exp: ahoraS - 1 }), 'sesion-caducada');
  await rechaza(g.firmarSesion('u1', { iat: ahoraS + 3600 }), 'sesion-futura');
  await rechaza('no.es.un-jwt', 'sesion-malformada');
  await rechaza('nada', 'sesion-malformada');
});

test('AuthProvider: revocación, desactivación y borrado se detectan (checkRevoked)', async () => {
  const g = crearGoogleFalso();
  g.anadirUsuario('u1');
  const p = proveedor(g);
  const ahoraS = Math.floor(Date.now() / 1000);
  const cookie = g.firmarSesion('u1', { authTime: ahoraS - 100 });
  assert.equal((await p.verificar(cookie)).uid, 'u1');
  g.usuarios.get('u1').validSince = ahoraS - 10;
  await assert.rejects(p.verificar(cookie), (e) => e.motivo === 'sesion-revocada');
  g.usuarios.get('u1').validSince = 0;
  g.usuarios.get('u1').disabled = true;
  await assert.rejects(p.verificar(cookie), (e) => e.motivo === 'cuenta-desactivada');
  g.usuarios.delete('u1');
  await assert.rejects(p.verificar(cookie), (e) => e.motivo === 'cuenta-eliminada');
});

test('AuthProvider: sin certificados o sin lookup no se concluye nada (transitorio)', async () => {
  const g = crearGoogleFalso();
  g.anadirUsuario('u1');
  const cookie = g.firmarSesion('u1');
  g.estado.caida = '503';
  await assert.rejects(proveedor(g).verificar(cookie), (e) => e instanceof ErrorTransitorio);
  g.estado.respetar = new Set(['www', 'oauth2']); // certificados y token sí; lookup no
  await assert.rejects(proveedor(g).verificar(cookie), (e) => e instanceof ErrorTransitorio);
});

test('AuthProvider: un kid desconocido recarga los certificados una vez y, si sigue sin estar, rechaza', async () => {
  const g = crearGoogleFalso();
  g.anadirUsuario('u1');
  const p = proveedor(g);
  await p.verificar(g.firmarSesion('u1'));
  const antes = g.llamadas.filter((l) => l.url.includes('publicKeys')).length;
  const [c, d, f] = g.firmarSesion('u1').split('.');
  const cabecera = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'otra' })).toString('base64url');
  await assert.rejects(p.verificar(`${cabecera}.${d}.${f}`), (e) => e.motivo === 'sesion-clave-desconocida');
  assert.equal(g.llamadas.filter((l) => l.url.includes('publicKeys')).length, antes + 1);
  assert.ok(c);
});

// --- Credenciales de Google ---------------------------------------------------------------------

test('credencial: la clave transitoria se cachea hasta casi caducar', async () => {
  const g = crearGoogleFalso();
  let t = Date.now();
  const c = crearCredencial(leerEntorno(entornoPruebas()), { fetch: g.fetch, ahora: () => t });
  assert.equal(await c.obtener(), 'token-falso');
  await c.obtener();
  assert.equal(g.llamadas.filter((l) => l.url.includes('oauth2')).length, 1);
  t += 3600_000;
  await c.obtener();
  assert.equal(g.llamadas.filter((l) => l.url.includes('oauth2')).length, 2);
});

test('credencial: WIF cambia el token OIDC de Vercel por uno de la cuenta, y sin OIDC es transitorio', async () => {
  const g = crearGoogleFalso();
  const cfg = leerEntorno(
    entornoPruebas({
      DOCS_GCP_WIF_PROVEEDOR: '//iam.googleapis.com/projects/123/locations/global/workloadIdentityPools/vercel/providers/vercel',
      DOCS_GCP_CUENTA_SERVICIO: 'docs-auth@captia-pruebas.iam.gserviceaccount.com',
    }),
  );
  const antes = process.env.VERCEL_OIDC_TOKEN;
  delete process.env.VERCEL_OIDC_TOKEN;
  try {
    await assert.rejects(crearCredencial(cfg, { fetch: g.fetch }).obtener(), (e) => e.motivo === 'credencial-wif-sin-oidc');
    const conOidc = new Request('https://docs.captia.ai/', { headers: { 'x-vercel-oidc-token': 'oidc-de-vercel' } });
    assert.equal(await crearCredencial(cfg, { fetch: g.fetch }).obtener(conOidc), 'token-falso');
    const ajeno = new Request('https://docs.captia.ai/', { headers: { 'x-vercel-oidc-token': 'oidc-de-otro-proyecto' } });
    await assert.rejects(crearCredencial(cfg, { fetch: g.fetch }).obtener(ajeno), (e) => e instanceof ErrorTransitorio);
  } finally {
    if (antes !== undefined) process.env.VERCEL_OIDC_TOKEN = antes;
  }
});

// --- IdentityAccessRepository -------------------------------------------------------------------

function repositorio(g) {
  const cfg = leerEntorno(entornoPruebas());
  return crearRepositorioFirestore(cfg, crearCredencial(cfg, { fetch: g.fetch }), { fetch: g.fetch });
}

test('repositorio: un sitio privado lee ficha, membresía y tenant en una sola petición', async () => {
  const g = crearGoogleFalso();
  g.docs.set('tenant_users/u1', { role: 'USER' });
  g.docs.set('tenants/t1/users/u1', { status: 'active' });
  g.docs.set('tenants/t1', { status: 'active' });
  const d = await repositorio(g).leerAcceso('u1', PRIVADO);
  assert.deepEqual(d, {
    ficha: { existe: true, rol: 'USER' },
    membresias: [{ tenant: 't1', estado: 'active' }],
    tenants: { t1: { existe: true, estado: 'active' } },
  });
  assert.equal(g.llamadas.filter((l) => l.url.includes('firestore')).length, 1);
});

test('repositorio: un sitio general recorre los tenants; ADMIN_GLOBAL y sin ficha no lo necesitan', async () => {
  const g = crearGoogleFalso();
  g.docs.set('tenant_users/u1', { role: 'USER' });
  for (let i = 0; i < 150; i++) g.docs.set(`tenants/t${String(i).padStart(3, '0')}`, { status: 'active' });
  g.docs.set('tenants/t140/users/u1', { status: 'active' });
  g.docs.set('tenants/sololasubcoleccion/users/u1', { status: 'suspended' });
  const d = await repositorio(g).leerAcceso('u1', GENERAL_);
  assert.ok(d.membresias.some((m) => m.tenant === 't140' && m.estado === 'active'));
  g.docs.set('tenant_users/admin', { role: 'ADMIN_GLOBAL' });
  g.llamadas.length = 0;
  assert.equal((await repositorio(g).leerAcceso('admin', GENERAL_)).ficha.rol, 'ADMIN_GLOBAL');
  assert.equal(g.llamadas.filter((l) => l.metodo === 'GET').length, 0, 'sin listar tenants');
  g.llamadas.length = 0;
  assert.equal((await repositorio(g).leerAcceso('nadie', GENERAL_)).ficha.existe, false);
  assert.equal(g.llamadas.filter((l) => l.metodo === 'GET').length, 0);
});

test('repositorio GENERAL: coste acotado con 200 y 500 tenants, y la lista de tenants se cachea 10 min', async () => {
  for (const n of [200, 500]) {
    const g = crearGoogleFalso();
    let t = Date.now();
    for (let i = 0; i < n; i++) g.docs.set(`tenants/t${String(i).padStart(4, '0')}`, { status: 'active' });
    g.docs.set('tenant_users/u1', { role: 'USER' }); // ficha sin membresía: el peor caso, recorre todo
    const cfg = leerEntorno(entornoPruebas());
    const repo = crearRepositorioFirestore(cfg, crearCredencial(cfg, { fetch: g.fetch }), { fetch: g.fetch, ahora: () => t });
    const fs = () => g.llamadas.filter((l) => l.url.includes('firestore'));
    await repo.leerAcceso('u1', GENERAL_);
    const listas = Math.ceil(n / 300);
    const lotes = 1 + Math.ceil(n / 100);
    assert.equal(fs().filter((l) => l.metodo === 'GET').length, listas, `${n}: listas`);
    assert.equal(fs().filter((l) => l.metodo === 'POST').length, lotes, `${n}: lotes`);
    // Segunda revalidación dentro de los 10 min: sin listar, y una membresía nueva se ve en el acto.
    g.docs.set(`tenants/t${String(n - 1).padStart(4, '0')}/users/u1`, { status: 'active' });
    g.llamadas.length = 0;
    t += 5 * 60_000;
    const d = await repo.leerAcceso('u1', GENERAL_);
    assert.ok(d.membresias.some((m) => m.estado === 'active'), `${n}: la membresía nueva cuenta sin esperar`);
    assert.equal(fs().filter((l) => l.metodo === 'GET').length, 0, `${n}: lista cacheada`);
    // Un tenant creado después aparece al caducar la caché.
    g.docs.set('tenants/znuevo/users/u2', { status: 'active' });
    g.docs.set('tenant_users/u2', { role: 'USER' });
    assert.equal((await repo.leerAcceso('u2', GENERAL_)).membresias.length, 0, 'aún no cuenta: se deniega de más, nunca de menos');
    t += 6 * 60_000;
    assert.equal((await repo.leerAcceso('u2', GENERAL_)).membresias.length, 1, 'pasados 10 min, cuenta');
  }
});

test('repositorio: Firestore caído es transitorio; un uid con «/» es explícito', async () => {
  const g = crearGoogleFalso();
  await assert.rejects(repositorio(g).leerAcceso('a/b', PRIVADO), (e) => e instanceof ErrorExplicito);
  g.estado.caida = '503';
  g.estado.respetar = new Set(['oauth2']);
  await assert.rejects(repositorio(g).leerAcceso('u1', PRIVADO), (e) => e instanceof ErrorTransitorio);
  g.estado.caida = '403';
  await assert.rejects(repositorio(g).leerAcceso('u1', GENERAL_), (e) => e instanceof ErrorTransitorio, 'IAM mal = transitorio');
});
