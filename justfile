set dotenv-load := true
set positional-arguments := true

export DEMO_URL := "http://localhost:8080"
export DEMO_USER := "alex"
export DEMO_PASSWORD := "Demo-Calendar-2026"

default:
    @just --list

demo:
    bash ./scripts/demo/server.sh
    node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON ./scripts/demo/seed.ts

demo-stop:
    docker rm -f ncm-demo

demo-shots-ios:
    #!/usr/bin/env bash
    set -euo pipefail
    device="README iPhone 17 Pro"
    app=$(ls -td "$HOME"/Library/Developer/Xcode/DerivedData/NextcloudCalendar-*/Build/Products/Release-iphonesimulator/NextcloudCalendar.app 2>/dev/null | head -1)
    [ -n "$app" ] || { echo 'No iOS Release build: npx expo run:ios --configuration Release' >&2; exit 1; }
    udid=$(xcrun simctl list devices | grep -F "$device (" | grep -oE '[0-9A-F-]{36}' | head -1 || true)
    if [ -z "$udid" ]; then
      udid=$(xcrun simctl create "$device" com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro com.apple.CoreSimulator.SimRuntime.iOS-26-0)
      xcrun simctl bootstatus "$udid" -b >/dev/null
      xcrun simctl spawn "$udid" defaults write -g AppleLanguages -array en-GB
      xcrun simctl spawn "$udid" defaults write -g AppleLocale -string en_GB
      xcrun simctl shutdown "$udid"
    fi
    xcrun simctl bootstatus "$udid" -b >/dev/null
    xcrun simctl install "$udid" "$app"
    trap 'xcrun simctl status_bar "$udid" clear' EXIT
    xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
    captures=$(mktemp -d)
    maestro --device "$udid" test --test-output-dir "$captures" -e DEMO_URL="$DEMO_URL" -e DEMO_USER="$DEMO_USER" -e DEMO_PASSWORD="$DEMO_PASSWORD" scripts/demo/maestro/ios.yaml
    find "$captures" -name '*.png' ! -name 'screenshot-*' | while read -r capture; do
      sips --resampleWidth 690 "$capture" --out ".github/assets/$(basename "$capture")" >/dev/null
      echo ".github/assets/$(basename "$capture")"
    done

demo-shots-android:
    #!/usr/bin/env bash
    set -euo pipefail
    apk=android/app/build/outputs/apk/release/app-release.apk
    [ -f "$apk" ] || { echo "No release APK at $apk: just e2e-build" >&2; exit 1; }
    adb wait-for-device
    adb install -r "$apk" >/dev/null 2>&1 || { adb uninstall com.soluce.nextcloudcalendar >/dev/null; adb install "$apk" >/dev/null; }
    system_ui_demo() { adb shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }
    adb shell settings put global sysui_demo_allowed 1
    system_ui_demo enter
    system_ui_demo clock -e hhmm 0941
    system_ui_demo battery -e level 100 -e plugged false
    system_ui_demo network -e wifi show -e level 4 -e mobile hide
    system_ui_demo notifications -e visible false
    trap 'system_ui_demo exit' EXIT
    captures=$(mktemp -d)
    maestro --device "$(adb get-serialno)" test --test-output-dir "$captures" -e DEMO_USER="$DEMO_USER" -e DEMO_PASSWORD="$DEMO_PASSWORD" scripts/demo/maestro/android.yaml
    find "$captures" -name '*.png' ! -name 'screenshot-*' | while read -r capture; do
      sips --resampleWidth 690 "$capture" --out ".github/assets/$(basename "$capture")" >/dev/null
      echo ".github/assets/$(basename "$capture")"
    done

demo-gif input name:
    #!/usr/bin/env bash
    set -euo pipefail
    frames=$(mktemp -d)
    ffmpeg -loglevel error -i "{{ input }}" -vf "fps=20,scale=400:-1:flags=lanczos" "$frames/frame%04d.png"
    gifski --quiet --width 400 --quality 80 --fps 20 -o ".github/assets/{{ name }}.gif" "$frames"/frame*.png
    size=$(stat -f%z ".github/assets/{{ name }}.gif")
    echo ".github/assets/{{ name }}.gif: $size bytes"
    [ "$size" -le 2097152 ] || { echo "Over 2 MB: trim the recording or lower the fps" >&2; exit 1; }

demo-banner:
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --hide-scrollbars --window-size=880,440 --force-device-scale-factor=2 --screenshot="$PWD/.github/assets/banner.png" "file://$PWD/scripts/demo/banner.html"

seed *args:
    bash ./scripts/seed-nextcloud.sh "$@"

unseed *args:
    bash ./scripts/seed-nextcloud.sh --wipe "$@"

android:
    yarn android

ios:
    yarn ios

e2e-build:
    abi=$(adb shell getprop ro.product.cpu.abi 2>/dev/null | tr -d '\r'); \
    [ -n "$abi" ] || { [ "$(uname -m)" = arm64 ] && abi=arm64-v8a || abi=x86_64; }; \
    EXPO_NO_GIT_STATUS=1 npx expo prebuild -p android --clean --no-install \
      && (cd android && ./gradlew assembleRelease -x lintVitalAnalyzeRelease -PreactNativeArchitectures=$abi); \
    rc=$?; git diff --quiet -- android/app/src/main/AndroidManifest.xml \
      || echo 'android/app/src/main/AndroidManifest.xml no longer matches app.config.ts: commit the regenerated file.' >&2; \
    exit $rc

e2e *args:
    yarn jest -c e2e/jest.config.mjs "$@"

e2e-all *args:
    #!/usr/bin/env bash
    set -euo pipefail
    command -v maestro >/dev/null || { echo 'Maestro CLI missing: curl -fsSL "https://get.maestro.mobile.dev" | bash' >&2; exit 1; }
    docker info >/dev/null 2>&1 || { echo 'Docker is not running: start Docker first' >&2; exit 1; }
    if ! adb get-state >/dev/null 2>&1; then
      avd="${AVD:-$(emulator -list-avds | head -1)}"
      [ -n "$avd" ] || { echo 'No AVD found: create one in Android Studio, or set AVD=<name>' >&2; exit 1; }
      echo "Booting emulator ${avd} in the background..."
      nohup emulator -avd "$avd" -no-snapshot-save -dns-server 8.8.8.8,1.1.1.1 >/dev/null 2>&1 &
    fi
    just e2e-build
    echo "Waiting for the emulator to finish booting..."
    adb wait-for-device
    until [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do sleep 2; done
    just e2e "$@"

prebuild *args:
    npx expo prebuild --platform {{ args }}

run *args:
    npx expo run:{{ args }} --device

build-apk:
    eas build --platform android --profile apk --local

build-aab:
    eas build --platform android --profile production --local

build-ipa:
    eas build --platform ios --profile production --local
