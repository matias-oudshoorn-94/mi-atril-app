// Negritas en la letra. No se escriben en el texto (los acordes de arriba quedarían
// corridos): se guardan aparte, ancladas a la línea y su texto, como las partes.
// Guardadas: [{ line, text, from, to }] sobre las líneas del texto ordenado.
// Mientras se edita: rangos { start, end } sobre el texto del editor, que se corren al escribir.
import { normalizeText, classifyLine } from './chords.js';
import { resolveLine } from './parts.js';

const lineStarts = (lines) => {
  const starts = [];
  let acc = 0;
  for (const l of lines) { starts.push(acc); acc += l.length + 1; }
  return starts;
};

/** Ordena y junta rangos que se tocan; descarta los vacíos. */
export function mergeRanges(ranges) {
  const sorted = ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ start: r.start, end: r.end });
  }
  return out;
}

/** Rangos del editor → negritas guardables (sobre las líneas ordenadas de `value`). */
export function anchorsFromRanges(value, ranges) {
  const raw = value.split('\n');
  const norm = normalizeText(value).split('\n');
  const starts = lineStarts(raw);
  const out = [];
  for (const r of mergeRanges(ranges)) {
    raw.forEach((line, i) => {
      const ls = starts[i];
      const a = Math.max(r.start, ls);
      const b = Math.min(r.end, ls + line.length);
      if (b <= a) return;
      const text = normalizeText(line);
      if (!text.trim()) return;
      const j = resolveLine(i, text, norm);
      if (norm[j] !== text) return;
      const from = Math.min(a - ls, text.length);
      const to = Math.min(b - ls, text.length);
      if (to > from) out.push({ line: j, text, from, to });
    });
  }
  return out;
}

/** Negritas guardadas → rangos sobre el texto del editor. */
export function rangesFromAnchors(value, anchors = []) {
  const raw = value.split('\n');
  const rawNorm = raw.map((l) => normalizeText(l));
  const starts = lineStarts(raw);
  const out = [];
  for (const b of anchors) {
    const k = resolveLine(b.line, b.text, rawNorm);
    if (rawNorm[k] !== b.text) continue;
    const len = raw[k].length;
    out.push({ start: starts[k] + Math.min(b.from, len), end: starts[k] + Math.min(b.to, len) });
  }
  return mergeRanges(out);
}

/**
 * Corre los rangos según lo que cambió entre `before` y `after` (lo escrito o borrado).
 * Escribir dentro de una palabra en negrita la mantiene en negrita.
 */
export function shiftRanges(ranges, before, after) {
  if (before === after || !ranges.length) return ranges;
  let p = 0;
  const max = Math.min(before.length, after.length);
  while (p < max && before[p] === after[p]) p++;
  let s = 0;
  while (s < max - p && before[before.length - 1 - s] === after[after.length - 1 - s]) s++;
  const oldEnd = before.length - s; // [p, oldEnd) se reemplazó por [p, newEnd)
  const newEnd = after.length - s;
  const delta = newEnd - oldEnd;
  // Lo que estaba en la parte reemplazada queda pegado a lo nuevo.
  const start = (x) => (x < p ? x : x >= oldEnd ? x + delta : newEnd);
  const end = (x) => (x <= p ? x : x >= oldEnd ? x + delta : newEnd);
  return mergeRanges(ranges.map((r) => ({ start: start(r.start), end: end(r.end) })));
}

/** Palabra alrededor de la posición `at` (para poner en negrita sin seleccionar). */
export function wordAt(value, at) {
  let a = at;
  let b = at;
  while (a > 0 && !/\s/.test(value[a - 1])) a--;
  while (b < value.length && !/\s/.test(value[b])) b++;
  return { start: a, end: b };
}

/** Prende o apaga la negrita en [a, b): si ya estaba toda en negrita, la saca. */
export function toggleBold(ranges, value, a, b) {
  if (b <= a) return ranges;
  const inBold = (i) => ranges.some((r) => i >= r.start && i < r.end);
  let covered = true;
  for (let i = a; i < b; i++) if (!/\s/.test(value[i]) && !inBold(i)) { covered = false; break; }
  if (!covered) return mergeRanges([...ranges, { start: a, end: b }]);
  const out = [];
  for (const r of ranges) {
    if (r.end <= a || r.start >= b) { out.push(r); continue; }
    if (r.start < a) out.push({ start: r.start, end: a });
    if (r.end > b) out.push({ start: b, end: r.end });
  }
  return mergeRanges(out);
}

/** Tramos en negrita de cada línea del texto ordenado: Map índice → [[from, to], …]. */
export function boldByLine(lines, anchors = []) {
  const map = new Map();
  for (const b of anchors) {
    const i = resolveLine(b.line, b.text, lines);
    if (lines[i] !== b.text) continue; // la línea cambió: sin negrita
    const list = map.get(i) || [];
    list.push([b.from, b.to]);
    map.set(i, list);
  }
  for (const list of map.values()) list.sort((x, y) => x[0] - y[0]);
  return map;
}

/** Tramos en negrita por línea cruda del editor, a partir de los rangos. */
export function rangesByLine(value, ranges) {
  const raw = value.split('\n');
  const starts = lineStarts(raw);
  const map = new Map();
  for (const r of ranges) {
    raw.forEach((line, i) => {
      const a = Math.max(r.start, starts[i]) - starts[i];
      const b = Math.min(r.end, starts[i] + line.length) - starts[i];
      if (b <= a) return;
      const list = map.get(i) || [];
      list.push([a, b]);
      map.set(i, list);
    });
  }
  return map;
}

/** Las negritas no aplican a las líneas de acordes (ya van en negrita). */
export const takesBold = (line) => classifyLine(line) !== 'chords';
