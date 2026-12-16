#!/usr/bin/env bash
# Phone QA harness: run Jenzi phone apps in Expo Go on one booted device and save screenshots, logs and results.
#
#   bash development/phone-qa/device.sh <ios|android> <app> [<app> ...]
#
# Apps: starter, fieldnotes (Jenzi's own templates), stillwave, probe (apps under development/phone-qa/apps, served
# through Jenzi's staging code by serve.mts), probe-vanilla (the same probe as a plain Expo app, no Jenzi code), or
# dir:<folder> for any other Jenzi app folder. Results go to $QA_OUT/<platform>/<app>/.
# Env: QA_OUT (results), QA_DATA (Jenzi data dir, cached), QA_CACHE (downloads), DEVICE (simulator UDID or adb serial).
set -uo pipefail
platform=$1; shift
repo=$(cd "$(dirname "$0")/../.." && pwd -P)
qa=$repo/development/phone-qa
out_root=${QA_OUT:-$repo/.phone-qa/out}
data=${QA_DATA:-$repo/.phone-qa/data}
cache=${QA_CACHE:-$repo/.phone-qa/cache}
work=${QA_WORK:-$repo/.phone-qa/work}
mkdir -p "$out_root" "$data" "$cache" "$work"
export PATH="$HOME/.maestro/bin:$PATH" MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DISABLE_UPDATE_CHECK=true
if [ "$platform" = ios ]; then app_id=host.exp.Exponent; else app_id=host.exp.exponent; fi
# On iOS every Maestro command otherwise uninstalls and reinstalls its XCUITest runner, about a minute each time.
# With --no-reinstall-driver the runner stays up between commands and the next command reuses it.
mflags=(); [ "$platform" = ios ] && mflags=(--no-reinstall-driver)
log() { echo "[phone-qa $(date +%H:%M:%S)] $*"; }

# ---- Device helpers -------------------------------------------------------------------------------------------------
shot() { # shot <file.png>
  if [ "$platform" = ios ]; then xcrun simctl io "$DEVICE" screenshot "$1" >/dev/null 2>&1
  else adb -s "$DEVICE" exec-out screencap -p > "$1" 2>/dev/null; fi
}
open_url() {
  # iOS first asks "Open in Expo Go?" and simctl openurl waits for the answer (it timed out after 90s in CI),
  # so it runs in the background while the dismiss flow taps Open.
  if [ "$platform" = ios ]; then (perl -e 'alarm shift; exec @ARGV' 120 xcrun simctl openurl "$DEVICE" "$1" >/dev/null 2>&1 &)
  else adb -s "$DEVICE" shell am start -a android.intent.action.VIEW -d "$1" "$app_id" >/dev/null; fi
}
stop_go() {
  if [ "$platform" = ios ]; then xcrun simctl terminate "$DEVICE" "$app_id" >/dev/null 2>&1 || true
  else adb -s "$DEVICE" shell am force-stop "$app_id" || true; fi
}
device_log() { # device_log <file> : the Expo Go part of the device log since this app started
  if [ "$platform" = ios ]; then
    xcrun simctl spawn "$DEVICE" log show --style compact --start "$(cat "$1_start")" --predicate 'process == "Expo Go" OR subsystem CONTAINS "host.exp"' > "$2" 2>&1 || true
  else
    adb -s "$DEVICE" logcat -d -v time ReactNativeJS:V ReactNative:V ExpoModulesCore:V Expo:V AndroidRuntime:E '*:S' > "$2" 2>&1 || true
  fi
}

