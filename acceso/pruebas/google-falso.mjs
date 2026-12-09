/**
 * Doble de los servicios de Google que usa el módulo, a nivel HTTP: sustituye a `fetch`.
 *
 * Así las pruebas recorren el código real de `firebase.mjs`, `firestore.mjs` y `google.mjs` —URLs,
 * cuerpos, firmas RS256, clasificación de errores— sin red y sin credenciales. Las session cookies
 * se firman con una clave RSA generada en cada ejecución y se publican como si fueran las de Google.
 *
 * Todos los datos son ficticios: dominio `.test` (RFC 2606) y tenants inventados.
 */
import { generateKeyPairSync, createSign, randomUUID } from 'node:crypto';

export const CONTRASENA = 'contrasena-de-pruebas';
const URL_CERTS = 'https://www.googleapis.com/identitytoolkit/v3/relyingparty/publicKeys';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const respuesta = (status, cuerpo, cabeceras = {}) =>
  new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
    status,
    headers: { 'content-type': 'application/json', ...cabeceras },
  });

export function crearGoogleFalso({ proyecto = 'captia-pruebas', ahora = () => Date.now() } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'clave-de-pruebas';
  const usuarios = new Map(); // uid -> { uid, email, password, disabled, validSince, claims }
  const docs = new Map(); // ruta -> { campo: valor }
  const idTokens = new Map(); // idToken -> { uid, authTime }
  const llamadas = [];
  // caida: false | '503' | 'red' | '403'. Afecta a todo salvo a lo que se excluya en `respetar`.
  const estado = { caida: false, respetar: new Set() };
  const segundos = () => Math.floor(ahora() / 1000);

  function firmarSesion(uid, { authTime = segundos(), exp, iat, aud = proyecto, iss, claveFirma = privateKey, alg = 'RS256', extra = {} } = {}) {
    const u = usuarios.get(uid);
    const cabecera = { alg, kid, typ: 'JWT' };
    const datos = {
      iss: iss ?? `https://session.firebase.google.com/${proyecto}`,
      aud,
      auth_time: authTime,
      user_id: uid,
      sub: uid,
      iat: iat ?? segundos(),
      exp: exp ?? segundos() + 7 * 24 * 3600,
      email: u?.email,
      ...(u?.claims ?? {}),
      ...extra,
    };
    const cuerpo = `${b64(cabecera)}.${b64(datos)}`;
    const firma = alg === 'none' ? '' : createSign('RSA-SHA256').update(cuerpo).sign(claveFirma).toString('base64url');
    return `${cuerpo}.${firma}`;
  }

  function anadirUsuario(uid, { email = `${uid}@ejemplo.test`, disabled = false, claims = {} } = {}) {
    usuarios.set(uid, { uid, email, password: CONTRASENA, disabled, validSince: 0, claims });
    return uid;
  }

  const campos = (o) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === null ? { nullValue: null } : { stringValue: String(v) }]));

  const raiz = `projects/${proyecto}/databases/(default)/documents`;

  async function fetch(entrada, init = {}) {
    const url = new URL(String(entrada));
    const metodo = (init.method ?? 'GET').toUpperCase();
    const cuerpo = init.body ? (typeof init.body === 'string' ? init.body : init.body.toString()) : '';
    const auth = new Headers(init.headers ?? {}).get('authorization') ?? '';
    llamadas.push({ metodo, url: url.href, ruta: url.pathname });

    const servicio = url.hostname.split('.')[0];
    if (estado.caida && !estado.respetar.has(servicio)) {
      if (estado.caida === 'red') throw new TypeError('fetch failed');
      return respuesta(Number(estado.caida), { error: { message: 'caída simulada' } });
    }
    const conToken = () => auth === 'Bearer token-falso';

    if (url.href === URL_CERTS) {
      return respuesta(200, { [kid]: publicKey.export({ type: 'spki', format: 'pem' }) }, { 'cache-control': 'public, max-age=3600' });
    }
    if (url.hostname === 'oauth2.googleapis.com') {
      const p = new URLSearchParams(cuerpo);
      if (p.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || !p.get('assertion')) return respuesta(400, {});
      return respuesta(200, { access_token: 'token-falso', expires_in: 3600 });
    }
    if (url.hostname === 'sts.googleapis.com') {
      const d = JSON.parse(cuerpo);
      if (d.subjectToken !== 'oidc-de-vercel') return respuesta(401, { error: 'invalid_grant' });
      return respuesta(200, { access_token: 'federado', expires_in: 3600 });
    }
    if (url.hostname === 'iamcredentials.googleapis.com') {
      if (auth !== 'Bearer federado') return respuesta(403, {});
      return respuesta(200, { accessToken: 'token-falso', expireTime: new Date(ahora() + 3600_000).toISOString() });
    }

    if (url.hostname === 'identitytoolkit.googleapis.com') {
      if (url.pathname === '/v1/accounts:signInWithPassword') {
        const d = JSON.parse(cuerpo);
        const u = [...usuarios.values()].find((x) => x.email === d.email);
        if (!u || u.password !== d.password) return respuesta(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } });
        if (u.disabled) return respuesta(400, { error: { message: 'USER_DISABLED' } });
        const idToken = `id-${randomUUID()}`;
        idTokens.set(idToken, { uid: u.uid, authTime: segundos() });
        return respuesta(200, { idToken, localId: u.uid });
      }
      if (url.pathname === `/v1/projects/${proyecto}:createSessionCookie`) {
        if (!conToken()) return respuesta(401, {});
        const d = JSON.parse(cuerpo);
        const t = idTokens.get(d.idToken);
        if (!t) return respuesta(400, { error: { message: 'INVALID_ID_TOKEN' } });
        const sessionCookie = firmarSesion(t.uid, { authTime: t.authTime, exp: segundos() + Number(d.validDuration) });
        return respuesta(200, { sessionCookie });
      }
      if (url.pathname === `/v1/projects/${proyecto}/accounts:lookup`) {
        if (!conToken()) return respuesta(401, {});
        const d = JSON.parse(cuerpo);
        const encontrados = d.localId.map((id) => usuarios.get(id)).filter(Boolean);
        if (!encontrados.length) return respuesta(200, {});
        return respuesta(200, {
          users: encontrados.map((u) => ({ localId: u.uid, email: u.email, disabled: u.disabled, validSince: String(u.validSince) })),
        });
      }
      return respuesta(404, {});
    }

    if (url.hostname === 'firestore.googleapis.com') {
      if (!conToken()) return respuesta(403, {});
      if (metodo === 'POST' && url.pathname === `/v1/${raiz}:batchGet`) {
        const d = JSON.parse(cuerpo);
        return respuesta(
          200,
          d.documents.map((nombre) => {
            const ruta = nombre.slice(raiz.length + 1);
            return docs.has(ruta)
              ? { found: { name: nombre, fields: campos(docs.get(ruta)) }, readTime: new Date().toISOString() }
              : { missing: nombre, readTime: new Date().toISOString() };
          }),
        );
      }
      if (metodo === 'GET' && url.pathname === `/v1/${raiz}/tenants`) {
        const ids = new Set();
        for (const ruta of docs.keys()) {
          const p = ruta.split('/');
          if (p[0] === 'tenants') ids.add(p[1]);
        }
        // Paginado como el real: `pageSize` y un `pageToken` opaco (aquí, el desplazamiento).
        const todos = [...ids].sort();
        const tam = Number(url.searchParams.get('pageSize') ?? 300);
        const desde = Number(url.searchParams.get('pageToken') || 0);
        const pagina = todos.slice(desde, desde + tam).map((id) => ({ name: `${raiz}/tenants/${id}` }));
        const siguiente = desde + tam < todos.length ? String(desde + tam) : undefined;
        return respuesta(200, { documents: pagina, ...(siguiente ? { nextPageToken: siguiente } : {}) });
      }
      return respuesta(404, {});
    }
    throw new TypeError(`URL no prevista en el doble: ${url.href}`);
  }

  return { fetch, proyecto, kid, privateKey, publicKey, usuarios, docs, llamadas, estado, firmarSesion, anadirUsuario };
}

