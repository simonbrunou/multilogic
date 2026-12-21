# 2. Run the same Rust game natively and in the browser

Accepted.

## Why

Multilogic has five puzzle types, two play modes and separate pages for settings, progress and statistics. Its grids rely on native buttons, focus, translations and responsive CSS. We want to test rules and saved games without starting a browser, while keeping these interactions intact.

## Decision

- Put generation, solving, rating, hints, validation, move history, keyboard movement and save decisions in `crates/game`. Give the game the seed, date or elapsed time it needs. Keep [board identity](0001-board-identity.md) independent of the host.
- Keep SvelteKit for routes, rendering, focus, translations and browser events. `src/lib/play/session.svelte.ts` connects a route to a game and a storage slot. `src/lib/storage.ts` reads the latest save, asks Rust whether to write it and uses Web Locks when available.
- A second tab can finish before the first tab receives a storage event. For an unfinished, unrecorded game, `src/lib/play/live-clock.ts` puts the slot, requested band, instance and start time in the name of a shared Web Lock. A tab resuming that board can read an earlier start time before accepting input. It applies the longer time on an edit. Keep the earlier start available to returning tabs when a timer advances or a competing edit cancels a win. Closing the game or receiving `pagehide` releases this lock.
- Ordinary clock ticks only update the display. If the browser clock moves backwards, the start time alone can understate the time already shown. Include that value in the pending move or request a guarded clock update if the move writes nothing.
- The save lock orders writes. Firefox and WebKit can grant the lock before another tab sees the previous write in localStorage. Keep the writer's lock through a posted message. In WebKit tests this alone still lost moves. For each changed slot or statistics key, `src/lib/save-lock.ts` requests a temporary shared lock named for the key and the value it replaced. A missing value differs from the string `null`.
- The next writer checks its current values by requesting those names exclusively with `ifAvailable`. This works even when the browser denies listing locks. While a value is marked as replaced, wait for a storage event and check again. A 500 ms fallback timer covers direct writes by an older client. Read saved data only from localStorage. Keep the version 3 format during upgrades and rollback.
- Keep separate markers for consecutive edits so a tab that missed several can recognize an intermediate value. Undo can restore exactly the bytes an earlier edit replaced. Revoke the temporary marker for the restored value before releasing the save lock. A marker also expires on a one-second timer, on `pagehide` or when a storage event shows the replaced value again.
- Track the newest edit requested, applied and returned in each open slot. A pending write can include a clock correction until it runs. The editor waits for its newest result before following storage events. It reads the slot again after that result, even on success. A delayed older result must not block that read.
- After a rejected edit, compare the visible position with the latest save for that board. Undo in another tab can restore the position we saw before editing. If the editor cannot reread the slot, use the stored position returned by the save decision. A new daily can remove a solved slot before this read.
- If a competing move cancels a finish, restore unfinished play and include time spent waiting for the decision on an unrecorded game. If both players finished, show the saved time and hint count. Undo after a recorded win leaves its time stopped.
- Finish a queued save on `pagehide` so a reload can restore it. That last write, older clients that write directly and browsers without Web Locks cannot serialize simultaneous writes across tabs.
- Load one hashed Wasm asset in two places. The page needs synchronous edits. The home and daily lists read slot keys and versioned progress via `src/lib/game-slots.ts` so their first render can proceed without Wasm. The service worker still caches the module for offline play. A separate worker runs generation to keep input responsive. Register its listener before loading Wasm. On navigation the page can terminate the worker. A cancel message cannot interrupt synchronous Rust already running in it.
- Keep the existing worker messages and TypeScript entry points for the UI, bundle builder and compatibility tests. `src/bridge/bind.ts` sends JSON to `dispatch` in `lib.rs`. The native `replay` binary accepts the same requests, one JSON object per line. Each Wasm instance has its own byte buffer. Copy the response before the next call.

## Consequences

If the browser cannot list locks, a tab can still follow saved moves and elapsed time. It can miss time that another tab has yet to save. Denied requests, expired markers, tab exit and storage delays beyond the wait can leave a writer with an older value. Exercise competing edits and wins in Chromium, Firefox and WebKit with `tests/release/save-visibility.spec.ts` and `tests/release/shared-clock.spec.ts`. Use the accepted time in the banner and Share. Statistics keep the win count, total and best time for the group. They hold no list of past times.

Rust changes need a Wasm rebuild. The browser now downloads a compiled module and copies a game state on edits. Keep the history bounded and compare first loads and real worker replies when changing that boundary. Vitest coverage measures the selected TypeScript files. Use native tests for the Rust implementation and [packaged tests](../agents/release.md) for loading, caching and persistence.
