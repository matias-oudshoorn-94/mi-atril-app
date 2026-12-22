// "Seguir mi voz" (experimental): escucha lo que se canta, busca esas palabras en
// la letra y avisa en qué línea va. En la app de iOS usa el reconocimiento nativo de
// Apple (plugin de Capacitor); en Safari, el del navegador. Con la banda sonando
// fuerte o con notas muy estiradas el reconocimiento puede fallar.
import { classifyLine } from './chords.js';

const Recognition = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
// En la app nativa, el plugin se carga con <script> (ver native/prepare-www.sh).
const nativeSpeech = () => (window.Capacitor?.isNativePlatform?.() && window.capacitorSpeechRecognition?.SpeechRecognition) || null;
export const voiceSupported = () => !!(nativeSpeech() || Recognition);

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
 * Escucha continua con reinicio automático.
 * onHeard(texto acumulado) en cada resultado; onState('listening'|'stopped'|'denied'|'error').
 */
export function createListener(opts) {
  return nativeSpeech() ? createNativeListener(opts) : createWebListener(opts);
}

/** Idioma soportado por el reconocedor más parecido al pedido (es-AR → es-US, es-MX, es-ES…). */
export function pickLanguage(wanted, supported) {
  const norm = (l) => String(l).replace('_', '-').toLowerCase();
  const list = supported.map((l) => [norm(l), String(l).replace('_', '-')]);
  const exact = list.find(([n]) => n === norm(wanted));
  if (exact) return exact[1];
  const base = norm(wanted).split('-')[0];
  for (const pref of [`${base}-us`, `${base}-mx`, `${base}-419`, `${base}-es`]) {
    const hit = list.find(([n]) => n === pref);
    if (hit) return hit[1];
  }
  return list.find(([n]) => n.split('-')[0] === base)?.[1] || wanted;
}

/**
 * Reconocimiento nativo de iOS (Apple Speech). Cada sesión se corta sola tras un silencio
 * o cerca de un minuto: se vuelve a arrancar mientras siga activo.
 */
function createNativeListener({ lang, onHeard, onState }) {
  const SR = nativeSpeech();
  let active = false;
  let handles = [];
  let timer = null;
  let language = lang;
  let startedAt = 0;
  let quickFails = 0;

  const lastWords = (t) => String(t).split(/\s+/).slice(-20).join(' ');
  function cleanup() {
    clearTimeout(timer);
    for (const hdl of handles) hdl?.remove?.();
    handles = [];
  }
  function giveUp(state) {
    active = false;
    cleanup();
    SR.stop().catch(() => {});
    onState(state);
  }
  function restart() {
    clearTimeout(timer);
    // Si la sesión murió enseguida varias veces seguidas, algo anda mal: no insistir.
    quickFails = Date.now() - startedAt < 1500 ? quickFails + 1 : 0;
    if (quickFails > 6) { giveUp('error'); return; }
    timer = setTimeout(begin, 250);
  }
  async function begin() {
    if (!active) return;
    startedAt = Date.now();
    try {
      await SR.start({ language, partialResults: true, maxResults: 1 });
    } catch (err) {
      if (!active) return;
      const msg = String(err?.message || err);
      if (/permission|denied|not determined/i.test(msg)) giveUp('denied');
      else if (!/ongoing/i.test(msg)) restart();
    }
  }
  async function start() {
    if (active) return;
    active = true;
    quickFails = 0;
    try {
      let perm = await SR.checkPermissions();
      if (perm.speechRecognition !== 'granted') perm = await SR.requestPermissions();
      if (perm.speechRecognition !== 'granted') { giveUp('denied'); return; }
      try { language = pickLanguage(lang, (await SR.getSupportedLanguages()).languages || []); } catch { /* queda el pedido */ }
      if (!active) return;
      handles.push(await SR.addListener('partialResults', ({ matches }) => { if (active && matches?.[0]) onHeard(lastWords(matches[0])); }));
      handles.push(await SR.addListener('listeningState', ({ status }) => { if (status === 'stopped' && active) restart(); }));
      onState('listening');
      begin();
    } catch {
      giveUp('error');
    }
  }
  function stop() {
    active = false;
    cleanup();
    SR.stop().catch(() => {});
  }
  return { start, stop, get active() { return active; } };
}

/** Reconocimiento del navegador (Safari): se reinicia solo tras unos segundos de silencio. */
function createWebListener({ lang, onHeard, onState }) {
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
