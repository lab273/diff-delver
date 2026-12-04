#!/usr/bin/env bash
# Installs jj for CI, before `pnpm verify`, which tests the jj source and a
# build's jj workspace with real jj (docs/DEVELOPING.md, "Requirements"). One
# release, checked against its SHA-256 before it is unpacked, so every run
# tests against the same jj. To move to another release, change both lines
# below: the checksum is that of the release's x86_64 Linux musl tarball.
#
# It puts jj in ~/.local/bin and, when GITHUB_PATH is set, adds that folder to
# the path of the job's later steps.
set -euo pipefail

JJ_VERSION=0.47.1
JJ_SHA256=d4b657f622ee50929c8916466dfa3d6a6c17a0a32b50e7b2c793707ec9ebcad7

case "$(uname -s)-$(uname -m)" in
Linux-x86_64) ;;
*)
	echo "ci-install-jj.sh installs jj only on x86_64 Linux, not on $(uname -s) $(uname -m)." >&2
	exit 1
	;;
esac

archive="jj-v${JJ_VERSION}-x86_64-unknown-linux-musl.tar.gz"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

curl --fail --silent --show-error --location --retry 3 \
	--output "$work/$archive" \
	"https://github.com/jj-vcs/jj/releases/download/v${JJ_VERSION}/${archive}"
echo "${JJ_SHA256}  $work/$archive" | sha256sum --check --quiet

bin="$HOME/.local/bin"
mkdir -p "$bin"
tar -xzf "$work/$archive" -C "$work" ./jj
install -m 0755 "$work/jj" "$bin/jj"
if [ -n "${GITHUB_PATH:-}" ]; then echo "$bin" >> "$GITHUB_PATH"; fi
"$bin/jj" --version
