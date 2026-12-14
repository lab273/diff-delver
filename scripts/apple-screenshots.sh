#!/usr/bin/env bash
# Runs inside the Ubuntu container. Its checkout and dependencies live on the Linux filesystem.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update -qq
apt-get install -y -qq ca-certificates curl git libarchive-tools libatomic1 xz-utils
repo=/home/runner/diff-delver
useradd -m runner
mkdir -p "$repo"
# Ubuntu's GNU tar uses openat2 when extracting and Rosetta does not implement it.
bsdtar -xf /inputs/source.tar -C "$repo"
cd "$repo"

node_line=$(cat .nvmrc)
node_url="https://nodejs.org/dist/latest-v${node_line}.x"
curl -fsSLo /tmp/node-checksums "$node_url/SHASUMS256.txt"
grep -E '  node-v[0-9.]+-linux-x64\.tar\.xz$' /tmp/node-checksums > /tmp/node-x64-checksum
read -r checksum archive < /tmp/node-x64-checksum
curl -fsSLo "/tmp/$archive" "$node_url/$archive"
printf '%s  %s\n' "$checksum" "/tmp/$archive" | sha256sum --check
bsdtar -xf "/tmp/$archive" --strip-components 1 -C /usr/local

pnpm_version=$(node --input-type=commonjs -p 'require("./package.json").packageManager')
npm install --global --no-audit --no-fund "$pnpm_version"
chown -R runner:runner "$repo"
runuser -u runner -- pnpm install --frozen-lockfile --ignore-scripts
runuser -u runner -- pnpm exec svelte-kit sync
pnpm exec playwright install-deps chromium
runuser -u runner -- pnpm exec playwright install chromium

save_results() {
	if [[ -d test-results ]]; then cp -R test-results /results/; fi
}
trap save_results EXIT
runuser -u runner -- node scripts/journeys.ts screenshots "$@"
