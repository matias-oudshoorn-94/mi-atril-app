#!/usr/bin/env bash
# Ajustes del proyecto iOS generado por Capacitor: permisos, ícono y nombre.
set -euo pipefail
cd "$(dirname "$0")"
PLIST=ios/App/App/Info.plist
pb() { /usr/libexec/PlistBuddy -c "$1" "$PLIST" 2>/dev/null || /usr/libexec/PlistBuddy -c "$2" "$PLIST"; }

pb "Set :CFBundleDisplayName 'Mi Atril'" "Add :CFBundleDisplayName string 'Mi Atril'"
pb "Set :NSMicrophoneUsageDescription 'Mi Atril usa el micrófono para grabar los audios de cada parte (coros, solos) y para seguir tu voz mientras cantás.'" \
   "Add :NSMicrophoneUsageDescription string 'Mi Atril usa el micrófono para grabar los audios de cada parte (coros, solos) y para seguir tu voz mientras cantás.'"
pb "Set :NSSpeechRecognitionUsageDescription 'Mi Atril reconoce lo que cantás para ir bajando la letra sola.'" \
   "Add :NSSpeechRecognitionUsageDescription string 'Mi Atril reconoce lo que cantás para ir bajando la letra sola.'"
# Solo HTTPS estándar: no hace falta declarar cifrado especial al exportar.
pb "Set :ITSAppUsesNonExemptEncryption false" "Add :ITSAppUsesNonExemptEncryption bool false"
# En iPad, todas las orientaciones (requisito para multitarea).
/usr/libexec/PlistBuddy -c "Delete :UISupportedInterfaceOrientations~ipad" "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :UISupportedInterfaceOrientations~ipad array" "$PLIST"
for o in UIInterfaceOrientationPortrait UIInterfaceOrientationPortraitUpsideDown UIInterfaceOrientationLandscapeLeft UIInterfaceOrientationLandscapeRight; do
  /usr/libexec/PlistBuddy -c "Add :UISupportedInterfaceOrientations~ipad: string $o" "$PLIST"
done

# Ícono: Capacitor usa un solo PNG de 1024×1024 (sin transparencia).
ICONSET=ios/App/App/Assets.xcassets/AppIcon.appiconset
for f in "$ICONSET"/*.png; do cp ios-assets/icon-1024.png "$f"; done

# Pantalla de inicio del color del cuero (en vez del splash blanco por defecto).
SPLASH=ios/App/App/Assets.xcassets/Splash.imageset
if [ -d "$SPLASH" ]; then
  for f in "$SPLASH"/*.png; do sips -s format png -z 2732 2732 ios-assets/splash.png --out "$f" >/dev/null; done
fi
echo "Proyecto iOS ajustado."
