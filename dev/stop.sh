#!/usr/bin/env bash
# Apaga la base local.  dev/stop.sh --reset  además BORRA todos los datos locales.
set -euo pipefail
cd "$(dirname "$0")/.."
docker stop miatril-dev-db >/dev/null 2>&1 && echo "Base apagada." || echo "La base no estaba corriendo."
if [ "${1:-}" = "--reset" ]; then
  docker rm -f miatril-dev-db >/dev/null 2>&1 || true
  docker volume rm miatril-dev-data >/dev/null 2>&1 || true
  rm -rf dev/.local/storage
  echo "Datos locales borrados (la próxima vez se crea todo de cero)."
fi
