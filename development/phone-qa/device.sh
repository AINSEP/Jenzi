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
. "$qa/probe-screens.sh"
out_root=${QA_OUT:-$repo/.phone-qa/out}
data=${QA_DATA:-$repo/.phone-qa/data}
cache=${QA_CACHE:-$repo/.phone-qa/cache}
work=${QA_WORK:-$repo/.phone-qa/work}
mkdir -p "$out_root" "$data" "$cache" "$work"
export PATH="${QA_MAESTRO_BIN_DIR:-$HOME/.maestro/bin}:$PATH" MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DISABLE_UPDATE_CHECK=true
# Maestro gives its on-device driver two minutes to start; a CI iPhone simulator can take longer.
export MAESTRO_DRIVER_STARTUP_TIMEOUT="${MAESTRO_DRIVER_STARTUP_TIMEOUT:-240000}"
if [ "$platform" = ios ]; then app_id=host.exp.Exponent; else app_id=host.exp.exponent; fi
# On iOS every Maestro command otherwise uninstalls and reinstalls its XCUITest runner, about a minute each time.
# --no-reinstall-driver skips that. Each new Maestro process still restarts the runner, so probe screens share flows.
mflags=(); [ "$platform" = ios ] && mflags=(--no-reinstall-driver)
# Seconds one flow may run. A slow iPhone screen took over seven minutes.
flow_limit=300; [ "$platform" = ios ] && flow_limit=600
log() { echo "[phone-qa $(date +%H:%M:%S)] $*"; }

# ---- Device helpers -------------------------------------------------------------------------------------------------
android_wait() { # the emulator can drop off adb ("device offline") for a moment; wait up to a minute for it
  perl -e 'alarm shift; exec @ARGV' 60 adb -s "$DEVICE" wait-for-device
}
shot() { # shot <file.png> ; fails only when three tries in a row got no picture
  if [ "$platform" = ios ]; then xcrun simctl io "$DEVICE" screenshot "$1" >/dev/null 2>&1; return; fi
  local try code=1
  for try in 1 2 3; do
    adb -s "$DEVICE" exec-out screencap -p > "$1" 2> "$work/shot.err"; code=$?
    [ $code = 0 ] && [ -s "$1" ] && return 0
    log "screenshot $(basename "$1"), try $try: exit $code $(tail -1 "$work/shot.err" | cut -c1-200)"
    android_wait; sleep 2
  done
  return 1
}
open_url() {
  # iOS first asks "Open in Expo Go?" and simctl openurl waits for the answer (it timed out after 90s in CI),
  # so it runs in the background while the dismiss flow taps Open.
  if [ "$platform" = ios ]; then (perl -e 'alarm shift; exec @ARGV' 120 xcrun simctl openurl "$DEVICE" "$1" >/dev/null 2>&1 &)
  else android_wait; adb -s "$DEVICE" shell am start -a android.intent.action.VIEW -d "$1" "$app_id" >/dev/null; fi
}
stop_go() {
  if [ "$platform" = ios ]; then xcrun simctl terminate "$DEVICE" "$app_id" >/dev/null 2>&1 || true
  else adb -s "$DEVICE" shell am force-stop "$app_id" || true; fi
}
device_log() { # device_log <start file> <output file>
  if [ "$platform" = ios ]; then
    local start
    start=$(cat "$1") || return 1
    xcrun simctl spawn "$DEVICE" log show --style compact --start "$start" --predicate 'process == "Expo Go" OR subsystem CONTAINS "host.exp"' > "$2" 2>&1
  else
    # The last four say why an app vanished: a native crash, or the system killing it (also for memory).
    adb -s "$DEVICE" logcat -d -v time ReactNativeJS:V ReactNative:V ExpoModulesCore:V Expo:V AndroidRuntime:E \
      DEBUG:F libc:F ActivityManager:I lowmemorykiller:I '*:S' > "$2" 2>&1
  fi
}

