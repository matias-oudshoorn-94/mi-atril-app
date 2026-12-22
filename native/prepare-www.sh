#!/usr/bin/env bash
# Copia la app web (tal cual, sin compilar) a native/www para empaquetarla.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf www && mkdir www
# app.html es la app; en el paquete pasa a ser index.html (la index.html del repo es la página web).
cp ../app.html www/index.html
cp ../manifest.webmanifest ../privacidad.html www/
cp -R ../css ../js ../assets www/

# Plugins nativos sin compilar: Capacitor y el plugin de voz traen una versión para
# <script> (IIFE). Se copian y se cargan antes de la app, solo en el paquete de iOS.
mkdir -p www/js/vendor
cp node_modules/@capacitor/core/dist/capacitor.js www/js/vendor/capacitor.js
cp node_modules/@capacitor-community/speech-recognition/dist/plugin.js www/js/vendor/speech-recognition.js
TAGS='<script src="js/vendor/capacitor.js"></script><script src="js/vendor/speech-recognition.js"></script>'
grep -q 'type="module" src="js/app.js"' www/index.html
sed -i.bak "s#<script type=\"module\" src=\"js/app.js\"></script>#$TAGS<script type=\"module\" src=\"js/app.js\"></script>#" www/index.html
rm -f www/index.html.bak
grep -q 'js/vendor/speech-recognition.js' www/index.html

echo "www listo: $(find www -type f | wc -l) archivos"
