/**
 * Las tres páginas del control de acceso: entrar, sin acceso y no disponible.
 *
 * Autocontenidas a propósito —logos en línea y CSS en línea—: todo lo demás del sitio está detrás del
 * control y no cargaría. Los tokens son los del Captia Technology Design System (`src/css/custom.css`
 * del manual), con dos añadidos medidos: el borde de los campos (#8c8c8c sobre blanco 3.36, #64748b
 * sobre #12151d 3.83; WCAG pide 3 para controles) y el aviso (#991b1b sobre #fef2f2 7.60, #fecaca
 * sobre #2a1215 12.14).
 */
import { createHash } from 'node:crypto';
import { CAPTIA, CAPTIA_OSCURO, MARCA } from './marca-captia.mjs';

export const RUTA_ACCESO = '/acceso';
export const RUTA_SALIR = '/salir';

const escapar = (texto) =>
  String(texto).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const OSCURO =
  '--fondo:#0c0e14;--tarjeta:#12151d;--texto:#f1f5f9;--secundario:#94a3b8;--borde:#ffffff14;' +
  '--campo:#64748b;--primario:#00ff79;--sobre-primario:#0a0a0a;--error-fondo:#2a1215;' +
  '--error-borde:#7f1d1d;--error-texto:#fecaca;--barra:#0c0e14;--pie:#08090d;--sombra:#00000080';

const ESTILOS = `
:root{--fondo:#f5f5f5;--tarjeta:#fff;--texto:#0a0a0a;--secundario:#6b6b6b;--borde:#e0e0e0;
--campo:#8c8c8c;--primario:#0000dc;--sobre-primario:#fff;--error-fondo:#fef2f2;
--error-borde:#fecaca;--error-texto:#991b1b;--barra:#fff;--pie:#0a0a0a;--sombra:#0000001a}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){${OSCURO}}}
:root[data-theme=dark]{${OSCURO}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:var(--fondo);
color:var(--texto);font:16px/1.625 Geist,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}
.barra{height:3.75rem;display:flex;align-items:center;padding:0 1rem;background:var(--barra);
box-shadow:0 1px 0 var(--borde)}
.marca{display:flex;align-items:center;gap:.875rem}
.marca img{display:block;height:40px;width:auto}
.marca img.cliente{height:20px}
.raya{width:1px;height:1.5rem;background:var(--campo)}
.marca img.oscuro{display:none}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]) .marca img.claro{display:none}
:root:not([data-theme=light]) .marca img.oscuro{display:block}}
:root[data-theme=dark] .marca img.claro{display:none}
:root[data-theme=dark] .marca img.oscuro{display:block}
main{flex:1;display:flex;align-items:center;justify-content:center;padding:3rem 1rem}
.tarjeta{width:100%;max-width:26rem;padding:2rem;background:var(--tarjeta);border:1px solid var(--borde);
border-radius:.75rem;box-shadow:0 10px 15px -3px var(--sombra)}
h1{margin:0 0 .5rem;font-size:1.5rem;font-weight:600;letter-spacing:-.022em;line-height:1.25}
.secundario,.ayuda{color:var(--secundario)}
.secundario{margin:0 0 1.5rem}
.ayuda{margin:1.5rem 0 0;font-size:.875rem}
label{display:block;margin:0 0 .375rem;font-size:.875rem;font-weight:500}
input{display:block;width:100%;height:2.75rem;margin:0 0 1rem;padding:0 .75rem;font:inherit;
color:var(--texto);background:var(--tarjeta);border:1px solid var(--campo);border-radius:.5rem}
input:focus-visible,button:focus-visible,.boton:focus-visible{outline:2px solid var(--primario);outline-offset:2px}
button,.boton{display:flex;align-items:center;justify-content:center;width:100%;height:2.75rem;margin-top:.5rem;
border:0;border-radius:.5rem;cursor:pointer;font:inherit;font-weight:600;color:var(--sobre-primario);
background:var(--primario);text-decoration:none}
button:hover,.boton:hover{filter:brightness(1.12)}
.error{margin:0 0 1.25rem;padding:.75rem 1rem;font-size:.875rem;color:var(--error-texto);
background:var(--error-fondo);border:1px solid var(--error-borde);border-radius:.5rem}
footer{padding:1.5rem 1rem;text-align:center;font-size:.875rem;color:#f1f5f9;background:var(--pie);
border-top:1px solid #ffffff14}`;

