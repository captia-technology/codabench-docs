# codabench-docs

Sitio de documentación de **cómo crear y mantener competiciones en Codabench**: 26 páginas en
español repartidas en 7 secciones, más una herramienta que prepara en el navegador los ficheros de
una competición, con Docusaurus 3.10.2 y publicado en Vercel bajo
**https://docs-codabench.captia.ai**. El contenido se etiqueta como contrastado con **Codabench
v1.31.2**, tras la revisión de septiembre de 2026. Esa etiqueta se apoya en las notas de
publicación y en el código de esa versión —formularios del editor y modelos—, **no** en haber
vuelto a montar una competición sobre una instancia con ella; la distinción importa y está
registrada en [`docs-meta/04-sync-codabench-v1.31.2.md`](docs-meta/04-sync-codabench-v1.31.2.md).

Este fichero es un índice, no un manual. El detalle vive donde se carga solo cuando hace falta:

| Dónde | Qué contiene | Cuándo se carga |
|---|---|---|
| `.claude/skills/code-documentation/` | Cómo documentar: método, plantillas, contrato de diseño, QA visual | Al trabajar en documentación |
| `.claude/rules/documentacion.md` | La plantilla de página y sus invariantes, desarrolladas | Al tocar `docs/**/*.md` |
| `.claude/rules/design-system.md` | Los tokens de marca y por qué el tema no se bifurca | Al tocar `src/`, `static/img/` o la configuración |
| `.claude/hooks/validar_doc.py` | Valida el documento recién escrito y le devuelve los fallos a Claude | Automático, tras cada `Write` o `Edit` |
| `scripts/build_nav.py` | `SECCIONES`: la declaración de la navegación, el mapa y `docs-map.json` | Al añadir, mover o renombrar una página |
| `src/components/PrepararFicheros/` | La herramienta de «Preparar los ficheros»: lógica en `.mjs` sin React, interfaz en `index.js` | Al tocar la herramienta |
| `static/plantillas/` | El programa de puntuación genérico y los scripts del kit de inicio, que la herramienta empaqueta y el docente descarga | Al tocar lo que se distribuye |
| [`README.md`](README.md) | Empezar, organización, despliegue, comandos y qué hacer cuando Codabench cambia | A mano |
| `docs-meta/` | Cómo se montó todo y por qué cada decisión es como es | A mano, cuando haga falta el porqué |

## Lo mínimo que hay que saber

**El repositorio es público, aunque el sitio pida la cuenta de captia.ai.** La guía se sirve tras el
control de acceso estándar de CAPTIA (ver «Acceso» abajo y
[`docs-meta/06-control-de-acceso.md`](docs-meta/06-control-de-acceso.md)), pero todo lo que
enseña está en `docs/` y se lee en GitHub sin cuenta: **el control cierra el sitio, no el
contenido**, y no cambia nada de lo que puede salir. Nada en el árbol que identifique a nadie: ni URLs
de instancias internas de Codabench, ni nombres de cola de ejecución de un cliente, ni correos con
dominio real (`@ejemplo.com` y `@example.com` sí), ni IPs, ni credenciales o tokens. El hook lo
comprueba al escribir y `scripts/check_docs.py` lo bloquea en CI, pero **los dos solo miran
`docs/`**: fuera de ahí —`docs-meta/`, `scripts/`, `.claude/`— no hay validación automática y el
cuidado es humano. Y un *Instant Rollback* a un despliegue anterior al 2026-10-28 publica la guía
abierta.

**`docs-meta/` no entra en el sitio, pero se lee en GitHub.** Está fuera de `docs/`, que es lo
único que Docusaurus publica; ahí va el porqué de las decisiones y los registros fechados. Que no
se publique en el sitio no lo hace privado: no escribas ahí nada que no pondrías en la portada.

**La navegación se declara, no se deduce.** El orden del sidebar, la etiqueta de cada página, los
`_category_.json`, `docs/mapa-de-la-guia.md` y `docs-map.json` salen todos de `SECCIONES`, dentro
de `scripts/build_nav.py`. Si aparece un documento que no está declarado ahí, el script **falla** y
CI con él. Es deliberado: colocar una página en el recorrido de la guía es una decisión. El orden
de las siete secciones es el orden real de montar una competición (Empezar → Preparar →
Competición → Recursos → Evaluación → Submissions → Referencia), no el alfabético. Las páginas son
`.md`; solo las que llevan un componente —la portada y dos de «Preparar los ficheros»— son `.mdx`.

**Publica Vercel, no Actions.** El workflow de `.github/workflows/` solo verifica lo que el build
de Vercel no ve (`check_docs.py` y `build_nav.py --check`, que son Python, y las pruebas del
middleware y de la herramienta, que el build no ejecuta). Dos trampas de
despliegue —el `ignoreCommand` que solo mira el último commit contra su padre, y que `vercel.json`
no admite ni comentarios ni claves inventadas— están contadas en [`README.md`](README.md); merece
la pena leerlas antes de tocar `vercel.json` o de encadenar commits.

**El tema es copia exacta del design system y no se bifurca.** `src/css/custom.css`,
`src/components/Portada/` y `static/img/logo-mark.svg` vienen del Captia Technology Design System a
través del manual de captia.ai, sin un valor cambiado. La autoridad visual de la organización es
una sola: si un color o un radio no cuadran aquí, se arregla en el sistema, no en este repositorio.
Lo que sí cambia es el contenido, el dominio y la navegación. La herramienta de
`src/components/PrepararFicheros/` es de este sitio, pero no define ni un color: consume los
tokens del tema y usa los botones de Infima y el Admonition del tema.

