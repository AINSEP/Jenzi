#!/usr/bin/env bash
set -euo pipefail
umask 022

bundle=$1
output=$2
root="$(dirname "$bundle")/debian"
version=$(node -p "require('./apps/shell/package.json').version")
arch=$(dpkg --print-architecture)
mkdir -p "$root"/{DEBIAN,opt,usr/bin,usr/share/applications,usr/share/icons/hicolor/256x256/apps}
mv "$bundle" "$root/opt/jenzi"
ln -s ../../opt/jenzi/electron "$root/usr/bin/jenzi"
install -m 644 apps/shell/brand/jenzi-mark-black-256.png "$root/usr/share/icons/hicolor/256x256/apps/jenzi.png"
cat > "$root/usr/share/applications/jenzi.desktop" <<'ENTRY'
[Desktop Entry]
Type=Application
Name=Jenzi
Exec=jenzi
Icon=jenzi
Terminal=false
Categories=Development;
ENTRY
cat > "$root/DEBIAN/control" <<CONTROL
Package: jenzi
Version: $version
Architecture: $arch
Installed-Size: $(du -sk --apparent-size "$root/opt" "$root/usr" | awk '{size += $1} END {print size}')
Maintainer: Jenzi
Section: devel
Priority: optional
Depends: libgtk-3-0, libnss3, libasound2, libgbm1, libxss1, libxtst6, libx11-xcb1, libnotify4, xdg-utils, nodejs, npm
Description: Jenzi desktop app builder
CONTROL
bash development/ci/installed-size.sh "$root"
dpkg-deb --root-owner-group -Zxz -z9 --threads-max=2 --build "$root" "$output"
