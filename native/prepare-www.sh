#!/usr/bin/env bash
# Copia la app web (tal cual, sin compilar) a native/www para empaquetarla.
set -euo pipefail
cd "$(dirname "$0")"
rm -rf www && mkdir www
cp ../index.html ../manifest.webmanifest ../privacidad.html www/
cp -R ../css ../js ../assets www/
echo "www listo: $(find www -type f | wc -l) archivos"