install_expo_go() {
  local versions url file
  versions=$(curl -fsSL https://api.expo.dev/v2/versions/latest || echo '{}')
  if [ "$platform" = ios ]; then
    url=$(node -e 'try{console.log(JSON.parse(process.argv[1]).data.sdkVersions["58.0.0"].iosClientUrl||"")}catch{console.log("")}' "$versions")
    url=${url:-https://github.com/expo/expo-go-releases/releases/download/Expo-Go-58.0.9/Expo-Go-58.0.9.tar.gz}
    file=$cache/$(basename "$url")
    [ -s "$file" ] || curl -fsSL "$url" -o "$file" || { log "could not download $url"; return 1; }
    rm -rf "$work/ExpoGo" && mkdir -p "$work/ExpoGo/Expo Go.app"
    tar -xzf "$file" -C "$work/ExpoGo/Expo Go.app" || { log "could not unpack $file"; return 1; }
    local nested; nested=$(find "$work/ExpoGo/Expo Go.app" -maxdepth 2 -name '*.app' -type d | head -1)
    xcrun simctl install "$DEVICE" "${nested:-$work/ExpoGo/Expo Go.app}" || { log "could not install Expo Go"; return 1; }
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
    [ -s "$file" ] || curl -fsSL "$url" -o "$file" || { log "could not download $url"; return 1; }
    adb -s "$DEVICE" install -r -g "$file" >/dev/null || { log "could not install Expo Go"; return 1; }
  fi
  log "Expo Go installed from $url"
  echo "$url" > "$out_root/expo-go.txt"
}

maestro_test() { # maestro_test <flow> <shots dir> [env...] ; returns maestro's exit code
  # With debug_dir set, Maestro saves its own record of the run (commands.json, screenshots) there.
  local flow=$1 dir=$2 debug=(); shift 2
  [ -n "${debug_dir:-}" ] && debug=(--debug-output "$debug_dir" --flatten-debug-output)
  local envs=(-e "APP_ID=$app_id")
  for kv in "$@"; do envs+=(-e "$kv"); done
  (cd "$dir" && perl -e 'alarm shift; exec @ARGV' "$flow_limit" maestro --device "$DEVICE" test ${mflags[@]+"${mflags[@]}"} ${debug[@]+"${debug[@]}"} "${envs[@]}" "$flow" > "$dir/.last.log" 2>&1)
  local code=$?
  cat "$dir/.last.log" >> "$dir/maestro.log"
  # Flows mark a tap that did nothing and was pressed again. Say so: a passing run must not hide it.
  local lost; lost=$(grep -oE 'RETAP [a-z0-9-]+\.\.\. COMPLETED' "$dir/.last.log" | awk '{print $2}' | tr -d '.' | tr '\n' ' ')
  [ -z "$lost" ] || log "a tap did nothing and was pressed again, held: $lost"
  return $code
}
common() { # common <back|dismiss> <shots dir> : run a shared flow from flows/common
  local debug_dir=""
  maestro_test "$qa/flows/common/$1.yaml" "$2"
}
dismiss() {
  common dismiss "$shots" || { log "dismiss flow failed"; explain "$shots"; return 1; }
}
explain() { # explain <shots dir> : after a failed flow, put its reason in the job log. Call it before the next flow runs.
  # What Maestro said, what was on the screen, and on Android any crash since the app opened.
  { grep -vE '^[[:space:]]*$|COMPLETED' "$1/.last.log" | head -20
    echo "on screen: $(node "$qa/crawl.mjs" --device "$DEVICE" --platform "$platform" --read-status 2>&1 | cut -c1-1500)"
    [ "$platform" = ios ] || adb -s "$DEVICE" logcat -d -v brief AndroidRuntime:E DEBUG:F libc:F '*:S' 2>&1 | tail -20
  } | cut -c1-1600 | sed 's/^/    | /'
}

# ---- Serving ----------------------------------------------------------------------------------------------------------
serve_pid=''
lan_ip() { node -e '
  const nets = Object.values(require("os").networkInterfaces()).flat();
  const ip = nets.find(n => n.family === "IPv4" && !n.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address));
  console.log(ip ? ip.address : "127.0.0.1")'; }

start_jenzi() { # start_jenzi <--app value> <out dir> ; sets url
  local spec=$1 dir=$2
  # Started detached (nohup, no shared stdout) so it keeps serving into the workflow's next steps.
  nohup node "$qa/serve.mts" --app "$spec" --data "$data" --out "$dir" > "$dir/serve.log" 2>&1 < /dev/null &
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

stage_vanilla() { # stage_vanilla <out dir> : the plain Expo control app with its own npm install
  local dir=$1 app=$work/vanilla
  rm -rf "$app" && mkdir -p "$app"
  cp -R "$qa/apps/capability-probe-vanilla/." "$app/"
  rm -rf "$app/node_modules"
  cp -R "$qa/apps/capability-probe/mobile/src/probe" "$app/probe"
  if [ -d "$cache/vanilla-node_modules" ]; then mv "$cache/vanilla-node_modules" "$app/node_modules"; fi
  (cd "$app" && npm install --no-audit --no-fund --ignore-scripts --registry https://registry.npmjs.org/ > "$dir/npm-install.log" 2>&1) || { log "vanilla npm install failed"; tail -20 "$dir/npm-install.log"; return 1; }
  node "$qa/gen-modules.mts" --platform "$platform" --package "$app/package.json" --out "$app/probe/screens/modules.generated.ts"
}

start_vanilla() { # start_vanilla <out dir> ; sets url
  local dir=$1 app=$work/vanilla
  [ -d "$app/node_modules" ] || stage_vanilla "$dir" || return 1
  local ip; ip=$(lan_ip)
  (cd "$app" && CI=1 EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 REACT_NATIVE_PACKAGER_HOSTNAME=$ip \
    nohup npx expo start --go --lan --port 8090 > "$dir/metro.log" 2>&1 < /dev/null) > /dev/null 2>&1 &
  serve_pid=$!
  url="exp://$ip:8090"
  # Wait for Metro, then ask for both bundles once so the device does not time out on a cold compile.
  local waited=0
  until curl -fsS "http://127.0.0.1:8090/status" 2>/dev/null | grep -q running; do
    sleep 3; waited=$((waited + 3)); [ $waited -gt 240 ] && { log "plain Expo: Metro not up after ${waited}s"; return 1; }
  done
  curl -fsS -H "expo-platform: $platform" "http://127.0.0.1:8090/" -o "$dir/manifest.json" || { log "plain Expo: no manifest"; return 1; }
  local bundle; bundle=$(node -e 'try{const m=require(process.argv[1]);console.log((m.launchAsset||{}).url||m.bundleUrl||"")}catch{console.log("")}' "$dir/manifest.json")
  [ -n "$bundle" ] && curl -fsS --max-time 600 "${bundle/$ip/127.0.0.1}" -o /dev/null -w 'bundle %{http_code} %{size_download} bytes\n' >> "$dir/metro.log" 2>&1 \
    || { log "plain Expo: the bundle did not build; see metro.log"; return 1; }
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
# Each app runs in stages (prepare, serve, open, first-screen, screens, finish). The workflow runs each stage as its
# own step with its own timeout, so a hang names its stage; `device.sh <platform> <app>...` runs them all in a row.
# Stages share state through $work/state-<platform>-<app>.env.
probe_ids() { # probe_ids : every probe screen id of $app that this platform can draw
  case "$app" in
    probe) probe_screen_ids "$platform" "$work/probe/mobile/src/probe/screens.ts" ;;
    probe-vanilla) probe_screen_ids "$platform" "$work/vanilla/blocked/screens.ts" "$work/vanilla/probe/screens.ts" ;;
  esac
}
notice() { # notice <notice|error> <title> <message> : a GitHub annotation, also readable in a local run
  local title="$platform $app / $2"; title=${title//[:,]/ }
  echo "::$1 title=$title::$3"
}
app_vars() { # app_vars <app> : sets app, name, dir, shots and loads the saved state
  app=$1; name=${1//[^a-zA-Z0-9-]/-}
  dir=$out_root/$platform/$name; shots=$dir/shots; state=$work/state-$platform-$name.env
  url=''; serve_pid=''; began=$(date +%s)
  [ -f "$state" ] && . "$state"
  return 0
}
save_state() { printf 'began=%s\nurl=%q\nserve_pid=%s\n' "$began" "$url" "$serve_pid" > "$state"; }

write_result() { # write_result <partial|done> : result.json for the report, also mid-run so a timeout keeps it
  node -e '
    const fs = require("fs"), [dir, app, platform, url, seconds, state] = process.argv.slice(1);
    const lines = (file) => { try { return fs.readFileSync(dir + "/" + file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse); } catch { return []; } };
    let status = {}; try { status = JSON.parse(fs.readFileSync(dir + "/status.json", "utf8")); } catch {}
    fs.writeFileSync(dir + "/result.json", JSON.stringify({ app, platform, served: Boolean(url), finished: state === "done", url, seconds: Number(seconds), status,
      flows: lines("flows.jsonl"), probe: lines("probe.jsonl") }, null, 2));' "$dir" "$app" "$platform" "$url" "$(( $(date +%s) - began ))" "$1"
}

stage_prepare() { # copy and install the app; the probe also gets its generated module list
  rm -rf "$dir"; mkdir -p "$shots"; rm -f "$state"; began=$(date +%s)
  : > "$dir/probe.jsonl"; : > "$dir/flows.jsonl"
  case "$app" in
    probe)
      rm -rf "$work/probe" && cp -R "$qa/apps/capability-probe" "$work/probe"
      node "$qa/serve.mts" --app "dir:$work/probe" --data "$data" --out "$dir" --install-only > "$dir/install.log" 2>&1 || { log "probe install-only failed"; tail -20 "$dir/install.log"; save_state; return 1; }
      node "$qa/gen-modules.mts" --platform "$platform" --sdk "$data/expo/sdk-58.1.1/node_modules" --out "$work/probe/mobile/src/probe/screens/modules.generated.ts" --prune "$work/probe/mobile/src/probe/screens.ts" | tee "$dir/pruned.txt" || { log "probe module list failed (gen-modules.mts)"; save_state; return 1; } ;;
    probe-vanilla) stage_vanilla "$dir" || { save_state; return 1; } ;;
  esac
  save_state
}

stage_serve() { # start Jenzi's server (or plain Expo for probe-vanilla) and wait until Metro serves the app
  local spec=$app
  case "$app" in
    stillwave) spec=dir:$qa/apps/stillwave ;;
    probe) spec=dir:$work/probe ;;
  esac
  local served=0
  if [ "$app" = probe-vanilla ]; then start_vanilla "$dir" && served=1
  else start_jenzi "$spec" "$dir" && served=1; fi
  echo "${url:-}" > "$dir/url.txt"
  save_state
  if [ $served = 0 ]; then
    log "$app did not serve; see $dir"
    stop_server; url=''; save_state; write_result done
    return 1
  fi
}

stage_open() { # open the app's URL in Expo Go and answer iOS's "Open in Expo Go?" prompt
  [ -n "$url" ] || { log "$app has no URL"; return 1; }
  local failed=0
  date '+%Y-%m-%d %H:%M:%S' > "$dir/log_start" || return 1
  stop_go
  if [ "$platform" = android ]; then adb -s "$DEVICE" logcat -c || { log "could not clear the device log"; return 1; }; fi
  open_url "$url" || { log "$app: the device did not open $url"; return 1; }
  sleep 4
  # Still answer the prompt and collect later evidence if the first capture fails.
  shot "$shots/00-open-prompt.png" || failed=1
  dismiss || return 1
  shot "$shots/01-opened.png" || failed=1
  return $failed
}

probe_ready() {
  local flow=$shots/.ready.yaml code=0
  printf 'appId: %s\n---\n- tapOn: { text: "Continue", optional: true }\n- extendedWaitUntil:\n    visible: { id: "probe-list" }\n    timeout: 120000\n' "$app_id" > "$flow" || return 1
  # A first-run sheet or the developer menu can show after the first dismiss: clear it and wait once more.
  maestro_test "$flow" "$shots" || { dismiss || code=1; maestro_test "$flow" "$shots" || { code=1; explain "$shots"; }; }
  dismiss || code=1
  return $code
}

check_first_screen() {
  local flow=$qa/flows/$app/01-open.yaml
  case "$app" in
    probe|probe-vanilla) probe_ready; return ;;
    stillwave)
      local ready=$shots/.ready.yaml
      printf 'appId: %s\n---\n- extendedWaitUntil:\n    visible: "Now Playing"\n    timeout: 120000\n' "$app_id" > "$ready" || return 1
      maestro_test "$ready" "$shots" || { explain "$shots"; return 1; }
      return ;;
  esac
  if [ -f "$flow" ]; then
    run_app_flow "$flow"
    return
  fi
  sleep 25
  dismiss || return 1
  if ! node "$qa/crawl.mjs" --device "$DEVICE" --platform "$platform" --check-screen > "$dir/first-screen.json"; then
    log "first screen failed: $(cut -c1-1500 "$dir/first-screen.json")"
    return 1
  fi
}

