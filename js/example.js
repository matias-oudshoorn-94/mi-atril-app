// Tema de ejemplo: la primera vez que se abre la app (sin temas y sin cuenta) se carga
// uno, ya armado con partes, coros, una etiqueta y negritas, para ver qué se puede hacer.
// La letra es original de Mi Atril.
import { songs } from './db.js';
import { isLoggedIn } from './api.js';
import { normalizeText } from './chords.js';

const KEY = 'mi-atril:example';

const CONTENT = `[Intro]
G    D    Em    C

G                 D
Esta es la hoja de tu tema,
Em                   C
los acordes se pintan solos
G              D
tocá **Editar** para cambiarla
Em                C
o pegá una letra nueva

[Coro]
C          G
Canta el coro, canta el coro,
D              Em
toda la banda a la vez
C          G
canta el coro, canta el coro
D
y volvemos otra vez

G                  D
Probá el auto-scroll de arriba,
Em                 C
la hoja baja sola al tocar,
G                   D
y tocá los costados de la hoja
Em              C
para pasar de pantalla

[Coro]
C          G
Canta el coro, canta el coro,
D              Em
toda la banda a la vez
C          G
canta el coro, canta el coro
D
y volvemos otra vez`;

export async function addExampleIfFirstTime() {
  if (localStorage.getItem(KEY) || isLoggedIn()) return;
  localStorage.setItem(KEY, '1');
  if ((await songs.all()).length) return;

  // Las negritas se marcan con ** en el texto de arriba y se pasan a su formato.
  const bold = [];
  const lines = normalizeText(CONTENT).split('\n').map((line, i) => {
    let out = '';
    let rest = line;
    for (let m; (m = /\*\*(.+?)\*\*/.exec(rest));) {
      out += rest.slice(0, m.index);
      bold.push({ line: i, from: out.length, to: out.length + m[1].length });
      out += m[1];
      rest = rest.slice(m.index + m[0].length);
    }
    return out + rest;
  });
  for (const b of bold) b.text = lines[b.line];
  const content = lines.join('\n');
  const at = (text, from = 0) => lines.findIndex((l, i) => i >= from && l === text);

  const vos = { id: crypto.randomUUID(), name: 'Vos', color: '#1971c2' };
  const coros = { id: crypto.randomUUID(), name: 'Coros', color: '#d9480f' };
  const part = (from, to, label, who) => ({
    id: crypto.randomUUID(), from, to, fromText: lines[from], toText: lines[to], label, who: [who.id], updatedAt: Date.now(),
  });
  const verse1 = at('Esta es la hoja de tu tema,') - 1;
  const chorus1 = at('[Coro]');
  const chorus2 = at('[Coro]', chorus1 + 1);
  const chorusLen = 8;

  await songs.put({
    title: 'Tema de ejemplo',
    artist: 'Mi Atril',
    key: 'G',
    duration: 150,
    content,
    bold,
    categories: ['Ejemplo'],
    musicians: [vos, coros],
    parts: [
      part(verse1, verse1 + 7, 'Voz', vos),
      part(chorus1 + 1, chorus1 + chorusLen, 'Coro', coros),
      part(chorus2 + 1, chorus2 + chorusLen, 'Coro', coros),
    ],
    marks: [{ id: crypto.randomUUID(), line: chorus1 + 1, lineText: lines[chorus1 + 1], col: 14, dy: -0.95, label: 'Platillo' }],
  });
}
