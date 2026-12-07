# C3 / R7: supersonic CA against SU2 Euler + friction (2026-12-04)

These are the runs from the frozen record RUN-RECORD-C3-su2-supersonic-ca.md
(commit 590e17a). Every condition followed that record and nothing was
changed after a result was seen. Runs used 16 threads, with no rocketry
programme job active.

- Case files are in `~/rocketry-data/cfd-c3/`, outside git:
  - `mesh.py`, SHA-256 `31f62265…`;
  - `base.cfg`, SHA-256 `860f93a8…`;
  - `friction.py`, `post.py` and `result.txt`.
- Meshes: 179 k tetrahedra at h = 4 mm and 463 k at h = 2.67 mm.
- Every run reached 2000 iterations with a CFx spread under 0.1 % over the last 300.

| M | CA_pressure, 4 mm | CA_pressure, 2.67 mm | Friction add-on | CA_CFD | Astraea | Error |
|---|---|---|---|---|---|---|
| 1.5 | 0.1628 | 0.1889 | 0.1900 | 0.379 | 0.410 | +8.3 % |
| 2.3 | 0.1112 | 0.1235 | 0.1603 | 0.284 | 0.310 | +9.1 % |
| 2.96 | 0.0907 | 0.0986 | 0.1382 | 0.237 | 0.262 | +10.7 % |
| 3.96 | 0.0721 | 0.0776 | 0.1115 | 0.189 | 0.209 | +10.6 % |

CA_CFD is the 2.67 mm pressure CA plus the friction add-on.

**MAE 9.7 % (bar 15 %): PASS.** Row R7's last open check is now closed.

## Mesh uncertainty

The pressure CA has not converged with mesh refinement. Going from 4 mm to
2.67 mm raised it by 2.9–6.9 % of total CA. If the trend continues, finer
meshes would raise CA_CFD and shrink the gap. The pass therefore does not
rest on the coarse mesh.

## Where Astraea is high

At M 1.5 the calibrated method's base-free CA breaks down as follows:

- body friction 0.173;
- nose wave 0.049;
- fins 0.188, made up of friction and pressure 0.051, interference 0.033 + 0.046, and the supersonic "extra" term 0.058.

CFD's whole pressure drag, nose and boattail included, is 0.189, so the
excess sits in the supersonic fin terms. That fits Qu8k and Proteus 6 flying
12 % low at Mach 3.4. Nothing is tuned to this: one CFD body is not enough
to justify a method change.