**La herramienta promete notas que tiene que cumplir Codabench.** Calcula las notas de referencia
en JavaScript (`metricas.mjs`) y las escribe en las instrucciones y en el kit de inicio; quien las
comprueba de verdad es `static/plantillas/puntuacion/score.py`, en Codabench. Las dos cuentas
tienen que ser idénticas —mismo orden al sumar, mismo redondeo—, y `score.py` y los scripts del
kit tienen que seguir corriendo en Python 3.7, la imagen por defecto de Codabench. Las pruebas
cruzadas de `scripts/preparar.test.mjs` ejecutan el `score.py` real para vigilarlo. Todo se hace
en el navegador: ni el CSV ni los zip salen del ordenador del docente, y eso no se cambia
(`docs-meta/07-preparar-ficheros.md`).

**Cuando Codabench cambia, hay que revisar la guía.** Es un producto externo con su propio
calendario. Cuando publique una versión que cambie la interfaz descrita y nadie toque la guía, la
afirmación «contrastado con Codabench v1.31.2» pasa a ser falsa en un sitio público, y **ningún
build ni validador lo detecta**. `python scripts/check_codabench.py` compara la última release
publicada de `codalab/codabench` con la que declara este sitio y dice qué páginas dependen de qué
fuentes; `--fijar` cierra el ciclo subiendo la etiqueta. El paso del medio —contrastar pantalla a
pantalla— es de criterio y no se automatiza, y **`--fijar` nunca va antes de haberlo hecho**:
convertiría una afirmación caducada en una falsa, que es peor, porque la caducada se detecta
comparando versiones y la falsa solo la descubre un lector con la pantalla delante.

## Acceso — estándar obligatorio de CAPTIA

- **El control de acceso NO se modifica en este repositorio.** `middleware.js` (stub) y `acceso/`
  (copia del módulo canónico) son idénticos en todas las documentaciones; `npm run verificar` lo
  comprueba en CI. Lo único propio es `acceso.config.mjs` (tipo `GENERAL`).
- **La norma** es `my-qa-captia-ai-app/docs-meta/13-estandar-acceso-documentaciones.md`, y el
  procedimiento para sesiones de Claude Code, la skill
  `my-qa-captia-ai-app/.claude/skills/documentacion-cliente/SKILL.md`. Si no se cargan solas (la
  sesión no arrancó en ese repositorio), se leen a mano antes de tocar nada de acceso.
- **Prohibido**: otro mecanismo de acceso, usuarios o contraseñas propios de la documentación,
  bypass o credenciales de servicio, emuladores en Vercel y secretos compartidos con otros proyectos.
- **Quién entra lo decide captia.ai**: cualquier persona con acceso legítimo a captia.ai. Dar o
  quitar acceso se hace allí.
- **El módulo es público aquí** (el repositorio lo es): sin secretos ni datos de clientes en él, y
  nunca una credencial de GitHub en el CI para consultar el canónico ([06](docs-meta/06-control-de-acceso.md)).
- **Actualizar el módulo**: `node acceso/sync.mjs actualizar --canonico <clon de my-qa-captia-ai-app>`,
  nunca a mano.

## Comandos

```bash
python scripts/check_docs.py          # invariantes de docs/ — lo mismo que corre en CI
python scripts/build_nav.py --check   # navegación declarada, mapa y docs-map — también en CI
python scripts/build_nav.py --apply   # regenera orden, categorías, mapa y docs-map
python scripts/add_frontmatter.py --apply     # title de un documento nuevo, a partir de su H1
python scripts/normalize_headings.py --apply  # un solo H1 por documento
python scripts/check_fuentes.py       # las URL externas que cita la guía siguen vivas
python scripts/check_codabench.py     # ¿sigue siendo v1.31.2 la versión contrastada?
python scripts/check_codabench.py --fijar   # cierre del ciclo, DESPUÉS de revisar el contenido
npm run verificar                     # control de acceso: integridad del módulo y pruebas — también en CI
npm run verificar:emulador            # la batería contra Firebase emulado (local)
python scripts/test_puntuacion.py     # programa de puntuación genérico — también en CI
node --test scripts/preparar.test.mjs scripts/zip.test.mjs   # la herramienta — también en CI
python scripts/check_dominio.py      # el sitio publicado, entrando con DOCS_CORREO (cuenta de captia.ai)
npm start                             # previsualización local
npm run build                         # build de producción, SIN --locale
```

Los tres que escriben en el árbol —`build_nav.py`, `add_frontmatter.py` y `normalize_headings.py`—
son idempotentes y traen el par `--apply`/`--check`; los `check_*` no escriben nada y no llevan
`--check` porque comprobar es lo único que hacen, con `check_codabench.py --fijar` como única
excepción. `check_fuentes.py` y
`check_codabench.py` salen a la red y por eso se ejecutan a mano, no en CI. Al añadir un documento
el orden es `normalize_headings.py` → `add_frontmatter.py` → declararlo en `SECCIONES` →
`build_nav.py --apply`, y el paso de en medio es a mano a propósito.

## Convenciones de la organización

El harness de este repositorio **hereda** del de `my-qa-captia-ai-app` (el manual de captia.ai), que
a su vez sigue el estándar CAPTIA que marca `captia.ai`: skills con descripción en español y
fórmula de disparo «Usar cuando se trabaje en…», agents con `name`/`description`/`model`, hooks en
Python, reglas en `.claude/rules/`. Antes de inventar algo nuevo aquí, mira cómo está resuelto
allí: dos dialectos del mismo harness en la misma organización serían un fallo de diseño.

Y las reglas de escritura, que valen igual para el sitio y para el repositorio: español correcto y
completo con todas las tildes, comentarios que explican **por qué** y no lo que ya se ve en el
código, nada de emoji en títulos ni en front matter, ficheros en LF, y ningún hecho afirmado que no
se pueda comprobar en el repositorio o en una fuente citada.
