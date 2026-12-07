/**
 * Control de acceso estándar de las documentaciones de CAPTIA (módulo canónico).
 *
 * NO SE EDITA FUERA DE `my-qa-captia-ai-app`. La norma es `docs-meta/13-estandar-acceso-documentaciones.md`
 * de ese repositorio; este módulo es su implementación de referencia. Cada documentación lo copia
 * tal cual (`acceso/sync.mjs`) y solo aporta `acceso.config.mjs`.
 *
 * Vercel ejecuta `middleware.js` —que solo llama a `crearMiddleware`— antes de servir CUALQUIER
 * fichero del despliegue, en producción y en las previews. Sin `matcher`, a propósito: los chunks de
 * JS llevan el texto de cada página, el JSON del buscador lo lleva entero y las imágenes son lo que
 * más enseña. Excluirlos dejaría el contenido abierto detrás de una portada cerrada.
 *
 * Flujo de una petición:
 *   1. `/salir` borra las cookies y vuelve a `/acceso`.
 *   2. Si la cookie de autorización es de este sitio, de esta identidad y de hace menos de 5 min
 *      (o de 60 s si fue un «no»), se responde con ella sin llamar a nadie.
 *   3. Si no, se verifica la session cookie (firma y revocación), se leen los datos de captia.ai y la
 *      política decide. La decisión se guarda firmada en la cookie de autorización.
 *   4. Un error transitorio con una comprobación correcta de hace menos de 30 min sirve en gracia y
 *      no reintenta antes de 60 s. Sin ella, 503. Un error explícito deniega siempre.
 */
import { next } from '@vercel/functions/middleware';
import { firmar, huella, leer as leerAutz } from './autorizacion.mjs';
import {
  COOKIE_AUTZ,
  COOKIE_ID,
  borrarAutorizacion,
  borrarTodo,
  cookieAutorizacion,
  cookieIdentidad,
  leerCookies,
} from './cookies.mjs';
import { claveEntorno, leerEntorno } from './entorno.mjs';
import { ErrorConfiguracion, ErrorExplicito, ErrorTransitorio } from './errores.mjs';
import { crearProveedorFirebase } from './firebase.mjs';
import { crearRepositorioFirestore } from './firestore.mjs';
import { crearCredencial } from './google.mjs';
import { RUTA_ACCESO, RUTA_SALIR, SIN_CACHE, paginaAcceso, paginaDenegado, paginaNoDisponible } from './pagina.mjs';
import { decidir } from './politica.mjs';
import { validarSitio } from './sitio.mjs';

export { RUTA_ACCESO, RUTA_SALIR } from './pagina.mjs';
export { COOKIE_AUTZ, COOKIE_ID, DOMINIO_COMPARTIDO } from './cookies.mjs';
export { GENERAL, TENANT_PRIVATE, decidir } from './politica.mjs';

export const REVALIDACION_S = 5 * 60;
export const GRACIA_S = 30 * 60;
export const REINTENTO_S = 60;
export const DENEGACION_S = 60;

// Una ruta del propio sitio: empieza por una sola barra y no lleva espacios ni caracteres de control.
// Un tabulador en `/\t/otro.com` lo borra el navegador y queda `//otro.com`, que es otro dominio: por
// eso no basta con mirar el segundo carácter.
const RE_DESTINO = /^\/(?![/\\])[\x21-\x7e]*$/;

export const destinoSeguro = (valor) =>
  typeof valor === 'string' &&
  RE_DESTINO.test(valor) &&
  !valor.startsWith(RUTA_ACCESO) &&
  !valor.startsWith(RUTA_SALIR)
    ? valor
    : '/';

const esNavegacion = (request) =>
  (request.method === 'GET' || request.method === 'HEAD') &&
  (request.headers.get('sec-fetch-mode') === 'navigate' ||
    (request.headers.get('accept') ?? '').includes('text/html'));

