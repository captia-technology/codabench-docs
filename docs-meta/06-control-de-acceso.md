# La guía pide la cuenta de captia.ai, pero el repositorio sigue siendo público

Desde el 2026-12-07 la guía aplica el **estándar obligatorio de acceso a las documentaciones de
CAPTIA**. La norma —quién entra, sesiones, IAM, variables, alta, pruebas obligatorias, checklist de
publicación y rollback— no se repite aquí: vive en `my-qa-captia-ai-app`,
`docs-meta/13-estandar-acceso-documentaciones.md`, y la historia del cambio en su
`docs-meta/12-control-de-acceso.md`. Este documento cuenta **lo propio de este repositorio**.

```
navegador ──► docs-codabench.captia.ai ──► middleware.js (stub) ──► acceso/ ──┬── cuenta con acceso ──► la guía
                                                                              └── sin sesión ──► /acceso
```

| Fecha | Qué |
|---|---|
| 2026-10-28 | La guía pide credencial: una por cliente (`DOCS_ACCESOS`), con el middleware del manual copiado |
| 2026-12-07 | Estándar de CAPTIA: cuenta de captia.ai, sitio `GENERAL`. Desarrollado y validado en local |
| 2026-12-09 | **Publicado** (PR #9, merge `c326ab1`, módulo v1.0.3). Comprobado en `docs-codabench.captia.ai`: formulario nuevo, recursos 401, Firebase real. Registro completo en `my-qa-captia-ai-app/docs-meta/12` |
| 2026-12-09 | P7 descartada por decisión expresa: `DOCS_ACCESOS` y `DOCS_SESION_SECRETO` se conservan indefinidamente en el proyecto de Vercel para un eventual rollback; el middleware nuevo no las usa |

## Lo primero: cierra el sitio, no el contenido

**El repositorio sigue siendo público en GitHub**, por decisión expresa del 2026-10-28. Todo lo que
el sitio enseña está en `docs/` y se lee en github.com sin cuenta. El control de acceso evita que la
guía se navegue como un sitio web abierto y que la indexen los buscadores; **no protege nada de lo
que hay en el repositorio**. Las reglas de contenido no cambian: lo que no se pondría en un sitio
abierto tampoco va aquí. Si algún día el contenido tiene que ser restringido de verdad, el paso es
hacer privado el repositorio.

## Quién entra

La guía es `GENERAL` (`acceso.config.js`): entra **cualquier persona con acceso legítimo a
captia.ai** —ficha en captia.ai y, o bien rol `ADMIN_GLOBAL`, o al menos una membresía no
suspendida en algún tenant—. Se entra con el mismo correo y la misma contraseña que en captia.ai.
Dar o quitar acceso se hace en captia.ai; la guía se entera en 5 minutos como máximo.

**Cambio respecto al sistema anterior:** quien tenía credencial de `DOCS_ACCESOS` pero no tiene
cuenta en captia.ai deja de entrar (decisión D3). Si alguien de fuera de los clientes de captia.ai
necesita leer la guía, necesita una cuenta en captia.ai.

## Lo propio de este repositorio

- **El módulo `acceso/` es público aquí.** No contiene secretos ni datos de clientes —sus pruebas usan
  identificadores ficticios—, pero sí la lógica de acceso y los nombres de colección de captia.ai
  que lee (`tenant_users`, `tenants/*/users`). La seguridad no depende de ocultarlos: las reglas de
  Firestore niegan esas rutas a los clientes, el middleware las lee con su propia identidad
  (`docs-auth`, WIF) y los secretos viven en Vercel.
- **El CI no puede consultar el módulo canónico**, porque está en un repositorio privado, y no se le
  da ninguna credencial de GitHub para hacerlo. Aquí corre `npm run verificar`: que la copia coincide
  con su `ORIGEN.json` y con la versión sellada de su `CHANGELOG.md`, el stub, la configuración y
  las pruebas. **Eso no impide modificar el módulo** —quien edita `acceso/` puede reescribir también
  `ORIGEN.json`—; lo impide la revisión de las PR. Que la copia es la última versión publicada lo
  comprueba quien la actualiza, con `node acceso/sync.mjs comparar --canonico <clon de my-qa>`.
- **El dominio está fuera del perímetro** de la sesión compartida (`docs-codabench.captia.ai` no
  cuelga de `docs.captia.ai`): aquí la cookie de identidad es solo del sitio y se entra con el
  formulario aunque ya se haya entrado en el manual. Es lo esperado (estándar, sección 5).
- **Variables del proyecto de Vercel**: las compartidas del equipo y `DOCS_AUTZ_SECRETO`, propio de
  este proyecto y distinto en Production y Preview. El middleware ya no usa `DOCS_ACCESOS` ni
  `DOCS_SESION_SECRETO`, pero **se conservan** en el proyecto, sin borrar ni modificar: el
  despliegue anterior las necesita para que un *Instant Rollback* siga protegido (P7 descartada,
  `my-qa-captia-ai-app/docs-meta/12`).

## Consecuencias en el resto del repositorio

- **`vercel.json`**: el `ignoreCommand` vigila también `acceso`, `acceso.config.js` y
  `acceso-marcas.js`.
- **CI** corre `npm run verificar` en lugar de `scripts/acceso.test.mjs`, que se retira junto con
  `scripts/credencial_cliente.py`.
- **`scripts/check_dominio.py`** entra por el formulario con una cuenta de captia.ai
  (`DOCS_CORREO`, y la contraseña sin eco o en `DOCS_CONTRASENA`), y con `DOCS_CORREO_SIN_ACCESO`
  comprueba además que una cuenta sin acceso recibe 403. Ya no existe `DOCS_CREDENCIAL`.

## Validación

En local, el 2026-12-07, sin tocar producción: `npm run verificar`, `npm run verificar:emulador`
(Firebase emulado), `npm run build` y `npm run verificar:e2e` (el build servido detrás del
middleware, con `check_dominio.py --local`), además de las pruebas propias del repositorio.

## Problemas frecuentes

**En local, con `npm start`, no pide nada.** Es lo esperado: el servidor de desarrollo de
Docusaurus no ejecuta `middleware.js`. `npm run verificar:e2e` sí.

**Una persona entra en captia.ai pero aquí ve «No tienes acceso».** No tiene ninguna membresía
activa en captia.ai (por ejemplo, solo una suspendida) ni es `ADMIN_GLOBAL`.

**`check_dominio.py` dice `EL SITIO ESTA ABIERTO`.** El despliegue publicado es anterior al
2026-10-28 (un *Instant Rollback* lo provoca) o Vercel no ejecuta el middleware.
