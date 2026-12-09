/**
 * IdentityAccessRepository: los datos de acceso de captia.ai en Firestore, solo lectura y por REST
 * (docs-meta/13, secciones 2 y 3).
 *
 * Lee únicamente estas rutas:
 *   tenant_users/{uid}            la ficha (`role`)
 *   tenants/{t}/users/{uid}       la membresía (`status`)
 *   tenants/{t}                   el tenant (`status`) — solo en sitios privados
 *   tenants (lista de IDs)        solo en sitios generales, si la ficha no es ADMIN_GLOBAL
 *
 * Devuelve `{ ficha: { existe, rol }, membresias: [{ tenant, estado }], tenants: { <t>: { existe,
 * estado } } }`, que es lo que espera `politica.mjs`. La decisión NO se toma aquí.
 */
import { ErrorExplicito, ErrorTransitorio } from './errores.mjs';
import { pedir, json } from './red.mjs';
import { GENERAL } from './politica.mjs';

const LOTE = 100;
const PAGINA_TENANTS = 300;
// La lista de IDs de tenant se guarda 10 min por instancia: con cientos de tenants es la mitad de las
// lecturas de cada revalidación de un sitio GENERAL. Fallar por desfase es seguro: un tenant creado
// hace menos de 10 min aún no cuenta (se deniega de más, nunca se permite de más), porque las
// membresías y su estado se leen siempre en el momento.
export const CACHE_TENANTS_S = 10 * 60;
// Un ID de documento de Firestore no puede llevar «/» ni ser «.», «..» o empezar por «__».
const idSeguro = (id) => typeof id === 'string' && id !== '' && id.length <= 1500 && !id.includes('/') && id !== '.' && id !== '..' && !id.startsWith('__');

const texto = (campos, nombre) => {
  const v = campos?.[nombre];
  return v && typeof v.stringValue === 'string' ? v.stringValue : undefined;
};

export function crearRepositorioFirestore(cfg, credencial, { fetch: f = globalThis.fetch, ahora = Date.now } = {}) {
  let cacheTenants = { ids: null, caducaS: 0 };
  const raiz = `projects/${cfg.proyecto}/databases/(default)/documents`;
  const base = `${cfg.urls.firestore}/v1/${raiz}`;

  async function cabeceras(request) {
    return { 'content-type': 'application/json', authorization: `Bearer ${await credencial.obtener(request)}` };
  }

  /** Lee varios documentos en una petición. Devuelve ruta -> campos (o `null` si no existe). */
  async function leer(rutas, request) {
    const res = await pedir(f, `${base}:batchGet`, {
      method: 'POST',
      headers: await cabeceras(request),
      body: JSON.stringify({ documents: rutas.map((r) => `${raiz}/${r}`), mask: { fieldPaths: ['role', 'status'] } }),
    });
    if (!res.ok) throw new ErrorTransitorio(`firestore-${res.status}`);
    const respuesta = await json(res, 'firestore');
    if (!Array.isArray(respuesta)) throw new ErrorTransitorio('firestore-respuesta-invalida');
    const documentos = new Map();
    for (const r of respuesta) {
      if (r.found?.name) documentos.set(r.found.name.slice(raiz.length + 1), r.found.fields ?? {});
      else if (typeof r.missing === 'string') documentos.set(r.missing.slice(raiz.length + 1), null);
    }
    // Una ruta pedida que no vuelve ni como encontrada ni como ausente: respuesta incompleta.
    for (const ruta of rutas) if (!documentos.has(ruta)) throw new ErrorTransitorio('firestore-respuesta-incompleta');
    return documentos;
  }

  /** IDs de todos los tenants, incluidos los que solo existen por sus subcolecciones. */
  async function listarTenants(request) {
    const ids = [];
    let pagina = '';
    do {
      const url = new URL(`${base}/tenants`);
      url.searchParams.set('pageSize', String(PAGINA_TENANTS));
      url.searchParams.set('showMissing', 'true');
      url.searchParams.set('mask.fieldPaths', 'status');
      if (pagina) url.searchParams.set('pageToken', pagina);
      const res = await pedir(f, url, { headers: await cabeceras(request) });
      if (!res.ok) throw new ErrorTransitorio(`firestore-lista-${res.status}`);
      const d = await json(res, 'firestore-lista');
      for (const doc of d.documents ?? []) {
        const id = String(doc.name ?? '').split('/').pop();
        if (idSeguro(id)) ids.push(id);
      }
      pagina = d.nextPageToken ?? '';
    } while (pagina);
    return ids;
  }

  return {
    async leerAcceso(uid, sitio, request) {
      if (!idSeguro(uid)) throw new ErrorExplicito('uid-no-valido');
      const ficha = `tenant_users/${uid}`;

      if (sitio.tipo !== GENERAL) {
        const t = sitio.tenant;
        const docs = await leer([ficha, `tenants/${t}/users/${uid}`, `tenants/${t}`], request);
        const membresia = docs.get(`tenants/${t}/users/${uid}`);
        const tenant = docs.get(`tenants/${t}`);
        return {
          ficha: { existe: docs.get(ficha) !== null, rol: texto(docs.get(ficha), 'role') },
          membresias: membresia === null ? [] : [{ tenant: t, estado: texto(membresia, 'status') }],
          tenants: { [t]: { existe: tenant !== null, estado: texto(tenant, 'status') } },
        };
      }

      const docsFicha = await leer([ficha], request);
      const datos = {
        ficha: { existe: docsFicha.get(ficha) !== null, rol: texto(docsFicha.get(ficha), 'role') },
        membresias: [],
        tenants: {},
      };
      // Sin ficha no entra nadie, y ADMIN_GLOBAL ya entra en un sitio general: no hace falta más.
      if (!datos.ficha.existe || datos.ficha.rol === 'ADMIN_GLOBAL') return datos;

      const ahoraS = Math.floor(ahora() / 1000);
      if (!cacheTenants.ids || cacheTenants.caducaS <= ahoraS) {
        cacheTenants = { ids: await listarTenants(request), caducaS: ahoraS + CACHE_TENANTS_S };
      }
      const tenants = cacheTenants.ids;
      for (let i = 0; i < tenants.length; i += LOTE) {
        const lote = tenants.slice(i, i + LOTE);
        const docs = await leer(lote.map((t) => `tenants/${t}/users/${uid}`), request);
        for (const t of lote) {
          const m = docs.get(`tenants/${t}/users/${uid}`);
          if (m !== null) datos.membresias.push({ tenant: t, estado: texto(m, 'status') });
        }
        // Basta una membresía activa para un sitio general: no se leen más lotes.
        if (datos.membresias.some((m) => m.estado !== 'suspended')) break;
      }
      return datos;
    },
  };
}
