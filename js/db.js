// Almacenamiento local en IndexedDB: los temas viven en el dispositivo,
// sin servidor ni cuentas. El respaldo es un archivo JSON exportable.

const DB_NAME = 'mi-atril';
const DB_VERSION = 4;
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
      // v3: proyectos (listas de temas con músicos).
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      // v4: audios grabados para una parte del tema (coro, solo…).
      if (!db.objectStoreNames.contains('clips')) {
        db.createObjectStore('clips', { keyPath: 'id' }).createIndex('songId', 'songId');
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
      scrollSpeed: clampInt(view.scrollSpeed, 1, 20, 6),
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
    who: str(s.who, 64) || null, // músico del proyecto al que corresponde la marca
    pts,
  };
}

/** Parte asignada: rango de líneas, etiqueta ("Coro", "Solo"…) y músicos. */
function sanitizePart(p) {
  if (!p) return null;
  const from = clampInt(p.from, 0, 100_000, null);
  const to = clampInt(p.to, 0, 100_000, null);
  if (from == null || to == null) return null;
  return {
    id: str(p.id, 64) || crypto.randomUUID(),
    from: Math.min(from, to),
    to: Math.max(from, to),
    fromText: str(p.fromText, 1000),
    toText: str(p.toText, 1000),
    label: str(p.label, 40).trim() || 'Parte',
    who: [...new Set((Array.isArray(p.who) ? p.who : []).map((w) => str(w, 64)).filter(Boolean))].slice(0, 30),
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
    parts: (Array.isArray(input.parts) ? input.parts : []).slice(0, 300).map(sanitizePart).filter(Boolean),
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
  };
}

export const annotations = {
  get: async (songId, layer = 'personal') =>
    (await run('annotations', 'readonly', (s) => s.get(`${songId}:${layer}`))) || { songId, layer, strokes: [], parts: [] },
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

// ── Proyectos ──
export const MUSICIAN_COLORS = ['#e63946', '#2a9d8f', '#e9b949', '#3a86ff', '#9b5de5', '#f4845f', '#06d6a0', '#ef476f'];
const HEX_RE = /^#[0-9a-f]{6}$/i;

function sanitizeMusician(m, index) {
  const name = str(m?.name, 60).trim();
  if (!name) return null;
  return {
    id: str(m.id, 64) || crypto.randomUUID(),
    name,
    role: str(m.role, 60).trim(),
    color: HEX_RE.test(m.color) ? m.color : MUSICIAN_COLORS[index % MUSICIAN_COLORS.length],
  };
}

export function sanitizeProject(input = {}) {
  const now = Date.now();
  return {
    id: isId(input.id) ? input.id : crypto.randomUUID(),
    name: str(input.name, 120).trim() || 'Proyecto sin nombre',
    musicians: (Array.isArray(input.musicians) ? input.musicians : []).slice(0, 30).map(sanitizeMusician).filter(Boolean),
    songIds: [...new Set((Array.isArray(input.songIds) ? input.songIds : []).filter(isId))].slice(0, 500),
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : now,
  };
}

export const projects = {
  all: () => run('projects', 'readonly', (s) => s.getAll()),
  get: (id) => run('projects', 'readonly', (s) => s.get(id)),
  put: async (project) => {
    const clean = sanitizeProject({ ...project, updatedAt: Date.now() });
    await run('projects', 'readwrite', (s) => s.put(clean));
    return clean;
  },
  delete: async (id) => {
    await run('projects', 'readwrite', (s) => s.delete(id));
    // Las anotaciones del proyecto viven en su capa: se borran con él.
    const all = await annotations.all();
    await run('annotations', 'readwrite', (s) => { for (const a of all) if (a.layer === id) s.delete(a.id); });
  },
};

// ── Audios por parte ──
const AUDIO_MIME_RE = /^audio\/(?:mp4|webm|ogg|mpeg|aac|x-m4a|wav)(?:;[\w=.,\s-]*)?$/i;
const MAX_CLIP_BYTES = 20 * 1024 * 1024;

export function sanitizeClip(input = {}) {
  if (!isId(input.songId) || !(input.blob instanceof Blob)) return null;
  const mime = AUDIO_MIME_RE.test(input.blob.type) ? input.blob.type : 'audio/mp4';
  if (input.blob.size > MAX_CLIP_BYTES) return null;
  const from = clampInt(input.from, 0, 100_000, 0);
  const to = clampInt(input.to, 0, 100_000, from);
  return {
    id: str(input.id, 64) || crypto.randomUUID(),
    songId: input.songId,
    from: Math.min(from, to),
    to: Math.max(from, to),
    fromText: str(input.fromText, 1000),
    toText: str(input.toText, 1000),
    label: str(input.label, 60).trim() || 'Audio',
    duration: Number.isFinite(input.duration) ? Math.max(0, Math.min(3600, input.duration)) : 0,
    blob: input.blob.type === mime ? input.blob : new Blob([input.blob], { type: mime }),
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : Date.now(),
  };
}

const forSong = (store, songId) => run(store, 'readonly', (s) => s.index('songId').getAll(IDBKeyRange.only(songId)));
const deleteBySong = (store, songId) => run(store, 'readwrite', (s) => {
  const req = s.index('songId').openKeyCursor(IDBKeyRange.only(songId));
  req.onsuccess = () => {
    const cursor = req.result;
    if (cursor) { s.delete(cursor.primaryKey); cursor.continue(); }
  };
});

export const clips = {
  forSong: async (songId) => (await forSong('clips', songId)).sort((a, b) => a.from - b.from || a.createdAt - b.createdAt),
  put: async (clip) => { const clean = sanitizeClip(clip); if (!clean) throw new Error('No se pudo guardar el audio.'); await run('clips', 'readwrite', (s) => s.put(clean)); return clean; },
  delete: (id) => run('clips', 'readwrite', (s) => s.delete(id)),
  deleteForSong: (songId) => deleteBySong('clips', songId),
  all: () => run('clips', 'readonly', (s) => s.getAll()),
};

// Los audios viajan en los respaldos como data URL (base64).
const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
async function dataUrlToBlob(url) {
  const m = /^data:(audio\/[\w.+-]+(?:;[\w=.+-]+)*?);base64,([A-Za-z0-9+/=]+)$/.exec(String(url || ''));
  if (!m || m[2].length > MAX_CLIP_BYTES * 1.4) return null;
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: m[1] });
}
async function serializeClips(list) {
  return Promise.all(list.map(async ({ blob, ...rest }) => ({ ...rest, audio: await blobToDataUrl(blob) })));
}