/** El formulario solo se acepta desde este mismo origen (CSRF de inicio de sesión). */
function mismoOrigen(request, url) {
  const origen = request.headers.get('origin');
  if (origen && origen !== url.origin) return false;
  const sitio = request.headers.get('sec-fetch-site');
  return !sitio || sitio === 'same-origin' || sitio === 'none';
}

function conCookies(cookies) {
  const headers = new Headers();
  for (const c of cookies) headers.append('Set-Cookie', c);
  return headers;
}

function redirigir(destino, cookies = []) {
  const headers = conCookies(cookies);
  headers.set('Location', destino);
  for (const [k, v] of Object.entries(SIN_CACHE)) headers.set(k, v);
  return new Response(null, { status: 303, headers });
}

function texto(status, mensaje, cookies = []) {
  const headers = conCookies(cookies);
  headers.set('Content-Type', 'text/plain; charset=utf-8');
  for (const [k, v] of Object.entries(SIN_CACHE)) headers.set(k, v);
  if (status === 503) headers.set('Retry-After', '60');
  return new Response(`${mensaje}\n`, { status, headers });
}

const SIN_MARCA = Object.freeze({ titulo: 'Documentación de CAPTIA', descripcion: 'Documentación de CAPTIA Technology.', cliente: null });

/**
 * Crea el middleware de un sitio. `opciones` solo existe para las pruebas: `env`, `fetch`, `ahora`,
 * `log`, y dobles de `proveedor` (AuthProvider) y `repositorio` (IdentityAccessRepository).
 */
