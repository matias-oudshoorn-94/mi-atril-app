// Dibuja un tema como "hoja de atril": estrofas que no se cortan entre
// columnas, acordes coloreados y alineados en tipografía monoespaciada.
import { h } from './ui.js';
import { parseSong, tokenizeChordLine, longestLine, normalizeText, classifyLine } from './chords.js';
import { boldByLine, rangesByLine, takesBold } from './bold.js';
import { resolveLine } from './parts.js';
import { markNode } from './marks.js';

/** Texto con sus tramos en negrita ([[from, to], …]). */
function withBold(text, segs) {
  if (!segs?.length) return [text];
  const out = [];
  let pos = 0;
  for (const [a0, b0] of segs) {
    const a = Math.max(a0, pos);
    const b = Math.min(b0, text.length);
    if (b <= a) continue;
    if (a > pos) out.push(text.slice(pos, a));
    out.push(h('b', { class: 'bold' }, text.slice(a, b)));
    pos = b;
  }
  if (pos < text.length) out.push(text.slice(pos));
  return out;
}

const chordTokens = (text) => tokenizeChordLine(text).map((t) =>
  t.type === 'chord' ? h('span', { class: 'chord' }, t.text)
    : t.type === 'label' ? h('span', { class: 'chord-label' }, t.text)
      : t.text);

function renderLine(line, segs) {
  const dataset = { i: String(line.i) };
  if (line.type !== 'chords') return h('div', { class: `ln ln-${line.type}`, dataset }, withBold(line.text, segs));
  return h('div', { class: 'ln ln-chords', dataset }, chordTokens(line.text));
}

/**
 * La hoja del editor: cada línea tal cual se escribe (mismos caracteres y renglones que el
 * texto), con los colores del atril y las negritas. Va debajo del texto, que es transparente.
 */
export function renderEditLines(value, ranges = []) {
  const bold = rangesByLine(value, ranges);
  const lines = value.split('\n');
  return [...lines, ''].map((text, i) => {
    const type = classifyLine(text);
    if (type === 'chords') return h('div', { class: 'ln ln-chords' }, chordTokens(text));
    return h('div', { class: `ln ln-${type}` }, takesBold(text) ? withBold(text, bold.get(i)) : text);
  });
}

/**
 * Devuelve el contenido del tema como nodos para un contenedor `.sheet-body`.
 * `marks`: etiquetas del tema; flotan libres sobre la hoja, ubicadas respecto de su línea.
 * `onMarkClick`: si se pasa, las etiquetas son botones (en la edición).
 * `bold`: negritas del tema ([{ line, text, from, to }]).
 */
export function renderSheet(content, { transpose = 0, marks = [], onMarkClick, bold = [] } = {}) {
  const stanzas = parseSong(content, { transpose });
  if (!stanzas.length) return [h('p', { class: 'sheet-empty' }, 'Todavía no hay letra. Pegala en el editor.')];
  const boldLines = bold.length ? boldByLine(normalizeText(content).split('\n'), bold) : new Map();
  const lineEls = [];
  const nodes = stanzas.map((stanza) =>
    h('section', { class: 'stanza' },
      stanza.map((group) => h('div', { class: 'pair' }, group.map((line) => { const el = renderLine(line, boldLines.get(line.i)); lineEls.push(el); return el; })))));
  if (marks.length && lineEls.length) {
    const lines = normalizeText(content).split('\n');
    for (const m of marks) {
      const at = resolveLine(m.line, m.lineText, lines);
      // Si su línea quedó vacía (no se dibuja), va con la siguiente que tenga algo.
      const el = lineEls.find((e) => Number(e.dataset.i) >= at) || lineEls[lineEls.length - 1];
      el.append(markNode(m, onMarkClick));
    }
  }
  return nodes;
}

let charRatio;
/** Ancho de un carácter monoespaciado relativo al tamaño de fuente. */
export function monoCharRatio() {
  if (charRatio) return charRatio;
  const probe = h('span', { class: 'mono-probe' }, 'M'.repeat(100));
  document.body.append(probe);
  charRatio = probe.getBoundingClientRect().width / 100 / 100;
  probe.remove();
  return charRatio || 0.6;
}

/** Tamaño de fuente para que la línea más larga entre en el ancho de una columna. */
export function fitFontSize(content, columnWidth, { min = 12, max = 30 } = {}) {
  const chars = Math.max(longestLine(content), 24);
  const size = Math.floor(columnWidth / (chars * monoCharRatio()));
  return Math.min(max, Math.max(min, size));
}
