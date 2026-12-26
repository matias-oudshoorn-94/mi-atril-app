// Almacenamiento local en IndexedDB. Todo vive en el dispositivo y funciona sin
// internet. Lo que pertenece a una Banda (bandId) además se anota en una cola
// ("outbox") para que el sincronizador lo suba cuando haya conexión.
import { markUnseen } from './seen.js';
import { mergeAnnotations } from './merge.js';

const DB_NAME = 'mi-atril';
const DB_VERSION = 6;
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
      // v5: bandas. Cola de cambios pendientes de subir y datos del sincronizador.
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'key' }).createIndex('bandId', 'bandId');
      }
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      // v6: tapas de los temas (iTunes), guardadas en el dispositivo por artista + título.
      if (!db.objectStoreNames.contains('artwork')) db.createObjectStore('artwork', { keyPath: 'key' });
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
const rawGet = (store, key) => run(store, 'readonly', (s) => s.get(key));
const rawPut = (store, value) => run(store, 'readwrite', (s) => s.put(value));
const rawDelete = (store, key) => run(store, 'readwrite', (s) => s.delete(key));

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isId = (id) => typeof id === 'string' && ID_RE.test(id);
const bandOf = (v) => (isId(v) ? v : null);

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const clampInt = (v, min, max, def) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : def);
const ids = (list, max) => [...new Set((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string').map((x) => x.slice(0, 64)))].slice(-max);

// ── Cola de cambios para sincronizar ──
// Lo de una banda se sube a esa banda. Lo Personal (bandId null) se sube al espacio
// privado de la cuenta cuando hay sesión; sin sesión espera en la cola.
export const PERSONAL = 'personal';
const outboxKey = (kind, id, bandId) => (bandId ? `${kind}:${id}` : `${PERSONAL}:${kind}:${id}`);

/** Anota que un registro cambió (o se borró) y hay que subirlo. */
async function markDirty(kind, id, bandId, deleted = false) {
  const space = bandId || PERSONAL;
  await rawPut('outbox', { key: outboxKey(kind, id, bandId), kind, id, bandId: space, deleted, at: Date.now() });
  window.dispatchEvent(new CustomEvent('mi-atril:dirty', { detail: { bandId: space } }));
}

export const outbox = {
  forBand: (bandId) => run('outbox', 'readonly', (s) => s.index('bandId').getAll(IDBKeyRange.only(bandId))),
  /** Saca de la cola lo que ya se subió, salvo que haya vuelto a cambiar mientras tanto. */
  async done(entries) {
    for (const e of entries) {
      const current = await rawGet('outbox', e.key);
      if (current && current.at === e.at) await rawDelete('outbox', e.key);
    }
  },
  has: async (kind, id, bandId) => !!(await rawGet('outbox', outboxKey(kind, id, bandId))),
  /**
   * La primera vez que se entra con una cuenta: anota todo lo Personal que ya había en
   * este dispositivo para subirlo a la cuenta.
   */
  async seedPersonal() {
    for (const s of await songs.all()) if (!s.bandId) await markDirty('song', s.id, null);
    for (const p of await projects.all()) if (!p.bandId) await markDirty('project', p.id, null);
    for (const a of await annotations.all()) if (!a.bandId) await markDirty('annotation', a.id, null);
    for (const c of await clips.all()) if (!c.bandId && c.blob) await markDirty('clip', c.id, null);
  },
  count: () => run('outbox', 'readonly', (s) => s.count()),
};

/** Tapas guardadas: { key, blob (null = no hay tapa), at }. */
export const artworkStore = {
  get: (key) => rawGet('artwork', key),
  put: (record) => rawPut('artwork', record),
};

export const meta = {
  get: async (key, def = null) => (await rawGet('meta', key))?.value ?? def,
  set: (key, value) => rawPut('meta', { key, value }),
};

// ── Temas ──
/** Valida y completa un tema (también lo que viene de un respaldo o de la banda). */
export function sanitizeSong(input = {}) {
  const now = Date.now();
  const view = input.view || {};
  return {
    id: isId(input.id) ? input.id : crypto.randomUUID(),
    bandId: bandOf(input.bandId),
    title: str(input.title, 120).trim() || 'Sin título',
    artist: str(input.artist, 120).trim(),
    key: str(input.key, 12).trim(),
    content: str(input.content, 200_000),
    // Categorías ("Cumbia", "Rock"…) para ordenar y filtrar el listado.
    categories: cleanCategories(input.categories),
    // Quién canta o toca cada parte del tema (vale en todos los proyectos).
    musicians: (Array.isArray(input.musicians) ? input.musicians : []).slice(0, 30).map(sanitizeMusician).filter(Boolean),
    parts: (Array.isArray(input.parts) ? input.parts : []).slice(0, 300).map(sanitizePart).filter(Boolean),
    // Etiquetas sueltas ("Platillo", "Percu suave"…) ancladas a una línea y columna.
    marks: (Array.isArray(input.marks) ? input.marks : []).slice(0, 300).map(sanitizeMark).filter(Boolean),
    // Negritas de la letra, guardadas aparte para no correr los acordes.
    bold: (Array.isArray(input.bold) ? input.bold : []).slice(0, 1000).map(sanitizeBold).filter(Boolean),
    // Duración del tema en segundos (0 = sin tiempo): el desplazamiento automático la usa.
    duration: clampInt(input.duration, 0, 3600, 0),
    // En la papelera desde esta fecha (se borra del todo a los 30 días). null = activo.
    deletedAt: Number.isFinite(input.deletedAt) && input.deletedAt > 0 ? input.deletedAt : null,
    // Preferencias de lectura de ESTE dispositivo: no se sincronizan.
    view: {
      fontSize: view.fontSize == null ? null : clampInt(view.fontSize, 10, 64, null),
      columns: clampInt(view.columns, 1, 2, 1),
      transpose: clampInt(view.transpose, -11, 11, 0),
      scrollSpeed: clampInt(view.scrollSpeed, 1, 20, 6),
      scrollMode: view.scrollMode === 'speed' ? 'speed' : 'time',
    },
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : now,
  };
}

export const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;

export const songs = {
  all: () => run('songs', 'readonly', (s) => s.getAll()),
  /** Temas de un espacio: personal (bandId null) o una banda. Sin los de la papelera. */
  inSpace: async (bandId) => (await songs.all()).filter((s) => (s.bandId ?? null) === (bandId ?? null) && !s.deletedAt),
  /** Temas en la papelera de un espacio, el último borrado primero. */
  trashed: async (bandId) => (await songs.all())
    .filter((s) => (s.bandId ?? null) === (bandId ?? null) && s.deletedAt)
    .sort((a, b) => b.deletedAt - a.deletedAt),
  get: (id) => rawGet('songs', id),
  /** `local: true` guarda sin sincronizar (por ejemplo, el tamaño de letra elegido). */
  put: async (song, { local = false } = {}) => {
    const clean = sanitizeSong(song);
    await rawPut('songs', clean);
    if (!local) await markDirty('song', clean.id, clean.bandId);
    return clean;
  },
  /** Lo manda a la papelera (en una banda, para todos). Se puede restaurar 30 días. */
  async trash(id) {
    const song = await songs.get(id);
    if (!song || song.deletedAt) return song;
    const now = Date.now();
    return songs.put({ ...song, deletedAt: now, updatedAt: now });
  },
  async restore(id) {
    const song = await songs.get(id);
    if (!song?.deletedAt) return song;
    return songs.put({ ...song, deletedAt: null, updatedAt: Date.now() });
  },
  /** Borra del todo los temas que llevan más de 30 días en la papelera. */
  async purgeTrash() {
    const limit = Date.now() - TRASH_DAYS * DAY;
    for (const s of await songs.all()) if (s.deletedAt && s.deletedAt < limit) await songs.delete(s.id);
  },
  /** Borra el tema para siempre, con sus anotaciones y audios. */
  async delete(id) {
    const song = await songs.get(id);
    await rawDelete('songs', id);
    if (song) await markDirty('song', id, song.bandId, true);
    for (const a of await forSong('annotations', id)) await annotations.delete(a.id);
    for (const c of await forSong('clips', id)) await clips.delete(c.id);
  },
};

// ── Anotaciones ──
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
function cleanCategories(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    const name = str(c, 30).trim().replace(/\s+/g, ' ');
    if (name && !out.some((x) => x.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out.slice(0, 12);
}

/** Altura por defecto de una etiqueta: justo arriba de su línea. */
export const MARK_DY = -0.95;

function sanitizeMark(m) {
  if (!m) return null;
  const line = clampInt(m.line, 0, 100_000, null);
  const label = str(m.label, 40).trim();
  if (line == null || !label) return null;
  // col (caracteres) y dy (alto de línea, negativo = más arriba) la ubican libre respecto de su línea.
  const num = (v, min, max, def) => (Number.isFinite(v) ? Math.round(Math.min(max, Math.max(min, v)) * 100) / 100 : def);
  return { id: str(m.id, 64) || crypto.randomUUID(), line, lineText: str(m.lineText, 1000), col: num(m.col, 0, 500, 0), dy: num(m.dy, -6, 6, MARK_DY), label };
}

function sanitizeBold(b) {
  const line = clampInt(b?.line, 0, 100_000, null);
  const from = clampInt(b?.from, 0, 1000, null);
  const to = clampInt(b?.to, 0, 1000, null);
  if (line == null || from == null || to == null || to <= from) return null;
  return { line, text: str(b.text, 1000), from, to };
}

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
    // Si empieza o termina a mitad de línea (algunas palabras): columna en esa línea.
    ...(Number.isInteger(p.fromCol) && { fromCol: clampInt(p.fromCol, 0, 1000, 0) }),
    ...(Number.isInteger(p.toCol) && { toCol: clampInt(p.toCol, 0, 1000, 0) }),
    label: str(p.label, 40).trim() || 'Parte',
    who: [...new Set((Array.isArray(p.who) ? p.who : []).map((w) => str(w, 64)).filter(Boolean))].slice(0, 30),
    updatedAt: Number.isFinite(p.updatedAt) ? p.updatedAt : 0,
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
    // La capa personal nunca se comparte, aunque el tema sea de una banda.
    bandId: layer === 'personal' ? null : bandOf(input.bandId),
    strokes: (Array.isArray(input.strokes) ? input.strokes : []).slice(0, 2000).map(sanitizeStroke).filter(Boolean),
    parts: (Array.isArray(input.parts) ? input.parts : []).slice(0, 300).map(sanitizePart).filter(Boolean),
    deletedStrokes: ids(input.deletedStrokes, 5000),
    deletedParts: ids(input.deletedParts, 1000),
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
  };
}

export const annotations = {
  get: async (songId, layer = 'personal') =>
    (await rawGet('annotations', `${songId}:${layer}`)) || { songId, layer, strokes: [], parts: [], deletedStrokes: [], deletedParts: [] },
  put: async (data) => {
    const clean = sanitizeAnnotations({ ...data, updatedAt: Date.now() });
    if (!clean) return null;
    await rawPut('annotations', clean);
    await markDirty('annotation', clean.id, clean.bandId);
    return clean;
  },
  all: () => run('annotations', 'readonly', (s) => s.getAll()),
  async delete(id) {
    const a = await rawGet('annotations', id);
    await rawDelete('annotations', id);
    if (a) await markDirty('annotation', id, a.bandId, true);
  },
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
    bandId: bandOf(input.bandId),
    name: str(input.name, 120).trim() || 'Proyecto sin nombre',
    musicians: (Array.isArray(input.musicians) ? input.musicians : []).slice(0, 30).map(sanitizeMusician).filter(Boolean),
    songIds: [...new Set((Array.isArray(input.songIds) ? input.songIds : []).filter(isId))].slice(0, 500),
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : now,
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : now,
  };
}

export const projects = {
  all: () => run('projects', 'readonly', (s) => s.getAll()),
  inSpace: async (bandId) => (await projects.all()).filter((p) => (p.bandId ?? null) === (bandId ?? null)),
  get: (id) => rawGet('projects', id),
  put: async (project) => {
    const clean = sanitizeProject({ ...project, updatedAt: Date.now() });
    await rawPut('projects', clean);
    await markDirty('project', clean.id, clean.bandId);
    return clean;
  },
  async delete(id) {
    const p = await projects.get(id);
    await rawDelete('projects', id);
    if (p) await markDirty('project', id, p.bandId, true);
    // Las anotaciones del proyecto viven en su capa: se borran con él.
    for (const a of await annotations.all()) if (a.layer === id) await annotations.delete(a.id);
  },
};

// ── Audios por parte ──
const AUDIO_MIME_RE = /^audio\/(?:mp4|webm|ogg|mpeg|aac|x-m4a|wav)(?:;[\w=.,\s-]*)?$/i;
const MAX_CLIP_BYTES = 20 * 1024 * 1024;

/** Un audio de una banda puede existir sin `blob` mientras se descarga. */
export function sanitizeClip(input = {}) {
  if (!isId(input.songId)) return null;
  const bandId = bandOf(input.bandId);
  const hasBlob = input.blob instanceof Blob;
  if (!hasBlob && !bandId && input.remote !== true) return null; // lo Personal sin audio solo si se está bajando
  if (hasBlob && input.blob.size > MAX_CLIP_BYTES) return null;
  const typeOf = (t) => (AUDIO_MIME_RE.test(t || '') ? t : 'audio/mp4');
  const mime = typeOf(hasBlob ? input.blob.type : input.mime);
  const from = clampInt(input.from, 0, 100_000, 0);
  const to = clampInt(input.to, 0, 100_000, from);
  return {
    id: isId(input.id) ? input.id : crypto.randomUUID(),
    songId: input.songId,
    bandId,
    from: Math.min(from, to),
    to: Math.max(from, to),
    fromText: str(input.fromText, 1000),
    toText: str(input.toText, 1000),
    label: str(input.label, 60).trim() || 'Audio',
    duration: Number.isFinite(input.duration) ? Math.max(0, Math.min(3600, input.duration)) : 0,
    mime,
    blob: hasBlob ? (input.blob.type === mime ? input.blob : new Blob([input.blob], { type: mime })) : null,
    uploaded: input.uploaded === true,
    createdAt: Number.isFinite(input.createdAt) ? input.createdAt : Date.now(),
    updatedAt: Number.isFinite(input.updatedAt) ? input.updatedAt : Date.now(),
  };
}

const forSong = (store, songId) => run(store, 'readonly', (s) => s.index('songId').getAll(IDBKeyRange.only(songId)));

export const clips = {
  forSong: async (songId) => (await forSong('clips', songId)).sort((a, b) => a.from - b.from || a.createdAt - b.createdAt),
  get: (id) => rawGet('clips', id),
  all: () => run('clips', 'readonly', (s) => s.getAll()),
  put: async (clip) => {
    const clean = sanitizeClip({ ...clip, updatedAt: Date.now() });
    if (!clean) throw new Error('No se pudo guardar el audio.');
    await rawPut('clips', clean);
    await markDirty('clip', clean.id, clean.bandId);
    return clean;
  },
  async delete(id) {
    const c = await rawGet('clips', id);
    await rawDelete('clips', id);
    if (c) await markDirty('clip', id, c.bandId, true);
  },
  /** Borra los audios de un tema nuevo que nunca se guardó (no hay nada que avisar a la banda). */
  async discardForSong(songId) {
    for (const c of await forSong('clips', songId)) {
      await rawDelete('clips', c.id);
      await rawDelete('outbox', outboxKey('clip', c.id, c.bandId));
    }
  },
  /** Marca el archivo como subido sin generar otro cambio para sincronizar. */
  markUploaded: async (clip) => rawPut('clips', { ...clip, uploaded: true }),
};

// ── Pasar contenido personal a una banda ──
export async function moveSongToBand(songId, bandId) {
  const song = await songs.get(songId);
  if (!song || song.bandId === bandId) return song;
  const moved = await songs.put({ ...song, bandId, updatedAt: Date.now() });
  await markDirty('song', songId, null, true); // sale del espacio Personal de la cuenta
  for (const c of await forSong('clips', songId)) {
    await clips.put({ ...c, bandId, uploaded: false });
    if (!c.bandId) await markDirty('clip', c.id, null, true);
  }
  return moved;
}

/** Mueve el proyecto, sus temas, sus anotaciones y sus audios a la banda. */
export async function moveProjectToBand(projectId, bandId) {
  const project = await projects.get(projectId);
  if (!project) return null;
  for (const id of project.songIds) await moveSongToBand(id, bandId);
  for (const a of await annotations.all()) {
    if (a.layer !== projectId) continue;
    await annotations.put({ ...a, bandId });
    if (!a.bandId) await markDirty('annotation', a.id, null, true);
  }
  const moved = await projects.put({ ...project, bandId });
  if (!project.bandId) await markDirty('project', projectId, null, true);
  return moved;
}

// ── Cambios que llegan de la banda (no vuelven a la cola) ──
/**
 * Aplica un cambio recibido del servidor. Devuelve true si cambió algo local.
 * `fetchClip(clipId)` descarga el audio (puede fallar sin conexión: se reintenta después).
 */
/** Lo que importa de un tema para avisar que cambió (no la vista ni la fecha). */
const songSignature = (s) => JSON.stringify([s.title, s.artist, s.key, s.content, s.duration, s.parts, s.marks, s.bold]);

export async function applyRemote(serverBandId, change, { fetchClip, personal = false }) {
  const { kind, id, deleted, data } = change;
  // Lo que baja del espacio Personal de la cuenta queda sin banda (bandId null).
  const bandId = personal ? null : serverBandId;
  const dirty = await outbox.has(kind, id, bandId);
  // Si acá ya está en una banda (lo pasaste), la copia vieja de Personal no lo pisa.
  const movedAway = (local) => personal && !!local?.bandId;
  if (kind === 'song') {
    const local = await songs.get(id);
    if (movedAway(local)) return false;
    if (deleted) {
      if (!local) return false;
      await rawDelete('songs', id);
      for (const a of await forSong('annotations', id)) await rawDelete('annotations', a.id);
      for (const c of await forSong('clips', id)) await rawDelete('clips', c.id);
      return true;
    }
    if (dirty && local && local.updatedAt > change.updatedAt) return false; // lo mío es más nuevo y está por subir
    const fresh = sanitizeSong({ ...data, id, bandId, view: local?.view });
    // Avisar en el listado: tema nuevo de la banda (no en la primera bajada) o cambiado.
    if (!personal && !fresh.deletedAt) {
      if (!local && (await meta.get(`rev:${serverBandId}`, 0)) > 0) markUnseen(id, 'new');
      else if (local && songSignature(local) !== songSignature(fresh)) markUnseen(id, 'changed');
    }
    await rawPut('songs', fresh);
    return true;
  }
  if (kind === 'project') {
    const local = await projects.get(id);
    if (movedAway(local)) return false;
    if (deleted) { await rawDelete('projects', id); return true; }
    if (dirty && local && local.updatedAt > change.updatedAt) return false;
    await rawPut('projects', sanitizeProject({ ...data, id, bandId }));
    return true;
  }
  if (kind === 'annotation') {
    const local = await rawGet('annotations', id);
    if (movedAway(local)) return false;
    if (deleted) { await rawDelete('annotations', id); return true; }
    const incoming = { ...data, bandId };
    // Si tengo marcas sin subir, fusiono; quedan en la cola para subir la fusión.
    const record = sanitizeAnnotations(dirty && local ? mergeAnnotations(local, incoming) : incoming);
    if (record) await rawPut('annotations', record);
    return !!record;
  }
  if (kind === 'clip') {
    const local = await clips.get(id);
    if (movedAway(local)) return false;
    if (deleted) { await rawDelete('clips', id); return true; }
    let blob = local?.blob ?? null;
    if (!blob) { try { blob = await fetchClip(id); } catch { blob = null; } }
    const record = sanitizeClip({ ...data, id, bandId, blob, uploaded: true, remote: true });
    if (record) await rawPut('clips', record);
    return !!record;
  }
  return false;
}

/** Datos de un registro tal como viajan al servidor. */
export async function serializeForSync(kind, id) {
  if (kind === 'song') {
    const s = await songs.get(id);
    if (!s) return null;
    const { view, ...rest } = s; // la vista es de cada dispositivo
    return rest;
  }
  if (kind === 'project') return projects.get(id);
  if (kind === 'annotation') return rawGet('annotations', id);
  if (kind === 'clip') {
    const c = await clips.get(id);
    if (!c) return null;
    const { blob, uploaded, ...rest } = c;
    return rest;
  }
  return null;
}

/** Audios de la banda que todavía no se pudieron bajar. */
export const clipsMissingBlob = async (bandId) => (await clips.all()).filter((c) => (c.bandId ?? null) === (bandId ?? null) && !c.blob);

/** Al salir de una banda (o si la borran) se borra su contenido de este dispositivo. */
export async function purgeBand(bandId) {
  for (const store of ['songs', 'projects', 'annotations', 'clips']) {
    const all = await run(store, 'readonly', (s) => s.getAll());
    for (const r of all) if (r.bandId === bandId) await rawDelete(store, r.id);
  }
  for (const e of await outbox.forBand(bandId)) await rawDelete('outbox', e.key);
  await rawDelete('meta', `rev:${bandId}`);
  await rawDelete('artwork', `band-logo:${bandId}`).catch(() => {});
}

/**
 * Al salir de la cuenta: lo Personal ya está guardado en la cuenta, así que se borra
 * de este dispositivo (vuelve al entrar de nuevo). Así otra persona que use este
 * iPad no ve tus temas ni los sube a su cuenta.
 */
export async function purgePersonal(serverBandId) {
  for (const store of ['songs', 'projects', 'annotations', 'clips']) {
    const all = await run(store, 'readonly', (s) => s.getAll());
    for (const r of all) if (!r.bandId) await rawDelete(store, r.id);
  }
  for (const e of await outbox.forBand(PERSONAL)) await rawDelete('outbox', e.key);
  if (serverBandId) {
    await rawDelete('meta', `rev:${serverBandId}`);
    await rawDelete('meta', `seeded:${serverBandId}`);
  }
}

// ── Respaldos ──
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
  return Promise.all(list.filter((c) => c.blob).map(async ({ blob, ...rest }) => ({ ...rest, audio: await blobToDataUrl(blob) })));
}

export async function exportBackup() {
  return {
    app: 'mi-atril',
    format: 4,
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
    format: 4,
    kind: 'project',
    exportedAt: new Date().toISOString(),
    songs: list,
    annotations: anns,
    projects: [project],
    clips: await serializeClips((await Promise.all(list.map((s) => clips.forSong(s.id)))).flat()),
  };
}

/**
 * Importa un respaldo como contenido PERSONAL (lo de una banda se recibe sincronizando).
 * Si el registro ya existe en este dispositivo, conserva su espacio.
 */
export async function importBackup(data) {
  if (!data || data.app !== 'mi-atril' || !Array.isArray(data.songs)) {
    throw new Error('El archivo no es un respaldo de Mi Atril.');
  }
  const keepSpace = (existing) => ({ bandId: existing?.bandId ?? null });
  let imported = 0;
  for (const raw of data.songs) {
    const existing = await songs.get(raw?.id);
    const song = sanitizeSong({ ...raw, ...keepSpace(existing) });
    if (existing && existing.updatedAt >= song.updatedAt) continue;
    await songs.put(song);
    imported++;
  }
  for (const raw of Array.isArray(data.annotations) ? data.annotations : []) {
    const probe = sanitizeAnnotations(raw);
    if (!probe) continue;
    const existing = await rawGet('annotations', probe.id);
    if (existing && existing.updatedAt >= probe.updatedAt) continue;
    const ann = sanitizeAnnotations({ ...raw, ...keepSpace(existing) });
    await rawPut('annotations', ann);
    await markDirty('annotation', ann.id, ann.bandId);
  }
  let importedProjects = 0;
  for (const raw of Array.isArray(data.projects) ? data.projects : []) {
    const existing = await projects.get(raw?.id);
    const project = sanitizeProject({ ...raw, ...keepSpace(existing) });
    if (existing && existing.updatedAt >= project.updatedAt) continue;
    await rawPut('projects', project);
    await markDirty('project', project.id, project.bandId);
    importedProjects++;
  }
  let importedClips = 0;
  for (const raw of Array.isArray(data.clips) ? data.clips : []) {
    const blob = await dataUrlToBlob(raw?.audio);
    if (!blob || (await clips.get(raw?.id))) continue;
    const song = await songs.get(raw?.songId);
    const clip = sanitizeClip({ ...raw, blob, bandId: song?.bandId ?? null, uploaded: false });
    if (!clip) continue;
    await rawPut('clips', clip);
    await markDirty('clip', clip.id, clip.bandId);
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
