#!/usr/bin/env bash
# Arma la app de iOS y la sube a App Store Connect (TestFlight). Corre en una Mac de CI
# (Codemagic o GitHub Actions); no hace falta tener una Mac propia.
#
# Necesita estas variables (cargadas como secretas en el CI, nunca en el repo):
#   APPLE_TEAM_ID   ID de equipo de Apple Developer (10 caracteres)
#   ASC_KEY_ID      ID de la clave de API de App Store Connect
#   ASC_ISSUER_ID   Issuer ID de esa clave
#   ASC_KEY_P8      contenido completo del archivo AuthKey_XXXX.p8
# Opcionales:
#   APP_BUILD_NUMBER  número de build (por defecto, fecha.hora en UTC: siempre crece).
#                     No se usa BUILD_NUMBER porque Codemagic ya la define (2, 3…).
#   WORK_DIR        carpeta temporal (por defecto /tmp/mi-atril-ci); ahí quedan los registros
set -euo pipefail
cd "$(dirname "$0")"

BUNDLE_ID=ar.com.appmiatril.app
WORK_DIR=${WORK_DIR:-/tmp/mi-atril-ci}
# Ej. 261222.1547 (sin ceros adelante en la hora: 261223.905 a las 09:05).
BUILD_NUMBER=${APP_BUILD_NUMBER:-$(date -u +%y%m%d).$((10#$(date -u +%H%M)))}
mkdir -p "$WORK_DIR"

missing=0
for v in APPLE_TEAM_ID ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_P8; do
  if [ -z "${!v:-}" ]; then echo "❌ Falta la variable $v"; missing=1; fi
done
[ "$missing" = 0 ] || exit 1

echo "🖥️ $(sw_vers -productName) $(sw_vers -productVersion) · $(xcodebuild -version | tr '\n' ' ')"
echo "🔢 Build $BUILD_NUMBER"

# ── Proyecto iOS (se genera cada vez: no está en el repo) ──
npm install --no-audit --no-fund
./prepare-www.sh
rm -rf ios
npx cap add ios
npx cap sync ios
./patch-ios.sh

# ── Clave de App Store Connect (se borra al terminar) ──
KEY_DIR="$WORK_DIR/keys"
mkdir -p "$KEY_DIR"
KEY_PATH="$KEY_DIR/AuthKey_$ASC_KEY_ID.p8"
printf '%s\n' "$ASC_KEY_P8" > "$KEY_PATH"
chmod 600 "$KEY_PATH"
trap 'rm -rf "$KEY_DIR"' EXIT

fail() { # $1 = registro
  echo "──── Errores ────"
  grep -E "error:|No profiles|requires a provisioning|no devices" "$1" | sort -u | head -40 || true
  echo "──── Final del registro ────"
  tail -n 60 "$1"
  exit 1
}

# ── Compilar SIN firmar ──
# Firmar acá pediría un perfil de desarrollo, que Apple solo genera si hay dispositivos
# registrados. La firma de distribución (sin dispositivos) la hace la exportación, en la
# nube de Apple, con la clave de API.
VERSION=$(node -p "require('./package.json').version")
cd ios/App
if [ -d App.xcworkspace ]; then TARGET=(-workspace App.xcworkspace); else TARGET=(-project App.xcodeproj); fi
echo "📦 Compilando $VERSION ($BUILD_NUMBER)…"
xcodebuild archive "${TARGET[@]}" \
  -scheme App -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath "$WORK_DIR/App.xcarchive" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
  CODE_SIGN_STYLE=Automatic \
  CODE_SIGNING_ALLOWED=NO \
  CODE_SIGNING_REQUIRED=NO \
  CODE_SIGN_IDENTITY="" \
  PRODUCT_BUNDLE_IDENTIFIER="$BUNDLE_ID" \
  MARKETING_VERSION="$VERSION" \
  CURRENT_PROJECT_VERSION="$BUILD_NUMBER" \
  > "$WORK_DIR/archive.log" 2>&1 || fail "$WORK_DIR/archive.log"
tail -n 5 "$WORK_DIR/archive.log"

# ── Firmar para distribución y subir a App Store Connect ──
cat > "$WORK_DIR/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$APPLE_TEAM_ID</string>
  <key>signingStyle</key><string>automatic</string>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST
echo "🚀 Firmando y subiendo…"
xcodebuild -exportArchive \
  -archivePath "$WORK_DIR/App.xcarchive" \
  -exportOptionsPlist "$WORK_DIR/ExportOptions.plist" \
  -exportPath "$WORK_DIR/export" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "$KEY_PATH" \
  -authenticationKeyID "$ASC_KEY_ID" \
  -authenticationKeyIssuerID "$ASC_ISSUER_ID" \
  > "$WORK_DIR/export.log" 2>&1 || {
    cp -R "${TMPDIR:-/tmp}"/*.xcdistributionlogs "$WORK_DIR/" 2>/dev/null || true
    fail "$WORK_DIR/export.log"
  }
tail -n 10 "$WORK_DIR/export.log"
echo "✅ Subido el build $VERSION ($BUILD_NUMBER). Aparece en TestFlight en 10-30 minutos."
