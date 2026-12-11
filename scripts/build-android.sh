#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

TOOLCHAIN="${PIN_TOOL_ANDROID_HOME:-$HOME/.local/opt/pin-tool-android}"

if [[ -z "${JAVA_HOME:-}" && -x "$TOOLCHAIN/jdk/bin/java" ]]; then
  export JAVA_HOME="$TOOLCHAIN/jdk"
fi

if [[ -z "${ANDROID_SDK_ROOT:-}" && -d "$TOOLCHAIN/sdk/platforms/android-35" ]]; then
  export ANDROID_SDK_ROOT="$TOOLCHAIN/sdk"
fi

export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

if [[ -z "${JAVA_HOME:-}" || ! -x "$JAVA_HOME/bin/java" ]]; then
  echo "Не найден JDK 21. Укажите JAVA_HOME или PIN_TOOL_ANDROID_HOME." >&2
  exit 1
fi

if [[ -z "${ANDROID_SDK_ROOT:-}" || ! -d "$ANDROID_SDK_ROOT/platforms/android-35" ]]; then
  echo "Не найден Android SDK 35. Укажите ANDROID_SDK_ROOT или PIN_TOOL_ANDROID_HOME." >&2
  exit 1
fi

printf 'sdk.dir=%s\n' "$ANDROID_SDK_ROOT" > android/local.properties

npm run build:android
npx cap sync android

(
  cd android
  ./gradlew assembleDebug
)

APK="android/app/build/outputs/apk/debug/app-debug.apk"
cp "$APK" pin-tool.apk
echo
echo "APK: pin-tool.apk"
ls -lh pin-tool.apk
sha256sum pin-tool.apk
