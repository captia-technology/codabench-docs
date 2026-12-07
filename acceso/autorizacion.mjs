/**
 * Cookie de autorización: la última decisión de acceso, firmada con el secreto de ESTE proyecto.
 *
 * Evita leer Firestore en cada petición (un chunk, una imagen) y es la que sostiene la gracia ante
 * caídas. Formato: `a1.<datos en base64url>.<HMAC-SHA256 en base64url>`, con
 *
 *   u  uid de Firebase                     s  identificador del sitio
 *   h  huella de la cookie de identidad    a  1 permitido, 0 denegado
 *   c  segundo de la última comprobación   e  segundo en que caduca la identidad
 *   r  segundo antes del cual no se reintenta (0 si no hay reintento pendiente)
 *
 * El secreto es por proyecto y por entorno (docs-meta/13, sección 7): una cookie de otro sitio no
 * valida aquí, y aunque validase, `s` y `h` la atan a este sitio y a esa misma identidad.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const VERSION = 'a1';
export const SECRETO_MINIMO = 32;

export const secretoValido = (secreto) =>
  typeof secreto === 'string' && secreto.length >= SECRETO_MINIMO;

/** Huella de la cookie de identidad: liga la autorización a una sesión concreta. */
export const huella = (cookieIdentidad) =>
  createHash('sha256').update(String(cookieIdentidad)).digest('base64url').slice(0, 22);

const mac = (cuerpo, secreto) =>
  createHmac('sha256', secreto).update(`${VERSION}.${cuerpo}`).digest('base64url');

export function firmar(datos, secreto) {
  const cuerpo = Buffer.from(JSON.stringify(datos)).toString('base64url');
  return `${VERSION}.${cuerpo}.${mac(cuerpo, secreto)}`;
}

const entero = (n) => Number.isSafeInteger(n) && n >= 0;

/** Devuelve los datos si la firma y la forma son correctas; si no, `null`. */
export function leer(valor, secreto) {
  if (typeof valor !== 'string' || !secretoValido(secreto)) return null;
  const partes = valor.split('.');
  if (partes.length !== 3 || partes[0] !== VERSION) return null;
  const recibida = Buffer.from(partes[2]);
  const esperada = Buffer.from(mac(partes[1], secreto));
  if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return null;
  let d;
  try {
    d = JSON.parse(Buffer.from(partes[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (
    !d ||
    typeof d.u !== 'string' ||
    !d.u ||
    typeof d.s !== 'string' ||
    typeof d.h !== 'string' ||
    (d.a !== 0 && d.a !== 1) ||
    !entero(d.c) ||
    !entero(d.e) ||
    !entero(d.r)
  ) {
    return null;
  }
  return d;
}
