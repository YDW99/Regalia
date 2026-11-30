#!/usr/bin/env python3
"""Historical v5 gate: intentionally preserved with its invalid key assumption."""
from pathlib import Path
p = Path(__file__).resolve().parents[2] / 'version.properties'
text = p.read_text(encoding='utf-8')
cond = 'VERSION_CODE=10203' in text and 'VERSION_NAME=1.2.3' in text
if not cond:
    raise SystemExit("FAIL: " + repr("assertion failed: version.properties does not carry the historical 1.2.3 (10203) pins"))
print('SOURCE-V5-GATE OK')
