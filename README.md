# Mi Atril

Atril digital para músicos: pegás la letra con acordes que encontraste en internet
y la leés a pantalla completa mientras tocás. Pensada para iPad (con Apple Pencil),
funciona también en iPhone y en la compu.

## Cómo está hecha

- **Sin compilación**: HTML + CSS + JavaScript nativo (módulos ES). No hay `npm install`,
  ni bundler, ni build. Lo que está en el repo es exactamente lo que se publica.
- **Datos locales primero**: todo se guarda en el dispositivo (IndexedDB) y funciona sin
  conexión. Desde la pantalla principal se descarga o importa un respaldo `.json`.
- **Bandas (opcional)**: con una cuenta (código por mail, sin contraseñas) se crea una banda
  y se invita a los músicos con un link. Los temas, proyectos, partes, marcas del proyecto y
  audios de la banda se sincronizan con una API PHP + MySQL en el mismo hosting. Las marcas
  de los músicos se fusionan (no se pisan); en lo demás gana la última edición. El espacio
  "Personal" y las marcas personales nunca salen del dispositivo.
- **Offline**: la app va empaquetada en el iPad (Capacitor); se puede tocar sin wifi.
- **La web** (appmiatril.com.ar) es solo una página para descargar la app, más la API.
  La app es `app.html`: se empaqueta para iOS y el servidor no la publica.
- **Seguridad**: Content-Security-Policy estricta (solo recursos propios), sin scripts de
  terceros, fuentes servidas localmente y el texto del usuario se inserta siempre como texto.

```
index.html             página web: descargar la app del App Store (css/landing.css, js/landing.js)
app.html               entrada de la app (en el paquete de iOS pasa a ser index.html)
manifest.webmanifest   nombre e íconos de la app
sw.js                  da de baja el service worker de la versión web vieja
css/app.css            estilos (paleta y tipografías del logo)
js/app.js              arranque y rutas (#/, #/tema/…, #/proyectos, #/proyecto/:id[/tema/:id])
js/chords.js           detección de acordes, secciones y transposición
js/sheet.js            dibuja la hoja (letra + acordes) y ajusta el tamaño
js/ink.js              anotaciones con Apple Pencil (lapicera, resaltador, borrador)
js/parts.js            partes asignadas (coro, solo…) dibujadas al margen
js/audio.js            grabar y reproducir audios por parte
js/follow.js           "seguir mi voz": reconocimiento de voz → línea de la letra
js/db.js               almacenamiento local, cola de cambios para sincronizar y respaldos
js/merge.js            fusión de anotaciones (igual que la del servidor)
js/api.js              cliente de la API y sesión
js/sync.js             sincronización con las bandas (sube la cola, baja lo nuevo)
js/space.js            espacio de trabajo actual: Personal o una banda
js/files.js            compartir (AirDrop, WhatsApp…) e importar archivos
js/ui.js               helpers de interfaz
js/views/              pantallas: temas, proyectos, proyecto, editor, lectura, cuenta y banda
assets/                logo, íconos y fuentes (Lobster, Roboto Slab, Courier Prime)
api/                   API PHP 8.1+ (sin dependencias): cuentas, bandas, sincronización, audios
api/schema.sql         tablas MySQL/MariaDB (se crean solas en el primer pedido)
api/config.sample.php  modelo de configuración (la real vive FUERA de public_html)
.htaccess              HTTPS, cabeceras de seguridad y bloqueo de archivos internos
dev/router.php         servidor local que imita el hosting
```

## Probar en la compu (entorno local)

Necesitás PHP 8.1+ (con `pdo_mysql`) y Docker. Un solo comando levanta todo —app, API y base—:

```sh
dev/start.sh            # abrí http://localhost:8080/app.html  (Ctrl+C para cortar)
dev/codigo.sh           # muestra el código para entrar (en local no se mandan mails)
dev/stop.sh             # apaga la base (los datos quedan para la próxima)
dev/stop.sh --reset     # apaga y BORRA los datos locales
```

