/**
 * Token de acceso de Google para la identidad del módulo (`docs-auth`), docs-meta/13, sección 6.
 *
 * - `wif`: el token OIDC que Vercel da a cada despliegue se cambia en STS por un token federado, y
 *   con él se pide uno de corta vida de la cuenta de servicio (iamcredentials). Sin claves.
 * - `clave`: JWT firmado con la clave JSON (modo transitorio, solo si WIF no es viable).
 * - `emulador`: los emuladores aceptan `Bearer owner` y no hablan con Google.
 *
 * El token se guarda en memoria hasta un minuto antes de caducar. Cualquier fallo al obtenerlo es
 * TRANSITORIO: no dice nada del usuario y el sitio se cierra por gracia, nunca se abre.
 */
import { createSign } from 'node:crypto';
import { ErrorTransitorio } from './errores.mjs';
import { pedir, json } from './red.mjs';

const ALCANCE = 'https://www.googleapis.com/auth/cloud-platform';
const MARGEN_S = 60;

/**
 * El token OIDC de Vercel. Primero el contexto de la petición que mantiene la plataforma, después la
 * variable de entorno (builds y `vercel dev`) y por último la cabecera de la petición. Si un cliente
 * inventara esa cabecera, el intercambio fallaría —su token no es de un proyecto autorizado— y solo
 * perdería él su propia petición.
 */
export function tokenOidcVercel(request) {
  const contexto = globalThis[Symbol.for('@vercel/request-context')]?.get?.() ?? {};
  return (
    contexto.headers?.['x-vercel-oidc-token'] ||
    process.env.VERCEL_OIDC_TOKEN ||
    request?.headers?.get?.('x-vercel-oidc-token') ||
    ''
  );
}

const b64url = (valor) => Buffer.from(typeof valor === 'string' ? valor : JSON.stringify(valor)).toString('base64url');

/** Afirmación JWT firmada con la clave de la cuenta de servicio (RFC 7523). */
export function afirmacionClave(credencial, url, ahoraS) {
  const cabecera = { alg: 'RS256', typ: 'JWT', ...(credencial.idClave ? { kid: credencial.idClave } : {}) };
  const cuerpo = { iss: credencial.correo, scope: ALCANCE, aud: url, iat: ahoraS, exp: ahoraS + 3600 };
  const datos = `${b64url(cabecera)}.${b64url(cuerpo)}`;
  const firma = createSign('RSA-SHA256').update(datos).sign(credencial.clavePrivada).toString('base64url');
  return `${datos}.${firma}`;
}

async function tokenClave(cfg, f, ahoraS) {
  const res = await pedir(f, cfg.urls.oauth, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: afirmacionClave(cfg.credencial, cfg.urls.oauth, ahoraS),
    }),
  });
  if (!res.ok) throw new ErrorTransitorio(`credencial-clave-${res.status}`);
  const d = await json(res, 'credencial-clave');
  if (typeof d.access_token !== 'string') throw new ErrorTransitorio('credencial-clave-sin-token');
  return { token: d.access_token, expiraS: ahoraS + Number(d.expires_in ?? 0) };
}

async function tokenWif(cfg, f, ahoraS, request) {
  const oidc = tokenOidcVercel(request);
  if (!oidc) throw new ErrorTransitorio('credencial-wif-sin-oidc');
  const sts = await pedir(f, cfg.urls.sts, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      audience: cfg.credencial.proveedor,
      scope: ALCANCE,
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
      subjectToken: oidc,
    }),
  });
  if (!sts.ok) throw new ErrorTransitorio(`credencial-wif-sts-${sts.status}`);
  const federado = await json(sts, 'credencial-wif-sts');
  if (typeof federado.access_token !== 'string') throw new ErrorTransitorio('credencial-wif-sts-sin-token');

  const cuenta = encodeURIComponent(cfg.credencial.cuenta);
  const iam = await pedir(f, `${cfg.urls.iamcredentials}/projects/-/serviceAccounts/${cuenta}:generateAccessToken`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${federado.access_token}` },
    body: JSON.stringify({ scope: [ALCANCE], lifetime: '3600s' }),
  });
  if (!iam.ok) throw new ErrorTransitorio(`credencial-wif-iam-${iam.status}`);
  const d = await json(iam, 'credencial-wif-iam');
  const expira = Date.parse(d.expireTime);
  if (typeof d.accessToken !== 'string' || !Number.isFinite(expira)) {
    throw new ErrorTransitorio('credencial-wif-iam-sin-token');
  }
  return { token: d.accessToken, expiraS: Math.floor(expira / 1000) };
}

/**
 * Devuelve `{ obtener(request) }`. `fetch` y `ahora` se inyectan para las pruebas.
 */
export function crearCredencial(cfg, { fetch: f = globalThis.fetch, ahora = Date.now } = {}) {
  if (cfg.modo === 'emulador') return { obtener: async () => 'owner' };
  let cache = null;
  let enCurso = null;
  return {
    async obtener(request) {
      const ahoraS = Math.floor(ahora() / 1000);
      if (cache && cache.expiraS - MARGEN_S > ahoraS) return cache.token;
      // Peticiones simultáneas comparten el mismo intercambio en vez de lanzar uno cada una.
      enCurso ??= (cfg.modo === 'wif' ? tokenWif(cfg, f, ahoraS, request) : tokenClave(cfg, f, ahoraS))
        .then((t) => (cache = t))
        .finally(() => {
          enCurso = null;
        });
      return (await enCurso).token;
    },
  };
}
