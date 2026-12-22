// Análisis de texto "letra + acordes" tal como se copia de internet:
// líneas de acordes arriba de las líneas de letra, alineadas con espacios.
// Soporta notación americana (E, F#m7, Bb/D) y latina (Mi, Fa#m, Sib/Re).

const ROOT = '(?:Do|Re|Mi|Fa|Sol|La|Si|[A-G])(?:#|b|♯|♭)?';
const QUALITY = '(?:maj|min|dim|aug|sus|add|m|M|°|ø|\\+|-)?';
const EXT = '(?:(?:maj|add|sus|dim|aug|b|#|\\+|-)?\\d{1,2})*';
const PAREN = '(?:\\([^)\\s]*\\))?';
const CHORD_RE = new RegExp(`^(${ROOT})(${QUALITY}${EXT}${PAREN})(?:\\/(${ROOT}))?$`);

// Tokens "decorativos" que pueden aparecer en una línea de acordes.
const DECOR_RE = /^(?:\|{1,2}|\|:|:\||-+|\/|\*+|%|\.{2,}|…|x\d+|\(x\d+\)|\d+x|n\.?c\.?)$/i;

// Rótulos de sección: "Intro", "[Coro]", "Estribillo:", "Solo x2"...
const SECTION_WORDS = 'intro|introducci[oó]n|verso|estrofa|estribillo|coro|coros|chorus|verse|puente|bridge|solo|outro|final|fin|pre-?coro|pre-?estribillo|pre-?chorus|interludio|instrumental|riff|tag|coda';
const SECTION_RE = new RegExp(`^\\[?\\(?(?:${SECTION_WORDS})(?:\\s*\\d+)?\\)?\\]?:?$`, 'i');

const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, Do: 0, Re: 2, Mi: 4, Fa: 5, Sol: 7, La: 9, Si: 11 };
const NAMES = {
  us: { sharp: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
        flat: ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] },
  latin: { sharp: ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'],
           flat: ['Do', 'Reb', 'Re', 'Mib', 'Mi', 'Fa', 'Solb', 'Sol', 'Lab', 'La', 'Sib', 'Si'] },
};

export const isChord = (token) => CHORD_RE.test(token);
const isDecor = (token) => DECOR_RE.test(token);
const isSectionLabel = (token) => SECTION_RE.test(token);

/** Clasifica una línea: 'blank' | 'section' | 'chords' | 'lyric'. */
export function classifyLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return 'blank';
  let tokens = trimmed.split(/\s+/);
  let hasLabel = false;
  // "[Intro]" o "Intro:" al principio, o rótulos de 2 palabras como "Pre coro".
  if (isSectionLabel(tokens[0])) { hasLabel = true; tokens = tokens.slice(1); }
  else if (tokens.length > 1 && isSectionLabel(tokens[0] + tokens[1])) { hasLabel = true; tokens = tokens.slice(2); }

  let chords = 0;
  for (const t of tokens) {
    if (isChord(t)) chords++;
    else if (!isDecor(t)) return 'lyric';
  }
  if (chords > 0) return 'chords';
  return hasLabel ? 'section' : 'lyric';
}

/** Parte una línea de acordes en tokens preservando los espacios. */
export function tokenizeChordLine(line) {
  return line.split(/(\s+)/).filter(Boolean).map((text) => ({
    text,
    type: /^\s+$/.test(text) ? 'space' : isChord(text) ? 'chord' : isSectionLabel(text) ? 'label' : 'other',
  }));
}