- La configuración local se genera sola en `dev/.local/` (no va al repo).
- En local no hay service worker: cada recarga muestra el último cambio.
- Cuenta de revisión local: `revision@local.test` con el código `111111`.
- La página web se ve en http://localhost:8080.
- `dev/start.sh --lan` lo abre a tu red (`http://IP-de-tu-compu:8080/app.html`). Ojo: por `http`
  el navegador del iPad bloquea micrófono y otras funciones; para probar en el iPad usá
  TestFlight.

Sin bandas también alcanza con archivos estáticos: `python3 -m http.server 8000` y abrir `/app.html`.

## Publicar en Hostinger (appmiatril.com.ar)

Todo vive en el mismo dominio: la app estática y la API en `/api`. Se hace una sola vez:

1. **Base de datos**: hPanel → *Bases de datos → MySQL* → crear base y usuario
   (anotar nombre, usuario y contraseña; el host suele ser `localhost`).
2. **Mail**: hPanel → *Correos* → crear `no-reply@appmiatril.com.ar`. Es la casilla
   que manda los códigos de ingreso (SMTP `smtp.hostinger.com`, puerto 465).
3. **Código**: hPanel → *Avanzado → Git* → repositorio
   `git@github.com:matias-oudshoorn-94/mi-atril-app.git`, rama `main`, carpeta
   `public_html` (vacía). Agregar la clave de despliegue que muestra hPanel en GitHub
   (*Settings → Deploy keys*, solo lectura) y activar el **despliegue automático** con el
   webhook que da hPanel (*Settings → Webhooks* en GitHub). Cada `git push` publica.
4. **Configuración secreta**: con el *Administrador de archivos* (o SSH), copiar
   `public_html/api/config.sample.php` a **`/home/uXXXX/domains/appmiatril.com.ar/mi-atril-config.php`**
   (una carpeta arriba de `public_html`, así nunca se sirve ni va al repo) y completar la
   base, el mail y un `secret` largo al azar (por ejemplo, 64 caracteres hexadecimales).
   La API la busca ahí sola. Las contraseñas no se escriben en ningún otro lado.
5. **SSL**: hPanel → *Seguridad → SSL* → activar el certificado gratuito. El `.htaccess`
   ya fuerza HTTPS.
6. **PHP**: hPanel → *Avanzado → Configuración de PHP* → versión 8.1 o más nueva.
7. Probar `https://appmiatril.com.ar/api/health` → `{"ok":true,…}`. El primer pedido crea
   las tablas. Los audios de las bandas se guardan en `../mi-atril-storage` (fuera de
   `public_html`); incluirlo en los backups de hPanel junto con la base.

### Instalar en el iPad

Desde el App Store (o TestFlight mientras está en prueba). La web solo muestra la página
para descargarla; cuando la app esté publicada, poné su link en `data-store-url` del botón
en `index.html`.

### Armar la app de iOS y subirla a TestFlight

Sin Mac propia: se arma en una Mac de **Codemagic** (`codemagic.yaml`) o, de respaldo, de
**GitHub Actions** (`.github/workflows/ios.yml`). Los dos corren `native/build-ios.sh`:
genera el proyecto con Capacitor, compila sin firmar y lo firma y sube con la clave de
API de App Store Connect (firma en la nube de Apple, sin certificados a mano).

Codemagic, una sola vez:
1. Entrar a codemagic.io con GitHub y agregar el repo `mi-atril-app` (tipo *codemagic.yaml*).
2. En la app → *Environment variables*: crear el grupo **app_store** con `APPLE_TEAM_ID`,
   `ASC_KEY_ID`, `ASC_ISSUER_ID` y `ASC_KEY_P8` (el .p8 completo), todas *Secure*.
3. *Start new build* → rama `main` → workflow **TestFlight**.

El número de build sale de la fecha y hora (ej. `261222.1547`), así nunca se repite.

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
- [x] **Etapa 6**: bandas. Cuenta con código por mail, crear banda, invitar por link o
      código, roles admin/músico, espacio Personal/Banda, pasar temas y proyectos a una
      banda, sincronización automática (también offline: se sube al volver la conexión).
- [ ] **Etapa 7**: app nativa para la App Store (Capacitor + Codemagic / GitHub Actions en macOS),
      reconocimiento de voz nativo (hecho: plugin de Capacitor) y "Iniciar sesión con Apple".
