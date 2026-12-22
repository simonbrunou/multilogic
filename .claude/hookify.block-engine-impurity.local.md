---
name: block-engine-impurity
enabled: true
event: file
action: block
conditions:
  - field: file_path
    operator: regex_match
    pattern: src/engine/.*\.ts$
  - field: new_text
    operator: regex_match
    pattern: \b(window|self|document|performance|crypto|localStorage)\b|\bMath\.random\b
---

Keep `src/engine/` independent of the browser. TypeScript adapters pass the seeded stream to the Rust game. Use `args.prng` and `args.signal` in those adapters. Keep browser calls in `src/worker/`, `src/bridge/`, `src/lib/` or routes.

See `docs/adr/0002-rust-game.md`. Run `bun run check:engine` and `bun run lint` for TypeScript changes.
