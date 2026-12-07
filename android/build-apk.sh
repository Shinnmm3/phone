#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
android_sdk="${ANDROID_HOME:-$HOME/runtime/android/sdk}"
build_tools="$android_sdk/build-tools/35.0.0"
platform="$android_sdk/platforms/android-35/android.jar"
build_dir="$repo_dir/android/build"
key_dir="${POCKET_KEY_DIR:-$HOME/runtime/android}"
mkdir -p "$build_dir/classes" "$build_dir/dex" "$key_dir"
rm -rf "$build_dir/classes" "$build_dir/dex"
mkdir -p "$build_dir/classes" "$build_dir/dex"
"$build_tools/aapt" package -f -M "$repo_dir/android/app/src/main/AndroidManifest.xml" -S "$repo_dir/android/app/src/main/res" -I "$platform" --min-sdk-version 26 --target-sdk-version 35 -F "$build_dir/resources.apk"
javac --release 8 -classpath "$platform" -d "$build_dir/classes" "$repo_dir/android/app/src/main/java/com/pocketbridge/app/MainActivity.java"
jar cf "$build_dir/classes.jar" -C "$build_dir/classes" .
"$build_tools/d8" --min-api 26 --lib "$platform" --output "$build_dir/dex" "$build_dir/classes.jar"
cp "$build_dir/resources.apk" "$build_dir/unaligned.apk"
(cd "$build_dir/dex" && zip -q "$build_dir/unaligned.apk" classes.dex)
"$build_tools/zipalign" -f 4 "$build_dir/unaligned.apk" "$build_dir/aligned.apk"
if [[ ! -f "$key_dir/pocket-debug.keystore" ]]; then
  keytool -genkeypair -keystore "$key_dir/pocket-debug.keystore" -storepass android -keypass android -alias pocket -dname 'CN=Pocket Bridge Test Build' -keyalg RSA -keysize 2048 -validity 10000 >/dev/null 2>&1
fi
"$build_tools/apksigner" sign --ks "$key_dir/pocket-debug.keystore" --ks-key-alias pocket --ks-pass pass:android --key-pass pass:android --out "$build_dir/pocket-bridge.apk" "$build_dir/aligned.apk"
"$build_tools/apksigner" verify "$build_dir/pocket-bridge.apk"
echo "Built $build_dir/pocket-bridge.apk"
