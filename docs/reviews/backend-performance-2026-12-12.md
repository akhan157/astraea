# Backend performance review, 12 December 2026

The largest gains came from distributing small batches, reusing preparation on the same worker and removing telemetry serialization. The full command with changing inputs and history still spends most of its time computing. Across these fixtures the speedup depends on which work repeats.

## Overall results

Median elapsed milliseconds on Linux, Intel Core i9-14900K, Node 22.23.5, release WASM. A 2× speedup doubles throughput and halves elapsed time for the same work. Each row is independent.

| Workload | Original | First PR version | Final | Final vs original | Time saved |
| --- | ---: | ---: | ---: | ---: | ---: |
| Small aggregate command | 0.063 | 0.046 | 0.039 | 1.62× | 38% |
| Full 2.06 MB telemetry fixture | 74.810 | 46.870 | 33.315 | 2.25× | 55% |
| Calibrated full command with history, input changes | 112.483 | 83.291 | 68.036 | 1.65× | 40% |
| Calibrated full command with history, same input | 111.241 | 82.229 | 34.733 | 3.20× | 69% |
| 50 runs, fresh workers, fixed CPU set | 1599.661 | — | 349.816 | 4.57× | 78% |

The first four rows include a Node worker round trip and decoding into the public object graph. Worker startup and UI rendering are excluded. Each version uses its own instance on the same worker in rotating order. The first two rows use 10 warmups and 41 measurements. The two history rows use 4 warmups and 11 measurements. The changed-input case changes a field on every invocation. The repeated case retains the preparation in one worker. In production the pool may choose a different worker, producing a cache miss.

The batch row measures one wave of Node workers including startup, with a shared compiled module. The runner sends the same requests as the engine and compares the complete ordered run ledger. It excludes rendering, progress reporting and final UI statistics. Five trials per configuration ran on logical CPUs 16–31, a homogeneous subset of this machine. Absolute times vary materially with CPU assignment. The 13-worker case represents the policy for a browser reporting 32 logical CPUs. Lower-core devices use fewer workers.

## Where the time went

**Transport.** Replaying the same large result without recomputing it took 17.589 ms with object cloning, 6.852 ms forwarding JSON and 1.670 ms transferring packed doubles. With computation included, the final build took 56.126, 44.895 and 33.315 ms respectively. These are alternative transports for one command. Adding their gains to the full-command speedup would count the same work twice.

**Computation.** Direct WASM calls through the JSON ABI isolate solver and preparation changes from worker transfer. Each column uses 11 measured samples after three warmups. The benchmark checks decoded equality across builds on every iteration.

| Workload | Original | First PR | Reused solver buffers | Final |
| --- | ---: | ---: | ---: | ---: |
| Summary without calibrated preparation | 32.833 | 32.915 | 31.355 | 31.464 |
| Summary, changing inputs | 67.843 | 68.556 | 65.284 | 65.380 |
| Summary, same inputs | 67.042 | 67.479 | 64.180 | 31.865 |
| Full command after preview | 99.543 | 81.134 | 77.689 | 44.790 |
| Three-run chunks, changing ranges | 134.617 | 134.720 | 127.803 | 94.742 |

**Scheduling.** With the final binary, the 50-run median fell from 1501.235 ms at two workers to 560.196 ms at seven, 395.985 ms at ten and 349.816 ms at thirteen. The original two-worker time was 1599.661 ms. Most of this gain comes from parallelism. More workers also consume more memory. The pool creates workers lazily, reserves interactive capacity, and caps the total at 16. Cancellation tests cover a shared abort signal across 40 jobs with two workers running.

**Download size.** Raw WASM fell from 2,283,833 to 1,949,810 bytes (14.6%). The build immediately before packing static data was 2,327,338 bytes. The full unpacked database is tested against the original parser. These figures describe raw bytes, not compressed network traffic.

## Reproduction

Save release outputs from the following revisions using `node scripts/build-engine.mjs` in each revision. Copy `src/engine/astraea_engine.wasm` outside the checkout after each build. The current checkout must contain the final release build before running the commands below.

| File | Revision |
| --- | --- |
| original.wasm | 6950994 |
| first.wasm | fd8798e |
| scratch.wasm | 6fe68c9 |
| Final engine | 07dfbfb |

```sh
taskset -c 2,4 node scripts/bench-worker-replies.mjs original.wasm first.wasm
taskset -c 2 node scripts/bench-engine-stages.mjs original.wasm first.wasm scratch.wasm src/engine/astraea_engine.wasm
taskset -c 16-31 node scripts/bench-batch-scheduling.mjs 50 original.wasm
```

Use Node 22.18+ and adjust CPU affinity to the test host. These are local measurements, not guarantees for other machines. The browser acceptance suite exercises the production worker protocol. Browser frame time, desktop UI latency, memory pressure and battery use require separate measurements.

## Decisions and limits

- Keep one Rust/WASM implementation and one executable identity across web and desktop. Native desktop execution would need separate parity and distribution checks.
- Reuse only exact preparation inputs, one entry per WASM instance, with a 256 KiB key limit. No completed result, random seed, or partial run is cached.
- Preserve full baseline validation, numerical order and the existing reference tests. Ending the baseline early could hide later errors. Reusing a derivative across event transitions or relaxing rounding would need separate equivalence evidence.
- Retain the JSON interface for existing consumers. The packed worker path sends 26 doubles per telemetry sample and keeps optional history in JSON. Non-finite rows fall back to JSON to preserve null semantics.
