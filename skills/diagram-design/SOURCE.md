# Source of diagram-design

Written by scripts/room/vendor-skill.mjs. Only the Local changes list is edited by hand.

- Repo: https://github.com/cathrynlavery/diagram-design
- Commit: f2f4d49ea8d632f17cf196ba26599277a93f767b
- Path: skills/diagram-design
- Licence: MIT
- Date: 2026-10-20
- Attribution: "diagram-design" from https://github.com/cathrynlavery/diagram-design by Cathryn Lavery, MIT (https://opensource.org/license/mit).

## Local changes

- Dropped: assets/example-*.html (210 files)

## Review notes

- Read SKILL.md in full and scanned scripts/*.py and references/*.md: the scripts are local extractors and an SVG/PNG exporter (no network calls, no installs); the references mention Playwright only as an optional, user-approved export tool. Saved brand profiles go under ~/.diagram-design/ only when a person agrees to save one.
- The 210 gallery files assets/example-*.html (4.4 MB) are dropped to keep the repo small. The seven templates, icons.html and index.html stay. Vendor again without the drop to restore them.
