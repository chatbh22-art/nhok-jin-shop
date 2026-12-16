#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

ANDROID_JAR="/opt/android-sdk/platforms/android-34/android.jar"
BUILD_TOOLS="/opt/android-sdk/build-tools/34.0.0"
AAPT2="$BUILD_TOOLS/aapt2"
D8="/opt/android-sdk/build-tools/35.0.0/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"

KEYSTORE_PATH="/home/antigravity/.nhokjin-android.jks"
KEY_ALIAS="nhokjin"
KEY_PASS="nhokjin2026"

SOURCE_ICON="$ROOT_DIR/public/images/icons/admin-512.png"
BUILD_DIR="$SCRIPT_DIR/build"
OUT_APK="$ROOT_DIR/public/downloads/NhokJinAdmin.apk"

echo "==> Generating Android launcher mipmaps from $SOURCE_ICON..."
python3 - "$SOURCE_ICON" "$SCRIPT_DIR/res" << 'PYEOF'
import os, sys
from PIL import Image

src_path, res_dir = sys.argv[1], sys.argv[2]
img = Image.open(src_path).convert("RGBA")
sizes = {
    "mipmap-mdpi": 48,
    "mipmap-hdpi": 72,
    "mipmap-xhdpi": 96,
    "mipmap-xxhdpi": 144,
    "mipmap-xxxhdpi": 192,
}
for folder, size in sizes.items():
    out_dir = os.path.join(res_dir, folder)
    os.makedirs(out_dir, exist_ok=True)
    resized = img.resize((size, size), Image.Resampling.LANCZOS)
    resized.save(os.path.join(out_dir, "ic_launcher.png"), "PNG")
print("Mipmaps generated cleanly.")
PYEOF

rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$(dirname "$OUT_APK")"

echo "==> Compiling Android resources with aapt2..."
"$AAPT2" compile --dir "$SCRIPT_DIR/res" -o "$BUILD_DIR/res.zip"

echo "==> Linking resources & generating R.java..."
"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  --java "$BUILD_DIR/gen" \
  --min-sdk-version 26 \
  --target-sdk-version 34 \
  -o "$BUILD_DIR/unaligned.apk" \
  "$BUILD_DIR/res.zip"

echo "==> Compiling Java sources..."
mapfile -t JAVA_FILES < <(find "$BUILD_DIR/gen" "$SCRIPT_DIR/src" -name '*.java')
javac -source 11 -target 11 -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$BUILD_DIR/classes" "${JAVA_FILES[@]}"

echo "==> Converting bytecode to DEX via d8..."
mapfile -t CLASS_FILES < <(find "$BUILD_DIR/classes" -name '*.class')
"$D8" --min-api 26 --lib "$ANDROID_JAR" --output "$BUILD_DIR/dex" "${CLASS_FILES[@]}"

echo "==> Packaging classes.dex into APK..."
python3 - "$BUILD_DIR/unaligned.apk" "$BUILD_DIR/dex/classes.dex" << 'PYEOF'
import sys, zipfile
apk_path, dex_path = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(apk_path, 'a', compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(dex_path, arcname='classes.dex')
PYEOF

echo "==> Aligning APK..."
"$ZIPALIGN" -f -p 4 "$BUILD_DIR/unaligned.apk" "$BUILD_DIR/aligned.apk"

if [ ! -f "$KEYSTORE_PATH" ]; then
  echo "==> Generating release signing keystore at $KEYSTORE_PATH..."
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_PATH" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$KEY_PASS" \
    -keypass "$KEY_PASS" \
    -dname "CN=Nhok Jin Shop, OU=Admin, O=Nhok Jin Shop, L=HCM, C=VN"
fi

echo "==> Signing APK (v1 + v2 + v3) -> $OUT_APK..."
"$APKSIGNER" sign \
  --ks "$KEYSTORE_PATH" \
  --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$KEY_PASS" \
  --key-pass "pass:$KEY_PASS" \
  --v1-signing-enabled true \
  --v2-signing-enabled true \
  --v3-signing-enabled true \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

echo "==> Verifying signed APK..."
"$APKSIGNER" verify --verbose --min-sdk-version 21 "$OUT_APK"
"$AAPT2" dump badging "$OUT_APK" | grep -E "^(package:|sdkVersion:|targetSdkVersion:|application-label)"
ls -lh "$OUT_APK"
