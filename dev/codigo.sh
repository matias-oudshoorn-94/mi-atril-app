#!/usr/bin/env bash
# Muestra el último código de ingreso pedido en el entorno local (no se mandan mails).
LOG="$(dirname "$0")/.local/storage/mail.log"
[ -f "$LOG" ] || { echo "Todavía no se pidió ningún código."; exit 0; }
grep -E "^.* → |es: [0-9]{6}" "$LOG" | tail -n 2 | sed -E 's/.*→ /Mail: /; s/.*es: ([0-9]{6}).*/Código: \1/'
