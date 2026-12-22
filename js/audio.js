// Grabar y reproducir audios cortos (un coro, un solo…) con el micrófono.
// Safari graba en AAC (audio/mp4); Chrome en Opus (audio/webm).
import { h, icon, showDialog, toast } from './ui.js';

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

const MAX_SECONDS = 5 * 60;

function pickMime() {
  for (const type of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported?.(type)) return type;
  }
  return '';
}

export const formatTime = (seconds) => {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * Abre el diálogo de grabación: graba enseguida, muestra tiempo y nivel,
 * y al tocar "Listo" devuelve { blob, duration, label } (o null si se cancela).
 */
export async function recordDialog({ label: initialLabel = 'Audio', preview } = {}) {
  if (!canRecord()) throw new Error('Este navegador no permite grabar audio.');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  } catch {
    throw new Error('No hay permiso para usar el micrófono. Habilitalo en Ajustes → Safari → Micrófono.');
  }

  const mime = pickMime();
  const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };

  // Medidor de nivel para ver que el micrófono está captando.
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 512;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);

  const timer = h('span', { class: 'rec-time' }, '0:00');
  const meter = h('div', { class: 'rec-meter' }, h('div', { class: 'rec-meter-fill' }));
  const label = h('input', { class: 'field-input', value: initialLabel, maxlength: 60, autocomplete: 'off', 'aria-label': 'Nombre del audio' });

  const started = performance.now();
  let raf = 0;
  let autoStop = 0;
  const tick = () => {
    const elapsed = (performance.now() - started) / 1000;
    timer.textContent = formatTime(elapsed);
    analyser.getByteTimeDomainData(samples);
    let peak = 0;
    for (const v of samples) peak = Math.max(peak, Math.abs(v - 128));
    meter.firstChild.style.transform = `scaleX(${Math.min(1, (peak / 128) * 1.6)})`;
    raf = requestAnimationFrame(tick);
  };

  recorder.start(250);
  tick();

  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  const dialogPromise = showDialog({
    title: 'Grabando…',
    className: 'dialog-rec',
    body: [
      preview && h('blockquote', { class: 'part-preview' }, preview),
      h('div', { class: 'rec-status' }, h('span', { class: 'rec-dot' }), timer, meter),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Nombre'), label),
      h('p', { class: 'muted' }, 'Cantalo o tocalo. Al tocar “Listo” se guarda solo.'),
    ],
    actions: [
      { label: 'Descartar', value: 'cancel' },
      { label: 'Listo', value: 'save', class: 'btn-red', primary: true },
    ],
  });
  // Corte automático para no llenar el almacenamiento por un olvido.
  autoStop = setTimeout(() => document.querySelector('.dialog-rec .btn-red')?.click(), MAX_SECONDS * 1000);

  const choice = await dialogPromise;
  clearTimeout(autoStop);
  cancelAnimationFrame(raf);
  const duration = (performance.now() - started) / 1000;
  if (recorder.state !== 'inactive') recorder.stop();
  await done;
  stream.getTracks().forEach((t) => t.stop());
  ctx.close().catch(() => {});

  if (choice !== 'save' || !chunks.length) return null;
  return {
    blob: new Blob(chunks, { type: recorder.mimeType || mime || 'audio/mp4' }),
    duration,
    label: label.value.trim() || initialLabel,
  };
}

// ── Reproductor: un solo audio sonando a la vez ──
let current = null; // { audio, url, id, onState }

export function stopPlayback() {
  if (!current) return;
  const { audio, url, onState } = current;
  current = null;
  audio.pause();
  URL.revokeObjectURL(url);
  onState?.(false);
}

/** Reproduce un clip; si ya estaba sonando, lo frena. onState(playing) actualiza el botón. */
export function togglePlayback(clip, onState) {
  if (current?.id === clip.id) { stopPlayback(); return; }
  stopPlayback();
  if (!clip.blob) { toast('Este audio todavía se está descargando de la banda.'); return; }
  const url = URL.createObjectURL(clip.blob);
  const audio = new Audio(url);
  current = { audio, url, id: clip.id, onState };
  audio.addEventListener('ended', () => { if (current?.audio === audio) stopPlayback(); });
  audio.play().then(() => onState?.(true)).catch(() => stopPlayback());
}

export const isPlaying = (id) => current?.id === id;

/** Botón ▶/⏸ para un clip. */
export function playButton(clip, { compact = false } = {}) {
  const btn = h('button', { type: 'button', class: `clip-play${compact ? ' is-compact' : ''}`, 'aria-label': `Reproducir ${clip.label}`, title: clip.label });
  const paint = (playing) => {
    btn.classList.toggle('is-playing', playing);
    btn.replaceChildren(icon(playing ? 'pause' : 'play', compact ? 14 : 18));
    if (compact) btn.append(h('span', {}, clip.label));
    btn.setAttribute('aria-label', `${playing ? 'Pausar' : 'Reproducir'} ${clip.label}`);
  };
  paint(isPlaying(clip.id));
  if (!clip.blob) btn.classList.add('is-pending');
  btn.addEventListener('click', (e) => { e.stopPropagation(); togglePlayback(clip, paint); });
  return btn;
}