export function crearMiddleware(configSitio, opciones = {}) {
  const log = opciones.log ?? console;
  const ahora = opciones.ahora ?? Date.now;
  let sitio = null;
  let errorSitio = null;
  try {
    sitio = validarSitio(configSitio);
  } catch (e) {
    if (!(e instanceof ErrorConfiguracion)) throw e;
    errorSitio = e;
  }
  const marca = sitio?.marca ?? SIN_MARCA;
  let estado = { clave: null };
  let avisadoSitio = false;

  // Las variables no cambian durante la vida de un despliegue: se interpretan una vez por instancia
  // y los avisos de configuración salen una vez en los logs, no en cada petición.
  function servicios() {
    const env = opciones.env ?? process.env;
    const clave = claveEntorno(env);
    if (clave === estado.clave) return estado;
    try {
      const cfg = leerEntorno(env);
      const credencial = crearCredencial(cfg, opciones);
      estado = {
        clave,
        cfg,
        proveedor: opciones.proveedor ?? crearProveedorFirebase(cfg, credencial, opciones),
        repositorio: opciones.repositorio ?? crearRepositorioFirestore(cfg, credencial, opciones),
      };
    } catch (e) {
      if (!(e instanceof ErrorConfiguracion)) throw e;
      log.error(`acceso: configuración inválida, el sitio queda cerrado: ${e.message}`);
      estado = { clave, error: e };
    }
    return estado;
  }

  /** Verifica identidades, lee datos y decide. Devuelve `{ tipo, cookies, correo }`. */
  async function comprobar(request, url, ahoraS, s, ids, autz) {
    let transitorio = null;
    for (const id of ids) {
      let identidad;
      let datos;
      try {
        identidad = await s.proveedor.verificar(id, request);
        try {
          datos = await s.repositorio.leerAcceso(identidad.uid, sitio, request);
        } catch (e) {
          if (!(e instanceof ErrorExplicito)) throw e;
          datos = { ficha: { existe: false }, membresias: [], tenants: {} };
        }
      } catch (e) {
        if (e instanceof ErrorTransitorio) {
          log.warn(`acceso: ${sitio.sitio}: error transitorio (${e.motivo})`);
          transitorio ??= id;
          continue;
        }
        if (e instanceof ErrorExplicito) {
          log.info?.(`acceso: ${sitio.sitio}: sesión rechazada (${e.motivo})`);
          continue;
        }
        throw e;
      }
      const decision = decidir(sitio, identidad, datos);
      const valor = firmar(
        { u: identidad.uid, s: sitio.sitio, h: huella(id), a: decision.permitir ? 1 : 0, c: ahoraS, e: identidad.expiraS, r: 0 },
        s.cfg.secreto,
      );
      const cookies = [cookieAutorizacion(valor, identidad.expiraS - ahoraS, url)];
      if (!decision.permitir) log.info?.(`acceso: ${sitio.sitio}: denegado (${decision.motivo})`);
      const correo = typeof identidad.claims?.email === 'string' ? identidad.claims.email : '';
      return { tipo: decision.permitir ? 'permitido' : 'denegado', cookies, correo };
    }

    if (transitorio) {
      // Gracia: solo para la identidad que tuvo una comprobación CORRECTA hace menos de 30 min.
      if (autz?.a === 1 && huella(transitorio) === autz.h && ahoraS < autz.c + GRACIA_S) {
        const valor = firmar({ ...autz, r: ahoraS + REINTENTO_S }, s.cfg.secreto);
        log.warn(`acceso: ${sitio.sitio}: sirviendo en gracia (última comprobación hace ${ahoraS - autz.c} s)`);
        return { tipo: 'permitido', cookies: [cookieAutorizacion(valor, autz.e - ahoraS, url)] };
      }
      return { tipo: 'no-disponible', cookies: [] };
    }
    // Todas las identidades se rechazaron de forma explícita: fuera, y se borran.
    return { tipo: 'sin-sesion', cookies: borrarTodo(url) };
  }

  /** La decisión para una petición normal: primero la cookie de autorización, después comprobar. */
  async function evaluar(request, url, ahoraS, s) {
    const ids = leerCookies(request, COOKIE_ID);
    const autzCrudas = leerCookies(request, COOKIE_AUTZ);
    if (ids.length === 0) {
      return { tipo: 'sin-sesion', cookies: autzCrudas.length ? borrarAutorizacion(url) : [] };
    }
    const huellas = new Set(ids.map(huella));
    const autz =
      autzCrudas
        .map((v) => leerAutz(v, s.cfg.secreto))
        .find((d) => d && d.s === sitio.sitio && d.e > ahoraS && huellas.has(d.h)) ?? null;
    if (autz) {
      if (autz.a === 1 && ahoraS < autz.c + REVALIDACION_S) return { tipo: 'permitido', cookies: [] };
      if (autz.a === 0 && ahoraS < autz.c + DENEGACION_S) return { tipo: 'denegado', cookies: [] };
      if (autz.a === 1 && ahoraS < autz.r && ahoraS < autz.c + GRACIA_S) return { tipo: 'permitido', cookies: [] };
    }
    // La identidad a la que se refiere la autorización, primero.
    const orden = autz ? [...ids].sort((a, b) => (huella(b) === autz.h) - (huella(a) === autz.h)) : ids;
    return comprobar(request, url, ahoraS, s, orden, autz);
  }

  async function entrar(request, url, ahoraS, s) {
    if (!mismoOrigen(request, url)) return texto(403, 'Origen no permitido');
    let datos;
    try {
      datos = await request.formData();
    } catch {
      datos = new FormData();
    }
    const correo = String(datos.get('correo') ?? '').trim();
    const contrasena = String(datos.get('contrasena') ?? '');
    const destino = destinoSeguro(String(datos.get('destino') ?? '/'));
    if (!correo || !contrasena) {
      return paginaAcceso(marca, { correo, destino, error: 'Escribe tu correo y tu contraseña.' }, 400);
    }

    let sesion;
    try {
      sesion = await s.proveedor.entrar(correo, contrasena, request);
    } catch (e) {
      if (e instanceof ErrorExplicito && e.motivo === 'demasiados-intentos') {
        const error = 'Demasiados intentos. Espera unos minutos y vuelve a probar.';
        return paginaAcceso(marca, { correo, destino, error }, 429);
      }
      if (e instanceof ErrorExplicito) {
        return paginaAcceso(marca, { correo, destino, error: 'Correo o contraseña incorrectos.' }, 401);
      }
      if (e instanceof ErrorTransitorio) {
        log.warn(`acceso: ${sitio.sitio}: no se pudo iniciar sesión (${e.motivo})`);
        const error = 'El acceso no está disponible ahora mismo. Vuelve a intentarlo dentro de unos minutos.';
        return paginaAcceso(marca, { correo, destino, error }, 503);
      }
      throw e;
    }

    const identidad = cookieIdentidad(sesion.cookie, sesion.expiraS - ahoraS, url);
    const r = await comprobar(request, url, ahoraS, s, [sesion.cookie], null);
    if (r.tipo === 'permitido') return redirigir(destino, [identidad, ...r.cookies]);
    if (r.tipo === 'denegado') return paginaDenegado(marca, { correo }, [identidad, ...r.cookies]);
    if (r.tipo === 'no-disponible') return paginaNoDisponible(marca, [identidad]);
    // La sesión recién creada no supera su propia verificación: reloj o configuración. Cerrado.
    log.error(`acceso: ${sitio.sitio}: la sesión recién creada no se pudo verificar`);
    const error = 'El acceso no está disponible ahora mismo. Avisa a tu contacto en CAPTIA Technology.';
    return paginaAcceso(marca, { correo, destino, error }, 503);
  }

  function cerrado(request) {
    return esNavegacion(request) ? paginaNoDisponible(marca) : texto(503, 'Acceso no disponible');
  }

  return async function middleware(request) {
    const url = new URL(request.url);
    const ahoraS = Math.floor(ahora() / 1000);

    if (url.pathname === RUTA_SALIR) return redirigir(RUTA_ACCESO, borrarTodo(url));

    if (errorSitio) {
      if (!avisadoSitio) log.error(`acceso: configuración del sitio inválida, queda cerrado: ${errorSitio.message}`);
      avisadoSitio = true;
      return cerrado(request);
    }
    const s = servicios();
    if (s.error) return cerrado(request);

    if (url.pathname === RUTA_ACCESO) {
      if (request.method === 'POST') return entrar(request, url, ahoraS, s);
      const destino = destinoSeguro(url.searchParams.get('destino'));
      const r = await evaluar(request, url, ahoraS, s);
      if (r.tipo === 'permitido') return redirigir(destino, r.cookies);
      if (r.tipo === 'denegado') return paginaDenegado(marca, { correo: r.correo }, r.cookies);
      if (r.tipo === 'no-disponible') return paginaNoDisponible(marca, r.cookies);
      return paginaAcceso(marca, { destino }, 200, r.cookies);
    }

    const r = await evaluar(request, url, ahoraS, s);
    if (r.tipo === 'permitido') return r.cookies.length ? next({ headers: conCookies(r.cookies) }) : next();

    const navegacion = esNavegacion(request);
    if (r.tipo === 'denegado') {
      return navegacion ? paginaDenegado(marca, { correo: r.correo }, r.cookies) : texto(403, 'Sin acceso', r.cookies);
    }
    if (r.tipo === 'no-disponible') {
      return navegacion ? paginaNoDisponible(marca, r.cookies) : texto(503, 'Acceso no disponible', r.cookies);
    }
    if (navegacion) {
      const destino = destinoSeguro(url.pathname + url.search);
      const ruta = destino === '/' ? RUTA_ACCESO : `${RUTA_ACCESO}?destino=${encodeURIComponent(destino)}`;
      return redirigir(ruta, r.cookies);
    }
    // Un chunk, una imagen o el índice del buscador pedidos sin sesión. Sin `WWW-Authenticate` a
    // propósito: con esa cabecera el navegador sacaría su diálogo nativo.
    return texto(401, 'Acceso restringido', r.cookies);
  };
}
