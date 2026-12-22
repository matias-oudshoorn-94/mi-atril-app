// "Seguir mi voz" (experimental): escucha lo que se canta con el reconocimiento
// de voz del navegador, busca esas palabras en la letra y avisa en qué línea va.
// En Safari el audio lo procesa Apple (necesita internet). Con la banda sonando
// fuerte o con notas muy estiradas el reconocimiento puede fallar.
import { classifyLine } from './chords.js';

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const voiceSupported = () => !!Recognition;

export const words = (text) => String(text).normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
  .replace(/[^a-z0-9ñ\s]/g, ' ').split(/\s+/).filter(Boolean);

// Dos palabras "coinciden" si son iguales o comparten el comienzo (cantando se comen finales).
const same = (a, b) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b.slice(0, 4)) && b.startsWith(a.slice(0, 4))));

/**
 * Buscador de posición: dado lo último que se escuchó, elige la línea de letra
 * más probable cerca de la posición actual (prefiriendo avanzar).
 * @param lines  líneas del texto normalizado
 */
export function createMatcher(lines) {
  const lyric = [];
  lines.forEach((text, i) => { if (classifyLine(text) === 'lyric') { const w = words(text); if (w.length) lyric.push({ i, w }); } });
  let pos = 0; // índice en `lyric`

  function score(heard, k) {
    // Comparar contra esta línea y la anterior (una frase puede quedar partida).
    const target = (k > 0 ? lyric[k - 1].w : []).concat(lyric[k].w);
    const lineWords = lyric[k].w;
    let hits = 0;
    let lineHits = 0;
    for (const h of heard) {
      if (target.some((t) => same(h, t))) hits++;
      if (lineWords.some((t) => same(h, t))) lineHits++;
    }
    // Tiene que haber palabras de ESTA línea; las últimas escuchadas pesan más.
    const last = heard.slice(-3);
    const recent = last.filter((h) => lineWords.some((t) => same(h, t))).length;
    if (!lineHits) return 0;
    return (hits / heard.length) * 0.5 + (recent / last.length) * 0.5;
  }

  return {
    get size() { return lyric.length; },
    /** Devuelve el índice de línea (del texto) o null si no hay coincidencia confiable. */
    update(heardText) {
      const heard = words(heardText).slice(-7);
      if (heard.length < 2 || !lyric.length) return null;
      let best = -1;
      let bestScore = 0;
      const lo = Math.max(0, pos - 2);
      const hi = Math.min(lyric.length - 1, pos + 6);
      for (let k = lo; k <= hi; k++) {
        // Pequeño castigo por ir hacia atrás o saltar lejos.
        const penalty = k < pos ? 0.12 * (pos - k) : 0.03 * Math.max(0, k - pos - 1);
        const sc = score(heard, k) - penalty;
        if (sc > bestScore) { bestScore = sc; best = k; }
      }
      if (best < 0 || bestScore < 0.45) return null;
      pos = best;
      return lyric[best].i;
    },
    /** Reubica la posición (por ejemplo, si el músico scrolleó a mano). */
    seek(lineIndex) {
      const k = lyric.findIndex((l) => l.i >= lineIndex);
      pos = k < 0 ? lyric.length - 1 : k;
    },
  };
}

/**
 * Escucha continua con reinicio automático (Safari corta tras unos segundos de silencio).
 * onHeard(texto acumulado) en cada resultado; onState('listening'|'stopped'|'denied'|'error').
 */
export function createListener({ lang, onHeard, onState }) {
  let rec = null;
  let active = false;
  let heard = '';

  function start() {
    if (!Recognition) { onState('error'); return; }
    active = true;
    rec = new Recognition();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let interim = '';
      for (let r = e.resultIndex; r < e.results.length; r++) {
        const t = e.results[r][0].transcript;
        if (e.results[r].isFinal) heard = `${heard} ${t}`.split(/\s+/).slice(-20).join(' ');
        else interim += ` ${t}`;
      }
      onHeard(`${heard} ${interim}`.trim());
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { active = false; onState('denied'); }
      else if (e.error === 'network') { active = false; onState('error'); }
      // 'no-speech' y 'aborted': se reinicia en onend.
    };
    rec.onend = () => { if (active) { try { rec.start(); } catch { setTimeout(() => active && rec.start(), 300); } } else onState('stopped'); };
    try { rec.start(); onState('listening'); } catch { onState('error'); }
  }
  function stop() {
    active = false;
    heard = '';
    try { rec?.stop(); } catch { /* ya estaba parado */ }
    rec = null;
  }
  return { start, stop, get active() { return active; } };
}
