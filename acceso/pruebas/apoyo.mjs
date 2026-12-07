/**
 * Utilidades comunes de las pruebas del control de acceso.
 */
import { generateKeyPairSync } from 'node:crypto';
import { CONTRASENA } from './google-falso.mjs';

export const SECRETO = 'secreto-de-pruebas-de-mas-de-32-caracteres';

let claveSA = null;
/** Una clave de cuenta de servicio ficticia (generada en cada ejecución, nunca real). */
export function claveFicticia() {
  claveSA ??= generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  return JSON.stringify({
    type: 'service_account',
    project_id: 'captia-pruebas',
    private_key_id: 'id-de-pruebas',
    private_key: claveSA,
    client_email: 'docs-auth@captia-pruebas.iam.gserviceaccount.com',
  });
}

/** Entorno de un despliegue con clave transitoria contra el Google falso. */
export const entornoPruebas = (extra = {}) => ({
  DOCS_FIREBASE_PROYECTO: 'captia-pruebas',
  DOCS_FIREBASE_API_KEY: 'clave-web-de-pruebas',
  DOCS_GCP_CLAVE: claveFicticia(),
  DOCS_AUTZ_SECRETO: SECRETO,
  ...extra,
});

export const silencio = { error() {}, warn() {}, info() {} };

/** Un tarro de cookies mínimo: guarda lo que llega en Set-Cookie y lo devuelve en Cookie. */
export function tarro() {
  const cookies = new Map(); // clave `nombre|dominio` -> valor
  return {
    guardar(res) {
      for (const linea of res.headers.getSetCookie?.() ?? []) {
        const [par, ...atributos] = linea.split(';').map((x) => x.trim());
        const i = par.indexOf('=');
        const nombre = par.slice(0, i);
        const valor = par.slice(i + 1);
        const dominio = atributos.find((a) => a.toLowerCase().startsWith('domain='))?.slice(7) ?? '';
        const maxAge = Number(atributos.find((a) => a.toLowerCase().startsWith('max-age='))?.slice(8));
        const clave = `${nombre}|${dominio}`;
        if (!valor || maxAge === 0) cookies.delete(clave);
        else cookies.set(clave, valor);
      }
      return res;
    },
    cabecera() {
      return [...cookies].map(([k, v]) => `${k.split('|')[0]}=${v}`).join('; ');
    },
    valor(nombre, dominio = '') {
      return cookies.get(`${nombre}|${dominio}`);
    },
    poner(nombre, valor, dominio = '') {
      cookies.set(`${nombre}|${dominio}`, valor);
    },
    vaciar() {
      cookies.clear();
    },
    get tamano() {
      return cookies.size;
    },
  };
}

/** Cliente de pruebas: navega, pide recursos y envía el formulario guardando cookies. */
export function cliente(middleware, sitio = 'https://docs.captia.ai') {
  const t = tarro();
  const con = (cabeceras = {}) => {
    const c = t.cabecera();
    return c ? { cookie: c, ...cabeceras } : cabeceras;
  };
  return {
    tarro: t,
    sitio,
    navegar: async (ruta, cabeceras = {}) =>
      t.guardar(await middleware(new Request(sitio + ruta, { headers: con({ accept: 'text/html', ...cabeceras }) }))),
    pedir: async (ruta, cabeceras = {}) => t.guardar(await middleware(new Request(sitio + ruta, { headers: con(cabeceras) }))),
    entrar: async (correo, contrasena = CONTRASENA, destino = '/', cabeceras = {}) =>
      t.guardar(
        await middleware(
          new Request(`${sitio}/acceso`, {
            method: 'POST',
            headers: con({ origin: sitio, 'sec-fetch-site': 'same-origin', ...cabeceras }),
            body: new URLSearchParams({ correo, contrasena, destino }),
          }),
        ),
      ),
  };
}

export const pasa = (res) => res.headers.get('x-middleware-next') === '1';