// El tema elegido en el sitio (localStorage de Docusaurus) también en estas páginas. Va con su hash
// en la CSP en vez de con 'unsafe-inline'.
const SCRIPT_TEMA =
  "try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}";
const HASH_TEMA = createHash('sha256').update(SCRIPT_TEMA).digest('base64');

const CSP = [
  "default-src 'none'",
  `script-src 'sha256-${HASH_TEMA}'`,
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  'img-src data:',
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ');

export const SIN_CACHE = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
};

const FAVICON = `data:image/svg+xml,${encodeURIComponent(MARCA)}`;

function cabecera(marca) {
  const cliente = marca.cliente
    ? '<span class="raya" aria-hidden="true"></span>' +
      `<img class="claro cliente" src="${marca.cliente.claro}" alt="${escapar(marca.cliente.alt)}">` +
      `<img class="oscuro cliente" src="${marca.cliente.oscuro}" alt="${escapar(marca.cliente.alt)}">`
    : '';
  return (
    '<header class="barra"><span class="marca">' +
    `<img class="claro" src="${CAPTIA}" alt="Captia Technology"><img class="oscuro" src="${CAPTIA_OSCURO}" alt="Captia Technology">` +
    `${cliente}</span></header>`
  );
}

function documento(marca, titulo, cuerpo, status, cookies = []) {
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="light dark">
<title>${escapar(titulo)} · ${escapar(marca.titulo)}</title>
<link rel="icon" href="${FAVICON}">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@300..900&display=swap">
<script>${SCRIPT_TEMA}</script>
<style>${ESTILOS}</style>
</head>
<body>
${cabecera(marca)}
<main>
${cuerpo}
</main>
<footer>© ${new Date().getFullYear()} CAPTIA Technology</footer>
</body>
</html>
`;
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': CSP,
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    ...SIN_CACHE,
  });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(html, { status, headers });
}

export function paginaAcceso(marca, { correo = '', destino = '/', error = '' } = {}, status = 200, cookies = []) {
  const cuerpo = `<form class="tarjeta" method="post" action="${RUTA_ACCESO}">
  <h1>${escapar(marca.titulo)}</h1>
  <p class="secundario">${escapar(marca.descripcion)} Entra con tu cuenta de captia.ai.</p>
  ${error ? `<p class="error" role="alert">${escapar(error)}</p>` : ''}
  <input type="hidden" name="destino" value="${escapar(destino)}">
  <label for="correo">Correo electrónico</label>
  <input id="correo" name="correo" type="email" autocomplete="username" autocapitalize="none" spellcheck="false" required value="${escapar(correo)}"${correo ? '' : ' autofocus'}>
  <label for="contrasena">Contraseña</label>
  <input id="contrasena" name="contrasena" type="password" autocomplete="current-password" required${correo ? ' autofocus' : ''}>
  <button type="submit">Entrar</button>
  <p class="ayuda">Es la misma cuenta y la misma contraseña que en captia.ai; esta página no las guarda. ¿No tienes acceso? Pídeselo al administrador de tu organización en captia.ai o a tu contacto en CAPTIA Technology.</p>
</form>`;
  return documento(marca, 'Acceso', cuerpo, status, cookies);
}

export function paginaDenegado(marca, { correo = '' } = {}, cookies = []) {
  const quien = correo ? ` Has entrado como <strong>${escapar(correo)}</strong>.` : '';
  const cuerpo = `<div class="tarjeta">
  <h1>No tienes acceso a esta documentación</h1>
  <p class="secundario">Tu cuenta de captia.ai no tiene permiso para leer «${escapar(marca.titulo)}».${quien}</p>
  <a class="boton" href="${RUTA_SALIR}">Salir y entrar con otra cuenta</a>
  <p class="ayuda">El acceso se da en captia.ai: pídeselo al administrador de tu organización o a tu contacto en CAPTIA Technology. Si te lo acaban de dar, vuelve a intentarlo en un minuto.</p>
</div>`;
  return documento(marca, 'Sin acceso', cuerpo, 403, cookies);
}

export function paginaNoDisponible(marca, cookies = []) {
  const cuerpo = `<div class="tarjeta">
  <h1>Acceso no disponible</h1>
  <p class="secundario">No se puede comprobar tu acceso ahora mismo. Vuelve a intentarlo dentro de unos minutos.</p>
  <p class="ayuda">Si el problema sigue, avisa a tu contacto en CAPTIA Technology.</p>
</div>`;
  const res = documento(marca, 'No disponible', cuerpo, 503, cookies);
  res.headers.set('Retry-After', '60');
  return res;
}
