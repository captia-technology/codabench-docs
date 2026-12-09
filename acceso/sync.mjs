#!/usr/bin/env node
/**
 * Integridad y sincronización del módulo `acceso/` (docs-meta/13, sección 8).
 *
 *   node acceso/sync.mjs verificar                      la copia, el stub y la configuración (CI)
 *   node acceso/sync.mjs comparar --canonico <clon>     ¿es una versión publicada? ¿la última?
 *   node acceso/sync.mjs actualizar --canonico <clon>   trae la última versión del canónico
 *   node acceso/sync.mjs sellar <X.Y.Z>                 solo en el canónico: fija la huella
 *   node acceso/sync.mjs huella                         la huella del contenido actual
 *   node acceso/sync.mjs secreto | vercel env add DOCS_AUTZ_SECRETO <entorno>
 *
 * Lo que `verificar` NO garantiza: quien puede editar `acceso/` puede reescribir también
 * `ORIGEN.json` y `CHANGELOG.md`. Detecta copias editadas por error o incompletas; frente a un
 * cambio malicioso protege la revisión (CODEOWNERS, protección de rama), no este script.
 */
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MODULO = 'captia-docs-acceso';
export const CANONICO = 'captia-technology/my-qa-captia-ai-app';
// Fuera de la huella: los dos ficheros que la registran (si entraran, la huella sería circular).
const FUERA_DE_HUELLA = new Set(['ORIGEN.json', 'CHANGELOG.md']);
const RE_VERSION = /^\d+\.\d+\.\d+$/;

const AQUI = dirname(fileURLToPath(import.meta.url));

const normalizar = (buffer) => buffer.toString('utf8').replace(/\r\n/g, '\n');

/** Ficheros de un directorio, con rutas relativas en formato POSIX y ordenadas. */
export function listar(dir, base = dir) {
  const salida = [];
  for (const nombre of readdirSync(dir)) {
    if (nombre === 'node_modules' || nombre === '.DS_Store' || nombre === 'Thumbs.db') continue;
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) salida.push(...listar(ruta, base));
    else salida.push(relative(base, ruta).split(sep).join('/'));
  }
  return salida.sort();
}

/** Huella SHA-256 del módulo: cada fichero (con finales de línea LF) y su ruta. */
export function huellaModulo(dirModulo) {
  const total = createHash('sha256');
  for (const ruta of listar(dirModulo)) {
    if (FUERA_DE_HUELLA.has(ruta)) continue;
    const contenido = createHash('sha256').update(normalizar(readFileSync(join(dirModulo, ruta)))).digest('hex');
    total.update(`${ruta}\0${contenido}\n`);
  }
  return total.digest('hex');
}

export function leerOrigen(dirModulo) {
  const ruta = join(dirModulo, 'ORIGEN.json');
  if (!existsSync(ruta)) return null;
  try {
    return JSON.parse(readFileSync(ruta, 'utf8'));
  } catch {
    return null;
  }
}

/** Versiones selladas del CHANGELOG: versión -> huella (o 'pendiente'), en el orden del fichero. */
export function leerVersiones(dirModulo) {
  const ruta = join(dirModulo, 'CHANGELOG.md');
  const versiones = new Map();
  if (!existsSync(ruta)) return versiones;
  let actual = null;
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const v = /^## (\d+\.\d+\.\d+)\b/.exec(linea);
    if (v) {
      actual = v[1];
      continue;
    }
    const h = /^sha256: `([0-9a-f]{64}|pendiente)`/.exec(linea);
    if (h && actual && !versiones.has(actual)) versiones.set(actual, h[1]);
  }
  return versiones;
}

const plantillaMiddleware = (dirModulo) => normalizar(readFileSync(join(dirModulo, 'middleware.plantilla.js')));

/** Ficheros locales que carga `middleware.js` (imports relativos, recursivo) y que son `.mjs`. */
export function importacionesMjs(raiz) {
  const vistos = new Set();
  const malos = [];
  const pendientes = [join(raiz, 'middleware.js')];
  while (pendientes.length) {
    const f = pendientes.pop();
    if (vistos.has(f) || !existsSync(f)) continue;
    vistos.add(f);
    if (f.endsWith('.mjs')) malos.push(relative(raiz, f).split(sep).join('/'));
    for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      pendientes.push(resolve(dirname(f), m[1]));
    }
  }
  return malos;
}

