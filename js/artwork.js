// Tapas de los temas: las busca el servidor en iTunes por artista + título y la app
// las guarda en el dispositivo (se ven sin internet). Si no hay tapa, queda el disquito.
import { apiBase } from './env.js';
import { artworkStore } from './db.js';
import { normalizeSearch } from './ui.js';

const RETRY_MISS = 7 * 24 * 60 * 60 * 1000; // sin tapa: se vuelve a preguntar a la semana
const urls = new Map();     // key → object URL (o null), en esta sesión
const pending = new Map();  // key → promesa en curso
const queue = [];
let running = 0;
const MAX_PARALLEL = 3;

const norm = (s) => normalizeSearch(s).replace(/[^a-z0-9]+/g, ' ').trim();
export const artworkKey = (song) => (norm(song.artist) ? `${norm(song.artist)}|${norm(song.title)}` : null);

/** URL de la tapa del tema (para un <img>), o null si no tiene. */
export function artworkUrl(song) {
  const key = artworkKey(song);
  if (!key) return Promise.resolve(null);
  if (urls.has(key)) return Promise.resolve(urls.get(key));
  if (!pending.has(key)) pending.set(key, load(key, song).finally(() => pending.delete(key)));
  return pending.get(key);
}

async function load(key, song) {
  const saved = await artworkStore.get(key).catch(() => null);
  if (saved?.blob) return remember(key, saved.blob);
  if (saved && Date.now() - saved.at < RETRY_MISS) return remember(key, null);
  const blob = await limited(() => download(song));
  if (blob === undefined) return saved?.blob ? remember(key, saved.blob) : null; // sin conexión: después se reintenta
  await artworkStore.put({ key, blob, at: Date.now() }).catch(() => {});
  return remember(key, blob);
}

function remember(key, blob) {
  const url = blob ? URL.createObjectURL(blob) : null;
  urls.set(key, url);
  return url;
}

/** Blob de la tapa, null si el servidor dice que no hay, undefined si no se pudo preguntar. */
async function download(song) {
  const q = new URLSearchParams({ artist: song.artist || '', title: song.title || '' });
  try {
    const res = await fetch(`${apiBase()}artwork?${q}`, { cache: 'force-cache' });
    if (res.ok && /^image\/jpeg/.test(res.headers.get('content-type') || '')) return await res.blob();
    // Solo un "no hay tapa" de nuestra API cuenta como respuesta (no un error del servidor).
    if (res.status === 404 && /json/.test(res.headers.get('content-type') || '')) return null;
    return undefined;
  } catch {
    return undefined;
  }
}

/** Pocas descargas a la vez, para no saturar la conexión con un listado largo. */
function limited(task) {
  return new Promise((resolve) => { queue.push({ task, resolve }); pump(); });
}
function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    const { task, resolve } = queue.shift();
    running++;
    task().then(resolve, () => resolve(undefined)).finally(() => { running--; pump(); });
  }
}
