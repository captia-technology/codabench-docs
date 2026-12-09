/**
 * Pruebas de `sync.mjs`: huella, verificación de una copia, sellado inmutable, comparación con el
 * canónico y actualización. Trabajan sobre copias en un directorio temporal; no tocan este repo.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { comparar, copiarModulo, huellaModulo, importacionesMjs, leerOrigen, listar as listarTodo, sellar, verificar } from '../sync.mjs';

const MODULO = join(dirname(fileURLToPath(import.meta.url)), '..');
const temporal = mkdtempSync(join(tmpdir(), 'acceso-sync-'));
after(() => rmSync(temporal, { recursive: true, force: true }));

const CONFIG = "export default { sitio: 'demo', tipo: 'TENANT_PRIVATE', tenant: 'tenant_demo', marca: { titulo: 'Demo', descripcion: 'Demo.' } };\n";
let n = 0;

/** Un repositorio de pruebas con el módulo copiado; `canonico` añade la marca del repo canónico. */
function repo({ canonico = false, version = '9.9.9' } = {}) {
  const raiz = join(temporal, `repo-${n++}`);
  cpSync(MODULO, join(raiz, 'acceso'), { recursive: true, filter: (o) => !o.includes('node_modules') });
  writeFileSync(join(raiz, 'middleware.js'), readFileSync(join(MODULO, 'middleware.plantilla.js')));
  writeFileSync(join(raiz, 'acceso.config.js'), CONFIG);
  mkdirSync(join(raiz, 'docs-meta'), { recursive: true });
  if (canonico) writeFileSync(join(raiz, 'docs-meta', '13-estandar-acceso-documentaciones.md'), '');
  // Una entrada propia y sellada, para no depender del estado del CHANGELOG real.
  const changelog = join(raiz, 'acceso', 'CHANGELOG.md');
  writeFileSync(changelog, readFileSync(changelog, 'utf8').replace(/^## /m, `## ${version} — prueba\n\nsha256: \`pendiente\`\n\n## `));
  if (canonico) sellar(raiz, version);
  return raiz;
}

const fallos = async (raiz) => (await verificar(raiz)).filter((r) => !r.ok).map((r) => r.texto);

test('huella: no cambia con los finales de línea y sí con el contenido', () => {
  const raiz = repo();
  const antes = huellaModulo(join(raiz, 'acceso'));
  const f = join(raiz, 'acceso', 'politica.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace(/\n/g, '\r\n'));
  assert.equal(huellaModulo(join(raiz, 'acceso')), antes, 'CRLF no cuenta');
  writeFileSync(f, `${readFileSync(f, 'utf8')}// cambio\n`);
  assert.notEqual(huellaModulo(join(raiz, 'acceso')), antes);
});

test('verificar: una copia sellada pasa; editada, sin stub o con mala configuración, no', async () => {
  const canonico = repo({ canonico: true });
  assert.deepEqual(await fallos(canonico), []);
  const f = join(canonico, 'acceso', 'politica.js');
  writeFileSync(f, readFileSync(f, 'utf8').replace("'ADMIN_GLOBAL'", "'OTRO'"));
  assert.ok((await fallos(canonico)).some((t) => t.includes('NO coincide')));

  const sinStub = repo({ canonico: true });
  writeFileSync(join(sinStub, 'middleware.js'), "export default () => new Response('abierto');\n");
  assert.ok((await fallos(sinStub)).some((t) => t.includes('middleware.js')));

  const malaConfig = repo({ canonico: true });
  writeFileSync(join(malaConfig, 'acceso.config.js'), "export default { sitio: 'demo', tipo: 'GENERAL', tenant: 'x', marca: {} };\n");
  assert.ok((await fallos(malaConfig)).some((t) => t.includes('acceso.config.js')));
});

test('verificar: reescribir ORIGEN.json sin sellar la versión en CHANGELOG no basta', async () => {
  const raiz = repo({ canonico: true });
  const f = join(raiz, 'acceso', 'politica.js');
  writeFileSync(f, `${readFileSync(f, 'utf8')}// cambio\n`);
  const origen = leerOrigen(join(raiz, 'acceso'));
  writeFileSync(join(raiz, 'acceso', 'ORIGEN.json'), JSON.stringify({ ...origen, sha256: huellaModulo(join(raiz, 'acceso')) }));
  assert.ok((await fallos(raiz)).some((t) => t.includes('no está sellada')));
});

test('sellar: solo en el canónico, y una versión sellada no cambia de huella', () => {
  assert.throws(() => sellar(repo(), '9.9.9'), /canónico/);
  const raiz = repo({ canonico: true });
  assert.doesNotThrow(() => sellar(raiz, '9.9.9'), 'resellar con la misma huella es idempotente');
  const f = join(raiz, 'acceso', 'politica.js');
  writeFileSync(f, `${readFileSync(f, 'utf8')}// cambio\n`);
  assert.throws(() => sellar(raiz, '9.9.9'), /ya está sellada/);
  assert.throws(() => sellar(raiz, '1.2'), /uso/);
});

test('comparar: al día, desactualizada, divergente y canónico sin sellar', () => {
  const v1 = repo({ canonico: true, version: '9.9.8' });
  const copia = join(temporal, `copia-${n++}`);
  mkdirSync(copia);
  copiarModulo(v1, copia);
  assert.equal(comparar(copia, v1).estado, 'al-dia');

  // El canónico publica 9.9.9 con un cambio: la copia queda desactualizada.
  const f = join(v1, 'acceso', 'politica.js');
  writeFileSync(f, `${readFileSync(f, 'utf8')}// 9.9.9\n`);
  assert.equal(comparar(copia, v1).estado, 'canonico-sin-sellar');
  const changelog = join(v1, 'acceso', 'CHANGELOG.md');
  writeFileSync(changelog, readFileSync(changelog, 'utf8').replace(/^## /m, '## 9.9.9 — prueba\n\nsha256: `pendiente`\n\n## '));
  sellar(v1, '9.9.9');
  const r = comparar(copia, v1);
  assert.equal(r.estado, 'desactualizada');
  assert.equal(r.versionLocal, '9.9.8');

  const g = join(copia, 'acceso', 'firestore.js');
  writeFileSync(g, `${readFileSync(g, 'utf8')}// local\n`);
  assert.equal(comparar(copia, v1).estado, 'divergente');
});

test('actualizar (copiarModulo): sustituye acceso/ y el stub, borra lo sobrante y no toca nada más', async () => {
  const canonico = repo({ canonico: true });
  const destino = join(temporal, `destino-${n++}`);
  mkdirSync(join(destino, 'acceso'), { recursive: true });
  mkdirSync(join(destino, 'docs'), { recursive: true });
  writeFileSync(join(destino, 'acceso', 'sobrante.mjs'), '');
  writeFileSync(join(destino, 'middleware.js'), 'viejo');
  writeFileSync(join(destino, 'docs', 'pagina.md'), '# contenido');
  writeFileSync(join(destino, 'acceso.config.js'), CONFIG);
  copiarModulo(canonico, destino);
  assert.equal(existsSync(join(destino, 'acceso', 'sobrante.mjs')), false);
  assert.equal(readFileSync(join(destino, 'docs', 'pagina.md'), 'utf8'), '# contenido');
  assert.deepEqual(await fallos(destino), []);
});

test('el módulo no contiene nada con forma de credencial (lo copian repos con detectores de secretos)', () => {
  // Los mismos patrones genéricos que usan los detectores de los repositorios que copian el módulo
  // (por ejemplo `scripts/checks.py` de CAPTIA-BMS-MLOPS). Un valor ficticio de prueba que los
  // dispara rompe el CI de otro repo: aquí falla antes.
  const patrones = [
    /(password|passwd|secret|token|api[_-]?key)\s*[=:]\s*['"][^'"\s]{12,}['"]/i,
    /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/,
    /AIza[0-9A-Za-z_-]{35}/,
    /gh[pousr]_[A-Za-z0-9]{30,}/,
  ];
  const hallazgos = [];
  for (const ruta of listarTodo(MODULO)) {
    readFileSync(join(MODULO, ruta), 'utf8').split('\n').forEach((linea, i) => {
      if (patrones.some((p) => p.test(linea))) hallazgos.push(`${ruta}:${i + 1}`);
    });
  }
  assert.deepEqual(hallazgos, []);
});

test('verificar: el middleware no puede cargar .mjs (Vercel lo transpila a CommonJS y falla)', async () => {
  const raiz = repo({ canonico: true });
  assert.deepEqual(importacionesMjs(raiz), [], 'el módulo canónico solo carga .js');
  writeFileSync(join(raiz, 'acceso', 'extra.mjs'), 'export const x = 1;\n');
  const indice = join(raiz, 'acceso', 'index.js');
  writeFileSync(indice, `import { x } from './extra.mjs';\n${readFileSync(indice, 'utf8')}`);
  assert.deepEqual(importacionesMjs(raiz), ['acceso/extra.mjs']);
  assert.ok((await fallos(raiz)).some((t) => t.includes('carga .mjs')));
});
