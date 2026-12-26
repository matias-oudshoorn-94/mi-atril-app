// Avisos de la banda: temas nuevos o que cambió otro músico (u otro equipo tuyo) desde
// la última vez que los abriste en este dispositivo. Se borran al abrir el tema.
const KEY = 'mi-atril:unseen';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function write(map) {
  localStorage.setItem(KEY, JSON.stringify(map));
}

/** 'new' | 'changed' | undefined */
export const unseenOf = (songId) => read()[songId];

export function markUnseen(songId, kind) {
  const map = read();
  if (map[songId] === 'new' && kind === 'changed') return; // sigue siendo nuevo
  map[songId] = kind;
  write(map);
}

export function markSeen(songId) {
  const map = read();
  if (!(songId in map)) return;
  delete map[songId];
  write(map);
}