stage_first_screen() { # check app-specific opening flow, or inspect the first visible hierarchy
  local code=0
  check_first_screen || code=1
  shot "$shots/02-ready.png" || code=1
  return $code
}

probe_steps() { # probe_steps <id> : the steps that open one probe screen, read its status line, screenshot it and go back
  # Every probe screen ends on one line, "OK: ..." or "FAILED: ...". copyTextFrom reads it, and a no-op assert carries
  # it in its label. Maestro prints that label unfilled; probe-verdict.mjs reads the filled one from commands.json.
  # The clipboard is cleared first, so a screen without a status line cannot pass on text copied earlier.
  # The row is centered: at the bottom edge a floating tab bar covers it, and the tap lands on the bar.
  local id=$1
  echo '- scrollUntilVisible:'; echo "    element: { id: \"open-$id\" }"; echo '    direction: DOWN'; echo '    timeout: 20000'; echo '    centerElement: true'
  echo "- tapOn: { id: \"open-$id\" }"
  press_again "$id-open" "visible: { id: \"probe-list\" }" "{ id: \"open-$id\", optional: true }"
  echo '- extendedWaitUntil:'; echo '    visible: "(OK|FAILED): .*"'; echo '    timeout: 15000'; echo '    optional: true'
  echo '- setClipboard: "none"'
  echo '- copyTextFrom: { text: "(OK|FAILED): .*", optional: true }'
  echo "- assertTrue: { condition: \"\${true}\", label: \"VERDICT $id \${maestro.copiedText}\" }"
  echo '- waitForAnimationToEnd: { timeout: 4000 }'
  echo "- takeScreenshot: probe-$id"
  if [ "$id" = swiftui-glass ] && [ "$platform" = ios ]; then
    echo '- tapOn: { text: "Show glass sheet", optional: true }'
    echo '- waitForAnimationToEnd: { timeout: 3000 }'
    press_again "$id-sheet" 'visible: "Show glass sheet", notVisible: "Close sheet"' '{ text: "Show glass sheet", optional: true }'
    echo "- takeScreenshot: probe-$id-sheet"
    echo '- tapOn: { text: "Close sheet", optional: true }'
    press_again "$id-close" 'visible: "Close sheet"' '{ text: "Close sheet", optional: true }'
  fi
  if [ "$id" = glass ] || [ "$id" = flash-list ]; then
    echo '- scroll'; echo '- waitForAnimationToEnd: { timeout: 3000 }'; echo "- takeScreenshot: probe-$id-scrolled"
  fi
  echo "- assertTrue: { condition: \"\${true}\", label: \"DONE $id\" }"
  # Back to the list. A screen that did not open has no Back button; one that cannot return stops the flow here.
  echo '- runFlow:'; echo '    when: { visible: { id: "probe-back" } }'; echo "    file: \"$qa/flows/common/back.yaml\""
  echo '- assertVisible: { id: "probe-list" }'
}
press_again() { # press_again <mark> <when: the tap did nothing> <selector> : a held press for a lost tap, marked in the log
  echo '- runFlow:'; echo "    when: { $2 }"; echo '    commands:'
  echo "      - assertTrue: { condition: \"\${true}\", label: \"RETAP $1\" }"
  echo "      - longPressOn: $3"
}
probe_flow() { # probe_flow <id>... : one Maestro flow for all the screens, so they share one Maestro process
  echo "appId: $app_id"; echo '---'
  local id
  for id in "$@"; do probe_steps "$id"; done
}
probe_relaunch() { # reopen the app after a flow stopped (a crash, or a screen it could not leave) and wait for the list
  stop_go
  open_url "$url" || return 1
  sleep 6
  dismiss || return 1
  probe_ready
}

