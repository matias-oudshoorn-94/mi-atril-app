#!/usr/bin/env bash
# Copia la app web (tal cual, sin compilar) a native/www para empaquetarla.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf www && mkdir www
# app.html es la app; en el paquete pasa a ser index.html (la index.html del repo es la página web).
cp ../app.html www/index.html
cp ../manifest.webmanifest ../privacidad.html www/
cp -R ../css ../js ../assets www/
echo "www listo: $(find www -type f | wc -l) archivos"
