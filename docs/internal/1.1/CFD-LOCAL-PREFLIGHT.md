# Local CFD feasibility, 2026-12-12

**Decision:** Local CPU runs are feasible for small generic verification cases. The
current pilot fails a physical sanity check. Do not extrapolate its timings to
larger grids or use its coefficients as reference data.

## What another sweep could establish

- The [qualification report](CFD-QUALIFICATION-REPORT.md) already covers nested
  channel and axisymmetric bumps, comparison with other solvers and experiment,
  and CPU scaling (5.79× at eight threads on the larger bump). Repeat these
  benchmarks for a solver change or regression. Repeating identical points adds
  no independent observations. The [earlier pilot](../collegiate-1.0/RESULTS-R6-pilot.md)
  hit the cap on all eight fine cases. Those runs cannot stand in for converged data.
- [Phase 2](CFD-PHASE2-BENCHMARK-REPORT.md) already includes a three-grid check
  and a seven-point tunnel comparison. [Matrix A](CFD-MATRIX-A-SURROGATE-REPORT.md)
  reports 58 medium cases across six geometries and one fine check. That check
  cannot establish discretization error throughout the matrix. Held-out simulation
  error measures agreement with the simulator. Physical accuracy still needs
  independent measurements with matching conditions and uncertainty bounds.
- The [L2/L3 review](../accuracy-research/coverage-10pct/RESULTS-L2-L3-leads-exhausted.md)
  closed both leads under its acceptance criteria. [C3](../accuracy-research/coverage-10pct/RESULTS-C3-su2-supersonic-ca.md)
  explicitly limits inference from one case. [S2](../accuracy-research/coverage-10pct/RESULTS-S2-supersonic-flight-gap.md)
  illustrates why model agreement cannot resolve unknown atmospheric inputs.
  CFD cannot recover missing observations, certify imported inputs, identify
  a unique cause of aggregate error or increase the independent validation sample.
- A useful remaining numerical question is whether the generic cylinder force
  approaches zero under independent grid and outer-boundary refinement. Check
  normalization and surface integration first. For physical validation, define
  the observable, independent dataset and tolerances before running a sweep.

## Workstation and backend evidence

Linux x86-64, i9-14900K, 24 physical cores, 32 logical CPUs visible, 31 GiB
RAM total. The published 8.5.0 temporary install was absent. A local standalone
SU2 8.6.0 Harrier executable outside PATH was available. Its SHA-256 was
`118b4262d2295d4975e0c51d69938179ec4f277cdfd1564a1c1200c916b59497`.
Reproducing the older studies requires their pinned executable and external
meshes/reference data. No such reproduction was attempted.

`SU2_CFD --help` offered OpenMP threads per rank. The static ELF contained
`GOMP_parallel` and `omp_get_num_threads`. The runtime printed its OpenMP
environment and a two-thread probe showed two OS threads in `ps`. No
`mpirun` or `mpiexec` was on PATH. MPI scaling remains untested and would
require an MPI-enabled build and compatible launcher.

PCI enumeration showed Intel UHD 770 and AMD Navi 23. No /dev/dri or NVIDIA
device nodes were exposed in the sandbox. Neither the CLI nor the repository
runner exposed a GPU selection and the binary symbol table showed no
`cudaLaunchKernel`, `hipLaunchKernel` or `clEnqueueNDRangeKernel`. There is
no demonstrated GPU path for this build. A device-visible environment and a
verified compatible solver backend would be prerequisites. No GPU run was made.

## Reproduce the CPU preflight

From the repository root with Python 3.9+ and an executable SU2_CFD, set
`SU2_BIN` to its absolute path. Only the Python standard library is needed.

```sh
python3 -m unittest discover -s scripts/cfd-qual -p test_cylinder_pilot.py
out=$(mktemp -d)
for t in 1 2 4; do
  python3 scripts/cfd-qual/cylinder_pilot.py --solver "$SU2_BIN" --threads "$t" "$out/$t" || break
done
```

Each invocation creates a fresh directory with mesh, config, log, solver
outputs and a JSON summary with input hashes. The existing `run_matrix_a.py`
already retries and skips accepted cases for its own dataset. This standalone
test avoids that dataset and rejects reused directories. A failed process,
timeout (30 s), missing or malformed required history, or missed density target
returns nonzero. Inspect the log for backend details.

Steady Euler, Mach 0.2, unit cylinder, outer radius 20, 64 × 24 quads,
1,000 iteration cap. Single sequential samples on a shared workstation,
including subprocess startup and history parsing. Iteration counts include row 0.

| Requested threads | Wall s | Iterations | Final log10 density RMS | Last 50 CD span |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 2.1734 | 622 | −8.001578 | 5.41e−9 |
| 2 | 1.2722 | 622 | −8.001553 | 5.45e−9 |
| 4 | 0.7173 | 622 | −8.001514 | 5.43e−9 |

All three exited zero and met the −8 target. All returned CD ≈ −0.07043,
inconsistent with the zero-drag expectation for smooth symmetric inviscid
flow. A stable force and small iterative residual do not bound spatial or
boundary error. The cause remains unresolved. This is a solver execution test
only. Two preliminary two-thread setup probes also completed on this same
generic case and are excluded from the table. No cloud resources were used.

## Interpreting new runs

The pilot now exits unsuccessfully with `status=negative_drag` when final
drag is negative, even if `density_target_met` is true. The timings above
predate this check. A successful exit only establishes that the execution
checks passed. Physical accuracy still requires an independent reference.
Keep GPU and distributed sweeps on hold until a reference case is reproducible.
