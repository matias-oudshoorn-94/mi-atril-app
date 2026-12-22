// Arranque y navegación. Rutas con "#": todo el ruteo vive en el navegador.
import { h, toast } from './ui.js';
import { requestPersistence } from './db.js';
import library from './views/library.js';
import editor from './views/editor.js';
import reader from './views/reader.js';
import projectList from './views/projects.js';
import projectView from './views/project.js';
import { accountView, bandView, joinView } from './views/account.js';
import { startSync } from './sync.js';

const UUID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const routes = [
  { re: /^\/?$/, view: library },
  { re: /^\/tema\/nuevo$/, view: editor },
  { re: new RegExp(`^/tema/${UUID}/editar$`), view: editor, params: (m) => ({ id: m[1] }) },
  { re: new RegExp(`^/tema/${UUID}$`), view: reader, params: (m) => ({ id: m[1] }) },
  { re: /^\/proyectos$/, view: projectList },
  { re: new RegExp(`^/proyecto/${UUID}$`), view: projectView, params: (m) => ({ projectId: m[1] }) },
  { re: new RegExp(`^/proyecto/${UUID}/tema/${UUID}$`), view: reader, params: (m) => ({ projectId: m[1], id: m[2] }) },
  { re: /^\/cuenta$/, view: accountView },
  { re: new RegExp(`^/banda/${UUID}$`), view: bandView, params: (m) => ({ bandId: m[1] }) },
  { re: /^\/unirse\/([A-Za-z0-9-]{4,40})$/, view: joinView, params: (m) => ({ code: m[1] }) },
];

const root = document.getElementById('app');
let current = null;      // { cleanup?, canLeave? } de la vista activa
let currentHash = location.hash;
let reverting = false;
let navToken = 0;

async function render({ keepScroll = false } = {}) {
  const scrollY = window.scrollY;
  current?.cleanup?.();
  current = null;
  currentHash = location.hash;
  const token = ++navToken;

  const path = decodeURIComponent(location.hash.replace(/^#/, '')) || '/';
  const route = routes.find((r) => r.re.test(path));
  if (!route) { location.replace('#/'); return; }

  const container = h('main', { class: 'view' });
  // Al redibujar la misma pantalla se arma fuera de vista y se cambia de una, sin parpadeo.
  if (!keepScroll) { root.replaceChildren(container); window.scrollTo(0, 0); }
  try {
    const result = await route.view(container, route.params?.(route.re.exec(path)) ?? {});
    if (token !== navToken) { result?.cleanup?.(); return; } // se navegó mientras cargaba
    if (keepScroll) { root.replaceChildren(container); window.scrollTo(0, scrollY); }
    current = result || null;
  } catch (err) {
    console.error(err);
    container.replaceChildren(h('div', { class: 'container empty' },
      h('h2', {}, 'Algo salió mal'),
      h('p', {}, 'No pudimos abrir esta pantalla.'),
      h('a', { class: 'btn btn-red', href: '#/' }, 'Volver al inicio')));
  }
}

window.addEventListener('hashchange', async () => {
  if (reverting) { reverting = false; return; }
  if (current?.canLeave && !(await current.canLeave())) {
    reverting = true;
    location.hash = currentHash;
    return;
  }
  render();
});

// Redibujar la pantalla actual (cambio de espacio, de cuenta, etc.).
window.addEventListener('mi-atril:rerender', () => render({ keepScroll: true }));

// Cambios que bajaron de la banda: la pantalla decide si se redibuja.
let staleView = false;
const busy = () => !!document.querySelector('dialog[open]')
  || (document.activeElement?.matches?.('input, textarea, select') && root.contains(document.activeElement));
async function onRemote(e) {
  const view = current;
  if (!view) return;
  if (view.onRemote) {
    if ((await view.onRemote(e.detail.changed)) === 'rerender' && view === current && !busy()) render({ keepScroll: true });
  } else if (view.refreshOnRemote) {
    if (busy()) staleView = true; else render({ keepScroll: true });
  }
}
window.addEventListener('mi-atril:remote', onRemote);
document.addEventListener('focusout', () => setTimeout(() => {
  if (staleView && current?.refreshOnRemote && !busy()) { staleView = false; render({ keepScroll: true }); }
}, 50));

async function boot() {
  // Esperamos la fuente monoespaciada: el ajuste de tamaño la necesita medida.
  try { await document.fonts.load('16px "Courier Prime"'); } catch { /* seguimos igual */ }
  render();
  requestPersistence();
  startSync();
  // En la app nativa los archivos ya están en el iPad: no hace falta service worker.
  // En local (localhost) sin service worker: así cada recarga muestra el último cambio.
  const isLocalDev = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (isLocalDev && 'serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
  }
  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.() && !isLocalDev) {
    navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('SW no registrado', err));
  }
}

// Safari ignora a veces "user-scalable=no": se cortan sus gestos de pellizco.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
// El doble toque no hace zoom por el CSS (touch-action), sin perder toques rápidos en los botones.

window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  toast('Ocurrió un error inesperado.');
});

boot();
