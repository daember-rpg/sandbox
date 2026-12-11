#!/usr/bin/env bash
# Builds dist/tarlan-sandbox-<version>.zip from the module files (dist/ itself is left out).
set -e
cd "$(dirname "$0")"
V=$(python3 -c "import json;print(json.load(open('module.json'))['version'])")
python3 - "$V" <<'PY'
import sys, os, zipfile
v = sys.argv[1]
skip = {".git", "dist", "node_modules"}
with zipfile.ZipFile(f"dist/tarlan-sandbox-{v}.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for root, dirs, files in os.walk("."):
        dirs[:] = [d for d in dirs if d not in skip]
        for f in files:
            if f in ("release.sh", ".gitignore"): continue
            p = os.path.join(root, f)
            z.write(p, "tarlan-sandbox/" + os.path.normpath(p))
print(f"dist/tarlan-sandbox-{v}.zip")
PY
