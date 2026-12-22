# 1. Preserve board identity across releases

Accepted.

## Why

A daily link contains a type and UTC date. It carries neither the instance nor the generator version. A player with a save can already have an instance for that date. Changing random draws or tie breaks can split those players across boards.

## Decision

Preserve the serialized instance, solution, achieved band and first hint on the [reference inputs](../../tests/compat/replays.json). Keep seed derivation, UTF-16 code units, 32-bit arithmetic, shuffle order, solver traversal and retry rules reproducible. For deductions compare the generated solution with a uniqueness check capped at two. For constructions check validity, completion and score.

Test fallback separately. On a worker error or timeout, a usable version 4 bundle can supply a board of the same type nearest the requested band by achieved difficulty. A seed selects among tied entries in bundle order. This can give the same link a different board from live generation. A test that only finds a visible grid cannot distinguish those outcomes.

## Consequences

Keep a save's instance on resume. A new generator that changes the reference boards needs a compatibility decision for old links and a way to exercise both versions before replacing fixtures. The [release checks](../agents/release.md) also compare the complete bundle with the original bytes.
