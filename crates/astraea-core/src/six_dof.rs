//! 6-DOF trajectory kernel — Rust port of the TS oracle
//! (`src/sim/sixDofSimulator.ts` + `src/dynamics/{loads,rigidBody,events}.ts`).
//!
//! Faithful port strategy: the rigid-body math (quaternion, rotation,
//! DP5(4) adaptive integrator with dense output), the event FSM
//! (`detect_events`, `event_crossed_at_root`, `select_next_candidate`,
//! `selected_prereqs_met`, `clamp_rail_base_contact`), the rail-constraint
//! policy, the ISA atmosphere, wind shear, motor interpolation/depletion,
//! and the full `compute_flight_loads` force/moment/validity assembly are
//! implemented inline. Component inertia and rate moments diverge from the
//! original TS model as of 2.1.
//!
//! Documented simplifications (coarse-grained API, no per-step IPC):
//! * `Vehicle` carries **precomputed** geometry/aerodynamics (dry mass, CG,
//!   Barrowman normal-slope split, drag tables). The TS `prepareVehicle`
//!   pipeline (mass rollup, Barrowman stability, transonic curve generation)
//!   is NOT re-implemented; the parity tests embed the oracle-extracted
//!   tables for the Estes Alpha fixture, so the comparison is exact for the
//!   anchored vehicle. Tolerance contribution: zero by construction for the
//!   anchor; other vehicles must supply consistent tables.
//! * Telemetry is recorded opt-in (`SixDofOptions::record_telemetry`, default
//!   off, no wire field) at the same macro-step instants as the TS oracle and
//!   returned as the FULL series on `SimulationResult::telemetry`; the Tauri
//!   shell decimates it to one bounded display series for IPC
//!   (`crate::telemetry::decimate_telemetry`). Metrics, events, and landing
//!   state are unchanged. Tolerance contribution: none — telemetry is display
//!   rounding of the same committed states.
//! * The run manifest is a fixed set of descriptive strings matching the TS
//!   manifest. Tolerance contribution: none (metadata only).
//!
//! Verified parity: zero-wind vertical Estes Alpha / C6 flight matches the TS
//! oracle apogee within 0.5% relative and landing drift within 5 m absolute
//! (both far inside the band; actual agreement is much tighter — see tests).

pub use crate::telemetry::TelemetryPoint;
use crate::telemetry::{js_to_fixed, BodyRates};
use std::f64::consts::PI;

pub(crate) const G0: f64 = 9.80665;

/// Declared launch-rail elevation domain, degrees from horizontal. The
/// trajectory kernel rejects values outside it; the Monte Carlo sampler folds
/// into the same bounds, so the two definitions cannot drift.
pub const RAIL_ELEVATION_MIN_DEG: f64 = 70.0;
pub const RAIL_ELEVATION_MAX_DEG: f64 = 90.0;

/// Incidence stops being a validity input once aerodynamics are negligible
/// (mirror of TS `AERO_NEGLIGIBLE_WEIGHT_FRACTION`): when the largest possible
/// aero force q·S·(|CNα| + |CD|) is below this fraction of weight, the
/// incidence envelope and the tail-first check do not degrade load validity.
/// Forces and moments are computed exactly as before.
/// Threshold evidence is recorded beside the TS constant in `src/dynamics/loads.ts`.
pub const AERO_NEGLIGIBLE_WEIGHT_FRACTION: f64 = 0.1;

/// Longest total time a free flight may spend at 15-30 deg incidence and still
/// be vouched for (`validity` PASS). Ordinary crosswind puts a rocket there for
/// a few hundredths of a second as it leaves the rail.
///
/// Evidence (2026-12-24, three bundled examples, 0-12 m/s wind, 0.7-6 m rails):
/// making the side force above 15 deg 50 % weaker or stronger moved apogee by at
/// most 4.0 %, drift by 9.8 %, peak speed by 0.6 % and descent rate by 0.0 % in
/// every run inside this limit. See `docs/internal/2.4-validation/brief-incidence.md`.
/// The excursion is still reported (`off_nominal_excursion`,
/// `envelope_excursion`); longer, steeper or other-cause excursions stay UNKNOWN.
pub const BRIEF_INCIDENCE_LIMIT_S: f64 = 0.3;

// ---------------------------------------------------------------------------
// Small math types
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Vec3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

impl Vec3 {
    pub fn zero() -> Self {
        Self { x: 0.0, y: 0.0, z: 0.0 }
    }
    fn dot(&self, o: &Vec3) -> f64 {
        self.x * o.x + self.y * o.y + self.z * o.z
    }
    fn norm(&self) -> f64 {
        (self.x * self.x + self.y * self.y + self.z * self.z).sqrt()
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quat {
    pub w: f64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RigidState {
    pub r: Vec3, // position, navigation frame ENU (m)
    pub v: Vec3, // velocity, navigation frame (m/s)
    pub q: Quat, // attitude body -> navigation
    pub w: Vec3, // body rate {x:pitch, y:roll, z:yaw} (rad/s)
}

/// Active-model validity reported by the loads assembly.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StageValidity {
    Valid,
    Extrapolated,
    Unsupported,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Loads {
    pub force_n: Vec3,
    pub moment_b: Vec3,
    pub inertia_b: Vec3, // {pitch, roll, yaw}
    pub inertia_dot_b: Vec3,
    pub mass: f64,
    pub validity: StageValidity,
}

// --- quaternion / rotation kernel (mirrors rigidBody.ts) ---

pub fn normalize_quaternion(q: &Quat) -> Quat {
    let len = (q.w * q.w + q.x * q.x + q.y * q.y + q.z * q.z).sqrt();
    if len < 1e-9 || !len.is_finite() {
        panic!("strict rigid-body kernel: degenerate quaternion (|q| ~ 0 or nonfinite); refusing to fabricate an attitude");
    }
    let inv = 1.0 / len;
    Quat { w: q.w * inv, x: q.x * inv, y: q.y * inv, z: q.z * inv }
}

fn add_vec(a: &Vec3, b: &Vec3, h: f64) -> Vec3 {
    Vec3 { x: a.x + b.x * h, y: a.y + b.y * h, z: a.z + b.z * h }
}

fn add_quat(q: &Quat, dq: &Quat, h: f64) -> Quat {
    normalize_quaternion(&Quat {
        w: q.w + dq.w * h,
        x: q.x + dq.x * h,
        y: q.y + dq.y * h,
        z: q.z + dq.z * h,
    })
}

fn quaternion_derivative(q: &Quat, w: &Vec3) -> Quat {
    let wx = w.x * 0.5;
    let wy = w.y * 0.5;
    let wz = w.z * 0.5;
    Quat {
        w: -q.x * wx - q.y * wy - q.z * wz,
        x: q.w * wx + q.y * wz - q.z * wy,
        y: q.w * wy - q.x * wz + q.z * wx,
        z: q.w * wz + q.x * wy - q.y * wx,
    }
}

fn angular_acceleration(w: &Vec3, moment_b: &Vec3, inertia_b: &Vec3, inertia_dot_b: &Vec3) -> Vec3 {
    let ix = inertia_b.x;
    let iy = inertia_b.y;
    let iz = inertia_b.z;
    Vec3 {
        x: (moment_b.x - inertia_dot_b.x * w.x - ((iz - iy) * w.y * w.z)) / ix,
        y: (moment_b.y - inertia_dot_b.y * w.y - ((ix - iz) * w.x * w.z)) / iy,
        z: (moment_b.z - inertia_dot_b.z * w.z - ((iy - ix) * w.x * w.y)) / iz,
    }
}

pub fn quaternion_to_matrix(q: &Quat) -> [[f64; 3]; 3] {
    let (w, x, y, z) = (q.w, q.x, q.y, q.z);
    [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)],
        [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)],
        [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)],
    ]
}

pub fn rotate_body_to_world(r: &[[f64; 3]; 3], v: &Vec3) -> Vec3 {
    Vec3 {
        x: r[0][0] * v.x + r[0][1] * v.y + r[0][2] * v.z,
        y: r[1][0] * v.x + r[1][1] * v.y + r[1][2] * v.z,
        z: r[2][0] * v.x + r[2][1] * v.y + r[2][2] * v.z,
    }
}

pub fn rotate_world_to_body(r: &[[f64; 3]; 3], v: &Vec3) -> Vec3 {
    Vec3 {
        x: r[0][0] * v.x + r[1][0] * v.y + r[2][0] * v.z,
        y: r[0][1] * v.x + r[1][1] * v.y + r[2][1] * v.z,
        z: r[0][2] * v.x + r[1][2] * v.y + r[2][2] * v.z,
    }
}

/// Body-rate adapter: sim {p:roll, q:pitch, r:yaw} -> kernel {x:pitch,y:roll,z:yaw}.
pub fn sim_omega_to_kernel(p: f64, q: f64, r: f64) -> Vec3 {
    Vec3 { x: q, y: p, z: r }
}
pub fn kernel_omega_to_sim(w: &Vec3) -> (f64, f64, f64) {
    (w.y, w.x, w.z)
}

/// Split-gauge threshold for the presentation extraction: both `atan2` pairs
/// have magnitude `|cos pitch|`, so inside this band the roll/yaw split is a
/// gauge (gimbal lock). It is a roundoff-level branch (~5.7e-7 deg from
/// vertical), not a display tolerance.
const EULER_LOCK_COS_EPS: f64 = 1e-8;

/// Attitude quaternion to presentation Euler angles (degrees). Mirrors TS.
///
/// Convention: `R_NB = Rz(yaw) * Rx(pitch) * Ry(roll)` (intrinsic
/// yaw -> pitch -> roll; equivalently fixed-axis Ry, Rx, Rz). `pitch` is the
/// nose elevation, `roll` the right-handed spin about the longitudinal +Y, and
/// `yaw` the right-handed rotation about +Z (a launch azimuth `a` reads
/// `yaw = -a`).
///
/// `q` and `-q` return the same angles. At `|pitch| = 90` the roll/yaw split is
/// indeterminate: the function fixes the gauge `roll = 0`, snaps `pitch` to
/// +/-90 and puts the combined z-rotation in `yaw`, so the triple still
/// reconstructs `R` instead of returning an `atan2(0, 0)` representative. The
/// triple is non-authoritative presentation data; `q` remains canonical.
pub fn quaternion_to_euler_deg(q: &Quat) -> (f64, f64, f64) {
    let (w, x, y, z) = (q.w, q.x, q.y, q.z);
    let sin_pitch = 2.0 * (w * x + y * z);
    let sin_roll = 2.0 * (w * y - z * x);
    let cos_pair = sin_roll.hypot(1.0 - 2.0 * (x * x + y * y));
    let (pitch, roll, yaw) = if cos_pair <= EULER_LOCK_COS_EPS {
        let sign = if sin_pitch < 0.0 { -1.0 } else { 1.0 };
        (sign * (PI / 2.0), 0.0,
         sign * (2.0 * (w * y + z * x)).atan2(1.0 - 2.0 * (y * y + z * z)))
    } else {
        let pitch = if sin_pitch.abs() >= 1.0 {
            sin_pitch.signum() * (PI / 2.0)
        } else {
            sin_pitch.asin()
        };
        (pitch,
         sin_roll.atan2(1.0 - 2.0 * (x * x + y * y)),
         (2.0 * (w * z - x * y)).atan2(1.0 - 2.0 * (x * x + z * z)))
    };
    let d = 180.0 / PI;
    (pitch * d, roll * d, yaw * d)
}

// ---------------------------------------------------------------------------
// Adaptive DP5(4) integrator (mirrors rigidBody.ts integrateRigidAdaptive)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug)]
pub struct AdaptiveTolerances {
    pub r: f64,
    pub v: f64,
    pub q: f64,
    pub w: f64,
}

/// Strict two-choice absolute-state-tolerance policy for native candidate
/// diagnostic controls. Literal mapping lives here and nowhere else; this is
/// not a generic tolerance API and the literals are not derived budgets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AbsoluteTolerancePolicy {
    /// The inherited production values (r1e-3, v1e-2, q1e-5, w1e-3).
    Inherited,
    /// Hundredth-scale diagnostic literals (r1e-5, v1e-4, q1e-7, w1e-5).
    Hundredth,
}

impl AbsoluteTolerancePolicy {
    pub fn tolerances(self) -> AdaptiveTolerances {
        match self {
            Self::Inherited => AdaptiveTolerances { r: 1e-3, v: 1e-2, q: 1e-5, w: 1e-3 },
            Self::Hundredth => AdaptiveTolerances { r: 1e-5, v: 1e-4, q: 1e-7, w: 1e-5 },
        }
    }
}

/// Candidate-only diagnostic controls accepted at the native candidate DTO.
/// Ordinary and legacy callers never construct this and keep inherited behavior.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CandidateDiagnosticControls {
    pub tolerance_policy: AbsoluteTolerancePolicy,
    pub split_at_thrust_knots: bool,
}

/// Mechanism evidence for one bounded candidate run. Bookkeeping only: it never
/// changes integration, and it is reported outside the compared candidate report.
#[derive(Clone, Debug, Default)]
pub struct MechanismEvidence {
    /// Exact sorted unique cut list actually applied (thrust knots + burnout).
    pub cut_knots: Vec<f64>,
    /// `(trial start, knot time)` for no-split trials whose span strictly contained a knot.
    pub straddled: Vec<(f64, f64)>,
    /// `(trial start, knot time)` for split trials clipped to land exactly on a knot.
    pub clipped: Vec<(f64, f64)>,
    /// `(trial start, proposed end)` for every trial attempt starting in [0.18, 0.25] s.
    pub step_window: Vec<(f64, f64)>,
    /// Accepted adaptive steps across every integration call in the driver.
    pub accepted_steps: u64,
    /// Rejected adaptive trials across every integration call in the driver.
    pub rejected_steps: u64,
}

impl MechanismEvidence {
    pub fn adaptive_trials(&self) -> u64 {
        self.accepted_steps + self.rejected_steps
    }
}

/// Exact sorted unique time-tabulated thrust breakpoints plus burnout.
///
/// `validate_motor_spec` rejects unsorted/duplicate/non-finite curves before
/// the driver can call this, but the normalization is kept explicit and
/// deterministic so a direct caller (or a future validated table) gets the
/// same cut list on every platform: finite values only, `total_cmp` order,
/// bitwise dedup, and burnout exactly once. An empty or one-point curve still
/// yields the burnout boundary rather than panicking.
pub(crate) fn thrust_cut_times(motor: &MotorSpec) -> Vec<f64> {
    let mut cut_knots: Vec<f64> = motor.thrust_curve.iter().map(|p| p.time)
        .chain(std::iter::once(motor.burn_time))
        .filter(|t| t.is_finite())
        .collect();
    cut_knots.sort_by(f64::total_cmp);
    cut_knots.dedup_by(|a, b| a.to_bits() == b.to_bits());
    cut_knots
}

pub(crate) struct AdaptiveDiagnostics {
    pub tolerance_policy: AbsoluteTolerancePolicy,
    pub split_at_thrust_knots: bool,
    /// Sorted unique exact f64 candidates: validated motor thrust-curve times plus burnout.
    pub cut_knots: Vec<f64>,
    pub mechanism: MechanismEvidence,
}

impl AdaptiveDiagnostics {
    pub(crate) fn for_motor(motor: &MotorSpec, controls: Option<CandidateDiagnosticControls>) -> Self {
        let cut_knots = thrust_cut_times(motor);
        let cut_knots_for_report = cut_knots.clone();
        Self {
            tolerance_policy: controls.map(|c| c.tolerance_policy).unwrap_or(AbsoluteTolerancePolicy::Inherited),
            // Absent controls now select the production default (split on).
            split_at_thrust_knots: controls.map(|c| c.split_at_thrust_knots).unwrap_or(true),
            cut_knots,
            mechanism: MechanismEvidence { cut_knots: cut_knots_for_report, ..Default::default() },
        }
    }
}

#[derive(Clone, Copy, Debug)]
struct StateDerivative {
    dr: Vec3,
    dv: Vec3,
    dq: Quat,
    dw: Vec3,
}

#[derive(Clone, Debug)]
struct AdaptiveDenseStep {
    t0: f64,
    t1: f64,
    y0: RigidState,
    f0: StateDerivative,
    y1: RigidState,
    f1: StateDerivative,
}

#[derive(Debug)]
struct AdaptiveResult {
    state: RigidState,
    dense: Vec<AdaptiveDenseStep>,
    committed_validity: Vec<StageValidity>,
}

const MAX_ADAPT_CONSECUTIVE_REJECTIONS: u32 = 500;
const MAX_ADAPT_TRIALS: u32 = 5_000;
#[cfg(feature = "e1-test-hooks")]
static TEST_MAX_ADAPT_TRIALS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(MAX_ADAPT_TRIALS);
/// Test-only injection; not compiled into ordinary engine builds.
#[cfg(feature = "e1-test-hooks")]
#[doc(hidden)]
pub fn e1_test_set_trial_limit(limit: u32) {
    TEST_MAX_ADAPT_TRIALS.store(limit, std::sync::atomic::Ordering::SeqCst);
}
#[cfg(feature = "e1-test-hooks")]
fn adaptive_trial_limit() -> u32 { TEST_MAX_ADAPT_TRIALS.load(std::sync::atomic::Ordering::SeqCst) }
#[cfg(not(feature = "e1-test-hooks"))]
fn adaptive_trial_limit() -> u32 { MAX_ADAPT_TRIALS }

/// Reported driver limits; values are the historical literals, named only so the
/// diagnostic sidecar can report the actual applied settings.
pub const MAX_ADAPTIVE_STEP_CAP_S: f64 = 0.05;
pub const INITIAL_ADAPTIVE_STEP_CAP_S: f64 = 0.005;
/// Bisection width for localized event times. This is a numerical root width,
/// not an acceptance budget; the reported root is the bracket midpoint.
pub const EVENT_ROOT_WIDTH_S: f64 = 1e-7;

const A_DP: [f64; 7] = [0.0, 1.0 / 5.0, 3.0 / 10.0, 4.0 / 5.0, 8.0 / 9.0, 1.0, 1.0];
const B_DP_0: &[f64] = &[];
const B_DP_1: &[f64] = &[1.0 / 5.0];
const B_DP_2: &[f64] = &[3.0 / 40.0, 9.0 / 40.0];
const B_DP_3: &[f64] = &[44.0 / 45.0, -56.0 / 15.0, 32.0 / 9.0];
const B_DP_4: &[f64] = &[19372.0 / 6561.0, -25360.0 / 2187.0, 64448.0 / 6561.0, -212.0 / 729.0];
const B_DP_5: &[f64] = &[9017.0 / 3168.0, -355.0 / 33.0, 46732.0 / 5247.0, 49.0 / 176.0, -5103.0 / 18656.0];
const B_DP_6: &[f64] = &[35.0 / 384.0, 0.0, 500.0 / 1113.0, 125.0 / 192.0, -2187.0 / 6784.0, 11.0 / 84.0];
const C5_DP: [f64; 7] = [35.0 / 384.0, 0.0, 500.0 / 1113.0, 125.0 / 192.0, -2187.0 / 6784.0, 11.0 / 84.0, 0.0];
const C4_DP: [f64; 7] =
    [5179.0 / 57600.0, 0.0, 7571.0 / 16695.0, 393.0 / 640.0, -92097.0 / 339200.0, 187.0 / 2100.0, 1.0 / 40.0];

fn b_dp(i: usize) -> &'static [f64] {
    match i {
        0 => B_DP_0,
        1 => B_DP_1,
        2 => B_DP_2,
        3 => B_DP_3,
        4 => B_DP_4,
        5 => B_DP_5,
        _ => B_DP_6,
    }
}

fn validate_loads(l: &Loads) -> Result<(), String> {
    let finite = l.force_n.x.is_finite()
        && l.force_n.y.is_finite()
        && l.force_n.z.is_finite()
        && l.moment_b.x.is_finite()
        && l.moment_b.y.is_finite()
        && l.moment_b.z.is_finite()
        && l.inertia_b.x.is_finite()
        && l.inertia_b.y.is_finite()
        && l.inertia_b.z.is_finite()
        && l.inertia_dot_b.x.is_finite()
        && l.inertia_dot_b.y.is_finite()
        && l.inertia_dot_b.z.is_finite();
    if !finite {
        return Err("adaptive integrator: stage load callback returned a non-finite component".to_string());
    }
    if !(l.mass > 0.0 && l.mass.is_finite()) {
        return Err("adaptive integrator: stage load callback returned non-positive or non-finite mass".to_string());
    }
    if l.inertia_b.x <= 0.0 || l.inertia_b.y <= 0.0 || l.inertia_b.z <= 0.0 {
        return Err("adaptive integrator: stage load callback returned non-positive principal inertia".to_string());
    }
    Ok(())
}

pub fn validate_motor_placement(station: f64, length: f64) -> Result<(), String> {
    let forward_end = (station - length / 2.0) - length / 2.0;
    if !(forward_end >= 0.0) {
        return Err(format!("motor forward end {} m lies outside the vehicle (mount station {} m, motor length {} m)", forward_end, station, length));
    }
    Ok(())
}

fn validate_accepted_state(st: &RigidState) -> Result<(), String> {
    let finite = st.r.x.is_finite()
        && st.r.y.is_finite()
        && st.r.z.is_finite()
        && st.v.x.is_finite()
        && st.v.y.is_finite()
        && st.v.z.is_finite()
        && st.w.x.is_finite()
        && st.w.y.is_finite()
        && st.w.z.is_finite()
        && st.q.w.is_finite()
        && st.q.x.is_finite()
        && st.q.y.is_finite()
        && st.q.z.is_finite();
    if !finite {
        return Err("adaptive integrator: accepted state is non-finite".into());
    }
    let qn = (st.q.w * st.q.w + st.q.x * st.q.x + st.q.y * st.q.y + st.q.z * st.q.z).sqrt();
    if (qn - 1.0).abs() > 1e-6 {
        return Err("adaptive integrator: accepted attitude is not unit-norm".into());
    }
    Ok(())
}

fn worst_validity(vs: &[StageValidity]) -> StageValidity {
    let mut worst = StageValidity::Valid;
    for v in vs {
        match v {
            StageValidity::Unsupported => return StageValidity::Unsupported,
            StageValidity::Extrapolated => worst = StageValidity::Extrapolated,
            StageValidity::Valid => {}
        }
    }
    worst
}

fn integrate_rigid_adaptive(
    s0: &RigidState,
    loads_at: &dyn Fn(f64, &RigidState) -> Result<Loads, String>,
    t0: f64,
    t_end: f64,
    tol: &AdaptiveTolerances,
    max_step: f64,
    dt_init: f64,
    cut_knots: &[f64],
    split: bool,
    diagnostics: Option<&mut AdaptiveDiagnostics>,
) -> Result<AdaptiveResult, String> {
    let mut path = AdaptiveResult { state: *s0, dense: Vec::new(), committed_validity: Vec::new() };
    integrate_into(s0, loads_at, t0, t_end, tol, max_step, dt_init, cut_knots, split, diagnostics, &mut path)?;
    Ok(path)
}

// Each probe overwrites the previous path. Nested event refinement still
// owns a separate path because the caller needs both until it commits.
fn integrate_into(
    s0: &RigidState,
    loads_at: &dyn Fn(f64, &RigidState) -> Result<Loads, String>,
    t0: f64,
    t_end: f64,
    tol: &AdaptiveTolerances,
    max_step: f64,
    dt_init: f64,
    cut_knots: &[f64],
    split: bool,
    mut diagnostics: Option<&mut AdaptiveDiagnostics>,
    path: &mut AdaptiveResult,
) -> Result<(), String> {
    if !t0.is_finite() {
        panic!("adaptive integrator: t0 must be finite");
    }
    if !t_end.is_finite() || t_end <= t0 {
        panic!("adaptive integrator: tEnd must be finite and strictly greater than t0");
    }
    if !(tol.r.is_finite() && tol.r > 0.0
        && tol.v.is_finite() && tol.v > 0.0
        && tol.q.is_finite() && tol.q > 0.0
        && tol.w.is_finite() && tol.w > 0.0)
    {
        panic!("adaptive integrator: all tolerances must be finite and strictly positive");
    }
    if !(max_step.is_finite() && max_step > 0.0) {
        panic!("adaptive integrator: maxStep must be finite and strictly positive");
    }
    if !(dt_init.is_finite() && dt_init > 0.0) {
        panic!("adaptive integrator: dtInit must be finite and strictly positive");
    }
    let qn0 = (s0.q.w * s0.q.w + s0.q.x * s0.q.x + s0.q.y * s0.q.y + s0.q.z * s0.q.z).sqrt();
    if !(qn0 > 1e-9) || (qn0 - 1.0).abs() > 1e-6 {
        panic!("adaptive integrator: attitude must be a near-unit quaternion (|q|=1) at entry; normalize it at the caller boundary");
    }
    let mut s = RigidState { r: s0.r, v: s0.v, q: normalize_quaternion(&s0.q), w: s0.w };
    validate_accepted_state(&s)?;
    let mut t = t0;
    let mut dt = dt_init.min(max_step);
    let mut steps: u32 = 0;
    let mut rejected: u32 = 0;
    let mut reject_streak: u32 = 0;
    path.committed_validity.clear();
    path.dense.clear();

    let deriv = |st: &RigidState, l: &Loads| -> StateDerivative {
        StateDerivative {
            dr: st.v,
            dv: Vec3 {
                x: l.force_n.x / l.mass,
                y: l.force_n.y / l.mass,
                z: l.force_n.z / l.mass,
            },
            dq: quaternion_derivative(&st.q, &st.w),
            dw: angular_acceleration(&st.w, &l.moment_b, &l.inertia_b, &l.inertia_dot_b),
        }
    };

    while t < t_end {
        if steps + rejected >= adaptive_trial_limit() {
            return Err("adaptive integrator: exceeded total trial limit".to_string());
        }
        let remaining = t_end - t;
        let mut h = dt.min(max_step).min(remaining);
        let mut next_time = if h >= remaining { t_end } else { t + h };
        // Representable-progress floor. A knot closer to t than this is treated
        // as coincident (no split): clipping there would request a zero/near-zero
        // step and could stall the integrator. A knot at exactly t is already
        // skipped by the strict `knot > t` test.
        let floor = f64::EPSILON * 1.0f64.max(t.abs()).max(t_end.abs());
        let mut inside: Option<f64> = None;
        if cut_knots.last().is_some_and(|&last| t < last) {
            for &knot in cut_knots {
                if knot > t && knot < next_time {
                    if split && knot - t <= floor {
                        continue;
                    }
                    inside = Some(knot);
                    break;
                }
            }
        }
        if let Some(knot) = inside {
            if split {
                // Land exactly on the represented boundary; no stage of this
                // trial evaluates beyond it. The growth controller formula is
                // untouched: the clipped step is the step actually taken, as
                // for any other hard boundary.
                next_time = knot;
                h = next_time - t;
                if let Some(diag) = diagnostics.as_deref_mut() {
                    diag.mechanism.clipped.push((t, knot));
                }
            } else if let Some(diag) = diagnostics.as_deref_mut() {
                diag.mechanism.straddled.push((t, knot));
            }
        }
        if let Some(diag) = diagnostics.as_deref_mut() {
            if (0.18..=0.25).contains(&t) {
                diag.mechanism.step_window.push((t, next_time));
            }
        }
        if !next_time.is_finite() || next_time <= t {
            return Err("adaptive integrator: trial cannot make representable progress".to_string());
        }

        let mut trial_validity = [StageValidity::Valid; 7];
        let mut ks = [StateDerivative {
            dr: Vec3::zero(), dv: Vec3::zero(), dw: Vec3::zero(),
            dq: Quat { w: 0.0, x: 0.0, y: 0.0, z: 0.0 },
        }; 7];

        for i in 0..7 {
            let ti = if i == 0 { t } else if A_DP[i] == 1.0 { next_time } else { t + A_DP[i] * h };
            let sti: RigidState;
            if i == 0 {
                sti = s;
            } else {
                let b = b_dp(i);
                let mut rr = Vec3::zero();
                let mut vv = Vec3::zero();
                let mut ww = Vec3::zero();
                let mut qq = Quat { w: 0.0, x: 0.0, y: 0.0, z: 0.0 };
                for j in 0..i {
                    let bj = b[j];
                    rr = add_vec(&rr, &ks[j].dr, h * bj);
                    vv = add_vec(&vv, &ks[j].dv, h * bj);
                    ww = add_vec(&ww, &ks[j].dw, h * bj);
                    let dqj = ks[j].dq;
                    qq.w += h * bj * dqj.w;
                    qq.x += h * bj * dqj.x;
                    qq.y += h * bj * dqj.y;
                    qq.z += h * bj * dqj.z;
                }
                sti = RigidState {
                    r: Vec3 { x: s.r.x + rr.x, y: s.r.y + rr.y, z: s.r.z + rr.z },
                    v: Vec3 { x: s.v.x + vv.x, y: s.v.y + vv.y, z: s.v.z + vv.z },
                    q: add_quat(&s.q, &qq, 1.0),
                    w: Vec3 { x: s.w.x + ww.x, y: s.w.y + ww.y, z: s.w.z + ww.z },
                };
            }
            validate_accepted_state(&sti)?;
            let l = loads_at(ti, &sti)?;
            validate_loads(&l)?;
            trial_validity[i] = l.validity;
            ks[i] = deriv(&sti, &l);
        }

        let mut r5 = Vec3::zero();
        let mut v5 = Vec3::zero();
        let mut w5 = Vec3::zero();
        let mut q5 = Quat { w: 0.0, x: 0.0, y: 0.0, z: 0.0 };
        let mut r4 = Vec3::zero();
        let mut v4 = Vec3::zero();
        let mut w4 = Vec3::zero();
        let mut q4 = Quat { w: 0.0, x: 0.0, y: 0.0, z: 0.0 };
        for i in 0..7 {
            r5 = add_vec(&r5, &ks[i].dr, h * C5_DP[i]);
            v5 = add_vec(&v5, &ks[i].dv, h * C5_DP[i]);
            w5 = add_vec(&w5, &ks[i].dw, h * C5_DP[i]);
            q5.w += h * C5_DP[i] * ks[i].dq.w;
            q5.x += h * C5_DP[i] * ks[i].dq.x;
            q5.y += h * C5_DP[i] * ks[i].dq.y;
            q5.z += h * C5_DP[i] * ks[i].dq.z;
            r4 = add_vec(&r4, &ks[i].dr, h * C4_DP[i]);
            v4 = add_vec(&v4, &ks[i].dv, h * C4_DP[i]);
            w4 = add_vec(&w4, &ks[i].dw, h * C4_DP[i]);
            q4.w += h * C4_DP[i] * ks[i].dq.w;
            q4.x += h * C4_DP[i] * ks[i].dq.x;
            q4.y += h * C4_DP[i] * ks[i].dq.y;
            q4.z += h * C4_DP[i] * ks[i].dq.z;
        }
        let q5cand = normalize_quaternion(&Quat {
            w: s.q.w + q5.w,
            x: s.q.x + q5.x,
            y: s.q.y + q5.y,
            z: s.q.z + q5.z,
        });
        let q4cand = normalize_quaternion(&Quat {
            w: s.q.w + q4.w,
            x: s.q.x + q4.x,
            y: s.q.y + q4.y,
            z: s.q.z + q4.z,
        });

        let err_r = add_vec(&r5, &Vec3 { x: -r4.x, y: -r4.y, z: -r4.z }, 1.0).norm();
        let err_v = add_vec(&v5, &Vec3 { x: -v4.x, y: -v4.y, z: -v4.z }, 1.0).norm();
        let err_w = add_vec(&w5, &Vec3 { x: -w4.x, y: -w4.y, z: -w4.z }, 1.0).norm();
        let err_q = rel_quat_angle(&q5cand, &q4cand);

        if !(err_r.is_finite() && err_v.is_finite() && err_w.is_finite() && err_q.is_finite()) {
            rejected += 1;
            reject_streak += 1;
            if reject_streak > MAX_ADAPT_CONSECUTIVE_REJECTIONS {
                return Err("adaptive integrator: 500 consecutive rejections with non-finite error estimates; loads model is not integrable".to_string());
            }
            let shrunk = h * 0.2;
            if shrunk <= floor {
                return Err("adaptive integrator: non-finite error estimate at the representable step floor; tolerance/loads combination is not integrable".to_string());
            }
            dt = shrunk;
            continue;
        }

        let rho = (if err_r <= 0.0 { f64::INFINITY } else { (tol.r / err_r).powf(0.2) })
            .min(if err_v <= 0.0 { f64::INFINITY } else { (tol.v / err_v).powf(0.2) })
            .min(if err_w <= 0.0 { f64::INFINITY } else { (tol.w / err_w).powf(0.2) })
            .min(if err_q <= 0.0 { f64::INFINITY } else { (tol.q / err_q).powf(0.2) });

        if err_r <= tol.r && err_v <= tol.v && err_w <= tol.w && err_q <= tol.q {
            let y_prev = s;
            let y1 = RigidState {
                r: Vec3 { x: s.r.x + r5.x, y: s.r.y + r5.y, z: s.r.z + r5.z },
                v: Vec3 { x: s.v.x + v5.x, y: s.v.y + v5.y, z: s.v.z + v5.z },
                q: q5cand,
                w: Vec3 { x: s.w.x + w5.x, y: s.w.y + w5.y, z: s.w.z + w5.z },
            };
            path.dense.push(AdaptiveDenseStep { t0: t, t1: next_time, y0: y_prev, f0: ks[0], y1, f1: ks[6] });
            path.committed_validity.push(worst_validity(&trial_validity));
            s = y1;
            t = next_time;
            steps += 1;
            reject_streak = 0;
            let growth = if rho.is_finite() { 0.2f64.max(5.0f64.min(0.9 * rho)) } else { 5.0 };
            dt = max_step.min(h * growth);
        } else {
            rejected += 1;
            reject_streak += 1;
            if reject_streak > MAX_ADAPT_CONSECUTIVE_REJECTIONS {
                return Err("adaptive integrator: 500 consecutive rejected trials at nondecreasing size; tolerance/loads combination is not integrable".to_string());
            }
            let dt_new = h * (0.2f64.max(0.9 * rho));
            if dt_new <= floor {
                return Err("adaptive integrator: rejected step cannot make representable progress; tolerance is unachievable with this loads model".to_string());
            }
            dt = dt_new;
        }
    }

    if let Some(diag) = diagnostics.as_deref_mut() {
        diag.mechanism.accepted_steps += steps as u64;
        diag.mechanism.rejected_steps += rejected as u64;
    }
    path.state = s;
    Ok(())
}

fn rel_quat_angle(qa: &Quat, qb: &Quat) -> f64 {
    // angle(qa ⊗ qb⁻¹)
    let w = qa.w * qb.w + qa.x * qb.x + qa.y * qb.y + qa.z * qb.z;
    let x = qa.w * qb.x - qa.x * qb.w - qa.y * qb.z + qa.z * qb.y;
    let y = qa.w * qb.y + qa.x * qb.z - qa.y * qb.w - qa.z * qb.x;
    let z = qa.w * qb.z - qa.x * qb.y + qa.y * qb.x - qa.z * qb.w;
    let s = (x * x + y * y + z * z).sqrt();
    2.0 * crate::v8_math::js_atan2(s, w.abs())
}

fn dense_output_at(dense: &[AdaptiveDenseStep], t: f64) -> RigidState {
    if dense.is_empty() {
        panic!("dense output: no accepted steps recorded");
    }
    let span_t0 = dense[0].t0;
    let span_t1 = dense[dense.len() - 1].t1;
    if !(t >= span_t0 && t <= span_t1) {
        panic!("dense output: query time {} is outside integration span [{}, {}]", t, span_t0, span_t1);
    }
    let mut idx = 0;
    while idx + 1 < dense.len() && t > dense[idx].t1 {
        idx += 1;
    }
    let d = &dense[idx];
    if t == d.t0 {
        return d.y0;
    }
    if t == d.t1 {
        return d.y1;
    }
    let span = d.t1 - d.t0;
    let u = if span > 0.0 { (t - d.t0) / span } else { 0.0 };
    let u2 = u * u;
    let u3 = u2 * u;
    let h00 = 2.0 * u3 - 3.0 * u2 + 1.0;
    let h10 = u3 - 2.0 * u2 + u;
    let h01 = -2.0 * u3 + 3.0 * u2;
    let h11 = u3 - u2;
    let herm = |c0: f64, dc0: f64, c1: f64, dc1: f64| -> f64 { h00 * c0 + h10 * dc0 + h01 * c1 + h11 * dc1 };
    let qh = Quat {
        w: herm(d.y0.q.w, d.f0.dq.w * span, d.y1.q.w, d.f1.dq.w * span),
        x: herm(d.y0.q.x, d.f0.dq.x * span, d.y1.q.x, d.f1.dq.x * span),
        y: herm(d.y0.q.y, d.f0.dq.y * span, d.y1.q.y, d.f1.dq.y * span),
        z: herm(d.y0.q.z, d.f0.dq.z * span, d.y1.q.z, d.f1.dq.z * span),
    };
    RigidState {
        r: Vec3 {
            x: herm(d.y0.r.x, d.f0.dr.x * span, d.y1.r.x, d.f1.dr.x * span),
            y: herm(d.y0.r.y, d.f0.dr.y * span, d.y1.r.y, d.f1.dr.y * span),
            z: herm(d.y0.r.z, d.f0.dr.z * span, d.y1.r.z, d.f1.dr.z * span),
        },
        v: Vec3 {
            x: herm(d.y0.v.x, d.f0.dv.x * span, d.y1.v.x, d.f1.dv.x * span),
            y: herm(d.y0.v.y, d.f0.dv.y * span, d.y1.v.y, d.f1.dv.y * span),
            z: herm(d.y0.v.z, d.f0.dv.z * span, d.y1.v.z, d.f1.dv.z * span),
        },
        q: normalize_quaternion(&qh),
        w: Vec3 {
            x: herm(d.y0.w.x, d.f0.dw.x * span, d.y1.w.x, d.f1.dw.x * span),
            y: herm(d.y0.w.y, d.f0.dw.y * span, d.y1.w.y, d.f1.dw.y * span),
            z: herm(d.y0.w.z, d.f0.dw.z * span, d.y1.w.z, d.f1.dw.z * span),
        },
    }
}

// ---------------------------------------------------------------------------
// Events (mirrors events.ts + sixDofSimulator event-policy helpers)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AstraeaEvent {
    None,
    RailExit,
    MotorBurnout,
    ApogeeDrogue,
    MainDeploy,
    Touchdown,
}

fn event_priority(e: &AstraeaEvent) -> i32 {
    match e {
        AstraeaEvent::None => 5,
        AstraeaEvent::RailExit => 0,
        AstraeaEvent::MotorBurnout => 1,
        AstraeaEvent::ApogeeDrogue => 2,
        AstraeaEvent::MainDeploy => 3,
        AstraeaEvent::Touchdown => 4,
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct EventState {
    pub has_left_rail: bool,
    pub has_burned_out: bool,
    pub is_apogee_reached: bool,
    pub is_main_deployed: bool,
    pub touched_down: bool,
    pub pending_apogee_time: Option<f64>,
    pub pending_apogee_alt: Option<f64>,
}

impl EventState {
    fn newton() -> Self {
        Self {
            has_left_rail: false,
            has_burned_out: false,
            is_apogee_reached: false,
            is_main_deployed: false,
            touched_down: false,
            pending_apogee_time: None,
            pending_apogee_alt: None,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct EventSamplePair {
    pub t: f64,
    pub altitude_along_rail: f64,
    pub vertical_velocity: f64,
    pub altitude: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct EventInput {
    pub t: f64,
    pub altitude_along_rail: f64,
    pub rail_length: f64,
    pub burn_time: f64,
    pub vertical_velocity: f64,
    pub altitude: f64,
    pub main_deploy_alt: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct LocalizedEvent {
    pub name: AstraeaEvent,
    pub time: f64,
}

pub struct EventResult {
    pub fires: Vec<AstraeaEvent>,
    pub events: Vec<LocalizedEvent>,
    pub state: EventState,
}

pub fn localize_crossing(t0: f64, val0: f64, t1: f64, val1: f64, target: f64) -> f64 {
    if (val1 - val0).abs() < 1e-15 {
        return t0;
    }
    let frac = (target - val0) / (val1 - val0);
    t0 + frac * (t1 - t0)
}

pub fn localize_crossing_filtered(
    t0: f64,
    val0: f64,
    t1: f64,
    val1: f64,
    target: f64,
    direction: &str,
) -> f64 {
    if direction == "ascending" && val1 <= val0 {
        return -1.0;
    }
    if direction == "descending" && val1 >= val0 {
        return -1.0;
    }
    let lo = val0.min(val1);
    let hi = val0.max(val1);
    if target < lo || target > hi {
        return -1.0;
    }
    localize_crossing(t0, val0, t1, val1, target)
}

pub fn detect_events(prev: &EventState, prev_s: &EventSamplePair, inp: &EventInput) -> EventResult {
    let mut s = EventState {
        has_left_rail: prev.has_left_rail,
        has_burned_out: prev.has_burned_out,
        is_apogee_reached: prev.is_apogee_reached,
        is_main_deployed: prev.is_main_deployed,
        touched_down: prev.touched_down,
        pending_apogee_time: prev.pending_apogee_time,
        pending_apogee_alt: prev.pending_apogee_alt,
    };
    let mut events: Vec<LocalizedEvent> = Vec::new();

    let finite = prev_s.t.is_finite()
        && prev_s.altitude_along_rail.is_finite()
        && prev_s.vertical_velocity.is_finite()
        && prev_s.altitude.is_finite()
        && inp.t.is_finite()
        && inp.altitude_along_rail.is_finite()
        && inp.rail_length.is_finite()
        && inp.burn_time.is_finite()
        && inp.vertical_velocity.is_finite()
        && inp.altitude.is_finite()
        && inp.main_deploy_alt.is_finite()
        && prev.pending_apogee_time.map_or(true, |v| v.is_finite())
        && prev.pending_apogee_alt.map_or(true, |v| v.is_finite());
    if !finite {
        panic!("events FSM: non-finite kinematic input in detectEvents");
    }
    if !(prev_s.t < inp.t) {
        panic!("events FSM: bracket time must strictly increase (prevS.t < inp.t)");
    }

    let altitude_at = |time: f64| -> f64 {
        if time <= prev_s.t {
            return prev_s.altitude;
        }
        if time >= inp.t {
            return inp.altitude;
        }
        let fraction = (time - prev_s.t) / (inp.t - prev_s.t);
        prev_s.altitude + fraction * (inp.altitude - prev_s.altitude)
    };

    let loc_rail = localize_crossing_filtered(
        prev_s.t,
        prev_s.altitude_along_rail,
        inp.t,
        inp.altitude_along_rail,
        inp.rail_length,
        "ascending",
    );
    let rail_ready_time: Option<f64> =
        if prev.has_left_rail { Some(prev_s.t) } else if loc_rail >= 0.0 { Some(loc_rail) } else { None };
    if !prev.has_left_rail && loc_rail >= 0.0 {
        s.has_left_rail = true;
        events.push(LocalizedEvent { name: AstraeaEvent::RailExit, time: loc_rail });
    }

    let burnout_crossed =
        !prev.has_burned_out && prev_s.t < inp.burn_time && inp.t >= inp.burn_time;
    let burnout_ready_time: Option<f64> = if prev.has_burned_out {
        Some(prev_s.t)
    } else if burnout_crossed {
        Some(inp.burn_time)
    } else {
        None
    };
    if burnout_crossed {
        s.has_burned_out = true;
        events.push(LocalizedEvent { name: AstraeaEvent::MotorBurnout, time: inp.burn_time });
    }

    let mut apogee_ready_time: Option<f64> = if prev.is_apogee_reached { Some(prev_s.t) } else { None };
    if !prev.is_apogee_reached {
        let loc_ap = localize_crossing_filtered(
            prev_s.t,
            prev_s.vertical_velocity,
            inp.t,
            inp.vertical_velocity,
            0.0,
            "descending",
        );
        if loc_ap >= 0.0 && s.pending_apogee_time.is_none() {
            s.pending_apogee_time = Some(loc_ap);
            s.pending_apogee_alt = Some(altitude_at(loc_ap));
        }
        if let (Some(rail_t), Some(burn_t)) = (rail_ready_time, burnout_ready_time) {
            if s.pending_apogee_time.is_some() && inp.vertical_velocity <= 0.0 {
                let pend = s.pending_apogee_time.unwrap();
                let apo_time = pend.max(rail_t).max(burn_t);
                if apo_time <= inp.t {
                    s.is_apogee_reached = true;
                    apogee_ready_time = Some(apo_time);
                    s.pending_apogee_time = None;
                    s.pending_apogee_alt = None;
                    events.push(LocalizedEvent { name: AstraeaEvent::ApogeeDrogue, time: apo_time });
                    if !s.is_main_deployed && altitude_at(apo_time) <= inp.main_deploy_alt + 1e-12 {
                        s.is_main_deployed = true;
                        events.push(LocalizedEvent { name: AstraeaEvent::MainDeploy, time: apo_time });
                    }
                }
            }
        }
    }

    if !s.is_main_deployed && s.is_apogee_reached {
        let loc_main = localize_crossing_filtered(
            prev_s.t,
            prev_s.altitude,
            inp.t,
            inp.altitude,
            inp.main_deploy_alt,
            "descending",
        );
        if loc_main >= 0.0 {
            let main_time = loc_main.max(apogee_ready_time.unwrap_or(prev_s.t));
            if main_time <= inp.t {
                s.is_main_deployed = true;
                events.push(LocalizedEvent { name: AstraeaEvent::MainDeploy, time: main_time });
            }
        }
    }

    if !s.touched_down && s.is_apogee_reached {
        let loc_td = localize_crossing_filtered(
            prev_s.t,
            prev_s.altitude,
            inp.t,
            inp.altitude,
            0.0,
            "descending",
        );
        if loc_td >= 0.0 {
            let touchdown_time = loc_td.max(apogee_ready_time.unwrap_or(prev_s.t));
            if touchdown_time <= inp.t {
                if !s.is_main_deployed {
                    s.is_main_deployed = true;
                    events.push(LocalizedEvent { name: AstraeaEvent::MainDeploy, time: touchdown_time });
                }
                s.touched_down = true;
                events.push(LocalizedEvent { name: AstraeaEvent::Touchdown, time: touchdown_time });
            }
        }
    }

    events.sort_by(|a, b| {
        a.time
            .partial_cmp(&b.time)
            .unwrap()
            .then(event_priority(&a.name).cmp(&event_priority(&b.name)))
    });
    let fires: Vec<AstraeaEvent> =
        if events.is_empty() { vec![AstraeaEvent::None] } else { events.iter().map(|e| e.name).collect() };
    EventResult { fires, events, state: s }
}

/// Effective 3D-tumbling crossflow drag factor on `D * L` for a separated
/// cylindrical airframe descending beneath a drogue or tumbling unrecovered.
/// Derived from Hoerner finite-cylinder crossflow (`Cd_c ≈ 0.77` for `L/D ~ 10–20`
/// including nose taper) × 3D sphere-averaged crossflow projection
/// `<sin^3(theta)> = (1/2) * integral_0^pi sin^4(theta) dtheta = 3*pi/16 ≈ 0.589`,
/// yielding `Cd_tumble ≈ 0.45`.
pub const DROGUE_BODY_TUMBLE_CD: f64 = 0.45;

/// Finite-mass screening Knacke opening-shock factor `Cx` used for canopy opening-load
/// estimates (Engineering model screening estimate only; infinite-mass flat circular
/// canopies in Knacke Table 5-2 reach ~1.7, so never use for structural certification).
pub const DEFAULT_OPENING_SHOCK_CX: f64 = 1.2;

/// Screening Knacke canopy filling time `t_f = clamp(4 * D_0 / max(|V_rel|, 5), 0.4, 3.5)` s.
pub fn knacke_filling_time_s(diameter_m: f64, airspeed_mps: f64) -> f64 {
    (4.0 * diameter_m.max(0.0) / airspeed_mps.abs().max(5.0)).clamp(0.4, 3.5)
}

/// Mean Earth radius (m) for optional high-altitude inverse-square gravity `g(h)`.
const EARTH_MEAN_RADIUS_M: f64 = 6_371_008.8;

/// Sidereal Earth rotation rate (rad/s) for optional ENU Coriolis acceleration.
const EARTH_OMEGA_RAD_S: f64 = 7.292_115_9e-5;

/// Optional bilinearly-interpolated local 3D DEM heightgrid centered near the launch pad.
///
/// Heights are in metres relative to launch-pad elevation (`pad = 0.0 m`).
/// Coordinates `(x, y)` follow the engine's ENU convention (`x = East`, `y = North`).
#[derive(Clone, Debug, PartialEq)]
pub struct TerrainGrid {
    pub origin_x_m: f64,
    pub origin_y_m: f64,
    pub dx_m: f64,
    pub dy_m: f64,
    pub nx: usize,
    pub ny: usize,
    /// Row-major (`iy * nx + ix`) terrain height relative to pad elevation (m).
    pub heights_m: Vec<f64>,
}

impl TerrainGrid {
    pub fn validate(&self) -> Result<(), String> {
        if self.nx < 2 || self.ny < 2 {
            return Err(format!(
                "terrainGrid: dimensions must be at least 2x2 (got {}x{})",
                self.nx, self.ny
            ));
        }
        if !self.origin_x_m.is_finite()
            || !self.origin_y_m.is_finite()
            || !(self.dx_m.is_finite() && self.dx_m > 0.0)
            || !(self.dy_m.is_finite() && self.dy_m > 0.0)
        {
            return Err("terrainGrid: origin must be finite and cell spacing dx/dy must be positive".into());
        }
        let expected = self.nx.checked_mul(self.ny).ok_or_else(|| "terrainGrid: grid size overflow".to_string())?;
        if self.heights_m.len() != expected {
            return Err(format!(
                "terrainGrid: expected {} heights ({}x{}), got {}",
                expected, self.nx, self.ny, self.heights_m.len()
            ));
        }
        if self.heights_m.iter().any(|h| !h.is_finite()) {
            return Err("terrainGrid: all terrain heights must be finite".into());
        }
        Ok(())
    }

    /// Bilinearly interpolated terrain elevation relative to launch pad (m), edge-clamped.
    pub fn elevation_at(&self, x: f64, y: f64) -> f64 {
        let fx = ((x - self.origin_x_m) / self.dx_m).clamp(0.0, (self.nx - 1) as f64);
        let fy = ((y - self.origin_y_m) / self.dy_m).clamp(0.0, (self.ny - 1) as f64);
        let ix0 = (fx.floor() as usize).min(self.nx - 2);
        let iy0 = (fy.floor() as usize).min(self.ny - 2);
        let u = fx - ix0 as f64;
        let v = fy - iy0 as f64;
        let h00 = self.heights_m[iy0 * self.nx + ix0];
        let h10 = self.heights_m[iy0 * self.nx + ix0 + 1];
        let h01 = self.heights_m[(iy0 + 1) * self.nx + ix0];
        let h11 = self.heights_m[(iy0 + 1) * self.nx + ix0 + 1];
        let h0 = h00 + u * (h10 - h00);
        let h1 = h01 + u * (h11 - h01);
        h0 + v * (h1 - h0)
    }

    /// Local terrain slope angle (deg) from exact bilinear surface gradient at `(x, y)`.
    /// Returns `0.0` strictly outside the grid domain where elevation is edge-clamped flat.
    pub fn slope_deg_at(&self, x: f64, y: f64) -> f64 {
        let max_x = self.origin_x_m + ((self.nx - 1) as f64) * self.dx_m;
        let max_y = self.origin_y_m + ((self.ny - 1) as f64) * self.dy_m;
        if x < self.origin_x_m || x > max_x || y < self.origin_y_m || y > max_y {
            return 0.0;
        }
        let fx = ((x - self.origin_x_m) / self.dx_m).clamp(0.0, (self.nx - 1) as f64);
        let fy = ((y - self.origin_y_m) / self.dy_m).clamp(0.0, (self.ny - 1) as f64);
        let ix0 = (fx.floor() as usize).min(self.nx - 2);
        let iy0 = (fy.floor() as usize).min(self.ny - 2);
        let u = fx - ix0 as f64;
        let v = fy - iy0 as f64;
        let h00 = self.heights_m[iy0 * self.nx + ix0];
        let h10 = self.heights_m[iy0 * self.nx + ix0 + 1];
        let h01 = self.heights_m[(iy0 + 1) * self.nx + ix0];
        let h11 = self.heights_m[(iy0 + 1) * self.nx + ix0 + 1];
        let dz_dx = ((h10 - h00) * (1.0 - v) + (h11 - h01) * v) / self.dx_m;
        let dz_dy = ((h01 - h00) * (1.0 - u) + (h11 - h10) * u) / self.dy_m;
        dz_dx.hypot(dz_dy).atan().to_degrees()
    }
}

fn ground_z_at(terrain: Option<&TerrainGrid>, r: &Vec3) -> f64 {
    terrain.map_or(0.0, |g| g.elevation_at(r.x, r.y))
}

/// Whether the named transition's crossing predicate holds AT a reconstructed
/// root state (production event policy). MOTOR_BURNOUT is time-based and
/// handled by the caller (returns false here, mirroring TS default).
pub fn event_crossed_at_root(
    name: &AstraeaEvent,
    root: &RigidState,
    rail: &Vec3,
    rail_length: f64,
    main_deploy_alt: f64,
) -> bool {
    event_crossed_at_root_with_terrain(name, root, rail, rail_length, main_deploy_alt, None)
}

fn event_crossed_at_root_with_terrain(
    name: &AstraeaEvent,
    root: &RigidState,
    rail: &Vec3,
    rail_length: f64,
    main_deploy_alt: f64,
    terrain: Option<&TerrainGrid>,
) -> bool {
    match name {
        AstraeaEvent::RailExit => root.r.dot(rail) >= rail_length,
        AstraeaEvent::ApogeeDrogue => root.v.z <= 0.0,
        AstraeaEvent::MainDeploy => root.r.z <= main_deploy_alt,
        AstraeaEvent::Touchdown => root.r.z <= ground_z_at(terrain, &root.r),
        _ => false,
    }
}

/// General minimum over driver-assigned effective service times. Returns the
/// index into `names` to serve explicitly.
pub fn select_next_candidate(names: &[AstraeaEvent], sel_times: &[f64]) -> usize {
    let mut best = 0usize;
    let mut best_key = sel_times[0];
    for i in 1..names.len() {
        let key = sel_times[i];
        if key < best_key - 1e-9
            || ((key - best_key).abs() <= 1e-9 && event_priority(&names[i]) < event_priority(&names[best]))
        {
            best = i;
            best_key = key;
        }
    }
    best
}

pub fn selected_prereqs_met(name: &AstraeaEvent, b_ev: &EventState) -> bool {
    match name {
        AstraeaEvent::RailExit | AstraeaEvent::MotorBurnout => true,
        AstraeaEvent::ApogeeDrogue => b_ev.has_left_rail && b_ev.has_burned_out,
        AstraeaEvent::MainDeploy | AstraeaEvent::Touchdown => b_ev.is_apogee_reached,
        _ => false,
    }
}

/// Projected base-contact policy: clamp a rail-bound state against the launch
/// stop (position projects to the stop plane, inward along-rail velocity out).
pub fn clamp_rail_base_contact(pos: &mut Vec3, vel: &mut Vec3, rail: &Vec3) {
    let s = pos.dot(rail);
    if s < 0.0 {
        pos.x -= rail.x * s;
        pos.y -= rail.y * s;
        pos.z -= rail.z * s;
        let v_along = vel.dot(rail);
        if v_along < 0.0 {
            vel.x -= rail.x * v_along;
            vel.y -= rail.y * v_along;
            vel.z -= rail.z * v_along;
        }
    }
}

// ---------------------------------------------------------------------------
// Atmosphere / wind / motor (mirrors flightSimulator + motorDatabase)
// ---------------------------------------------------------------------------

fn atmosphere_at(altitude: f64) -> (f64, f64) {
    // Returns (density kg/m^3, speedOfSound m/s) from the 7-layer US Standard
    // Atmosphere 1976 (0–86 km geometric / 84.852 km geopotential), converting
    // geometric altitude z to geopotential H = R_e * z / (R_e + z).
    let air = crate::calibrated::atmosphere::us76_geometric(altitude);
    (air.density_kg_m3, air.speed_of_sound_mps)
}

/// Power-law wind shear: v(h) = v_surf * (h/2)^0.14, blowing TOWARD azimuth.
fn wind_vector_at(altitude: f64, speed_surface: f64, azimuth_deg: f64) -> Vec3 {
    let h = altitude.max(1.0);
    let speed = speed_surface * (h / 2.0).powf(0.14);
    wind_vector_for_speed(speed, azimuth_deg)
}

fn wind_vector_for_speed(speed: f64, azimuth_deg: f64) -> Vec3 {
    let az = azimuth_deg * PI / 180.0;
    let towards = az + PI;
    Vec3 {
        x: speed * crate::v8_math::js_sin(towards),
        y: speed * crate::v8_math::js_cos(towards),
        z: 0.0,
    }
}

#[derive(Clone, Debug)]
pub struct ThrustPoint {
    pub time: f64,
    pub thrust: f64,
}

#[derive(Clone, Debug)]
pub struct MotorSpec {
    pub designation: String,
    pub diameter: f64,       // m
    pub length: f64,         // m
    pub burn_time: f64,      // s
    pub propellant_mass: f64, // kg
    pub total_mass: f64,     // kg wet
    pub dry_mass: f64,       // kg
    pub max_thrust: f64,     // N
    pub thrust_curve: Vec<ThrustPoint>,
    /// Tank motors (hybrid/liquid, coverage-10pct R11/R12): sampled total motor
    /// mass (kg) and motor CG measured forward from the motor's aft end (m).
    /// `None` keeps the solid law (impulse-proportional mass, CG at mid-length).
    pub mass_table: Option<Vec<MotorMassPoint>>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MotorMassPoint {
    pub time: f64,
    pub mass: f64,
    pub cg_from_aft: f64,
}

/// Linear interpolation in a motor mass table: (mass, cg_from_aft, dmass/dt, dcg/dt),
/// held at the end values outside the table.
fn mass_table_at(tbl: &[MotorMassPoint], t: f64) -> (f64, f64, f64, f64) {
    let n = tbl.len();
    if t <= tbl[0].time { return (tbl[0].mass, tbl[0].cg_from_aft, 0.0, 0.0); }
    if t >= tbl[n - 1].time { return (tbl[n - 1].mass, tbl[n - 1].cg_from_aft, 0.0, 0.0); }
    let mut i = 0;
    while t > tbl[i + 1].time { i += 1; }
    let (a, b) = (tbl[i], tbl[i + 1]);
    let dt = b.time - a.time;
    let u = (t - a.time) / dt;
    (a.mass + (b.mass - a.mass) * u, a.cg_from_aft + (b.cg_from_aft - a.cg_from_aft) * u,
     (b.mass - a.mass) / dt, (b.cg_from_aft - a.cg_from_aft) / dt)
}

/// Motor CG forward of its aft end (m) and its rate, for either law.
fn motor_cg_at(motor: &MotorSpec, t: f64) -> (f64, f64) {
    match motor.mass_table.as_deref() {
        Some(tbl) => { let (_, cg, _, dcg) = mass_table_at(tbl, t); (cg, dcg) }
        None => (motor.length / 2.0, 0.0),
    }
}

/// Certified Estes C6 record (oracle values from motorDatabase.ts).
pub fn estes_c6_motor() -> MotorSpec {
    MotorSpec {
        designation: "Estes C6".to_string(),
        diameter: 0.018,
        length: 0.070,
        burn_time: 1.86,
        propellant_mass: 0.0125,
        total_mass: 0.0248,
        dry_mass: 0.0123,
        max_thrust: 14.2,
        thrust_curve: vec![
            ThrustPoint { time: 0.0, thrust: 0.0 },
            ThrustPoint { time: 0.08, thrust: 4.5 },
            ThrustPoint { time: 0.18, thrust: 14.2 },
            ThrustPoint { time: 0.28, thrust: 8.5 },
            ThrustPoint { time: 0.50, thrust: 4.8 },
            ThrustPoint { time: 1.00, thrust: 4.4 },
            ThrustPoint { time: 1.50, thrust: 4.2 },
            ThrustPoint { time: 1.86, thrust: 0.0 },
        ],
        mass_table: None,
    }
}

pub fn validate_motor_spec(motor: &MotorSpec) -> Result<(), String> {
    let what = if motor.designation.is_empty() { "motor".to_string() } else { format!("motor '{}'", motor.designation) };
    if !(motor.burn_time.is_finite() && motor.burn_time > 0.0) {
        return Err(format!("motor validation: {} burnTime must be finite and positive (got {})", what, motor.burn_time));
    }
    if !(motor.propellant_mass.is_finite() && motor.propellant_mass > 0.0) {
        return Err(format!("motor validation: {} propellantMass must be finite and positive (got {})", what, motor.propellant_mass));
    }
    if !(motor.diameter.is_finite() && motor.diameter > 0.0) {
        return Err(format!("motor validation: {} diameter must be finite and positive (got {})", what, motor.diameter));
    }
    if !(motor.length.is_finite() && motor.length > 0.0) {
        return Err(format!("motor validation: {} length must be finite and positive (got {})", what, motor.length));
    }
    let wet_err = (motor.total_mass - (motor.dry_mass + motor.propellant_mass)).abs();
    if wet_err > 1e-9 * 1e-12f64.max(motor.total_mass) {
        return Err(format!("motor validation: {} wet/dry/propellant identity violated", what));
    }
    if motor.thrust_curve.len() < 2 {
        return Err(format!("motor validation: {} thrust curve needs at least two points", what));
    }
    if let Some(tbl) = motor.mass_table.as_deref() {
        if tbl.len() < 2 || tbl[0].time != 0.0 {
            return Err(format!("motor validation: {} mass table needs at least two points starting at t = 0", what));
        }
        for i in 0..tbl.len() {
            let p = tbl[i];
            if !(p.time.is_finite() && p.mass.is_finite() && p.mass > 0.0 && p.cg_from_aft.is_finite() && p.cg_from_aft >= 0.0 && p.cg_from_aft <= motor.length) {
                return Err(format!("motor validation: {} mass table point {} needs finite time, positive mass and a CG inside the motor length", what, i));
            }
            if i > 0 && !(p.time > tbl[i - 1].time) {
                return Err(format!("motor validation: {} mass table times must strictly increase (point {})", what, i));
            }
        }
        let (first, last) = (tbl[0].mass, tbl[tbl.len() - 1].mass);
        if (first - motor.total_mass).abs() > 1e-6 * motor.total_mass || (last - motor.dry_mass).abs() > 1e-6 * motor.total_mass.max(motor.dry_mass) {
            return Err(format!("motor validation: {} mass table must start at the loaded mass and end at the dry mass", what));
        }
    }
    for i in 0..motor.thrust_curve.len() {
        let p = &motor.thrust_curve[i];
        if !p.time.is_finite() || !p.thrust.is_finite() || p.thrust < 0.0 {
            return Err(format!("motor validation: {} thrust point {} must carry finite time and nonnegative thrust", what, i));
        }
        if i > 0 && !(p.time > motor.thrust_curve[i - 1].time) {
            return Err(format!("motor validation: {} thrust times must strictly increase (point {})", what, i));
        }
    }
    if motor.thrust_curve[0].time != 0.0 {
        return Err(format!("motor validation: {} thrust curve must start at t=0", what));
    }
    if motor.thrust_curve[motor.thrust_curve.len() - 1].time != motor.burn_time {
        return Err(format!("motor validation: {} thrust curve must end exactly at burnTime", what));
    }
    if motor.thrust_curve[0].thrust != 0.0 || motor.thrust_curve[motor.thrust_curve.len() - 1].thrust != 0.0 {
        return Err(format!("motor validation: {} thrust curve endpoints must be zero (mass-flow continuity)", what));
    }
    let impulse = motor_total_impulse_value(motor);
    if !impulse.is_finite() || impulse <= 0.0 {
        return Err(format!("motor thrust curve must deliver a finite positive total impulse (got {impulse})"));
    }
    Ok(())
}

fn motor_thrust_at(motor: &MotorSpec, t: f64) -> f64 {
    if !t.is_finite() {
        panic!("motor query: time must be finite");
    }
    if t <= 0.0 || t >= motor.burn_time {
        return 0.0;
    }
    let curve = &motor.thrust_curve;
    for i in 0..curve.len() - 1 {
        let p1 = &curve[i];
        let p2 = &curve[i + 1];
        if t >= p1.time && t <= p2.time {
            let dt = p2.time - p1.time;
            if dt <= 0.0 {
                return p1.thrust;
            }
            let f = (t - p1.time) / dt;
            return p1.thrust + f * (p2.thrust - p1.thrust);
        }
    }
    0.0
}

fn integrate_thrust_curve(motor: &MotorSpec, t: f64) -> f64 {
    if !t.is_finite() {
        panic!("motor query: time must be finite");
    }
    let curve = &motor.thrust_curve;
    if curve.len() < 2 {
        return 0.0;
    }
    let end = t.max(0.0).min(motor.burn_time);
    let mut impulse = 0.0;
    for i in 0..curve.len() - 1 {
        let a = &curve[i];
        let b = &curve[i + 1];
        if end <= a.time {
            break;
        }
        let seg_end = end.min(b.time);
        if seg_end <= a.time {
            continue;
        }
        let f = (seg_end - a.time) / (b.time - a.time);
        let thrust_end = a.thrust + f * (b.thrust - a.thrust);
        impulse += 0.5 * (a.thrust + thrust_end) * (seg_end - a.time);
    }
    impulse
}

/// Total curve impulse without the legacy panic, for shared motor validation.
pub(crate) fn motor_total_impulse_value(motor: &MotorSpec) -> f64 {
    integrate_thrust_curve(motor, motor.burn_time)
}

fn motor_impulse_total(motor: &MotorSpec) -> f64 {
    let ci = integrate_thrust_curve(motor, motor.burn_time);
    if !ci.is_finite() || ci <= 0.0 {
        panic!("motor depletion: thrust curve delivers no finite positive impulse — validate the motor record");
    }
    ci
}

fn motor_mass_flow_at(motor: &MotorSpec, t: f64) -> f64 {
    if !t.is_finite() {
        panic!("motor query: time must be finite");
    }
    if let Some(tbl) = motor.mass_table.as_deref() {
        return mass_table_at(tbl, t).2;
    }
    if !(t >= 0.0) || t >= motor.burn_time {
        return 0.0;
    }
    let total = motor_impulse_total(motor);
    -motor.propellant_mass * motor_thrust_at(motor, t) / total
}

fn motor_mass_at(motor: &MotorSpec, t: f64) -> (f64, f64) {
    if !t.is_finite() {
        panic!("motor query: time must be finite");
    }
    if let Some(tbl) = motor.mass_table.as_deref() {
        let m = mass_table_at(tbl, t).0;
        return (m, (m - motor.dry_mass).max(0.0));
    }
    if t <= 0.0 {
        return (motor.total_mass, motor.propellant_mass);
    }
    if t >= motor.burn_time {
        return (motor.dry_mass, 0.0);
    }
    let total = motor_impulse_total(motor);
    let delivered = integrate_thrust_curve(motor, t);
    let prop = motor.propellant_mass * (1.0 - delivered / total).max(0.0).min(1.0);
    (motor.dry_mass + prop, prop)
}

// ---------------------------------------------------------------------------
// Vehicle (precomputed geometry/aero; see module docs)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Parachute {
    pub diameter: f64,
    pub cd: f64,
}

/// Supersonic treatment of a contracting afterbody (boattail).
///
/// `Attached` keeps the subsonic slender-body/area-rule term at all Mach
/// (normal force proportional to dS/dx, hence negative lift on a boattail in
/// attached flow).
///
/// `Suppressed` drops the contracting term above the blend band. This is an
/// explicitly qualified **interim model-form assumption**, not a validated
/// separation model and not a conservative stability bound. A separated base
/// wake does not establish zero pressure-derived normal force over the whole
/// boattail; MIL-HDBK-762 §5-3.1.2 (printed p. 5-12) retains negative
/// boattail loading and directs supersonic estimates to component data. No
/// source supporting zero lift for every supersonic boattail was established,
/// so the original source-supported-suppression condition is literally unmet.
/// The better ARCAS total CP does not isolate boattail physics; compensation
/// between terms is possible. Both arms are retained; no arbitrary partial
/// factor is introduced. A later general model needs geometry- and
/// Mach-dependent evidence.
///
/// Stability fix; supersonic CP not validated to the ARCAS band. ARCAS CP/CNα gate remains FAIL. Supersonic boattail lift is suppressed as an interim approximation; the attached sensitivity arm is retained.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BoattailLift {
    Suppressed,
    Attached,
}

/// One fin set's published-law inputs. `cna_per_rad` is the signed subsonic
/// Barrowman fin-group slope for this set (body interference included);
/// `cp_station_m` is its CP station from the nose.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FinNormalSet {
    pub cna_per_rad: f64,
    pub cp_station_m: f64,
    pub aspect_ratio: f64,
    pub leading_edge_cos: f64,
}

/// Prepared inputs for the published supersonic normal law (Option B).
///
/// `body_positive_*` are the non-fin contributions with positive CNalpha
/// (nose and diameter increases; the sum telescopes to 2·(dmax/dref)²).
/// `body_attached_*` are all non-fin contributions, i.e. the legacy group
/// including the boattail's negative slender-body term.
#[derive(Clone, Debug, PartialEq)]
pub struct SupersonicNormal {
    pub fin_sets: Vec<FinNormalSet>,
    pub body_positive_cna: f64,
    pub body_positive_moment: f64,
    pub body_positive_abs_cna: f64,
    pub body_attached_cna: f64,
    pub body_attached_moment: f64,
    pub body_attached_abs_cna: f64,
    pub boattail_lift: BoattailLift,
}

impl SupersonicNormal {
    pub fn body_positive_cp(&self) -> f64 {
        self.body_positive_moment / self.body_positive_cna
    }
    pub fn body_attached_cp(&self) -> f64 {
        self.body_attached_moment / self.body_attached_cna
    }
}

#[derive(Clone, Debug)]
pub struct Vehicle {
    /// At dry CG, in body (pitch, roll, yaw) order. None for geometry-free fixtures.
    pub dry_inertia_b: Option<Vec3>,
    pub damping: DampingGeometry,
    pub dry_mass: f64,
    pub cg_from_nose: f64,
    pub total_length: f64,
    pub ref_diameter: f64,
    pub cna_body: f64,
    pub cna_fins: f64,
    /// Signed Σ(CNalpha*x), about the nose. A zero-force group may carry a couple.
    pub body_first_moment: f64,
    pub fin_first_moment: f64,
    /// Σ|CNalpha_i| within each group, retained before cancellation.
    pub body_abs_cna: f64,
    pub fin_abs_cna: f64,
    pub motor_aft_station_from_nose: f64,
    pub drogue: Option<Parachute>,
    pub main_chute: Option<Parachute>,
    /// Drag tables as Cd values at mach = i*4/(n-1) (mirrors TS dragCurves).
    pub aero_powered_cd: Vec<f64>,
    pub aero_coasting_cd: Vec<f64>,
    /// Published supersonic normal-law inputs. `None` keeps the legacy
    /// fin-only Mach law exactly (all pre-existing fixtures and call sites).
    pub supersonic_normal: Option<SupersonicNormal>,
    /// Air brakes (coverage-10pct R10). `None` flies exactly as before.
    pub airbrakes: Option<Airbrakes>,
}

/// Air brakes: extra axial drag `CD_b(level, Mach) · A_b` added to the airframe
/// drag while deployed (never under a canopy). The deployment level is either a
/// time schedule or an apogee-targeting controller.
#[derive(Clone, Debug)]
pub struct Airbrakes {
    /// Reference area the brake CD is defined on, m².
    pub ref_area_m2: f64,
    /// Deployment levels (ascending, 0..=1) of the CD table rows.
    pub levels: Vec<f64>,
    /// Mach values (ascending) of the CD table columns.
    pub machs: Vec<f64>,
    /// `cd[i][j]` at `levels[i]`, `machs[j]`; the table includes the level-0
    /// row so a closed brake can carry its own residual drag.
    pub cd: Vec<Vec<f64>>,
    pub mode: AirbrakeMode,
    /// When deployed (level > 0) the table CD·A replaces the airframe drag
    /// instead of adding to it (the table then holds whole-vehicle drag).
    pub override_airframe: bool,
}

#[derive(Clone, Debug)]
pub enum AirbrakeMode {
    /// `(time since launch s, level)` points, interpolated linearly; level 0
    /// outside the schedule.
    Schedule(Vec<(f64, f64)>),
    /// After burnout, while climbing, deploy in proportion to the predicted
    /// overshoot of `target_agl_m` (predicted with the brakes closed, vertical
    /// quadratic-drag coast), full open at `band_m` overshoot.
    TargetApogee { target_agl_m: f64, band_m: f64 },
}

fn interp_clamped(xs: &[f64], x: f64) -> (usize, f64) {
    if xs.len() < 2 || x <= xs[0] { return (0, 0.0); }
    if x >= xs[xs.len() - 1] { return (xs.len() - 2, 1.0); }
    let mut i = 0;
    while x > xs[i + 1] { i += 1; }
    (i, (x - xs[i]) / (xs[i + 1] - xs[i]))
}

impl Airbrakes {
    /// Brake CD at a deployment level and Mach (bilinear, clamped).
    pub fn cd_at(&self, level: f64, mach: f64) -> f64 {
        let (i, u) = interp_clamped(&self.levels, level);
        let (j, w) = interp_clamped(&self.machs, mach);
        let i1 = (i + 1).min(self.levels.len() - 1);
        let j1 = (j + 1).min(self.machs.len() - 1);
        let a = self.cd[i][j] * (1.0 - w) + self.cd[i][j1] * w;
        let b = self.cd[i1][j] * (1.0 - w) + self.cd[i1][j1] * w;
        a * (1.0 - u) + b * u
    }

    /// Deployment level 0..=1 for the current state. `airframe_cd_area` is the
    /// airframe CD·A (m²) the controller uses to predict the closed-brake coast.
    pub fn level(&self, t: f64, agl_m: f64, v_up: f64, powered: bool, density: f64, mass: f64, airframe_cd_area: f64) -> f64 {
        match &self.mode {
            AirbrakeMode::Schedule(pts) => {
                if pts.is_empty() || t < pts[0].0 || t > pts[pts.len() - 1].0 { return 0.0; }
                let ts: Vec<f64> = pts.iter().map(|p| p.0).collect();
                let (k, u) = interp_clamped(&ts, t);
                let k1 = (k + 1).min(pts.len() - 1);
                (pts[k].1 * (1.0 - u) + pts[k1].1 * u).clamp(0.0, 1.0)
            }
            AirbrakeMode::TargetApogee { target_agl_m, band_m } => {
                if powered || !(v_up > 0.0) { return 0.0; }
                let k = density * airframe_cd_area / (2.0 * mass);
                let rise = if k > 0.0 { (1.0 + k * v_up * v_up / G0).ln() / (2.0 * k) } else { v_up * v_up / (2.0 * G0) };
                ((agl_m + rise - target_agl_m) / band_m).clamp(0.0, 1.0)
            }
        }
    }

    pub fn validate(&self) -> Result<(), String> {
        let ok_axis = |v: &[f64]| v.len() >= 2 && v.windows(2).all(|w| w[1] > w[0]) && v.iter().all(|x| x.is_finite());
        if !(self.ref_area_m2 > 0.0 && self.ref_area_m2.is_finite()) { return Err("air brakes: reference area must be positive".into()); }
        if !ok_axis(&self.levels) || self.levels[0] != 0.0 || self.levels[self.levels.len() - 1] != 1.0 {
            return Err("air brakes: CD table levels must rise strictly from 0 to 1".into());
        }
        if !ok_axis(&self.machs) || self.machs[0] < 0.0 { return Err("air brakes: CD table Mach values must rise strictly from ≥ 0".into()); }
        if self.cd.len() != self.levels.len() || self.cd.iter().any(|r| r.len() != self.machs.len() || r.iter().any(|c| !(c.is_finite() && *c >= 0.0))) {
            return Err("air brakes: CD table must be levels × Mach, finite and non-negative".into());
        }
        match &self.mode {
            AirbrakeMode::Schedule(p) => {
                if p.is_empty() || !p.windows(2).all(|w| w[1].0 > w[0].0) || p.iter().any(|x| !(x.0.is_finite() && x.1 >= 0.0 && x.1 <= 1.0)) {
                    return Err("air brakes: schedule times must rise and levels lie in 0..1".into());
                }
            }
            AirbrakeMode::TargetApogee { target_agl_m, band_m } => {
                if !(target_agl_m.is_finite() && *target_agl_m > 0.0 && band_m.is_finite() && *band_m > 0.0) {
                    return Err("air brakes: target apogee and band must be positive".into());
                }
            }
        }
        Ok(())
    }
}

impl Vehicle {
    /// Vehicle reference area. Mirrors TS `(Math.PI / 4) * Math.pow(d, 2)`:
    /// the square is rounded first, and `(PI / 4) * d * d` would differ by one ULP.
    pub fn ref_area(&self) -> f64 {
        (PI / 4.0) * (self.ref_diameter * self.ref_diameter)
    }
    pub(crate) fn r_body(&self) -> f64 {
        self.ref_diameter / 2.0
    }

    /// True when this vehicle carries a dual-deploy drogue distinct from (and
    /// smaller in drag area than) its main canopy, or a drogue-only recovery.
    /// Single-deploy rockets (where `drogue` mirrors `main_chute`) return false.
    pub fn has_distinct_drogue(&self) -> bool {
        let Some(d) = self.drogue.as_ref() else { return false };
        match self.main_chute.as_ref() {
            None => true,
            Some(m) => {
                let d_cda = d.cd * d.diameter * d.diameter;
                let m_cda = m.cd * m.diameter * m.diameter;
                d_cda < m_cda * 0.99
            }
        }
    }

    /// Separated-airframe broadside tumbling crossflow drag area `Cd_tumble * D * L` (m²).
    pub(crate) fn drogue_tumble_cda(&self) -> f64 {
        if self.ref_diameter > 0.0 && self.total_length > 0.0 {
            DROGUE_BODY_TUMBLE_CD * self.ref_diameter * self.total_length
        } else {
            0.0
        }
    }

    /// Maximum Mach covered by this vehicle's drag table (`powered` or `coasting`).
    /// Standard 25-station tables cover `[0, 4.0]` at 1/6 Mach spacing;
    /// standard 37-station tables cover `[0, 6.0]` at 1/6 Mach spacing;
    /// any other table of length `n >= 2` uses the same explicit 1/6 Mach spacing
    /// `(n - 1) / 6.0` (never stretching a non-standard length across `[0, 4.0]`).
    pub fn drag_table_max_mach(&self, powered: bool) -> f64 {
        let n = if powered { self.aero_powered_cd.len() } else { self.aero_coasting_cd.len() };
        match n {
            0 | 1 | LEGACY_DRAG_TABLE_STATIONS => LEGACY_DRAG_TABLE_MAX_MACH,
            DRAG_TABLE_STATIONS => DRAG_TABLE_MAX_MACH,
            _ => (n - 1) as f64 / 6.0,
        }
    }

    /// Normal-force law and boattail-policy identity for run metadata.
    ///
    /// The historical assembly id (`flight-signed-normal-plus-wind-drag-v1`)
    /// is deliberately unchanged; this pair names the normal-force law that
    /// the run actually evaluated and the boattail policy in force.
    pub fn normal_law_identity(&self) -> (&'static str, &'static str) {
        match self.supersonic_normal.as_ref().map(|p| p.boattail_lift) {
            None => ("legacy-finsonly-degrade-v1", "not-applicable"),
            Some(BoattailLift::Suppressed) => {
                ("published-supersonic-normal-v1", "suppressed")
            }
            Some(BoattailLift::Attached) => {
                ("published-supersonic-normal-v1", "attached")
            }
        }
    }
}

/// Estes Alpha fixture with oracle-extracted geometry, Barrowman split, and
/// transonic drag tables (25-pt, from `computeAerodynamicCurves` via node).
pub fn estes_alpha_vehicle() -> Vehicle {
    Vehicle {
        dry_inertia_b: None,
        damping: DampingGeometry::default(),
        dry_mass: 0.04573508529158387,
        cg_from_nose: 0.2871437204338452,
        total_length: 0.476,
        ref_diameter: 0.0248,
        cna_body: 2.0,
        cna_fins: 22.317876312553757,
        body_first_moment: 2.0 * 0.07689,
        fin_first_moment: 22.317876312553757 * 0.4355970197602852,
        body_abs_cna: 2.0,
        fin_abs_cna: 22.317876312553757,
        motor_aft_station_from_nose: 0.476,
        drogue: Some(Parachute { diameter: 0.305, cd: 0.8 }),
        main_chute: Some(Parachute { diameter: 0.305, cd: 0.8 }),
        aero_powered_cd: vec![
            0.8308747162958612, 0.5978521380486111, 0.5332782516853568, 0.5028174737674562,
            0.48758140855833515, 0.49651357206944885, 0.5835581504163732, 0.6794275348435146,
            0.6082405332520077, 0.5650633107611576, 0.5331522923575275, 0.5073497514449606,
            0.4854678885009126, 0.4663654193678908, 0.4493671313190954, 0.4340369003127444,
            0.4200735687677587, 0.4072577732402014, 0.3954226107179084, 0.38443646521351843,
            0.37419244967562176, 0.36460163039707094, 0.35558850222456206, 0.34708784760332406,
            0.3390424690364299,
        ],
        aero_coasting_cd: vec![
            0.9052747162958612, 0.6744910269375001, 0.6166338072409123, 0.5973674737674562,
            0.5978036307805574, 0.6306172757731525, 0.8191581504163732, 0.8721600610341156,
            0.7750607964978169, 0.7098957267245543, 0.6607834729741368, 0.6211873077489014,
            0.5880187448571961, 0.559524407737868, 0.5345992224439264, 0.5124967145782969,
            0.49268630583668216, 0.474775541855583, 0.4584645813681452, 0.44351809479167026,
            0.4297471477655911, 0.41699708742262975, 0.40513917660688703, 0.3940646425728759,
            0.38368032192016116,
        ],
        supersonic_normal: None,
        airbrakes: None,
    }
}

/// Extended drag-table station count (0..=6.0 at 1/6 Mach spacing).
/// Stations 0..=24 coincide bit-for-bit with the legacy 25-station 0..=4.0 grid.
pub const DRAG_TABLE_STATIONS: usize = 37;
/// Extended drag-table and 6-DOF evaluation Mach ceiling.
/// Note: extending the evaluation ceiling to Mach 6.0 does NOT claim
/// flight-validated empirical accuracy above the demonstrated corpus (M <= 3.11).
pub const DRAG_TABLE_MAX_MACH: f64 = 6.0;
const LEGACY_DRAG_TABLE_STATIONS: usize = 25;
const LEGACY_DRAG_TABLE_MAX_MACH: f64 = 4.0;

fn aero_at_mach(mach: f64, powered: bool, vehicle: &Vehicle) -> f64 {
    let cds = if powered { &vehicle.aero_powered_cd } else { &vehicle.aero_coasting_cd };
    let n = cds.len();
    if n == 0 {
        return 0.35;
    }
    if n == 1 || mach <= 0.0 {
        return cds[0];
    }
    // Exact 1/6 Mach spacing for all supported grids:
    // - 25 stations -> [0, 4.0] (legacy)
    // - 37 stations -> [0, 6.0] (extended)
    // - any other n >= 2 -> [0, (n - 1) / 6.0] without warping the Mach axis.
    // Computing `mach / 4.0 * 24.0` keeps every M <= 4.0 lookup bit-for-bit
    // identical to the legacy 25-station [0, 4.0] grid.
    let mach_max = vehicle.drag_table_max_mach(powered);
    if mach >= mach_max {
        return cds[n - 1];
    }
    let pos = mach / LEGACY_DRAG_TABLE_MAX_MACH * (LEGACY_DRAG_TABLE_STATIONS - 1) as f64;
    let i = (pos.floor() as usize).min(n - 2);
    let f = pos - i as f64;
    cds[i] + f * (cds[i + 1] - cds[i])
}

/// Support limits of the existing CP-times-lateral-force formulation, not
/// empirical accuracy tolerances. The absolute floor inherits aero.rs's 1e-4
/// denominator policy (/rad); equality is accepted here. The relative guard
/// rejects C <= 64*epsilon*Σ|weighted CNalpha_i| before division.
pub const NORMAL_SLOPE_SUPPORT_FLOOR: f64 = 1e-4;
pub const NORMAL_CANCELLATION_ULPS: f64 = 64.0;

/// Below this Mach the legacy expression is used unchanged (bit-identical).
pub const NORMAL_LEGACY_FULL_MACH: f64 = 0.8;
/// From this Mach the published supersonic groups are used unblended.
pub const NORMAL_SUPERSONIC_FULL_MACH: f64 = 1.2;

#[derive(Clone, Copy, Debug, Default)]
struct NormalGroups {
    cna: f64,
    moment: f64,
    abs_cna: f64,
}

fn legacy_normal_groups(mach: f64, vehicle: &Vehicle) -> NormalGroups {
    // The legacy law in full: fin-only 1/sqrt(M^2-1) degradation. M <= 0.8
    // (degrade = 1) is the exact expression the pre-existing fixtures pin.
    let degrade = if !mach.is_finite() || mach <= 1.0 {
        1.0
    } else {
        1.0f64.min(1.0 / (mach * mach - 1.0).sqrt())
    };
    NormalGroups {
        cna: vehicle.cna_body + vehicle.cna_fins * degrade,
        moment: vehicle.body_first_moment + vehicle.fin_first_moment * degrade,
        abs_cna: vehicle.body_abs_cna + vehicle.fin_abs_cna * degrade.abs(),
    }
}

fn body_supersonic_groups(params: &SupersonicNormal) -> NormalGroups {
    match params.boattail_lift {
        BoattailLift::Suppressed => NormalGroups {
            cna: params.body_positive_cna,
            moment: params.body_positive_moment,
            abs_cna: params.body_positive_abs_cna,
        },
        BoattailLift::Attached => NormalGroups {
            cna: params.body_attached_cna,
            moment: params.body_attached_moment,
            abs_cna: params.body_attached_abs_cna,
        },
    }
}

fn fin_groups_at(mach: f64, sets: &[FinNormalSet]) -> NormalGroups {
    let mut out = NormalGroups::default();
    for set in sets {
        let cna = set.cna_per_rad
            * crate::aero::published_fin_lift_slope_ratio(
                mach,
                set.aspect_ratio,
                set.leading_edge_cos,
            );
        out.cna += cna;
        out.moment += cna * set.cp_station_m;
        out.abs_cna += cna.abs();
    }
    out
}

/// Shape-preserving cubic Hermite, with Mach derivatives scaled by `width`.
/// Fritsch & Carlson, "Monotone Piecewise Cubic Interpolation", SIAM J.
/// Numer. Anal. 17(2), 238–246 (1980), doi:10.1137/0717021: zero tangents
/// opposing the secant, then project (alpha, beta) into the radius-3 circle.
/// This sufficient monotonicity condition bounds each group by its endpoints.
/// Original endpoint derivatives (and C1 joins) survive when limiting is inactive;
/// a limited endpoint need not match the exterior derivative, including its cusp.
fn hermite(t: f64, q0: f64, q1: f64, mut m0: f64, mut m1: f64, width: f64) -> f64 {
    let secant = (q1 - q0) / width;
    if secant == 0.0 {
        return q0;
    }
    let mut alpha = m0 / secant;
    let mut beta = m1 / secant;
    if alpha < 0.0 {
        m0 = 0.0;
        alpha = 0.0;
    }
    if beta < 0.0 {
        m1 = 0.0;
        beta = 0.0;
    }
    let radius = (alpha * alpha + beta * beta).sqrt();
    if radius > 3.0 {
        let tau = 3.0 / radius;
        m0 = tau * alpha * secant;
        m1 = tau * beta * secant;
    }
    let t2 = t * t;
    let t3 = t2 * t;
    let h00 = 2.0 * t3 - 3.0 * t2 + 1.0;
    let h10 = t3 - 2.0 * t2 + t;
    let h01 = -2.0 * t3 + 3.0 * t2;
    let h11 = t3 - t2;
    let value = h00 * q0 + h10 * width * m0 + h01 * q1 + h11 * width * m1;
    // Roundoff guard only: the limited polynomial is analytically monotone.
    value.clamp(q0.min(q1), q0.max(q1))
}

/// Transonic blend, per fin set: cubic Hermite on CNalpha with the legacy
/// value/slope at M=0.8 (the legacy fin law is constant for M <= 1, so m0 = 0)
/// and the exterior published value/slope at M=1.2, limited for monotonicity.
/// The moment uses the same blended CNalpha and the unchanged set CP.
/// J and CP match exterior values; slopes also match where the limiter is
/// inactive. Anchoring at 1.2 avoids evaluating linear theory through its own
/// M=1 singularity.
fn fin_groups_blended(sets: &[FinNormalSet], t: f64) -> NormalGroups {
    let width = NORMAL_SUPERSONIC_FULL_MACH - NORMAL_LEGACY_FULL_MACH;
    let mut out = NormalGroups::default();
    for set in sets {
        let r1 = crate::aero::published_fin_lift_slope_ratio(
            NORMAL_SUPERSONIC_FULL_MACH,
            set.aspect_ratio,
            set.leading_edge_cos,
        );
        let dr1 = crate::aero::published_fin_lift_slope_ratio_derivative(
            NORMAL_SUPERSONIC_FULL_MACH,
            set.aspect_ratio,
            set.leading_edge_cos,
        );
        let cna = hermite(
            t,
            set.cna_per_rad,
            set.cna_per_rad * r1,
            0.0,
            set.cna_per_rad * dr1,
            width,
        );
        out.cna += cna;
        out.moment += cna * set.cp_station_m;
        out.abs_cna += cna.abs();
    }
    out
}

/// Force/moment groups at one Mach. `None` params or M <= 0.8 return the
/// legacy groups exactly; the caller's legacy branch is unchanged.
fn flight_normal_groups(
    mach: f64,
    vehicle: &Vehicle,
) -> Result<NormalGroups, String> {
    let legacy = legacy_normal_groups(mach, vehicle);
    let Some(params) = vehicle.supersonic_normal.as_ref() else {
        return Ok(legacy);
    };
    if !mach.is_finite() || mach <= NORMAL_LEGACY_FULL_MACH {
        return Ok(legacy);
    }
    let params_finite = params
        .fin_sets
        .iter()
        .all(|s| {
            s.cna_per_rad.is_finite()
                && s.cp_station_m.is_finite()
                && s.aspect_ratio.is_finite()
                && s.aspect_ratio > 0.0
                && s.leading_edge_cos.is_finite()
        })
        && [
            params.body_positive_cna,
            params.body_positive_moment,
            params.body_positive_abs_cna,
            params.body_attached_cna,
            params.body_attached_moment,
            params.body_attached_abs_cna,
        ]
        .iter()
        .all(|x| x.is_finite());
    if !params_finite {
        return Err("flight normal model: nonfinite published supersonic parameters".to_string());
    }
    let body_sup = body_supersonic_groups(params);
    let (body, fin) = if mach >= NORMAL_SUPERSONIC_FULL_MACH {
        (body_sup, fin_groups_at(mach, &params.fin_sets))
    } else {
        let width = NORMAL_SUPERSONIC_FULL_MACH - NORMAL_LEGACY_FULL_MACH;
        let t = (mach - NORMAL_LEGACY_FULL_MACH) / width;
        // Legacy body is constant at the left join and the exterior body is
        // constant at the right join, so both endpoint slopes are zero; the
        // Hermite reduces to the same smooth value transition with a zero
        // derivative on both sides.
        let body = NormalGroups {
            cna: hermite(t, vehicle.cna_body, body_sup.cna, 0.0, 0.0, width),
            moment: hermite(
                t,
                vehicle.body_first_moment,
                body_sup.moment,
                0.0,
                0.0,
                width,
            ),
            abs_cna: hermite(
                t,
                vehicle.body_abs_cna,
                body_sup.abs_cna,
                0.0,
                0.0,
                width,
            ),
        };
        (body, fin_groups_blended(&params.fin_sets, t))
    };
    Ok(NormalGroups {
        cna: body.cna + fin.cna,
        moment: body.moment + fin.moment,
        abs_cna: body.abs_cna + fin.abs_cna,
    })
}

fn normal_slope_at_mach(mach: f64, vehicle: &Vehicle) -> Result<(f64, f64, f64), String> {
    if ![vehicle.cna_body, vehicle.cna_fins, vehicle.body_first_moment,
        vehicle.fin_first_moment, vehicle.body_abs_cna, vehicle.fin_abs_cna]
        .iter().all(|x| x.is_finite())
        || vehicle.body_abs_cna < 0.0 || vehicle.fin_abs_cna < 0.0
    {
        return Err("flight normal model: nonfinite signed force/moment sums or invalid absolute slope".to_string());
    }
    // M <= 0.8 keeps the existing Mach law exactly; above it the prepared
    // published-law groups replace the fin-only 1/sqrt(M^2-1) expression.
    let groups = flight_normal_groups(mach, vehicle)?;
    let total = groups.cna;
    let moment = groups.moment;
    let abs_sum = groups.abs_cna;
    if !total.is_finite() || !moment.is_finite() || !abs_sum.is_finite()
        || total < NORMAL_SLOPE_SUPPORT_FLOOR
        || total <= NORMAL_CANCELLATION_ULPS * f64::EPSILON * abs_sum
    {
        return Err(format!("flight normal model: unsupported total CNalpha {total}; requires finite C >= {NORMAL_SLOPE_SUPPORT_FLOOR} and C > 64*epsilon*sumAbs ({abs_sum})"));
    }
    let cp = moment / total;
    if !cp.is_finite() {
        return Err("flight normal model: derived CP is nonfinite".to_string());
    }
    Ok((total, cp, moment))
}

/// Diagnostic access to the flight normal law at one Mach, without a state.
/// Returns `(CNalpha, CP, first moment)` about the nose.
pub fn flight_normal_at_mach(
    mach: f64,
    vehicle: &Vehicle,
) -> Result<(f64, f64, f64), String> {
    normal_slope_at_mach(mach, vehicle)
}

struct Refined {
    /// Reported event time: the midpoint of the final bisection bracket.
    pub time: f64,
    /// State at the reported midpoint.
    pub state: RigidState,
    /// State at the crossed side of the bracket (used for simultaneous-tie
    /// predicate checks; never reported as the event time).
    pub crossed_state: RigidState,
}
// ---------------------------------------------------------------------------

struct FlightLoads {
    loads: Loads,
    airspeed: f64,
    mach: f64,
    q_inf: f64,
    alpha_total_deg: f64,
    /// Incidence counted toward the free-flight envelope (deg): 0 on the rail,
    /// under a canopy, or while aero forces are negligible.
    envelope_alpha_deg: f64,
    drag_axial: f64,
    thrust: f64,
    diagnostic: FlightLoadsDiagnostic,
}

/// Values consumed by the flight driver, independent of legacy diagnostics.
/// Conversion moves already computed values without new physical arithmetic.
pub(crate) struct DriverLoads {
    pub(crate) loads: Loads,
    pub(crate) airspeed: f64,
    pub(crate) mach: f64,
    pub(crate) q_inf: f64,
    pub(crate) alpha_total_deg: f64,
    pub(crate) envelope_alpha_deg: f64,
    pub(crate) drag_axial: f64,
    pub(crate) thrust: f64,
    /// Capture-only legacy metadata; absent for candidate providers and probes.
    pub(crate) legacy_diagnostic: Option<FlightLoadsDiagnostic>,
}

impl From<FlightLoads> for DriverLoads {
    fn from(fl: FlightLoads) -> Self {
        fl.into_driver(false)
    }
}

impl FlightLoads {
    fn into_driver(self, record: bool) -> DriverLoads {
        let fl = self;
        DriverLoads {
            loads: fl.loads,
            airspeed: fl.airspeed,
            mach: fl.mach,
            q_inf: fl.q_inf,
            alpha_total_deg: fl.alpha_total_deg,
            envelope_alpha_deg: fl.envelope_alpha_deg,
            drag_axial: fl.drag_axial,
            thrust: fl.thrust,
            legacy_diagnostic: if record { Some(fl.diagnostic) } else { None },
        }
    }
}

/// A callback can evaluate speculative stages as well as committed-state reads.
/// These labels describe purpose, not scientific or committed-path validity.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum LoadPhase {
    EndpointProbe,
    BurnoutRoot,
    ProfileBurnoutRead,
    EventRefinement(AstraeaEvent),
    RailExit,
    MacroSample,
    TouchdownSample,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct LoadContext {
    // The unchanged legacy evaluator ignores purpose; native diagnostics may inspect it.
    pub(crate) phase: LoadPhase,
    pub(crate) time: f64,
    pub(crate) drogue_deployed: bool,
    pub(crate) main_deployed: bool,
    pub(crate) rail_bound: bool,
    pub(crate) launch_altitude_asl: f64,
    pub(crate) wind_speed_surface: f64,
    pub(crate) wind_azimuth_deg: f64,
    pub(crate) fin_cant_rad: f64,
    pub(crate) drag_cd_scale: f64,
    pub(crate) main_deploy_time: Option<f64>,
    pub(crate) main_inflation_duration_s: f64,
}

/// Native-only inspection of the actual production assembly, not a second RHS.
/// Stations are meters aft of the nose; body +Y is noseward; force_n is ENU.
/// CNalpha is the added body-normal slope alongside wind-axis drag in this model.
#[derive(Clone, Debug, PartialEq)]
pub struct FlightLoadsDiagnostic {
    pub model_id: &'static str,
    /// Normal-force law identity, distinct from the historical assembly id.
    pub normal_law_id: &'static str,
    /// Boattail policy in force (`suppressed`, `attached`, or `not-applicable`).
    pub boattail_policy: &'static str,
    /// Fin-interference station rule that produced the Barrowman fin slope.
    pub fin_interference_id: &'static str,
    pub cna_body: f64,
    pub cna_fins: f64,
    pub body_first_moment: f64,
    pub fin_first_moment: f64,
    pub cna: f64,
    pub first_moment: f64,
    pub cp: f64,
    pub combined_cg: f64,
    pub ref_area: f64,
    pub ref_diameter: f64,
    pub mach: f64,
    pub alpha_total_deg: f64,
    pub q_inf: f64,
    pub drag_wind_axis: f64,
    pub aero_force_body: Vec3,
    pub static_moment_body: Vec3,
    pub damping_moment_body: Vec3,
    pub total_moment_body: Vec3,
    pub validity: StageValidity,
    pub recovery: bool,
    pub rail_bound: bool,
    pub powered: bool,
}

/// Diagnostic access only: same preparation carrier and exact production loads.
/// No browser dispatch or display-telemetry schema is added by this function.
#[allow(clippy::too_many_arguments)]
pub fn diagnose_flight_loads(
    t_stage: f64, st: &RigidState, drogue: bool, main: bool, rail_bound: bool,
    launch_altitude_asl: f64, wind_speed: f64, wind_azimuth: f64, fin_cant: f64,
    vehicle: &Vehicle, motor: &MotorSpec, drag_scale: f64,
) -> Result<FlightLoadsDiagnostic, String> {
    Ok(compute_flight_loads(t_stage, st, drogue, main, rail_bound,
        launch_altitude_asl, wind_speed, wind_azimuth, fin_cant,
        vehicle, motor, drag_scale)?.diagnostic)
}

fn domain_worst(a: Option<StageValidity>, b: Option<StageValidity>) -> Option<StageValidity> {
    if a == Some(StageValidity::Unsupported) || b == Some(StageValidity::Unsupported) {
        return Some(StageValidity::Unsupported);
    }
    if a == Some(StageValidity::Extrapolated) || b == Some(StageValidity::Extrapolated) {
        return Some(StageValidity::Extrapolated);
    }
    a.or(b)
}

/// Mechanical/flow state shared by the legacy assembly and the native candidate
/// provider. The dry tensor is constant and motor properties vary over time.
/// It contains no aerodynamic coefficient law, no CP and no calibration.
pub(crate) struct StageMechanics {
    pub(crate) jet_damping: f64,
    pub(crate) alt_asl: f64,
    pub(crate) density: f64,
    pub(crate) speed_of_sound: f64,
    pub(crate) powered: bool,
    pub(crate) thrust: f64,
    pub(crate) mass: f64,
    /// `{pitch, roll, yaw}` principal inertia about the instantaneous CG.
    pub(crate) inertia_b: Vec3,
    pub(crate) inertia_dot_b: Vec3,
    /// `R_NB` (body -> navigation) for the supplied attitude.
    pub(crate) r_nb: [[f64; 3]; 3],
    pub(crate) wind_n: Vec3,
    pub(crate) rel_body: Vec3,
    pub(crate) airspeed: f64,
    pub(crate) mach: f64,
    pub(crate) q_inf: f64,
    /// Legacy V8-`atan2` total incidence (rad), used for legacy labels/metrics.
    pub(crate) alpha_total: f64,
    pub(crate) lat_speed: f64,
    /// Instantaneous CG station (m aft of the nose), legacy mass model.
    pub(crate) cg_from_nose: f64,
}

/// Optional physics inputs a product run may select (R42). `None` terms are the
/// ordinary product path; the resolver below is the single source of truth for
/// which terms are active and for what the result's run manifest reports.
#[doc(hidden)]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DiagnosticTerms {
    /// Add `A_e * (p_ref - p_amb(h))` to motor thrust while powered, with
    /// `p_amb` taken from the active atmosphere: the product ISA pressure when
    /// `atmosphere` is absent, the anchored pressure when present.
    pub thrust_pressure: Option<ThrustPressureTerm>,
    /// Replace the retained ISA density, speed of sound and pressure with the
    /// hydrostatically consistent, launch-temperature-anchored lapse.
    pub atmosphere: Option<LaunchAnchoredAtmosphere>,
    /// A measured column (`atmosphereTable`); when present it replaces both
    /// the anchored lapse and ISA for density, speed of sound and pressure.
    pub measured: Option<MeasuredAtmosphere>,
    /// A layered wind profile (`windTable`); when present it replaces the
    /// surface power-law wind at every altitude.
    pub wind: Option<WindProfile>,
    /// Optional high-altitude inverse-square gravity `g(h)` and ENU Coriolis acceleration.
    pub geodetic: Option<GeodeticTerms>,
    /// Disable tumbling-airframe broadside crossflow drag during dual-deploy drogue descent.
    /// Default (`false`) enables physical broadside tumbling drag under distinct drogues.
    pub disable_drogue_tumble_drag: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GeodeticTerms {
    pub enable_gravity_alt: bool,
    pub launch_latitude_rad: Option<f64>,
}

#[doc(hidden)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ThrustPressureTerm {
    pub exit_area_m2: f64,
    pub reference_pressure_pa: f64,
}

/// Site-anchored standard atmosphere: `T(h) = T_s - L (h - h_s)` from the site
/// to 11 km ASL, isothermal above; pressure from the same lapse so the column
/// is hydrostatically consistent (R41 amendment 1).
#[doc(hidden)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LaunchAnchoredAtmosphere {
    pub site_altitude_m: f64,
    pub site_temperature_k: f64,
}

impl DiagnosticTerms {
    /// Fail closed: a malformed term is an error, never a silent fallback to
    /// the product path.
    pub fn validate(&self) -> Result<(), String> {
        if let Some(t) = &self.thrust_pressure {
            if !(t.exit_area_m2.is_finite() && t.exit_area_m2 >= 0.0) {
                return Err("diagnostic thrust pressure: exit area must be finite and >= 0".into());
            }
            if !(t.reference_pressure_pa.is_finite() && t.reference_pressure_pa > 0.0) {
                return Err("diagnostic thrust pressure: reference pressure must be finite and > 0".into());
            }
        }
        if let Some(a) = &self.atmosphere {
            if !(a.site_altitude_m.is_finite() && a.site_temperature_k.is_finite()) {
                return Err("diagnostic atmosphere: site altitude and temperature must be finite".into());
            }
            if !(a.site_temperature_k > 0.0) {
                return Err("diagnostic atmosphere: site temperature must be above absolute zero".into());
            }
        }
        Ok(())
    }
}

/// US Standard Atmosphere 1976 pressure only (Pa), unified with the 7-layer
/// geometric-altitude fallback atmosphere. Used by the R41 back-pressure term
/// and the anchored column.
fn isa_pressure_at(altitude: f64) -> f64 {
    crate::calibrated::atmosphere::us76_geometric(altitude).pressure_pa
}

/// `(density kg/m3, speed of sound m/s, pressure Pa)` of the site-anchored
/// lapse. Below the pad the temperature holds at the site value and the
/// pressure at the site value (only reachable on a descent below the pad).
fn anchored_air_at(a: &LaunchAnchoredAtmosphere, altitude_asl_m: f64) -> (f64, f64, f64) {
    let lapse = 0.0065f64;
    let r = 287.05287f64;
    let gamma = 1.4f64;
    let h = altitude_asl_m;
    let hs = a.site_altitude_m;
    let ts = a.site_temperature_k;
    let t11 = if hs < 11000.0 { ts - lapse * (11000.0 - hs) } else { ts };
    let t = if h <= hs {
        ts
    } else if h <= 11000.0 {
        ts - lapse * (h - hs)
    } else {
        t11
    };
    let ps = isa_pressure_at(hs);
    let p = if h <= hs {
        ps
    } else if h <= 11000.0 {
        ps * (t / ts).powf(9.80665 / (r * lapse))
    } else {
        let p11 = if hs < 11000.0 {
            ps * (t11 / ts).powf(9.80665 / (r * lapse))
        } else {
            ps
        };
        p11 * ((-9.80665 * (h - 11000.0)) / (r * t11)).exp()
    };
    (p / (r * t), (gamma * r * t).sqrt(), p)
}

/// Supported launch-site air-temperature domain, °C (R42). A value outside it is
/// a unit error or a typo, not a site: the anchored formula would happily build
/// a fictitious column, so the run is refused instead.
pub const LAUNCH_SITE_TEMPERATURE_MIN_C: f64 = -60.0;
pub const LAUNCH_SITE_TEMPERATURE_MAX_C: f64 = 60.0;
/// Supported flight nozzle-exit-diameter domain, metres (R42). A sanity bound
/// only: the largest exit diameter in the frozen cohort is 0.1524 m and a 1 m
/// exit could add ≈ 79.6 kN in a near-vacuum, far outside anything this app models.
pub const NOZZLE_EXIT_DIAMETER_MAX_M: f64 = 1.0;

/// Resolved optional flight-physics inputs for one run (R42).
///
/// `terms == None` means the product path is exactly the pre-R42 path: every
/// optional input was absent. When present, `terms` carries exactly the same
/// types the R41 research arms used, so the product and the arms cannot drift.
#[doc(hidden)]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FlightPhysicsInputs {
    /// Site altitude that anchors the column (m ASL): the unchanged
    /// `launchAltitudeASL` option, default 0.0.
    pub site_altitude_m: f64,
    /// `Some` when `launchSiteTemperatureC` selected the anchored atmosphere.
    pub site_temperature_k: Option<f64>,
    /// The flight nozzle exit diameter as supplied, verbatim. `None` = not
    /// supplied; `Some(0.0)` = supplied but inactive.
    pub nozzle_exit_diameter_m: Option<f64>,
    /// `Some` when a positive exit diameter adds the back-pressure term.
    pub exit_area_m2: Option<f64>,
    /// Static-test reference ambient pressure (Pa) used by `ThrustPressureTerm` (default 101325 Pa).
    pub thrust_reference_pressure_pa: Option<f64>,
    /// Whether tumbling-airframe broadside drag under distinct dual-deploy drogues is enabled.
    pub drogue_tumble_drag_enabled: bool,
    /// `None` when both inputs are absent.
    pub terms: Option<DiagnosticTerms>,
}

/// Resolve and validate the optional product physics inputs.
///
/// Fail closed: a malformed input is an error, never a silent fallback to the
/// product path. This is the single decision point for the flight loads and for
/// the result's run manifest, so the two cannot disagree.
pub fn flight_physics_inputs(options: &SixDofOptions) -> Result<FlightPhysicsInputs, String> {
    let site_altitude_m = options.launch_altitude_asl.unwrap_or(0.0);
    if !site_altitude_m.is_finite() {
        // Same text the shared option validator uses, so an invalid input keeps
        // the pre-R42 message even though the resolver now reads it first.
        return Err(format!(
            "simulate6DofFlight: option launchAltitudeASL must be finite (got {})",
            format_js_num(site_altitude_m)
        ));
    }

    let site_temperature_k = match options.launch_site_temperature_c {
        None => None,
        Some(c) => {
            if !c.is_finite() {
                return Err(format!(
                    "simulate6DofFlight: launchSiteTemperatureC must be finite (got {})",
                    format_js_num(c)
                ));
            }
            if c < LAUNCH_SITE_TEMPERATURE_MIN_C || c > LAUNCH_SITE_TEMPERATURE_MAX_C {
                return Err(format!(
                    "simulate6DofFlight: launchSiteTemperatureC {} °C is outside the supported launch-site domain [-60, 60] °C",
                    format_js_num(c)
                ));
            }
            let ts = c + 273.15;
            // Same domain as `anchored_air_at`: an isothermal branch needs a
            // positive temperature at 11 km ASL.
            let t11 = if site_altitude_m < 11000.0 {
                ts - 0.0065 * (11000.0 - site_altitude_m)
            } else {
                ts
            };
            if !(ts > 0.0) || !(t11 > 0.0) {
                return Err(format!(
                    "simulate6DofFlight: launchSiteTemperatureC {} °C at launchAltitudeASL {} m leaves no positive lapse column at 11 km ASL",
                    format_js_num(c), format_js_num(site_altitude_m)
                ));
            }
            Some(ts)
        }
    };

    let (nozzle_exit_diameter_m, exit_area_m2) = match options.nozzle_exit_diameter {
        None => (None, None),
        Some(d) => {
            if !d.is_finite() {
                return Err(format!(
                    "simulate6DofFlight: nozzleExitDiameter must be finite (got {})",
                    format_js_num(d)
                ));
            }
            if d < 0.0 {
                return Err(format!(
                    "simulate6DofFlight: nozzleExitDiameter must be nonnegative (got {})",
                    format_js_num(d)
                ));
            }
            if d > NOZZLE_EXIT_DIAMETER_MAX_M {
                return Err(format!(
                    "simulate6DofFlight: nozzleExitDiameter {} m is outside the supported domain (0…1.0 m)",
                    format_js_num(d)
                ));
            }
            // The exact expression the R41 arms used, so equalities stay bit-level.
            let ae = PI * (d / 2.0).powi(2);
            (Some(d), if ae > 0.0 { Some(ae) } else { None })
        }
    };

    let atmosphere = site_temperature_k.map(|site_temperature_k| LaunchAnchoredAtmosphere {
        site_altitude_m,
        site_temperature_k,
    });
    let ref_pressure_pa = match options.thrust_reference_pressure_pa {
        None => 101325.0,
        Some(p) => {
            if !(p.is_finite() && p > 0.0) {
                return Err(format!(
                    "simulate6DofFlight: thrustReferencePressurePa must be finite and positive (got {})",
                    format_js_num(p)
                ));
            }
            p
        }
    };
    let thrust_pressure = exit_area_m2.map(|exit_area_m2| ThrustPressureTerm {
        exit_area_m2,
        reference_pressure_pa: ref_pressure_pa,
    });
    let measured = match &options.atmosphere_table {
        None => None,
        Some(knots) => Some(MeasuredAtmosphere::new(knots, site_altitude_m)?),
    };
    let wind = match &options.wind_table {
        None => None,
        Some(layers) => Some(WindProfile::new(layers, options.wind_speed_scale.unwrap_or(1.0))?),
    };
    let launch_latitude_rad = match options.launch_latitude_deg {
        None => None,
        Some(lat) => {
            if !lat.is_finite() || !(-90.0..=90.0).contains(&lat) {
                return Err(format!(
                    "simulate6DofFlight: launchLatitudeDeg must be finite in [-90, 90] (got {})",
                    format_js_num(lat)
                ));
            }
            Some(lat * PI / 180.0)
        }
    };
    let enable_gravity_alt = match options.enable_geodetic_high_alt {
        Some(flag) => flag,
        None => launch_latitude_rad.is_some(),
    };
    let geodetic = if enable_gravity_alt || launch_latitude_rad.is_some() {
        Some(GeodeticTerms {
            enable_gravity_alt,
            launch_latitude_rad,
        })
    } else {
        None
    };
    let disable_drogue_tumble_drag = options.enable_drogue_tumble_drag == Some(false);
    let terms = if atmosphere.is_none()
        && thrust_pressure.is_none()
        && measured.is_none()
        && wind.is_none()
        && geodetic.is_none()
        && !disable_drogue_tumble_drag
    {
        None
    } else {
        Some(DiagnosticTerms {
            thrust_pressure,
            atmosphere,
            measured,
            wind,
            geodetic,
            disable_drogue_tumble_drag,
        })
    };
    Ok(FlightPhysicsInputs {
        site_altitude_m,
        site_temperature_k,
        nozzle_exit_diameter_m,
        exit_area_m2,
        thrust_reference_pressure_pa: Some(ref_pressure_pa),
        drogue_tumble_drag_enabled: !disable_drogue_tumble_drag,
        terms,
    })
}

/// A layered horizontal wind profile. Knots hold `[altitude m ASL, east m/s,
/// north m/s]` of the air velocity (the direction the air moves TOWARDS), so
/// interpolation between two layers of different direction passes smoothly
/// through the vector mean instead of rotating through a wrapped angle.
#[derive(Clone, Debug, PartialEq)]
pub struct WindProfile {
    knots: Vec<[f64; 3]>,
}

impl WindProfile {
    /// `layers` are `[altitude m ASL, speed m/s, direction FROM deg]`, strictly
    /// increasing in altitude. Fails closed on any malformed layer.
    pub fn new(layers: &[[f64; 3]], speed_scale: f64) -> Result<Self, String> {
        if layers.is_empty() {
            return Err("simulate6DofFlight: windTable must hold at least one layer".into());
        }
        if !(speed_scale.is_finite() && speed_scale >= 0.0) {
            return Err(format!("simulate6DofFlight: windSpeedScale must be finite and nonnegative (got {speed_scale})"));
        }
        let mut knots = Vec::with_capacity(layers.len());
        for (i, l) in layers.iter().enumerate() {
            let [alt, speed, from] = *l;
            if !alt.is_finite() || !speed.is_finite() || !from.is_finite() || speed < 0.0 {
                return Err(format!("simulate6DofFlight: windTable layer {i} must be finite with a nonnegative speed"));
            }
            if i > 0 && alt <= layers[i - 1][0] {
                return Err(format!("simulate6DofFlight: windTable altitudes must increase strictly (layer {i})"));
            }
            let v = wind_vector_for_speed(speed * speed_scale, from);
            knots.push([alt, v.x, v.y]);
        }
        Ok(Self { knots })
    }

    pub fn wind_at(&self, altitude_asl_m: f64) -> Vec3 {
        let k = &self.knots;
        let h = altitude_asl_m;
        let (x, y) = if h <= k[0][0] {
            (k[0][1], k[0][2])
        } else if h >= k[k.len() - 1][0] {
            let last = k[k.len() - 1];
            (last[1], last[2])
        } else {
            let i = k.partition_point(|p| p[0] <= h) - 1;
            let (a, b) = (k[i], k[i + 1]);
            let f = (h - a[0]) / (b[0] - a[0]);
            (a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2]))
        };
        Vec3 { x, y, z: 0.0 }
    }
}

/// A measured (sounding-derived) atmosphere column: geometric altitude ASL,
/// pressure and temperature knots. Between knots temperature is linear in
/// altitude and ln(pressure) is linear in altitude; density is the ideal-gas
/// value p / (R T) and the speed of sound sqrt(γ R T), so the column is
/// internally consistent. Below the first knot the first knot's air holds
/// (reachable only on a descent below the pad); above the last knot the last
/// temperature holds and pressure falls hydrostatically (isothermal).
#[doc(hidden)]
#[derive(Clone, Debug, PartialEq)]
pub struct MeasuredAtmosphere {
    knots: Vec<[f64; 3]>,
}

impl MeasuredAtmosphere {
    /// Fail closed: at least two knots, strictly increasing finite altitudes,
    /// positive finite pressure and temperature, and a first knot at or below
    /// the launch site so the pad air is measured, never extrapolated.
    pub fn new(knots: &[[f64; 3]], site_altitude_m: f64) -> Result<Self, String> {
        if knots.len() < 2 {
            return Err("simulate6DofFlight: atmosphereTable needs at least two knots".into());
        }
        for (i, k) in knots.iter().enumerate() {
            if !(k[0].is_finite() && k[1].is_finite() && k[1] > 0.0 && k[2].is_finite() && k[2] > 0.0) {
                return Err(format!("simulate6DofFlight: atmosphereTable knot {i} must have finite altitude and positive finite pressure and temperature"));
            }
            if i > 0 && !(knots[i - 1][0] < k[0]) {
                return Err("simulate6DofFlight: atmosphereTable altitudes must be strictly increasing".into());
            }
        }
        if knots[0][0] > site_altitude_m {
            return Err(format!(
                "simulate6DofFlight: atmosphereTable starts at {} m ASL, above the launch site at {} m ASL",
                format_js_num(knots[0][0]), format_js_num(site_altitude_m)
            ));
        }
        Ok(Self { knots: knots.to_vec() })
    }

    pub fn knots(&self) -> &[[f64; 3]] { &self.knots }

    /// `(density kg/m3, speed of sound m/s, pressure Pa)` at `altitude_asl_m`.
    pub fn air_at(&self, altitude_asl_m: f64) -> (f64, f64, f64) {
        let r = 287.05287f64;
        let gamma = 1.4f64;
        let k = &self.knots;
        let h = altitude_asl_m;
        let (p, t) = if !(h > k[0][0]) {
            (k[0][1], k[0][2])
        } else if h >= k[k.len() - 1][0] {
            let top = k[k.len() - 1];
            (top[1] * (-9.80665 * (h - top[0]) / (r * top[2])).exp(), top[2])
        } else {
            let i = k.partition_point(|x| x[0] <= h) - 1;
            let (a, b) = (k[i], k[i + 1]);
            let f = (h - a[0]) / (b[0] - a[0]);
            ((a[1].ln() + f * (b[1].ln() - a[1].ln())).exp(), a[2] + f * (b[2] - a[2]))
        };
        (p / (r * t), (gamma * r * t).sqrt(), p)
    }
}

/// The active flight air `(density, speed of sound, pressure)`: a measured
/// table wins over the anchored lapse, which wins over ISA-1976.
fn active_air_at(terms: Option<&DiagnosticTerms>, altitude_asl_m: f64) -> Option<(f64, f64, f64)> {
    let t = terms?;
    if let Some(m) = t.measured.as_ref() {
        return Some(m.air_at(altitude_asl_m));
    }
    t.atmosphere.as_ref().map(|a| anchored_air_at(a, altitude_asl_m))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn stage_mechanics(
    t_stage: f64,
    st: &RigidState,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
) -> StageMechanics {
    stage_mechanics_with_terms(
        t_stage, st, launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
        vehicle, motor, None,
    )
}

/// Precomputed per-flight invariants hoisted out of the 6-DOF RK stage loop.
/// Every value uses the exact same `v8_math` / forward-sum arithmetic as the
/// unhoisted helpers so trajectories remain bit-for-bit identical.
struct MotorCache {
    total_impulse: Option<f64>,
    cum_impulse: Vec<f64>,
}

impl MotorCache {
    fn new(motor: &MotorSpec) -> Self {
        let curve = &motor.thrust_curve;
        let mut cum_impulse = Vec::with_capacity(curve.len());
        if curve.len() < 2 {
            return Self { total_impulse: None, cum_impulse };
        }
        let end = motor.burn_time.max(0.0);
        let mut impulse = 0.0;
        cum_impulse.push(0.0);
        for i in 0..curve.len() - 1 {
            let a = &curve[i];
            let b = &curve[i + 1];
            if end > a.time {
                let seg_end = end.min(b.time);
                if seg_end > a.time {
                    let f = (seg_end - a.time) / (b.time - a.time);
                    let thrust_end = a.thrust + f * (b.thrust - a.thrust);
                    impulse += 0.5 * (a.thrust + thrust_end) * (seg_end - a.time);
                }
            }
            cum_impulse.push(impulse);
        }
        let total_impulse = if impulse.is_finite() && impulse > 0.0 {
            Some(impulse)
        } else {
            None
        };
        Self { total_impulse, cum_impulse }
    }

    /// Returns `(thrust, motor_mass, dm_dt)` bit-for-bit identical to
    /// `(motor_thrust_at, motor_mass_at.0, motor_mass_flow_at)`.
    #[inline]
    fn sample(&self, motor: &MotorSpec, t: f64) -> (f64, f64, f64) {
        if !t.is_finite() {
            panic!("motor query: time must be finite");
        }
        if let Some(tbl) = motor.mass_table.as_deref() {
            let thrust = self.thrust_at(motor, t);
            let (m, _, dm_dt, _) = mass_table_at(tbl, t);
            return (thrust, m, dm_dt);
        }
        if t >= motor.burn_time {
            return (0.0, motor.dry_mass, 0.0);
        }
        if t <= 0.0 {
            let dm_dt = if t == 0.0 {
                let total = self.total_impulse.unwrap_or_else(|| motor_impulse_total(motor));
                -motor.propellant_mass * 0.0 / total
            } else {
                0.0
            };
            return (0.0, motor.total_mass, dm_dt);
        }
        let total = self.total_impulse.unwrap_or_else(|| motor_impulse_total(motor));
        let curve = &motor.thrust_curve;
        if curve.len() < 2 {
            let prop = motor.propellant_mass;
            return (0.0, motor.dry_mass + prop, 0.0);
        }
        let (thrust, delivered) = self.thrust_and_impulse(curve, t);
        let prop = motor.propellant_mass * (1.0 - delivered / total).max(0.0).min(1.0);
        let dm_dt = -motor.propellant_mass * thrust / total;
        (thrust, motor.dry_mass + prop, dm_dt)
    }

    #[inline]
    fn thrust_at(&self, motor: &MotorSpec, t: f64) -> f64 {
        if t <= 0.0 || t >= motor.burn_time {
            return 0.0;
        }
        let curve = &motor.thrust_curve;
        if curve.len() < 2 {
            return 0.0;
        }
        self.thrust_and_impulse(curve, t).0
    }

    #[inline]
    fn thrust_and_impulse(&self, curve: &[ThrustPoint], t: f64) -> (f64, f64) {
        if t < curve[0].time {
            return (0.0, 0.0);
        }
        let last = curve.len() - 1;
        if t > curve[last].time {
            return (0.0, self.cum_impulse[last]);
        }
        let idx = curve.partition_point(|p| p.time < t);
        let i = if idx == 0 { 0 } else { idx - 1 };
        let a = &curve[i];
        let b = &curve[i + 1];
        let dt = b.time - a.time;
        let thrust = if dt <= 0.0 {
            a.thrust
        } else {
            let f = (t - a.time) / dt;
            a.thrust + f * (b.thrust - a.thrust)
        };
        let delivered = if t > a.time && dt > 0.0 {
            self.cum_impulse[i] + 0.5 * (a.thrust + thrust) * (t - a.time)
        } else {
            self.cum_impulse[i]
        };
        (thrust, delivered)
    }
}

struct FlightHoist {
    wind_azimuth_deg: f64,
    sin_wind_towards: f64,
    cos_wind_towards: f64,
    fin_cant_rad: f64,
    sin_fin_cant: f64,
    normal_subsonic_ok: bool,
    motor_cache: MotorCache,
}

impl FlightHoist {
    fn new(vehicle: &Vehicle, motor: &MotorSpec, wind_azimuth_deg: f64, fin_cant_rad: f64) -> Self {
        let towards = wind_azimuth_deg * PI / 180.0 + PI;
        Self {
            wind_azimuth_deg,
            sin_wind_towards: crate::v8_math::js_sin(towards),
            cos_wind_towards: crate::v8_math::js_cos(towards),
            fin_cant_rad,
            sin_fin_cant: crate::v8_math::js_sin(fin_cant_rad),
            normal_subsonic_ok: normal_slope_at_mach(0.0, vehicle).is_ok(),
            motor_cache: MotorCache::new(motor),
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn stage_mechanics_with_terms_ex(
    t_stage: f64,
    st: &RigidState,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
    terms: Option<&DiagnosticTerms>,
    hoist: Option<&FlightHoist>,
    need_alpha: bool,
) -> StageMechanics {
    let alt_asl = launch_altitude_asl + st.r.z;
    let (density, sos) = match active_air_at(terms, alt_asl) {
        None => atmosphere_at(alt_asl),
        Some((rho, sos, _)) => (rho, sos),
    };
    let wind = match terms.and_then(|t| t.wind.as_ref()) {
        Some(profile) => profile.wind_at(alt_asl),
        None => match hoist {
            Some(h) if h.wind_azimuth_deg == wind_azimuth_deg => {
                let speed = if wind_speed_surface == 0.0 {
                    0.0
                } else {
                    wind_speed_surface * (st.r.z.max(1.0) / 2.0).powf(0.14)
                };
                Vec3 {
                    x: speed * h.sin_wind_towards,
                    y: speed * h.cos_wind_towards,
                    z: 0.0,
                }
            }
            _ => wind_vector_at(st.r.z, wind_speed_surface, wind_azimuth_deg),
        },
    };
    stage_mechanics_with_flow_ex(
        t_stage, st, alt_asl, density, sos, wind, None, vehicle, motor,
        hoist.map(|h| &h.motor_cache), need_alpha,
    )
}

#[allow(clippy::too_many_arguments)]
fn stage_mechanics_with_terms(
    t_stage: f64,
    st: &RigidState,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
    terms: Option<&DiagnosticTerms>,
) -> StageMechanics {
    stage_mechanics_with_terms_ex(
        t_stage, st, launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
        vehicle, motor, terms, None, true,
    )
}

/// Single shared mechanical assembly; profile callers supply actual E1 flow,
/// and never evaluate the retained altitude atmosphere or wind shear.
#[allow(clippy::too_many_arguments)]
pub(crate) fn stage_mechanics_with_flow(
    t_stage: f64, st: &RigidState, alt_asl: f64, density: f64, sos: f64,
    wind: Vec3, local: Option<&crate::environment::Evaluation>, vehicle: &Vehicle, motor: &MotorSpec,
) -> StageMechanics {
    stage_mechanics_with_flow_ex(t_stage, st, alt_asl, density, sos, wind, local, vehicle, motor, None, true)
}

#[allow(clippy::too_many_arguments)]
fn stage_mechanics_with_flow_ex(
    t_stage: f64, st: &RigidState, alt_asl: f64, density: f64, sos: f64,
    wind: Vec3, local: Option<&crate::environment::Evaluation>, vehicle: &Vehicle, motor: &MotorSpec,
    motor_cache: Option<&MotorCache>, need_alpha: bool,
) -> StageMechanics {
    let powered = t_stage >= 0.0 && t_stage < motor.burn_time;
    let (thrust, m_mot, dm_dt) = match motor_cache {
        Some(cache) => cache.sample(motor, t_stage),
        None => (motor_thrust_at(motor, t_stage), motor_mass_at(motor, t_stage).0, motor_mass_flow_at(motor, t_stage)),
    };

    let m_dry = vehicle.dry_mass;
    let mass = m_dry + m_mot;
    let m_rad = motor.diameter / 2.0;
    let m_len = motor.length;
    let (mot_cg_from_aft, mot_cg_rate) = motor_cg_at(motor, t_stage);
    let x_mot = vehicle.motor_aft_station_from_nose - mot_cg_from_aft;
    // Station of the motor CG moves aft (toward the nose-referenced +x) as the
    // CG measured forward from the aft end moves forward: dx_mot/dt = -dcg/dt.
    let x_mot_dot = -mot_cg_rate;
    if let Err(reason) = validate_motor_placement(vehicle.motor_aft_station_from_nose, m_len) {
        panic!("loads assembly: {}", reason);
    }
    let x_dry = vehicle.cg_from_nose;
    let x_c = (m_dry * x_dry + m_mot * x_mot) / mass;
    let d_dry = x_dry - x_c;
    let d_mot = x_mot - x_c;

    let ixx_mot_c = 0.5 * m_mot * m_rad * m_rad;
    let iyy_mot_c = m_mot * (3.0 * m_rad * m_rad + m_len * m_len) / 12.0;
    let r_body = vehicle.r_body();
    let dry = vehicle.dry_inertia_b.unwrap_or_else(|| {
        let transverse = m_dry * (3.0 * r_body * r_body + vehicle.total_length.powi(2)) / 12.0;
        Vec3 { x: transverse, y: 0.5 * m_dry * r_body * r_body, z: transverse }
    });
    let ixx = dry.y + ixx_mot_c;
    let transverse = |i| i + m_dry * d_dry * d_dry + iyy_mot_c + m_mot * d_mot * d_mot;
    let iyy = transverse(dry.x);
    let izz = transverse(dry.z);

    let diyy_mot_c_dt = ((3.0 * m_rad * m_rad + m_len * m_len) / 12.0) * dm_dt;
    let x_c_dot = (dm_dt * m_dry * (x_mot - x_dry)) / (mass * mass) + m_mot * x_mot_dot / mass;
    let d_dry_dot = -x_c_dot;
    let d_mot_dot = x_mot_dot - x_c_dot;
    let diyy = diyy_mot_c_dt + 2.0 * m_dry * d_dry * d_dry_dot + dm_dt * d_mot * d_mot + 2.0 * m_mot * d_mot * d_mot_dot;
    let dixx_mot_dt = 0.5 * m_rad * m_rad * dm_dt;
    let inertia_dot_b = Vec3 { x: diyy, y: dixx_mot_dt, z: diyy };

    let r_mat = quaternion_to_matrix(&st.q);
    let rel_world = match local {
        Some(flow) => { let v = flow.air_relative_velocity_enu_mps; Vec3 { x: v.east, y: v.north, z: v.up } },
        None => Vec3 { x: st.v.x - wind.x, y: st.v.y - wind.y, z: st.v.z - wind.z },
    };
    let rel_body = rotate_world_to_body(&r_mat, &rel_world);
    let (airspeed, mach, q_inf) = match local {
        Some(flow) => (flow.airspeed_mps, flow.mach, flow.dynamic_pressure_pa),
        None => {
            let airspeed = (rel_body.x * rel_body.x + rel_body.y * rel_body.y + rel_body.z * rel_body.z).sqrt();
            (airspeed, airspeed / sos, 0.5 * density * airspeed * airspeed)
        }
    };
    let lat_speed = (rel_body.x * rel_body.x + rel_body.z * rel_body.z).sqrt();
    // TS `Math.atan2` (V8, not glibc): the loads assembly mirrors the oracle's
    // incidence computation through this shim.
    let alpha_total = if need_alpha {
        crate::v8_math::js_atan2(lat_speed, rel_body.y)
    } else {
        0.0
    };

    StageMechanics {
        alt_asl, density, speed_of_sound: sos, powered, thrust, mass,
        inertia_b: Vec3 { x: iyy, y: ixx, z: izz }, inertia_dot_b, r_nb: r_mat,
        wind_n: wind, rel_body, airspeed, mach, q_inf, alpha_total, lat_speed,
        jet_damping: (-dm_dt).max(0.0) * (vehicle.motor_aft_station_from_nose - x_c).powi(2),
        cg_from_nose: x_c,
    }
}

/// Declared canopy currently live, with the unchanged legacy canopy drag law.
/// `main` wins when both are declared deployed, as in the legacy assembly.
#[derive(Clone, Copy, Debug)]
pub(crate) struct LiveCanopy {
    pub(crate) main: bool,
    pub(crate) eff_area: f64,
    pub(crate) cd: f64,
}

pub(crate) fn live_canopy(
    vehicle: &Vehicle, drogue_deployed: bool, main_deployed: bool,
) -> Option<LiveCanopy> {
    let drogue_live = drogue_deployed && vehicle.drogue.is_some();
    let main_live = main_deployed && vehicle.main_chute.is_some();
    if main_live {
        let chute = vehicle.main_chute.as_ref().unwrap();
        // TS `(Math.PI / 4) * Math.pow(diameter, 2)`: square first.
        return Some(LiveCanopy { main: true, eff_area: (PI / 4.0) * (chute.diameter * chute.diameter), cd: chute.cd });
    }
    if drogue_live {
        let chute = vehicle.drogue.as_ref().unwrap();
        return Some(LiveCanopy { main: false, eff_area: (PI / 4.0) * (chute.diameter * chute.diameter), cd: chute.cd });
    }
    None
}

/// Signed damping terms, subtracted from the applied body moments.
/// Body order `(pitch, roll, yaw)`; vehicle length for pitch/yaw, body radius
/// for roll. Sharing this expression with the candidate keeps one rate law.
pub(crate) struct RateCouple {
    pub(crate) pitch_damp: f64,
    pub(crate) roll_damp: f64,
    pub(crate) yaw_damp: f64,
}

/// The wind-axis axial drag body force. The legacy airframe assembly passes
/// the unchanged 1e-6 m/s floor; the candidate canopy branch passes an explicit
/// 0.0 floor so the candidate's own aero-negligibility policy (not a hidden
/// speed floor) decides when the force is zero. No direction is invented at
/// exactly zero speed.
pub(crate) fn axial_drag_body_force(
    drag_axial: f64, rel_body: &Vec3, airspeed: f64, speed_floor: f64,
) -> Vec3 {
    if airspeed > speed_floor {
        let inv_v = 1.0 / airspeed;
        Vec3 {
            x: -drag_axial * rel_body.x * inv_v,
            y: -drag_axial * rel_body.y * inv_v,
            z: -drag_axial * rel_body.z * inv_v,
        }
    } else {
        Vec3::zero()
    }
}

/// Zero-Mach Barrowman slopes and stations. Keep the individual arms:
/// the square of a combined CP arm loses the within-group second moment.
#[derive(Clone, Debug, Default)]
pub struct DampingGeometry {
    stations: Vec<(f64, f64)>,
    /// Optional independent reference law for cross-model regression runs.
    /// Inputs are density and speed. Outputs are transverse and roll N m s.
    reference_law: Option<fn(&Vehicle, f64, f64) -> (f64, f64)>,
    roll_radius_moment: f64,
    roll_radius_first_moment: f64,
}

impl DampingGeometry {
    /// Replace the complete rate couple for a reference-model comparison.
    /// Neither flight preparation path installs a reference law.
    #[doc(hidden)]
    pub fn reference(law: fn(&Vehicle, f64, f64) -> (f64, f64)) -> Self {
        Self { reference_law: Some(law), ..Self::default() }
    }

    pub fn add(&mut self, slope: f64, station: f64, fin_radius_sq: Option<f64>) {
        if slope != 0.0 {
            self.stations.push((slope, station));
            // Normal force projects the evenly spaced fins by mean cos² = 1/2.
            // In roll every strip contributes its full lift at local speed p*r
            // (damping ~ 2*slope*r²) and canted forcing (~ 2*slope*r*sin(δ)).
            if let Some(r2) = fin_radius_sq {
                self.roll_radius_moment += 2.0 * slope * r2;
                if r2 > 0.0 {
                    self.roll_radius_first_moment += 2.0 * slope * r2.sqrt();
                }
            }
        }
    }
}

pub(crate) fn dimensional_rate_couple(
    vehicle: &Vehicle, mech: &StageMechanics, omega_b: &Vec3,
) -> RateCouple {
    let cg = mech.cg_from_nose;
    let geometry = &vehicle.damping;
    if let Some(law) = geometry.reference_law {
        let (pitch, roll) = law(vehicle, mech.density, mech.airspeed);
        return RateCouple { pitch_damp: pitch * omega_b.x, roll_damp: roll * omega_b.y,
            yaw_damp: pitch * omega_b.z };
    }
    let mut pitch_area = 0.0;
    for &(slope, station) in &geometry.stations {
        pitch_area += slope * (station - cg).powi(2);
    }
    if geometry.stations.is_empty() {
        // Minimal fixtures expose only two lumped normal-force groups.
        for (c, j) in [(vehicle.cna_body, vehicle.body_first_moment),
                       (vehicle.cna_fins, vehicle.fin_first_moment)] {
            if c != 0.0 { pitch_area += c * (j / c - cg).powi(2); }
        }
    }
    let q_over_v = 0.5 * mech.density * mech.airspeed;
    let pitch = q_over_v * vehicle.ref_area() * pitch_area.max(0.0) + mech.jet_damping;
    let roll = if geometry.roll_radius_moment > 0.0 {
        q_over_v * vehicle.ref_area() * geometry.roll_radius_moment
    } else {
        // Smooth flat-plate skin friction on a cylindrical wetted area.
        let r = vehicle.r_body();
        let re = mech.density * mech.airspeed * vehicle.total_length / 1.81e-5;
        let cf = 0.074 / re.max(1.0).powf(0.2);
        q_over_v * cf * 2.0 * PI * r.powi(3) * vehicle.total_length
    };
    RateCouple { pitch_damp: pitch * omega_b.x, roll_damp: roll * omega_b.y,
        yaw_damp: pitch * omega_b.z }
}

pub(crate) fn recovered_rate_moment(couple: &RateCouple) -> Vec3 {
    Vec3 { x: -couple.pitch_damp, y: -couple.roll_damp, z: -couple.yaw_damp }
}

#[allow(clippy::too_many_arguments)]
fn compute_flight_loads(
    t_stage: f64,
    st: &RigidState,
    drogue_deployed: bool,
    main_deployed: bool,
    rail_bound: bool,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
    drag_cd_scale: f64,
) -> Result<FlightLoads, String> {
    compute_flight_loads_with_terms(
        t_stage, st, drogue_deployed, main_deployed, rail_bound, launch_altitude_asl,
        wind_speed_surface, wind_azimuth_deg, fin_cant_rad, vehicle, motor, drag_cd_scale, None,
    )
}

/// R41 diagnostic seam. `terms = None` is the ordinary loads assembly; every
/// branch below is additive and leaves the product value untouched when absent.
#[allow(clippy::too_many_arguments)]
fn compute_flight_loads_with_terms(
    t_stage: f64,
    st: &RigidState,
    drogue_deployed: bool,
    main_deployed: bool,
    rail_bound: bool,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
    drag_cd_scale: f64,
    terms: Option<&DiagnosticTerms>,
) -> Result<FlightLoads, String> {
    compute_flight_loads_full(
        t_stage, st, drogue_deployed, main_deployed, rail_bound, launch_altitude_asl,
        wind_speed_surface, wind_azimuth_deg, fin_cant_rad, vehicle, motor, drag_cd_scale,
        terms, None, 0.0,
    )
}

#[allow(clippy::too_many_arguments)]
fn compute_flight_loads_full(
    t_stage: f64,
    st: &RigidState,
    drogue_deployed: bool,
    main_deployed: bool,
    rail_bound: bool,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
    drag_cd_scale: f64,
    terms: Option<&DiagnosticTerms>,
    main_elapsed_s: Option<f64>,
    main_inflation_duration_s: f64,
) -> Result<FlightLoads, String> {
    compute_flight_loads_full_ex(
        t_stage, st, drogue_deployed, main_deployed, rail_bound, launch_altitude_asl,
        wind_speed_surface, wind_azimuth_deg, fin_cant_rad, vehicle, motor, drag_cd_scale,
        terms, main_elapsed_s, main_inflation_duration_s, None, true, true,
    )
}

#[allow(clippy::too_many_arguments)]
fn compute_flight_loads_full_ex(
    t_stage: f64,
    st: &RigidState,
    drogue_deployed: bool,
    main_deployed: bool,
    rail_bound: bool,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    vehicle: &Vehicle,
    motor: &MotorSpec,
    drag_cd_scale: f64,
    terms: Option<&DiagnosticTerms>,
    main_elapsed_s: Option<f64>,
    main_inflation_duration_s: f64,
    hoist: Option<&FlightHoist>,
    need_alpha_in_recovery: bool,
    need_diag: bool,
) -> Result<FlightLoads, String> {
    if !t_stage.is_finite() {
        panic!("loads assembly: stage time must be finite");
    }
    if !fin_cant_rad.is_finite() || !wind_speed_surface.is_finite() || !wind_azimuth_deg.is_finite() {
        panic!("loads assembly: wind/cant configuration must be finite");
    }
    let canopy = live_canopy(vehicle, drogue_deployed, main_deployed);
    let recovery = canopy.is_some();
    let need_alpha = !recovery || need_alpha_in_recovery || need_diag;
    let mech = stage_mechanics_with_terms_ex(
        t_stage, st, launch_altitude_asl, wind_speed_surface,
        wind_azimuth_deg, vehicle, motor, terms, hoist, need_alpha,
    );
    let alt_asl = mech.alt_asl;
    let density = mech.density;
    let powered = mech.powered;
    let mut thrust = mech.thrust;
    if let Some(term) = terms.and_then(|t| t.thrust_pressure.as_ref()) {
        if powered && thrust > 0.0 {
            let p_amb = match active_air_at(terms, alt_asl) {
                Some((_, _, p)) => p,
                None => isa_pressure_at(alt_asl),
            };
            thrust += term.exit_area_m2 * (term.reference_pressure_pa - p_amb);
        }
    }
    let mass = mech.mass;
    let inertia_dot_b = mech.inertia_dot_b;
    let ixx = mech.inertia_b.y;
    let iyy = mech.inertia_b.x;
    let izz = mech.inertia_b.z;
    let r_mat = mech.r_nb;
    let rel_body = mech.rel_body;
    let airspeed = mech.airspeed;
    let mach = mech.mach;
    let q_inf = mech.q_inf;
    let lat_speed = mech.lat_speed;
    let alpha_total = mech.alpha_total;
    let alpha_total_deg = alpha_total * 180.0 / PI;
    let r_body = vehicle.r_body();

    let mut cd = if recovery { 0.0 } else { aero_at_mach(mach, powered, vehicle) };
    let mut eff_area = vehicle.ref_area();
    let disable_tumble = terms.map_or(false, |t| t.disable_drogue_tumble_drag);
    let mut drag_axial = if let Some(live) = canopy {
        eff_area = live.eff_area;
        cd = live.cd;
        let mut cda = eff_area * cd;
        if !live.main && !disable_tumble && vehicle.has_distinct_drogue() {
            // Separated airframe tumbles broadside below a distinct dual-deploy drogue.
            cda += vehicle.drogue_tumble_cda();
        } else if (live.main || !vehicle.has_distinct_drogue()) && main_inflation_duration_s > 0.0 {
            // Smooth cubic canopy inflation ramp: for dual-deploy, ramps main from
            // drogue+tumble CdA to main CdA; for single-deploy mirrored chutes, ramps
            // once at apogee deployment from 10% to 100% CdA.
            if let Some(elapsed) = main_elapsed_s {
                if elapsed < main_inflation_duration_s {
                    let s = (elapsed / main_inflation_duration_s).clamp(0.0, 1.0);
                    let frac = s * s * (3.0 - 2.0 * s);
                    let base_cda = if vehicle.has_distinct_drogue() {
                        let d = vehicle.drogue.as_ref().unwrap();
                        let d_area = (PI / 4.0) * (d.diameter * d.diameter);
                        d_area * d.cd + if disable_tumble { 0.0 } else { vehicle.drogue_tumble_cda() }
                    } else {
                        0.10 * cda
                    };
                    cda = base_cda + frac * (cda - base_cda);
                }
            }
        }
        q_inf * cda
    } else {
        // Field drag scale (TS loads.ts `dragCdScale`): multiplies the AIRFRAME Cd
        // only. A live canopy keeps its declared constant Cd untouched.
        if drag_cd_scale != 1.0 {
            cd *= drag_cd_scale;
        }
        q_inf * eff_area * cd
    };
    if let (false, Some(ab)) = (recovery, vehicle.airbrakes.as_ref()) {
        let v_up = st.v.z;
        let level = ab.level(t_stage, st.r.z, v_up, powered && thrust > 0.0, density, mass, cd * eff_area);
        if level > 0.0 {
            let brake = q_inf * ab.ref_area_m2 * ab.cd_at(level, mach);
            if ab.override_airframe { drag_axial = brake; } else { drag_axial += brake; }
        }
    }
    let (cna_slope, cp, normal_first_moment) = if recovery
        && !need_diag
        && mach <= 0.8
        && hoist.is_some_and(|h| h.normal_subsonic_ok)
    {
        (0.0, 0.0, 0.0)
    } else {
        normal_slope_at_mach(mach, vehicle)?
    };

    let incidence_for_validity = if recovery || rail_bound { 0.0 } else { alpha_total_deg };
    let states_finite = st.r.x.is_finite() && st.r.y.is_finite() && st.r.z.is_finite()
        && st.v.x.is_finite() && st.v.y.is_finite() && st.v.z.is_finite()
        && st.w.x.is_finite() && st.w.y.is_finite() && st.w.z.is_finite()
        && st.q.w.is_finite() && st.q.x.is_finite() && st.q.y.is_finite() && st.q.z.is_finite();
    let canopy_class: Option<StageValidity> = if !recovery {
        None
    } else if mach > 2.0 {
        Some(StageValidity::Unsupported)
    } else if mach > 1.0 {
        Some(StageValidity::Extrapolated)
    } else {
        None
    };
    // Atmosphere domain: 7-layer US Standard Atmosphere 1976 covers 0–86 km geometric
    // (84.852 km geopotential); hydrostatic upper-atmosphere extension covers 86–1000 km
    // (extrapolated continuum 86–100 km; rarefied Knudsen regime >100 km is Unsupported).
    let altitude_class: Option<StageValidity> = if alt_asl > 100000.0 {
        Some(StageValidity::Unsupported)
    } else if alt_asl > 86000.0 {
        Some(StageValidity::Extrapolated)
    } else {
        None
    };
    // Bound on the total aero force (normal at any incidence plus axial) vs weight.
    let aero_negligible = !recovery
        && q_inf * vehicle.ref_area() * (cna_slope.abs() + cd.abs()) < AERO_NEGLIGIBLE_WEIGHT_FRACTION * mass * G0;
    let envelope_incidence = if aero_negligible { 0.0 } else { incidence_for_validity };
    // Evaluation ceiling follows the actual drag table's max Mach (4.0 for
    // legacy 25-station tables, 6.0 for 37-station tables); empirical
    // flight-validated accuracy is only demonstrated across the corpus up to M <= 3.11.
    let mach_ceiling = vehicle.drag_table_max_mach(powered);
    let envelope: StageValidity = if mach > mach_ceiling || envelope_incidence > 30.0 {
        StageValidity::Unsupported
    } else if envelope_incidence > 15.0 {
        StageValidity::Extrapolated
    } else {
        StageValidity::Valid
    };
    let mut load_validity: StageValidity = if !states_finite
        || !launch_altitude_asl.is_finite()
        || !mach.is_finite()
        || !incidence_for_validity.is_finite()
        || !airspeed.is_finite()
    {
        StageValidity::Unsupported
    } else {
        domain_worst(domain_worst(canopy_class, altitude_class), Some(envelope)).unwrap_or(StageValidity::Valid)
    };

    let mut aero_body = axial_drag_body_force(drag_axial, &rel_body, airspeed, 1e-6);
    let tail_first = !recovery && !rail_bound && rel_body.y < 0.0 && -rel_body.y >= lat_speed;
    if tail_first && !aero_negligible {
        load_validity = StageValidity::Unsupported;
    }
    if airspeed > 1e-6 {
        if !recovery && !tail_first {
            if lat_speed > 1e-9 {
                let normal_mag =
                    q_inf * vehicle.ref_area() * cna_slope * crate::v8_math::js_sin(alpha_total);
                let inv_lat = 1.0 / lat_speed;
                aero_body.x += -normal_mag * rel_body.x * inv_lat;
                aero_body.z += -normal_mag * rel_body.z * inv_lat;
            }
        }
    }

    let mut force_n = rotate_body_to_world(&r_mat, &Vec3 {
        x: aero_body.x,
        y: aero_body.y + thrust,
        z: aero_body.z,
    });
    let g_eff = match terms.and_then(|t| t.geodetic.as_ref()) {
        Some(geo) if geo.enable_gravity_alt => {
            let r_ratio = EARTH_MEAN_RADIUS_M / (EARTH_MEAN_RADIUS_M + alt_asl.max(0.0));
            G0 * r_ratio * r_ratio
        }
        _ => G0,
    };
    force_n.z -= mass * g_eff;
    if let Some(phi) = terms.and_then(|t| t.geodetic.as_ref()).and_then(|g| g.launch_latitude_rad) {
        let sin_phi = phi.sin();
        let cos_phi = phi.cos();
        let two_m_omega = 2.0 * mass * EARTH_OMEGA_RAD_S;
        force_n.x += -two_m_omega * (cos_phi * st.v.z - sin_phi * st.v.y);
        force_n.y += -two_m_omega * (sin_phi * st.v.x);
        force_n.z += two_m_omega * (cos_phi * st.v.x);
    }

    let d_static = if recovery { 0.0 } else { cp - mech.cg_from_nose };
    let rate = dimensional_rate_couple(vehicle, &mech, &st.w);
    let pitch_damp = rate.pitch_damp;
    let roll_damp = rate.roll_damp;
    let yaw_damp = rate.yaw_damp;
    let sin_fin_cant = match hoist {
        Some(h) if h.fin_cant_rad == fin_cant_rad => h.sin_fin_cant,
        _ => crate::v8_math::js_sin(fin_cant_rad),
    };
    let roll_torque = if vehicle.damping.roll_radius_first_moment > 0.0 {
        q_inf * vehicle.ref_area() * vehicle.damping.roll_radius_first_moment * sin_fin_cant
    } else {
        q_inf * vehicle.ref_area() * r_body * sin_fin_cant * 4.0
    };

    let moment_b = Vec3 {
        x: -(d_static * aero_body.z) - pitch_damp,
        y: roll_torque - roll_damp,
        z: d_static * aero_body.x - yaw_damp,
    };

    Ok(FlightLoads {
        loads: Loads {
            force_n,
            moment_b,
            inertia_b: Vec3 { x: iyy, y: ixx, z: izz },
            inertia_dot_b,
            mass,
            validity: load_validity,
        },
        airspeed,
        mach,
        q_inf,
        alpha_total_deg,
        envelope_alpha_deg: envelope_incidence,
        drag_axial,
        thrust,
        diagnostic: FlightLoadsDiagnostic {
            model_id: "flight-signed-normal-plus-wind-drag-v1",
            normal_law_id: vehicle.normal_law_identity().0,
            boattail_policy: vehicle.normal_law_identity().1,
            fin_interference_id: crate::aero::FIN_INTERFERENCE_ID,
            cna_body: vehicle.cna_body, cna_fins: vehicle.cna_fins,
            body_first_moment: vehicle.body_first_moment,
            fin_first_moment: vehicle.fin_first_moment,
            cna: cna_slope, first_moment: normal_first_moment, cp, combined_cg: mech.cg_from_nose,
            ref_area: vehicle.ref_area(), ref_diameter: vehicle.ref_diameter,
            mach, alpha_total_deg, q_inf, drag_wind_axis: drag_axial,
            aero_force_body: aero_body,
            static_moment_body: Vec3 { x: -d_static * aero_body.z, y: roll_torque, z: d_static * aero_body.x },
            damping_moment_body: recovered_rate_moment(&rate),
            total_moment_body: moment_b,
            validity: load_validity, recovery, rail_bound, powered,
        },
    })
}

// ---------------------------------------------------------------------------
// Public options / result
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Default)]
pub struct SixDofOptions {
    pub rail_length: Option<f64>,
    pub rail_elevation_deg: Option<f64>,
    pub rail_azimuth_deg: Option<f64>,
    pub launch_altitude_asl: Option<f64>,
    pub wind_speed_surface: Option<f64>,
    pub wind_azimuth_deg: Option<f64>,
    pub main_deploy_altitude_agl: Option<f64>,
    /// Delay between physical apogee (v_z = 0) and drogue parachute deployment,
    /// seconds (default 0.0). Must be finite and nonnegative; `None` or `Some(0.0)`
    /// deploys at apogee bit-identically to the undelayed path.
    pub drogue_deploy_delay_s: Option<f64>,
    pub time_step: Option<f64>,
    pub fin_cant_angle_deg: Option<f64>,
    /// Launch-site air temperature, °C (R42). `None` keeps the product ISA-1976
    /// atmosphere in every bit; `Some` selects the site-anchored hydrostatic
    /// column anchored at `launch_altitude_asl`.
    pub launch_site_temperature_c: Option<f64>,
    /// Nozzle exit diameter for the in-flight back-pressure term, metres (R42).
    /// `None` (or `0.0`) keeps the motor curve exactly; `Some(d > 0)` adds
    /// `A_e (p_ref − p_amb)` while burning. Deliberately NOT the vehicle design
    /// input of the same name: that one stays the aero method's input and the
    /// flight path never reads it, so no existing project changes.
    pub nozzle_exit_diameter: Option<f64>,
    /// Static-test reference ambient pressure (Pa) for `ThrustPressureTerm`
    /// (default `101325.0` Pa when `nozzle_exit_diameter` is supplied).
    pub thrust_reference_pressure_pa: Option<f64>,
    /// Distance from aft end of rocket to forward/upper rail button (m, default `0.0`).
    /// Effective rail guidance travel to first rotational freedom is
    /// `rail_length - upper_rail_button_offset_m` (2027 IREC DTEG REV P1 §5.3).
    pub upper_rail_button_offset_m: Option<f64>,
    /// Enable tumbling-airframe broadside crossflow drag under distinct dual-deploy
    /// drogues (default `true`). Set `Some(false)` only for legacy parity comparisons.
    pub enable_drogue_tumble_drag: Option<bool>,
    /// Optional explicit main canopy opening/inflation duration (s). When `None`
    /// and `enable_canopy_inflation == Some(true)`, uses Knacke `t_f = 4·D/V_deploy`.
    pub main_inflation_time_s: Option<f64>,
    /// Opt-in Knacke main canopy opening inflation ramp (default `false` when `None`
    /// unless `main_inflation_time_s` is set).
    pub enable_canopy_inflation: Option<bool>,
    /// Opt-in inverse-square altitude gravity `g(h)` (and Coriolis when latitude is set).
    pub enable_geodetic_high_alt: Option<bool>,
    /// Optional launch-site geodetic latitude (deg, `[-90, 90]`) enabling ENU Coriolis
    /// acceleration `-2(Ω × v)` and altitude-dependent gravity `g(h)`.
    pub launch_latitude_deg: Option<f64>,
    /// Optional local 3D DEM heightgrid for terrain-surface touchdown `z_ground(x, y)`.
    pub terrain_grid: Option<TerrainGrid>,
    /// Measured atmosphere column `[altitude m ASL, pressure Pa, temperature K]`
    /// (e.g. from a radiosonde sounding). `None` keeps the path above in every
    /// bit; `Some` replaces the flight air (density, speed of sound, pressure).
    pub atmosphere_table: Option<Vec<[f64; 3]>>,
    /// Layered wind `[altitude m ASL, speed m/s, direction the wind blows FROM, deg]`
    /// (forecast sounding or measured profile). `None` keeps the surface
    /// power-law wind (`wind_speed_surface`, `wind_azimuth_deg`) in every bit;
    /// `Some` replaces the wind at every altitude: horizontal components are
    /// interpolated linearly in altitude and held constant beyond the ends.
    pub wind_table: Option<Vec<[f64; 3]>>,
    /// Multiplier on every `wind_table` layer speed (Monte Carlo wind-speed
    /// dispersion). Ignored without a table. Default 1.0.
    pub wind_speed_scale: Option<f64>,
    /// Airframe axial-drag multiplier (default 1.0: model curves unchanged).
    /// A field calibration applied to the airframe branch only — never to a
    /// live canopy's declared Cd. Must be a positive finite number.
    pub drag_cd_scale: Option<f64>,
    /// Internal opt-in for the per-macro-step display telemetry series
    /// (mirrors the TS recorder). Deliberately NOT a `FlightOptionsDto` wire
    /// field: ensembles and the default API path leave it `false` and pay
    /// nothing. The full series is returned as `SimulationResult::telemetry`.
    pub record_telemetry: bool,
    /// Capture exact legacy committed-macro metadata; not a physics/wire option.
    pub record_moment_arm_history: bool,
    /// Internal opt-in for ascent-only baseline passes (calibrated axial-drag
    /// altitude ladder): stop integrating once apogee is committed and skip
    /// post-separation booster propagation. Not a physics/wire option.
    pub stop_at_apogee: bool,
}

#[derive(Clone, Debug)]
pub struct SimEvent {
    pub time: f64,
    pub name: String,
    pub altitude: f64,
    pub velocity: f64,
    pub description: String,
}

#[derive(Clone, Debug)]
pub struct LandingPosition {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct EnvelopeExcursionDiagnostic {
    /// Primary reason for the committed-path envelope/validity excursion:
    /// `"alpha_gt_30"`, `"alpha_15_to_30"`, `"mach_gt_ceiling"`,
    /// `"altitude_rarefied"`, `"canopy_extrapolated"`, or `"other_excursion"`.
    pub reason: String,
    /// Flight phase when the excursion first occurred:
    /// `"rail"`, `"powered"`, `"coast"`, `"drogue"`, or `"main"`.
    pub phase: String,
    /// Cumulative committed-path duration spent outside `StageValidity::Valid`, s.
    pub duration_s: f64,
    /// Peak dynamic pressure during excursion samples, Pa.
    pub peak_q_pa: f64,
    /// Peak envelope angle of attack during excursion samples, deg.
    pub peak_alpha_deg: f64,
    /// Peak Mach number during excursion samples.
    pub peak_mach: f64,
}

#[derive(Clone, Debug, Default)]
struct ExcursionTracker {
    first_phase: Option<&'static str>,
    duration_s: f64,
    peak_q_pa: f64,
    peak_alpha_deg: f64,
    peak_mach: f64,
    saw_alpha_gt_30: bool,
    saw_alpha_15_30: bool,
    saw_mach_gt_ceiling: bool,
    saw_rarefied: bool,
    saw_canopy: bool,
    /// Any excursion not explained by airframe incidence.
    saw_other_cause: bool,
}

impl ExcursionTracker {
    /// Only 15-30 deg airframe incidence, for no longer than
    /// `BRIEF_INCIDENCE_LIMIT_S` in total. Callers exclude unsupported stages.
    fn is_brief_incidence(&self, max_alpha_deg: f64, max_altitude_asl: f64) -> bool {
        !self.saw_other_cause
            && max_alpha_deg > 15.0
            && max_altitude_asl <= 86_000.0
            && self.duration_s <= BRIEF_INCIDENCE_LIMIT_S
    }

    fn phase_of(
        has_left_rail: bool,
        is_drogue_deployed: bool,
        is_main_deployed: bool,
        t: f64,
        burn_time: f64,
    ) -> &'static str {
        if !has_left_rail {
            "rail"
        } else if is_main_deployed {
            "main"
        } else if is_drogue_deployed {
            "drogue"
        } else if t <= burn_time {
            "powered"
        } else {
            "coast"
        }
    }

    fn record_step(&mut self, validity: StageValidity, phase: &'static str, dt_s: f64) {
        if validity != StageValidity::Valid {
            if self.first_phase.is_none() {
                self.first_phase = Some(phase);
            }
            if matches!(phase, "drogue" | "main") {
                self.saw_other_cause = true;
            }
            if dt_s.is_finite() && dt_s > 0.0 {
                self.duration_s += dt_s;
            }
        }
    }

    fn record_detail(
        &mut self,
        validity: StageValidity,
        phase: &'static str,
        q_pa: f64,
        envelope_alpha_deg: f64,
        mach: f64,
        alt_asl_m: f64,
        chute_deployed: bool,
    ) {
        if validity == StageValidity::Valid {
            return;
        }
        if self.first_phase.is_none() {
            self.first_phase = Some(phase);
        }
        if q_pa.is_finite() && q_pa > self.peak_q_pa {
            self.peak_q_pa = q_pa;
        }
        if envelope_alpha_deg.is_finite() && envelope_alpha_deg > self.peak_alpha_deg {
            self.peak_alpha_deg = envelope_alpha_deg;
        }
        if mach.is_finite() && mach > self.peak_mach {
            self.peak_mach = mach;
        }
        if crate::calibrated::atmosphere::is_rarefied_knudsen_regime(alt_asl_m) {
            self.saw_rarefied = true;
        }
        if mach > DRAG_TABLE_MAX_MACH {
            self.saw_mach_gt_ceiling = true;
        }
        if envelope_alpha_deg > 30.0 {
            self.saw_alpha_gt_30 = true;
        } else if envelope_alpha_deg > 15.0 {
            self.saw_alpha_15_30 = true;
        }
        if chute_deployed {
            self.saw_canopy = true;
        }
        if chute_deployed || !(envelope_alpha_deg > 15.0) {
            self.saw_other_cause = true;
        }
    }

    fn finalize(
        &self,
        max_mach: f64,
        max_alpha_deg: f64,
        max_altitude_asl: f64,
    ) -> EnvelopeExcursionDiagnostic {
        let reason = if self.saw_rarefied
            || crate::calibrated::atmosphere::is_rarefied_knudsen_regime(max_altitude_asl)
        {
            "altitude_rarefied"
        } else if self.saw_mach_gt_ceiling || max_mach > DRAG_TABLE_MAX_MACH {
            "mach_gt_ceiling"
        } else if self.saw_alpha_gt_30 || max_alpha_deg > 30.0 {
            "alpha_gt_30"
        } else if self.saw_alpha_15_30 || max_alpha_deg > 15.0 {
            "alpha_15_to_30"
        } else if self.saw_canopy {
            "canopy_extrapolated"
        } else {
            "other_excursion"
        };
        EnvelopeExcursionDiagnostic {
            reason: reason.to_string(),
            phase: self.first_phase.unwrap_or("coast").to_string(),
            duration_s: self.duration_s,
            peak_q_pa: self.peak_q_pa,
            peak_alpha_deg: if self.peak_alpha_deg > 0.0 {
                self.peak_alpha_deg
            } else {
                max_alpha_deg
            },
            peak_mach: if self.peak_mach > 0.0 {
                self.peak_mach
            } else {
                max_mach
            },
        }
    }
}

#[derive(Clone, Debug)]
pub struct SimulationResult {
    pub apogee_altitude: f64,
    pub apogee_time: f64,
    pub apogee_position: Vec3,
    pub max_velocity: f64,
    pub max_mach: f64,
    pub max_acceleration_g: f64,
    pub burnout_altitude: f64,
    pub burnout_velocity: f64,
    pub burnout_time: f64,
    pub rail_exit_velocity: f64,
    /// Effective rail guidance travel to first rotational freedom (`rail_length - upper_rail_button_offset_m`), m.
    pub effective_rail_length_m: f64,
    pub weathercock_angle_deg: f64,
    pub landing_position: LandingPosition,
    pub landing_distance: f64,
    /// Total ground speed at touchdown (m/s), including sideways drift.
    pub landing_velocity: f64,
    /// Downward velocity component at touchdown (m/s).
    pub landing_descent_rate: f64,
    pub landing_kinetic_energy: f64,
    pub landing_mass: f64,
    /// Touchdown terrain elevation relative to launch pad (m; `0.0` without `terrain_grid`).
    pub landing_elevation_rel_m: f64,
    /// Local terrain slope at touchdown (deg; `0.0` without `terrain_grid`).
    pub landing_terrain_slope_deg: f64,
    /// Screening Knacke opening-shock force estimate at drogue deployment (N).
    pub drogue_opening_shock_n: Option<f64>,
    /// Screening Knacke opening-shock force estimate at main deployment (N).
    pub main_opening_shock_n: Option<f64>,
    pub flight_time: f64,
    pub terminated: bool,
    pub touchdown_nominal: bool,
    pub validity: String,
    pub enveloped: bool,
    pub off_nominal_excursion: bool,
    /// Committed-path diagnostic for why a run left `StageValidity::Valid` or
    /// the declared envelope (`None` when `enveloped && !off_nominal_excursion`).
    pub envelope_excursion: Option<EnvelopeExcursionDiagnostic>,
    pub events: Vec<SimEvent>,
    /// FULL (pre-decimation) display series, empty unless
    /// `SixDofOptions::record_telemetry` was set. Exact field-for-field mirror
    /// of the TS oracle's `telemetry` array.
    pub telemetry: Vec<TelemetryPoint>,
    /// Empty unless explicitly requested; never rounded or display-decimated.
    pub moment_arm_history: Vec<crate::moment_arm_history::MomentArmSample>,
    /// Normal-force law identity for this run. The historical assembly id
    /// (`flight-signed-normal-plus-wind-drag-v1`) is unchanged; this names the
    /// law that actually evaluated the normal force.
    pub normal_law_id: &'static str,
    /// Boattail policy in force (`suppressed`, `attached`, or `not-applicable`).
    pub boattail_policy: &'static str,
    /// Fin-interference station rule that produced the Barrowman fin slope.
    /// Absent on runs written before P4; `fin-station-v2` selects the body
    /// carrying the most of the fin root chord and evaluates its local
    /// diameter at the root mid chord.
    pub fin_interference_id: &'static str,
    /// True when an upper stage's ignition was locked out by tilt-angle gating.
    pub ignition_locked_out: bool,
    /// Vehicle zenith tilt angle (deg from vertical) measured at scheduled
    /// upper-stage ignition when tilt-lockout gating is configured.
    pub ignition_tilt_deg: Option<f64>,
    /// Human-readable reason when upper-stage ignition was locked out.
    pub lockout_reason: Option<String>,
    /// Post-separation trajectory of the jettisoned booster stage (multi-stage only).
    pub booster_trajectory: Option<BoosterTrajectory>,
}

/// Optional recovery / mass overrides for a jettisoned booster stage.
#[derive(Clone, Debug, Default)]
pub struct BoosterRecovery {
    pub drogue: Option<Parachute>,
    pub main_chute: Option<Parachute>,
    /// Booster airframe dry mass (kg, excluding burned-out booster motor dry mass).
    /// When `None`, derived by mass conservation from stage `k` minus stage `k + 1`.
    pub dry_mass_override: Option<f64>,
    /// Booster reference diameter (m). When `None`, uses stage `k`'s `ref_diameter`.
    pub ref_diameter_override: Option<f64>,
    /// Optional independent booster main parachute deployment altitude (m AGL).
    /// When `None`, falls back to the flight's `main_deploy_altitude_agl`.
    pub main_deploy_altitude_agl: Option<f64>,
    /// Optional separated booster length (m) for broadside tumbling drag.
    /// When `None`, derived from `(stack_length - upper_stage_length).max(3 * d_booster)`.
    pub length_override: Option<f64>,
}

/// One sampled state along a jettisoned booster's post-separation trajectory.
#[derive(Clone, Copy, Debug)]
pub struct BoosterPoint {
    pub time: f64,
    pub x: f64,
    pub y: f64,
    pub altitude: f64,
    pub speed: f64,
}

/// Propagated post-separation trajectory of a jettisoned booster stage from
/// separation `(pos, vel)` until ground impact (`z = 0`).
#[derive(Clone, Debug)]
pub struct BoosterTrajectory {
    pub separation_time: f64,
    pub separation_altitude: f64,
    pub apogee_altitude: f64,
    pub apogee_time: f64,
    pub landing_position: LandingPosition,
    pub landing_distance: f64,
    pub landing_velocity: f64,
    pub landing_elevation_rel_m: f64,
    pub landing_terrain_slope_deg: f64,
    pub impact_time: f64,
    pub descent_time: f64,
    pub booster_mass: f64,
    pub has_recovery: bool,
    pub terminated: bool,
    pub points: Vec<BoosterPoint>,
}

fn finite_opt(v: Option<f64>, fallback: f64, name: &str) -> Result<f64, String> {
    let out = v.unwrap_or(fallback);
    if !out.is_finite() {
        let got = match v {
            Some(x) => format_js_num(x),
            None => "undefined".to_string(),
        };
        return Err(format!("simulate6DofFlight: option {} must be finite (got {})", name, got));
    }
    Ok(out)
}

fn format_js_num(v: f64) -> String {
    if v.is_nan() {
        return "NaN".to_string();
    }
    if v.is_infinite() {
        return if v > 0.0 { "Infinity".to_string() } else { "-Infinity".to_string() };
    }
    // Match JS `${v}` for integral values used in error strings.
    if v == v.trunc() && v.abs() < 1e21 {
        return format!("{}", v as i64);
    }
    format!("{}", v)
}

fn apply_fsm_transition(prev: &EventState, name: &AstraeaEvent, fsm: &EventState, applied_at: f64) -> EventState {
    let keep_prev_pending = prev.pending_apogee_time.is_some()
        && (fsm.pending_apogee_time.is_none()
            || prev.pending_apogee_time.unwrap() <= fsm.pending_apogee_time.unwrap());
    let pending_time = if keep_prev_pending { prev.pending_apogee_time } else { fsm.pending_apogee_time };
    let pending_alt = if keep_prev_pending { prev.pending_apogee_alt } else { fsm.pending_apogee_alt };
    let survives = pending_time.map_or(false, |pt| pt <= applied_at + 1e-12);
    let mut s = EventState {
        has_left_rail: prev.has_left_rail,
        has_burned_out: prev.has_burned_out,
        is_apogee_reached: prev.is_apogee_reached,
        is_main_deployed: prev.is_main_deployed,
        touched_down: prev.touched_down,
        pending_apogee_time: if survives { pending_time } else { None },
        pending_apogee_alt: if survives { pending_alt } else { None },
    };
    match name {
        AstraeaEvent::RailExit => s.has_left_rail = true,
        AstraeaEvent::MotorBurnout => s.has_burned_out = true,
        AstraeaEvent::ApogeeDrogue => {
            s.is_apogee_reached = true;
            s.pending_apogee_time = None;
            s.pending_apogee_alt = None;
        }
        AstraeaEvent::MainDeploy => s.is_main_deployed = true,
        AstraeaEvent::Touchdown => s.touched_down = true,
        AstraeaEvent::None => {}
    }
    s
}

/// Coarse-grained 6-DOF flight simulation (mirrors `simulate6DofFlight`).
///
/// R42: when `SixDofOptions` carries a launch-site temperature and/or a flight
/// nozzle exit diameter, the same loads seam the R41 research arms used is
/// selected for that run; when both are absent the assembly is the unchanged
/// product path. See [`flight_physics_inputs`].
pub fn simulate_flight(
    vehicle: &Vehicle,
    motor: &MotorSpec,
    options: &SixDofOptions,
) -> Result<SimulationResult, String> {
    let physics = flight_physics_inputs(options)?;
    let terms = physics.terms.as_ref();
    let hoist = FlightHoist::new(
        vehicle,
        motor,
        options.wind_azimuth_deg.unwrap_or(90.0),
        options.fin_cant_angle_deg.unwrap_or(0.0) * PI / 180.0,
    );
    let evaluator = |context: LoadContext, state: &RigidState| {
        let main_elapsed = context.main_deploy_time.map(|t0| (context.time - t0).max(0.0));
        let need_diag = options.record_moment_arm_history
            && context.phase == LoadPhase::MacroSample;
        let need_alpha_in_recovery = options.record_telemetry
            && matches!(context.phase, LoadPhase::MacroSample | LoadPhase::TouchdownSample);
        compute_flight_loads_full_ex(
            context.time, state, context.drogue_deployed, context.main_deployed,
            context.rail_bound, context.launch_altitude_asl,
            context.wind_speed_surface, context.wind_azimuth_deg,
            context.fin_cant_rad, vehicle, motor, context.drag_cd_scale,
            terms, main_elapsed, context.main_inflation_duration_s,
            Some(&hoist), need_alpha_in_recovery, need_diag,
        ).map(|fl| fl.into_driver(need_diag))
    };
    simulate_flight_with_evaluator(vehicle, motor, options, &evaluator)
}

/// One stage of a serial multi-stage flight (coverage-10pct R8). `vehicle` is
/// the vehicle that flies while this stage is active: for the first stage the
/// whole stack (its dry mass carries the upper stages' dry mass and their
/// unburned motors), for the last stage the sustainer alone.
#[derive(Clone, Debug)]
pub struct StageSpec {
    pub vehicle: Vehicle,
    pub motor: MotorSpec,
    /// From this stage becoming active to its motor's ignition, s.
    pub ignition_delay_s: f64,
    /// From this stage's burnout to separation (the next stage becoming active), s.
    pub separation_delay_s: f64,
    /// Opt-in upper-stage ignition tilt lockout (zenith angle from vertical, deg).
    /// When `Some(limit)` on an upper stage (`k > 0`), if vehicle zenith tilt at
    /// scheduled ignition exceeds `limit`, upper-stage ignition is locked out and
    /// the stage coasts to recovery. `None` preserves exact existing behavior.
    pub max_ignition_tilt_deg: Option<f64>,
    /// Optional separated booster recovery / mass overrides for lower stages.
    pub booster_recovery: Option<BoosterRecovery>,
    /// Optional stage-specific nozzle exit diameter (m) for `ThrustPressureTerm`
    /// (user-entered; absent when motor `.eng`/`.rse` files lack nozzle geometry).
    pub nozzle_exit_diameter: Option<f64>,
    /// Optional stage-specific static-test reference pressure (Pa, default `101325.0`).
    pub thrust_reference_pressure_pa: Option<f64>,
}

/// Global timeline of a staged flight: for stage k, (active from, ignition,
/// burnout, active until).
pub fn stage_timeline(stages: &[StageSpec]) -> Vec<(f64, f64, f64, f64)> {
    let mut out = Vec::with_capacity(stages.len());
    let mut start = 0.0;
    for (k, s) in stages.iter().enumerate() {
        let ign = start + s.ignition_delay_s;
        let burnout = ign + s.motor.burn_time;
        let end = if k + 1 < stages.len() { burnout + s.separation_delay_s } else { f64::INFINITY };
        out.push((start, ign, burnout, end));
        start = end;
    }
    out
}

/// Vehicle zenith tilt angle (degrees from vertical +Z) from the body-to-nav
/// quaternion (body +Y_B is the vehicle nose axis).
pub fn zenith_tilt_deg(q: &Quat) -> f64 {
    let r = quaternion_to_matrix(&normalize_quaternion(q));
    r[2][1].clamp(-1.0, 1.0).acos() * 180.0 / PI
}

fn build_staged_timeline_motor(
    stages: &[StageSpec],
    tl: &[(f64, f64, f64, f64)],
    locked_out: &[bool],
) -> MotorSpec {
    let mut pts: Vec<ThrustPoint> = vec![ThrustPoint { time: 0.0, thrust: 0.0 }];
    let push = |p: ThrustPoint, pts: &mut Vec<ThrustPoint>| {
        let last = pts.last().unwrap();
        if p.time > last.time + 1e-12 {
            pts.push(p);
        } else if (p.time - last.time).abs() <= 1e-12 && p.thrust > last.thrust {
            pts.last_mut().unwrap().thrust = p.thrust;
        }
    };
    let mut last_burning_end = 0.0f64;
    for (k, s) in stages.iter().enumerate() {
        if locked_out[k] {
            continue;
        }
        let (start, ign, burnout, end) = tl[k];
        push(ThrustPoint { time: start, thrust: 0.0 }, &mut pts);
        push(ThrustPoint { time: ign, thrust: 0.0 }, &mut pts);
        for p in &s.motor.thrust_curve {
            push(ThrustPoint { time: ign + p.time, thrust: p.thrust }, &mut pts);
        }
        last_burning_end = burnout;
        // Include separation knot only when a subsequent stage will actually burn;
        // otherwise keeping `burn_time` at the last active burnout allows apogee
        // detection immediately after the last burning stage ends.
        let later_burns = (k + 1..stages.len()).any(|j| !locked_out[j]);
        if end.is_finite() && later_burns {
            push(ThrustPoint { time: end, thrust: 0.0 }, &mut pts);
        }
    }
    let last = stages.last().unwrap();
    let propellant: f64 = stages
        .iter()
        .enumerate()
        .filter(|(k, _)| !locked_out[*k])
        .map(|(_, s)| s.motor.propellant_mass)
        .sum();
    let burn_time = pts.last().map_or(last_burning_end, |p| p.time).max(last_burning_end);
    MotorSpec {
        designation: stages
            .iter()
            .enumerate()
            .filter(|(k, _)| !locked_out[*k])
            .map(|(_, s)| s.motor.designation.clone())
            .collect::<Vec<_>>()
            .join(" + "),
        diameter: last.motor.diameter,
        length: last.motor.length,
        burn_time,
        propellant_mass: propellant,
        total_mass: last.motor.dry_mass + propellant,
        dry_mass: last.motor.dry_mass,
        max_thrust: stages
            .iter()
            .enumerate()
            .filter(|(k, _)| !locked_out[*k])
            .map(|(_, s)| s.motor.max_thrust)
            .fold(0.0, f64::max),
        thrust_curve: pts,
        mass_table: None,
    }
}

/// Propagate a jettisoned booster stage from separation `(t_sep, pos_sep, vel_sep)`
/// to ground impact (`z <= 0`) using 3-DOF RK4 in the exact same flight atmosphere
/// and wind profile as the main 6-DOF vehicle.
fn propagate_booster_trajectory(
    t_sep: f64,
    pos_sep: Vec3,
    vel_sep: Vec3,
    booster_stage: &StageSpec,
    upper_stage: &StageSpec,
    options: &SixDofOptions,
    physics: &FlightPhysicsInputs,
) -> Option<BoosterTrajectory> {
    let rec = booster_stage.booster_recovery.as_ref();
    let booster_mass = match rec.and_then(|r| r.dry_mass_override) {
        Some(dm) if dm.is_finite() && dm > 0.0 => dm + booster_stage.motor.dry_mass,
        _ => {
            let derived = booster_stage.vehicle.dry_mass + booster_stage.motor.dry_mass
                - (upper_stage.vehicle.dry_mass + upper_stage.motor.total_mass);
            derived.max(booster_stage.motor.dry_mass).max(0.01)
        }
    };
    let d_booster = rec
        .and_then(|r| r.ref_diameter_override)
        .filter(|d| d.is_finite() && *d > 0.0)
        .unwrap_or(booster_stage.vehicle.ref_diameter);
    let a_ref = PI * (0.5 * d_booster).powi(2);
    let booster_length = rec
        .and_then(|r| r.length_override)
        .filter(|l| l.is_finite() && *l > 0.0)
        .unwrap_or_else(|| {
            (booster_stage.vehicle.total_length - upper_stage.vehicle.total_length).max(d_booster * 3.0)
        });
    let booster_tumble_cda = if options.enable_drogue_tumble_drag == Some(false) {
        0.0
    } else {
        DROGUE_BODY_TUMBLE_CD * d_booster * booster_length
    };
    let drogue = rec.and_then(|r| r.drogue.as_ref());
    let main_chute = rec.and_then(|r| r.main_chute.as_ref());
    let has_recovery = drogue.is_some() || main_chute.is_some();

    let launch_alt_asl = options.launch_altitude_asl.unwrap_or(0.0);
    let wind_speed_surface = options.wind_speed_surface.unwrap_or(3.0);
    let wind_azimuth_deg = options.wind_azimuth_deg.unwrap_or(90.0);
    let main_deploy_alt = rec
        .and_then(|r| r.main_deploy_altitude_agl)
        .filter(|a| a.is_finite() && *a > 0.0)
        .unwrap_or_else(|| options.main_deploy_altitude_agl.unwrap_or(250.0));
    let drag_cd_scale = options.drag_cd_scale.unwrap_or(1.0);
    let terms = physics.terms.as_ref();
    let terrain = options.terrain_grid.as_ref();

    let flow_drag = |p: Vec3, v: Vec3, apogee_reached: bool, drogue_open: bool, main_open: bool| -> (Vec3, Vec3, f64) {
        let z_agl = (p.z - ground_z_at(terrain, &p)).max(0.0);
        let alt_asl = launch_alt_asl + p.z.max(0.0);
        let (rho, sos) = match active_air_at(terms, alt_asl) {
            None => atmosphere_at(alt_asl),
            Some((rho, sos, _)) => (rho, sos),
        };
        let wind = match terms.and_then(|t| t.wind.as_ref()) {
            Some(profile) => profile.wind_at(alt_asl),
            None => wind_vector_at(z_agl, wind_speed_surface, wind_azimuth_deg),
        };
        let v_rel = Vec3 { x: v.x - wind.x, y: v.y - wind.y, z: v.z - wind.z };
        let speed = (v_rel.x * v_rel.x + v_rel.y * v_rel.y + v_rel.z * v_rel.z).sqrt();
        let cda = if main_open {
            if let Some(c) = main_chute {
                PI * (0.5 * c.diameter).powi(2) * c.cd
            } else {
                booster_tumble_cda.max(a_ref * 1.1) * drag_cd_scale
            }
        } else if drogue_open {
            if let Some(c) = drogue {
                PI * (0.5 * c.diameter).powi(2) * c.cd + booster_tumble_cda
            } else {
                booster_tumble_cda.max(a_ref * 1.1) * drag_cd_scale
            }
        } else if !apogee_reached {
            let mach = if sos > 0.0 { speed / sos } else { 0.0 };
            let cd_open_top = aero_at_mach(mach, false, &booster_stage.vehicle).max(0.75);
            a_ref * cd_open_top * drag_cd_scale
        } else {
            // Descending unrecovered booster tumbles broadside.
            booster_tumble_cda.max(a_ref * 1.1) * drag_cd_scale
        };
        let k_drag = 0.5 * rho * cda / booster_mass;
        (wind, v_rel, k_drag)
    };

    let accel = |p: Vec3, v: Vec3, apogee_reached: bool, drogue_open: bool, main_open: bool| -> Vec3 {
        let (_, v_rel, k_drag) = flow_drag(p, v, apogee_reached, drogue_open, main_open);
        let speed = (v_rel.x * v_rel.x + v_rel.y * v_rel.y + v_rel.z * v_rel.z).sqrt();
        let k = -k_drag * speed;
        Vec3 {
            x: k * v_rel.x,
            y: k * v_rel.y,
            z: k * v_rel.z - G0,
        }
    };

    let is_vec_finite = |v: Vec3| v.x.is_finite() && v.y.is_finite() && v.z.is_finite();

    let mut t = t_sep;
    let mut pos = pos_sep;
    let mut vel = vel_sep;
    let mut apogee_alt = pos.z;
    let mut apogee_time = t;
    let mut apogee_reached = vel.z <= 0.0;
    let mut drogue_open = apogee_reached && drogue.is_some();
    // Main deployment altitude is pad-relative barometric AGL (matching real barometric altimeters).
    let mut main_open = apogee_reached && main_chute.is_some() && pos.z <= main_deploy_alt;
    let g_init = ground_z_at(terrain, &pos);
    let mut terminated = pos.z <= g_init;
    if !(is_vec_finite(pos) && is_vec_finite(vel) && t.is_finite() && booster_mass.is_finite() && booster_mass > 0.0) {
        return None;
    }

    let speed_of = |v: Vec3| (v.x * v.x + v.y * v.y + v.z * v.z).sqrt();
    let mut raw: Vec<BoosterPoint> = Vec::with_capacity(512);
    raw.push(BoosterPoint {
        time: t,
        x: pos.x,
        y: pos.y,
        altitude: pos.z.max(g_init),
        speed: speed_of(vel),
    });

    let dt = 0.05_f64;
    const MIN_SUB_DT: f64 = 1e-5;
    let max_t = t_sep + 3600.0;
    let mut apogee_idx = 0usize;

    while !terminated && t < max_t {
        let mut rem = dt.min(max_t - t);
        let mut touched_here = false;
        while rem > 1e-12 && !terminated {
            let (wind, v_rel, k_drag) = flow_drag(pos, vel, apogee_reached, drogue_open, main_open);
            let speed = speed_of(v_rel);
            let drag_rate = k_drag * speed;
            if !is_vec_finite(wind)
                || !is_vec_finite(v_rel)
                || !k_drag.is_finite()
                || k_drag < 0.0
                || !speed.is_finite()
                || !drag_rate.is_finite()
            {
                return None;
            }
            let tau_drag = if drag_rate > 1e-12 { 1.0 / drag_rate } else { f64::INFINITY };
            let h = rem.min((0.1 * tau_drag).max(MIN_SUB_DT));

            let (next_pos, next_vel) = if h * drag_rate > 0.2 {
                // Stiff quadratic-drag regime (e.g. lightweight booster opening a large chute
                // at high speed): exact implicit-Euler quadratic-drag update
                // `v_rel_next * (1 + h * k_drag * |v_rel_next|) = v_rel + h * g`
                // is unconditionally stable, cancellation-free, and exact at terminal velocity.
                let w = Vec3 {
                    x: v_rel.x,
                    y: v_rel.y,
                    z: v_rel.z - h * G0,
                };
                let w_mag = speed_of(w);
                let disc_arg = 1.0 + 4.0 * h * k_drag * w_mag;
                if !w_mag.is_finite() || !disc_arg.is_finite() || disc_arg < 1.0 {
                    return None;
                }
                let disc = disc_arg.sqrt();
                let scale = 2.0 / (1.0 + disc);
                if !scale.is_finite() || scale <= 0.0 {
                    return None;
                }
                let v_rel_next = Vec3 { x: w.x * scale, y: w.y * scale, z: w.z * scale };
                let nv = Vec3 {
                    x: wind.x + v_rel_next.x,
                    y: wind.y + v_rel_next.y,
                    z: wind.z + v_rel_next.z,
                };
                let np = Vec3 {
                    x: pos.x + 0.5 * h * (vel.x + nv.x),
                    y: pos.y + 0.5 * h * (vel.y + nv.y),
                    z: pos.z + 0.5 * h * (vel.z + nv.z),
                };
                (np, nv)
            } else {
                let k1_v = accel(pos, vel, apogee_reached, drogue_open, main_open);
                let k1_p = vel;

                let p2 = Vec3 { x: pos.x + 0.5 * h * k1_p.x, y: pos.y + 0.5 * h * k1_p.y, z: pos.z + 0.5 * h * k1_p.z };
                let v2 = Vec3 { x: vel.x + 0.5 * h * k1_v.x, y: vel.y + 0.5 * h * k1_v.y, z: vel.z + 0.5 * h * k1_v.z };
                let k2_v = accel(p2, v2, apogee_reached, drogue_open, main_open);
                let k2_p = v2;

                let p3 = Vec3 { x: pos.x + 0.5 * h * k2_p.x, y: pos.y + 0.5 * h * k2_p.y, z: pos.z + 0.5 * h * k2_p.z };
                let v3 = Vec3 { x: vel.x + 0.5 * h * k2_v.x, y: vel.y + 0.5 * h * k2_v.y, z: vel.z + 0.5 * h * k2_v.z };
                let k3_v = accel(p3, v3, apogee_reached, drogue_open, main_open);
                let k3_p = v3;

                let p4 = Vec3 { x: pos.x + h * k3_p.x, y: pos.y + h * k3_p.y, z: pos.z + h * k3_p.z };
                let v4 = Vec3 { x: vel.x + h * k3_v.x, y: vel.y + h * k3_v.y, z: vel.z + h * k3_v.z };
                let k4_v = accel(p4, v4, apogee_reached, drogue_open, main_open);
                let k4_p = v4;

                let np = Vec3 {
                    x: pos.x + (h / 6.0) * (k1_p.x + 2.0 * k2_p.x + 2.0 * k3_p.x + k4_p.x),
                    y: pos.y + (h / 6.0) * (k1_p.y + 2.0 * k2_p.y + 2.0 * k3_p.y + k4_p.y),
                    z: pos.z + (h / 6.0) * (k1_p.z + 2.0 * k2_p.z + 2.0 * k3_p.z + k4_p.z),
                };
                let nv = Vec3 {
                    x: vel.x + (h / 6.0) * (k1_v.x + 2.0 * k2_v.x + 2.0 * k3_v.x + k4_v.x),
                    y: vel.y + (h / 6.0) * (k1_v.y + 2.0 * k2_v.y + 2.0 * k3_v.y + k4_v.y),
                    z: vel.z + (h / 6.0) * (k1_v.z + 2.0 * k2_v.z + 2.0 * k3_v.z + k4_v.z),
                };
                (np, nv)
            };

            if !is_vec_finite(next_pos) || !is_vec_finite(next_vel) {
                // Guard cleanly: non-finite states must never fabricate a fake ground impact.
                return None;
            }

            let g_curr = ground_z_at(terrain, &pos);
            let g_next = ground_z_at(terrain, &next_pos);
            if next_pos.z <= g_next {
                let d_curr = pos.z - g_curr;
                let d_next = next_pos.z - g_next;
                let denom = d_curr - d_next;
                let frac = if denom > 1e-12 { (d_curr / denom).clamp(0.0, 1.0) } else { 1.0 };
                t += frac * h;
                let lx = pos.x + frac * (next_pos.x - pos.x);
                let ly = pos.y + frac * (next_pos.y - pos.y);
                let lz = ground_z_at(terrain, &Vec3 { x: lx, y: ly, z: 0.0 });
                pos = Vec3 { x: lx, y: ly, z: lz };
                vel = Vec3 {
                    x: vel.x + frac * (next_vel.x - vel.x),
                    y: vel.y + frac * (next_vel.y - vel.y),
                    z: vel.z + frac * (next_vel.z - vel.z),
                };
                terminated = true;
                touched_here = true;
                raw.push(BoosterPoint { time: t, x: pos.x, y: pos.y, altitude: lz, speed: speed_of(vel) });
                break;
            }

            t += h;
            rem -= h;
            pos = next_pos;
            vel = next_vel;
            if pos.z > apogee_alt {
                apogee_alt = pos.z;
                apogee_time = t;
                apogee_idx = raw.len();
            }
            if !apogee_reached && vel.z <= 0.0 {
                apogee_reached = true;
                if drogue.is_some() {
                    drogue_open = true;
                }
            }
            if apogee_reached && !main_open && main_chute.is_some() && pos.z <= main_deploy_alt {
                main_open = true;
            }
        }
        if !touched_here {
            raw.push(BoosterPoint { time: t, x: pos.x, y: pos.y, altitude: pos.z, speed: speed_of(vel) });
        }
    }

    // Decimate to <= 200 evenly spaced points while keeping separation, apogee, and impact.
    const MAX_BOOSTER_POINTS: usize = 200;
    let points = if raw.len() <= MAX_BOOSTER_POINTS {
        raw
    } else {
        let last_idx = raw.len() - 1;
        let mut keep = std::collections::BTreeSet::new();
        keep.insert(0);
        keep.insert(apogee_idx.min(last_idx));
        keep.insert(last_idx);
        let slots = MAX_BOOSTER_POINTS - 3;
        for i in 1..=slots {
            let idx = (i * last_idx) / (slots + 1);
            keep.insert(idx);
        }
        keep.into_iter().map(|i| raw[i]).collect()
    };

    let landing_distance = pos.x.hypot(pos.y);
    let landing_elevation_rel_m = ground_z_at(terrain, &pos);
    let landing_terrain_slope_deg = terrain.map_or(0.0, |g| g.slope_deg_at(pos.x, pos.y));
    Some(BoosterTrajectory {
        separation_time: t_sep,
        separation_altitude: pos_sep.z.max(0.0),
        apogee_altitude: apogee_alt.max(0.0),
        apogee_time,
        landing_position: LandingPosition { x: pos.x, y: pos.y },
        landing_distance,
        landing_velocity: speed_of(vel),
        landing_elevation_rel_m,
        landing_terrain_slope_deg,
        impact_time: t,
        descent_time: (t - t_sep).max(0.0),
        booster_mass,
        has_recovery,
        terminated,
        points,
    })
}

/// Serial multi-stage flight. Each stage flies its own vehicle (mass, CG,
/// aero tables, canopies) and motor on stage-local motor time; the rigid
/// state carries through each separation. Supports optional upper-stage
/// ignition tilt-lockout (`max_ignition_tilt_deg`) and propagates the
/// jettisoned booster's post-separation trajectory to ground impact.
pub fn simulate_staged_flight(stages: &[StageSpec], options: &SixDofOptions) -> Result<SimulationResult, String> {
    simulate_staged_flight_with_forced_lockout(stages, options, None)
}

/// Serial multi-stage flight with optional unconditional upper-stage ignition
/// suppression (`force_lockout_from_stage = Some(1)` for the conditional
/// `stage2-no-light` hazard branch, guaranteeing lockout even at exact `0.0°` tilt).
pub fn simulate_staged_flight_with_forced_lockout(
    stages: &[StageSpec],
    options: &SixDofOptions,
    force_lockout_from_stage: Option<usize>,
) -> Result<SimulationResult, String> {
    if stages.is_empty() { return Err("simulateStagedFlight: at least one stage is required".to_string()); }
    for (k, s) in stages.iter().enumerate() {
        validate_motor_spec(&s.motor)?;
        if !(s.ignition_delay_s >= 0.0 && s.ignition_delay_s.is_finite() && s.separation_delay_s >= 0.0 && s.separation_delay_s.is_finite()) {
            return Err(format!("simulateStagedFlight: stage {k} delays must be finite and non-negative"));
        }
        if let Some(limit) = s.max_ignition_tilt_deg {
            if !limit.is_finite() || !(0.0..=90.0).contains(&limit) {
                return Err(format!(
                    "simulateStagedFlight: stage {k} maxIgnitionTiltDeg must be finite and in [0, 90] (got {limit})"
                ));
            }
        }
    }
    if stages.len() == 1
        && stages[0].ignition_delay_s == 0.0
        && stages[0].nozzle_exit_diameter.is_none()
        && stages[0].thrust_reference_pressure_pa.is_none()
    {
        return simulate_flight(&stages[0].vehicle, &stages[0].motor, options);
    }
    let tl = stage_timeline(stages);
    let physics = flight_physics_inputs(options)?;
    // Per-stage DiagnosticTerms so each stage can declare its own optional
    // user-entered nozzle exit diameter & static-test reference pressure.
    let mut stage_terms: Vec<Option<DiagnosticTerms>> = Vec::with_capacity(stages.len());
    for (k, s) in stages.iter().enumerate() {
        let mut t_stage = physics.terms.clone();
        if let Some(d) = s.nozzle_exit_diameter {
            if !d.is_finite() || d < 0.0 || d > NOZZLE_EXIT_DIAMETER_MAX_M {
                return Err(format!(
                    "simulateStagedFlight: stage {k} nozzleExitDiameter must be finite in [0, {NOZZLE_EXIT_DIAMETER_MAX_M}] (got {})",
                    format_js_num(d)
                ));
            }
            let p_ref = match s.thrust_reference_pressure_pa.or(options.thrust_reference_pressure_pa) {
                None => 101325.0,
                Some(p) if p.is_finite() && p > 0.0 => p,
                Some(p) => {
                    return Err(format!(
                        "simulateStagedFlight: stage {k} thrustReferencePressurePa must be finite and positive (got {})",
                        format_js_num(p)
                    ));
                }
            };
            let ae = PI * (d / 2.0).powi(2);
            let tp = if ae > 0.0 {
                Some(ThrustPressureTerm { exit_area_m2: ae, reference_pressure_pa: p_ref })
            } else {
                None
            };
            let dt = t_stage.get_or_insert(DiagnosticTerms {
                thrust_pressure: None,
                atmosphere: None,
                measured: None,
                wind: None,
                geodetic: None,
                disable_drogue_tumble_drag: options.enable_drogue_tumble_drag == Some(false),
            });
            dt.thrust_pressure = tp;
        }
        stage_terms.push(t_stage);
    }
    // Active stage at time `t` given the lockout vector: a locked-out stage
    // never burns and never separates downstream upper stages, so stage `k`
    // can only become active if every preceding stage `0..k` was not locked out.
    let active_for = |t: f64, locked: &[bool]| -> usize {
        let mut st = 0usize;
        for k in 1..stages.len() {
            if locked[k - 1] {
                break;
            }
            if t >= tl[k].0 {
                st = k;
            } else {
                break;
            }
        }
        st
    };

    // Pre-clone coasting-drag-only vehicle variants for any stage that may be
    // locked out (so an unignited upper stage uses coasting drag, not powered).
    let inert_vehicles: Vec<Vehicle> = stages
        .iter()
        .map(|s| {
            let mut v = s.vehicle.clone();
            v.aero_powered_cd = v.aero_coasting_cd.clone();
            v
        })
        .collect();

    // Opt-in upper-stage ignition tilt-lockout or forced conditional no-light evaluation.
    let mut locked_out = vec![false; stages.len()];
    let mut ignition_tilt_deg: Option<f64> = None;
    let mut lockout_reason: Option<String> = None;
    if let Some(start_k) = force_lockout_from_stage {
        if start_k >= 1 && start_k < stages.len() {
            for flag in &mut locked_out[start_k..] {
                *flag = true;
            }
            lockout_reason = Some(format!(
                "Stage {} ignition suppressed by conditional stage2-no-light hazard branch",
                start_k + 1
            ));
        }
    }
    if stages.iter().skip(1).any(|s| s.max_ignition_tilt_deg.is_some()) {
        let mut probe_opts = options.clone();
        probe_opts.record_telemetry = false;
        probe_opts.record_moment_arm_history = false;
        for k in 1..stages.len() {
            if locked_out[k] {
                continue;
            }
            let Some(limit) = stages[k].max_ignition_tilt_deg else {
                continue;
            };
            let t_ign = tl[k].1;
            let probe_timeline = build_staged_timeline_motor(stages, &tl, &locked_out);
            let probe_driver_idx = locked_out
                .iter()
                .position(|&b| b)
                .unwrap_or(stages.len() - 1);
            let probe_eval = |context: LoadContext, state: &RigidState| {
                let st_idx = active_for(context.time, &locked_out);
                let s = &stages[st_idx];
                let (t_local, veh) = if locked_out[st_idx] {
                    (-1.0, &inert_vehicles[st_idx])
                } else {
                    (context.time - tl[st_idx].1, &s.vehicle)
                };
                let main_elapsed = context.main_deploy_time.map(|t0| (context.time - t0).max(0.0));
                compute_flight_loads_full(
                    t_local, state, context.drogue_deployed, context.main_deployed,
                    context.rail_bound, context.launch_altitude_asl,
                    context.wind_speed_surface, context.wind_azimuth_deg,
                    context.fin_cant_rad, veh, &s.motor, context.drag_cd_scale,
                    stage_terms[st_idx].as_ref(), main_elapsed, context.main_inflation_duration_s,
                ).map(|fl| fl.into_driver(false))
            };
            let probe = simulate_driver(&stages[probe_driver_idx].vehicle, &probe_timeline, &probe_opts, &probe_eval, Some(t_ign), false, None, f64::INFINITY)?;
            if probe.touched_down {
                for flag in &mut locked_out[k..] {
                    *flag = true;
                }
                lockout_reason = Some(format!(
                    "Stage {} ignition locked out: vehicle impacted before scheduled ignition (t = {:.2} s)",
                    k + 1, t_ign
                ));
            } else {
                let tilt = zenith_tilt_deg(&probe.final_state.q);
                ignition_tilt_deg = Some(tilt);
                if tilt > limit {
                    for flag in &mut locked_out[k..] {
                        *flag = true;
                    }
                    lockout_reason = Some(format!(
                        "Stage {} ignition locked out: zenith tilt {:.1}° exceeds {:.1}° limit",
                        k + 1, tilt, limit
                    ));
                }
            }
        }
    }

    let timeline = build_staged_timeline_motor(stages, &tl, &locked_out);
    // Final active stage for recovery-chute event flags: the first locked-out
    // stage (which coasts inert to recovery without separating further) or the
    // top-most sustainer when no stage is locked out.
    let final_stage_idx = locked_out
        .iter()
        .position(|&b| b)
        .unwrap_or(stages.len() - 1);
    let t_sep = if stages.len() >= 2 && tl[0].3.is_finite() { Some(tl[0].3) } else { None };
    let sep_before: std::cell::Cell<Option<(f64, RigidState)>> = std::cell::Cell::new(None);
    let sep_after: std::cell::Cell<Option<(f64, RigidState)>> = std::cell::Cell::new(None);

    // Track committed kinematics brackets for every scheduled stage event time
    // directly from the driver so events stay finite even when telemetry is off.
    let mut tracked_times: Vec<f64> = Vec::new();
    for (k, w) in tl.iter().enumerate() {
        if k > 0 && locked_out[k - 1] {
            break;
        }
        if k > 0 && w.0.is_finite() {
            tracked_times.push(w.0);
        }
        if (k > 0 || w.1 > 0.0) && w.1.is_finite() {
            tracked_times.push(w.1);
        }
    }
    let event_brackets: std::cell::RefCell<Vec<(f64, Option<(f64, RigidState)>, Option<(f64, RigidState)>)>> =
        std::cell::RefCell::new(tracked_times.into_iter().map(|te| (te, None, None)).collect());

    let wind_az = options.wind_azimuth_deg.unwrap_or(90.0);
    let fin_cant = options.fin_cant_angle_deg.unwrap_or(0.0) * PI / 180.0;
    let stage_hoists: Vec<FlightHoist> = stages
        .iter()
        .enumerate()
        .map(|(k, s)| {
            let veh = if locked_out[k] { &inert_vehicles[k] } else { &s.vehicle };
            FlightHoist::new(veh, &s.motor, wind_az, fin_cant)
        })
        .collect();
    let evaluator = |context: LoadContext, state: &RigidState| {
        if matches!(context.phase, LoadPhase::MacroSample | LoadPhase::TouchdownSample) {
            if let Some(ts) = t_sep {
                if context.time <= ts {
                    sep_before.set(Some((context.time, *state)));
                } else if sep_after.get().is_none() {
                    sep_after.set(Some((context.time, *state)));
                }
            }
            for entry in event_brackets.borrow_mut().iter_mut() {
                if context.time <= entry.0 {
                    entry.1 = Some((context.time, *state));
                } else if entry.2.is_none() {
                    entry.2 = Some((context.time, *state));
                }
            }
        }
        let k = active_for(context.time, &locked_out);
        let s = &stages[k];
        let (t_local, veh) = if locked_out[k] {
            (-1.0, &inert_vehicles[k])
        } else {
            (context.time - tl[k].1, &s.vehicle)
        };
        let main_elapsed = context.main_deploy_time.map(|t0| (context.time - t0).max(0.0));
        let need_diag = options.record_moment_arm_history
            && context.phase == LoadPhase::MacroSample;
        let need_alpha_in_recovery = options.record_telemetry
            && matches!(context.phase, LoadPhase::MacroSample | LoadPhase::TouchdownSample);
        compute_flight_loads_full_ex(
            t_local, state, context.drogue_deployed, context.main_deployed,
            context.rail_bound, context.launch_altitude_asl,
            context.wind_speed_surface, context.wind_azimuth_deg,
            context.fin_cant_rad, veh, &s.motor, context.drag_cd_scale,
            stage_terms[k].as_ref(), main_elapsed, context.main_inflation_duration_s,
            Some(&stage_hoists[k]), need_alpha_in_recovery, need_diag,
        ).map(|fl| fl.into_driver(need_diag))
    };
    let outcome = simulate_driver(
        &stages[final_stage_idx].vehicle,
        &timeline,
        options,
        &evaluator,
        None,
        false,
        None,
        f64::INFINITY,
    )?;
    let flight_end_t = outcome.final_time;
    let touched_down = outcome.touched_down;
    let mut result = outcome.result;
    // Recompute landing mass and kinetic energy from the active stage at
    // termination so locked-out upper stages (or early touchdowns before stage
    // separation) include their unburned propellant and actual dry mass.
    let end_stage_idx = active_for(flight_end_t, &locked_out);
    let end_t_local = if locked_out[end_stage_idx] {
        -1.0
    } else {
        flight_end_t - tl[end_stage_idx].1
    };
    let (end_mot_mass, _) = motor_mass_at(&stages[end_stage_idx].motor, end_t_local);
    let true_landing_mass = stages[end_stage_idx].vehicle.dry_mass + end_mot_mass;
    result.landing_mass = true_landing_mass;
    result.landing_kinetic_energy =
        0.5 * true_landing_mass * result.landing_velocity * result.landing_velocity;
    if !result.landing_kinetic_energy.is_finite() {
        result.validity = "FAIL".to_string();
    }
    // Name only committed in-flight stage events on the result's own clock.
    // Never emit separations or ignitions at/after touchdown, and never emit
    // downstream stage events after a locked-out stage.
    let brackets_snap = event_brackets.into_inner();
    let at = |t: f64| -> (f64, f64) {
        let tel = &result.telemetry;
        if let Some(i) = tel.iter().position(|p| p.time >= t) {
            if i > 0 {
                let (a, b) = (&tel[i - 1], &tel[i]);
                let dt_seg = b.time - a.time;
                if dt_seg > 1e-12 {
                    let u = ((t - a.time) / dt_seg).clamp(0.0, 1.0);
                    return (
                        a.altitude + (b.altitude - a.altitude) * u,
                        a.speed + (b.speed - a.speed) * u,
                    );
                }
                return (a.altitude, a.speed);
            } else if (tel[0].time - t).abs() <= 1e-9 {
                return (tel[0].altitude, tel[0].speed);
            }
        }
        // Fallback to exact driver-committed brackets (e.g. when record_telemetry is false).
        if let Some((_, b0, b1)) = brackets_snap.iter().find(|(te, _, _)| (*te - t).abs() <= 1e-12) {
            match (*b0, *b1) {
                (Some((t0, s0)), Some((t1, s1))) if t1 > t0 + 1e-12 => {
                    let u = ((t - t0) / (t1 - t0)).clamp(0.0, 1.0);
                    let z = (s0.r.z + u * (s1.r.z - s0.r.z)).max(0.0);
                    let v0 = s0.v.norm();
                    let v1 = s1.v.norm();
                    return (z, v0 + u * (v1 - v0));
                }
                (Some((_, s0)), _) => return (s0.r.z.max(0.0), s0.v.norm()),
                (None, Some((_, s1))) => return (s1.r.z.max(0.0), s1.v.norm()),
                (None, None) => {}
            }
        }
        (0.0, 0.0)
    };
    let in_flight_at = |t_ev: f64| -> bool {
        if !t_ev.is_finite() {
            return false;
        }
        if touched_down {
            t_ev < flight_end_t
        } else {
            t_ev <= flight_end_t
        }
    };
    let mut extra = Vec::new();
    for (k, w) in tl.iter().enumerate() {
        if k > 0 && locked_out[k - 1] {
            break;
        }
        if k > 0 {
            if !in_flight_at(w.0) {
                break;
            }
            let (h, v) = at(w.0);
            extra.push(SimEvent {
                time: w.0,
                name: format!("Stage {k} separation"),
                altitude: h,
                velocity: v,
                description: format!("stage {k} jettisoned; stage {} active", k + 1),
            });
        }
        if k > 0 || w.1 > 0.0 {
            if !in_flight_at(w.1) {
                break;
            }
            let (h, v) = at(w.1);
            if locked_out[k] {
                let desc = lockout_reason
                    .clone()
                    .unwrap_or_else(|| format!("stage {} ignition locked out", k + 1));
                extra.push(SimEvent {
                    time: w.1,
                    name: format!("Stage {} ignition lockout", k + 1),
                    altitude: h,
                    velocity: v,
                    description: desc,
                });
                // Locked-out stage never burns and never separates downstream stages.
                break;
            } else {
                extra.push(SimEvent {
                    time: w.1,
                    name: format!("Stage {} ignition", k + 1),
                    altitude: h,
                    velocity: v,
                    description: stages[k].motor.designation.clone(),
                });
            }
        }
    }
    result.events.extend(extra);
    result.events.sort_by(|a, b| a.time.partial_cmp(&b.time).unwrap_or(std::cmp::Ordering::Equal));

    result.ignition_locked_out = locked_out.iter().any(|&b| b);
    result.ignition_tilt_deg = ignition_tilt_deg;
    result.lockout_reason = lockout_reason;

    if let Some(ts) = t_sep {
        // Require an actual committed in-flight separation strictly before
        // touchdown and properly bracketed by driver samples.
        let sep_committed = in_flight_at(ts);
        if sep_committed {
            let sep_kin = match (sep_before.get(), sep_after.get()) {
                (Some((t0, s0)), Some((t1, s1))) if t1 > t0 + 1e-12 && t0 <= ts && ts <= t1 => {
                    let u = ((ts - t0) / (t1 - t0)).clamp(0.0, 1.0);
                    let pos = Vec3 {
                        x: s0.r.x + u * (s1.r.x - s0.r.x),
                        y: s0.r.y + u * (s1.r.y - s0.r.y),
                        z: s0.r.z + u * (s1.r.z - s0.r.z),
                    };
                    let vel = Vec3 {
                        x: s0.v.x + u * (s1.v.x - s0.v.x),
                        y: s0.v.y + u * (s1.v.y - s0.v.y),
                        z: s0.v.z + u * (s1.v.z - s0.v.z),
                    };
                    Some((pos, vel))
                }
                (Some((t0, s0)), _) if (t0 - ts).abs() <= 1e-9 => Some((s0.r, s0.v)),
                _ => None,
            };
            if let Some((pos_sep, vel_sep)) = sep_kin {
                if pos_sep.z > 0.0 && !options.stop_at_apogee {
                    result.booster_trajectory = propagate_booster_trajectory(
                        ts, pos_sep, vel_sep, &stages[0], &stages[1], options, &physics,
                    );
                }
            }
        }
    }

    Ok(result)
}

/// R41 diagnostic entry only. Identical driver, options and product loads as
/// [`simulate_flight`]; the supplied `DiagnosticTerms` are the only difference
/// and `DiagnosticTerms::default()` is bit-identical to `simulate_flight`. No
/// command, DTO, wasm worker or ensemble path calls this.
pub fn simulate_flight_diagnostic(
    vehicle: &Vehicle,
    motor: &MotorSpec,
    options: &SixDofOptions,
    terms: &DiagnosticTerms,
) -> Result<SimulationResult, String> {
    terms.validate()?;
    let evaluator = |context: LoadContext, state: &RigidState| {
        compute_flight_loads_with_terms(
            context.time, state, context.drogue_deployed, context.main_deployed,
            context.rail_bound, context.launch_altitude_asl,
            context.wind_speed_surface, context.wind_azimuth_deg,
            context.fin_cant_rad, vehicle, motor, context.drag_cd_scale,
            Some(terms),
        ).map(|fl| fl.into_driver(options.record_moment_arm_history
            && context.phase == LoadPhase::MacroSample))
    };
    simulate_flight_with_evaluator(vehicle, motor, options, &evaluator)
}

/// Flags at the final committed state. Provenance only: never an evaluator call.
#[derive(Clone, Copy, Debug)]
pub(crate) struct DriverFlags {
    pub(crate) drogue_deployed: bool,
    pub(crate) main_deployed: bool,
    pub(crate) rail_bound: bool,
}

/// Result of one shared-driver run. `result` is the unchanged legacy result
/// (built for both policies); a bounded candidate caller uses only the final
/// committed state/time/flags plus the committed macro samples its own
/// evaluator recorded, and never exposes legacy PASS/landing labeling.
pub(crate) struct DriverOutcome {
    pub(crate) result: SimulationResult,
    pub(crate) final_time: f64,
    pub(crate) final_state: RigidState,
    pub(crate) final_flags: DriverFlags,
    pub(crate) touched_down: bool,
    pub(crate) mechanism: MechanismEvidence,
}

/// Internal mechanical seam only: all public callers still use legacy loads.
fn simulate_flight_with_evaluator(
    vehicle: &Vehicle,
    motor: &MotorSpec,
    options: &SixDofOptions,
    evaluator: &dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
) -> Result<SimulationResult, String> {
    // After burnout only the state moves the loads: motor mass, thrust and mass
    // rates are constant, and there is no scheduled air brake.
    let steady_after = if vehicle.airbrakes.is_some() { f64::INFINITY } else {
        motor.mass_table.as_ref().and_then(|m| m.last()).map_or(motor.burn_time, |p| p.time.max(motor.burn_time))
    };
    // Legacy path: no diagnostic bookkeeping at all.
    simulate_driver(vehicle, motor, options, evaluator, None, false, None, steady_after).map(|outcome| outcome.result)
}

/// Candidate-only bridge: an exact bounded stop.
///
/// The final committed macro state is integrated with a last bracket of
/// `[previous, horizon]`; no stage or event probe is evaluated beyond
/// `horizon`. The legacy wrapper above keeps its unchanged `t += dt` loop and
/// 300 s horizon, so this policy cannot move legacy behavior.
pub(crate) fn drive_candidate(
    vehicle: &Vehicle,
    motor: &MotorSpec,
    options: &SixDofOptions,
    horizon_s: f64,
    evaluator: &dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
    controls: Option<CandidateDiagnosticControls>,
) -> Result<DriverOutcome, String> {
    if !horizon_s.is_finite() || !(horizon_s > 0.0) {
        return Err(format!(
            "bounded candidate driver: horizon must be finite and positive (got {})",
            format_js_num(horizon_s)
        ));
    }
    let mut diagnostics = AdaptiveDiagnostics::for_motor(motor, controls);
    simulate_driver(vehicle, motor, options, evaluator, Some(horizon_s), false, Some(&mut diagnostics), f64::INFINITY)
}

pub(crate) fn drive_profile_candidate(
    vehicle: &Vehicle, motor: &MotorSpec, options: &SixDofOptions, horizon_s: f64,
    evaluator: &dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
    controls: Option<CandidateDiagnosticControls>,
) -> Result<DriverOutcome, String> {
    if !horizon_s.is_finite() || horizon_s <= 0.0 {
        return Err("bounded profile driver: horizon must be finite and positive".into());
    }
    let mut diagnostics = AdaptiveDiagnostics::for_motor(motor, controls);
    simulate_driver(vehicle, motor, options, evaluator, Some(horizon_s), true, Some(&mut diagnostics), f64::INFINITY)
}

fn simulate_driver(
    vehicle: &Vehicle,
    motor: &MotorSpec,
    options: &SixDofOptions,
    evaluator: &dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
    horizon: Option<f64>,
    profile_events: bool,
    mut diagnostics: Option<&mut AdaptiveDiagnostics>,
    // From this time the evaluator depends on the state alone.
    steady_after: f64,
) -> Result<DriverOutcome, String> {
    validate_motor_spec(motor)?;
    let raw_rail_length = finite_opt(options.rail_length, 3.0, "railLength")?;
    if !(raw_rail_length > 0.0) {
        return Err(format!("simulate6DofFlight: railLength must be positive (got {})", format_js_num(raw_rail_length)));
    }
    let upper_button_offset = finite_opt(options.upper_rail_button_offset_m, 0.0, "upperRailButtonOffsetM")?;
    if !(upper_button_offset >= 0.0 && upper_button_offset < raw_rail_length) {
        return Err(format!(
            "simulate6DofFlight: upperRailButtonOffsetM must be in [0, railLength) (got {} vs railLength {})",
            format_js_num(upper_button_offset), format_js_num(raw_rail_length)
        ));
    }
    let rail_length = raw_rail_length - upper_button_offset;
    let terrain = options.terrain_grid.as_ref();
    if let Some(grid) = terrain {
        grid.validate()?;
    }
    let explicit_main_inflation_s = match options.main_inflation_time_s {
        None => None,
        Some(tau) => {
            if !(tau.is_finite() && tau >= 0.0) {
                return Err(format!(
                    "simulate6DofFlight: mainInflationTimeS must be finite and nonnegative (got {})",
                    format_js_num(tau)
                ));
            }
            Some(tau)
        }
    };
    let enable_canopy_inflation = options.enable_canopy_inflation.unwrap_or(false)
        || explicit_main_inflation_s.map_or(false, |t| t > 0.0);
    let rail_elevation_deg = finite_opt(options.rail_elevation_deg, 85.0, "railElevationDeg")?;
    if rail_elevation_deg < RAIL_ELEVATION_MIN_DEG || rail_elevation_deg > RAIL_ELEVATION_MAX_DEG {
        return Err(format!(
            "simulate6DofFlight: railElevationDeg {}° is outside the declared launch-rail domain [70°, 90°]",
            format_js_num(rail_elevation_deg)
        ));
    }
    let rail_azimuth_deg = finite_opt(options.rail_azimuth_deg, 0.0, "railAzimuthDeg")?;
    let launch_altitude_asl = finite_opt(options.launch_altitude_asl, 0.0, "launchAltitudeASL")?;
    let wind_speed_surface = finite_opt(options.wind_speed_surface, 3.0, "windSpeedSurface")?;
    if !(wind_speed_surface >= 0.0) {
        return Err(format!(
            "simulate6DofFlight: windSpeedSurface must be nonnegative (got {})",
            format_js_num(wind_speed_surface)
        ));
    }
    let wind_azimuth_deg = finite_opt(options.wind_azimuth_deg, 90.0, "windAzimuthDeg")?;
    let main_deploy_alt = finite_opt(options.main_deploy_altitude_agl, 250.0, "mainDeployAltitudeAGL")?;
    if !(main_deploy_alt > 0.0) {
        return Err(format!(
            "simulate6DofFlight: mainDeployAltitudeAGL must be positive (got {})",
            format_js_num(main_deploy_alt)
        ));
    }
    let drogue_deploy_delay_s = finite_opt(options.drogue_deploy_delay_s, 0.0, "drogueDeployDelayS")?;
    if !(drogue_deploy_delay_s >= 0.0) {
        return Err(format!(
            "simulate6DofFlight: drogueDeployDelayS must be nonnegative (got {})",
            format_js_num(drogue_deploy_delay_s)
        ));
    }
    let dt = finite_opt(options.time_step, 0.01, "timeStep")?;
    if !(dt >= 1e-6) {
        return Err(format!("simulate6DofFlight: timeStep must be at least 1e-6 s (got {})", format_js_num(dt)));
    }
    let fin_cant_rad = finite_opt(options.fin_cant_angle_deg, 0.0, "finCantAngleDeg")? * PI / 180.0;
    let drag_cd_scale = options.drag_cd_scale.unwrap_or(1.0);
    if !drag_cd_scale.is_finite() || !(drag_cd_scale > 0.0) {
        return Err(format!(
            "simulate6DofFlight: dragCdScale must be a positive finite number (got {})",
            format_js_num(drag_cd_scale)
        ));
    }

    if !(vehicle.dry_mass > 0.0) {
        return Err(format!("simulate6DofFlight: vehicle dry mass must be positive (got {})", vehicle.dry_mass));
    }

    let el_rad = rail_elevation_deg * PI / 180.0;
    let az_rad = rail_azimuth_deg * PI / 180.0;
    // V8 shims: the mirrored `Math.cos`/`Math.sin` of the rail angles (the
    // initial attitude fixes the flight plane).
    let cos_el = crate::v8_math::js_cos(el_rad);
    let sin_az = crate::v8_math::js_sin(az_rad);
    let rail_vector = Vec3 {
        x: cos_el * sin_az,
        y: cos_el * crate::v8_math::js_cos(az_rad),
        z: crate::v8_math::js_sin(el_rad),
    };

    let dot_y = rail_vector.y;
    let mut initial_q = Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 };
    if dot_y < 0.9999 {
        let rx = rail_vector.z;
        let rz = -rail_vector.x;
        let axis_len = (rx * rx + rz * rz).sqrt();
        if axis_len > 1e-6 {
            let angle = crate::v8_math::js_acos(dot_y.max(-1.0).min(1.0));
            let sin_half = crate::v8_math::js_sin(angle / 2.0);
            initial_q = Quat {
                w: crate::v8_math::js_cos(angle / 2.0),
                x: rx / axis_len * sin_half,
                y: 0.0,
                z: rz / axis_len * sin_half,
            };
        }
    }

    let mut t = 0.0f64;
    let mut pos = Vec3::zero();
    let mut vel = Vec3::zero();
    let mut q = normalize_quaternion(&initial_q);
    let mut omega_p = 0.0f64;
    let mut omega_q = 0.0f64;
    let mut omega_r = 0.0f64;

    let mut max_altitude = 0.0f64;
    let mut max_speed = 0.0f64;
    let mut max_mach = 0.0f64;
    let mut max_alpha_deg = 0.0f64;
    let mut apogee_time = 0.0f64;
    let mut apogee_pos = Vec3::zero();
    let mut max_accel = 0.0f64;

    let mut rail_exit_vel = 0.0f64;
    // Display-telemetry recorder (opt-in). `has_left_rail_display` mirrors the
    // oracle's local `hasLeftRail` flag, which drives the sampling cadence.
    let mut telemetry: Vec<TelemetryPoint> = Vec::new();
    let mut moment_arm_history = Vec::new();
    let mut has_left_rail_display = false;
    let mut weathercock_angle_deg = 0.0f64;
    let mut burnout_alt = 0.0f64;
    let mut burnout_vel = 0.0f64;
    let mut is_apogee_reached = false;
    let mut is_drogue_deployed = false;
    let mut drogue_deploy_target: Option<(f64, f64, f64)> = None;
    let mut is_main_deployed = false;
    let mut main_deploy_time: Option<f64> = None;
    let mut main_inflation_duration_s = 0.0f64;
    let mut drogue_opening_shock_n: Option<f64> = None;
    let mut main_opening_shock_n: Option<f64> = None;
    let mut event_state = EventState::newton();
    let mut prev_sample = EventSamplePair { t: 0.0, altitude_along_rail: 0.0, vertical_velocity: 0.0, altitude: 0.0 };
    let mut prev_full_state = RigidState {
        r: Vec3::zero(),
        v: Vec3::zero(),
        q: initial_q,
        w: Vec3::zero(),
    };
    let mut prev_event_state = EventState::newton();

    let mut events: Vec<SimEvent> = vec![SimEvent {
        time: 0.0,
        name: "Ignition & Rail Guidance".to_string(),
        altitude: 0.0,
        velocity: 0.0,
        description: format!(
            "Motor {} ignited at {:.1}° rail elevation. Liftoff mass: {:.2} kg.",
            motor.designation,
            rail_elevation_deg,
            vehicle.dry_mass + motor.total_mass
        ),
    }];

    // 3600 s (was 300 s): high flights under small canopies outlasted the old
    // horizon and ended as "timeout" mid-descent (coverage-10pct F0). A flight
    // that touched down before 300 s is unchanged.
    let max_sim_time = horizon.unwrap_or(3600.0f64);
    let mut saw_unsupported = false;
    let mut saw_extrapolated = false;
    let mut excursion_tracker = ExcursionTracker::default();
    let mut touchdown_tau: Option<f64> = None;
    let mut touchdown_nominal = false;
    let mut probe = AdaptiveResult {
        state: RigidState { r: pos, v: vel, q, w: sim_omega_to_kernel(omega_p, omega_q, omega_r) },
        dense: Vec::new(),
        committed_validity: Vec::new(),
    };
    let mut macro_iterations: u64 = 0;
    const MAX_MACRO_ITERATIONS: u64 = 5_000_000;

    let tol = diagnostics.as_ref()
        .map(|d| d.tolerance_policy.tolerances())
        .unwrap_or_else(|| AdaptiveTolerances { r: 1e-3, v: 1e-2, q: 1e-5, w: 1e-3 });
    // Time-tabulated thrust breakpoints are always the cut list. The only
    // legacy no-split arm is the explicit diagnostic override.
    let cut_knots = match diagnostics.as_ref() {
        Some(d) => d.cut_knots.clone(),
        None => thrust_cut_times(motor),
    };
    let apply_split = diagnostics.as_ref().map_or(true, |d| d.split_at_thrust_knots);

    loop {
        if let Some(stop) = horizon {
            if t > stop { break; }
        } else if !(t < max_sim_time) {
            break;
        }
        // ---- event restart engine over bracket [prev_sample.t, t] ----
        let mut b_t = prev_sample.t;
        let mut b_sample = prev_sample;
        let mut b_state = prev_full_state;
        let mut b_event = prev_event_state.clone();
        let mut e_state = b_state;
        let mut early_terminated = false;
        let mut transitions_in_bracket: u32 = 0;

        while b_t < t {
            if let Some((target_t, peak_alt, peak_time)) = drogue_deploy_target {
                if !is_drogue_deployed && target_t <= b_t {
                    is_drogue_deployed = true;
                    drogue_deploy_target = None;
                    if vehicle.drogue.is_some() {
                        events.push(SimEvent {
                            time: b_t,
                            name: "Apogee & Drogue Deployment".to_string(),
                            altitude: b_state.r.z,
                            velocity: b_state.v.norm(),
                            description: format!(
                                "Physical peak {:.0}m ({:.0} ft) AGL at {:.2}s; recovery activated at {:.2}s (alt {:.0}m, delay {:.2}s). High-speed drogue parachute ejected.",
                                peak_alt, peak_alt * 3.28084, peak_time, b_t, b_state.r.z, drogue_deploy_delay_s
                            ),
                        });
                    }
                    continue;
                }
            }
            let deploying_drogue_here = matches!(
                drogue_deploy_target,
                Some((target_t, _, _)) if !is_drogue_deployed && target_t <= t
            );
            let step_t = if deploying_drogue_here {
                drogue_deploy_target.unwrap().0
            } else {
                t
            };
            // Endpoint probe under CURRENT (pre-transition) flags.
            let snap_has_rail = b_event.has_left_rail;
            let snap_drogue = is_drogue_deployed;
            let snap_main = is_main_deployed;
            {
                let loads = |ts: f64, st: &RigidState| -> Result<Loads, String> {
                    let fl = evaluator(LoadContext {
                        phase: LoadPhase::EndpointProbe, time: ts,
                        drogue_deployed: snap_drogue, main_deployed: snap_main,
                        rail_bound: !snap_has_rail, launch_altitude_asl,
                        wind_speed_surface, wind_azimuth_deg, fin_cant_rad, drag_cd_scale,
                        main_deploy_time, main_inflation_duration_s,
                    }, st)?;
                    if !snap_has_rail {
                        let s_along = st.r.dot(&rail_vector);
                        let v_along = st.v.dot(&rail_vector);
                        let fdot = fl.loads.force_n.dot(&rail_vector);
                        if s_along <= 0.0 && v_along <= 0.0 && fdot <= 0.0 {
                            return Ok(Loads {
                                force_n: Vec3::zero(),
                                moment_b: Vec3::zero(),
                                inertia_b: fl.loads.inertia_b,
                                inertia_dot_b: fl.loads.inertia_dot_b,
                                mass: fl.loads.mass,
                                validity: fl.loads.validity,
                            });
                        }
                        return Ok(Loads {
                            force_n: Vec3 {
                                x: fdot * rail_vector.x,
                                y: fdot * rail_vector.y,
                                z: fdot * rail_vector.z,
                            },
                            moment_b: Vec3::zero(),
                            inertia_b: fl.loads.inertia_b,
                            inertia_dot_b: fl.loads.inertia_dot_b,
                            mass: fl.loads.mass,
                            validity: fl.loads.validity,
                        });
                    }
                    Ok(fl.loads)
                };
                integrate_into(&b_state, &loads, b_t, step_t, &tol, MAX_ADAPTIVE_STEP_CAP_S.min(step_t - b_t), INITIAL_ADAPTIVE_STEP_CAP_S.min(step_t - b_t), &cut_knots, apply_split, diagnostics.as_deref_mut(), &mut probe)?;
            }
            e_state = probe.state;
            let mut det = detect_events(
                &b_event,
                &b_sample,
                &EventInput {
                    t: step_t,
                    altitude_along_rail: e_state.r.dot(&rail_vector),
                    rail_length,
                    burn_time: motor.burn_time,
                    vertical_velocity: e_state.v.z,
                    altitude: e_state.r.z,
                    main_deploy_alt,
                },
            );
            // When a 3D terrain grid is supplied, replace flat z=0 touchdown detection
            // with the true terrain surface `z <= z_ground(x, y)`.
            let b_agl_td = b_state.r.z - ground_z_at(terrain, &b_state.r);
            let e_agl_td = e_state.r.z - ground_z_at(terrain, &e_state.r);
            if terrain.is_some() {
                det.events.retain(|e| e.name != AstraeaEvent::Touchdown);
                if !b_event.touched_down && b_event.is_apogee_reached && b_agl_td > 0.0 && e_agl_td <= 0.0 {
                    let denom = b_agl_td - e_agl_td;
                    let frac = if denom > 1e-12 { (b_agl_td / denom).clamp(0.0, 1.0) } else { 1.0 };
                    det.events.push(LocalizedEvent {
                        name: AstraeaEvent::Touchdown,
                        time: b_t + frac * (step_t - b_t),
                    });
                    det.state.touched_down = true;
                } else if !b_event.touched_down {
                    det.state.touched_down = false;
                }
            }
            let stashed_peak_time = b_event.pending_apogee_time;
            let abnormal_contact = !b_event.touched_down
                && b_agl_td > 0.0
                && e_agl_td <= 0.0
                && !det.events.iter().any(|e| e.name == AstraeaEvent::Touchdown);

            if det.events.is_empty() {
                b_event = det.state.clone();
                event_state = det.state.clone();
                if abnormal_contact {
                    // Refine touchdown root on the current path.
                    let snapped = snap_for_refine_with_inflation(b_event.has_left_rail, is_drogue_deployed, is_main_deployed, main_deploy_time, main_inflation_duration_s);
                    let refin = refine_crossing_with_terrain(
                        &b_state, b_t, step_t, &AstraeaEvent::Touchdown, &rail_vector, rail_length, main_deploy_alt,
                        terrain,
                        launch_altitude_asl, wind_speed_surface, wind_azimuth_deg, fin_cant_rad,
                        snapped, drag_cd_scale, evaluator, &cut_knots, apply_split, diagnostics.as_deref_mut(),
                    )?;
                    let td_phase = ExcursionTracker::phase_of(
                        b_event.has_left_rail, is_drogue_deployed, is_main_deployed, refin.time, motor.burn_time,
                    );
                    fold_prefix_with_excursion(
                        &probe.committed_validity, &probe.dense, refin.time, td_phase,
                        &mut saw_unsupported, &mut saw_extrapolated, &mut excursion_tracker,
                    );
                    let gz = ground_z_at(terrain, &refin.state.r);
                    e_state = RigidState { r: Vec3 { x: refin.state.r.x, y: refin.state.r.y, z: gz }, ..refin.state };
                    push_touchdown_event(&mut events, refin.time, &e_state);
                    b_event = apply_fsm_transition(&b_event, &AstraeaEvent::Touchdown, &det.state, refin.time);
                    touchdown_nominal = b_event.is_apogee_reached;
                    event_state = b_event.clone();
                    touchdown_tau = Some(refin.time);
                    early_terminated = true;
                } else {
                    let step_phase = ExcursionTracker::phase_of(
                        b_event.has_left_rail, is_drogue_deployed, is_main_deployed, b_t, motor.burn_time,
                    );
                    for (idx, v) in probe.committed_validity.iter().enumerate() {
                        match v {
                            StageValidity::Unsupported => saw_unsupported = true,
                            StageValidity::Extrapolated => saw_extrapolated = true,
                            _ => {}
                        }
                        let dt_sub = probe.dense.get(idx).map_or(0.0, |d| (d.t1 - d.t0).max(0.0));
                        excursion_tracker.record_step(*v, step_phase, dt_sub);
                    }
                    if deploying_drogue_here {
                        let (target_t, peak_alt, peak_time) = drogue_deploy_target.unwrap();
                        is_drogue_deployed = true;
                        drogue_deploy_target = None;
                        if let Some(d_chute) = vehicle.drogue.as_ref() {
                            let d_cda = (PI / 4.0) * d_chute.diameter * d_chute.diameter * d_chute.cd;
                            let dl = evaluator(
                                LoadContext {
                                    phase: LoadPhase::EventRefinement(AstraeaEvent::ApogeeDrogue), time: target_t,
                                    drogue_deployed: false, main_deployed: false, rail_bound: false,
                                    launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
                                    fin_cant_rad, drag_cd_scale,
                                    main_deploy_time: None, main_inflation_duration_s: 0.0,
                                },
                                &e_state,
                            )?;
                            drogue_opening_shock_n = Some(DEFAULT_OPENING_SHOCK_CX * dl.q_inf * d_cda);
                            if !vehicle.has_distinct_drogue() && enable_canopy_inflation && main_deploy_time.is_none() {
                                main_deploy_time = Some(target_t);
                                main_inflation_duration_s = explicit_main_inflation_s
                                    .unwrap_or_else(|| knacke_filling_time_s(d_chute.diameter, dl.airspeed));
                            }
                            events.push(SimEvent {
                                time: target_t,
                                name: "Apogee & Drogue Deployment".to_string(),
                                altitude: e_state.r.z,
                                velocity: e_state.v.norm(),
                                description: format!(
                                    "Physical peak {:.0}m ({:.0} ft) AGL at {:.2}s; recovery activated at {:.2}s (alt {:.0}m, delay {:.2}s). High-speed drogue parachute ejected.",
                                    peak_alt, peak_alt * 3.28084, peak_time, target_t, e_state.r.z, drogue_deploy_delay_s
                                ),
                            });
                        }
                        b_t = step_t;
                        b_state = e_state;
                        b_sample = EventSamplePair {
                            t: step_t,
                            altitude_along_rail: e_state.r.dot(&rail_vector),
                            vertical_velocity: e_state.v.z,
                            altitude: e_state.r.z,
                        };
                        if b_t < t {
                            continue;
                        }
                    }
                }
                break;
            }

            // Resolve every candidate root on the pre-transition path.
            let mut candidates: Vec<(AstraeaEvent, f64, bool)> =
                det.events.iter().map(|e| (e.name, e.time, false)).collect();
            if abnormal_contact {
                let frac = (b_agl_td / (b_agl_td - e_agl_td)).clamp(0.0, 1.0);
                candidates.push((AstraeaEvent::Touchdown, b_t + frac * (step_t - b_t), true));
            }
            // Roots (computed once, reused for selection AND service).
            struct Root {
                time: f64,
                state: RigidState,
                /// Predicate-consistent crossed endpoint; only tie checks use it.
                crossed_state: RigidState,
            }
            let mut roots: Vec<Root> = Vec::with_capacity(candidates.len());
            for (name, ctime, _ab) in &candidates {
                if *name == AstraeaEvent::MotorBurnout {
                    let snapped = snap_for_refine_with_inflation(b_event.has_left_rail, is_drogue_deployed, is_main_deployed, main_deploy_time, main_inflation_duration_s);
                    let st = if motor.burn_time <= b_t {
                        b_state
                    } else {
                        let loads = stage_loads_closure(
                            b_event.has_left_rail, is_drogue_deployed, is_main_deployed,
                            &rail_vector, launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
                            fin_cant_rad, snapped, drag_cd_scale, LoadPhase::BurnoutRoot, evaluator,
                        );
                        integrate_rigid_adaptive(&b_state, &loads, b_t, motor.burn_time, &tol,
                            MAX_ADAPTIVE_STEP_CAP_S.min(motor.burn_time - b_t), INITIAL_ADAPTIVE_STEP_CAP_S.min(motor.burn_time - b_t),
                            &cut_knots, apply_split, diagnostics.as_deref_mut())?.state
                    };
                    roots.push(Root { time: motor.burn_time, state: st, crossed_state: st });
                } else if *ctime <= b_t || event_crossed_at_root_with_terrain(name, &b_state, &rail_vector, rail_length, main_deploy_alt, terrain) {
                    roots.push(Root { time: b_t, state: b_state, crossed_state: b_state });
                } else {
                    let snapped = snap_for_refine_with_inflation(b_event.has_left_rail, is_drogue_deployed, is_main_deployed, main_deploy_time, main_inflation_duration_s);
                    let refin = refine_crossing_with_terrain(
                        &b_state, b_t, step_t, name, &rail_vector, rail_length, main_deploy_alt,
                        terrain,
                        launch_altitude_asl, wind_speed_surface, wind_azimuth_deg, fin_cant_rad,
                        snapped, drag_cd_scale, evaluator, &cut_knots, apply_split, diagnostics.as_deref_mut(),
                    )?;
                    roots.push(Root { time: refin.time, state: refin.state, crossed_state: refin.crossed_state });
                }
            }
            let is_free = |n: &AstraeaEvent| -> bool {
                *n == AstraeaEvent::RailExit || *n == AstraeaEvent::MotorBurnout
            };
            let sel_times: Vec<f64> = candidates
                .iter()
                .enumerate()
                .map(|(i, (name, ctime, _))| {
                    if is_free(name) {
                        return roots[i].time;
                    }
                    if *ctime <= b_t {
                        return b_t;
                    }
                    if event_crossed_at_root(name, &b_state, &rail_vector, rail_length, main_deploy_alt) {
                        return f64::INFINITY;
                    }
                    roots[i].time.max(*ctime)
                })
                .collect();
            let names: Vec<AstraeaEvent> = candidates.iter().map(|c| c.0).collect();
            let serve_idx = select_next_candidate(&names, &sel_times);
            let (cand_name, cand_time, cand_abnormal) = candidates[serve_idx];
            let tau = roots[serve_idx].time;
            let root = roots[serve_idx].state;

            // Serve selected + FSM-simultaneous ties at the committed root.
            let mut served: Vec<(AstraeaEvent, f64, RigidState, f64)> = Vec::new();
            {
                let free = cand_abnormal || cand_name == AstraeaEvent::RailExit || cand_name == AstraeaEvent::MotorBurnout;
                let serve_at = if free { tau } else { tau.max(cand_time) };
                let serve_root = if serve_at > tau { dense_output_at(&probe.dense, serve_at) } else { root };
                served.push((cand_name, serve_at, serve_root, cand_time));
            }
            // Reported service state is the midpoint; the simultaneous-tie
            // predicate is evaluated at the selected event's crossed endpoint so
            // a midpoint that lies infinitesimally before the root is not
            // misread as a non-event.
            let selected_crossed = roots[serve_idx].crossed_state;
            for (i, (name, ctime, _)) in candidates.iter().enumerate() {
                if i == serve_idx {
                    continue;
                }
                if (*ctime - cand_time).abs() > 1e-12 {
                    continue;
                }
                // Prereqs at the committed root state (b_event after selected).
                let tmp = apply_fsm_transition(&b_event, &cand_name, &det.state, tau);
                let prereq_ok = match name {
                    AstraeaEvent::MainDeploy => tmp.is_apogee_reached,
                    AstraeaEvent::ApogeeDrogue => tmp.has_left_rail && tmp.has_burned_out,
                    AstraeaEvent::Touchdown => tmp.is_apogee_reached,
                    _ => true,
                };
                if !prereq_ok {
                    continue;
                }
                let holds = if *name == AstraeaEvent::MotorBurnout {
                    tau >= motor.burn_time - 1e-12
                } else {
                    event_crossed_at_root_with_terrain(name, &selected_crossed, &rail_vector, rail_length, main_deploy_alt, terrain)
                };
                if holds {
                    served.push((*name, tau, root, *ctime));
                }
            }

            for (name, serve_at, serve_root, chord_time) in served {
                transitions_in_bracket += 1;
                if transitions_in_bracket > 64 {
                    return Err("restart engine: transition cap exceeded in one macro bracket — re-detection is not converging".to_string());
                }
                if !(cand_abnormal && name == cand_name) && !selected_prereqs_met(&name, &b_event) {
                    continue;
                }
                let ev_phase = ExcursionTracker::phase_of(
                    b_event.has_left_rail, is_drogue_deployed, is_main_deployed, serve_at, motor.burn_time,
                );
                fold_prefix_with_excursion(
                    &probe.committed_validity, &probe.dense, serve_at, ev_phase,
                    &mut saw_unsupported, &mut saw_extrapolated, &mut excursion_tracker,
                );
                let ev_time = if chord_time <= b_t { chord_time } else { serve_at };
                match name {
                    AstraeaEvent::RailExit => {
                        let speed = serve_root.v.norm();
                        rail_exit_vel = speed;
                        has_left_rail_display = true;
                        let exit = evaluator(LoadContext {
                            phase: LoadPhase::RailExit, time: serve_at,
                            drogue_deployed: is_drogue_deployed, main_deployed: is_main_deployed,
                            rail_bound: false, launch_altitude_asl,
                            wind_speed_surface, wind_azimuth_deg, fin_cant_rad, drag_cd_scale,
                            main_deploy_time, main_inflation_duration_s,
                        }, &serve_root)?;
                        match exit.loads.validity {
                            StageValidity::Unsupported => saw_unsupported = true,
                            StageValidity::Extrapolated => saw_extrapolated = true,
                            _ => {}
                        }
                        excursion_tracker.record_detail(
                            exit.loads.validity,
                            "powered",
                            exit.q_inf,
                            exit.envelope_alpha_deg,
                            exit.mach,
                            launch_altitude_asl + serve_root.r.z,
                            is_drogue_deployed || is_main_deployed,
                        );
                        weathercock_angle_deg = exit.alpha_total_deg;
                        events.push(SimEvent {
                            time: serve_at,
                            name: "Launch Rail Departure".to_string(),
                            altitude: serve_root.r.z,
                            velocity: speed,
                            description: format!(
                                "Exited {:.1}m launch rail at {:.1} m/s (safe threshold >= 15 m/s). Total air-relative incidence at rail exit: {:.1}°.",
                                rail_length, speed, weathercock_angle_deg
                            ),
                        });
                    }
                    AstraeaEvent::MotorBurnout => {
                        burnout_alt = serve_root.r.z;
                        burnout_vel = serve_root.v.norm();
                        let burnout_mach = if profile_events {
                            evaluator(LoadContext {
                                phase: LoadPhase::ProfileBurnoutRead, time: serve_at,
                                drogue_deployed: is_drogue_deployed, main_deployed: is_main_deployed,
                                rail_bound: !has_left_rail_display, launch_altitude_asl,
                                wind_speed_surface, wind_azimuth_deg, fin_cant_rad, drag_cd_scale,
                                main_deploy_time, main_inflation_duration_s,
                            }, &serve_root)?.mach
                        } else {
                            burnout_vel / atmosphere_at(launch_altitude_asl + serve_root.r.z).1
                        };
                        events.push(SimEvent {
                            time: serve_at,
                            name: "Motor Burnout".to_string(),
                            altitude: serve_root.r.z,
                            velocity: burnout_vel,
                            description: format!(
                                "Motor burnout at {:.0}m AGL. Burnout velocity: {:.0} m/s (Mach {:.2}). Transitioning to unpowered coast.",
                                serve_root.r.z, burnout_vel, burnout_mach
                            ),
                        });
                    }
                    AstraeaEvent::ApogeeDrogue => {
                        let stashed = stashed_peak_time.map_or(false, |sp| sp <= b_t);
                        let served_peak = if stashed {
                            (max_altitude, apogee_time)
                        } else {
                            max_altitude = serve_root.r.z;
                            apogee_time = serve_at;
                            apogee_pos = serve_root.r;
                            (serve_root.r.z, serve_at)
                        };
                        is_apogee_reached = true;
                        if drogue_deploy_delay_s > 0.0 {
                            drogue_deploy_target = Some((ev_time + drogue_deploy_delay_s, served_peak.0, served_peak.1));
                        } else {
                            is_drogue_deployed = true;
                            if let Some(d_chute) = vehicle.drogue.as_ref() {
                                let d_cda = (PI / 4.0) * d_chute.diameter * d_chute.diameter * d_chute.cd;
                                let dl = evaluator(
                                    LoadContext {
                                        phase: LoadPhase::EventRefinement(AstraeaEvent::ApogeeDrogue), time: ev_time,
                                        drogue_deployed: false, main_deployed: false, rail_bound: false,
                                        launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
                                        fin_cant_rad, drag_cd_scale,
                                        main_deploy_time: None, main_inflation_duration_s: 0.0,
                                    },
                                    &serve_root,
                                )?;
                                drogue_opening_shock_n = Some(DEFAULT_OPENING_SHOCK_CX * dl.q_inf * d_cda);
                                if !vehicle.has_distinct_drogue() && enable_canopy_inflation && main_deploy_time.is_none() {
                                    main_deploy_time = Some(ev_time);
                                    main_inflation_duration_s = explicit_main_inflation_s
                                        .unwrap_or_else(|| knacke_filling_time_s(d_chute.diameter, dl.airspeed));
                                }
                                events.push(SimEvent {
                                    time: ev_time,
                                    name: "Apogee & Drogue Deployment".to_string(),
                                    altitude: serve_root.r.z,
                                    velocity: serve_root.v.norm(),
                                    description: format!(
                                        "Physical peak {:.0}m ({:.0} ft) AGL at {:.2}s; recovery activated at {:.2}s (alt {:.0}m). High-speed drogue parachute ejected.",
                                        served_peak.0, served_peak.0 * 3.28084, served_peak.1, ev_time, serve_root.r.z
                                    ),
                                });
                            }
                        }
                    }
                    AstraeaEvent::MainDeploy => {
                        is_main_deployed = true;
                        let first_main_opening = main_deploy_time.is_none();
                        if first_main_opening {
                            main_deploy_time = Some(serve_at);
                        }
                        if let Some(m_chute) = vehicle.main_chute.as_ref() {
                            let m_cda = (PI / 4.0) * m_chute.diameter * m_chute.diameter * m_chute.cd;
                            let dl = evaluator(
                                LoadContext {
                                    phase: LoadPhase::EventRefinement(AstraeaEvent::MainDeploy), time: serve_at,
                                    drogue_deployed: is_drogue_deployed, main_deployed: false, rail_bound: false,
                                    launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
                                    fin_cant_rad, drag_cd_scale,
                                    main_deploy_time: None, main_inflation_duration_s: 0.0,
                                },
                                &serve_root,
                            )?;
                            main_opening_shock_n = Some(DEFAULT_OPENING_SHOCK_CX * dl.q_inf * m_cda);
                            if enable_canopy_inflation && first_main_opening {
                                main_inflation_duration_s = explicit_main_inflation_s
                                    .unwrap_or_else(|| knacke_filling_time_s(m_chute.diameter, dl.airspeed));
                            }
                            events.push(SimEvent {
                                time: serve_at,
                                name: "Main Parachute Deployment".to_string(),
                                altitude: serve_root.r.z,
                                velocity: serve_root.v.z.abs(),
                                description: format!(
                                    "Main parachute opened at {:.0}m AGL. Decelerating descent for safe landing.",
                                    serve_root.r.z
                                ),
                            });
                        }
                    }
                    AstraeaEvent::Touchdown => {
                        let gz = ground_z_at(terrain, &serve_root.r);
                        let e_ground = RigidState {
                            r: Vec3 { x: serve_root.r.x, y: serve_root.r.y, z: gz },
                            ..serve_root
                        };
                        e_state = e_ground;
                        push_touchdown_event(&mut events, serve_at, &e_ground);
                        b_event = apply_fsm_transition(&b_event, &name, &det.state, serve_at);
                        touchdown_nominal = b_event.is_apogee_reached;
                        touchdown_tau = Some(serve_at);
                        early_terminated = true;
                        break;
                    }
                    AstraeaEvent::None => {}
                }
                if name != AstraeaEvent::Touchdown {
                    b_event = apply_fsm_transition(&b_event, &name, &det.state, serve_at);
                } else {
                    break;
                }
            }
            if early_terminated || touchdown_tau.is_some() && b_event.touched_down {
                event_state = b_event.clone();
                // e_state already set for touchdown path; for selected-touchdown
                // served above, reconstruct ground state.
                if !early_terminated {
                    let gz = ground_z_at(terrain, &root.r);
                    e_state = RigidState { r: Vec3 { x: root.r.x, y: root.r.y, z: gz }, ..root };
                    touchdown_tau = Some(tau);
                    touchdown_nominal = b_event.is_apogee_reached;
                    early_terminated = true;
                }
                break;
            }
            event_state = b_event.clone();
            // Next bracket from the transition root.
            b_t = tau;
            b_state = root;
            b_sample = EventSamplePair {
                t: tau,
                altitude_along_rail: root.r.dot(&rail_vector),
                vertical_velocity: root.v.z,
                altitude: root.r.z,
            };
            let _ = &stashed_peak_time;
        }

        // Commit resolved bracket-end state.
        pos = e_state.r;
        vel = e_state.v;
        q = e_state.q;
        let (p, qq, r) = kernel_omega_to_sim(&e_state.w);
        omega_p = p;
        omega_q = qq;
        omega_r = r;

        if early_terminated {
            break;
        }

        if !event_state.has_left_rail {
            clamp_rail_base_contact(&mut pos, &mut vel, &rail_vector);
        }
        if !is_apogee_reached && pos.z > max_altitude {
            max_altitude = pos.z;
            apogee_time = t;
            apogee_pos = pos;
        }

        // Macro loads at the committed state (display kinematics source).
        let macro_state = RigidState {
            r: pos,
            v: vel,
            q,
            w: sim_omega_to_kernel(omega_p, omega_q, omega_r),
        };
        let macro_detail = evaluator(LoadContext {
            phase: LoadPhase::MacroSample, time: t,
            drogue_deployed: is_drogue_deployed, main_deployed: is_main_deployed,
            rail_bound: !event_state.has_left_rail, launch_altitude_asl,
            wind_speed_surface, wind_azimuth_deg, fin_cant_rad, drag_cd_scale,
            main_deploy_time, main_inflation_duration_s,
        }, &macro_state)?;
        if options.record_moment_arm_history && (t == 0.0 || t <= motor.burn_time) {
            let diagnostic = macro_detail.legacy_diagnostic.as_ref().ok_or(
                "reportMomentArmHistory: evaluator did not supply legacy committed-state metadata",
            )?;
            crate::moment_arm_history::record(&mut moment_arm_history, t,
                macro_detail.loads.mass, diagnostic)?;
        }
        match macro_detail.loads.validity {
            StageValidity::Unsupported => saw_unsupported = true,
            StageValidity::Extrapolated => saw_extrapolated = true,
            _ => {}
        }
        let macro_phase = ExcursionTracker::phase_of(
            event_state.has_left_rail, is_drogue_deployed, is_main_deployed, t, motor.burn_time,
        );
        excursion_tracker.record_detail(
            macro_detail.loads.validity,
            macro_phase,
            macro_detail.q_inf,
            macro_detail.envelope_alpha_deg,
            macro_detail.mach,
            launch_altitude_asl + pos.z,
            is_drogue_deployed || is_main_deployed,
        );
        if macro_detail.mach > max_mach {
            max_mach = macro_detail.mach;
        }
        if macro_detail.airspeed > max_speed {
            max_speed = macro_detail.airspeed;
        }
        // Incidence at negligible aero force (near-apogee pitch-over) is not counted.
        if event_state.has_left_rail && !is_drogue_deployed && !is_main_deployed
            && macro_detail.envelope_alpha_deg > max_alpha_deg
        {
            max_alpha_deg = macro_detail.envelope_alpha_deg;
        }

        let mut accel_world = Vec3 {
            x: macro_detail.loads.force_n.x / macro_detail.loads.mass,
            y: macro_detail.loads.force_n.y / macro_detail.loads.mass,
            z: macro_detail.loads.force_n.z / macro_detail.loads.mass,
        };
        let distance_along_rail = pos.dot(&rail_vector);
        if !event_state.has_left_rail && distance_along_rail < rail_length {
            let forward_force = macro_detail.loads.force_n.dot(&rail_vector);
            let forward_vel = vel.dot(&rail_vector);
            let mut forward_accel = forward_force / macro_detail.loads.mass;
            if distance_along_rail <= 0.0 && forward_vel <= 0.0 && forward_accel <= 0.0 {
                forward_accel = 0.0;
            }
            accel_world = Vec3 {
                x: forward_accel * rail_vector.x,
                y: forward_accel * rail_vector.y,
                z: forward_accel * rail_vector.z,
            };
            omega_p = 0.0;
            omega_q = 0.0;
            omega_r = 0.0;
            q = normalize_quaternion(&initial_q);
        }
        let scalar_accel = (accel_world.x * accel_world.x + accel_world.y * accel_world.y + accel_world.z * accel_world.z).sqrt();
        if scalar_accel > max_accel {
            max_accel = scalar_accel;
        }

        // Display telemetry (single-stage UI cadence, mirroring the TS oracle
        // at `src/sim/sixDofSimulator.ts:1182-1210`): every 0.05 s (every 5th
        // 0.01 s macro step), plus every macro step before rail exit and after
        // apogee. Nonterminal scalars carry the oracle's `toFixed` display
        // rounding; position/velocity mention no stage fields for single-stage
        // runs, exactly as in TS.
        if options.record_telemetry
            && ((t / dt).round() % 5.0 == 0.0 || is_apogee_reached || !has_left_rail_display)
        {
            let (pitch_deg, roll_deg, yaw_deg) = quaternion_to_euler_deg(&q);
            telemetry.push(TelemetryPoint {
                time: js_to_fixed(t, 3),
                position: Vec3 { x: js_to_fixed(pos.x, 1), y: js_to_fixed(pos.y, 1), z: js_to_fixed(pos.z, 1) },
                velocity: Vec3 { x: js_to_fixed(vel.x, 1), y: js_to_fixed(vel.y, 1), z: js_to_fixed(vel.z, 1) },
                speed: js_to_fixed(macro_detail.airspeed, 1),
                mach: js_to_fixed(macro_detail.mach, 3),
                altitude: js_to_fixed(pos.z, 1),
                acceleration: js_to_fixed(scalar_accel, 1),
                angular_velocity: BodyRates {
                    p: js_to_fixed(omega_p, 2),
                    q: js_to_fixed(omega_q, 2),
                    r: js_to_fixed(omega_r, 2),
                },
                angle_of_attack_deg: js_to_fixed(macro_detail.alpha_total_deg, 2),
                q,
                pitch_deg: js_to_fixed(pitch_deg, 1),
                roll_deg: js_to_fixed(roll_deg, 1),
                yaw_deg: js_to_fixed(yaw_deg, 1),
                drag: js_to_fixed(macro_detail.drag_axial, 1),
                thrust: js_to_fixed(macro_detail.thrust, 1),
                mass: js_to_fixed(macro_detail.loads.mass, 3),
                dynamic_pressure: js_to_fixed(macro_detail.q_inf, 0),
            });
        }

        // Ascent-only baseline passes (calibrated axial-drag ladder) discard
        // every row after `apogee_time`, so stop once apogee has been committed.
        if options.stop_at_apogee && is_apogee_reached {
            break;
        }

        // A rocket at rest on the pad after burnout never moves again: with zero
        // rail force every derivative is zero, so each later iteration repeats
        // this one except for its time stamp. Advance the clock alone.
        if horizon.is_none() && t > steady_after && !event_state.has_left_rail
            && vel == Vec3::zero() && omega_p == 0.0 && omega_q == 0.0 && omega_r == 0.0
            && pos.dot(&rail_vector) <= 0.0
            && macro_detail.loads.force_n.dot(&rail_vector) <= 0.0
            && prev_full_state == (RigidState { r: pos, v: vel, q, w: sim_omega_to_kernel(omega_p, omega_q, omega_r) })
            && event_state == prev_event_state
            && macro_detail.loads.validity == StageValidity::Valid
            && probe.committed_validity.iter().all(|v| *v == StageValidity::Valid)
        {
            let row = telemetry.last().copied();
            loop {
                t += dt;
                macro_iterations += 1;
                if macro_iterations > MAX_MACRO_ITERATIONS {
                    return Err("simulate6DofFlight: macro-iteration cap exceeded — time step cannot resolve the horizon".to_string());
                }
                if !(t < max_sim_time) { break; }
                if let (true, Some(row)) = (options.record_telemetry, row) {
                    telemetry.push(TelemetryPoint { time: js_to_fixed(t, 3), ..row });
                }
            }
            break;
        }

        prev_sample = EventSamplePair {
            t,
            altitude_along_rail: distance_along_rail,
            vertical_velocity: vel.z,
            altitude: pos.z,
        };
        prev_full_state = RigidState {
            r: pos,
            v: vel,
            q,
            w: sim_omega_to_kernel(omega_p, omega_q, omega_r),
        };
        prev_event_state = event_state.clone();

        // Legacy control is unchanged. A bounded candidate clamps the last
        // bracket to the exact horizon and stops only after that state is
        // committed, so reported time and state cannot disagree.
        if let Some(stop) = horizon {
            if t >= stop { break; }
            t = (t + dt).min(stop);
        } else {
            t += dt;
        }
        macro_iterations += 1;
        if macro_iterations > MAX_MACRO_ITERATIONS {
            return Err("simulate6DofFlight: macro-iteration cap exceeded — time step cannot resolve the horizon".to_string());
        }
    }

    if touchdown_tau.is_none() && !probe.committed_validity.is_empty() {
        let tail_phase = ExcursionTracker::phase_of(
            event_state.has_left_rail, is_drogue_deployed, is_main_deployed, t, motor.burn_time,
        );
        for (idx, v) in probe.committed_validity.iter().enumerate() {
            match v {
                StageValidity::Unsupported => saw_unsupported = true,
                StageValidity::Extrapolated => saw_extrapolated = true,
                _ => {}
            }
            let dt_sub = probe.dense.get(idx).map_or(0.0, |d| (d.t1 - d.t0).max(0.0));
            excursion_tracker.record_step(*v, tail_phase, dt_sub);
        }
    }
    if let Some(tau) = touchdown_tau {
        t = tau;
    }
    let final_state = RigidState {
        r: pos,
        v: vel,
        q,
        w: sim_omega_to_kernel(omega_p, omega_q, omega_r),
    };
    let final_flags = DriverFlags {
        drogue_deployed: is_drogue_deployed,
        main_deployed: is_main_deployed,
        rail_bound: !event_state.has_left_rail,
    };
    // Terminal telemetry point (oracle `:1289-1329`): canonical FULL-PRECISION
    // state at the localized touchdown root — never the later macro-bracket
    // endpoint. The loads here are a display-only read: `saw_unsupported` /
    // `saw_extrapolated` are NOT folded from it, so recorded validity and every
    // existing oracle stay untouched.
    if options.record_telemetry && touchdown_tau.is_some() {
        let touchdown_state = RigidState {
            r: Vec3 { x: pos.x, y: pos.y, z: pos.z },
            v: vel,
            q,
            w: sim_omega_to_kernel(omega_p, omega_q, omega_r),
        };
        let touchdown_loads = evaluator(LoadContext {
            phase: LoadPhase::TouchdownSample, time: t,
            drogue_deployed: is_drogue_deployed, main_deployed: is_main_deployed,
            rail_bound: !event_state.has_left_rail, launch_altitude_asl,
            wind_speed_surface, wind_azimuth_deg, fin_cant_rad, drag_cd_scale,
            main_deploy_time, main_inflation_duration_s,
        }, &touchdown_state)?;
        let (pitch_deg, roll_deg, yaw_deg) = quaternion_to_euler_deg(&q);
        let f = touchdown_loads.loads.force_n;
        let touchdown_accel =
            (f.x * f.x + f.y * f.y + f.z * f.z).sqrt() / touchdown_loads.loads.mass;
        telemetry.push(TelemetryPoint {
            time: t,
            position: Vec3 { x: pos.x, y: pos.y, z: pos.z },
            velocity: vel,
            speed: touchdown_loads.airspeed,
            mach: touchdown_loads.mach,
            altitude: pos.z,
            acceleration: touchdown_accel,
            angular_velocity: BodyRates { p: omega_p, q: omega_q, r: omega_r },
            angle_of_attack_deg: touchdown_loads.alpha_total_deg,
            q,
            pitch_deg,
            roll_deg,
            yaw_deg,
            drag: touchdown_loads.drag_axial,
            thrust: touchdown_loads.thrust,
            mass: touchdown_loads.loads.mass,
            dynamic_pressure: touchdown_loads.q_inf,
        });
    }
    let landing_speed = vel.norm();
    let (mot_current, _) = motor_mass_at(motor, t);
    let landing_mass = vehicle.dry_mass + mot_current;
    // Kinetic energy uses the total ground speed; the landing-speed limit is a descent rate.
    let landing_descent_rate = (-vel.z).max(0.0);
    let landing_ke = 0.5 * landing_mass * landing_speed * landing_speed;
    let drift = (pos.x * pos.x + pos.y * pos.y).sqrt();
    let terminated = event_state.touched_down;
    let max_altitude_asl = options.launch_altitude_asl.unwrap_or(0.0) + max_altitude;
    let enveloped = max_mach <= DRAG_TABLE_MAX_MACH
        && max_alpha_deg <= 30.0
        && !crate::calibrated::atmosphere::is_rarefied_knudsen_regime(max_altitude_asl);
    let finite_landing = landing_ke.is_finite() && landing_speed.is_finite();
    let off_nominal = saw_unsupported || saw_extrapolated;
    let envelope_excursion = if off_nominal || !enveloped {
        Some(excursion_tracker.finalize(max_mach, max_alpha_deg, max_altitude_asl))
    } else {
        None
    };
    let validity = if saw_unsupported {
        "UNKNOWN"
    } else if !terminated || !finite_landing {
        "FAIL"
    } else if !touchdown_nominal {
        "UNKNOWN"
    } else if !enveloped {
        "UNKNOWN"
    } else if off_nominal && !excursion_tracker.is_brief_incidence(max_alpha_deg, max_altitude_asl) {
        "UNKNOWN"
    } else {
        "PASS"
    };

    Ok(DriverOutcome {
        final_time: t,
        final_state,
        final_flags,
        touched_down: event_state.touched_down,
        mechanism: diagnostics.as_deref().map(|d| d.mechanism.clone()).unwrap_or_default(),
        result: SimulationResult {
        apogee_altitude: max_altitude,
        apogee_time,
        apogee_position: apogee_pos,
        max_velocity: max_speed,
        max_mach,
        max_acceleration_g: max_accel / G0,
        burnout_altitude: burnout_alt,
        burnout_velocity: burnout_vel,
        burnout_time: motor.burn_time,
        rail_exit_velocity: rail_exit_vel,
        effective_rail_length_m: rail_length,
        weathercock_angle_deg,
        landing_position: LandingPosition { x: pos.x, y: pos.y },
        landing_distance: drift,
        landing_velocity: landing_speed,
        landing_descent_rate,
        landing_kinetic_energy: landing_ke,
        landing_mass,
        landing_elevation_rel_m: ground_z_at(terrain, &pos),
        landing_terrain_slope_deg: terrain.map_or(0.0, |g| g.slope_deg_at(pos.x, pos.y)),
        drogue_opening_shock_n,
        main_opening_shock_n,
        flight_time: t,
        terminated,
        touchdown_nominal: if terminated { touchdown_nominal } else { false },
        validity: validity.to_string(),
        enveloped,
        off_nominal_excursion: off_nominal,
        envelope_excursion,
        events,
        telemetry,
        moment_arm_history,
        normal_law_id: vehicle.normal_law_identity().0,
        boattail_policy: vehicle.normal_law_identity().1,
        fin_interference_id: crate::aero::FIN_INTERFERENCE_ID,
        ignition_locked_out: false,
        ignition_tilt_deg: None,
        lockout_reason: None,
        booster_trajectory: None,
        },
    })
}

// Helpers for the restart engine -------------------------------------------

#[derive(Clone, Copy)]
struct StageSnap {
    has_rail: bool,
    drogue: bool,
    main: bool,
    main_deploy_time: Option<f64>,
    main_inflation_duration_s: f64,
}

#[allow(dead_code)]
fn snap_for_refine(has_rail: bool, drogue: bool, main: bool) -> StageSnap {
    StageSnap { has_rail, drogue, main, main_deploy_time: None, main_inflation_duration_s: 0.0 }
}

fn snap_for_refine_with_inflation(
    has_rail: bool,
    drogue: bool,
    main: bool,
    main_deploy_time: Option<f64>,
    main_inflation_duration_s: f64,
) -> StageSnap {
    StageSnap { has_rail, drogue, main, main_deploy_time, main_inflation_duration_s }
}

#[allow(clippy::too_many_arguments)]
fn stage_loads_closure<'a>(
    has_rail: bool,
    drogue: bool,
    main: bool,
    rail_vector: &'a Vec3,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    snap: StageSnap,
    drag_cd_scale: f64,
    phase: LoadPhase,
    evaluator: &'a dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
) -> impl Fn(f64, &RigidState) -> Result<Loads, String> + 'a {
    let rail = *rail_vector;
    move |ts: f64, st: &RigidState| -> Result<Loads, String> {
        let fl = evaluator(LoadContext {
            phase, time: ts, drogue_deployed: drogue, main_deployed: main,
            rail_bound: !has_rail, launch_altitude_asl,
            wind_speed_surface, wind_azimuth_deg, fin_cant_rad, drag_cd_scale,
            main_deploy_time: snap.main_deploy_time,
            main_inflation_duration_s: snap.main_inflation_duration_s,
        }, st)?;
        if !has_rail {
            let s_along = st.r.dot(&rail);
            let v_along = st.v.dot(&rail);
            let fdot = fl.loads.force_n.dot(&rail);
            if s_along <= 0.0 && v_along <= 0.0 && fdot <= 0.0 {
                return Ok(Loads {
                    force_n: Vec3::zero(),
                    moment_b: Vec3::zero(),
                    inertia_b: fl.loads.inertia_b,
                    inertia_dot_b: fl.loads.inertia_dot_b,
                    mass: fl.loads.mass,
                    validity: fl.loads.validity,
                });
            }
            return Ok(Loads {
                force_n: Vec3 { x: fdot * rail.x, y: fdot * rail.y, z: fdot * rail.z },
                moment_b: Vec3::zero(),
                inertia_b: fl.loads.inertia_b,
                inertia_dot_b: fl.loads.inertia_dot_b,
                mass: fl.loads.mass,
                validity: fl.loads.validity,
            });
        }
        Ok(fl.loads)
    }
}

#[allow(clippy::too_many_arguments, dead_code)]
fn refine_crossing(
    base: &RigidState,
    t0: f64,
    t1: f64,
    name: &AstraeaEvent,
    rail_vector: &Vec3,
    rail_length: f64,
    main_deploy_alt: f64,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    snap: StageSnap,
    drag_cd_scale: f64,
    evaluator: &dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
    cut_knots: &[f64],
    split: bool,
    diagnostics: Option<&mut AdaptiveDiagnostics>,
) -> Result<Refined, String> {
    refine_crossing_with_terrain(
        base, t0, t1, name, rail_vector, rail_length, main_deploy_alt, None,
        launch_altitude_asl, wind_speed_surface, wind_azimuth_deg, fin_cant_rad,
        snap, drag_cd_scale, evaluator, cut_knots, split, diagnostics,
    )
}

#[allow(clippy::too_many_arguments)]
fn refine_crossing_with_terrain(
    base: &RigidState,
    t0: f64,
    t1: f64,
    name: &AstraeaEvent,
    rail_vector: &Vec3,
    rail_length: f64,
    main_deploy_alt: f64,
    terrain: Option<&TerrainGrid>,
    launch_altitude_asl: f64,
    wind_speed_surface: f64,
    wind_azimuth_deg: f64,
    fin_cant_rad: f64,
    snap: StageSnap,
    drag_cd_scale: f64,
    evaluator: &dyn Fn(LoadContext, &RigidState) -> Result<DriverLoads, String>,
    cut_knots: &[f64],
    split: bool,
    mut diagnostics: Option<&mut AdaptiveDiagnostics>,
) -> Result<Refined, String> {
    // Panics on unbracketed crossings with the same messages as the TS
    // restart engine.
    let crossed = |s: &RigidState| event_crossed_at_root_with_terrain(name, s, rail_vector, rail_length, main_deploy_alt, terrain);
    if crossed(base) {
        panic!("restart engine: crossing already satisfied at the bracket base");
    }
    let tol = diagnostics.as_ref()
        .map(|d| d.tolerance_policy.tolerances())
        .unwrap_or_else(|| AdaptiveTolerances { r: 1e-3, v: 1e-2, q: 1e-5, w: 1e-3 });
    let loads = stage_loads_closure(
        snap.has_rail, snap.drogue, snap.main, rail_vector,
        launch_altitude_asl, wind_speed_surface, wind_azimuth_deg,
        fin_cant_rad, snap, drag_cd_scale, LoadPhase::EventRefinement(*name), evaluator,
    );
    let path = integrate_rigid_adaptive(base, &loads, t0, t1, &tol, MAX_ADAPTIVE_STEP_CAP_S.min(t1 - t0), INITIAL_ADAPTIVE_STEP_CAP_S.min(t1 - t0), cut_knots, split, diagnostics.as_deref_mut())?;
    if !crossed(&path.state) {
        panic!("restart engine: crossing not bracketed by the segment end — detector mismatch");
    }
    let (mid, crossed_state) = bisect_event_time(&crossed, &path.dense, t0, t1, EVENT_ROOT_WIDTH_S);
    Ok(Refined { time: mid, state: dense_output_at(&path.dense, mid), crossed_state })
}

/// Bisection over the accepted dense path. Returns `(midpoint, crossed_state)`:
/// the midpoint is the reported root, while the crossed state is the predicate-
/// consistent endpoint used only for simultaneity checks.
fn bisect_event_time(
    crossed: &dyn Fn(&RigidState) -> bool,
    dense: &[AdaptiveDenseStep],
    t0: f64,
    t1: f64,
    tol: f64,
) -> (f64, RigidState) {
    let mut a = t0;
    let mut b = t1;
    while b - a > tol {
        let mid = (a + b) / 2.0;
        if crossed(&dense_output_at(dense, mid)) {
            b = mid;
        } else {
            a = mid;
        }
    }
    ((a + b) / 2.0, dense_output_at(dense, b))
}

#[cfg(test)]
fn fold_prefix(
    committed: &[StageValidity],
    dense: &[AdaptiveDenseStep],
    tau: f64,
    saw_unsupported: &mut bool,
    saw_extrapolated: &mut bool,
) {
    let mut dummy = ExcursionTracker::default();
    fold_prefix_with_excursion(committed, dense, tau, "coast", saw_unsupported, saw_extrapolated, &mut dummy);
}

fn fold_prefix_with_excursion(
    committed: &[StageValidity],
    dense: &[AdaptiveDenseStep],
    tau: f64,
    phase: &'static str,
    saw_unsupported: &mut bool,
    saw_extrapolated: &mut bool,
    tracker: &mut ExcursionTracker,
) {
    for i in 0..dense.len() {
        if dense[i].t0 >= tau {
            break;
        }
        match committed[i] {
            StageValidity::Unsupported => *saw_unsupported = true,
            StageValidity::Extrapolated => *saw_extrapolated = true,
            _ => {}
        }
        let step_h = (dense[i].t1 - dense[i].t0).max(0.0);
        let dt_sub = (tau - dense[i].t0).min(step_h).max(0.0);
        tracker.record_step(committed[i], phase, dt_sub);
    }
}

fn push_touchdown_event(events: &mut Vec<SimEvent>, time: f64, e_ground: &RigidState) {
    let speed = e_ground.v.norm();
    let drift = (e_ground.r.x * e_ground.r.x + e_ground.r.y * e_ground.r.y).sqrt();
    events.push(SimEvent {
        time,
        name: "Ground Touchdown".to_string(),
        altitude: e_ground.r.z,
        velocity: speed,
        description: format!(
            "Touchdown at {:.1} m/s. Total lateral wind drift: {:.0}m from pad.",
            speed, drift
        ),
    });
}

// ---------------------------------------------------------------------------
// Parity tests (oracle values extracted with `bun` against the TS sources;
// never hand-invented)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_tolerances_map_only_the_two_frozen_choices() {
        let i = AbsoluteTolerancePolicy::Inherited.tolerances();
        assert_eq!((i.r.to_bits(), i.v.to_bits(), i.q.to_bits(), i.w.to_bits()),
            (1e-3f64.to_bits(), 1e-2f64.to_bits(), 1e-5f64.to_bits(), 1e-3f64.to_bits()));
        let h = AbsoluteTolerancePolicy::Hundredth.tolerances();
        assert_eq!((h.r.to_bits(), h.v.to_bits(), h.q.to_bits(), h.w.to_bits()),
            (1e-5f64.to_bits(), 1e-4f64.to_bits(), 1e-7f64.to_bits(), 1e-5f64.to_bits()));
    }

    #[test]
    fn cut_list_is_sorted_unique_motor_times_plus_one_exact_burnout() {
        let mut motor = estes_c6_motor();
        let burnout = motor.burn_time;
        motor.thrust_curve.push(ThrustPoint { time: burnout, thrust: 0.0 });
        let d = AdaptiveDiagnostics::for_motor(&motor, Some(CandidateDiagnosticControls {
            tolerance_policy: AbsoluteTolerancePolicy::Inherited,
            split_at_thrust_knots: true,
        }));
        assert!(d.cut_knots.windows(2).all(|w| w[0] < w[1]), "sorted unique exact values");
        assert_eq!(d.cut_knots.iter().filter(|t| t.to_bits() == burnout.to_bits()).count(), 1);
        assert_eq!(d.mechanism.cut_knots, d.cut_knots);
    }

    fn constant_loads_evaluator(times: &std::cell::RefCell<Vec<f64>>)
        -> impl Fn(LoadContext, &RigidState) -> Result<DriverLoads, String> + '_ {
        move |context: LoadContext, _: &RigidState| -> Result<DriverLoads, String> {
            times.borrow_mut().push(context.time);
            Ok(DriverLoads {
                loads: Loads {
                    force_n: Vec3 { x: 0.0, y: 0.0, z: 1.0 },
                    moment_b: Vec3::zero(),
                    inertia_b: Vec3 { x: 1.0, y: 1.0, z: 1.0 },
                    inertia_dot_b: Vec3::zero(),
                    mass: 1.0,
                    validity: StageValidity::Valid,
                },
                airspeed: 0.0, mach: 0.0, q_inf: 0.0, alpha_total_deg: 0.0,
                envelope_alpha_deg: 0.0, drag_axial: 0.0, thrust: 0.0,
                legacy_diagnostic: None,
            })
        }
    }

    #[test]
    fn trial_limit_is_returned_as_an_error() {
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let times = std::cell::RefCell::new(Vec::<f64>::new());
        let evaluator = constant_loads_evaluator(&times);
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let loads = stage_loads_closure(true, false, false, &rail, 0.0, 0.0, 90.0, 0.0,
            snap_for_refine(true, false, false), 1.0, LoadPhase::EndpointProbe, &evaluator);
        let tol = AbsoluteTolerancePolicy::Inherited.tolerances();
        let err = integrate_rigid_adaptive(&state, &loads, 0.0, 6.0, &tol, 0.001, 0.001, &[], false, None).unwrap_err();
        assert!(err.contains("exceeded total trial limit"), "{err}");
    }

    #[test]
    fn split_controls_land_exactly_on_knots_and_no_split_records_the_straddle() {
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let times = std::cell::RefCell::new(Vec::<f64>::new());
        let evaluator = constant_loads_evaluator(&times);
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let loads = stage_loads_closure(true, false, false, &rail,
            0.0, 0.0, 90.0, 0.0, snap_for_refine(true, false, false),
            1.0, LoadPhase::EndpointProbe, &evaluator);
        let knot = 0.035f64;
        let mut split = AdaptiveDiagnostics {
            tolerance_policy: AbsoluteTolerancePolicy::Inherited,
            split_at_thrust_knots: true,
            cut_knots: vec![knot],
            mechanism: MechanismEvidence { cut_knots: vec![knot], ..Default::default() },
        };
        let tol = split.tolerance_policy.tolerances();
        let run = integrate_rigid_adaptive(&state, &loads, 0.0, 0.1, &tol, 0.1, 0.1, &[knot], true, Some(&mut split)).unwrap();
        assert_eq!(run.dense[0].t1.to_bits(), knot.to_bits(), "accepted endpoint lands exactly on the knot");
        assert!(run.dense.iter().all(|s| !(s.t0 < knot && knot < s.t1)), "no accepted step straddles the knot");
        assert_eq!(split.mechanism.clipped, vec![(0.0, knot)]);
        assert!(split.mechanism.straddled.is_empty());
        assert!(times.borrow().iter().take(7).all(|t| *t <= knot), "first trial stages stay at/before the knot");

        let mut no_split = AdaptiveDiagnostics {
            tolerance_policy: AbsoluteTolerancePolicy::Inherited,
            split_at_thrust_knots: false,
            cut_knots: vec![knot],
            mechanism: MechanismEvidence { cut_knots: vec![knot], ..Default::default() },
        };
        let tol2 = no_split.tolerance_policy.tolerances();
        let run2 = integrate_rigid_adaptive(&state, &loads, 0.0, 0.1, &tol2, 0.1, 0.1, &[knot], false, Some(&mut no_split)).unwrap();
        assert!(run2.dense.iter().any(|s| s.t0 < knot && knot < s.t1), "without splitting a trial straddles the knot");
        assert!(no_split.mechanism.straddled.iter().any(|(t, k)| *t == 0.0 && *k == knot));
        assert!(no_split.mechanism.clipped.is_empty());
    }

    #[test]
    fn cut_list_normalizes_unsorted_duplicates_and_empty_curves() {
        let mut motor = estes_c6_motor();
        let burnout = motor.burn_time;
        motor.thrust_curve = vec![
            ThrustPoint { time: 0.2, thrust: 5.0 },
            ThrustPoint { time: 0.0, thrust: 0.0 },
            ThrustPoint { time: 0.2, thrust: 5.0 },
            ThrustPoint { time: 0.1, thrust: 2.0 },
        ];
        let knots = thrust_cut_times(&motor);
        assert_eq!(knots, vec![0.0, 0.1, 0.2, burnout]);
        assert!(knots.windows(2).all(|w| w[0] < w[1]));

        motor.thrust_curve.clear();
        assert_eq!(thrust_cut_times(&motor), vec![burnout]);

        let empty = thrust_cut_times(&estes_c6_motor());
        assert_eq!(empty.iter().filter(|t| t.to_bits() == burnout.to_bits()).count(), 1);
        let d = AdaptiveDiagnostics::for_motor(&estes_c6_motor(), None);
        assert!(d.split_at_thrust_knots, "absent controls select the split default");
        let d = AdaptiveDiagnostics::for_motor(&estes_c6_motor(), Some(CandidateDiagnosticControls {
            tolerance_policy: AbsoluteTolerancePolicy::Inherited,
            split_at_thrust_knots: false,
        }));
        assert!(!d.split_at_thrust_knots);
    }

    #[test]
    fn coincident_and_near_zero_knots_do_not_stall_or_split() {
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let times = std::cell::RefCell::new(Vec::<f64>::new());
        let evaluator = constant_loads_evaluator(&times);
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let loads = stage_loads_closure(true, false, false, &rail,
            0.0, 0.0, 90.0, 0.0, snap_for_refine(true, false, false),
            1.0, LoadPhase::EndpointProbe, &evaluator);
        let tol = AdaptiveTolerances { r: 1e-3, v: 1e-2, q: 1e-5, w: 1e-3 };

        for (knot, expect_clip) in [(0.0, false), (1e-18, false), (1e-12, true), (0.035, true)] {
            let mut diag = AdaptiveDiagnostics {
                tolerance_policy: AbsoluteTolerancePolicy::Inherited,
                split_at_thrust_knots: true,
                cut_knots: vec![knot],
                mechanism: MechanismEvidence { cut_knots: vec![knot], ..Default::default() },
            };
            let run = integrate_rigid_adaptive(&state, &loads, 0.0, 0.1, &tol, 0.1, 0.1,
                &[knot], true, Some(&mut diag)).unwrap();
            assert!(run.dense[0].t1 > run.dense[0].t0, "no zero-length step at knot {knot:e}");
            if expect_clip {
                assert_eq!(run.dense[0].t1.to_bits(), knot.to_bits(), "clip at {knot:e}");
                assert!(!diag.mechanism.clipped.is_empty());
            } else {
                assert!(run.dense[0].t1 > knot, "coincident/near-zero knot is not split at {knot:e}");
                assert!(diag.mechanism.clipped.is_empty());
            }
            assert!(diag.mechanism.accepted_steps > 0);
        }
    }

    #[test]
    fn no_split_when_no_knot_lies_inside_the_trial_window() {
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let times = std::cell::RefCell::new(Vec::<f64>::new());
        let evaluator = constant_loads_evaluator(&times);
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let loads = stage_loads_closure(true, false, false, &rail,
            0.0, 0.0, 90.0, 0.0, snap_for_refine(true, false, false),
            1.0, LoadPhase::EndpointProbe, &evaluator);
        let tol = AdaptiveTolerances { r: 1e-3, v: 1e-2, q: 1e-5, w: 1e-3 };
        let mut diag = AdaptiveDiagnostics {
            tolerance_policy: AbsoluteTolerancePolicy::Inherited,
            split_at_thrust_knots: true,
            cut_knots: vec![0.5],
            mechanism: MechanismEvidence { cut_knots: vec![0.5], ..Default::default() },
        };
        let run = integrate_rigid_adaptive(&state, &loads, 0.0, 0.1, &tol, 0.1, 0.1,
            &[0.5], true, Some(&mut diag)).unwrap();
        assert!(run.dense.iter().all(|s| !(s.t0 < 0.5 && 0.5 < s.t1)));
        assert!(diag.mechanism.clipped.is_empty());
        assert!(diag.mechanism.straddled.is_empty());
    }

    #[test]
    fn event_root_midpoint_is_consistent_with_the_bracket() {
        let q = Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 };
        let f = StateDerivative {
            dr: Vec3 { x: 0.0, y: 0.0, z: 1.0 },
            dv: Vec3::zero(),
            dq: quaternion_derivative(&q, &Vec3::zero()),
            dw: Vec3::zero(),
        };
        let dense = vec![AdaptiveDenseStep {
            t0: 0.0,
            t1: 1.0,
            y0: RigidState { r: Vec3 { x: 0.0, y: 0.0, z: 0.0 }, v: Vec3 { x: 0.0, y: 0.0, z: 1.0 }, q, w: Vec3::zero() },
            f0: f,
            y1: RigidState { r: Vec3 { x: 0.0, y: 0.0, z: 1.0 }, v: Vec3 { x: 0.0, y: 0.0, z: 1.0 }, q, w: Vec3::zero() },
            f1: f,
        }];
        let crossed = |s: &RigidState| s.r.z >= 0.5;
        let (mid, crossed_state) = bisect_event_time(&crossed, &dense, 0.0, 1.0, EVENT_ROOT_WIDTH_S);
        assert!((mid - 0.5).abs() <= EVENT_ROOT_WIDTH_S, "midpoint {mid}");
        assert!(crossed(&crossed_state), "bracket upper endpoint is crossed");
        assert!(mid >= 0.5 - EVENT_ROOT_WIDTH_S && mid <= 0.5 + EVENT_ROOT_WIDTH_S);
    }

    #[test]
    fn mechanism_records_the_dt_sequence_in_the_frozen_window() {
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let times = std::cell::RefCell::new(Vec::<f64>::new());
        let evaluator = constant_loads_evaluator(&times);
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let loads = stage_loads_closure(true, false, false, &rail,
            0.0, 0.0, 90.0, 0.0, snap_for_refine(true, false, false),
            1.0, LoadPhase::EndpointProbe, &evaluator);
        let mut diag = AdaptiveDiagnostics {
            tolerance_policy: AbsoluteTolerancePolicy::Hundredth,
            split_at_thrust_knots: false,
            cut_knots: Vec::new(),
            mechanism: MechanismEvidence::default(),
        };
        let tol = diag.tolerance_policy.tolerances();
        integrate_rigid_adaptive(&state, &loads, 0.0, 0.3, &tol, 0.05, 0.05, &[], false, Some(&mut diag)).unwrap();
        assert!(!diag.mechanism.step_window.is_empty(), "window trials must be recorded");
        assert!(diag.mechanism.step_window.iter().all(|(a, _)| (0.18..=0.25).contains(a)));
    }

    /// The default wind profile shears with altitude: the same surface speed
    /// yields a materially different wind magnitude 10 km up.
    #[test]
    fn default_wind_shears_with_altitude() {
        let default_low = wind_vector_at(0.0, 8.0, 180.0);
        let default_high = wind_vector_at(10_000.0, 8.0, 180.0);
        assert!((default_low.norm() - default_high.norm()).abs() > 1.0);
    }

    /// A rocket too heavy for its motor sits on the pad until the time limit.
    /// Skipping that wait must not change one bit of the result, including for
    /// vehicles at the edge of lifting off and with a tabulated motor mass.
    #[test]
    fn pad_hold_fast_forward_is_bit_identical() {
        let tabulated = {
            let mut m = estes_c6_motor();
            m.mass_table = Some(vec![
                MotorMassPoint { time: 0.0, mass: m.total_mass, cg_from_aft: 0.035 },
                MotorMassPoint { time: 2.5, mass: m.dry_mass, cg_from_aft: 0.035 },
            ]);
            m
        };
        let mut held = 0;
        for (motor, dry_mass, telemetry) in [
            (estes_c6_motor(), 1.4, false),
            (estes_c6_motor(), 1.5, false),
            (estes_c6_motor(), 30.0, true),
            (tabulated, 30.0, false),
        ] {
            let mut vehicle = estes_alpha_vehicle();
            vehicle.dry_mass = dry_mass;
            let options = SixDofOptions {
                wind_speed_surface: Some(6.0), time_step: Some(0.05), record_telemetry: telemetry, ..Default::default()
            };
            let run = |fast: bool| {
                let calls = std::cell::Cell::new(0usize);
                let evaluator = |context: LoadContext, state: &RigidState| {
                    calls.set(calls.get() + 1);
                    legacy_driver_loads(context, state, &vehicle, &motor)
                };
                let result = if fast {
                    simulate_flight_with_evaluator(&vehicle, &motor, &options, &evaluator).unwrap()
                } else {
                    simulate_driver(&vehicle, &motor, &options, &evaluator, None, false, None, f64::INFINITY).unwrap().result
                };
                (format!("{result:?}"), calls.get())
            };
            let (fast, fast_calls) = run(true);
            let (full, full_calls) = run(false);
            assert!(fast == full, "dry mass {dry_mass}: results differ");
            if fast_calls * 20 < full_calls { held += 1; }
        }
        assert!(held >= 3, "the pad hold was skipped in only {held} cases");
    }

    /// 20 deg free-flight incidence: ignored for validity at ~1 m/s (aero force
    /// far below AERO_NEGLIGIBLE_WEIGHT_FRACTION of weight), classified at 60 m/s.
    #[test]
    fn incidence_validity_ignores_negligible_aero_force() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let alpha = 20.0_f64.to_radians();
        let state_at = |speed: f64| RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 300.0 },
            v: Vec3 { x: 0.0, y: speed * alpha.cos(), z: speed * alpha.sin() },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let slow = compute_flight_loads(5.0, &state_at(1.0), false, false, false, 0.0, 0.0, 0.0, 0.0, &v, &m, 1.0).unwrap();
        assert!((slow.alpha_total_deg - 20.0).abs() < 1e-9);
        assert_eq!(slow.envelope_alpha_deg, 0.0);
        assert_eq!(slow.loads.validity, StageValidity::Valid);
        let fast = compute_flight_loads(5.0, &state_at(60.0), false, false, false, 0.0, 0.0, 0.0, 0.0, &v, &m, 1.0).unwrap();
        assert!((fast.envelope_alpha_deg - 20.0).abs() < 1e-9);
        assert_eq!(fast.loads.validity, StageValidity::Extrapolated);
    }

    /// RMP09-C06 (temporal): a real airframe-domain classification reached
    /// during free-flight ascent must remain in the summary after a later,
    /// fully valid canopy deployment. The canopy branch reclassifies its own
    /// stages (it ignores airframe incidence); it must not erase the earlier
    /// airframe excursion, and applying that label must not move the physics.
    #[test]
    fn airframe_ascent_domain_excursion_survives_later_canopy_deployment() {
        use std::cell::RefCell;
        let vehicle = estes_alpha_vehicle();
        let motor = estes_c6_motor();
        // A declared crosswind drives a genuine incidence excursion after rail
        // exit: 8 m/s stays inside the 30 deg envelope (Extrapolated only, and
        // brief enough to vouch for), 15 m/s is outside it (Unsupported).
        for (wind, expected, enveloped, validity) in [
            (8.0, StageValidity::Extrapolated, true, "PASS"),
            (15.0, StageValidity::Unsupported, false, "UNKNOWN"),
        ] {
            let mut options = default_opts();
            options.wind_speed_surface = Some(wind);
            // Committed macro reads are the summary's own trajectory samples.
            let samples: RefCell<Vec<(f64, bool, StageValidity)>> = RefCell::new(Vec::new());
            let evaluator = |context: LoadContext, state: &RigidState| {
                let loads = legacy_driver_loads(context, state, &vehicle, &motor)?;
                if context.phase == LoadPhase::MacroSample {
                    samples.borrow_mut().push((context.time,
                        context.drogue_deployed || context.main_deployed,
                        loads.loads.validity));
                }
                Ok(loads)
            };
            let run = simulate_flight_with_evaluator(&vehicle, &motor, &options, &evaluator).unwrap();
            let samples = samples.into_inner();
            assert!(run.terminated, "wind {wind}: divergent-label run must still land");
            for name in ["Apogee & Drogue Deployment", "Main Parachute Deployment", "Ground Touchdown"] {
                assert!(run.events.iter().any(|e| e.name == name), "wind {wind}: missing {name}");
            }
            let drogue_time = run.events.iter().find(|e| e.name == "Apogee & Drogue Deployment")
                .expect("drogue event").time;
            // Every committed sample with a live canopy is its own valid branch:
            // the UNKNOWN summary cannot be attributed to the recovered descent.
            let canopy_samples: Vec<&(f64, bool, StageValidity)> =
                samples.iter().filter(|(_, canopy, _)| *canopy).collect();
            assert!(canopy_samples.len() > 1, "wind {wind}: canopy phase must be sampled");
            assert!(canopy_samples.iter().all(|(_, _, v)| *v == StageValidity::Valid),
                "wind {wind}: a delivered canopy stage must not itself be off-nominal");
            assert!(canopy_samples.iter().all(|(t, _, _)| *t >= drogue_time));
            // The earlier airframe ascent carried the actual classification.
            let airframe_bad: Vec<f64> = samples.iter()
                .filter(|(t, canopy, v)| !*canopy && *t < drogue_time && *v != StageValidity::Valid)
                .map(|(t, _, _)| *t).collect();
            assert!(!airframe_bad.is_empty(), "wind {wind}: no committed airframe excursion");
            assert!(samples.iter().any(|(t, canopy, v)| !*canopy && *t < drogue_time && *v == expected),
                "wind {wind}: expected {expected:?} on the committed ascent");
            assert!(airframe_bad.iter().cloned().fold(f64::NEG_INFINITY, f64::max) < drogue_time,
                "wind {wind}: the excursion must be strictly before recovery");
            // The excursion stays on the record; only a brief one keeps PASS.
            assert_eq!(run.validity, validity, "wind {wind}");
            assert!(run.off_nominal_excursion, "wind {wind}");
            assert_eq!(run.enveloped, enveloped,
                "wind {wind}: only the 15 m/s case leaves the free-flight envelope");
            let exc = run.envelope_excursion.as_ref().expect("wind excursion diagnostic must be recorded");
            assert_eq!(exc.reason, if enveloped { "alpha_15_to_30" } else { "alpha_gt_30" });
            assert_eq!(exc.phase, "powered");
            assert_eq!(exc.duration_s <= BRIEF_INCIDENCE_LIMIT_S && enveloped, validity == "PASS", "wind {wind}");
            assert!(exc.duration_s > 0.0, "wind {wind}: expected positive excursion duration, got {}", exc.duration_s);
            assert!(exc.peak_q_pa > 0.0, "wind {wind}: expected positive peak q, got {}", exc.peak_q_pa);
            assert!(exc.peak_alpha_deg > 15.0, "wind {wind}: expected peak alpha > 15 deg, got {}", exc.peak_alpha_deg);
        }
    }

    /// Only short, 15-30 deg, incidence-caused time off the rail is vouched for.
    #[test]
    fn brief_incidence_rule_rejects_long_or_other_cause_excursions() {
        let ex = StageValidity::Extrapolated;
        let mut t = ExcursionTracker::default();
        t.record_detail(ex, "powered", 300.0, 20.0, 0.1, 10.0, false);
        t.record_step(ex, "powered", BRIEF_INCIDENCE_LIMIT_S);
        assert!(t.is_brief_incidence(20.0, 300.0));
        assert!(!t.is_brief_incidence(20.0, 90_000.0), "upper atmosphere is another cause");
        assert!(!t.is_brief_incidence(10.0, 300.0), "incidence must explain the excursion");
        t.record_step(ex, "coast", 0.01);
        assert!(!t.is_brief_incidence(20.0, 300.0), "over the time limit");
        let mut canopy = ExcursionTracker::default();
        canopy.record_step(ex, "main", 0.01);
        assert!(!canopy.is_brief_incidence(20.0, 300.0), "a canopy excursion is another cause");
    }

    /// RMP09-C06 (committed vs speculative): a validity label reported by the
    /// stage checks of a *rejected* adaptive trial is speculative. Only the
    /// accepted path may reach `committed_validity`, which the driver folds.
    #[test]
    fn rejected_adaptive_trial_validity_is_not_folded_into_the_committed_prefix() {
        use std::cell::Cell;
        // Same oscillator as `shared_stage_evaluator_observes_rejected_trials...`:
        // the initial 0.1 s trial is rejected and retried smaller.
        let state = RigidState {
            r: Vec3 { x: 1.0, y: 0.0, z: 0.0 }, v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero(),
        };
        let tol = AdaptiveTolerances { r: 1e-7, v: 1e-7, q: 1e-8, w: 1e-8 };
        let poisoned = Cell::new(0usize);
        let first_trial_unsupported = |_: f64, st: &RigidState| -> Result<Loads, String> {
            let call = poisoned.get();
            poisoned.set(call + 1);
            Ok(Loads {
                force_n: Vec3 { x: -10_000.0 * st.r.x, y: 0.0, z: 0.0 },
                moment_b: Vec3::zero(), inertia_b: Vec3 { x: 1.0, y: 1.0, z: 1.0 },
                inertia_dot_b: Vec3::zero(), mass: 1.0,
                validity: if call < 7 { StageValidity::Unsupported } else { StageValidity::Valid },
            })
        };
        let run = integrate_rigid_adaptive(&state, &first_trial_unsupported, 0.0, 0.1, &tol, 0.1, 0.1, &[], true, None).unwrap();
        assert!(poisoned.get() > 7, "the first seven stage checks must have been rejected and retried");
        assert!(!run.dense.is_empty(), "the run must commit at least one step");
        assert!(run.committed_validity.iter().all(|v| *v == StageValidity::Valid),
            "a rejected trial's speculative classification reached the committed prefix");
        // Positive control: the same accepted path marked unsupported is folded,
        // so the assertion above is not merely "validity is never recorded".
        let always_unsupported = |_: f64, st: &RigidState| -> Result<Loads, String> {
            Ok(Loads {
                force_n: Vec3 { x: -10_000.0 * st.r.x, y: 0.0, z: 0.0 },
                moment_b: Vec3::zero(), inertia_b: Vec3 { x: 1.0, y: 1.0, z: 1.0 },
                inertia_dot_b: Vec3::zero(), mass: 1.0,
                validity: StageValidity::Unsupported,
            })
        };
        let run = integrate_rigid_adaptive(&state, &always_unsupported, 0.0, 0.1, &tol, 0.1, 0.1, &[], true, None).unwrap();
        assert!(!run.committed_validity.is_empty());
        assert!(run.committed_validity.iter().all(|v| *v == StageValidity::Unsupported));
    }

    /// RMP09-C06 (committed vs speculative): prefix folding stops at the
    /// localized event time. A step that starts at or after the committed root
    /// belongs to the pre-transition speculative path, so its label must not
    /// leak into the reported summary.
    #[test]
    fn fold_prefix_consumes_only_steps_starting_before_the_event_time() {
        let d = StateDerivative { dr: Vec3::zero(), dv: Vec3::zero(),
            dq: Quat { w: 0.0, x: 0.0, y: 0.0, z: 0.0 }, dw: Vec3::zero() };
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let dense: Vec<AdaptiveDenseStep> = [0.0, 0.1, 0.2].iter().map(|t0| AdaptiveDenseStep {
            t0: *t0, t1: *t0 + 0.1, y0: state, f0: d, y1: state, f1: d,
        }).collect();
        let committed = [StageValidity::Unsupported, StageValidity::Valid, StageValidity::Extrapolated];
        let fold = |tau: f64| {
            let (mut unsupported, mut extrapolated) = (false, false);
            fold_prefix(&committed, &dense, tau, &mut unsupported, &mut extrapolated);
            (unsupported, extrapolated)
        };
        assert_eq!(fold(0.0), (false, false), "a root at the prefix start folds nothing");
        assert_eq!(fold(0.1), (true, false), "only the step before the root is prefix");
        assert_eq!(fold(0.15), (true, false));
        assert_eq!(fold(0.2), (true, false));
        assert_eq!(fold(0.35), (true, true), "all committed steps before the root are folded");
    }

    #[test]
    fn moment_arm_history_copies_only_exact_committed_reads_without_extra_calls() {
        use std::cell::RefCell;
        use crate::moment_arm_history::MomentArmSample;
        let vehicle = estes_alpha_vehicle();
        let motor = estes_c6_motor();
        let mut previous_calls = None;
        let mut previous_result = None;
        for enabled in [false, true] {
            let calls = RefCell::new(Vec::new());
            let expected = RefCell::new(Vec::new());
            let mut options = default_opts();
            options.record_moment_arm_history = enabled;
            let evaluator = |context: LoadContext, state: &RigidState| {
                calls.borrow_mut().push((context.phase, context.time.to_bits(), *state));
                let fl = compute_flight_loads(context.time, state, context.drogue_deployed,
                    context.main_deployed, context.rail_bound, context.launch_altitude_asl,
                    context.wind_speed_surface, context.wind_azimuth_deg, context.fin_cant_rad,
                    &vehicle, &motor, context.drag_cd_scale)?;
                if context.phase == LoadPhase::MacroSample && context.time <= motor.burn_time {
                    expected.borrow_mut().push(MomentArmSample { time_s: context.time,
                        mass_kg: fl.loads.mass, diagnostic: fl.diagnostic.clone() });
                }
                Ok(fl.into_driver(enabled && context.phase == LoadPhase::MacroSample))
            };
            let mut result = simulate_flight_with_evaluator(&vehicle, &motor, &options, &evaluator).unwrap();
            if enabled {
                assert!(result.moment_arm_history == *expected.borrow(), "must copy same exact diagnostic/time/mass");
                assert!(calls.borrow().len() > result.moment_arm_history.len());
                assert!(previous_calls.as_ref().unwrap() == &*calls.borrow(), "observer cannot add/reorder evaluator calls or alter states");
            } else { assert!(result.moment_arm_history.is_empty()); }
            previous_calls = Some(calls.into_inner());
            result.moment_arm_history.clear();
            let unchanged = format!("{result:?}");
            if let Some(old) = previous_result { assert!(old == unchanged, "all other result fields must be identical"); }
            previous_result = Some(unchanged);
        }
    }

    #[test]
    fn extreme_and_invalid_wind_returns_errors() {
        for wind in [1e9, 1e300, f64::NAN, -1.0] {
            let mut opts = default_opts(); opts.wind_speed_surface = Some(wind);
            let result = simulate_flight(&estes_alpha_vehicle(), &estes_c6_motor(), &opts);
            let err = result.expect_err("wind must return an error without a panic");
            if wind.is_nan() || wind < 0.0 { assert!(err.contains("windSpeedSurface"), "{err}"); }
            else { assert!(err.contains("adaptive integrator"), "{err}"); }
        }
    }

    #[test]
    fn pressure_correction_requires_positive_motor_thrust() {
        let vehicle = estes_alpha_vehicle();
        let mut motor = estes_c6_motor();
        motor.burn_time = 2.0;
        motor.thrust_curve = vec![ThrustPoint { time: 0.0, thrust: 0.0 },
            ThrustPoint { time: 0.5, thrust: 0.0 }, ThrustPoint { time: 1.0, thrust: 10.0 },
            ThrustPoint { time: 1.5, thrust: 0.0 }, ThrustPoint { time: 2.0, thrust: 0.0 }];
        let state = RigidState { r: Vec3 { x: 0.0, y: 0.0, z: 1000.0 }, v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let terms = DiagnosticTerms { thrust_pressure: Some(ThrustPressureTerm { exit_area_m2: 0.01, reference_pressure_pa: 101325.0 }), atmosphere: None, measured: None, wind: None, geodetic: None, disable_drogue_tumble_drag: false };
        let at = |t, terms| compute_flight_loads_with_terms(t, &state, false, false, false,
            0.0, 0.0, 0.0, 0.0, &vehicle, &motor, 1.0, terms).unwrap().thrust;
        for t in [0.0, 0.25, 1.75] { assert_eq!(at(t, Some(&terms)), 0.0); }
        assert!(at(1.0, Some(&terms)) > at(1.0, None));
    }

    #[test]
    fn measured_table_reproduces_a_dense_anchored_column_and_fails_closed() {
        let a = LaunchAnchoredAtmosphere { site_altitude_m: 1200.0, site_temperature_k: 300.0 };
        // 100 m knots taken from the anchored column: the table must reproduce it.
        let knots: Vec<[f64; 3]> = (0..400).map(|i| {
            let h = 1100.0 + 100.0 * i as f64;
            let (rho, _, p) = anchored_air_at(&a, h.max(1200.0));
            [h, p, p / (287.05287 * rho)]
        }).collect();
        let m = MeasuredAtmosphere::new(&knots, 1200.0).unwrap();
        for h in [1200.0, 1250.0, 5000.0, 10_950.0, 11_050.0, 20_000.0, 35_000.0] {
            let (r0, s0, p0) = anchored_air_at(&a, h);
            let (r1, s1, p1) = m.air_at(h);
            assert!((r1 / r0 - 1.0).abs() < 2e-4, "density at {h}: {r1} vs {r0}");
            assert!((s1 / s0 - 1.0).abs() < 1e-4, "sound speed at {h}");
            assert!((p1 / p0 - 1.0).abs() < 2e-4, "pressure at {h}");
        }
        // Above the top knot: isothermal hydrostatic continuation.
        let top = knots[knots.len() - 1];
        let (_, _, p) = m.air_at(top[0] + 1000.0);
        assert!((p / (top[1] * (-9.80665 * 1000.0 / (287.05287 * top[2])).exp()) - 1.0).abs() < 1e-12);
        // Fail closed.
        assert!(MeasuredAtmosphere::new(&knots[..1], 1200.0).is_err());
        assert!(MeasuredAtmosphere::new(&knots, 1000.0).is_err(), "table must start at or below the pad");
        assert!(MeasuredAtmosphere::new(&[[0.0, 1e5, 288.0], [0.0, 9e4, 280.0]], 0.0).is_err());
        assert!(MeasuredAtmosphere::new(&[[0.0, 1e5, 288.0], [10.0, -1.0, 280.0]], 0.0).is_err());
        // The table wins over the anchored lapse in the active air.
        let both = DiagnosticTerms { thrust_pressure: None, atmosphere: Some(a), measured: Some(m.clone()), wind: None, geodetic: None, disable_drogue_tumble_drag: false };
        assert_eq!(active_air_at(Some(&both), 7000.0), Some(m.air_at(7000.0)));
        assert_eq!(active_air_at(None, 7000.0), None);
    }

    #[test]
    fn moment_arm_mechanics_matches_independent_two_mass_triangle_depletion() {
        let vehicle = estes_alpha_vehicle();
        let mut motor = estes_c6_motor();
        motor.burn_time = 2.0;
        motor.total_mass = 0.03; motor.dry_mass = 0.02; motor.propellant_mass = 0.01;
        motor.max_thrust = 10.0;
        motor.thrust_curve = vec![ThrustPoint { time: 0.0, thrust: 0.0 },
            ThrustPoint { time: 1.0, thrust: 10.0 }, ThrustPoint { time: 2.0, thrust: 0.0 }];
        validate_motor_spec(&motor).unwrap();
        let state = RigidState { r: Vec3::zero(), v: Vec3 { x: 0.0, y: 5.0, z: 0.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        for (t, motor_mass) in [(0.0, 0.03), (1.0, 0.025), (2.0, 0.02)] {
            // Equal triangular areas before/after1s: half the propellant at1s.
            let fl = compute_flight_loads(t, &state, false, false, false,
                0.0, 0.0, 0.0, 0.0, &vehicle, &motor, 1.0).unwrap();
            let mass = vehicle.dry_mass + motor_mass;
            let motor_cg = vehicle.motor_aft_station_from_nose - motor.length / 2.0;
            let cg = (vehicle.dry_mass * vehicle.cg_from_nose + motor_mass * motor_cg) / mass;
            assert!((fl.loads.mass - mass).abs() < 1e-15);
            assert!((fl.diagnostic.combined_cg - cg).abs() < 1e-15);
        }
        // Exhaustion above reaches dry motor mass; a declared zero-propellant
        // motor remains an entry-gate refusal, not invented new support.
        motor.propellant_mass = 0.0; motor.total_mass = motor.dry_mass;
        let expected_error = validate_motor_spec(&motor).unwrap_err();
        assert!(expected_error.contains("propellantMass must be finite and positive"));
        for enabled in [false, true] {
            let mut options = default_opts(); options.record_moment_arm_history = enabled;
            assert_eq!(simulate_flight(&vehicle, &motor, &options).unwrap_err(), expected_error);
        }
    }

    #[test]
    fn moment_arm_capture_cap_is_checked_before_push() {
        use crate::moment_arm_history::{record, MomentArmSample, MAX_MOMENT_ARM_SAMPLES};
        let state = RigidState { r: Vec3::zero(), v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        let fl = compute_flight_loads(0.0, &state, false, false, true,
            0.0, 0.0, 0.0, 0.0, &estes_alpha_vehicle(), &estes_c6_motor(), 1.0).unwrap();
        let sample = MomentArmSample { time_s: 0.0, mass_kg: fl.loads.mass, diagnostic: fl.diagnostic };
        let mut points = vec![sample.clone(); MAX_MOMENT_ARM_SAMPLES - 1];
        record(&mut points, 1.0, sample.mass_kg, &sample.diagnostic).unwrap();
        let error = record(&mut points, 2.0, sample.mass_kg, &sample.diagnostic).unwrap_err();
        assert!(error.contains("sample 5001 exceeds cap 5000"));
        assert_eq!(points.len(), MAX_MOMENT_ARM_SAMPLES);
        assert_eq!(points.last().unwrap().time_s, 1.0);
    }

    #[test]
    fn moment_arm_request_preserves_legacy_cancellation_refusal() {
        let mut vehicle = estes_alpha_vehicle();
        vehicle.cna_body = 2.0; vehicle.cna_fins = -2.0;
        vehicle.body_abs_cna = 2.0; vehicle.fin_abs_cna = 2.0;
        for enabled in [false, true] {
            let mut options = default_opts(); options.record_moment_arm_history = enabled;
            let error = simulate_flight(&vehicle, &estes_c6_motor(), &options).unwrap_err();
            assert!(error.contains("unsupported total"));
        }
    }

    fn default_opts() -> SixDofOptions {
        SixDofOptions {
            rail_length: Some(1.0),
            rail_elevation_deg: Some(90.0),
            rail_azimuth_deg: Some(0.0),
            launch_altitude_asl: None,
            wind_speed_surface: Some(0.0),
            wind_azimuth_deg: Some(90.0),
            main_deploy_altitude_agl: Some(250.0),
            drogue_deploy_delay_s: None,
            time_step: None,
            fin_cant_angle_deg: None,
            drag_cd_scale: None,
            launch_site_temperature_c: None,
            nozzle_exit_diameter: None,
            atmosphere_table: None,
            wind_table: None,
            wind_speed_scale: None,
            record_telemetry: false,
            record_moment_arm_history: false,
            ..SixDofOptions::default()
        }
    }

    fn legacy_driver_loads(
        context: LoadContext, state: &RigidState, vehicle: &Vehicle, motor: &MotorSpec,
    ) -> Result<DriverLoads, String> {
        compute_flight_loads(
            context.time, state, context.drogue_deployed, context.main_deployed,
            context.rail_bound, context.launch_altitude_asl,
            context.wind_speed_surface, context.wind_azimuth_deg,
            context.fin_cant_rad, vehicle, motor, context.drag_cd_scale,
        ).map(DriverLoads::from)
    }

    #[test]
    fn driver_load_conversion_preserves_every_consumed_value() {
        let state = RigidState {
            r: Vec3 { x: 2.0, y: -3.0, z: 100.0 },
            v: Vec3 { x: 0.2, y: 40.0, z: -0.3 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3 { x: 0.1, y: -0.2, z: 0.3 },
        };
        let old = compute_flight_loads(0.3, &state, false, false, false,
            25.0, 2.0, 90.0, 0.02, &estes_alpha_vehicle(), &estes_c6_motor(), 1.2).unwrap();
        let expected_loads = old.loads;
        let expected_scalars = [old.airspeed, old.mach, old.q_inf, old.alpha_total_deg,
            old.envelope_alpha_deg, old.drag_axial, old.thrust].map(f64::to_bits);
        let driver = DriverLoads::from(old);
        assert_eq!(driver.loads, expected_loads);
        assert_eq!([driver.airspeed, driver.mach, driver.q_inf, driver.alpha_total_deg,
            driver.envelope_alpha_deg, driver.drag_axial, driver.thrust].map(f64::to_bits), expected_scalars);
    }

    #[test]
    fn shared_driver_uses_one_evaluator_for_stages_roots_and_reads() {
        use std::cell::RefCell;
        let vehicle = estes_alpha_vehicle();
        let motor = estes_c6_motor();
        let mut options = default_opts();
        options.record_telemetry = true;
        let contexts = RefCell::new(Vec::new());
        let evaluator = |context: LoadContext, state: &RigidState| {
            contexts.borrow_mut().push(context);
            legacy_driver_loads(context, state, &vehicle, &motor)
        };
        let run = simulate_flight_with_evaluator(&vehicle, &motor, &options, &evaluator).unwrap();
        let public = simulate_flight(&vehicle, &motor, &options).unwrap();
        assert!(run.terminated, "fixture must exercise the terminal read");
        assert_eq!(format!("{run:?}"), format!("{public:?}"), "all metrics/events/telemetry stay exact");
        let contexts = contexts.borrow();
        for phase in [LoadPhase::EndpointProbe, LoadPhase::BurnoutRoot,
            LoadPhase::EventRefinement(AstraeaEvent::RailExit),
            LoadPhase::EventRefinement(AstraeaEvent::ApogeeDrogue),
            LoadPhase::EventRefinement(AstraeaEvent::MainDeploy),
            LoadPhase::EventRefinement(AstraeaEvent::Touchdown),
            LoadPhase::RailExit, LoadPhase::MacroSample, LoadPhase::TouchdownSample] {
            let count = contexts.iter().filter(|c| c.phase == phase).count();
            assert!(count > 0, "missing callback purpose {phase:?}");
            eprintln!("shared-driver phase {phase:?}: {count}");
        }
        assert!(contexts.iter().filter(|c| c.phase == LoadPhase::EndpointProbe).count() > 7,
            "RHS evaluations must reach intermediate adaptive stages");
        assert!(contexts.iter().any(|c| c.phase == LoadPhase::EndpointProbe && c.rail_bound));
        assert!(contexts.iter().any(|c| c.phase == LoadPhase::EndpointProbe && !c.rail_bound && !c.drogue_deployed));
        assert!(contexts.iter().any(|c| c.phase == LoadPhase::EndpointProbe && c.drogue_deployed));
        for c in contexts.iter() {
            assert!(c.time.is_finite());
            assert_eq!(c.launch_altitude_asl, 0.0);
            assert_eq!(c.wind_speed_surface, 0.0);
            assert_eq!(c.wind_azimuth_deg, 90.0);
            assert_eq!(c.fin_cant_rad, 0.0);
            assert_eq!(c.drag_cd_scale, 1.0);
            if c.phase == LoadPhase::BurnoutRoot { assert!(c.time <= motor.burn_time); }
            if c.phase == LoadPhase::RailExit { assert!(!c.rail_bound); }
            if c.phase == LoadPhase::TouchdownSample {
                assert_eq!(c.time, run.flight_time);
                assert!(!c.rail_bound && c.main_deployed);
            }
        }
        assert_eq!(contexts.iter().filter(|c| c.phase == LoadPhase::TouchdownSample).count(), 1);
    }

    #[test]
    fn shared_driver_propagates_each_evaluator_phase_error_without_fallback() {
        use std::cell::Cell;
        let vehicle = estes_alpha_vehicle();
        let motor = estes_c6_motor();
        let mut options = default_opts();
        options.record_telemetry = true;
        for target in [LoadPhase::EndpointProbe, LoadPhase::BurnoutRoot,
            LoadPhase::EventRefinement(AstraeaEvent::RailExit),
            LoadPhase::EventRefinement(AstraeaEvent::ApogeeDrogue),
            LoadPhase::EventRefinement(AstraeaEvent::MainDeploy),
            LoadPhase::EventRefinement(AstraeaEvent::Touchdown),
            LoadPhase::RailExit, LoadPhase::MacroSample, LoadPhase::TouchdownSample] {
            let failed = Cell::new(false);
            let message = format!("deliberate evaluator error at {target:?}");
            let evaluator = |context: LoadContext, state: &RigidState| {
                assert!(!failed.get(), "no callback may follow a failed evaluation");
                if context.phase == target {
                    failed.set(true);
                    return Err(message.clone());
                }
                legacy_driver_loads(context, state, &vehicle, &motor)
            };
            let error = simulate_flight_with_evaluator(&vehicle, &motor, &options, &evaluator).unwrap_err();
            assert!(failed.get(), "error phase was reached: {target:?}");
            assert_eq!(error, message);
        }
    }

    #[test]
    fn bounded_driver_stops_exactly_at_an_off_grid_horizon() {
        use std::cell::RefCell;
        let vehicle = estes_alpha_vehicle();
        let motor = estes_c6_motor();
        let options = default_opts();
        for horizon in [0.257f64, 1.0, 0.004] {
            let contexts = RefCell::new(Vec::new());
            let macro_states = RefCell::new(Vec::new());
            let evaluator = |context: LoadContext, state: &RigidState| {
                contexts.borrow_mut().push(context);
                if context.phase == LoadPhase::MacroSample {
                    macro_states.borrow_mut().push((context.time, *state));
                }
                legacy_driver_loads(context, state, &vehicle, &motor)
            };
            let outcome = drive_candidate(&vehicle, &motor, &options, horizon, &evaluator, None).unwrap();
            assert_eq!(outcome.final_time, horizon, "reported stop must be exact");
            assert_eq!(outcome.result.flight_time, horizon);
            assert!(!outcome.touched_down);
            let max_probe = contexts.borrow().iter().map(|c| c.time)
                .fold(f64::NEG_INFINITY, f64::max);
            assert!(max_probe <= horizon, "evaluated t={max_probe} beyond horizon {horizon}");
            let macro_states = macro_states.borrow();
            assert!(macro_states.len() >= 2, "initial commit plus at least one step");
            let (last_time, last_state) = *macro_states.last().unwrap();
            assert_eq!(last_time, horizon, "the committed macro state is at the stop");
            assert_eq!(last_state, outcome.final_state,
                "reported final state must be the state evaluated at the stop");
            if horizon > 0.1 {
                assert!(last_state.r.z > 0.0, "the horizon run must have ascended");
            }
        }
        let evaluator = |context: LoadContext, state: &RigidState| {
            legacy_driver_loads(context, state, &vehicle, &motor)
        };
        for bad in [0.0, -0.1, f64::NAN, f64::INFINITY] {
            assert!(drive_candidate(&vehicle, &motor, &options, bad, &evaluator, None).is_err(),
                "invalid horizon {bad} must refuse, never clamp or default");
        }
        // The public wrapper keeps the legacy horizon and is unaffected.
        let public = simulate_flight(&vehicle, &motor, &options).unwrap();
        assert!(public.flight_time > 1.0);
    }

    #[test]
    fn shared_stage_evaluator_observes_rejected_trials_and_propagates_retry_error() {
        use std::cell::{Cell, RefCell};
        let state = RigidState {
            r: Vec3 { x: 1.0, y: 0.0, z: 0.0 }, v: Vec3::zero(),
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero(),
        };
        // A synthetic harmonic oscillator makes the initial 0.1 s trial too
        // large. A time rewind marks a rejected trial, not a committed sample.
        let times = RefCell::new(Vec::new());
        let fail_on_retry = Cell::new(false);
        let evaluator = |context: LoadContext, st: &RigidState| -> Result<DriverLoads, String> {
            assert_eq!(context.phase, LoadPhase::EndpointProbe);
            let retry = times.borrow().last().map_or(false, |last| context.time < *last);
            times.borrow_mut().push(context.time);
            if retry && fail_on_retry.get() { return Err("retry stage refused".into()); }
            Ok(DriverLoads {
                loads: Loads {
                    force_n: Vec3 { x: -10_000.0 * st.r.x, y: 0.0, z: 0.0 },
                    moment_b: Vec3::zero(), inertia_b: Vec3 { x: 1.0, y: 1.0, z: 1.0 },
                    inertia_dot_b: Vec3::zero(), mass: 1.0, validity: StageValidity::Valid,
                },
                airspeed: 0.0, mach: 0.0, q_inf: 0.0, alpha_total_deg: 0.0,
                envelope_alpha_deg: 0.0, drag_axial: 0.0, thrust: 0.0,
                legacy_diagnostic: None,
            })
        };
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let loads = stage_loads_closure(true, false, false, &rail,
            0.0, 0.0, 90.0, 0.0, snap_for_refine(true, false, false),
            1.0, LoadPhase::EndpointProbe, &evaluator);
        let tol = AdaptiveTolerances { r: 1e-7, v: 1e-7, q: 1e-8, w: 1e-8 };
        let run = integrate_rigid_adaptive(&state, &loads, 0.0, 0.1, &tol, 0.1, 0.1, &[], true, None).unwrap();
        let count = times.borrow().len();
        assert_eq!(count % 7, 0, "every completed trial has all seven stages");
        assert!(count > 7 * run.dense.len(), "rejected trials must reach the evaluator too");
        assert!(times.borrow().windows(2).any(|pair| pair[1] < pair[0]));
        times.borrow_mut().clear();
        fail_on_retry.set(true);
        let error = integrate_rigid_adaptive(&state, &loads, 0.0, 0.1, &tol, 0.1, 0.1, &[], true, None).unwrap_err();
        assert_eq!(error, "retry stage refused");
        assert_eq!(times.borrow().len(), 8, "seven failed-trial stages, then the refusing retry stage");
    }

    #[test]
    fn touchdown_refinement_propagates_current_flags_and_callback_error() {
        use std::cell::Cell;
        // Direct abnormal-contact refinement: no canopy has deployed, and the
        // endpoint detector need not have emitted a nominal touchdown event.
        let state = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 1.0 },
            v: Vec3 { x: 0.0, y: 0.0, z: -6.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let calls = Cell::new(0);
        let evaluator = |context: LoadContext, _: &RigidState| -> Result<DriverLoads, String> {
            calls.set(calls.get() + 1);
            assert_eq!(context.phase, LoadPhase::EventRefinement(AstraeaEvent::Touchdown));
            assert_eq!(context.time, 10.0);
            assert!(!context.rail_bound && !context.drogue_deployed && !context.main_deployed);
            Err("abnormal touchdown RHS refused".into())
        };
        let result = refine_crossing(&state, 10.0, 10.5, &AstraeaEvent::Touchdown,
            &Vec3 { x: 0.0, y: 0.0, z: 1.0 }, 1.0, 250.0,
            0.0, 0.0, 90.0, 0.0, snap_for_refine(true, false, false), 1.0, &evaluator, &[], true, None);
        assert_eq!(result.err().as_deref(), Some("abnormal touchdown RHS refused"));
        assert_eq!(calls.get(), 1);
    }

    #[test]
    fn telemetry_recording_is_opt_in_and_leaves_metrics_untouched() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let mut o = default_opts();
        let off = simulate_flight(&v, &m, &o).unwrap();
        assert!(off.telemetry.is_empty(), "recording must default off");

        o.record_telemetry = true;
        let run = simulate_flight(&v, &m, &o).unwrap();
        assert!(run.telemetry.len() > 2, "expected a populated series");
        assert_eq!(run.telemetry[0].time, 0.0, "first sample is at t=0 on the rail");
        assert!(run.telemetry.windows(2).all(|w| w[0].time < w[1].time), "display times must strictly increase");
        assert!(
            run.telemetry.windows(2).all(|w| w[0].time == js_to_fixed(w[0].time, 3)),
            "nonterminal sample times carry the oracle's 3-decimal display rounding"
        );
        let terminal = run.telemetry.last().unwrap();
        if run.terminated {
            assert_eq!(terminal.time, run.flight_time, "terminal sample sits at the touchdown root");
            assert_eq!(terminal.altitude, 0.0);
            assert!((terminal.mass - run.landing_mass).abs() < 1e-12, "terminal mass is the landing mass");
        }
        // Recording must not perturb any metric.
        assert_eq!(run.apogee_altitude, off.apogee_altitude);
        assert_eq!(run.apogee_time, off.apogee_time);
        assert_eq!(run.flight_time, off.flight_time);
        assert_eq!(run.landing_velocity, off.landing_velocity);
        assert_eq!(run.validity, off.validity);
    }

    #[test]
    fn rail_length_validation_exact() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let mut o = default_opts();
        o.rail_length = Some(0.0);
        assert_eq!(
            simulate_flight(&v, &m, &o).unwrap_err(),
            "simulate6DofFlight: railLength must be positive (got 0)"
        );
        o.rail_length = Some(-2.0);
        assert_eq!(
            simulate_flight(&v, &m, &o).unwrap_err(),
            "simulate6DofFlight: railLength must be positive (got -2)"
        );
    }

    #[test]
    fn rail_elevation_domain_errors_exact() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let mut o = default_opts();
        o.rail_elevation_deg = Some(65.0);
        assert_eq!(
            simulate_flight(&v, &m, &o).unwrap_err(),
            "simulate6DofFlight: railElevationDeg 65° is outside the declared launch-rail domain [70°, 90°]"
        );
        o.rail_elevation_deg = Some(95.0);
        assert_eq!(
            simulate_flight(&v, &m, &o).unwrap_err(),
            "simulate6DofFlight: railElevationDeg 95° is outside the declared launch-rail domain [70°, 90°]"
        );
    }

    #[test]
    fn drag_cd_scale_validation_exact() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        for bad in [0.0, -0.5, f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let mut o = default_opts();
            o.drag_cd_scale = Some(bad);
            let err = simulate_flight(&v, &m, &o).unwrap_err();
            assert!(
                err.starts_with("simulate6DofFlight: dragCdScale must be a positive finite number"),
                "unexpected error for {bad}: {err}"
            );
        }
    }

    #[test]
    fn drag_cd_scale_one_equals_omitted_and_scales_airframe_drag() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let omitted = simulate_flight(&v, &m, &default_opts()).unwrap();
        let mut one = default_opts();
        one.drag_cd_scale = Some(1.0);
        let explicit_one = simulate_flight(&v, &m, &one).unwrap();
        assert_eq!(omitted.apogee_altitude, explicit_one.apogee_altitude);
        assert_eq!(omitted.apogee_time, explicit_one.apogee_time);
        assert_eq!(omitted.landing_position.x, explicit_one.landing_position.x);
        assert_eq!(omitted.flight_time, explicit_one.flight_time);

        let mut heavy = default_opts();
        heavy.drag_cd_scale = Some(2.0);
        let dragged = simulate_flight(&v, &m, &heavy).unwrap();
        assert!(
            dragged.apogee_altitude < omitted.apogee_altitude,
            "2x airframe Cd must lower apogee ({} vs {})",
            dragged.apogee_altitude,
            omitted.apogee_altitude
        );
    }

    /// The scale multiplies the airframe branch only; a live canopy keeps its
    /// declared constant Cd (TS `loads.ts` §"never touched").
    #[test]
    fn drag_cd_scale_leaves_a_live_canopy_cd_untouched() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        // Slow descent under the main canopy, well after burnout.
        let st = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 200.0 },
            v: Vec3 { x: 0.0, y: 0.0, z: -6.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let canopy = |scale: f64, main: bool, drogue: bool| {
            compute_flight_loads(
                10.0, &st, drogue, main, false, 0.0, 0.0, 90.0, 0.0, &v, &m, scale,
            )
            .unwrap()
        };
        let canopy_one = canopy(1.0, true, false);
        let canopy_two = canopy(2.0, true, false);
        assert_eq!(canopy_one.drag_axial, canopy_two.drag_axial);
        let drogue_two = canopy(2.0, false, true);
        assert_eq!(canopy_one.drag_axial, drogue_two.drag_axial);

        // Airframe (no live canopy): the same state scales exactly.
        let airframe_one = canopy(1.0, false, false);
        let airframe_two = canopy(2.0, false, false);
        assert!(airframe_one.drag_axial > 0.0);
        let rel = ((airframe_two.drag_axial - 2.0 * airframe_one.drag_axial)
            / airframe_one.drag_axial)
            .abs();
        assert!(rel <= 1e-12, "airframe drag did not scale 2x (rel {rel:e})");
    }

    #[test]
    fn zero_wind_landing_parity() {
        // Oracle (bun vs TS): apogee 328.8253523345511 m, drift ~0 m,
        // flight 89.69833984375896 s, landing 3.9873074760726985 m/s.
        // Kernel parity on FROZEN inputs: `estes_alpha_vehicle()` carries the
        // drag tables TS produced before the 2026-10-11 body-friction
        // correction. The live-aero oracle (320.3159751148401 m since the R38
        // E-1b cylinder base drag) is
        // `ipc_flight_matches_zero_wind_alpha_c6_oracle` in src-tauri.
        // Documented tolerance: apogee <= 0.5% relative, landing drift
        // <= 5 m absolute.
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let r = simulate_flight(&v, &m, &default_opts()).expect("flight must run");
        assert!(r.terminated, "flight must terminate at touchdown");
        let rel = ((r.apogee_altitude - 328.8253523345511) / 328.8253523345511).abs();
        assert!(rel <= 0.005, "apogee rel err {} exceeds 0.5%", rel);
        assert!(r.landing_distance <= 5.0, "landing drift {} exceeds 5 m abs", r.landing_distance);
        assert!(r.landing_position.x.abs() <= 5.0 && r.landing_position.y.abs() <= 5.0);
        // Pin the near-exact agreement so regressions fail loudly.
        assert!(rel < 1e-6, "apogee drifted from oracle: rel err {}", rel);
        assert!((r.flight_time - 89.69833984375896).abs() < 0.05, "flight time {}", r.flight_time);
        assert!((r.landing_velocity - 3.9873074760726985).abs() < 0.05, "landing vel {}", r.landing_velocity);
    }

    #[test]
    fn determinism_same_inputs_identical_outputs() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let a = simulate_flight(&v, &m, &default_opts()).unwrap();
        let b = simulate_flight(&v, &m, &default_opts()).unwrap();
        assert_eq!(a.apogee_altitude, b.apogee_altitude);
        assert_eq!(a.flight_time, b.flight_time);
        assert_eq!(a.landing_position.x, b.landing_position.x);
        assert_eq!(a.landing_position.y, b.landing_position.y);
        assert_eq!(a.events.len(), b.events.len());
        for (x, y) in a.events.iter().zip(b.events.iter()) {
            assert_eq!(x.time, y.time);
            assert_eq!(x.name, y.name);
        }
    }

    #[test]
    fn event_order_nominal_sequence() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let r = simulate_flight(&v, &m, &default_opts()).unwrap();
        let names: Vec<&str> = r.events.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            vec![
                "Ignition & Rail Guidance",
                "Launch Rail Departure",
                "Motor Burnout",
                "Apogee & Drogue Deployment",
                "Main Parachute Deployment",
                "Ground Touchdown",
            ]
        );
        for i in 1..r.events.len() {
            assert!(r.events[i].time > r.events[i - 1].time, "event times must strictly increase");
        }
        // Touchdown event time IS the flight duration.
        assert_eq!(r.events.last().unwrap().time, r.flight_time);
    }

    /// Deterministic walk over the public recovery FSM (`detect_events`).
    /// These samples are declared synthetic test inputs, not flight evidence.
    struct RecoveryFsm {
        state: EventState,
        prev: EventSamplePair,
        events: Vec<LocalizedEvent>,
    }

    impl RecoveryFsm {
        fn newton() -> Self {
            Self {
                state: EventState {
                    has_left_rail: false,
                    has_burned_out: false,
                    is_apogee_reached: false,
                    is_main_deployed: false,
                    touched_down: false,
                    pending_apogee_time: None,
                    pending_apogee_alt: None,
                },
                prev: EventSamplePair {
                    t: 0.0,
                    altitude_along_rail: 0.0,
                    vertical_velocity: 0.0,
                    altitude: 0.0,
                },
                events: Vec::new(),
            }
        }

        /// Airborne, already past rail exit and burnout. Used to seed the two
        /// recovery flags without replaying the launch.
        fn airborne(is_main_deployed: bool, is_apogee_reached: bool) -> Self {
            Self {
                state: EventState {
                    has_left_rail: true,
                    has_burned_out: true,
                    is_apogee_reached,
                    is_main_deployed,
                    touched_down: false,
                    pending_apogee_time: None,
                    pending_apogee_alt: None,
                },
                prev: EventSamplePair {
                    t: 2.0,
                    altitude_along_rail: 3.0,
                    vertical_velocity: -4.0,
                    altitude: 20.0,
                },
                events: Vec::new(),
            }
        }

        fn step(
            &mut self,
            t: f64,
            altitude_along_rail: f64,
            vertical_velocity: f64,
            altitude: f64,
            rail_length: f64,
            burn_time: f64,
            main_deploy_alt: f64,
        ) {
            let input = EventInput {
                t,
                altitude_along_rail,
                rail_length,
                burn_time,
                vertical_velocity,
                altitude,
                main_deploy_alt,
            };
            let out = detect_events(&self.state, &self.prev, &input);
            self.state = out.state;
            self.events.extend(out.events);
            self.prev = EventSamplePair {
                t,
                altitude_along_rail,
                vertical_velocity,
                altitude,
            };
        }

        fn count(&self, name: AstraeaEvent) -> usize {
            self.events.iter().filter(|e| e.name == name).count()
        }

        fn names(&self) -> Vec<AstraeaEvent> {
            self.events.iter().map(|e| e.name).collect()
        }

        fn position(&self, name: AstraeaEvent) -> usize {
            self.events
                .iter()
                .position(|e| e.name == name)
                .unwrap_or_else(|| panic!("missing {name:?} in {:?}", self.names()))
        }

        fn time(&self, name: AstraeaEvent) -> f64 {
            let found: Vec<&LocalizedEvent> =
                self.events.iter().filter(|e| e.name == name).collect();
            assert_eq!(found.len(), 1, "expected exactly one {name:?} in {:?}", self.names());
            found[0].time
        }
    }

    /// Launch and coast to apogee (3.5 s) with a selected main-deploy altitude.
    /// No descent step is taken here; each test supplies its own.
    fn launch_to_apogee(main_deploy_alt: f64) -> RecoveryFsm {
        let mut f = RecoveryFsm::newton();
        f.step(0.25, 0.20, 4.0, 0.10, 0.50, 0.80, main_deploy_alt);
        f.step(0.50, 0.60, 12.0, 0.60, 0.50, 0.80, main_deploy_alt); // rail exit 0.4375
        f.step(1.00, 1.20, 20.0, 2.00, 0.50, 0.80, main_deploy_alt); // burnout 0.8
        f.step(2.00, 2.00, 8.0, 14.0, 0.50, 0.80, main_deploy_alt);
        f.step(3.00, 2.50, 2.0, 23.0, 0.50, 0.80, main_deploy_alt);
        f.step(4.00, 3.00, -2.0, 25.0, 0.50, 0.80, main_deploy_alt); // apogee 3.5
        f
    }

    #[test]
    fn recovery_sequence_nominal_orders_drogue_before_main_and_touchdown() {
        use AstraeaEvent::*;
        let mut f = launch_to_apogee(10.0);
        assert_eq!(f.count(ApogeeDrogue), 1);
        assert_eq!(f.count(MainDeploy), 0, "main is below the apogee altitude");
        f.step(5.00, 3.20, -6.0, 18.0, 0.50, 0.80, 10.0);
        f.step(6.00, 3.30, -9.0, 9.0, 0.50, 0.80, 10.0); // main threshold crossing
        f.step(7.00, 3.40, -9.0, -1.0, 0.50, 0.80, 10.0); // touchdown
        assert_eq!(f.count(ApogeeDrogue), 1);
        assert_eq!(f.count(MainDeploy), 1);
        assert_eq!(f.count(Touchdown), 1);
        assert!(f.position(ApogeeDrogue) < f.position(MainDeploy), "{:?}", f.names());
        assert!(f.position(MainDeploy) < f.position(Touchdown), "{:?}", f.names());
        assert!(f.time(ApogeeDrogue) < f.time(MainDeploy));
        assert!(f.time(MainDeploy) < f.time(Touchdown));
        assert!(f.state.is_apogee_reached && f.state.is_main_deployed && f.state.touched_down);
    }

    #[test]
    fn recovery_sequence_main_deploys_at_apogee_when_threshold_is_above_apogee() {
        use AstraeaEvent::*;
        let f = launch_to_apogee(30.0);
        assert_eq!(f.count(ApogeeDrogue), 1);
        assert_eq!(f.count(MainDeploy), 1);
        assert!(f.position(ApogeeDrogue) < f.position(MainDeploy), "{:?}", f.names());
        assert_eq!(f.time(ApogeeDrogue), f.time(MainDeploy));
        assert!(!f.state.touched_down);
    }

    #[test]
    fn recovery_sequence_delayed_main_crossing_precedes_touchdown() {
        use AstraeaEvent::*;
        let mut f = launch_to_apogee(2.0);
        assert_eq!(f.count(MainDeploy), 0);
        f.step(4.50, 3.02, -6.0, 5.0, 0.50, 0.80, 2.0);
        f.step(5.50, 3.10, -9.0, -1.0, 0.50, 0.80, 2.0);
        assert_eq!(f.count(MainDeploy), 1);
        assert_eq!(f.count(Touchdown), 1);
        assert!(f.time(MainDeploy) > f.time(ApogeeDrogue));
        assert!(f.time(MainDeploy) < f.time(Touchdown));
        assert!(f.position(MainDeploy) < f.position(Touchdown), "{:?}", f.names());
        assert!(f.time(MainDeploy) - f.time(ApogeeDrogue) > 0.5, "main is not the apogee deployment");
    }

    #[test]
    fn recovery_sequence_failed_main_trigger_is_forced_at_touchdown() {
        use AstraeaEvent::*;
        let mut f = launch_to_apogee(-5.0); // threshold below the pad datum: never crossed
        assert_eq!(f.count(MainDeploy), 0);
        f.step(4.50, 3.02, -6.0, 5.0, 0.50, 0.80, -5.0);
        f.step(5.50, 3.10, -9.0, -1.0, 0.50, 0.80, -5.0);
        assert_eq!(f.count(MainDeploy), 1, "the failed trigger must force the main at touchdown");
        assert_eq!(f.count(Touchdown), 1);
        assert_eq!(f.time(MainDeploy), f.time(Touchdown));
        assert!(f.position(MainDeploy) < f.position(Touchdown), "{:?}", f.names());
        assert!(f.state.touched_down && f.state.is_main_deployed);
    }

    #[test]
    fn recovery_sequence_seeded_main_deployed_suppresses_duplicate_deploy() {
        use AstraeaEvent::*;
        let mut f = RecoveryFsm::airborne(true, true);
        f.step(3.00, 3.20, -9.0, 9.0, 0.50, 0.80, 10.0); // threshold crossing
        assert_eq!(f.count(MainDeploy), 0, "already deployed must not emit a second event");
        f.step(4.00, 3.30, -9.0, -1.0, 0.50, 0.80, 10.0);
        assert_eq!(f.count(MainDeploy), 0);
        assert_eq!(f.count(Touchdown), 1);
        assert!(f.state.touched_down);
    }

    #[test]
    fn recovery_sequence_seeded_apogee_reached_suppresses_duplicate_drogue() {
        use AstraeaEvent::*;
        let mut f = RecoveryFsm::airborne(false, true);
        f.step(3.00, 3.20, -9.0, 9.0, 0.50, 0.80, 10.0);
        assert_eq!(f.count(ApogeeDrogue), 0, "the seeded apogee must not be re-emitted");
        assert_eq!(f.count(MainDeploy), 1, "a seeded apogee still permits the main event");
        assert!(f.time(MainDeploy) < 3.0);
    }

    #[test]
    fn recovery_sequence_main_cannot_deploy_before_apogee() {
        use AstraeaEvent::*;
        let mut f = RecoveryFsm::airborne(false, false);
        f.step(3.00, 3.20, -4.0, 2.0, 0.50, 0.80, 10.0); // descending 10 m crossing
        assert_eq!(f.count(MainDeploy), 0, "main cannot deploy before the apogee/drogue event");
        assert_eq!(f.count(ApogeeDrogue), 0);
    }

    #[test]
    fn select_next_candidate_refined_order() {
        use AstraeaEvent::*;
        assert_eq!(select_next_candidate(&[RailExit, MotorBurnout], &[0.5, 0.3]), 1);
        assert_eq!(select_next_candidate(&[RailExit, MotorBurnout], &[0.2, 0.3]), 0);
        assert_eq!(select_next_candidate(&[ApogeeDrogue, RailExit], &[0.4, 0.3]), 1);
        assert_eq!(select_next_candidate(&[ApogeeDrogue, MainDeploy], &[0.4, 0.4]), 0);
        assert_eq!(select_next_candidate(&[ApogeeDrogue, MotorBurnout], &[1.0, 1.0]), 1);
        assert_eq!(
            select_next_candidate(&[ApogeeDrogue, MainDeploy], &[6.19, f64::INFINITY]),
            0
        );
    }

    #[test]
    fn crossed_at_root_and_prereqs() {
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let above = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 300.0 },
            v: Vec3 { x: 0.0, y: 0.0, z: -5.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let below = RigidState { r: Vec3 { x: 0.0, y: 0.0, z: 200.0 }, ..above };
        assert!(!event_crossed_at_root(&AstraeaEvent::MainDeploy, &above, &rail, 1.0, 250.0));
        assert!(event_crossed_at_root(&AstraeaEvent::MainDeploy, &below, &rail, 1.0, 250.0));
        assert!(event_crossed_at_root(&AstraeaEvent::ApogeeDrogue, &above, &rail, 1.0, 250.0));
        let climbing = RigidState { v: Vec3 { x: 0.0, y: 0.0, z: 3.0 }, ..above };
        assert!(!event_crossed_at_root(&AstraeaEvent::ApogeeDrogue, &climbing, &rail, 1.0, 250.0));
        let b = EventState::newton();
        assert!(selected_prereqs_met(&AstraeaEvent::RailExit, &b));
        assert!(!selected_prereqs_met(&AstraeaEvent::ApogeeDrogue, &b));
        assert!(!selected_prereqs_met(&AstraeaEvent::Touchdown, &b));
    }

    #[test]
    fn clamp_base_contact_projects_penetration() {
        let rail = Vec3 { x: 0.0, y: 0.0, z: 1.0 };
        let mut pos = Vec3 { x: 1.0, y: 2.0, z: -0.05 };
        let mut vel = Vec3 { x: 3.0, y: -1.0, z: -2.0 };
        clamp_rail_base_contact(&mut pos, &mut vel, &rail);
        assert_eq!(pos.z, 0.0);
        assert_eq!(pos.x, 1.0);
        assert_eq!(vel.z, 0.0);
        assert_eq!(vel.x, 3.0);
        let mut pos2 = Vec3 { x: 0.0, y: 0.0, z: 0.5 };
        let mut vel2 = Vec3 { x: 0.0, y: 0.0, z: 4.0 };
        clamp_rail_base_contact(&mut pos2, &mut vel2, &rail);
        assert_eq!(pos2.z, 0.5);
        assert_eq!(vel2.z, 4.0);
    }
}

#[cfg(test)]
mod signed_normal_tests {
    use super::*;

    fn sums(b: f64, jb: f64, f: f64, jf: f64) -> Vehicle {
        let mut v = estes_alpha_vehicle();
        v.cna_body = b; v.body_first_moment = jb;
        v.cna_fins = f; v.fin_first_moment = jf;
        v.body_abs_cna = b.abs(); v.fin_abs_cna = f.abs();
        v
    }

    #[test]
    fn zero_or_negative_group_retains_its_first_moment() {
        for (b, jb, expected_c, expected_j) in [(0.0, -2.0, 4.0, 10.0), (-2.0, -3.0, 2.0, 9.0)] {
            let v = sums(b, jb, 4.0, 12.0);
            let (c, cp, j) = normal_slope_at_mach(0.3, &v).unwrap();
            assert_eq!(c, expected_c); assert_eq!(j, expected_j);
            assert_eq!(cp, j / c);
            let mut shifted = v.clone();
            let x_ref = 0.7;
            shifted.body_first_moment -= x_ref * b;
            shifted.fin_first_moment -= x_ref * 4.0;
            let (_, cp_ref, j_ref) = normal_slope_at_mach(0.3, &shifted).unwrap();
            assert!((j_ref - (j - x_ref * c)).abs() < 1e-14);
            assert!((cp_ref - (cp - x_ref)).abs() < 1e-14);
        }
    }

    #[test]
    fn total_floor_cancellation_and_nonfinite_policies_precede_cp_division() {
        let floor = NORMAL_SLOPE_SUPPORT_FLOOR;
        assert!(normal_slope_at_mach(0.0, &sums(floor, floor, 0.0, 0.0)).is_ok());
        for c in [f64::from_bits(floor.to_bits() - 1), 0.0, -1.0] {
            assert!(normal_slope_at_mach(0.0, &sums(c, 1.0, 0.0, 0.0)).unwrap_err().contains("unsupported total"));
        }
        let mut v = sums(0.0, -2.0, 1.0, 3.0);
        // Relative bound is exactly 1 here; equality rejects. A smaller scale passes.
        v.body_abs_cna = 2.0f64.powi(46) - 1.0;
        assert!(normal_slope_at_mach(0.0, &v).is_err());
        v.body_abs_cna = 2.0f64.powi(45) - 1.0;
        assert!(normal_slope_at_mach(0.0, &v).is_ok());
        v.body_first_moment = f64::NAN;
        assert!(normal_slope_at_mach(0.0, &v).is_err());
        assert!(normal_slope_at_mach(0.0, &sums(floor, f64::MAX, 0.0, 0.0)).unwrap_err().contains("derived CP"));
        // A valid positive total at low Mach may leave support after fin degradation.
        let v = sums(-2.0, -1.0, 4.0, 12.0);
        assert!(normal_slope_at_mach(0.0, &v).is_ok());
        assert!(normal_slope_at_mach(4.0, &v).is_err());
    }

    #[test]
    fn actual_loads_preserve_pitch_yaw_signs_and_static_damping_decomposition() {
        let v = sums(-2.0, -0.2, 12.0, 5.0);
        let motor = estes_c6_motor();
        for sign in [-1.0, 1.0] {
            for pitch_plane in [true, false] {
                let lateral = sign * 10.0;
                let state = RigidState { r: Vec3::zero(),
                    v: Vec3 { x: if pitch_plane {0.0} else {lateral}, y:100.0, z:if pitch_plane {lateral} else {0.0} },
                    q: Quat {w:1.0,x:0.0,y:0.0,z:0.0}, w:Vec3 {x:0.2,y:0.3,z:-0.1} };
                let d = diagnose_flight_loads(3.0,&state,false,false,false,0.0,0.0,0.0,0.0,&v,&motor,1.0).unwrap();
                let force = if pitch_plane {d.aero_force_body.z} else {d.aero_force_body.x};
                assert!(force * sign < 0.0);
                let expected = if pitch_plane {-(d.cp-d.combined_cg)*force} else {(d.cp-d.combined_cg)*force};
                let got = if pitch_plane {d.static_moment_body.x} else {d.static_moment_body.z};
                assert!((got-expected).abs() < 1e-12);
                assert!((d.total_moment_body.x-d.static_moment_body.x-d.damping_moment_body.x).abs()<1e-12);
                assert!((d.total_moment_body.z-d.static_moment_body.z-d.damping_moment_body.z).abs()<1e-12);
            }
        }
    }

    #[test]
    fn undefined_normal_station_propagates_through_actual_integrator() {
        let v = sums(0.0, 1.0, 0.0, -1.0);
        let err = simulate_flight(&v, &estes_c6_motor(), &SixDofOptions::default()).unwrap_err();
        assert!(err.contains("unsupported total CNalpha"), "{err}");
    }
}

/// RMP09-C01 retains the synthetic cylinder contracts. Component cases also
/// check the body axis mapping, motor shift and dimensional rate law.
#[cfg(test)]
mod mechanics_invariant_tests {
    use super::*;

    fn triangle_motor() -> MotorSpec {
        let mut m = estes_c6_motor();
        m.burn_time = 2.0;
        m.total_mass = 0.03; m.dry_mass = 0.02; m.propellant_mass = 0.01;
        m.max_thrust = 10.0;
        m.thrust_curve = vec![ThrustPoint { time: 0.0, thrust: 0.0 },
            ThrustPoint { time: 1.0, thrust: 10.0 }, ThrustPoint { time: 2.0, thrust: 0.0 }];
        validate_motor_spec(&m).unwrap();
        m
    }

    fn at(t: f64, vehicle: &Vehicle, motor: &MotorSpec) -> StageMechanics {
        let st = RigidState { r: Vec3::zero(), v: Vec3 { x: 0.0, y: 5.0, z: 0.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }, w: Vec3::zero() };
        stage_mechanics(t, &st, 0.0, 0.0, 0.0, vehicle, motor)
    }

    fn rel(a: f64, b: f64) -> f64 { (a - b).abs() / b.abs().max(1e-300) }

    #[test]
    fn component_tensor_and_rocketpy_motor_parallel_axis() {
        let (mut v, m) = (estes_alpha_vehicle(), triangle_motor());
        // RocketPy e1,e2 transverse and e3 roll. Use the Camões declared
        // airframe tensor with an isolated synthetic motor for the axis check.
        v.dry_mass = 22.8;
        v.dry_inertia_b = Some(Vec3 {
            x: 16.2,
            y: 0.066,
            z: 16.2,
        });
        let mech = at(2.0, &v, &m);
        let mr = m.dry_mass * m.diameter.powi(2) / 8.0;
        let mp = mr / 2.0 + m.dry_mass * m.length.powi(2) / 12.0;
        let separation = v.motor_aft_station_from_nose - m.length / 2.0 - v.cg_from_nose;
        let reduced_mass = m.dry_mass * v.dry_mass / (m.dry_mass + v.dry_mass);
        assert!(rel(mech.inertia_b.y, 0.066 + mr) < 1e-13);
        assert!(
            rel(
                mech.inertia_b.x,
                16.2 + mp + reduced_mass * separation.powi(2)
            ) < 1e-13
        );
        assert_eq!(mech.inertia_b.x, mech.inertia_b.z);
    }

    #[test]
    fn jet_damping_is_powered_transverse_only_and_finless_skin_opposes_roll() {
        let (v, m) = (estes_alpha_vehicle(), triangle_motor());
        let w = Vec3 {
            x: 1.0,
            y: -2.0,
            z: -3.0,
        };
        let mut mech = at(1.0, &v, &m);
        let jet = 0.01 * (v.motor_aft_station_from_nose - mech.cg_from_nose).powi(2);
        mech.airspeed = 0.0;
        let moment = recovered_rate_moment(&dimensional_rate_couple(&v, &mech, &w));
        assert!(rel(moment.x, -jet) < 1e-13);
        assert!(rel(moment.z, 3.0 * jet) < 1e-13);
        assert_eq!(moment.y, 0.0);
        let coast = at(2.0, &v, &m);
        assert_eq!(coast.jet_damping, 0.0);
        assert!(recovered_rate_moment(&dimensional_rate_couple(&v, &coast, &w)).y > 0.0);
    }

    #[test]
    fn alpha_linear_pitch_mode_and_roll_strip_scaling() {
        let mut v = estes_alpha_vehicle();
        v.damping.add(2.0, 0.07689, None);
        v.damping.add(
            v.cna_fins,
            0.4355970197602852,
            Some(crate::mass::trapezoid_radius_sq(
                0.070, 0.028, 0.051, 0.0124,
            )),
        );
        let mut mech = at(2.0, &v, &triangle_motor());
        mech.cg_from_nose = v.cg_from_nose;
        mech.density = 1.225;
        mech.airspeed = 50.0;
        let w = Vec3 {
            x: 1.0,
            y: 1.0,
            z: 1.0,
        };
        let rates = dimensional_rate_couple(&v, &mech, &w);
        let stiffness = 0.5
            * mech.density
            * mech.airspeed.powi(2)
            * v.ref_area()
            * (v.body_first_moment + v.fin_first_moment - (v.cna_body + v.cna_fins) * v.cg_from_nose);
        let inertia = 0.0011977922419799945;
        let natural = (stiffness / inertia).sqrt();
        let ratio = rates.pitch_damp / (2.0 * natural * inertia);
        assert!(rel(natural, 42.26464631912422) < 1e-12);
        assert!(rel(ratio, 0.08478237790077624) < 1e-12);
        assert!(rel(rates.roll_damp, 0.0009092766839482869) < 1e-12);
        mech.airspeed *= 2.0;
        let fast = dimensional_rate_couple(&v, &mech, &w);
        assert_eq!(fast.pitch_damp, 2.0 * rates.pitch_damp);
        assert_eq!(fast.roll_damp, 2.0 * rates.roll_damp);
    }

    #[test]
    fn depletion_limits_are_wet_then_dry_with_zero_rates_outside_the_burn() {
        let (v, m) = (estes_alpha_vehicle(), triangle_motor());
        for t in [-1.0, 0.0] {
            assert_eq!(at(t, &v, &m).mass, v.dry_mass + m.total_mass);
        }
        for t in [2.0, 2.5, 100.0] {
            let s = at(t, &v, &m);
            assert_eq!(s.mass, v.dry_mass + m.dry_mass);
            assert_eq!((s.inertia_dot_b.x, s.inertia_dot_b.y, s.inertia_dot_b.z), (0.0, 0.0, 0.0));
        }
        // Before ignition the motor delivers nothing: zero mass flow and rates.
        let s = at(-1.0, &v, &m);
        assert_eq!((s.inertia_dot_b.x, s.inertia_dot_b.y), (0.0, 0.0));
    }

    #[test]
    fn mass_inertia_and_cg_stay_physical_and_monotone_through_the_burn() {
        let (v, m) = (estes_alpha_vehicle(), triangle_motor());
        let x_mot = v.motor_aft_station_from_nose - m.length / 2.0;
        let (lo, hi) = (v.cg_from_nose.min(x_mot), v.cg_from_nose.max(x_mot));
        let mut previous = f64::INFINITY;
        for i in 0..=200 {
            let t = 2.0 * i as f64 / 200.0;
            let s = at(t, &v, &m);
            for value in [s.mass, s.inertia_b.x, s.inertia_b.y, s.inertia_b.z] {
                assert!(value.is_finite() && value > 0.0, "t={t}: {value}");
            }
            assert!(s.mass <= previous, "mass must not increase: t={t}");
            previous = s.mass;
            assert!(s.cg_from_nose >= lo && s.cg_from_nose <= hi, "t={t}: cg {} outside [{lo}, {hi}]", s.cg_from_nose);
            assert!(s.cg_from_nose > 0.0 && s.cg_from_nose < v.total_length);
            // Body frame {pitch, roll, yaw}: axisymmetric pitch == yaw (so the
            // x/z slot labels are physically indistinguishable); a slender body
            // rolls far more easily than it pitches.
            assert_eq!(s.inertia_b.x, s.inertia_b.z);
            assert!(s.inertia_b.y < s.inertia_b.x);
        }
    }

    #[test]
    fn pitch_inertia_obeys_the_parallel_axis_theorem_about_the_nose() {
        let (v, m) = (estes_alpha_vehicle(), triangle_motor());
        let x_mot = v.motor_aft_station_from_nose - m.length / 2.0;
        let (r_m, r_b) = (m.diameter / 2.0, v.ref_diameter / 2.0);
        for t in [0.0, 0.3, 1.0, 1.7, 2.0] {
            let s = at(t, &v, &m);
            let m_mot = s.mass - v.dry_mass;
            // Independent route: about the nose, then shift to the combined CG.
            let i_dry_c = v.dry_mass * (3.0 * r_b * r_b + v.total_length * v.total_length) / 12.0;
            let i_mot_c = m_mot * (3.0 * r_m * r_m + m.length * m.length) / 12.0;
            let i_nose = i_dry_c + v.dry_mass * v.cg_from_nose * v.cg_from_nose + i_mot_c + m_mot * x_mot * x_mot;
            let x_c = (v.dry_mass * v.cg_from_nose + m_mot * x_mot) / s.mass;
            assert!(rel(s.inertia_b.x, i_nose - s.mass * x_c * x_c) < 1e-10, "t={t}");
            assert!(rel(s.cg_from_nose, x_c) < 1e-14, "t={t}");
            let i_roll = 0.5 * v.dry_mass * r_b * r_b + 0.5 * m_mot * r_m * r_m;
            assert!(rel(s.inertia_b.y, i_roll) < 1e-14, "t={t}");
        }
    }

    #[test]
    fn reported_inertia_rates_match_finite_differences_of_the_inertia() {
        let (v, m) = (estes_alpha_vehicle(), triangle_motor());
        let h = 1e-6;
        // Interior points away from the thrust-curve knots (0, 1, 2 s).
        for t in [0.25, 0.6, 1.4, 1.8] {
            let (a, b, s) = (at(t - h, &v, &m), at(t + h, &v, &m), at(t, &v, &m));
            let d_pitch = (b.inertia_b.x - a.inertia_b.x) / (2.0 * h);
            let d_roll = (b.inertia_b.y - a.inertia_b.y) / (2.0 * h);
            let d_mass = (b.mass - a.mass) / (2.0 * h);
            assert!(rel(s.inertia_dot_b.x, d_pitch) < 1e-5, "t={t}: {} vs {d_pitch}", s.inertia_dot_b.x);
            assert!(rel(s.inertia_dot_b.y, d_roll) < 1e-5, "t={t}: {} vs {d_roll}", s.inertia_dot_b.y);
            assert_eq!(s.inertia_dot_b.x, s.inertia_dot_b.z);
            assert!(rel(motor_mass_flow_at(&m, t), d_mass) < 1e-5 && motor_mass_flow_at(&m, t) < 0.0, "t={t}");
        }
    }

    #[test]
    fn body_mass_properties_do_not_depend_on_attitude() {
        let (v, m) = (estes_alpha_vehicle(), triangle_motor());
        let n = (0.9f64 * 0.9 + 0.3 * 0.3 + 0.2 * 0.2 + 0.1 * 0.1).sqrt();
        let tilted = RigidState { r: Vec3::zero(), v: Vec3 { x: 1.0, y: 5.0, z: -2.0 },
            q: Quat { w: 0.9 / n, x: 0.3 / n, y: 0.2 / n, z: 0.1 / n }, w: Vec3 { x: 0.4, y: -0.2, z: 0.1 } };
        for t in [0.0, 0.7, 1.5, 2.0] {
            let (a, b) = (at(t, &v, &m), stage_mechanics(t, &tilted, 0.0, 0.0, 0.0, &v, &m));
            assert_eq!((a.mass, a.cg_from_nose), (b.mass, b.cg_from_nose));
            assert_eq!((a.inertia_b.x, a.inertia_b.y, a.inertia_b.z), (b.inertia_b.x, b.inertia_b.y, b.inertia_b.z));
            assert_eq!((a.inertia_dot_b.x, a.inertia_dot_b.y, a.inertia_dot_b.z), (b.inertia_dot_b.x, b.inertia_dot_b.y, b.inertia_dot_b.z));
        }
    }

    #[test]
    fn a_motor_outside_the_carrier_is_refused_not_clamped() {
        let (mut v, m) = (estes_alpha_vehicle(), triangle_motor());
        v.motor_aft_station_from_nose = m.length * 0.5;
        let Err(err) = std::panic::catch_unwind(|| at(0.0, &v, &m)) else { panic!("a motor outside the vehicle must be refused") };
        let text = err.downcast_ref::<String>().cloned().unwrap_or_default();
        assert!(text.contains("lies outside the vehicle"), "{text}");
    }
}

/// Presentation Euler convention (`attitude-euler/1.0.0`): `R_NB = Rz(yaw) *
/// Rx(pitch) * Ry(roll)`. These tests exercise the corrected formulas at full
/// precision, independent of the 0.1 deg display rounding.
#[cfg(test)]
mod attitude_presentation_tests {
    use super::*;

    fn quat_mul(a: &Quat, b: &Quat) -> Quat {
        Quat {
            w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
            x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
            y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
            z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
        }
    }

    fn axis_angle(axis: Vec3, deg: f64) -> Quat {
        let half = deg * PI / 360.0;
        let s = half.sin();
        Quat { w: half.cos(), x: axis.x * s, y: axis.y * s, z: axis.z * s }
    }

    /// `q = qz(yaw) * qx(pitch) * qy(roll)`, matching `R = Rz * Rx * Ry`.
    fn compose(pitch_deg: f64, roll_deg: f64, yaw_deg: f64) -> Quat {
        let qx = axis_angle(Vec3 { x: 1.0, y: 0.0, z: 0.0 }, pitch_deg);
        let qy = axis_angle(Vec3 { x: 0.0, y: 1.0, z: 0.0 }, roll_deg);
        let qz = axis_angle(Vec3 { x: 0.0, y: 0.0, z: 1.0 }, yaw_deg);
        quat_mul(&qz, &quat_mul(&qx, &qy))
    }

    fn axis_matrix(axis: usize, deg: f64) -> [[f64; 3]; 3] {
        let a = deg * PI / 180.0;
        let (c, s) = (a.cos(), a.sin());
        match axis {
            0 => [[1.0, 0.0, 0.0], [0.0, c, -s], [0.0, s, c]],
            1 => [[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]],
            _ => [[c, -s, 0.0], [s, c, 0.0], [0.0, 0.0, 1.0]],
        }
    }

    fn mat_mul(a: [[f64; 3]; 3], b: [[f64; 3]; 3]) -> [[f64; 3]; 3] {
        let mut out = [[0.0; 3]; 3];
        for i in 0..3 {
            for j in 0..3 {
                out[i][j] = (0..3).map(|k| a[i][k] * b[k][j]).sum();
            }
        }
        out
    }

    fn recompose(pitch_deg: f64, roll_deg: f64, yaw_deg: f64) -> [[f64; 3]; 3] {
        mat_mul(axis_matrix(2, yaw_deg), mat_mul(axis_matrix(0, pitch_deg), axis_matrix(1, roll_deg)))
    }

    fn matrix_gap(a: [[f64; 3]; 3], b: [[f64; 3]; 3]) -> f64 {
        let mut m = 0.0f64;
        for i in 0..3 { for j in 0..3 { m = m.max((a[i][j] - b[i][j]).abs()); } }
        m
    }

    fn angle_gap(got: f64, want: f64) -> f64 {
        (((got - want + 180.0).rem_euclid(360.0)) - 180.0).abs()
    }

    fn assert_angles(q: &Quat, pitch: f64, roll: f64, yaw: f64, tol_deg: f64) {
        let got = quaternion_to_euler_deg(q);
        assert!(angle_gap(got.0, pitch) <= tol_deg, "pitch {} vs {pitch}", got.0);
        assert!(angle_gap(got.1, roll) <= tol_deg, "roll {} vs {roll}", got.1);
        assert!(angle_gap(got.2, yaw) <= tol_deg, "yaw {} vs {yaw}", got.2);
    }

    #[test]
    fn composed_attitudes_recover_at_full_precision() {
        // All three axes non-degenerate: the shipped sign-swapped forms fail by
        // degrees here; the corrected forms are exact to roundoff.
        for (pitch, roll, yaw) in [
            (23.4, -37.2, 41.5),
            (17.19, 11.46, 28.65),
            (60.0, 5.0, -120.0),
            (-45.0, 80.0, 15.0),
            (5.0, -170.0, 179.0),
        ] {
            let q = compose(pitch, roll, yaw);
            assert_angles(&q, pitch, roll, yaw, 1e-9);
            assert!(matrix_gap(recompose(pitch, roll, yaw), quaternion_to_matrix(&q)) <= 1e-12);
        }
    }

    #[test]
    fn pure_axis_attitudes_stay_unmixed() {
        for d in [0.0, 10.0, 45.0, 89.0] {
            assert_angles(&compose(d, 0.0, 0.0), d, 0.0, 0.0, 1e-9);
        }
        for d in [10.0, 89.0, 91.0, 135.0, 179.0, -100.0] {
            assert_angles(&compose(0.0, d, 0.0), 0.0, d, 0.0, 1e-9);
        }
        for d in [10.0, 89.0, 179.0, -100.0] {
            assert_angles(&compose(0.0, 0.0, d), 0.0, 0.0, d, 1e-9);
        }
    }

    /// The sim's only commanded attitude: the initial body +Y is the rail
    /// vector, so the display must read pitch = rail elevation and
    /// yaw = -rail azimuth (positive yaw turns North toward West about +Z).
    fn rail_initial_q(elevation_deg: f64, azimuth_deg: f64) -> Quat {
        let el = elevation_deg * PI / 180.0;
        let az = azimuth_deg * PI / 180.0;
        let rail = Vec3 { x: el.cos() * az.sin(), y: el.cos() * az.cos(), z: el.sin() };
        let dot_y = rail.y;
        if dot_y >= 0.9999 { return Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }; }
        let (rx, rz) = (rail.z, -rail.x);
        let len = (rx * rx + rz * rz).sqrt();
        if len <= 1e-6 { return Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 }; }
        let angle = dot_y.max(-1.0).min(1.0).acos();
        let sh = (angle / 2.0).sin();
        Quat { w: (angle / 2.0).cos(), x: rx / len * sh, y: 0.0, z: rz / len * sh }
    }

    #[test]
    fn rail_attitude_reads_elevation_and_minus_azimuth() {
        for el in [70.0, 85.0, 89.0] {
            for az in [-135.0, -30.0, 0.0, 45.0, 179.0] {
                let q = rail_initial_q(el, az);
                let got = quaternion_to_euler_deg(&q);
                // pitch/yaw are the analytic rail invariants; roll is the
                // minimal-rotation twist and is checked by recomposition plus
                // the rounded end-to-end sample below.
                assert!(angle_gap(got.0, el) <= 1e-9, "pitch {} vs {el}", got.0);
                assert!(angle_gap(got.2, -az) <= 1e-9, "yaw {} vs {}", got.2, -az);
                assert!(matrix_gap(recompose(got.0, got.1, got.2), quaternion_to_matrix(&q)) <= 1e-9);
            }
        }
        // The real consumer path: the first display sample is the initial
        // attitude, rounded as the wire carries it.
        let mut options = SixDofOptions::default();
        options.rail_elevation_deg = Some(85.0);
        options.rail_azimuth_deg = Some(30.0);
        options.wind_speed_surface = Some(0.0);
        options.record_telemetry = true;
        let run = simulate_flight(&estes_alpha_vehicle(), &estes_c6_motor(), &options).expect("flight");
        let first = run.telemetry.first().expect("first display sample");
        assert_eq!((first.pitch_deg, first.roll_deg, first.yaw_deg), (85.0, 27.6, -30.0));
    }

    #[test]
    fn quaternion_and_negative_quaternion_agree() {
        for (pitch, roll, yaw) in [(23.4, -37.2, 41.5), (0.0, 90.0, 0.0), (-10.0, 0.0, 170.0)] {
            let q = compose(pitch, roll, yaw);
            let nq = Quat { w: -q.w, x: -q.x, y: -q.y, z: -q.z };
            assert_eq!(quaternion_to_euler_deg(&q), quaternion_to_euler_deg(&nq));
        }
    }

    #[test]
    fn gimbal_lock_gauge_reconstructs_the_attitude() {
        for sign in [1.0, -1.0] {
            for (roll, yaw) in [(0.0, 0.0), (30.0, 40.0), (-70.0, 160.0), (120.0, -45.0)] {
                let q = compose(sign * 90.0, roll, yaw);
                let (pitch, r, y) = quaternion_to_euler_deg(&q);
                // Documented gauge: pitch snapped to +/-90, roll pinned to 0,
                // yaw carries the combined z-rotation (yaw + roll at +90,
                // yaw - roll at -90). The pair is a gauge, not a physical
                // roll/yaw split; the triple still reconstructs R.
                assert_eq!(pitch, sign * 90.0);
                assert_eq!(r, 0.0);
                let expected = if sign > 0.0 { yaw + roll } else { yaw - roll };
                assert!(angle_gap(y, expected) <= 1e-9, "yaw {y} vs {expected}");
                assert!(matrix_gap(recompose(pitch, r, y), quaternion_to_matrix(&q)) <= 1e-9);
            }
        }
        // Just outside the gauge band the ordinary formulas are used and the
        // split is resolved (no snap).
        let q = compose(89.99, 30.0, 40.0);
        assert_angles(&q, 89.99, 30.0, 40.0, 1e-9);
    }

    #[test]
    fn random_full_range_attitudes_recompose() {
        let mut state: u64 = 0x9e37_79b9_7f4a_7c15;
        let mut next = || {
            state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((state >> 11) as f64) / ((1u64 << 53) as f64)
        };
        let mut checked = 0;
        while checked < 500 {
            let pitch = next() * 358.0 - 179.0;
            let roll = next() * 358.0 - 179.0;
            let yaw = next() * 358.0 - 179.0;
            let q = compose(pitch, roll, yaw);
            let (w, x, y, z) = (q.w, q.x, q.y, q.z);
            let cos_pair = (2.0 * (w * y - z * x)).hypot(1.0 - 2.0 * (x * x + y * y));
            assert!(cos_pair.is_finite());
            if cos_pair <= 1e-6 {
                // Near-lock split conditioning is documented and covered by
                // the gauge/lock test; this test covers the resolved domain.
                continue;
            }
            checked += 1;
            let got = quaternion_to_euler_deg(&q);
            assert!(matrix_gap(recompose(got.0, got.1, got.2), quaternion_to_matrix(&q)) <= 1e-9);
            assert!(got.0.abs() <= 90.0 + 1e-12);
            assert!(got.1 > -180.0 - 1e-9 && got.1 <= 180.0 + 1e-9);
            assert!(got.2 > -180.0 - 1e-9 && got.2 <= 180.0 + 1e-9);
        }
    }

    #[test]
    fn clamp_guards_roundoff_and_non_unit_input_stays_finite() {
        // Unit pitch 90 returns exactly 90 (the asin argument is 1).
        let (pitch, _, _) = quaternion_to_euler_deg(&compose(90.0, 0.0, 0.0));
        assert_eq!(pitch, 90.0);
        // A marginal overshoot only clamps the asin argument; it cannot turn a
        // real sub-vertical pitch into 90 (gauge band is ~5.7e-7 deg).
        let (pitch, _, _) = quaternion_to_euler_deg(&compose(89.999, 0.0, 0.0));
        assert!((pitch - 89.999).abs() <= 1e-9);
        // Non-unit input is not part of the contract, but the guard must not
        // produce NaN/infinity.
        let q = compose(89.9999999, 0.0, 0.0);
        let scaled = Quat { w: q.w * (1.0 + 1e-9), x: q.x * (1.0 + 1e-9), y: q.y, z: q.z };
        let got = quaternion_to_euler_deg(&scaled);
        assert!(got.0.is_finite() && got.1.is_finite() && got.2.is_finite());
    }
}

#[cfg(test)]
mod published_normal_tests {
    use super::*;

    fn fixture(boattail_lift: BoattailLift) -> Vehicle {
        let mut v = estes_alpha_vehicle();
        v.cna_body = 1.2;
        v.body_first_moment = 1.2 * 1.0;
        v.body_abs_cna = 2.0;
        v.cna_fins = 7.0;
        v.fin_first_moment = 7.0 * 3.5;
        v.fin_abs_cna = 7.0;
        v.supersonic_normal = Some(SupersonicNormal {
            fin_sets: vec![FinNormalSet {
                cna_per_rad: 7.0,
                cp_station_m: 3.5,
                aspect_ratio: 1.5,
                leading_edge_cos: 0.8,
            }],
            body_positive_cna: 2.0,
            body_positive_moment: 2.0 * 0.8,
            body_positive_abs_cna: 2.0,
            body_attached_cna: 1.2,
            body_attached_moment: 1.2 * -2.0,
            body_attached_abs_cna: 2.0,
            boattail_lift,
        });
        v
    }

    fn legacy(vehicle: &Vehicle) -> Vehicle {
        let mut v = vehicle.clone();
        v.supersonic_normal = None;
        v
    }

    #[test]
    fn subsonic_domain_is_bit_identical_to_the_legacy_expression() {
        let new = fixture(BoattailLift::Suppressed);
        let old = legacy(&new);
        for k in 0..=80 {
            let mach = k as f64 * 0.01;
            let (c_new, cp_new, j_new) = flight_normal_at_mach(mach, &new).unwrap();
            let (c_old, cp_old, j_old) = flight_normal_at_mach(mach, &old).unwrap();
            assert_eq!(c_new.to_bits(), c_old.to_bits(), "cna at M{mach}");
            assert_eq!(cp_new.to_bits(), cp_old.to_bits(), "cp at M{mach}");
            assert_eq!(j_new.to_bits(), j_old.to_bits(), "moment at M{mach}");
        }
    }

    #[test]
    fn value_is_continuous_at_both_blend_boundaries() {
        let v = fixture(BoattailLift::Suppressed);
        for boundary in [NORMAL_LEGACY_FULL_MACH, NORMAL_SUPERSONIC_FULL_MACH] {
            let d = 1e-9;
            let (c0, cp0, j0) = flight_normal_at_mach(boundary - d, &v).unwrap();
            let (c1, cp1, j1) = flight_normal_at_mach(boundary + d, &v).unwrap();
            // Value continuity only; with a C1 join the difference scales
            // with the step and the one-sided slope, so this is a bound, not
            // a bit-equality claim.
            assert!((c1 - c0).abs() < 1e-5, "cna jump at {boundary}: {} {}", c0, c1);
            assert!((cp1 - cp0).abs() < 1e-6, "cp jump at {boundary}: {} {}", cp0, cp1);
            assert!((j1 - j0).abs() < 1e-4, "moment jump at {boundary}");
        }
    }

    #[test]
    fn blend_is_c1_at_both_joins() {
        let v = fixture(BoattailLift::Suppressed);
        for boundary in [NORMAL_LEGACY_FULL_MACH, NORMAL_SUPERSONIC_FULL_MACH] {
            let h = 1e-6;
            let f = |m: f64| flight_normal_at_mach(m, &v).unwrap();
            let (c0, cp0, j0) = f(boundary);
            let (cm, cpm, jm) = f(boundary - h);
            let (c1, cp1, j1) = f(boundary + h);
            let dl_c = (c0 - cm) / h;
            let dr_c = (c1 - c0) / h;
            let dl_cp = (cp0 - cpm) / h;
            let dr_cp = (cp1 - cp0) / h;
            let dl_j = (j0 - jm) / h;
            let dr_j = (j1 - j0) / h;
            // At 0.8 both analytic derivatives are zero; the finite
            // difference carries O(h) curvature truncation, so use absolute
            // bounds. At 1.2 the exterior slope is nonzero; use a relative
            // bound (a genuine kink is order 1, not 1e-2).
            let at_left_join = (boundary - NORMAL_LEGACY_FULL_MACH).abs() < 1e-12;
            let (c_tol, cp_tol, j_tol, rel) = if at_left_join {
                (1e-2, 1e-3, 1e-2, false)
            } else {
                (1e-2, 1e-3, 1e-2, true)
            };
            let c_bound = if rel { c_tol * dr_c.abs().max(1.0) } else { c_tol };
            let cp_bound = if rel { cp_tol * dr_cp.abs().max(1e-3) } else { cp_tol };
            let j_bound = if rel { j_tol * dr_j.abs().max(1.0) } else { j_tol };
            assert!(
                (dl_c - dr_c).abs() <= c_bound,
                "dC/dM kink at {boundary}: {dl_c} vs {dr_c}"
            );
            assert!(
                (dl_cp - dr_cp).abs() <= cp_bound,
                "dCP/dM kink at {boundary}: {dl_cp} vs {dr_cp}"
            );
            assert!(
                (dl_j - dr_j).abs() <= j_bound,
                "dJ/dM kink at {boundary}: {dl_j} vs {dr_j}"
            );
        }
    }

    #[test]
    fn swept_sonic_endpoint_stays_finite() {
        // cos = 1/1.2 makes Mn = 1 exactly at the blend's right join, where
        // the exterior law has a square-root cusp. The documented one-sided
        // secant must keep the blend finite and deterministic.
        let mut v = fixture(BoattailLift::Suppressed);
        if let Some(p) = v.supersonic_normal.as_mut() {
            p.fin_sets[0].leading_edge_cos = 1.0 / NORMAL_SUPERSONIC_FULL_MACH;
        }
        let slope = crate::aero::published_fin_lift_slope_ratio_derivative(
            NORMAL_SUPERSONIC_FULL_MACH,
            1.5,
            1.0 / NORMAL_SUPERSONIC_FULL_MACH,
        );
        assert!(slope.is_finite(), "cusp slope {slope}");
        for m in [1.19, 1.2, 1.21] {
            let (c, cp, j) = flight_normal_at_mach(m, &v).unwrap();
            assert!(c.is_finite() && cp.is_finite() && j.is_finite(), "M{m}");
        }
    }

    #[test]
    fn blend_endpoints_match_the_supersonic_groups_at_one_point_two() {
        let v = fixture(BoattailLift::Suppressed);
        let (c12, cp12, _) = flight_normal_at_mach(NORMAL_SUPERSONIC_FULL_MACH, &v).unwrap();
        let r12 = crate::aero::published_fin_lift_slope_ratio(1.2, 1.5, 0.8);
        let expected_c = 2.0 + 7.0 * r12;
        let expected_cp = (2.0 * 0.8 + 7.0 * r12 * 3.5) / expected_c;
        assert!((c12 - expected_c).abs() < 1e-12);
        assert!((cp12 - expected_cp).abs() < 1e-12);
    }

    #[test]
    fn published_fin_ratio_has_the_theory_limits() {
        // Infinite aspect ratio recovers Ackeret 4/beta over the incompressible
        // slope 2*pi; finite span reduces it.
        let m: f64 = 3.0;
        let beta = (m * m - 1.0).sqrt();
        let two_d = 4.0 / beta / (2.0 * std::f64::consts::PI);
        let wide = crate::aero::published_fin_lift_slope_ratio(m, 1.0e9, 1.0);
        assert!((wide - two_d).abs() < 1e-9, "{wide} vs {two_d}");
        let finite = crate::aero::published_fin_lift_slope_ratio(m, 1.5, 1.0);
        // The finite-span incompressible slope is lower, so the *ratio* is
        // higher than the 2D Ackeret/thin-airfoil ratio while the absolute
        // finite-span slope stays below the 2D Ackeret slope.
        assert!(finite > two_d && finite < 1.0);
        let finite_slope = 4.0 / (beta + 4.0 / (std::f64::consts::PI * 1.5));
        assert!(finite_slope < 4.0 / beta);
        // Both branches meet at pi*AR at Mn=1: ratio = 2 for AR=2.
        let at_sonic = crate::aero::published_fin_lift_slope_ratio(1.0, 2.0, 1.0);
        assert!((at_sonic - 2.0).abs() < 1e-12, "{at_sonic}");
        // Sweep lowers the normal Mach, so a swept fin keeps more slope.
        let swept = crate::aero::published_fin_lift_slope_ratio(2.0, 1.5, 0.5);
        let unswept = crate::aero::published_fin_lift_slope_ratio(2.0, 1.5, 1.0);
        assert!(swept > unswept);
    }

    #[test]
    fn boattail_parameter_is_the_only_difference_between_the_two_arms() {
        let suppressed = fixture(BoattailLift::Suppressed);
        let attached = fixture(BoattailLift::Attached);
        for mach in [1.25, 2.0, 3.5] {
            let (cs, cps, _) = flight_normal_at_mach(mach, &suppressed).unwrap();
            let (ca, cpa, _) = flight_normal_at_mach(mach, &attached).unwrap();
            assert!(ca < cs, "attached body term must reduce total CNalpha");
            assert!(cpa < cps, "attached body term must move CP forward");
        }
        // Below the blend the parameter is unobservable (legacy branch).
        assert_eq!(
            flight_normal_at_mach(0.7, &suppressed).unwrap(),
            flight_normal_at_mach(0.7, &attached).unwrap()
        );
    }

    #[test]
    fn unsupported_or_nonfinite_parameters_fail_closed() {
        let mut v = fixture(BoattailLift::Suppressed);
        v.supersonic_normal.as_mut().unwrap().body_positive_cna = f64::NAN;
        assert!(flight_normal_at_mach(2.0, &v).unwrap_err().contains("published supersonic parameters"));
        // Legacy domain is unaffected by the bad parameter.
        assert!(flight_normal_at_mach(0.5, &v).is_ok());
    }
}

#[cfg(test)]
mod wind_profile_tests {
    use super::*;

    fn opts() -> SixDofOptions {
        SixDofOptions {
            rail_length: Some(1.0),
            rail_elevation_deg: Some(90.0),
            rail_azimuth_deg: Some(0.0),
            wind_speed_surface: Some(0.0),
            wind_azimuth_deg: Some(90.0),
            main_deploy_altitude_agl: Some(100.0),
            ..Default::default()
        }
    }

    #[test]
    fn profile_interpolates_vector_components_and_holds_ends() {
        // From the west (270) at 0 m -> air moves east; from the south (180) at 1000 m -> air moves north.
        let p = WindProfile::new(&[[0.0, 10.0, 270.0], [1000.0, 10.0, 180.0]], 1.0).unwrap();
        let lo = p.wind_at(-50.0);
        assert!((lo.x - 10.0).abs() < 1e-9 && lo.y.abs() < 1e-9);
        let mid = p.wind_at(500.0);
        assert!((mid.x - 5.0).abs() < 1e-9 && (mid.y - 5.0).abs() < 1e-9);
        let hi = p.wind_at(5000.0);
        assert!(hi.x.abs() < 1e-9 && (hi.y - 10.0).abs() < 1e-9);
        let scaled = WindProfile::new(&[[0.0, 10.0, 270.0]], 0.5).unwrap();
        assert!((scaled.wind_at(10.0).x - 5.0).abs() < 1e-9);
    }

    #[test]
    fn profile_refuses_malformed_layers() {
        assert!(WindProfile::new(&[], 1.0).is_err());
        assert!(WindProfile::new(&[[0.0, -1.0, 0.0]], 1.0).is_err());
        assert!(WindProfile::new(&[[0.0, 1.0, 0.0], [0.0, 1.0, 0.0]], 1.0).is_err());
        assert!(WindProfile::new(&[[f64::NAN, 1.0, 0.0]], 1.0).is_err());
        let mut o = opts();
        o.wind_table = Some(vec![[100.0, 1.0, 0.0], [50.0, 1.0, 0.0]]);
        assert!(simulate_flight(&estes_alpha_vehicle(), &estes_c6_motor(), &o).is_err());
    }

    #[test]
    fn absent_table_is_bit_identical_and_upper_wind_moves_the_landing() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let base = simulate_flight(&v, &m, &opts()).unwrap();
        let again = simulate_flight(&v, &m, &SixDofOptions { wind_table: None, ..opts() }).unwrap();
        assert_eq!(base.landing_position.x.to_bits(), again.landing_position.x.to_bits());
        // Calm at the pad, 8 m/s from the west aloft: the landing moves east.
        let mut o = opts();
        o.wind_table = Some(vec![[0.0, 0.0, 270.0], [30.0, 8.0, 270.0], [3000.0, 8.0, 270.0]]);
        let aloft = simulate_flight(&v, &m, &o).unwrap();
        assert!(aloft.landing_position.x > base.landing_position.x + 5.0, "east drift {} vs {}", aloft.landing_position.x, base.landing_position.x);
        // An all-calm table matches the zero-surface-wind flight closely.
        o.wind_table = Some(vec![[0.0, 0.0, 0.0]]);
        let calm = simulate_flight(&v, &m, &o).unwrap();
        assert!((calm.apogee_altitude - base.apogee_altitude).abs() < 1e-6);
    }

    #[test]
    fn drogue_deploy_delay_zero_is_bit_identical_and_positive_delay_defers_drogue() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let mut o = opts();
        o.wind_speed_surface = Some(6.0);
        o.wind_azimuth_deg = Some(270.0);
        o.main_deploy_altitude_agl = Some(40.0);
        let absent = simulate_flight(&v, &m, &o).unwrap();
        let zero = simulate_flight(&v, &m, &SixDofOptions { drogue_deploy_delay_s: Some(0.0), ..o.clone() }).unwrap();
        assert_eq!(absent.apogee_altitude.to_bits(), zero.apogee_altitude.to_bits());
        assert_eq!(absent.apogee_time.to_bits(), zero.apogee_time.to_bits());
        assert_eq!(absent.landing_position.x.to_bits(), zero.landing_position.x.to_bits());
        assert_eq!(absent.landing_position.y.to_bits(), zero.landing_position.y.to_bits());

        let delayed = simulate_flight(&v, &m, &SixDofOptions { drogue_deploy_delay_s: Some(1.2), ..o.clone() }).unwrap();
        let drogue_zero = absent.events.iter().find(|e| e.name == "Apogee & Drogue Deployment").expect("undelayed drogue event");
        let drogue_delayed = delayed.events.iter().find(|e| e.name == "Apogee & Drogue Deployment").expect("delayed drogue event");
        assert!((delayed.apogee_altitude - absent.apogee_altitude).abs() < 1e-9, "apogee unaffected by post-apogee delay");
        assert!((drogue_delayed.time - (drogue_zero.time + 1.2)).abs() < 1e-6, "drogue time {} vs expected {}", drogue_delayed.time, drogue_zero.time + 1.2);
        assert!(drogue_delayed.altitude < drogue_zero.altitude - 1.0, "delayed drogue deploys lower ({} vs {})", drogue_delayed.altitude, drogue_zero.altitude);
        assert!((delayed.landing_position.x - absent.landing_position.x).abs() > 0.5, "delayed drogue alters wind drift");

        // Negative or non-finite delay is refused fail-closed.
        assert!(simulate_flight(&v, &m, &SixDofOptions { drogue_deploy_delay_s: Some(-0.5), ..o.clone() }).is_err());
        assert!(simulate_flight(&v, &m, &SixDofOptions { drogue_deploy_delay_s: Some(f64::NAN), ..o }).is_err());
    }

    #[test]
    fn mach6_drag_table_interpolates_above_mach4_and_matches_legacy_below_mach4_bit_for_bit() {
        let mut v25 = estes_alpha_vehicle();
        let mut v37 = v25.clone();
        v37.aero_powered_cd = (0..DRAG_TABLE_STATIONS).map(|i| 0.50 - 0.005 * i as f64).collect();
        v37.aero_coasting_cd = (0..DRAG_TABLE_STATIONS).map(|i| 0.60 - 0.005 * i as f64).collect();
        v25.aero_powered_cd = v37.aero_powered_cd[..25].to_vec();
        v25.aero_coasting_cd = v37.aero_coasting_cd[..25].to_vec();

        // Exact bit-for-bit identity for every M <= 4.0 lookup.
        for m in [0.0, 0.15, 0.5, 1.0, 1.83, 2.75, 3.99, 4.0] {
            assert_eq!(
                aero_at_mach(m, true, &v37).to_bits(),
                aero_at_mach(m, true, &v25).to_bits(),
                "powered M={m}"
            );
            assert_eq!(
                aero_at_mach(m, false, &v37).to_bits(),
                aero_at_mach(m, false, &v25).to_bits(),
                "coasting M={m}"
            );
        }

        // Above Mach 4.0, 37-station table continues interpolating smoothly to Mach 6.0.
        let cd_4 = aero_at_mach(4.0, false, &v37);
        let cd_5 = aero_at_mach(5.0, false, &v37);
        let cd_6 = aero_at_mach(6.0, false, &v37);
        assert!((cd_5 - (0.60 - 0.005 * 30.0)).abs() < 1e-12, "M=5.0: {cd_5}");
        assert!((cd_6 - (0.60 - 0.005 * 36.0)).abs() < 1e-12, "M=6.0: {cd_6}");
        assert!(cd_5 < cd_4 && cd_6 < cd_5);
        assert_eq!(aero_at_mach(7.0, false, &v37), cd_6);
    }

    #[test]
    fn six_dof_loads_accept_mach5_and_86km_us76_fallback_while_preserving_precedence() {
        let mut v = estes_alpha_vehicle();
        v.aero_powered_cd = (0..DRAG_TABLE_STATIONS).map(|i| 0.45 - 0.004 * i as f64).collect();
        v.aero_coasting_cd = (0..DRAG_TABLE_STATIONS).map(|i| 0.55 - 0.004 * i as f64).collect();
        let m = estes_c6_motor();

        // Mach 5.0 at 45 km geometric ASL (stratosphere): Valid under extended M <= 6.0 and 86 km US76.
        let air_45km = crate::calibrated::atmosphere::us76_geometric(45_000.0);
        let speed_m5 = 5.0 * air_45km.speed_of_sound_mps;
        let st_m5 = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 45_000.0 },
            v: Vec3 { x: 0.0, y: speed_m5, z: 0.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let loads_m5 = compute_flight_loads(
            5.0, &st_m5, false, false, false, 0.0, 0.0, 0.0, 0.0, &v, &m, 1.0,
        ).unwrap();
        assert!((loads_m5.mach - 5.0).abs() < 1e-9, "mach={}", loads_m5.mach);
        assert_eq!(loads_m5.loads.validity, StageValidity::Valid);

        // Above Mach 6.0 remains Unsupported.
        let st_m65 = RigidState {
            v: Vec3 { x: 0.0, y: 6.5 * air_45km.speed_of_sound_mps, z: 0.0 },
            ..st_m5
        };
        let loads_m65 = compute_flight_loads(
            5.0, &st_m65, false, false, false, 0.0, 0.0, 0.0, 0.0, &v, &m, 1.0,
        ).unwrap();
        assert_eq!(loads_m65.loads.validity, StageValidity::Unsupported);

        // Fallback atmosphere at 45 km matches 7-layer US76, not 11 km isothermal (216.65 K).
        let (rho_45, sos_45) = atmosphere_at(45_000.0);
        assert!((rho_45 - air_45km.density_kg_m3).abs() < 1e-15);
        assert!((sos_45 - air_45km.speed_of_sound_mps).abs() < 1e-15);
        assert!(sos_45 > 320.0, "stratosphere at 45 km is warmer than 216.65 K tropopause: sos={sos_45}");

        // Site-anchored and measured sounding precedence over fallback remains intact.
        let anchored = LaunchAnchoredAtmosphere { site_altitude_m: 0.0, site_temperature_k: 300.0 };
        let measured = MeasuredAtmosphere::new(&[[0.0, 100_000.0, 310.0], [10_000.0, 26_000.0, 230.0]], 0.0).unwrap();
        let only_anchored = DiagnosticTerms { thrust_pressure: None, atmosphere: Some(anchored), measured: None, wind: None, geodetic: None, disable_drogue_tumble_drag: false };
        let both = DiagnosticTerms { thrust_pressure: None, atmosphere: Some(anchored), measured: Some(measured.clone()), wind: None, geodetic: None, disable_drogue_tumble_drag: false };
        assert_eq!(active_air_at(None, 500.0), None);
        assert_eq!(active_air_at(Some(&only_anchored), 500.0), Some(anchored_air_at(&anchored, 500.0)));
        assert_eq!(active_air_at(Some(&both), 500.0), Some(measured.air_at(500.0)));
    }

    #[test]
    fn p0_1_booster_rk4_stiff_chute_stays_finite_and_converges_to_terminal_velocity() {
        // Exact repro from P0-1: light booster (0.25 kg) opening a large chute
        // (D = 2.0 m, Cd = 1.5) at z_sep = 300 m, v_z = -50 m/s, deploy = 400 m.
        let mut booster_veh = estes_alpha_vehicle();
        booster_veh.dry_mass = 0.30;
        let mut upper_veh = estes_alpha_vehicle();
        upper_veh.dry_mass = 0.05;
        let m = estes_c6_motor();
        let booster_stage = StageSpec {
            vehicle: booster_veh,
            motor: m.clone(),
            ignition_delay_s: 0.0,
            separation_delay_s: 0.0,
            max_ignition_tilt_deg: None,
            booster_recovery: Some(BoosterRecovery {
                drogue: None,
                main_chute: Some(Parachute { diameter: 2.0, cd: 1.5 }),
                dry_mass_override: Some(0.25 - m.dry_mass),
                ref_diameter_override: Some(0.05),
                main_deploy_altitude_agl: None,
                length_override: None,
            }),
            nozzle_exit_diameter: None,
            thrust_reference_pressure_pa: None,
        };
        let upper_stage = StageSpec {
            vehicle: upper_veh,
            motor: m,
            ignition_delay_s: 0.0,
            separation_delay_s: 0.0,
            max_ignition_tilt_deg: None,
            booster_recovery: None,
            nozzle_exit_diameter: None,
            thrust_reference_pressure_pa: None,
        };
        let opts = SixDofOptions {
            main_deploy_altitude_agl: Some(400.0),
            wind_speed_surface: Some(0.0),
            launch_altitude_asl: Some(0.0),
            ..SixDofOptions::default()
        };
        let physics = flight_physics_inputs(&opts).unwrap();
        let traj = propagate_booster_trajectory(
            10.0,
            Vec3 { x: 0.0, y: 0.0, z: 300.0 },
            Vec3 { x: 0.0, y: 0.0, z: -50.0 },
            &booster_stage,
            &upper_stage,
            &opts,
            &physics,
        )
        .expect("finite stiff-chute trajectory");

        assert!(traj.terminated, "booster must touch down cleanly");
        assert!(traj.apogee_altitude.is_finite() && traj.apogee_altitude <= 301.0,
            "apogee={}", traj.apogee_altitude);
        assert!(traj.impact_time.is_finite() && traj.impact_time > 10.0);
        assert!(traj.landing_distance.is_finite());
        assert!(traj.landing_velocity.is_finite());
        for pt in &traj.points {
            assert!(
                pt.time.is_finite() && pt.x.is_finite() && pt.y.is_finite()
                    && pt.altitude.is_finite() && pt.speed.is_finite(),
                "non-finite booster point: {pt:?}"
            );
        }
        assert_eq!(traj.points.last().unwrap().altitude, 0.0);
        // Sea-level terminal velocity v_t = sqrt(2 m g / (rho * Cd * A))
        let (rho0, _) = atmosphere_at(0.0);
        let area = PI * 1.0_f64.powi(2);
        let v_term = (2.0 * 0.25 * G0 / (rho0 * 1.5 * area)).sqrt();
        let rel = (traj.landing_velocity - v_term).abs() / v_term;
        assert!(
            rel < 0.02,
            "terminal velocity mismatch: got {} vs exact {v_term} (rel {rel})",
            traj.landing_velocity
        );
    }

    #[test]
    fn p0_2_post_touchdown_separation_emits_no_nan_events_or_fake_booster() {
        let mut s1_veh = estes_alpha_vehicle();
        s1_veh.dry_mass = 0.09;
        let mut s2_veh = estes_alpha_vehicle();
        s2_veh.dry_mass = 0.045;
        let m = estes_c6_motor();
        let stages = vec![
            StageSpec {
                vehicle: s1_veh,
                motor: m.clone(),
                ignition_delay_s: 0.0,
                separation_delay_s: 60.0, // touches down well before 60 s
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
            StageSpec {
                vehicle: s2_veh,
                motor: m,
                ignition_delay_s: 0.5,
                separation_delay_s: 0.0,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
        ];
        let opts = SixDofOptions {
            rail_length: Some(1.0),
            rail_elevation_deg: Some(85.0),
            wind_speed_surface: Some(0.0),
            record_telemetry: true,
            ..SixDofOptions::default()
        };
        let res = simulate_staged_flight(&stages, &opts).unwrap();
        assert!(res.terminated, "vehicle should touch down before 60 s sep delay");
        assert!(res.flight_time < 60.0, "flight_time={}", res.flight_time);
        for ev in &res.events {
            assert!(
                ev.time.is_finite() && ev.altitude.is_finite() && ev.velocity.is_finite(),
                "non-finite event: {ev:?}"
            );
            assert!(
                !ev.name.contains("separation") && !ev.name.contains("Stage 2 ignition"),
                "post-touchdown stage event must not be emitted: {ev:?}"
            );
        }
        assert!(
            res.booster_trajectory.is_none(),
            "booster trajectory must not be propagated when touchdown preceded separation"
        );
    }

    #[test]
    fn p0_2_three_stage_stage2_lockout_blocks_stage3_separation_and_ignition() {
        let mut v1 = estes_alpha_vehicle();
        v1.dry_mass = 0.14;
        let mut v2 = estes_alpha_vehicle();
        v2.dry_mass = 0.095;
        let mut v3 = estes_alpha_vehicle();
        v3.dry_mass = 0.045;
        let m = estes_c6_motor();
        let stages = vec![
            StageSpec {
                vehicle: v1,
                motor: m.clone(),
                ignition_delay_s: 0.0,
                separation_delay_s: 0.2,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
            StageSpec {
                vehicle: v2,
                motor: m.clone(),
                ignition_delay_s: 0.2,
                separation_delay_s: 0.2,
                max_ignition_tilt_deg: Some(5.0), // trips on 74 deg rail (16 deg zenith tilt)
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
            StageSpec {
                vehicle: v3,
                motor: m,
                ignition_delay_s: 0.2,
                separation_delay_s: 0.0,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
        ];
        let opts = SixDofOptions {
            rail_length: Some(1.0),
            rail_elevation_deg: Some(74.0),
            wind_speed_surface: Some(3.0),
            record_telemetry: true,
            ..SixDofOptions::default()
        };
        let res = simulate_staged_flight(&stages, &opts).unwrap();
        assert!(res.ignition_locked_out);
        assert!(res.events.iter().any(|e| e.name == "Stage 1 separation"));
        assert!(res.events.iter().any(|e| e.name == "Stage 2 ignition lockout"));
        assert!(
            !res.events.iter().any(|e| e.name == "Stage 2 separation"),
            "Stage 2 must not separate after ignition lockout: {:?}", res.events
        );
        assert!(
            !res.events.iter().any(|e| e.name.contains("Stage 3")),
            "Stage 3 must not ignite or emit events when Stage 2 is locked out: {:?}", res.events
        );
        for ev in &res.events {
            assert!(ev.altitude.is_finite() && ev.velocity.is_finite(), "non-finite event: {ev:?}");
        }

        // maxIgnitionTiltDeg > 90 is rejected fail-closed (aligned with projectJson.ts).
        let mut bad = stages;
        bad[1].max_ignition_tilt_deg = Some(95.0);
        assert!(simulate_staged_flight(&bad, &opts).unwrap_err().contains("[0, 90]"));
    }

    #[test]
    fn p1_6_p1_7_p1_8_geometric_us76_booster_ref_area_and_table_ceiling() {
        // P1-6: 86 km geometric maps to ~84.852 km geopotential (not 86 km geopotential, -19% off).
        let (rho_86, sos_86) = atmosphere_at(86_000.0);
        let p_86 = isa_pressure_at(86_000.0);
        let ref_geom = crate::calibrated::atmosphere::us76_geometric(86_000.0);
        let ref_geopot = crate::calibrated::atmosphere::us76_geopotential(86_000.0);
        assert!((rho_86 - ref_geom.density_kg_m3).abs() < 1e-18);
        assert!((sos_86 - ref_geom.speed_of_sound_mps).abs() < 1e-15);
        assert!((p_86 - ref_geom.pressure_pa).abs() < 1e-15);
        assert!(
            (rho_86 - ref_geopot.density_kg_m3).abs() / ref_geom.density_kg_m3 > 0.15,
            "geometric vs geopotential must differ by >15% at 86 km"
        );

        // P1-7: 0.05 m booster ref_diameter_override yields 4x smaller drag area than 0.10 m stack.
        let mut big_stack = estes_alpha_vehicle();
        big_stack.ref_diameter = 0.10;
        big_stack.dry_mass = 0.60;
        let mut upper = estes_alpha_vehicle();
        upper.ref_diameter = 0.10;
        upper.dry_mass = 0.30;
        let m = estes_c6_motor();
        let make_booster = |override_d: Option<f64>| StageSpec {
            vehicle: big_stack.clone(),
            motor: m.clone(),
            ignition_delay_s: 0.0,
            separation_delay_s: 0.0,
            max_ignition_tilt_deg: None,
            booster_recovery: override_d.map(|d| BoosterRecovery {
                ref_diameter_override: Some(d),
                ..Default::default()
            }),
            nozzle_exit_diameter: None,
            thrust_reference_pressure_pa: None,
        };
        let upper_st = StageSpec {
            vehicle: upper,
            motor: m.clone(),
            ignition_delay_s: 0.0,
            separation_delay_s: 0.0,
            max_ignition_tilt_deg: None,
            booster_recovery: None,
            nozzle_exit_diameter: None,
            thrust_reference_pressure_pa: None,
        };
        let opts = SixDofOptions { wind_speed_surface: Some(0.0), ..SixDofOptions::default() };
        let physics = flight_physics_inputs(&opts).unwrap();
        let traj_stack_d = propagate_booster_trajectory(
            2.0, Vec3 { x: 0.0, y: 0.0, z: 200.0 }, Vec3 { x: 0.0, y: 0.0, z: 120.0 },
            &make_booster(None), &upper_st, &opts, &physics,
        )
        .expect("stack booster trajectory");
        let traj_booster_d = propagate_booster_trajectory(
            2.0, Vec3 { x: 0.0, y: 0.0, z: 200.0 }, Vec3 { x: 0.0, y: 0.0, z: 120.0 },
            &make_booster(Some(0.05)), &upper_st, &opts, &physics,
        )
        .expect("booster-ref trajectory");
        // 4x smaller drag area -> higher ballistic apogee and higher terminal speed.
        assert!(traj_booster_d.apogee_altitude > traj_stack_d.apogee_altitude + 20.0);
        assert!(traj_booster_d.landing_velocity > traj_stack_d.landing_velocity * 1.5);

        // P1-8: non-standard drag-table length preserves 1/6 Mach spacing (M=4.0 at index 24),
        // and 25-station legacy table flags M=4.5 as Unsupported while 37-station flags Valid.
        let mut v31 = estes_alpha_vehicle();
        v31.aero_coasting_cd = (0..31).map(|i| 0.1 + 0.01 * i as f64).collect();
        v31.aero_powered_cd = v31.aero_coasting_cd.clone();
        assert!((aero_at_mach(4.0, false, &v31) - v31.aero_coasting_cd[24]).abs() < 1e-12);
        assert!((v31.drag_table_max_mach(false) - 5.0).abs() < 1e-12);

        let v25 = estes_alpha_vehicle();
        assert_eq!(v25.aero_coasting_cd.len(), 25);
        assert!((v25.drag_table_max_mach(false) - 4.0).abs() < 1e-12);
        let air_20km = crate::calibrated::atmosphere::us76_geometric(20_000.0);
        let st_m45 = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 20_000.0 },
            v: Vec3 { x: 0.0, y: 4.5 * air_20km.speed_of_sound_mps, z: 0.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let motor = estes_c6_motor();
        let loads_25 = compute_flight_loads(
            5.0, &st_m45, false, false, false, 0.0, 0.0, 0.0, 0.0, &v25, &motor, 1.0,
        ).unwrap();
        assert_eq!(loads_25.loads.validity, StageValidity::Unsupported);
    }

    #[test]
    fn p0_1_recheck_booster_implicit_fallback_and_nonfinite_faults() {
        let mut upper = estes_alpha_vehicle();
        upper.dry_mass = 0.25;
        let mut stack = estes_alpha_vehicle();
        stack.dry_mass = 0.26; // 0.01 kg ultra-light booster
        let m = estes_c6_motor();
        let make_stage = |cd: f64, diameter: f64| StageSpec {
            vehicle: stack.clone(),
            motor: m.clone(),
            ignition_delay_s: 0.0,
            separation_delay_s: 0.0,
            max_ignition_tilt_deg: None,
            booster_recovery: Some(BoosterRecovery {
                main_chute: Some(Parachute { diameter, cd }),
                ..Default::default()
            }),
            nozzle_exit_diameter: None,
            thrust_reference_pressure_pa: None,
        };
        let upper_stage = StageSpec {
            vehicle: upper,
            motor: m.clone(),
            ignition_delay_s: 0.0,
            separation_delay_s: 0.0,
            max_ignition_tilt_deg: None,
            booster_recovery: None,
            nozzle_exit_diameter: None,
            thrust_reference_pressure_pa: None,
        };
        let opts = SixDofOptions {
            main_deploy_altitude_agl: Some(400.0),
            wind_speed_surface: Some(0.0),
            launch_altitude_asl: Some(0.0),
            ..SixDofOptions::default()
        };
        let physics = flight_physics_inputs(&opts).unwrap();

        // Extreme drag rate (~3.6e5 1/s -> h = 1e-5 => h*drag_rate ~ 3.6 > 0.2)
        // directly exercises the exact implicit quadratic-drag fallback.
        let stiff = propagate_booster_trajectory(
            5.0,
            Vec3 { x: 0.0, y: 0.0, z: 50.0 },
            Vec3 { x: 0.0, y: 0.0, z: -200.0 },
            &make_stage(1.5, 5.0),
            &upper_stage,
            &opts,
            &physics,
        )
        .expect("implicit fallback should descend cleanly");
        assert!(stiff.terminated);
        assert!(stiff.landing_velocity.is_finite() && stiff.landing_velocity < 2.0);

        // Infinite chute Cd must reject as None instead of fabricating a zero-scale step.
        assert!(
            propagate_booster_trajectory(
                5.0,
                Vec3 { x: 0.0, y: 0.0, z: 50.0 },
                Vec3 { x: 0.0, y: 0.0, z: -50.0 },
                &make_stage(f64::INFINITY, 2.0),
                &upper_stage,
                &opts,
                &physics,
            )
            .is_none(),
            "infinite drag coefficient must fail closed as None"
        );

        // Non-finite initial state must fail closed as None without serializing initial point.
        assert!(
            propagate_booster_trajectory(
                5.0,
                Vec3 { x: 0.0, y: 0.0, z: f64::NAN },
                Vec3 { x: 0.0, y: 0.0, z: -10.0 },
                &make_stage(1.5, 2.0),
                &upper_stage,
                &opts,
                &physics,
            )
            .is_none(),
            "non-finite initial state must return None"
        );

        // Timed-out booster must report terminated == false with final aloft altitude > 0.
        let high_chute_opts = SixDofOptions {
            main_deploy_altitude_agl: Some(30_000.0),
            ..opts.clone()
        };
        let high_chute_physics = flight_physics_inputs(&high_chute_opts).unwrap();
        let timed_out = propagate_booster_trajectory(
            5.0,
            Vec3 { x: 0.0, y: 0.0, z: 25_000.0 },
            Vec3 { x: 0.0, y: 0.0, z: 0.0 },
            &make_stage(1.0, 0.6),
            &upper_stage,
            &high_chute_opts,
            &high_chute_physics,
        )
        .expect("timed-out booster should return trajectory with terminated == false");
        assert!(!timed_out.terminated, "booster that exceeds 3600 s must report terminated == false");
        let last_alt = timed_out.points.last().expect("points non-empty").altitude;
        assert!(last_alt > 0.0, "timed-out booster must remain aloft (got {last_alt})");
    }

    #[test]
    fn wave1_drogue_tumble_drag_reduces_dual_deploy_descent_while_preserving_single_deploy() {
        let mut single = estes_alpha_vehicle();
        single.drogue = Some(Parachute { diameter: 0.305, cd: 0.8 });
        single.main_chute = Some(Parachute { diameter: 0.305, cd: 0.8 });
        assert!(!single.has_distinct_drogue());

        let m = estes_c6_motor();
        let res_default = simulate_flight(&single, &m, &SixDofOptions::default()).unwrap();
        let res_disabled = simulate_flight(&single, &m, &SixDofOptions {
            enable_drogue_tumble_drag: Some(false),
            ..SixDofOptions::default()
        }).unwrap();
        assert_eq!(res_default.flight_time, res_disabled.flight_time, "single-deploy must be bit-identical");

        let mut dual = estes_alpha_vehicle();
        dual.ref_diameter = 0.076;
        dual.total_length = 1.95;
        dual.dry_mass = 2.0;
        dual.drogue = Some(Parachute { diameter: 0.30, cd: 0.75 });
        dual.main_chute = Some(Parachute { diameter: 1.14, cd: 0.75 });
        assert!(dual.has_distinct_drogue());

        let st = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 500.0 },
            v: Vec3 { x: 0.0, y: 0.0, z: -20.0 },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let fl_on = compute_flight_loads(10.0, &st, true, false, false, 0.0, 0.0, 0.0, 0.0, &dual, &m, 1.0).unwrap();
        let terms_off = DiagnosticTerms {
            thrust_pressure: None, atmosphere: None, measured: None, wind: None, geodetic: None,
            disable_drogue_tumble_drag: true,
        };
        let fl_off = compute_flight_loads_with_terms(
            10.0, &st, true, false, false, 0.0, 0.0, 0.0, 0.0, &dual, &m, 1.0, Some(&terms_off),
        ).unwrap();
        let expected_tumble = DROGUE_BODY_TUMBLE_CD * 0.076 * 1.95;
        let chute_cda = (PI / 4.0) * 0.30_f64.powi(2) * 0.75;
        let ratio = fl_on.drag_axial / fl_off.drag_axial;
        let expected_ratio = (chute_cda + expected_tumble) / chute_cda;
        assert!((ratio - expected_ratio).abs() < 1e-9, "got ratio={ratio}, expected={expected_ratio}");
    }

    #[test]
    fn wave1_terrain_grid_upper_rail_button_and_canted_roll_torque() {
        let mut v = estes_alpha_vehicle();
        // Add fin strip damping geometry with known radius r = 0.035 m so roll_radius_first_moment > 0.
        v.damping.add(10.0, 0.35, Some(0.035_f64.powi(2)));
        let m = estes_c6_motor();

        // 1. Canted fin roll torque matches fin-helix equilibrium p_eq = V * sin(delta) / r_eff.
        let cant_deg = 1.5_f64;
        let cant_rad = cant_deg.to_radians();
        let speed = 89.4;
        let st = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 100.0 },
            v: Vec3 { x: 0.0, y: 0.0, z: speed },
            q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
            w: Vec3::zero(),
        };
        let fl_zero_p = compute_flight_loads(
            0.5, &st, false, false, false, 0.0, 0.0, 0.0, cant_rad, &v, &m, 1.0,
        ).unwrap();
        let p_eq = speed * cant_rad.sin() / 0.035;
        assert!(p_eq > 60.0 && p_eq < 75.0, "expected helix spin ~66.8 rad/s, got {p_eq}");
        let st_eq = RigidState { w: Vec3 { x: 0.0, y: p_eq, z: 0.0 }, ..st };
        let fl_eq = compute_flight_loads(
            0.5, &st_eq, false, false, false, 0.0, 0.0, 0.0, cant_rad, &v, &m, 1.0,
        ).unwrap();
        assert!(fl_zero_p.loads.moment_b.y > 0.0);
        assert!(
            fl_eq.loads.moment_b.y.abs() < 1e-9 * fl_zero_p.loads.moment_b.y.abs(),
            "net roll moment at helix equilibrium must vanish: got {}",
            fl_eq.loads.moment_b.y
        );

        // 2. Upper rail button offset shortens effective rail travel & reduces rail-exit velocity.
        let full_rail = simulate_flight(&v, &m, &SixDofOptions {
            rail_length: Some(3.0),
            wind_speed_surface: Some(0.0),
            ..SixDofOptions::default()
        }).unwrap();
        let short_eff = simulate_flight(&v, &m, &SixDofOptions {
            rail_length: Some(3.0),
            upper_rail_button_offset_m: Some(1.0),
            wind_speed_surface: Some(0.0),
            ..SixDofOptions::default()
        }).unwrap();
        assert!((short_eff.effective_rail_length_m - 2.0).abs() < 1e-12);
        assert!(short_eff.rail_exit_velocity < full_rail.rail_exit_velocity);

        // 3. 3D DEM terrain grid: elevated plateau (+40 m) stops descent earlier at z = +40 m.
        let plateau = TerrainGrid {
            origin_x_m: -500.0,
            origin_y_m: -500.0,
            dx_m: 500.0,
            dy_m: 500.0,
            nx: 3,
            ny: 3,
            // Sloped plateau rising from 0 at west to +40 m at east (x >= 0 -> 20..40 m).
            heights_m: vec![
                0.0, 40.0, 40.0,
                0.0, 40.0, 40.0,
                0.0, 40.0, 40.0,
            ],
        };
        let flat = simulate_flight(&v, &m, &SixDofOptions {
            wind_speed_surface: Some(2.0),
            wind_azimuth_deg: Some(270.0), // wind blowing toward East (+x)
            ..SixDofOptions::default()
        }).unwrap();
        let hilly = simulate_flight(&v, &m, &SixDofOptions {
            wind_speed_surface: Some(2.0),
            wind_azimuth_deg: Some(270.0),
            terrain_grid: Some(plateau),
            ..SixDofOptions::default()
        }).unwrap();
        assert!(hilly.terminated);
        assert!(hilly.landing_elevation_rel_m > 30.0, "landed on plateau: {}", hilly.landing_elevation_rel_m);
        assert!(hilly.flight_time < flat.flight_time, "elevated terrain ends descent sooner");
        assert!(hilly.drogue_opening_shock_n.unwrap_or(0.0) >= 0.0);
        assert!(hilly.main_opening_shock_n.unwrap_or(0.0) > 0.0);
    }

    #[test]
    fn delayed_upper_stage_coast_uses_coasting_drag_not_powered() {
        let mut v = estes_alpha_vehicle();
        // Distinct powered vs coasting drag tables so choosing the wrong one is unmistakable.
        v.aero_powered_cd = vec![0.30; v.aero_powered_cd.len()];
        v.aero_coasting_cd = vec![0.75; v.aero_coasting_cd.len()];
        let m = estes_c6_motor();
        let state = RigidState {
            r: Vec3 { x: 0.0, y: 0.0, z: 200.0 },
            v: Vec3 { x: 0.0, y: 0.0, z: 80.0 },
            q: Quat { w: 0.7071067811865476, x: 0.7071067811865475, y: 0.0, z: 0.0 },
            w: Vec3 { x: 0.0, y: 0.0, z: 0.0 },
        };
        let delayed_coast = compute_flight_loads_full(
            -0.5, &state, false, false, false, 0.0, 0.0, 90.0, 0.0, &v, &m, 1.0, None, None, 0.0,
        )
        .unwrap();
        let post_burn_coast = compute_flight_loads_full(
            m.burn_time + 0.5, &state, false, false, false, 0.0, 0.0, 90.0, 0.0, &v, &m, 1.0, None, None, 0.0,
        )
        .unwrap();
        let powered = compute_flight_loads_full(
            0.5, &state, false, false, false, 0.0, 0.0, 90.0, 0.0, &v, &m, 1.0, None, None, 0.0,
        )
        .unwrap();
        assert_eq!(delayed_coast.thrust, 0.0);
        // Delayed pre-ignition coast (t_stage = -0.5) must match coasting drag, not powered drag.
        assert!((delayed_coast.drag_axial - post_burn_coast.drag_axial).abs() < 1e-9);
        assert!(delayed_coast.drag_axial > powered.drag_axial * 2.0);
    }

    #[test]
    fn staged_ignition_lockout_includes_unburned_propellant_in_landing_mass_and_ke() {
        let m = estes_c6_motor();
        let mut s1 = estes_alpha_vehicle();
        s1.dry_mass = 0.09;
        let mut s2 = estes_alpha_vehicle();
        s2.dry_mass = 0.045;
        let stages = vec![
            StageSpec {
                vehicle: s1,
                motor: m.clone(),
                ignition_delay_s: 0.0,
                separation_delay_s: 0.1,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
            StageSpec {
                vehicle: s2.clone(),
                motor: m.clone(),
                ignition_delay_s: 0.1,
                separation_delay_s: 0.0,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
        ];
        let expected_mass = s2.dry_mass + m.total_mass;
        for record_telemetry in [true, false] {
            let res = simulate_staged_flight_with_forced_lockout(
                &stages,
                &SixDofOptions {
                    rail_elevation_deg: Some(90.0),
                    wind_speed_surface: Some(0.0),
                    record_telemetry,
                    ..SixDofOptions::default()
                },
                Some(1),
            )
            .unwrap();
            assert!(res.ignition_locked_out);
            assert!(
                (res.landing_mass - expected_mass).abs() < 1e-12,
                "record_telemetry={record_telemetry}: expected landing_mass={expected_mass}, got {}",
                res.landing_mass
            );
            let expected_ke = 0.5 * expected_mass * res.landing_velocity * res.landing_velocity;
            assert!((res.landing_kinetic_energy - expected_ke).abs() < 1e-12);
            if record_telemetry {
                let terminal = res.telemetry.last().unwrap();
                assert!((terminal.mass - res.landing_mass).abs() < 1e-12);
            }
        }
    }

    #[test]
    fn wave1_geodetic_coriolis_and_per_stage_pressure_thrust() {
        let v = estes_alpha_vehicle();
        let m = estes_c6_motor();
        let flat = simulate_flight(&v, &m, &SixDofOptions {
            rail_elevation_deg: Some(90.0),
            wind_speed_surface: Some(0.0),
            launch_altitude_asl: Some(2000.0),
            ..SixDofOptions::default()
        }).unwrap();
        let geo = simulate_flight(&v, &m, &SixDofOptions {
            rail_elevation_deg: Some(90.0),
            wind_speed_surface: Some(0.0),
            launch_altitude_asl: Some(2000.0),
            enable_geodetic_high_alt: Some(true),
            launch_latitude_deg: Some(35.0),
            ..SixDofOptions::default()
        }).unwrap();
        // Ascending rocket at northern mid-latitude experiences westward (-x) Coriolis deflection.
        assert!(geo.apogee_position.x < flat.apogee_position.x - 1e-4, "coriolis x: {} vs {}", geo.apogee_position.x, flat.apogee_position.x);

        // Per-stage nozzle exit diameter boosts stage-2 apogee at altitude.
        let mut s1 = estes_alpha_vehicle();
        s1.dry_mass = 0.09;
        let mut s2 = estes_alpha_vehicle();
        s2.dry_mass = 0.045;
        let run_staged = |s2_nozzle: Option<f64>| {
            let stages = vec![
                StageSpec {
                    vehicle: s1.clone(), motor: m.clone(),
                    ignition_delay_s: 0.0, separation_delay_s: 0.1,
                    max_ignition_tilt_deg: None, booster_recovery: None,
                    nozzle_exit_diameter: None, thrust_reference_pressure_pa: None,
                },
                StageSpec {
                    vehicle: s2.clone(), motor: m.clone(),
                    ignition_delay_s: 0.1, separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None, booster_recovery: None,
                    nozzle_exit_diameter: s2_nozzle, thrust_reference_pressure_pa: Some(101325.0),
                },
            ];
            simulate_staged_flight(&stages, &SixDofOptions {
                launch_altitude_asl: Some(2000.0),
                wind_speed_surface: Some(0.0),
                ..SixDofOptions::default()
            }).unwrap()
        };
        let base_st = run_staged(None);
        let boost_st = run_staged(Some(0.018));
        assert!(boost_st.apogee_altitude > base_st.apogee_altitude + 1.0,
            "per-stage A_exit should increase high-altitude sustainer apogee: {} vs {}",
            boost_st.apogee_altitude, base_st.apogee_altitude);
    }
}
