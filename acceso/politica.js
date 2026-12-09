/**
 * La regla de acceso (docs-meta/13, sección 2), como función pura: sin red, sin reloj, sin estado.
 *
 * `datos` es lo que devuelve el IdentityAccessRepository:
 *   { ficha: { existe, rol }, membresias: [{ tenant, estado }], tenants: { <id>: { existe, estado } } }
 *
 * Lo que NO entra en la decisión, a propósito: el tenant activo o elegido en el navegador, la
 * simulación de un administrador global y el campo de tenant de la ficha (legacy). Ser ADMIN_GLOBAL
 * abre las documentaciones generales, nunca las privadas.
 */
export const GENERAL = 'GENERAL';
export const TENANT_PRIVATE = 'TENANT_PRIVATE';
export const TIPOS = [GENERAL, TENANT_PRIVATE];

const SUSPENDIDO = 'suspended';
const ADMIN_GLOBAL = 'ADMIN_GLOBAL';
const PREFIJO_SERVICIO = 'workflow-service-';

/** Sin `status` cuenta como activa, igual que en captia.ai. */
const activa = (membresia) => membresia.estado !== SUSPENDIDO;

export const esCuentaServicio = (identidad) =>
  identidad?.claims?.is_service_account === true ||
  String(identidad?.uid ?? '').startsWith(PREFIJO_SERVICIO);

const resultado = (permitir, motivo) => ({ permitir, motivo });

export function decidir(sitio, identidad, datos) {
  if (!identidad?.uid) return resultado(false, 'sin-identidad');
  if (esCuentaServicio(identidad)) return resultado(false, 'cuenta-servicio');
  if (!datos?.ficha?.existe) return resultado(false, 'sin-ficha');
  const membresias = Array.isArray(datos.membresias) ? datos.membresias : [];

  if (sitio.tipo === GENERAL) {
    if (datos.ficha.rol === ADMIN_GLOBAL) return resultado(true, 'admin-global');
    if (membresias.some(activa)) return resultado(true, 'miembro');
    return resultado(false, membresias.length ? 'membresias-suspendidas' : 'sin-membresia');
  }

  if (sitio.tipo === TENANT_PRIVATE) {
    const propia = membresias.find((m) => m.tenant === sitio.tenant);
    if (!propia) return resultado(false, 'sin-membresia');
    if (!activa(propia)) return resultado(false, 'membresia-suspendida');
    const tenant = datos.tenants?.[sitio.tenant];
    if (!tenant?.existe) return resultado(false, 'tenant-inexistente');
    if (tenant.estado === SUSPENDIDO) return resultado(false, 'tenant-suspendido');
    return resultado(true, 'miembro');
  }

  return resultado(false, 'tipo-desconocido'); // validarSitio lo impide; por si acaso, cerrado
}
