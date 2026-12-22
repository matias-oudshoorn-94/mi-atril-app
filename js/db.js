// Almacenamiento local en IndexedDB: los temas viven en el dispositivo,
// sin servidor ni cuentas. El respaldo es un archivo JSON exportable.

const DB_NAME = 'mi-atril';
const DB_VERSION = 1;
let dbPromise;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run(store, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isId = (id) => typeof id === 'string' && ID_RE.test(id);

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const clampInt = (v, min, max, def) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : def);

/** Valida y completa un tema (también lo que viene de un respaldo importado). */
export function sanitizeSong(input = {}) {
  const now = Date.now();
  const view = input.view || {};
  return {
    id: isId(input.id) ? input.id : crypto.randomUUID(),
    title: str(input.title, 120).trim() || 'Sin título',
    artist: str(input.artist, 120).trim(),
    key: str(input.key, 12).trim(),
    content: str(input.content, 200_000),
    view: {
      fontSize: view.fontSize == null ? null : clampInt(view.fontSize, 10, 64, null),
      columns: clampInt(view.columns, 1, 2, 1),
      transpose: clampInt(view.transpose, -11, 11, 0),
    },
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : now,
  };
}

export const songs = {
  all: () => run('songs', 'readonly', (s) => s.getAll()),
  get: (id) => run('songs', 'readonly', (s) => s.get(id)),
  put: async (song) => { const clean = sanitizeSong(song); await run('songs', 'readwrite', (s) => s.put(clean)); return clean; },
  delete: (id) => run('songs', 'readwrite', (s) => s.delete(id)),
};

export async function exportBackup() {
  return { app: 'mi-atril', format: 1, exportedAt: new Date().toISOString(), songs: await songs.all() };
}

/** Importa un respaldo. Los temas con el mismo id se actualizan si el respaldo es más nuevo. */
export async function importBackup(data) {
  if (!data || data.app !== 'mi-atril' || !Array.isArray(data.songs)) {
    throw new Error('El archivo no es un respaldo de Mi Atril.');
  }
  let imported = 0;
  for (const raw of data.songs) {
    const song = sanitizeSong(raw);
    const existing = await songs.get(song.id);
    if (existing && existing.updatedAt >= song.updatedAt) continue;
    await run('songs', 'readwrite', (s) => s.put(song));
    imported++;
  }
  return imported;
}

/** Pide al navegador que no borre los datos por falta de espacio. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* no soportado */ }
}
