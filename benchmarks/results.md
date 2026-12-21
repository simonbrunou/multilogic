# Multilogic repair trials, 21 December 2026

All three versions passed every completed repair. These six problems did not distinguish the versions on correctness. The guided versions used more tokens on the median paired problem. Rust participants also spent more time in commands that included builds. The Rust worker returned matching puzzles faster on this machine.

## What changed

| Stage | Frozen commit | Participant environment |
| --- | --- | --- |
| A | `93ba9d0c31d3905bce881efbe3931b1dc2061be4` | Original TypeScript |
| B | `4ff5a25bda101f85b0f484d533d4313efbcbd63c` | Same production files, plus player contracts, task guidance, decisions, replay and checks |
| C | `42491a1e6553c4c14892ca0f50d6cfbb81c02589` | Rust game and Wasm, SvelteKit UI, updated guidance and checks |

B versus A measures the practices together. B also added public exercises and evaluator guidance, which the participant exports excluded. C versus B includes changes to architecture, build tooling, tests, documentation and some player fixes. It cannot isolate a language effect.

The [protocol](README.md) describes how to run a new comparison. We used one private fault per puzzle plus one control in TypeScript. Each stage had two blocks with independently shuffled task order. Six matched problems support six paired comparisons, even though 36 agents finished. Stages ran in implementation order. The developer knew the faults.

## Repairs

Each participant got one report, a fresh context and a private copy of the broken source. The tool interface allowed 16 shell submissions, 240 seconds per submission and up to 50,000 output bytes per submission. It provided no prebuilt game. Participants could edit, reproduce and test within this budget. They got no grader feedback during the attempt.

| Observation | A | B | C |
| --- | ---: | ---: | ---: |
| First completed submissions passing the common checks | 12/12 | 12/12 | 12/12 |
| Full visible suites passing on first grade | 12/12 | 12/12 | 12/12 |
| Visible unit tests per suite | 570 | 598 | 618 |
| Added tests passing on the other repair of the same problem | 45/45 | 44/44 | 44/44 |
| Pairs with identical production patches | 5/6 | 4/6 | 6/6 |
| Interrupted participants replaced | 0 | 0 | 2 |

- Before dispatch, 108 calibration runs produced the expected outcomes for broken, partial and complete repairs. Each stage passed the visible suite on its clean export and all six broken exports. A preliminary C export failed an original type-check scope test. We moved the benchmark under `tests/` and restored the original scope before freezing C.
- The common checks required the reported behavior, an unseen variant, a nearby control, 50 fixed unit tests, 17 Chromium component tests and 16 end-to-end tests. Grading copied only production edits onto a fresh seed. All 36 first grades kept all 570 original unit tests and the component and end-to-end tests by name. Both independent runs of the three private checks passed in each case.
- No completed attempt exhausted the budget, needed intervention, changed protected files or needed a repair retry. A server restart stopped two C participants before any production edits. Those participants completed eight commands and left one unfinished. The provider recorded 304,663 tokens, including 284,613 cached input tokens. We retained their records and restarted the same assignments in fresh copies. We resumed three incomplete grading jobs without repeating completed checks. The tables exclude the interrupted participants.
- Every participant showed a failure before editing production code. The automatic secondary check identified a failing assertion on the seed and a pass on the repair for 11, 12 and 11 submissions. Vitest reported some asynchronous expectations as `Error`. Counting those assertion messages consistently gave 12 in each stage. The primary grades did not change.
- In an exploratory comparison across versions, 134 of 144 pairings of an added test file with another repair passed. All ten failures repeated. Six relied on an older property missing in C. Four used an operation absent in A and B. We excluded these incompatible tests from behavioral comparisons. After restoring compatibility in the new app, all 133 participant tests and all 18 private checks passed together on `48cfd71`. That follow-up did not replace C's results.

## Resources

Medians per completed attempt. Command seconds include compilation and tests, exclude model time and can overlap other runs. Tokens are provider counters. We add uncached input and output once. No monetary cost was measured.

| Median | A | B | C |
| --- | ---: | ---: | ---: |
| Shell submissions | 7 | 7.5 | 7.5 |
| Command seconds | 3.30 | 3.93 | 41.65 |
| Shell output bytes | 37,427 | 45,289.5 | 56,444 |
| Cached input tokens | 276,425 | 310,695.5 | 313,459.5 |
| Uncached input plus output tokens | 17,921 | 19,448.5 | 21,941.5 |

