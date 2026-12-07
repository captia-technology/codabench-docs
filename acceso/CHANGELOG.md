# Cambios del módulo de acceso

Cada versión publicada lleva la huella SHA-256 de su contenido (`node acceso/sync.mjs huella`).
Una versión sellada **no cambia**: `sync.mjs sellar` se niega. Un cambio, por pequeño que sea, es
una versión nueva. Procedimiento: `docs-meta/13-estandar-acceso-documentaciones.md`, sección 8.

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
