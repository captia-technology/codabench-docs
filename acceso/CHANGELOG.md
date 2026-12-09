# Cambios del módulo de acceso

Cada versión publicada lleva la huella SHA-256 de su contenido (`node acceso/sync.mjs huella`).
Una versión sellada **no cambia**: `sync.mjs sellar` se niega. Un cambio, por pequeño que sea, es
una versión nueva. Procedimiento: `docs-meta/13-estandar-acceso-documentaciones.md`, sección 8.

## 1.0.3 — 2026-12-09

sha256: `eb7048d587148a30299738be1efb94766ff97fa5ef0f917e9257f7d4d43778c1`

**Corrige un fallo que solo se ve en Vercel.** Obliga a renombrar en cada repo `acceso.config.mjs` →
`acceso.config.js` y `acceso-marcas.mjs` → `acceso-marcas.js`, y a redesplegar.

- Vercel transpila `middleware.js` a CommonJS (los repos no son `"type": "module"`, porque
  `docusaurus.config.js` usa `require`) y deja los `.mjs` como ESM, que su runtime no deja cargar con
  `require()`: cada petición daba `500 MIDDLEWARE_INVOCATION_FAILED` (`ERR_REQUIRE_ESM`). Cerrado, nunca
  abierto, pero inservible. En local no se ve: Node sí carga ESM desde CommonJS. Visto en las previews
  de P4.
- Todo lo que carga el middleware pasa a `.js`: los módulos del runtime, `acceso.config.js` y
  `acceso-marcas.js` (lo que ya funcionaba en producción con el sistema anterior). Las herramientas y
  las pruebas (`sync.mjs`, `pruebas/`) no se despliegan y siguen en `.mjs`.
- `sync.mjs verificar` comprueba ahora que el middleware no carga ningún `.mjs`, en el CI de todos
  los repos.

## 1.0.2 — 2026-12-09

sha256: `5eb2cbcc4139f775dd868e84da80b99eaac0647b94446580adf19a3b5876f106`

Rendimiento de los sitios `GENERAL`; no cambia quién entra. Se aplica al redesplegar.

- La lista de IDs de tenant se guarda 10 min por instancia. Antes cada revalidación la volvía a pedir
  entera: con 500 tenants, una cuenta con ficha y sin membresía activa costaba ~1.000 lecturas cada
  60 s mientras navegaba. Ahora, ~500 (solo las membresías) y 2 llamadas de lista cada 10 min por
  instancia. Las membresías y su estado se siguen leyendo en el momento; un tenant creado hace menos
  de 10 min aún no cuenta (se deniega de más, nunca se permite de más).
- El doble de Firestore de las pruebas pagina como el real, y una prueba fija el coste con 200 y 500
  tenants.

## 1.0.1 — 2026-12-07

sha256: `c9009858648a29e7a52df463e813e0eb8dc05c613693bcd32590a0a3c7a6bcf7`

Solo pruebas; no cambia el comportamiento ni obliga a redesplegar.

- Dos valores ficticios de las pruebas (`acceso/pruebas/`) tenían forma de credencial y los
  rechazaba el detector de secretos de un repositorio que copia el módulo (CAPTIA-BMS-MLOPS). Se
  acortan, y una prueba nueva impide que vuelva a pasar.

## 1.0.0 — 2026-12-07

sha256: `5a2ac1a3568ab1216ec0af21619b62a8dcd1b5fd8ce25d334777a7cc7fffcc36`

Primera versión del estándar. Sustituye al control de acceso con credencial por cliente
(`DOCS_ACCESOS`, HTTP Basic, `DOCS_SESION_SECRETO` compartido).

- Login con la cuenta de captia.ai (Firebase Authentication) y session cookie de 7 días.
- Regla `GENERAL` / `TENANT_PRIVATE` sobre la ficha, las membresías y el estado del tenant.
- Revalidación cada 5 min con comprobación de revocación; gracia de 30 min solo ante errores
  transitorios; cookie de autorización firmada con un secreto por proyecto.
- Credencial de Google por WIF de Vercel (o clave transitoria); modo emulador solo en local.
- Requiere en Vercel: `DOCS_FIREBASE_PROYECTO`, `DOCS_FIREBASE_API_KEY`, `DOCS_AUTZ_SECRETO` y la
  credencial (`DOCS_GCP_WIF_PROVEEDOR` + `DOCS_GCP_CUENTA_SERVICIO`, o `DOCS_GCP_CLAVE`).
