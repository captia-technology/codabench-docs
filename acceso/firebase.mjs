/**
 * AuthProvider: Firebase Authentication de captia.ai, por REST (docs-meta/13, sección 3).
 *
 * - `entrar(correo, contraseña)`: `accounts:signInWithPassword` (lo mismo que hace el backend de
 *   captia.ai) y, con el ID token, una session cookie de Firebase de 7 días (`createSessionCookie`).
 * - `verificar(cookie)`: firma RS256 con las claves públicas de Google, emisor, audiencia y fechas;
 *   y después revocación y desactivación con `accounts:lookup`, que es lo que hace
 *   `verifySessionCookie(cookie, checkRevoked=true)` del Admin SDK.
 *
 * Errores: `ErrorExplicito` cuando se sabe que la respuesta es «no»; `ErrorTransitorio` cuando no se
 * ha podido averiguar. El emulador firma sus cookies con `alg: none`; solo se aceptan en modo
 * emulador, que `entorno.mjs` limita a proyectos `demo-*` en local.
 */
import { createPublicKey, verify } from 'node:crypto';
import { ErrorExplicito, ErrorTransitorio } from './errores.mjs';
import { pedir, json } from './red.mjs';

export const DURACION_SESION_S = 7 * 24 * 60 * 60;
const HOLGURA_RELOJ_S = 60;
const CACHE_CERTIFICADOS_S = 3600;

// Mensajes de Identity Toolkit que significan «usuario o contraseña no valen». Van todos al mismo
// mensaje genérico: decir cuál falló permitiría averiguar qué correos tienen cuenta.
const CREDENCIALES = [
  'INVALID_LOGIN_CREDENTIALS',
  'EMAIL_NOT_FOUND',
  'INVALID_PASSWORD',
  'USER_DISABLED',
  'INVALID_EMAIL',
  'MISSING_EMAIL',
  'MISSING_PASSWORD',
];

const decodificar = (parte) => JSON.parse(Buffer.from(parte, 'base64url').toString('utf8'));

/** Separa un JWT sin verificar nada. Formato inválido = explícito: esa cookie no es una sesión. */
export function separarJwt(valor) {
  const partes = String(valor).split('.');
  if (partes.length !== 3) throw new ErrorExplicito('sesion-malformada');
  try {
    return { cabecera: decodificar(partes[0]), datos: decodificar(partes[1]), partes };
  } catch {
    throw new ErrorExplicito('sesion-malformada');
  }
}

