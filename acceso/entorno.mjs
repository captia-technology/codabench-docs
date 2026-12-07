/**
 * Lectura y validación de la configuración del despliegue (docs-meta/13, sección 7).
 *
 * Todo fallo produce un `ErrorConfiguracion` y el sitio queda CERRADO. Los mensajes nombran la
 * variable y el problema, nunca su valor.
 *
 * Guardas del modo emulador (docs-meta/13, sección 1, regla 4): solo con un proyecto `demo-*`, solo
 * hacia la propia máquina y nunca dentro de Vercel.
 */
import { createPrivateKey } from 'node:crypto';
import { ErrorConfiguracion } from './errores.mjs';
import { secretoValido, SECRETO_MINIMO } from './autorizacion.mjs';

export const VARIABLES = [
  'DOCS_FIREBASE_PROYECTO',
  'DOCS_FIREBASE_API_KEY',
  'DOCS_GCP_WIF_PROVEEDOR',
  'DOCS_GCP_CUENTA_SERVICIO',
  'DOCS_GCP_CLAVE',
  'DOCS_AUTZ_SECRETO',
  'FIREBASE_AUTH_EMULATOR_HOST',
  'FIRESTORE_EMULATOR_HOST',
  'VERCEL',
  'VERCEL_ENV',
];

const URLS_GOOGLE = {
  identitytoolkit: 'https://identitytoolkit.googleapis.com',
  firestore: 'https://firestore.googleapis.com',
  certificados: 'https://www.googleapis.com/identitytoolkit/v3/relyingparty/publicKeys',
  sts: 'https://sts.googleapis.com/v1/token',
  iamcredentials: 'https://iamcredentials.googleapis.com/v1',
  oauth: 'https://oauth2.googleapis.com/token',
};

const RE_PROYECTO = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const RE_HOST_LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/;
const RE_WIF = /^\/\/iam\.googleapis\.com\/projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/;
const RE_CORREO_SA = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;

const presente = (v) => typeof v === 'string' && v.trim() !== '';

/** Interpreta `DOCS_GCP_CLAVE`: el JSON de la clave, tal cual o en base64. */
function leerClave(valor, motivos) {
  let texto = valor.trim();
  if (!texto.startsWith('{')) {
    try {
      texto = Buffer.from(texto, 'base64').toString('utf8');
    } catch {
      texto = '';
    }
  }
  let clave;
  try {
    clave = JSON.parse(texto);
  } catch {
    motivos.push('DOCS_GCP_CLAVE no es el JSON de una clave (ni en base64)');
    return null;
  }
  if (clave?.type !== 'service_account' || !presente(clave.client_email) || !presente(clave.private_key)) {
    motivos.push('DOCS_GCP_CLAVE no es una clave de cuenta de servicio completa');
    return null;
  }
  try {
    createPrivateKey(clave.private_key);
  } catch {
    motivos.push('DOCS_GCP_CLAVE tiene una clave privada ilegible');
    return null;
  }
  return { correo: clave.client_email, clavePrivada: clave.private_key, idClave: clave.private_key_id ?? '' };
}

/**
 * Devuelve la configuración validada o lanza `ErrorConfiguracion` con todos los motivos a la vez.
 */
export function leerEntorno(env = process.env) {
  const motivos = [];
  const proyecto = (env.DOCS_FIREBASE_PROYECTO ?? '').trim();
  const authEmu = (env.FIREBASE_AUTH_EMULATOR_HOST ?? '').trim();
  const fsEmu = (env.FIRESTORE_EMULATOR_HOST ?? '').trim();
  const emulador = presente(authEmu) || presente(fsEmu);
  const enVercel = presente(env.VERCEL) || presente(env.VERCEL_ENV);

  if (!RE_PROYECTO.test(proyecto)) motivos.push('DOCS_FIREBASE_PROYECTO falta o no es un ID de proyecto');
  if (!secretoValido(env.DOCS_AUTZ_SECRETO)) {
    motivos.push(`DOCS_AUTZ_SECRETO falta o tiene menos de ${SECRETO_MINIMO} caracteres`);
  }

  if (emulador) {
    if (enVercel) motivos.push('variables de emulador dentro de un despliegue de Vercel');
    if (!proyecto.startsWith('demo-')) motivos.push('el modo emulador exige un proyecto demo-*');
    if (!RE_HOST_LOCAL.test(authEmu)) motivos.push('FIREBASE_AUTH_EMULATOR_HOST falta o no es local');
    if (!RE_HOST_LOCAL.test(fsEmu)) motivos.push('FIRESTORE_EMULATOR_HOST falta o no es local');
    if (motivos.length) throw new ErrorConfiguracion(motivos);
    return {
      modo: 'emulador',
      proyecto,
      apiKey: presente(env.DOCS_FIREBASE_API_KEY) ? env.DOCS_FIREBASE_API_KEY.trim() : 'emulador',
      secreto: env.DOCS_AUTZ_SECRETO,
      urls: {
        ...URLS_GOOGLE,
        identitytoolkit: `http://${authEmu}/identitytoolkit.googleapis.com`,
        firestore: `http://${fsEmu}`,
        certificados: null,
      },
    };
  }

  if (proyecto.startsWith('demo-')) motivos.push('un proyecto demo-* solo existe en el emulador');
  if (!presente(env.DOCS_FIREBASE_API_KEY)) motivos.push('DOCS_FIREBASE_API_KEY falta');

  let credencial = null;
  const wifProveedor = (env.DOCS_GCP_WIF_PROVEEDOR ?? '').trim();
  const wifCuenta = (env.DOCS_GCP_CUENTA_SERVICIO ?? '').trim();
  if (presente(wifProveedor) || presente(wifCuenta)) {
    if (!RE_WIF.test(wifProveedor)) motivos.push('DOCS_GCP_WIF_PROVEEDOR falta o no es un proveedor de WIF');
    if (!RE_CORREO_SA.test(wifCuenta)) motivos.push('DOCS_GCP_CUENTA_SERVICIO falta o no es una cuenta de servicio');
    credencial = { modo: 'wif', proveedor: wifProveedor, cuenta: wifCuenta };
  } else if (presente(env.DOCS_GCP_CLAVE)) {
    const clave = leerClave(env.DOCS_GCP_CLAVE, motivos);
    if (clave) credencial = { modo: 'clave', ...clave };
  } else {
    motivos.push('no hay credencial de Google: ni DOCS_GCP_WIF_PROVEEDOR + DOCS_GCP_CUENTA_SERVICIO ni DOCS_GCP_CLAVE');
  }

  if (motivos.length) throw new ErrorConfiguracion(motivos);
  return {
    modo: credencial.modo,
    proyecto,
    apiKey: env.DOCS_FIREBASE_API_KEY.trim(),
    secreto: env.DOCS_AUTZ_SECRETO,
    credencial,
    urls: { ...URLS_GOOGLE },
  };
}

/** Clave de caché: la configuración se relee solo si cambian estas variables. */
export const claveEntorno = (env = process.env) => VARIABLES.map((n) => env[n] ?? '').join('\0');
