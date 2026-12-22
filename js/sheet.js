// Dibuja un tema como "hoja de atril": estrofas que no se cortan entre
// columnas, acordes coloreados y alineados en tipografía monoespaciada.
import { h } from './ui.js';
import { parseSong, tokenizeChordLine, longestLine, normalizeText } from './chords.js';
import { resolveLine } from './parts.js';
import { markRow } from './marks.js';

function renderLine(line) {
  const dataset = { i: String(line.i) };
  if (line.type !== 'chords') return h('div', { class: `ln ln-${line.type}`, dataset }, line.text);
  return h('div', { class: 'ln ln-chords', dataset },
    tokenizeChordLine(line.text).map((t) =>
      t.type === 'chord' ? h('span', { class: 'chord' }, t.text)
        : t.type === 'label' ? h('span', { class: 'chord-label' }, t.text)
          : t.text));
}

/**
 * Devuelve el contenido del tema como nodos para un contenedor `.sheet-body`.
 * `marks`: etiquetas del tema; cada una va en una fila arriba de su línea.
 * `onMarkClick`: si se pasa, las etiquetas son botones (en la edición).
 */
export function renderSheet(content, { transpose = 0, marks = [], onMarkClick } = {}) {
  const stanzas = parseSong(content, { transpose });
  if (!stanzas.length) return [h('p', { class: 'sheet-empty' }, 'Todavía no hay letra. Pegala en el editor.')];
  const lines = marks.length ? normalizeText(content).split('\n') : [];
  const pending = marks
    .map((m) => ({ ...m, at: resolveLine(m.line, m.lineText, lines) }))
    .sort((a, b) => a.at - b.at || a.col - b.col);
  // Etiquetas en líneas vacías van arriba de la siguiente línea con contenido.
  const take = (i) => { let n = 0; while (n < pending.length && pending[n].at <= i) n++; return pending.splice(0, n); };
  const nodes = stanzas.map((stanza) =>
    h('section', { class: 'stanza' },
      stanza.map((group) => {
        // Arriba del par acorde + letra (no entre medio), en la columna elegida.
        const here = take(group[group.length - 1].i);
        return h('div', { class: 'pair' }, here.length > 0 && markRow(here, onMarkClick), group.map(renderLine));
      })));
  if (pending.length) nodes[nodes.length - 1].lastElementChild.append(markRow(pending, onMarkClick));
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