/** Comprobaciones de `verificar`. Devuelve una lista de `{ ok, texto }`. */
export async function verificar(raiz) {
  const dirModulo = join(raiz, 'acceso');
  const resultado = [];
  const anotar = (ok, texto) => resultado.push({ ok, texto });

  const origen = leerOrigen(dirModulo);
  const huella = huellaModulo(dirModulo);
  if (!origen || origen.modulo !== MODULO || !RE_VERSION.test(origen.version ?? '')) {
    anotar(false, 'acceso/ORIGEN.json falta o no es de este módulo');
  } else {
    anotar(
      huella === origen.sha256,
      huella === origen.sha256
        ? `acceso/ coincide con su ORIGEN.json (v${origen.version})`
        : `acceso/ NO coincide con su ORIGEN.json (v${origen.version}): se ha editado o la copia está incompleta. ` +
            'No se corrige aquí: se actualiza desde el canónico (node acceso/sync.mjs actualizar --canonico <clon>)',
    );
    const sellada = leerVersiones(dirModulo).get(origen.version);
    anotar(
      sellada === origen.sha256,
      sellada === origen.sha256
        ? `v${origen.version} está sellada en CHANGELOG.md con esa huella`
        : `v${origen.version} no está sellada en CHANGELOG.md con la huella de ORIGEN.json`,
    );
  }

  const stub = join(raiz, 'middleware.js');
  const stubOk = existsSync(stub) && normalizar(readFileSync(stub)) === plantillaMiddleware(dirModulo);
  anotar(stubOk, stubOk ? 'middleware.js es el stub estándar' : 'middleware.js no es idéntico a acceso/middleware.plantilla.js');

  // Vercel transpila `middleware.js` a CommonJS (el paquete no es "type": "module") y deja los `.mjs`
  // como ESM, que su runtime no deja cargar con require(): 500 MIDDLEWARE_INVOCATION_FAILED. Todo lo
  // que carga el middleware, directa o indirectamente, tiene que ser `.js`.
  const mjs = importacionesMjs(raiz);
  anotar(mjs.length === 0, mjs.length === 0
    ? 'el middleware no carga ningún .mjs'
    : `el middleware carga .mjs, que Vercel no admite: ${mjs.join(', ')}`);

  const config = join(raiz, 'acceso.config.js');
  if (!existsSync(config)) {
    anotar(false, 'falta acceso.config.js');
  } else {
    try {
      const { validarSitio } = await import(pathToFileURL(join(dirModulo, 'sitio.js')).href);
      const sitio = validarSitio((await import(pathToFileURL(config).href)).default);
      anotar(true, `acceso.config.js válido: ${sitio.sitio}, ${sitio.tipo}${sitio.tenant ? ` (${sitio.tenant})` : ''}`);
    } catch (e) {
      anotar(false, `acceso.config.js no es válido: ${e.message}`);
    }
  }
  return resultado;
}

