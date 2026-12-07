# M1 — equivalent trapezoid for freeform and elliptical fins (rows R2, R3)

**Change.** The calibrated adapter (`crates/astraea-core/src/aero_model.rs`)
no longer refuses freeform or elliptical fin sets. Each is replaced by the
trapezoid with the same span, area, mid-chord line length and isolated-fin CP
station (MAC leading edge + MAC/4). Elliptical fins are first sampled as a
64-point semi-ellipse outline. The run manifest's `axialDrag` line and the
support surface print one line per converted fin set with the trapezoid used.

**Why this and not MAC preservation.** A first version kept span, area, MAC
length and MAC station. On the Top Shot outline it missed the Barrowman fin
lift slope by 10.2 % (the mid-chord sweep changed), failing the 3 % component
tolerance; that version was discarded before any flight was run. A second
version keeping mid-chord length and MAC station has no real solution for the
Top Shot outline. The final version fixes the two quantities stability uses
(lift slope, fin CP) and leaves the root/tip split free.

**Component check (METRICS §2), `cargo test --lib equivalent_trapezoid`:**
Top Shot, Adventurer and Emerald Streak outlines (from the DOFPro ORKs) and a
64-point ellipse: CNα within 3 % and CP within 0.5 % of body length; a true
trapezoid round-trips exactly; ellipse area within 0.1 % of πcs/4. Pass.

**Flight benchmark (development, `pnpm benchmark:flight`):**

| Case | Status | Before | After | Δ|e| |
|---|---|---:|---:|---:|
| Top Shot E12 #1 | D | −2.5 % (legacy) | −4.3 % (calibrated) | +1.8 pp |
| Adventurer J510W | D | −4.9 % (legacy) | +5.9 % (calibrated) | +1.0 pp |
| G69N #1 | D | +34.2 % | +34.2 % | 0 |
| Cosmic Cargo | D | +24.6 % | +24.6 % | 0 |

Both moved cases stay ≤10 % and inside the 2 pp regression limit. The
change is a coverage change (the method now runs on these shapes); it does
not by itself improve apogee error. Emerald Streak is scored once ORK mass/CG
overrides import (row R5).

**Suites:** core 269 + adapter 8 tests pass; engine tests pass (the R44
cohort `validation` test now asserts the conversion instead of the refusal);
`vitest run` 206 files / 2,356 tests pass. Tests that asserted the old
refusal were rewritten to assert the conversion; the support-refusal test now
uses an unknown component.