export async function exportBackup() {
  return {
    app: 'mi-atril',
    format: 3,
    exportedAt: new Date().toISOString(),
    songs: await songs.all(),
    annotations: await annotations.all(),
    projects: await projects.all(),
    clips: await serializeClips(await clips.all()),
  };
}

/** Paquete para compartir un proyecto con otro músico: el proyecto, sus temas y sus anotaciones. */
export async function exportProject(projectId) {
  const project = await projects.get(projectId);
  if (!project) throw new Error('Ese proyecto no existe.');
  const list = (await Promise.all(project.songIds.map((id) => songs.get(id)))).filter(Boolean);
  const anns = (await annotations.all()).filter((a) => a.layer === projectId);
  return {
    app: 'mi-atril',
    format: 3,
    kind: 'project',
    exportedAt: new Date().toISOString(),
    songs: list,
    annotations: anns,
    projects: [project],
    clips: await serializeClips((await Promise.all(list.map((s) => clips.forSong(s.id)))).flat()),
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
  let importedProjects = 0;
  for (const raw of Array.isArray(data.projects) ? data.projects : []) {
    const project = sanitizeProject(raw);
    const existing = await projects.get(project.id);
    if (existing && existing.updatedAt >= project.updatedAt) continue;
    await run('projects', 'readwrite', (s) => s.put(project));
    importedProjects++;
  }
  let importedClips = 0;
  for (const raw of Array.isArray(data.clips) ? data.clips : []) {
    const blob = await dataUrlToBlob(raw?.audio);
    const clip = blob && sanitizeClip({ ...raw, blob });
    if (!clip || (await run('clips', 'readonly', (s) => s.get(clip.id)))) continue;
    await run('clips', 'readwrite', (s) => s.put(clip));
    importedClips++;
  }
  return { songs: imported, projects: importedProjects, clips: importedClips };
}

/** Pide al navegador que no borre los datos por falta de espacio. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* no soportado */ }
}
