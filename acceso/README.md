# `acceso/` — control de acceso estándar de las documentaciones de CAPTIA

**No se edita aquí** salvo en el repositorio canónico, `captia-technology/my-qa-captia-ai-app`.
En cualquier otro repositorio esta carpeta es una copia: se actualiza con
`node acceso/sync.mjs actualizar --canonico <clon de my-qa>`, nunca a mano.

La norma —qué está prohibido, quién entra, sesiones, perímetro, IAM, alta de un cliente, pruebas
obligatorias y checklist de publicación— está en
`my-qa-captia-ai-app/docs-meta/13-estandar-acceso-documentaciones.md`.

## Qué aporta cada repositorio

Solo tres ficheros en su raíz:

| Fichero | Qué es |
|---|---|
| `middleware.js` | El stub de `middleware.plantilla.js`, idéntico en todos. Lo comprueba `verificar` |
| `acceso.config.js` | Sitio, tipo (`GENERAL` / `TENANT_PRIVATE`), tenant y textos de la pantalla de acceso |
| `acceso-marcas.js` | (Opcional) el logo del cliente para la pantalla de acceso, en base64 |

## Piezas

| Fichero | Papel |
|---|---|
| `index.js` | `crearMiddleware(config)`: el flujo de cada petición, el formulario y `/salir` |
| `firebase.js` | AuthProvider: login, session cookie, verificación y revocación |
| `firestore.js` | IdentityAccessRepository: ficha, membresías y tenant, solo lectura |
| `politica.js` | `decidir()`: la regla de acceso, pura |
| `autorizacion.js` | Cookie de autorización firmada (HMAC) |
| `cookies.js` | Nombres, perímetro `docs.captia.ai` y atributos de las cookies |
| `google.js` | Token de Google: WIF de Vercel, clave transitoria o emulador |
| `entorno.js` | Variables de entorno y guardas (fallo = sitio cerrado) |
| `sitio.js` | Validación de `acceso.config.js` |
| `pagina.js`, `marca-captia.js` | Pantallas autocontenidas: acceso, sin acceso, no disponible |
| `sync.mjs` | Integridad (`verificar`), `comparar`, `actualizar`, `sellar`, `secreto` |
| `pruebas/` | Unitarias, de flujo, batería del sitio y batería con emuladores |

## Órdenes

```bash
npm run verificar             # integridad + pruebas del módulo + batería del sitio (CI)
npm run verificar:emulador    # batería contra Firebase emulado (local; firebase-tools y Java 21)
node acceso/sync.mjs comparar --canonico ../my-qa-captia-ai-app
node acceso/sync.mjs secreto | vercel env add DOCS_AUTZ_SECRETO production
```
