---
name: protect-generated-bundle
enabled: true
event: file
action: block
conditions:
  - field: file_path
    operator: regex_match
    pattern: static/puzzles\.bundle\.json$
---

Generate `static/puzzles.bundle.json` with `bun run wasm && bun run pregen`. Hand edits disappear on the next build.

Check `crates/game/src/` for generators and `scripts/pregen.ts` for the version and seeds. Read `docs/adr/0001-board-identity.md` before changing the output.