function noteIndex(root) {
  const base = SEMI[root.replace(/[#b♯♭]$/, '')];
  const acc = /[#♯]$/.test(root) ? 1 : /[b♭]$/.test(root) && root !== 'b' ? -1 : 0;
  // "Sib" / "Reb" terminan en "b" (bemol); "B" sola no.
  return (base + acc + 12) % 12;
}

function transposeRoot(root, semitones, preferFlat) {
  const latin = /^(Do|Re|Mi|Fa|Sol|La|Si)/.test(root);
  const names = NAMES[latin ? 'latin' : 'us'][preferFlat ? 'flat' : 'sharp'];
  return names[(noteIndex(root) + semitones + 120) % 12];
}

/** Transpone un acorde ("F#m7/C#" +2 → "G#m7/D#"). Devuelve el token igual si no es acorde. */
export function transposeChord(token, semitones) {
  if (!semitones) return token;
  const m = CHORD_RE.exec(token);
  if (!m) return token;
  const [, root, rest, bass] = m;
  const preferFlat = /[b♭]$/.test(root) && !/^[B]$/.test(root);
  return transposeRoot(root, semitones, preferFlat) + rest + (bass ? '/' + transposeRoot(bass, semitones, preferFlat) : '');
}

/**
 * Transpone una línea de acordes manteniendo cada acorde en su columna:
 * si un acorde se alarga, se "come" espacios siguientes; si se acorta, se rellenan.
 */
export function transposeLine(line, semitones) {
  if (!semitones) return line;
  let debt = 0;
  return line.split(/(\s+)/).map((part) => {
    if (!part) return part;
    if (/^\s+$/.test(part)) {
      if (debt > 0) {
        const keep = Math.max(1, part.length - debt);
        debt -= part.length - keep;
        return ' '.repeat(keep);
      }
      if (debt < 0) {
        const out = ' '.repeat(part.length - debt);
        debt = 0;
        return out;
      }
      return part;
    }
    const t = transposeChord(part, semitones);
    debt += t.length - part.length;
    return t;
  }).join('');
}

/** Limpia el texto pegado desde la web: tabs, espacios duros, espacios finales. */
export function normalizeText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00a0\u2007\u202f]/g, ' ')
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .split('\n')
    .map((l) => expandTabs(l).replace(/\s+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '');
}

function expandTabs(line, size = 4) {
  if (!line.includes('\t')) return line;
  let out = '';
  for (const ch of line) out += ch === '\t' ? ' '.repeat(size - (out.length % size)) : ch;
  return out;
}

/** Estructura el tema en estrofas → grupos (acordes + letra) → líneas. */
export function parseSong(content, { transpose = 0 } = {}) {
  const stanzas = [];
  let stanza = [];
  let pendingChords = null;
  const flushPair = () => { if (pendingChords) { stanza.push([pendingChords]); pendingChords = null; } };
  const flushStanza = () => { flushPair(); if (stanza.length) stanzas.push(stanza); stanza = []; };

  // `i` es el número de línea en el texto normalizado: las anotaciones se anclan a él.
  normalizeText(content).split('\n').forEach((raw, i) => {
    const type = classifyLine(raw);
    if (type === 'blank') { flushStanza(); return; }
    if (type === 'chords') {
      flushPair();
      pendingChords = { type, i, text: transposeLine(raw, transpose) };
      return;
    }
    const line = { type, i, text: raw };
    if (pendingChords && type === 'lyric') { stanza.push([pendingChords, line]); pendingChords = null; }
    else { flushPair(); stanza.push([line]); }
  });
  flushStanza();
  return stanzas;
}

/** Acordes distintos usados en el tema, en orden de aparición. */
export function chordsUsed(content, limit = Infinity) {
  const seen = new Set();
  for (const line of normalizeText(content).split('\n')) {
    if (classifyLine(line) !== 'chords') continue;
    for (const t of line.trim().split(/\s+/)) {
      if (isChord(t)) seen.add(t);
      if (seen.size >= limit) return [...seen];
    }
  }
  return [...seen];
}

/** Largo de la línea más larga (en caracteres), para ajustar la fuente. */
export function longestLine(content) {
  return normalizeText(content).split('\n').reduce((max, l) => Math.max(max, l.length), 0);
}
