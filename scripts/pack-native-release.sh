#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 3 || "$3" != amd64 && "$3" != arm64 ]]; then
  echo "Usage: $0 <native-distribution directory> <output directory> <amd64|arm64>" >&2
  exit 2
fi

root=$(cd -- "$(dirname -- "$0")/.." && pwd)
payload=$(cd -- "$1" && pwd)
out=$2
arch=$3
version=$("$payload/bin/node" -p 'require(process.argv[1]).version' "$payload/app/package.json")
expected=$("$payload/bin/node" -p 'require(process.argv[1]).version' "$root/package.json")
if [[ ! "$version" =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ || "$version" != "$expected" ]]; then
  echo "Native bundle version must match the checkout's official release version." >&2
  exit 1
fi
if [[ -n "${GITHUB_REF_NAME:-}" && "$GITHUB_REF_NAME" != "v$version" ]]; then
  echo "Native bundle version must match the GitHub tag." >&2
  exit 1
fi

node_arch=$arch
if [[ "$arch" == amd64 ]]; then node_arch=x64; fi
if [[ $("$payload/bin/node" -p 'process.platform + "/" + process.arch') != "linux/$node_arch" ]]; then
  echo "Native runtime architecture does not match linux/$arch." >&2
  exit 1
fi

archive="doca-linux-$arch-v$version.tar.gz"
mkdir -p -- "$out"
tar -C "$payload" -czf "$out/$archive" bin app doca.service pdf-requirements.txt LICENSE LICENSE.node
(cd -- "$out" && sha256sum "$archive" > "$archive.sha256")
sed "s/__DOCA_RELEASE_TAG__/v$version/" "$root/scripts/install-native.sh" > "$out/doca-install.sh"
chmod 755 "$out/doca-install.sh"
printf '%s\n' "$out/$archive" "$out/doca-install.sh"