/**
 * Personas de prueba para un sitio. `t` es el tenant del sitio (o uno cualquiera en GENERAL).
 * Devuelve { persona: uid } y la tabla de lo que se espera según el tipo.
 */
export function sembrarPersonas(g, t) {
  const otro = `${t}_otro`;
  g.docs.set(`tenants/${t}`, { status: 'active' });
  g.docs.set(`tenants/${otro}`, { status: 'active' });
  const p = {};
  const ficha = (uid, extra = {}) => g.docs.set(`tenant_users/${uid}`, { role: 'USER', ...extra });
  const miembro = (uid, tenant, status = 'active') => g.docs.set(`tenants/${tenant}/users/${uid}`, status === undefined ? {} : { status });

  p.miembro = g.anadirUsuario('u-miembro'); ficha(p.miembro); miembro(p.miembro, t);
  p.otro = g.anadirUsuario('u-otro'); ficha(p.otro); miembro(p.otro, otro);
  p.multi = g.anadirUsuario('u-multi'); ficha(p.multi); miembro(p.multi, otro); miembro(p.multi, t);
  p.admin = g.anadirUsuario('u-admin'); ficha(p.admin, { role: 'ADMIN_GLOBAL' });
  p.suspendido = g.anadirUsuario('u-suspendido'); ficha(p.suspendido); miembro(p.suspendido, t, 'suspended');
  p.invitado = g.anadirUsuario('u-invitado'); ficha(p.invitado); miembro(p.invitado, t, 'invited');
  p.sinEstado = g.anadirUsuario('u-sin-estado'); ficha(p.sinEstado); g.docs.set(`tenants/${t}/users/${p.sinEstado}`, {});
  p.legacy = g.anadirUsuario('u-legacy'); ficha(p.legacy, { tenant_id: t });
  p.sinFicha = g.anadirUsuario('u-sin-ficha'); miembro(p.sinFicha, t);
  p.servicio = g.anadirUsuario('workflow-service-pruebas', { claims: { is_service_account: true } }); ficha(p.servicio); miembro(p.servicio, t);
  p.desactivado = g.anadirUsuario('u-desactivado', { disabled: true }); ficha(p.desactivado); miembro(p.desactivado, t);
  return p;
}

/** Quién entra según el tipo de sitio (docs-meta/13, sección 2). */
export const ESPERADO = {
  GENERAL: { miembro: true, otro: true, multi: true, admin: true, suspendido: false, invitado: true, sinEstado: true, legacy: false, sinFicha: false, servicio: false },
  TENANT_PRIVATE: { miembro: true, otro: false, multi: true, admin: false, suspendido: false, invitado: true, sinEstado: true, legacy: false, sinFicha: false, servicio: false },
};
