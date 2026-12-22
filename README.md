# Mi Atril

Atril digital para músicos: pegás la letra con acordes que encontraste en internet
y la leés a pantalla completa mientras tocás. Pensada para iPad (con Apple Pencil),
funciona también en iPhone y en la compu.

## Cómo está hecha

- **PWA sin compilación**: HTML + CSS + JavaScript nativo (módulos ES). No hay `npm install`,
  ni bundler, ni build. Lo que está en el repo es exactamente lo que se publica.
- **Datos locales**: los temas se guardan en el dispositivo (IndexedDB). No hay servidor
  ni cuentas. Desde la pantalla principal se descarga o importa un respaldo `.json`.
- **Offline**: un service worker cachea la app; se puede tocar sin wifi.
- **Seguridad**: Content-Security-Policy estricta (solo recursos propios), sin scripts de
  terceros, fuentes servidas localmente y el texto del usuario se inserta siempre como texto.

```
index.html             entrada de la app
manifest.webmanifest   nombre, íconos y modo pantalla completa al instalarla
sw.js                  caché offline (subí CACHE si agregás archivos a PRECACHE)
css/app.css            estilos (paleta y tipografías del logo)
js/app.js              arranque y rutas (#/, #/tema/…, #/proyectos, #/proyecto/:id[/tema/:id])
js/chords.js           detección de acordes, secciones y transposición
js/sheet.js            dibuja la hoja (letra + acordes) y ajusta el tamaño
js/ink.js              anotaciones con Apple Pencil (lapicera, resaltador, borrador)
js/parts.js            partes asignadas (coro, solo…) dibujadas al margen
js/audio.js            grabar y reproducir audios por parte
js/follow.js           "seguir mi voz": reconocimiento de voz → línea de la letra
js/db.js               almacenamiento local (temas, anotaciones, proyectos) y respaldos
js/files.js            compartir (AirDrop, WhatsApp…) e importar archivos
js/ui.js               helpers de interfaz
js/views/              pantallas: temas, proyectos, proyecto, editor y lectura
assets/                logo, íconos y fuentes (Lobster, Roboto Slab, Courier Prime)
```

## Probar en la compu

```sh
python3 -m http.server 8000
# abrir http://localhost:8000
```

## Publicar (GitHub Pages)

1. En GitHub: **Settings → Pages → Build and deployment → Deploy from a branch**,
   rama `main`, carpeta `/ (root)`.
2. Queda publicada en `https://matias-oudshoorn-94.github.io/mi-atril-app/`.
   Cada `git push` a `main` actualiza la app en un par de minutos.

### Instalar en el iPad

Abrir la URL en **Safari → Compartir → Agregar a pantalla de inicio**. Se abre a pantalla
completa, con el ícono del logo, y funciona offline. Instalada así, iPadOS no borra los
datos guardados.

## Hoja de ruta

- [x] **Etapa 1**: biblioteca de temas, editor con vista previa, lectura a pantalla completa
      (tamaño automático, 2 columnas, transposición, tema claro/oscuro, pantalla siempre encendida).
- [x] **Etapa 2**: anotaciones con Apple Pencil: lapicera sensible a la presión, resaltador,
      borrador, deshacer/rehacer. Las marcas quedan ancladas a la línea de la letra, así que
      acompañan al texto al cambiar tamaño, columnas, orientación o tono.
- [x] **Etapa 3**: proyectos con músicos (cada uno con su color) y lista de temas ordenable.
      En el atril: anterior/siguiente, marcar como un músico, filtro "Ver: todos / solo X",
      pedaleras Bluetooth (flechas y Av/Re Pág). Compartir un proyecto por AirDrop/WhatsApp
      y que el otro músico lo importe con sus anotaciones.
- [x] **Etapa 4**: partes asignadas en el proyecto: tocar una estrofa o arrastrar sobre
      líneas y asignar "Coro", "Solo", "Voz"… a uno o más músicos. Barra de color al margen
      con la etiqueta, tinte detrás de la letra y "Ver: Ana" destaca sus partes.
- [x] **Etapa 5**: audios por parte (🎤 en cada estrofa del editor o sobre una selección; se
      guardan solos y se reproducen con ▶ en el editor y en el atril). Desplazamiento
      automático con velocidad ajustable (Enter/P desde la pedalera) y, experimental,
      "Seguir mi voz" con el reconocimiento de voz del navegador.
