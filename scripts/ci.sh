#!/usr/bin/env bash
set -euo pipefail
root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
mkdir -p "$root/build/local-ci"
log="$root/build/local-ci/run-$(date -u +%Y%m%dT%H%M%SZ)-$$.log"
python3 -u "$root/scripts/local_ci.py" "$@" 2>&1 | tee "$log"