install_expo_go() {
  local versions url file
  versions=$(curl -fsSL https://api.expo.dev/v2/versions/latest || echo '{}')
  if [ "$platform" = ios ]; then
    url=$(node -e 'try{console.log(JSON.parse(process.argv[1]).data.sdkVersions["58.0.0"].iosClientUrl||"")}catch{console.log("")}' "$versions")
    url=${url:-https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.9/Expo-Go-58.0.9.tar.gz}
    file=$cache/$(basename "$url")
    [ -s "$file" ] || curl -fsSL "$url" -o "$file"
    rm -rf "$work/ExpoGo" && mkdir -p "$work/ExpoGo/Expo Go.app"
    tar -xzf "$file" -C "$work/ExpoGo/Expo Go.app"
    local nested; nested=$(find "$work/ExpoGo/Expo Go.app" -maxdepth 2 -name '*.app' -type d | head -1)
    xcrun simctl install "$DEVICE" "${nested:-$work/ExpoGo/Expo Go.app}"
    # Skip Expo Go's first-run developer menu sheet and hide its floating gear button, which cover the app's screens.
    # The keys are Expo Go's own (apps/expo-go/ios/Exponent/DevMenu/DevMenuPreferences.swift); they live in the app's
    # data container, so Expo Go is launched once to create it.
    xcrun simctl launch "$DEVICE" "$app_id" >/dev/null 2>&1; sleep 5; stop_go
    local prefs; prefs="$(xcrun simctl get_app_container "$DEVICE" "$app_id" data)/Library/Preferences/$app_id.plist"
    for key in EXDevMenuIsOnboardingFinished:YES EXDevMenuShowFloatingActionButton:NO EXDevMenuShowsAtLaunch:NO; do
      xcrun simctl spawn "$DEVICE" defaults write "$prefs" "${key%%:*}" -bool "${key##*:}" || log "could not set ${key%%:*}"
    done
  else
    url=$(node -e 'try{console.log(JSON.parse(process.argv[1]).data.sdkVersions["58.0.0"].androidClientUrl||"")}catch{console.log("")}' "$versions")
    url=${url:-https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.7/Expo-Go-58.0.7.apk}
    file=$cache/$(basename "$url")
    [ -s "$file" ] || curl -fsSL "$url" -o "$file"
    adb -s "$DEVICE" install -r -g "$file" >/dev/null
  fi
  log "Expo Go installed from $url"
  echo "$url" > "$out_root/expo-go.txt"
}

maestro_test() { # maestro_test <flow> <shots dir> [env...] ; returns maestro's exit code
  local flow=$1 dir=$2; shift 2
  local envs=(-e "APP_ID=$app_id")
  for kv in "$@"; do envs+=(-e "$kv"); done
  (cd "$dir" && perl -e 'alarm shift; exec @ARGV' 300 maestro --device "$DEVICE" test ${mflags[@]+"${mflags[@]}"} "${envs[@]}" "$flow" > "$dir/.last.log" 2>&1)
  local code=$?
  cat "$dir/.last.log" >> "$dir/maestro.log"
  return $code
}
common() { # common <back|dismiss> <shots dir> : run a shared flow from flows/common
  (cd "$2" && perl -e 'alarm shift; exec @ARGV' 300 maestro --device "$DEVICE" test ${mflags[@]+"${mflags[@]}"} -e "APP_ID=$app_id" "$qa/flows/common/$1.yaml" >> "$2/maestro.log" 2>&1)
}

# ---- Serving ----------------------------------------------------------------------------------------------------------
serve_pid=''
lan_ip() { node -e '
  const nets = Object.values(require("os").networkInterfaces()).flat();
  const ip = nets.find(n => n.family === "IPv4" && !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address));
  console.log(ip ? ip.address : "127.0.0.1")'; }

start_jenzi() { # start_jenzi <--app value> <out dir> ; sets url
  local spec=$1 dir=$2
  node "$qa/serve.mts" --app "$spec" --data "$data" --out "$dir" > "$dir/serve.log" 2>&1 &
  serve_pid=$!
  local waited=0 state=''
  while [ $waited -lt 1500 ]; do
    sleep 5; waited=$((waited + 5))
    state=$(node -e 'try{console.log(require(process.argv[1]).state)}catch{console.log("")}' "$dir/status.json")
    case "$state" in ready|failed|stopped) break;; esac
    kill -0 "$serve_pid" 2>/dev/null || break
  done
  url=$(node -e 'try{console.log(require(process.argv[1]).url||"")}catch{console.log("")}' "$dir/status.json")
  log "jenzi serve $spec: state=$state after ${waited}s url=$url"
  [ -n "$url" ]
}