For the paired calculation, first average the two attempts on each problem. Subtract the earlier stage's mean for the same problem. Take the median of those six differences. The last column gives the range of medians after leaving out each problem in turn.

| Difference | Submissions | Command seconds | Uncached input plus output | Leave-one-out token range |
| --- | ---: | ---: | ---: | ---: |
| B minus A | +0.50 | +0.61 | +1,215.50 | +1,187 to +1,244 |
| C minus B | −0.25 | +39.24 | +2,258.75 | +495.5 to +4,022 |

The control stayed in TypeScript, though its dependencies changed. Its mean command seconds were 3.67, 3.86 and 34.18. Even those C participants built Wasm. Across C, the 27 submissions containing `bun run wasm` took 497.31 of 556.47 command seconds. Some included other commands. Excluding the control, the paired token differences were +1,187 and +4,022. Excluding the two problems with interrupted C sessions, C minus B was still +2,258.75 tokens, while the submission difference became +1.

All B and C command records mention the player contract. None explicitly invoked the replay or packaged test commands. These problems often admitted the same small edit. Stage order, model caching, concurrent compilation and the small sample limit any conclusion about development speed.

### Development builds after the trials

The command logs prompted a separate local experiment with incremental Wasm compilation. We applied and reversed the [public exercises](../docs/agents/evaluation.md) in the order time, best, time. We alternated which profile built first. Across six source changes per profile, median Cargo build time was 16.05 seconds for release and 0.66 seconds for the incremental profile. Each focused check failed with the patch and passed after reversal.

The first build took 25.59 seconds for release and 28.34 seconds for the incremental profile. The uncompressed modules were 720,342 and 1,021,359 bytes. Use `bun run wasm:edit` for repeated local edits. Both profiles passed the 290-board comparison. No scored participant had this option.

## Generation

We compared the serialized instance, solution and achieved band on 290 inputs. Each type had ten UTC dates and twelve seeds in each of four bands. The original bundle of 60 boards also matched. Forcing worker failure selected a different instance from live generation on all 290 inputs. Fallback checks need their own expected boards.

| Local Chromium measurement | A | B | C |
| --- | ---: | ---: | ---: |
| Worker replies matching the reference | 870/870 | 870/870 | 870/870 |
| Timeouts | 0 | 0 | 0 |
| Median milliseconds | 19.00 | 18.85 | 8.40 |
| 95th percentile milliseconds | 207.5 | 208.1 | 85.3 |

To repeat, build each commit with its own locked dependencies and production scripts. Use [release verification](../docs/agents/release.md) in the current revision. Pass the three package roots to `bun run bench:workers --matrix` in orders ABC, BCA and CAB. Each root needs its own `build/` and `serve.js`. The matrix command added after the trial verifies the same 290 inputs against the original digest.

The timing runs used a fresh Chromium context per package per round, blocked service workers, one initial game and a new worker per input. We timed construction through the first final response. Take the median of the three times per input, then the median and nearest-rank 95th percentile across those 290 values. These local measurements exclude initial page load, rendering and production network conditions. They describe the frozen versions, before later download and save changes.

## Reproduction limits

We used GPT-6.3 Astra with persistent reasoning, Bun 1.4.4, Node 26.13.0, Rust 1.99.0 and Chromium 161.0.8219.4 on Linux. All stages retained the same `bun.lock` and `flake.lock`. The development shell's Bun patch level trailed the production pin of 1.4.5.

Bubblewrap isolated each command's files, processes and network. The outer agent restriction depended on instructions. We matched 264 shell submissions to the interface. All 36 launches used fresh contexts and the intended task files. No interventions appeared in the records. Provider records hid the outer prompt text, so we could not verify its equality.

The protocol called for excluding local agent integrations. All three exports retained `.mcp.json`. No recorded command invoked it. The [export instructions](../docs/agents/evaluation.md) now exclude it. A and B retained different file modification times for the broken source. We found no common timestamp inspection commands. C normalized the input times.

The private archive contains the allocation, input manifests, grader, patches, command logs, counters, interruptions and first and repeated results. Its SHA-256 is `b38abcfc2714785a4af523c25ecf7fe3a97a769427f6d969925a068f315a0e67`. The digest identifies that local record. It provides no public timestamp or access to the private tasks.