function git(dir, ...args) {
  try {
    return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
}

/** Estado de una copia frente al canónico: 'al-dia' | 'desactualizada' | 'divergente' | 'canonico-sin-sellar'. */
export function comparar(raiz, canonico) {
  const local = huellaModulo(join(raiz, 'acceso'));
  const dirCanonico = join(canonico, 'acceso');
  const origenCanonico = leerOrigen(dirCanonico);
  const huellaCanonico = huellaModulo(dirCanonico);
  const versiones = leerVersiones(dirCanonico);
  const base = {
    local,
    canonico: huellaCanonico,
    versionCanonico: origenCanonico?.version ?? '?',
    commit: git(canonico, 'rev-parse', '--short', 'HEAD'),
    etiqueta: origenCanonico ? git(canonico, 'tag', '--list', `acceso-v${origenCanonico.version}`) : '',
  };
  if (!origenCanonico || huellaCanonico !== origenCanonico.sha256 || versiones.get(origenCanonico.version) !== huellaCanonico) {
    return { ...base, estado: 'canonico-sin-sellar' };
  }
  if (local === huellaCanonico) return { ...base, estado: 'al-dia' };
  const versionLocal = [...versiones].find(([, h]) => h === local)?.[0];
  if (versionLocal) return { ...base, estado: 'desactualizada', versionLocal };
  return { ...base, estado: 'divergente' };
}

/** Sustituye `acceso/` y `middleware.js` de `raiz` por los del canónico. No toca nada más. */
export function copiarModulo(canonico, raiz) {
  const origen = join(canonico, 'acceso');
  const destino = join(raiz, 'acceso');
  const nuevos = new Set(listar(origen));
  if (existsSync(destino)) {
    for (const ruta of listar(destino)) if (!nuevos.has(ruta)) rmSync(join(destino, ruta));
  }
  for (const ruta of nuevos) {
    const fichero = join(destino, ruta);
    mkdirSync(dirname(fichero), { recursive: true });
    writeFileSync(fichero, normalizar(readFileSync(join(origen, ruta))));
  }
  writeFileSync(join(raiz, 'middleware.js'), plantillaMiddleware(origen));
  return [...nuevos];
}

export function sellar(raiz, version) {
  if (!RE_VERSION.test(version ?? '')) throw new Error('uso: node acceso/sync.mjs sellar X.Y.Z');
  if (!existsSync(join(raiz, 'docs-meta', '13-estandar-acceso-documentaciones.md'))) {
    throw new Error(`solo se sella en el repositorio canónico (${CANONICO})`);
  }
  const dirModulo = join(raiz, 'acceso');
  const versiones = leerVersiones(dirModulo);
  const huella = huellaModulo(dirModulo);
  const previa = versiones.get(version);
  if (previa === undefined) throw new Error(`CHANGELOG.md no tiene la entrada «## ${version}»`);
  if (previa !== 'pendiente' && previa !== huella) {
    throw new Error(`v${version} ya está sellada con otra huella: una versión publicada no cambia; usa una nueva`);
  }
  const changelog = join(dirModulo, 'CHANGELOG.md');
  const texto = readFileSync(changelog, 'utf8');
  const cabecera = texto.search(new RegExp(`^## ${version.replace(/\./g, '\\.')}\\b`, 'm'));
  const despues = texto.slice(cabecera).replace(/^sha256: `pendiente`/m, `sha256: \`${huella}\``);
  writeFileSync(changelog, texto.slice(0, cabecera) + despues);
  const origen = { modulo: MODULO, version, sha256: huella, canonico: CANONICO, ruta: 'acceso/' };
  writeFileSync(join(dirModulo, 'ORIGEN.json'), `${JSON.stringify(origen, null, 2)}\n`);
  return huella;
}

function opcion(args, nombre) {
  const i = args.indexOf(nombre);
  return i >= 0 ? args[i + 1] : undefined;
}

async function principal(args) {
  const orden = args[0];
  const raiz = resolve(opcion(args, '--raiz') ?? join(AQUI, '..'));
  const canonico = opcion(args, '--canonico');

  if (orden === 'verificar') {
    const r = await verificar(raiz);
    for (const { ok, texto } of r) console.log(`${ok ? 'OK ' : 'MAL'} ${texto}`);
    return r.every((x) => x.ok) ? 0 : 1;
  }
  if (orden === 'huella') {
    console.log(huellaModulo(join(raiz, 'acceso')));
    return 0;
  }
  if (orden === 'secreto') {
    // Para que nadie lo vea: solo se escribe hacia una tubería o un fichero, nunca a la terminal.
    if (process.stdout.isTTY) {
      console.error('El secreto no se muestra. Redirígelo: node acceso/sync.mjs secreto | vercel env add DOCS_AUTZ_SECRETO <entorno>');
      return 2;
    }
    process.stdout.write(randomBytes(48).toString('base64url'));
    return 0;
  }
  if (orden === 'sellar') {
    console.log(`v${args[1]} sellada: ${sellar(raiz, args[1])}`);
    return 0;
  }
  if (orden === 'comparar' || orden === 'actualizar') {
    if (!canonico || !existsSync(join(canonico, 'acceso'))) {
      console.error(`uso: node acceso/sync.mjs ${orden} --canonico <clon local de ${CANONICO}>`);
      return 2;
    }
    const c = comparar(raiz, resolve(canonico));
    const ref = `canónico v${c.versionCanonico} (commit ${c.commit || '?'}${c.etiqueta ? `, etiqueta ${c.etiqueta}` : ', sin etiqueta'})`;
    if (c.estado === 'canonico-sin-sellar') {
      console.error(`El ${ref} tiene cambios sin sellar en acceso/: no es una referencia válida.`);
      return 2;
    }
    if (c.estado === 'al-dia') {
      console.log(`Al día con el ${ref}.`);
      return 0;
    }
    if (c.estado === 'divergente') {
      console.error(`DIVERGENTE: esta copia (huella ${c.local.slice(0, 12)}…) no es ninguna versión publicada del ${ref}. Revísala a mano antes de actualizar.`);
      return 1;
    }
    if (orden === 'comparar') {
      console.error(`Desactualizada: v${c.versionLocal} → ${ref}. Actualiza con: node acceso/sync.mjs actualizar --canonico ${canonico}`);
      return 1;
    }
    const ficheros = copiarModulo(resolve(canonico), raiz);
    console.log(`Actualizada v${c.versionLocal} → ${ref}: ${ficheros.length} ficheros en acceso/ y middleware.js. Nada más se ha tocado.`);
    return 0;
  }
  console.error(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(2, 10).join('\n'));
  return 2;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  principal(process.argv.slice(2)).then(
    (codigo) => process.exit(codigo),
    (e) => {
      console.error(e.message);
      process.exit(2);
    },
  );
}
