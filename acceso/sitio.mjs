/**
 * Validación de la configuración declarativa de un sitio (`acceso.config.mjs`, docs-meta/13 §3).
 *
 *   export default {
 *     sitio: 'zimvie',               // identificador estable: minúsculas, cifras y guiones
 *     tipo: 'TENANT_PRIVATE',        // o 'GENERAL'
 *     tenant: 'tenant_zimvie',       // solo y obligatorio en TENANT_PRIVATE
 *     marca: {
 *       titulo: 'Documentación de ZimVie',
 *       descripcion: 'Procedimientos técnicos de captia.ai para la planta.',
 *       cliente: { alt: 'ZimVie', claro: 'data:image/png;base64,…', oscuro: 'data:image/png;base64,…' },
 *     },
 *   };
 *
 * Una configuración inválida es un fallo de configuración: el sitio queda cerrado.
 */
import { ErrorConfiguracion } from './errores.mjs';
import { GENERAL, TENANT_PRIVATE, TIPOS } from './politica.mjs';

const RE_SITIO = /^[a-z0-9][a-z0-9-]{0,39}$/;
const RE_TENANT = /^[A-Za-z0-9_-]{1,128}$/;
const RE_IMAGEN = /^data:image\/(?:png|svg\+xml|webp|jpeg);base64,[A-Za-z0-9+/=]+$/;

const texto = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max;

export function validarSitio(config) {
  const motivos = [];
  const c = config ?? {};
  if (!RE_SITIO.test(c.sitio ?? '')) motivos.push('sitio: minúsculas, cifras y guiones, hasta 40');
  if (!TIPOS.includes(c.tipo)) motivos.push(`tipo: ${TIPOS.join(' o ')}`);
  if (c.tipo === TENANT_PRIVATE && !RE_TENANT.test(c.tenant ?? '')) {
    motivos.push('tenant: obligatorio en TENANT_PRIVATE (letras, cifras, «_» y «-»)');
  }
  if (c.tipo === GENERAL && c.tenant !== undefined) motivos.push('tenant: un sitio GENERAL no lleva tenant');
  const m = c.marca ?? {};
  if (!texto(m.titulo, 80)) motivos.push('marca.titulo: obligatorio, hasta 80 caracteres');
  if (!texto(m.descripcion, 240)) motivos.push('marca.descripcion: obligatoria, hasta 240 caracteres');
  if (m.cliente !== undefined && m.cliente !== null) {
    if (!texto(m.cliente.alt, 60)) motivos.push('marca.cliente.alt: obligatorio si hay logo');
    if (!RE_IMAGEN.test(m.cliente.claro ?? '')) motivos.push('marca.cliente.claro: imagen data: en base64');
    if (!RE_IMAGEN.test(m.cliente.oscuro ?? '')) motivos.push('marca.cliente.oscuro: imagen data: en base64');
  }
  const conocidas = new Set(['sitio', 'tipo', 'tenant', 'marca']);
  for (const clave of Object.keys(c)) if (!conocidas.has(clave)) motivos.push(`${clave}: clave desconocida`);
  if (motivos.length) throw new ErrorConfiguracion(motivos.map((x) => `acceso.config.mjs ${x}`));
  return Object.freeze({
    sitio: c.sitio,
    tipo: c.tipo,
    tenant: c.tipo === TENANT_PRIVATE ? c.tenant : null,
    marca: Object.freeze({
      titulo: m.titulo.trim(),
      descripcion: m.descripcion.trim(),
      cliente: m.cliente ? Object.freeze({ ...m.cliente }) : null,
    }),
  });
}