start_vanilla() { # start_vanilla <out dir> ; sets url
  local dir=$1 app=$work/vanilla
  rm -rf "$app" && mkdir -p "$app"
  cp -R "$qa/apps/capability-probe-vanilla/." "$app/"
  rm -rf "$app/node_modules"
  cp -R "$qa/apps/capability-probe/mobile/src/probe" "$app/probe"
  if [ -d "$cache/vanilla-node_modules" ]; then mv "$cache/vanilla-node_modules" "$app/node_modules"; fi
  (cd "$app" && npm install --no-audit --no-fund --ignore-scripts --registry https://registry.npmjs.org/ > "$dir/npm-install.log" 2>&1) || { log "vanilla npm install failed"; tail -20 "$dir/npm-install.log"; return 1; }
  node "$qa/gen-modules.mts" --package "$app/package.json" --out "$app/probe/screens/modules.generated.ts"
  local ip; ip=$(lan_ip)
  (cd "$app" && CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 REACT_NATIVE_PACKAGER_HOSTNAME=$ip \
    npx expo start --go --lan --port 8090 > "$dir/metro.log" 2>&1) &
  serve_pid=$!
  url="exp://$ip:8090"
  # Wait for Metro, then ask for both bundles once so the device does not time out on a cold compile.
  local waited=0
  until curl -fsS "http://127.0.0.1:8090/status" 2>/dev/null | grep -q running; do
    sleep 3; waited=$((waited + 3)); [ $waited -gt 240 ] && break
  done
  curl -fsS -H "expo-platform: $platform" "http://127.0.0.1:8090/" -o "$dir/manifest.json" || true
  local bundle; bundle=$(node -e 'try{const m=require(process.argv[1]);console.log((m.launchAsset||{}).url||m.bundleUrl||"")}catch{console.log("")}' "$dir/manifest.json")
  [ -n "$bundle" ] && curl -fsS --max-time 600 "${bundle/$ip/127.0.0.1}" -o /dev/null -w 'bundle %{http_code} %{size_download} bytes\n' >> "$dir/metro.log" 2>&1 || true
  log "vanilla expo start: $url (metro up after ${waited}s)"
}

stop_server() {
  if [ -n "$serve_pid" ]; then
    kill "$serve_pid" 2>/dev/null; pkill -P "$serve_pid" 2>/dev/null
    wait "$serve_pid" 2>/dev/null; serve_pid=''
  fi
  pkill -f 'expo start' 2>/dev/null || true
  sleep 2
}

# ---- Per app --------------------------------------------------------------------------------------------------------
probe_screens() { # probe_screens <app dir> : the probe's screen ids, in list order
  grep -ho "id: '[a-z0-9-]*'" "$@" | sed "s/id: '\(.*\)'/\1/"
}

run_probe() { # run_probe <dir> <shots> <screens files...>
  local dir=$1 shots=$2; shift 2
  local results=$dir/probe.jsonl; : > "$results"
  for id in $(probe_screens "$@"); do
    # The flow lives in the shots folder, so its screenshots land there whether Maestro resolves them from the flow or
    # from the working directory. It reads the screen's OK/FAILED line itself: copyTextFrom, then a no-op assert whose
    # label carries the copied text, which Maestro prints as "VERDICT <text>... COMPLETED".
    local flow=$shots/.probe-$id.yaml
    {
      echo "appId: $app_id"; echo '---'
      echo '- scrollUntilVisible:'; echo "    element: { id: \"open-$id\" }"; echo '    direction: DOWN'; echo '    timeout: 20000'
      echo "- tapOn: { id: \"open-$id\" }"
      echo '- extendedWaitUntil:'; echo '    visible: "(OK|FAILED).*"'; echo '    timeout: 15000'; echo '    optional: true'
      echo '- setClipboard: "none"'
      echo '- copyTextFrom: { text: "(OK|FAILED).*", optional: true }'
      echo '- assertTrue: { condition: "${true}", label: "VERDICT ${maestro.copiedText}" }'
      echo '- waitForAnimationToEnd: { timeout: 4000 }'
      echo "- takeScreenshot: probe-$id"
      if [ "$id" = swiftui-glass ] && [ "$platform" = ios ]; then
        echo '- tapOn: { text: "Show glass sheet", optional: true }'
        echo '- waitForAnimationToEnd: { timeout: 3000 }'
        echo "- takeScreenshot: probe-$id-sheet"
        echo '- tapOn: { text: "Close sheet", optional: true }'
      fi
      if [ "$id" = glass ] || [ "$id" = flash-list ]; then
        echo '- scroll'; echo '- waitForAnimationToEnd: { timeout: 3000 }'; echo "- takeScreenshot: probe-$id-scrolled"
      fi
    } > "$flow"
    maestro_test "$flow" "$shots"; local code=$?
    local status; status=$(node -e '
      const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n").map((l) => l.trim()).filter((l) => l.startsWith("VERDICT "));
      const text = lines.length ? lines[lines.length - 1].slice(8).replace(/\.\.\. *(COMPLETED|WARNED|FAILED|SKIPPED)\s*$/, "").trim() : "";
      console.log(JSON.stringify({ verdict: /^(OK|FAILED)/.test(text) ? text : null }));' "$shots/.last.log" 2>/dev/null)
    [ -n "$status" ] || status='{"verdict":null}'
    echo "{\"id\":\"$id\",\"maestro\":$code,\"status\":$status}" >> "$results"
    log "probe $id: maestro=$code $(echo "$status" | cut -c1-160)"
    write_result "$dir" partial
    # Back to the list. A screen that crashed Expo Go gets a fresh open instead.
    if ! common back "$shots"; then
      stop_go; open_url "$url"; sleep 6
      common dismiss "$shots"
      sleep 15
    fi
  done
}

write_result() { # write_result <dir> <partial|done> : result.json for the report, also mid-run so a timeout keeps it
  node -e '
    const fs = require("fs"), [dir, app, platform, url, seconds, state] = process.argv.slice(1);
    const lines = (file) => { try { return fs.readFileSync(dir + "/" + file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch { return []; } };
    let status = {}; try { status = JSON.parse(fs.readFileSync(dir + "/status.json", "utf8")); } catch {}
    fs.writeFileSync(dir + "/result.json", JSON.stringify({ app, platform, served: true, finished: state === "done", url, seconds: Number(seconds), status,
      flows: lines("flows.jsonl"), probe: lines("probe.jsonl") }, null, 2));' "$1" "$app" "$platform" "$url" "$(( $(date +%s) - began ))" "$2"
}

run_app() {
  local app=$1 name=${1//[^a-zA-Z0-9-]/-}
  local dir=$out_root/$platform/$name shots
  shots=$dir/shots
  rm -rf "$dir"; mkdir -p "$shots"
  local began; began=$(date +%s)
  log "=== $platform $app"
  url=''
  local spec=$app served=0
  case "$app" in
    starter|fieldnotes) spec=$app ;;
    stillwave) spec=dir:$qa/apps/stillwave ;;
    probe)
      rm -rf "$work/probe" && cp -R "$qa/apps/capability-probe" "$work/probe"
      node "$qa/serve.mts" --app "dir:$work/probe" --data "$data" --out "$dir" --install-only > "$dir/install.log" 2>&1 || log "probe install-only failed"
      node "$qa/gen-modules.mts" --sdk "$data/expo/sdk-58.1.1/node_modules" --out "$work/probe/mobile/src/probe/screens/modules.generated.ts" --prune "$work/probe/mobile/src/probe/screens.ts" | tee "$dir/pruned.txt" || true
      spec=dir:$work/probe ;;
  esac
  if [ "$app" = probe-vanilla ]; then start_vanilla "$dir" && served=1
  else start_jenzi "$spec" "$dir" && served=1; fi
  echo "${url:-}" > "$dir/url.txt"
  if [ $served = 0 ]; then
    log "$app did not serve; see $dir"
    stop_server
    echo "{\"app\":\"$app\",\"platform\":\"$platform\",\"served\":false,\"seconds\":$(( $(date +%s) - began ))}" > "$dir/result.json"
    return
  fi

  date '+%Y-%m-%d %H:%M:%S' > "$dir/log_start"
  stop_go
  if [ "$platform" = android ]; then adb -s "$DEVICE" logcat -c || true; fi
  open_url "$url"
  # iOS asks "Open in Expo Go?" first. Then give Expo Go time to fetch and run the bundle.
  sleep 4; shot "$shots/00-open-prompt.png"
  common dismiss "$shots"
  sleep 25; shot "$shots/01-opened-30s.png"
  common dismiss "$shots"
  sleep 5; shot "$shots/02-ready.png"

  local flows_json=$dir/flows.jsonl; : > "$flows_json"
  case "$app" in
    probe) run_probe "$dir" "$shots" "$work/probe/mobile/src/probe/screens.ts" ;;
    probe-vanilla)
      run_probe "$dir" "$shots" "$work/vanilla/blocked/screens.ts" "$work/vanilla/probe/screens.ts"
      # expo-router native tabs: open the Glass tab, which shows the tab bar over the glass screen.
      local tabs=$shots/.tabs.yaml
      printf 'appId: %s\n---\n- tapOn: { text: "Glass" }\n- waitForAnimationToEnd: { timeout: 4000 }\n- takeScreenshot: vanilla-native-tabs-glass\n- tapOn: { text: "Probe" }\n' "$app_id" > "$tabs"
      maestro_test "$tabs" "$shots"; echo "{\"flow\":\"native-tabs\",\"exit\":$?}" >> "$flows_json" ;;
    *)
      if [ -d "$qa/flows/$app" ]; then
        for flow in "$qa/flows/$app"/*.yaml; do
          maestro_test "$flow" "$shots"; local code=$?
          echo "{\"flow\":\"$(basename "$flow" .yaml)\",\"exit\":$code}" >> "$flows_json"
          log "flow $(basename "$flow"): exit $code"
        done
      fi
      # Then the generic crawler: tap every labeled control and record which changed nothing.
      stop_go; open_url "$url"; sleep 4
      common dismiss "$shots"
      sleep 20
      node "$qa/crawl.mjs" --device "$DEVICE" --platform "$platform" --app-id "$app_id" --shots "$shots" --json "$dir/crawl.json" --prefix crawl || true ;;
  esac
  shot "$shots/99-final.png"
  device_log "$dir/log" "$dir/device.log"
  stop_go
  stop_server
  if [ "$app" = probe-vanilla ] && [ -d "$work/vanilla/node_modules" ]; then rm -rf "$cache/vanilla-node_modules"; mv "$work/vanilla/node_modules" "$cache/vanilla-node_modules"; fi
  # Maestro writes screenshots relative to where it runs; gather any it left next to the flows.
  find "$qa/flows" "$work" "$HOME/.maestro/tests" -maxdepth 4 -name '*.png' -newer "$dir/log_start" -exec mv {} "$shots/" \; 2>/dev/null || true
  rm -f "$shots"/.*.yaml "$shots/.last.log"
  write_result "$dir" done
  log "=== $platform $app done in $(( $(date +%s) - began ))s"
}

if [ "$platform" = ios ]; then
  if [ -z "${DEVICE:-}" ]; then
    DEVICE=$(xcrun simctl list devices available -j | node -e '
      const all = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
      const runtimes = Object.keys(all).filter(r => /iOS-26/.test(r)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const r of runtimes) { const d = all[r].find(d => d.name === "iPhone 17 Pro") || all[r].find(d => /^iPhone/.test(d.name)); if (d) { console.log(d.udid); process.exit(0); } }
      process.exit(1);')
    xcrun simctl boot "$DEVICE" 2>/dev/null || true
    xcrun simctl bootstatus "$DEVICE" -b
  fi
  xcrun simctl status_bar "$DEVICE" override --time 9:41 --batteryState charged --batteryLevel 100 2>/dev/null || true
  xcrun simctl list devices | grep "$DEVICE" > "$out_root/device-ios.txt"
else
  DEVICE=${DEVICE:-$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')}
  adb -s "$DEVICE" shell getprop ro.build.version.release > "$out_root/device-android.txt"
fi
export DEVICE
log "device $DEVICE"
install_expo_go
for app in "$@"; do run_app "$app"; done
log "all done"
