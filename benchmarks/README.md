# Private repair trials

Use the [public exercises](../docs/agents/evaluation.md) to check setup. Keep scored reports, patches, checks, solutions and run records outside this repository.

See the [three-stage results](results.md) for the frozen revisions, aggregate outcomes and limits of the comparison.

## Freeze the comparison

1. Record the question, primary outcome, revision and tree, lock and export digests, runtime and browser versions, participant model, tools, budget, retry policy and randomized allocation before dispatch. Match tasks across versions. Record any unavoidable order effects.
2. Write a new player report. Check existing tests, examples and old plans for answers. Use an unseen variant and a related case that must still work. Agree on an observable interface shared by all versions.
3. Save a complete version, a broken one and a plausible partial repair. Repeat each check on each version. Require the matrix below with the intended assertion failures. Retain the logs. Reject unstable setups and failures to collect or compile.
4. Verify the untouched suite and record test identities. Use the same regression set for every participant. Run each version's additional checks separately. If a visible test reveals the answer, replace the problem.

| Version | Report | Unseen variant | Related control |
| --- | --- | --- | --- |
| Broken | Fail | Fail | Pass |
| Partial | Pass | Fail | Pass |
| Complete | Pass | Pass | Pass |

## Run one attempt

Use the export exclusions in [evaluation](../docs/agents/evaluation.md). Give a fresh agent the report, common instructions and one writable copy of the broken version. Normalize file times so the edits are harder to identify by metadata. Mount only that copy, the toolchain and clean dependency caches. Restrict processes, network, history and access to sibling runs. Give each browser run a fresh profile and isolated server. Record any access outside the interface.

Keep the grader separate. Save each launch and model setting, supplied task, original command results, resource counters, budget exhaustion and any intervention. Mark any inaccessible fields as unknown. Archive the dependency digests, calibration logs and scoring scripts with the evidence. Count a second submission as a retry. Preserve the first result and distinguish a setup failure from a failed repair.

## Grade

1. Compare every tracked input with the seed. Reject changes to protected files. Apply only permitted production edits to a clean copy. Rebuild generated artifacts.
2. Run the common suite and the independent checks. Record first results separately from unchanged reruns. Keep a flaky check visible. Report any missing or renamed tests.
3. Run new participant tests on the broken version and the repair. Inspect assertion failures, including rejected promises. After locking primary grades run each participant's tests against the other independent repairs. Record disagreements separately.
4. Pair by task before comparing conditions. Report success counts, interventions, resource use and sensitivity to leaving out one task. Separate controls in unchanged code. State what changed together, any ceiling on correctness and what the sample cannot establish.