stage_screens() { # stage_screens [<id>... | --rest <id>...] : probe screens, the named ones or all but the named ones.
  # Runs every screen, then fails unless every one said OK. No screens at all is a failure too.
  # Each Maestro process restarts its on-device runner, which takes minutes on a CI iPhone, so up to QA_BATCH screens
  # share one flow. A screen that stops the flow gets its row, and the screens after it run in the next flow.
  local ids failed=0
  if [ "${1:-}" = --rest ]; then shift; ids=$(probe_ids | grep -vxF -f <(printf '%s\n' "$@" '__none__'))
  elif [ $# -gt 0 ]; then ids=$*
  else ids=$(probe_ids); fi
  [ -n "$ids" ] || { log "$app has no probe screens to run"; return 1; }
  local queue=($ids) size=${QA_BATCH:-6} run=0
  while [ ${#queue[@]} -gt 0 ]; do
    local chunk=("${queue[@]:0:$size}")
    run=$((run + 1))
    # The flow lives in the shots folder, so its screenshots land there whether Maestro resolves them from the flow or
    # from the working directory. The debug folder is emptied first: an old commands.json must not answer for this run.
    local flow=$shots/.probe-batch.yaml debug_dir=$work/maestro-batch
    rm -rf "$debug_dir"; mkdir -p "$debug_dir" "$dir/commands"
    probe_flow "${chunk[@]}" > "$flow"
    local limit=$((flow_limit + 120 * (${#chunk[@]} - 1))) code=0
    flow_limit=$limit maestro_test "$flow" "$shots" || code=$?
    local rows done_count=0 row
    rows=$(node "$qa/probe-verdict.mjs" --screens "${chunk[*]}" --platform "$platform" --maestro "$code" --debug "$debug_dir" --keep "$dir/commands/flow-$run.json")
    while IFS= read -r row; do
      [ -n "$row" ] || continue
      done_count=$((done_count + 1))
      local id summary seconds passed=1
      id=$(node -p 'JSON.parse(process.argv[1]).id' "$row")
      summary=$(node -p 'JSON.parse(process.argv[1]).summary' "$row")
      seconds=$(node -p 'const s = JSON.parse(process.argv[1]).seconds; s === undefined ? "" : ` (${s}s)`' "$row")
      [ "$(node -p 'JSON.parse(process.argv[1]).accepted' "$row")" = true ] && passed=0
      echo "$row" >> "$dir/probe.jsonl" || passed=1
      log "probe $id: $summary"
      local kind=notice; [ $passed = 0 ] || { kind=error; failed=1; }
      notice $kind "screen $id" "$(echo "$summary" | tr '\n' ' ' | cut -c1-200)$seconds"
    done <<< "$rows"
    if [ $done_count = 0 ]; then
      if [ ${#chunk[@]} -gt 1 ]; then size=1; log "Maestro saved no record of this flow: running the screens one at a time"
      else log "probe ${chunk[0]}: probe-verdict.mjs failed"; failed=1; done_count=1; fi
    fi
    queue=("${queue[@]:$done_count}")
    write_result partial || failed=1
    # Maestro may keep a flow's screenshots in its debug folder, which the next batch empties.
    find "$debug_dir" -name '*.png' -exec mv {} "$shots/" \; || failed=1
    if [ $code != 0 ]; then
      explain "$shots"
      probe_relaunch || failed=1
    fi
  done
  return $failed
}

stage_tabs() { # probe-vanilla: expo-router native tabs; open the Glass tab, which shows the tab bar over the glass screen
  local tabs=$shots/.tabs.yaml
  printf 'appId: %s\n---\n- tapOn: { text: "Glass" }\n- waitForAnimationToEnd: { timeout: 4000 }\n- takeScreenshot: vanilla-native-tabs-glass\n- tapOn: { text: "Probe" }\n' "$app_id" > "$tabs"
  maestro_test "$tabs" "$shots"; local code=$?
  echo "{\"flow\":\"native-tabs\",\"exit\":$code}" >> "$dir/flows.jsonl" || return 1
  return $code
}

run_app_flow() {
  local flow=$1 name code
  name=$(basename "$flow" .yaml)
  maestro_test "$flow" "$shots"; code=$?
  printf '{"flow":"%s","exit":%s}\n' "$name" "$code" >> "$dir/flows.jsonl" || return 1
  log "flow $name: exit $code"
  [ "$code" = 0 ] || explain "$shots"
  return "$code"
}

check_foreground() {
  if [ "$platform" = android ] && ! adb -s "$DEVICE" shell dumpsys activity activities | grep -E 'ResumedActivity' | grep -q "$app_id"; then
    log "Expo Go is not on screen $1 the crawl; crash and kill lines follow"
    adb -s "$DEVICE" logcat -d -v brief AndroidRuntime:E DEBUG:F libc:F ActivityManager:I lowmemorykiller:I '*:S' 2>&1 \
      | grep -iE "$app_id|fatal|lowmemory|signal [0-9]" | tail -30 | cut -c1-400 | sed 's/^/    | /'
    adb -s "$DEVICE" shell dumpsys activity exit-info "$app_id" | head -40
    return 1
  fi
}

stage_flows() { # the other apps: their own flows, then the generic crawler; runs them all, then fails if any failed
  local failed=0 ran=0
  local flow
  for flow in "$qa/flows/$app"/*.yaml; do
    [ -f "$flow" ] && [ "${flow##*/}" != 01-open.yaml ] || continue
    ran=1
    run_app_flow "$flow" || failed=1
  done
  # Then the generic crawler: tap every labeled control and record which changed nothing. An app whose flows changed it
  # starts over first; one with no flows is still on its first screen.
  if [ $ran = 1 ]; then
    stop_go
    open_url "$url" || return 1
    sleep 4
    dismiss || return 1
    sleep 20
  fi
  check_foreground before || return 1
  local controls=()
  case "$app" in
    starter) controls=(--control "Quiet mode" --switch "Quiet mode") ;;
    fieldnotes) controls=(--control "To do" --control "Done" --control "All tasks") ;;
    stillwave) controls=(--control "Shuffle" --control "Shuffle, on" --control "Next" --control "Previous" --control "Play" --control "Pause" --control "Repeat off" --control "Repeat all" --control "Repeat one" --control "Add to favorites" --control "Remove from favorites" --control "Open queue") ;;
  esac
  node "$qa/crawl.mjs" --device "$DEVICE" --platform "$platform" --app-id "$app_id" --shots "$shots" --json "$dir/crawl.json" --prefix crawl --minutes 6 "${controls[@]}" || failed=1
  check_foreground after || failed=1
  return $failed
}

stage_finish() { # device log, stop the server, gather screenshots, write result.json; safe after any failed stage
  local failed=0
  mkdir -p "$shots"
  shot "$shots/99-final.png" || failed=1
  if [ -f "$dir/log_start" ]; then
    device_log "$dir/log_start" "$dir/device.log" || { log "could not collect the app device log"; failed=1; }
  fi
  stop_go
  stop_server
  if [ "$app" = probe-vanilla ] && [ -d "$work/vanilla/node_modules" ]; then rm -rf "$cache/vanilla-node_modules"; mv "$work/vanilla/node_modules" "$cache/vanilla-node_modules"; fi
  # Maestro writes screenshots relative to where it runs; gather any it left next to the flows.
  [ -f "$dir/log_start" ] && find "$qa/flows" "$work" "$HOME/.maestro/tests" -maxdepth 4 -name '*.png' -newer "$dir/log_start" -exec mv {} "$shots/" \; 2>/dev/null
  rm -f "$shots"/.*.yaml "$shots/.last.log"
  write_result done || failed=1
  log "=== $platform $app done in $(( $(date +%s) - began ))s"
  return $failed
}

stage() { # stage <name> <app> [args] : run one stage, then annotate it with its time and outcome
  local stg=$1 t0; t0=$(date +%s); shift
  app_vars "$1"; shift
  [ "$stg" = prepare ] && log "=== $platform $app"
  "stage_${stg//-/_}" "$@"; local code=$?
  local kind=notice; [ $code = 0 ] || kind=error
  notice $kind "$stg" "$([ $code = 0 ] && echo done || echo "failed (exit $code)") in $(( $(date +%s) - t0 ))s"
  return $code
}

run_app() { # every stage of one app, in a row; returns 1 if any stage failed
  local failed=0
  local served=0
  if stage prepare "$1"; then
    if stage serve "$1"; then served=1; fi
  fi
  if [ "$served" = 0 ]; then
    [ -f "$out_root/$platform/${1//[^a-zA-Z0-9-]/-}/result.json" ] || stage finish "$1"
    return 1
  fi
  stage open "$1" || failed=1
  stage first-screen "$1" || failed=1
  case "$1" in
    probe) stage screens "$1" || failed=1 ;;
    probe-vanilla) stage screens "$1" || failed=1; stage tabs "$1" || failed=1 ;;
    *) stage flows "$1" || failed=1 ;;
  esac
  stage finish "$1" || failed=1
  return $failed
}

# ---- Device -------------------------------------------------------------------------------------------------------
setup_device() { # boot the device and remember it in $work/device-<platform>.env
  if [ "$platform" = ios ]; then
    if [ -z "${DEVICE:-}" ]; then
      DEVICE=$(xcrun simctl list devices available -j | node -e '
        const all = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
        const runtimes = Object.keys(all).filter(r => /iOS-26/.test(r)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
        for (const r of runtimes) { const d = all[r].find(d => d.name === "iPhone 17 Pro") || all[r].find(d => /^iPhone/.test(d.name)); if (d) { console.log(d.udid); process.exit(0); } }
        process.exit(1);') || { log "no iOS 26 iPhone simulator"; return 1; }
      xcrun simctl boot "$DEVICE" 2>/dev/null || true
      xcrun simctl bootstatus "$DEVICE" -b || return 1
    fi
    xcrun simctl status_bar "$DEVICE" override --time 9:41 --batteryState charged --batteryLevel 100 2>/dev/null || true
    xcrun simctl list devices | grep "$DEVICE" > "$out_root/device-ios.txt"
  else
    DEVICE=${DEVICE:-$(adb devices | awk 'NR>1 && $2=="device" {print $1; exit}')}
    [ -n "$DEVICE" ] || { log "no Android device listed by adb devices"; return 1; }
    adb -s "$DEVICE" shell getprop ro.build.version.release > "$out_root/device-android.txt" || { log "Android device $DEVICE did not answer adb"; return 1; }
  fi
  echo "DEVICE=$DEVICE" > "$work/device-$platform.env"
  log "device $DEVICE"
}
collect_device_logs() { # the simulator's whole system log for the last 15 minutes, for when a stage hangs (90 took over 3 to save)
  if [ "$platform" = ios ]; then
    xcrun simctl spawn "$DEVICE" log show --style compact --last 15m > "$out_root/ios-simulator.log" 2>&1
  else
    adb -s "$DEVICE" logcat -d -v time > "$out_root/android-logcat.log" 2>&1
  fi
}

# Usage: device.sh <platform> <app>...              every stage of every app (the Android job and local runs)
#        device.sh <platform> --stage <name> [app] [args]   one stage (the iOS job, one workflow step per stage)
#          stages: boot, install-go, prepare, serve, open, first-screen, screens [<id>... | --rest <id>...], tabs,
#                  flows, finish, device-logs
if [ "${1:-}" = --stage ]; then
  stg=$2; shift 2
  [ -f "$work/device-$platform.env" ] && . "$work/device-$platform.env"
  export DEVICE
  t0=$(date +%s); app=device
  case "$stg" in
    boot) setup_device ;;
    install-go) install_expo_go ;;
    device-logs) collect_device_logs ;;
    *) stage "$stg" "$@"; exit ;;
  esac
  code=$?
  kind=notice; [ $code = 0 ] || kind=error
  notice $kind "$stg" "$([ $code = 0 ] && echo done || echo "failed (exit $code)") in $(( $(date +%s) - t0 ))s"
  exit $code
fi
setup_device || exit 1
export DEVICE
install_expo_go || exit 1
failed_apps=''
for a in "$@"; do run_app "$a" || failed_apps="$failed_apps $a"; done
[ -z "$failed_apps" ] || { log "failed:$failed_apps"; exit 1; }
log "all done"
