# List the staged probe screen IDs in order, excluding views the pinned client cannot draw.
probe_screen_ids() {
  local -a excluded=(compose)
  # The pinned Android client has no native mesh-gradient view.
  [ "$1" = ios ] || excluded=(swiftui-glass mesh-gradient)
  shift
  grep -ho "id: '[a-z0-9-]*'" "$@" | sed "s/id: '\(.*\)'/\1/" |
    grep -vxF -f <(printf '%s\n' "${excluded[@]}")
}
