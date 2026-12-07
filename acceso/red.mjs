/**
 * Llamadas HTTP del módulo: con tiempo máximo y con la clasificación de errores en un solo sitio.
 */
import { ErrorTransitorio } from './errores.mjs';

export const TIEMPO_MAXIMO_MS = 4000;

/**
 * `fetch` con tiempo máximo. Un fallo de red o un tiempo agotado es SIEMPRE transitorio: no dice
 * nada sobre el usuario.
 */
export async function pedir(fetchImpl, url, opciones = {}) {
  try {
    return await fetchImpl(url, { ...opciones, signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS) });
  } catch (e) {
    throw new ErrorTransitorio(e?.name === 'TimeoutError' ? 'tiempo-agotado' : 'red', e);
  }
}

// Una respuesta no 2xx de Google en las llamadas que hace el módulo con su propia identidad es
// SIEMPRE transitoria: 401/403 significan que la identidad del módulo (IAM, WIF) está mal, no que el
// usuario no tenga acceso, y 4xx/5xx no dicen nada de él. Lo que sí dice «no» llega en un 200
// (documento ausente, cuenta desactivada) o en los mensajes concretos del login. El sitio se cierra
// por gracia; nunca se abre.

/** Lee un cuerpo JSON; si no lo es, cuenta como fallo transitorio del servicio. */
export async function json(res, motivo) {
  try {
    return await res.json();
  } catch (e) {
    throw new ErrorTransitorio(`${motivo}-respuesta-invalida`, e);
  }
}