export function crearProveedorFirebase(cfg, credencial, { fetch: f = globalThis.fetch, ahora = Date.now } = {}) {
  const it = cfg.urls.identitytoolkit;
  let certificados = { claves: null, caducaS: 0 };

  async function cargarCertificados(forzar = false) {
    const ahoraS = Math.floor(ahora() / 1000);
    if (!forzar && certificados.claves && certificados.caducaS > ahoraS) return certificados.claves;
    const res = await pedir(f, cfg.urls.certificados);
    if (!res.ok) throw new ErrorTransitorio(`certificados-${res.status}`);
    const pem = await json(res, 'certificados');
    const claves = new Map();
    for (const [kid, cert] of Object.entries(pem ?? {})) {
      try {
        claves.set(kid, createPublicKey(cert));
      } catch {
        // Un certificado ilegible no invalida los demás.
      }
    }
    if (claves.size === 0) throw new ErrorTransitorio('certificados-vacios');
    const maxAge = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '');
    certificados = { claves, caducaS: ahoraS + (maxAge ? Number(maxAge[1]) : CACHE_CERTIFICADOS_S) };
    return claves;
  }

  async function comprobarFirma({ cabecera, partes }) {
    if (cfg.modo === 'emulador') {
      if (cabecera.alg !== 'none') throw new ErrorExplicito('sesion-alg');
      return;
    }
    if (cabecera.alg !== 'RS256' || typeof cabecera.kid !== 'string') throw new ErrorExplicito('sesion-alg');
    let clave = (await cargarCertificados()).get(cabecera.kid);
    // Google rota sus claves: un `kid` desconocido puede ser nuevo. Se recarga una vez.
    if (!clave) clave = (await cargarCertificados(true)).get(cabecera.kid);
    if (!clave) throw new ErrorExplicito('sesion-clave-desconocida');
    const firmaValida = verify(
      'RSA-SHA256',
      Buffer.from(`${partes[0]}.${partes[1]}`),
      clave,
      Buffer.from(partes[2], 'base64url'),
    );
    if (!firmaValida) throw new ErrorExplicito('sesion-firma');
  }

  function comprobarDatos(d) {
    const ahoraS = Math.floor(ahora() / 1000);
    if (d.aud !== cfg.proyecto) throw new ErrorExplicito('sesion-audiencia');
    if (d.iss !== `https://session.firebase.google.com/${cfg.proyecto}`) throw new ErrorExplicito('sesion-emisor');
    if (typeof d.sub !== 'string' || d.sub.length === 0 || d.sub.length > 128) {
      throw new ErrorExplicito('sesion-sujeto');
    }
    if (!Number.isFinite(d.exp) || d.exp <= ahoraS) throw new ErrorExplicito('sesion-caducada');
    if (!Number.isFinite(d.iat) || d.iat > ahoraS + HOLGURA_RELOJ_S) throw new ErrorExplicito('sesion-futura');
    if (!Number.isFinite(d.auth_time) || d.auth_time > ahoraS + HOLGURA_RELOJ_S) {
      throw new ErrorExplicito('sesion-futura');
    }
  }

  async function comprobarCuenta(uid, authTime, request) {
    const token = await credencial.obtener(request);
    const res = await pedir(f, `${it}/v1/projects/${cfg.proyecto}/accounts:lookup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ localId: [uid] }),
    });
    if (!res.ok) throw new ErrorTransitorio(`cuenta-${res.status}`);
    const d = await json(res, 'cuenta');
    const usuario = Array.isArray(d.users) ? d.users.find((u) => u.localId === uid) : null;
    if (!usuario) throw new ErrorExplicito('cuenta-eliminada');
    if (usuario.disabled === true) throw new ErrorExplicito('cuenta-desactivada');
    const validaDesde = Number(usuario.validSince ?? 0);
    if (Number.isFinite(validaDesde) && authTime < validaDesde) throw new ErrorExplicito('sesion-revocada');
  }

  return {
    async verificar(cookie, request) {
      const jwt = separarJwt(cookie);
      await comprobarFirma(jwt);
      comprobarDatos(jwt.datos);
      await comprobarCuenta(jwt.datos.sub, jwt.datos.auth_time, request);
      return { uid: jwt.datos.sub, claims: jwt.datos, expiraS: jwt.datos.exp };
    },

    async entrar(correo, contrasena, request) {
      const login = await pedir(f, `${it}/v1/accounts:signInWithPassword?key=${encodeURIComponent(cfg.apiKey)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: correo, password: contrasena, returnSecureToken: true }),
      });
      if (!login.ok) {
        const mensaje = login.status === 400 ? String((await login.json().catch(() => ({})))?.error?.message ?? '') : '';
        if (mensaje.startsWith('TOO_MANY_ATTEMPTS_TRY_LATER')) throw new ErrorExplicito('demasiados-intentos');
        if (CREDENCIALES.some((m) => mensaje.startsWith(m))) throw new ErrorExplicito('credenciales');
        throw new ErrorTransitorio(`login-${login.status}`);
      }
      const { idToken } = await json(login, 'login');
      if (typeof idToken !== 'string') throw new ErrorTransitorio('login-sin-token');

      const token = await credencial.obtener(request);
      const res = await pedir(f, `${it}/v1/projects/${cfg.proyecto}:createSessionCookie`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ idToken, validDuration: String(DURACION_SESION_S) }),
      });
      // Un ID token recién emitido que Google no convierte es un fallo del servicio o de IAM, no
      // del usuario: transitorio, y el formulario dice «no disponible», no «contraseña incorrecta».
      if (!res.ok) throw new ErrorTransitorio(`sesion-crear-${res.status}`);
      const { sessionCookie } = await json(res, 'sesion-crear');
      if (typeof sessionCookie !== 'string') throw new ErrorTransitorio('sesion-crear-sin-cookie');
      return { cookie: sessionCookie, expiraS: Math.floor(ahora() / 1000) + DURACION_SESION_S };
    },
  };
}
