#!/usr/bin/env bash
# Levanta Mi Atril completo en tu compu: app + API PHP + base MariaDB (Docker).
#   dev/start.sh          → abrí http://localhost:8080/app.html   (Ctrl+C para cortar)
#   dev/start.sh --lan    → también accesible desde otros equipos de tu red
# Los datos de la base quedan guardados entre corridas (volumen de Docker).
# Los códigos para entrar no se mandan por mail: mirálos con dev/codigo.sh
set -euo pipefail
cd "$(dirname "$0")/.."

LOCAL=dev/.local                      # todo lo de desarrollo (no va al repo)
CONFIG="$PWD/$LOCAL/mi-atril-config.php"
DB=miatril-dev-db
HOST=127.0.0.1; [ "${1:-}" = "--lan" ] && HOST=0.0.0.0
mkdir -p "$LOCAL/storage"

if [ ! -f "$CONFIG" ]; then
  cat > "$CONFIG" <<PHP
<?php
// Configuración SOLO para desarrollo local (generada por dev/start.sh).
return [
    'db_host' => '127.0.0.1', 'db_port' => 33060,
    'db_name' => 'miatril', 'db_user' => 'miatril', 'db_pass' => 'devpass',
    'secret' => '$(openssl rand -hex 32)',
    'mail_from' => 'no-reply@localhost', 'mail_from_name' => 'Mi Atril (local)',
    'smtp_host' => '', 'smtp_port' => 465, 'smtp_user' => '', 'smtp_pass' => 'local',
    'storage_dir' => '$PWD/$LOCAL/storage',
    'mail_debug_log' => true,   // los códigos quedan en storage/mail.log
    'review_email' => 'revision@local.test', 'review_code' => '111111',
];
PHP
  echo "Config local creada en $LOCAL/"
fi

if ! docker ps --format '{{.Names}}' | grep -qx "$DB"; then
  if docker ps -a --format '{{.Names}}' | grep -qx "$DB"; then
    docker start "$DB" >/dev/null
  else
    echo "Creando la base MariaDB (la primera vez tarda un poco)…"
    docker run -d --name "$DB" -p 127.0.0.1:33060:3306 -v miatril-dev-data:/var/lib/mysql \
      -e MARIADB_DATABASE=miatril -e MARIADB_USER=miatril -e MARIADB_PASSWORD=devpass \
      -e MARIADB_RANDOM_ROOT_PASSWORD=1 mariadb:10.11 >/dev/null
  fi
fi
printf "Esperando la base"
for _ in $(seq 1 60); do
  docker exec "$DB" mariadb -umiatril -pdevpass -e 'SELECT 1' miatril >/dev/null 2>&1 && break
  printf "."; sleep 1
done
echo " lista."

echo
echo "  Mi Atril local →  http://localhost:8080/app.html   (la página web: http://localhost:8080)"
[ "$HOST" = 0.0.0.0 ] && echo "  En tu red       →  http://$(hostname -I | awk '{print $1}'):8080/app.html  (ver README: el iPad necesita HTTPS para algunas cosas)"
echo "  Códigos de ingreso →  dev/codigo.sh   ·   Cuenta de revisión: revision@local.test / 111111"
echo "  Cortar: Ctrl+C   ·   Apagar la base: dev/stop.sh"
echo
MIATRIL_CONFIG="$CONFIG" exec php -S "$HOST:8080" dev/router.php
