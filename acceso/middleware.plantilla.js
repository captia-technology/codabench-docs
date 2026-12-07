/**
 * Control de acceso de esta documentación: el estándar obligatorio de CAPTIA.
 *
 * NO SE EDITA. Este fichero es idéntico en todas las documentaciones y `node acceso/sync.mjs
 * verificar` lo comprueba en CI. Lo propio de este sitio está en `acceso.config.mjs`; el módulo, en
 * `acceso/` (tampoco se edita aquí); la norma, en `my-qa-captia-ai-app`,
 * `docs-meta/13-estandar-acceso-documentaciones.md`.
 */
import { crearMiddleware } from './acceso/index.mjs';
import sitio from './acceso.config.mjs';

export default crearMiddleware(sitio);
