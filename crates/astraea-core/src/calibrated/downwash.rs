//! NACA Report 1307 (Pitts, Nielsen & Kaattari, 1957) wing-tail / canard-fin
//! vortex downwash interference for multi-fin-set vehicles.
//!
//! When a forward lifting surface `W` (canard or upper-stage fin set) lies
//! upstream of an aft lifting surface `T` (main fin or booster fin set), the
//! pair of rolled-up trailing vortices shed by `W` induces downwash over `T`,
//! reducing `T`'s effective normal-force slope by `ΔCNα,T(W) < 0`.
//!
//! Conservative in-line roll alignment (`φ = 0`, forward and aft fins aligned in
//! the same plane) is used by default so forward fins never unconservatively
//! overpredict aft stability margin. When a design has only one fin set, this
//! module is never invoked and single-fin results remain bit-for-bit identical.

use super::design::Fin;
use std::f64::consts::PI;

/// Minimum retained effectiveness fraction for an aft fin set immersed in
/// heavy upstream wake, preventing linear strip theory from driving lift
/// negative on extreme tandem ratios.
pub const MIN_AFT_EFFECTIVENESS: f64 = 0.15;

/// Closed-form integral
/// `∫[r_t, s_t] ((a - y) * (c0 + c1 * y)) / ((a - y)^2 + h^2) dy`
/// for a regularized vortex line at lateral station `a` with core radius `h > 0`
/// over a linear-chord fin panel `c(y) = c0 + c1 * y` spanning `[r_t, s_t]`.
fn vortex_strip_integral(a: f64, h: f64, r_t: f64, s_t: f64, c0: f64, c1: f64) -> f64 {
    let u1 = r_t - a;
    let u2 = s_t - a;
    let h2 = h * h;
    let log_term = 0.5 * (c0 + c1 * a) * ((u1 * u1 + h2) / (u2 * u2 + h2)).ln();
    let lin_term = -c1 * (s_t - r_t);
    let atan_term = c1 * h * ((u2 / h).atan() - (u1 / h).atan());
    log_term + lin_term + atan_term
}

/// Dimensionless lateral vortex centroid `(f_W - r_W) / (s_W - r_W)` from NACA
/// Report 1307 Chart 5 as a function of forward-fin taper ratio `λ = c_t / c_r`.
pub fn forward_vortex_centroid_fraction(forward: &Fin) -> f64 {
    let lambda = if forward.chord > 0.0 {
        (forward.tip / forward.chord).clamp(0.0, 1.5)
    } else {
        0.5
    };
    (0.65 + 0.16 * (2.0 * lambda / (1.0 + lambda))).clamp(0.60, 0.85)
}

/// NACA Report 1307 dimensionless tail-in-wing-wake vortex interference factor
/// `i` (negative for net downwash, conservative in-line `φ = 0` alignment)
/// including circular-body image vortices at `y_i = r_T^2 / f_W`.
///
/// Returns `None` when the forward trailing vortex lies inside or at the aft
/// body radius (`f_W <= r_T`) or geometry is degenerate.
pub fn naca1307_interference_factor(forward: &Fin, aft: &Fin) -> Option<f64> {
    if !(forward.span > 0.0 && aft.span > 0.0 && aft.chord > 0.0) {
        return None;
    }
    let r_w = 0.5 * forward.parent_diameter;
    let r_t = 0.5 * aft.parent_diameter;
    let b_w = forward.span;
    let b_t = aft.span;
    let s_t = r_t + b_t;

    let eta_v = forward_vortex_centroid_fraction(forward);
    let f_w = r_w + eta_v * b_w;

    // If the forward vortex passes inside the aft body (e.g. tiny upper fins
    // ahead of a much wider booster), the interstage / body intercepts it.
    if !(f_w > r_t + 1e-6) {
        return None;
    }

    let area_1 = 0.5 * (aft.chord + aft.tip) * b_t;
    if !(area_1 > 0.0) {
        return None;
    }

    // Linear chord distribution c(y) = c0 + c1 * y over y in [r_t, s_t].
    let c1 = (aft.tip - aft.chord) / b_t;
    let c0 = aft.chord - c1 * r_t;

    // Small viscous vortex-core radius regularizes the point-vortex singularity
    // when f_W coincides with r_T or s_T.
    let h = (0.05 * b_w).max(1e-4);
    let mut total = vortex_strip_integral(f_w, h, r_t, s_t, c0, c1)
        - vortex_strip_integral(-f_w, h, r_t, s_t, c0, c1);

    if r_t > 0.0 {
        let y_i = (r_t * r_t) / f_w;
        let h_i = (h * (r_t / f_w).powi(2)).max(1e-5);
        total += -vortex_strip_integral(y_i, h_i, r_t, s_t, c0, c1)
            + vortex_strip_integral(-y_i, h_i, r_t, s_t, c0, c1);
    }

    Some(-(b_t / area_1) * total)
}

/// Fractional change `ΔCNα,T(W) / CNα,T(B)` induced on `aft` by an upstream
/// fin set `forward` carrying normal-force slope `forward_cna_wb` (referenced
/// to `ce`, in²). Returns `<= 0.0` (downwash reduces aft effectiveness; never
/// unconservatively increases it).
pub fn downwash_delta_fraction(
    forward: &Fin,
    forward_cna_wb: f64,
    aft: &Fin,
    ce: f64,
) -> f64 {
    if !(forward.leading_edge < aft.leading_edge - 1e-6) {
        return 0.0;
    }
    if !(forward_cna_wb > 0.0 && ce > 0.0 && forward.span > 0.0 && aft.span > 0.0) {
        return 0.0;
    }
    let Some(i_factor) = naca1307_interference_factor(forward, aft) else {
        return 0.0;
    };
    let f_w_minus_r_w = forward_vortex_centroid_fraction(forward) * forward.span;
    let b_t = aft.span;
    let delta = (ce * forward_cna_wb * i_factor) / (8.0 * PI * f_w_minus_r_w * b_t);
    if !delta.is_finite() || delta >= 0.0 {
        0.0
    } else {
        delta
    }
}

/// Effective normal-force multiplier in `[MIN_AFT_EFFECTIVENESS, 1.0]` for `aft`
/// given all previously evaluated fin sets `(fin, effective_cna_wb)`.
pub fn aft_effectiveness(
    upstream: &[(&Fin, f64)],
    aft: &Fin,
    ce: f64,
) -> f64 {
    if upstream.is_empty() {
        return 1.0;
    }
    let mut delta_sum = 0.0;
    for &(fwd, fwd_cna_wb) in upstream {
        delta_sum += downwash_delta_fraction(fwd, fwd_cna_wb, aft, ce);
    }
    (1.0 + delta_sum).clamp(MIN_AFT_EFFECTIVENESS, 1.0)
}
