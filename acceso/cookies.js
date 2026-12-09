/**
 * Las dos cookies del control de acceso y el perímetro de la cookie compartida.
 *
 * El dominio del perímetro NO es configurable por sitio (docs-meta/13, sección 5): cambiarlo exige
 * una versión nueva del módulo.
 */
export const COOKIE_ID = 'captia_docs_id';
export const COOKIE_AUTZ = 'captia_docs_autz';
export const DOMINIO_COMPARTIDO = 'docs.captia.ai';

/** ¿Está el host dentro del perímetro de la cookie compartida? */
export const enPerimetro = (hostname) =>
  hostname === DOMINIO_COMPARTIDO || hostname.endsWith(`.${DOMINIO_COMPARTIDO}`);

/**
 * Todos los valores de la cookie `nombre`. Puede haber dos con el mismo nombre —la del host y la del
 * perímetro— y el navegador no dice cuál es cuál ni garantiza el orden.
 */
export function leerCookies(request, nombre) {
  const valores = [];
  for (const parte of (request.headers.get('cookie') ?? '').split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) {
      const valor = parte.slice(i + 1).trim();
      if (valor) valores.push(valor);
    }
  }
  return valores;
}

export function cookie(nombre, valor, { maxAge, url, dominio = '' }) {
  const segura = url.protocol === 'https:' ? '; Secure' : ''; // en local se sirve por http
  const ambito = dominio ? `; Domain=${dominio}` : '';
  return `${nombre}=${valor}; Path=/${ambito}; Max-Age=${Math.max(0, Math.floor(maxAge))}; HttpOnly; SameSite=Lax${segura}`;
}

/** La cookie de identidad: del perímetro si el host está en él; si no, solo del host. */
export const cookieIdentidad = (valor, maxAge, url) =>
  cookie(COOKIE_ID, valor, {
    maxAge,
    url,
    dominio: enPerimetro(url.hostname) ? DOMINIO_COMPARTIDO : '',
  });

/** La cookie de autorización: siempre solo del host. */
export const cookieAutorizacion = (valor, maxAge, url) => cookie(COOKIE_AUTZ, valor, { maxAge, url });

/** Borra la identidad: la del host y, dentro del perímetro, también la compartida. */
export function borrarIdentidad(url) {
  const cookies = [cookie(COOKIE_ID, '', { maxAge: 0, url })];
  if (enPerimetro(url.hostname)) {
    cookies.push(cookie(COOKIE_ID, '', { maxAge: 0, url, dominio: DOMINIO_COMPARTIDO }));
  }
  return cookies;
}

export const borrarAutorizacion = (url) => [cookie(COOKIE_AUTZ, '', { maxAge: 0, url })];

export const borrarTodo = (url) => [...borrarIdentidad(url), ...borrarAutorizacion(url)];
