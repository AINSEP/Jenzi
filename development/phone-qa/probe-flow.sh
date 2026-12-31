# Probe batches run in device.sh's stage context.
keep_scroll_evidence() {
  local source=$1 target=$2 file
  mkdir -p "$target" || return 1
  while IFS= read -r file; do
    cp "$file" "$target/" || return 1
    log "$app scroll failure: commands/${target##*/}/${file##*/}"
    head -c 1500 "$file" | sed 's/^/    | /'
    echo
  done < <(find "$source" -name '*scrollUntilVisible*.json')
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
    # Separate workflow stages share the commands folder. Keep evidence from earlier screens.
    while [ -e "$dir/commands/flow-$run.json" ]; do run=$((run + 1)); done
    # The flow lives in the shots folder, so its screenshots land there whether Maestro resolves them from the flow or
    # from the working directory. The debug folder is emptied first: an old commands.json must not answer for this run.
    local flow=$shots/.probe-batch.yaml debug_dir=$work/maestro-batch
    rm -rf "$debug_dir"; mkdir -p "$debug_dir" "$dir/commands"
    notice notice screens "starting ${chunk[*]}"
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
      local record=$dir/commands/${chunk[0]}
      local attempt=1
      while [ -e "$record" ]; do
        attempt=$((attempt + 1))
        record=$dir/commands/${chunk[0]}-$attempt
      done
      keep_scroll_evidence "$debug_dir" "$record" || failed=1
      explain "$shots"
      probe_relaunch || failed=1
    fi
  done
  return $failed
}
