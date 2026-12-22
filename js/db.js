// Almacenamiento local en IndexedDB: los temas viven en el dispositivo,
// sin servidor ni cuentas. El respaldo es un archivo JSON exportable.

const DB_NAME = 'mi-atril';
const DB_VERSION = 2;
let dbPromise;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('songs')) db.createObjectStore('songs', { keyPath: 'id' });
      // v2: anotaciones (Apple Pencil), una entrada por tema + capa ("personal", o un proyecto).
      if (!db.objectStoreNames.contains('annotations')) {
        db.createObjectStore('annotations', { keyPath: 'id' }).createIndex('songId', 'songId');
      }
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

const COLOR_RE = /^(?:ink|#[0-9a-f]{6})$/i;
const LAYER_RE = /^[\w-]{1,64}$/;
const round = (n) => Math.round(n * 1000) / 1000;

function sanitizeStroke(s) {
  if (!s || (s.tool !== 'pen' && s.tool !== 'hl') || !Array.isArray(s.pts)) return null;
  const pts = s.pts.slice(0, 5000)
    .filter((p) => Array.isArray(p) && p.length >= 2 && p.slice(0, 3).every(Number.isFinite))
    .map(([x, y, p = 0.5]) => [round(x), round(y), round(Math.min(1, Math.max(0, p)))]);
  if (!pts.length) return null;
  return {
    id: str(s.id, 64) || crypto.randomUUID(),
    tool: s.tool,
    color: COLOR_RE.test(s.color) ? s.color : 'ink',
    width: Number.isFinite(s.width) ? Math.min(3, Math.max(0.02, s.width)) : 0.11,
    line: { i: clampInt(s.line?.i, 0, 100_000, 0), text: str(s.line?.text, 1000) },
    pts,
  };
}

/** Valida un juego de anotaciones de un tema en una capa. */
export function sanitizeAnnotations(input = {}) {
  const songId = isId(input.songId) ? input.songId : null;
  const layer = LAYER_RE.test(input.layer) ? input.layer : 'personal';
  if (!songId) return null;
  return {
    id: `${songId}:${layer}`,
    songId,
    layer,
    strokes: (Array.isArray(input.strokes) ? input.strokes : []).slice(0, 2000).map(sanitizeStroke).filter(Boolean),
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
  };
}

export const annotations = {
  get: async (songId, layer = 'personal') =>
    (await run('annotations', 'readonly', (s) => s.get(`${songId}:${layer}`))) || { songId, layer, strokes: [] },
  put: async (data) => {
    const clean = sanitizeAnnotations({ ...data, updatedAt: Date.now() });
    if (clean) await run('annotations', 'readwrite', (s) => s.put(clean));
    return clean;
  },
  all: () => run('annotations', 'readonly', (s) => s.getAll()),
  deleteForSong: (songId) => run('annotations', 'readwrite', (s) => {
    const req = s.index('songId').openKeyCursor(IDBKeyRange.only(songId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) { s.delete(cursor.primaryKey); cursor.continue(); }
    };
  }),
};

export async function exportBackup() {
  return {
    app: 'mi-atril',
    format: 2,
    exportedAt: new Date().toISOString(),
    songs: await songs.all(),
    annotations: await annotations.all(),
  };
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
  for (const raw of Array.isArray(data.annotations) ? data.annotations : []) {
    const ann = sanitizeAnnotations(raw);
    if (!ann) continue;
    const existing = await run('annotations', 'readonly', (s) => s.get(ann.id));
    if (existing && existing.updatedAt >= ann.updatedAt) continue;
    await run('annotations', 'readwrite', (s) => s.put(ann));
  }
  return imported;
}

/** Pide al navegador que no borre los datos por falta de espacio. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* no soportado */ }
}
