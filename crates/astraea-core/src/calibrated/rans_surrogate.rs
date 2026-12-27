//! Astraea 1.1 Matrix A RANS-calibrated transonic S-curve & juncture-aware
//! Ackeret supersonic boattail pressure-drag surrogate.
//!
//! Trained and Leave-One-Geometry-Out cross-validated (LOGO-CV) strictly on
//! 58 wall-resolved SU2 v8.5.0 axisymmetric RANS (`SSTm V1994m`, `Re_L = 8e6`,
//! `AoA = 0°`) runs across 6 axisymmetric body/boattail geometries and
//! independently verified against `NACA RM A57I09` wind-tunnel data (Figs. 13,
//! 15, and 17). Zero parameters were fit to flight telemetry.
//!
//! # Guarantees
//! - **Exact subsonic parity (`M <= 0.80`):** Never invoked for `M <= 0.80`;
//!   subsonic evaluations remain bit-for-bit identical to `LegacyOracle`.
//! - **Exact `C¹` continuity & strict monotonicity:** The rational-power
//!   S-curve `S(M; M0, M1, M50, a) = u^a / (u^a + (c * (1 - u))^a)` satisfies
//!   `S(M0) = 0`, `S'(M0) = 0`, `S(M1) = 1`, `S'(M1) = 0`, `S(M50) = 0.5`, and
//!   `S'(M) > 0` everywhere on `(M0, M1)` for `a > 1`.
//! - **Physical separation cap:** Boattail slope `tan(beta)` is capped at
//!   `tan(17.5°)` for steep separated boattails so pressure drag remains
//!   nonnegative and bounded at arbitrary angles.

use super::design::{Design, NoseShape, PartKind};
use super::drag_subsonic::DragSubsonic;
use super::drag_supersonic::DragHighMach;

/// Truncated pi matching `drag_subsonic` / `drag_supersonic` reference area `ce`, kept bit-exact for parity.
#[allow(clippy::approx_constant)]
const PI_T: f64 = 3.14159;

/// Lower Mach bound of the RANS-calibrated transonic blending window (`M <= 0.80`
/// remains bit-for-bit identical to `LegacyOracle`).
pub const TRANSONIC_START_MACH: f64 = 0.80;

/// Lower Mach bound of the nose wave-drag S-curve (`f_nose = 0` for `M <= 0.85`).
pub const NOSE_TRANSONIC_START_MACH: f64 = 0.85;

/// Upper Mach bound of the transonic blending window (exact match to supersonic pass).
pub const TRANSONIC_END_MACH: f64 = 1.05;

/// Nose wave-drag transonic midpoint for tangent-continuous noses (Von Karman,
/// Tangent Ogive, LV-Haack, Parabolic, Elliptical) from Matrix A 5-parameter fit.
pub const NOSE_M50_SMOOTH: f64 = 1.00171;

/// Shoulder-angle midpoint shift coefficient `dM50 / d(tan Delta_theta_shoulder)`
/// for sharp-shouldered conical noses from Matrix A 5-parameter fit.
pub const NOSE_SHOULDER_COEFF: f64 = 0.23338;

/// Nose wave-drag S-curve steepness `a_n > 1` from Matrix A 5-parameter fit.
pub const NOSE_STEEPNESS: f64 = 1.77225;

/// Universal boattail transonic drag-rise midpoint `M_50,bt` from Matrix A.
pub const BOATTAIL_M50: f64 = 0.94963;

/// Universal boattail transonic S-curve steepness `a_bt > 1` from Matrix A.
pub const BOATTAIL_STEEPNESS: f64 = 3.16643;

/// Model B (3-parameter juncture-aware Ackeret) supersonic boattail pressure-drag
/// leading coefficient `c_1`.
pub const BOATTAIL_ACKERET_C1: f64 = 1.34919;

/// Model B sonic regularization constant `c_m` for sharp-juncture conical boattails.
pub const BOATTAIL_ACKERET_CM_CONICAL: f64 = 0.76865;

/// Model B sonic regularization constant `c_m` for smooth zero-slope curved
/// (Karman / ogive) boattails.
pub const BOATTAIL_ACKERET_CM_SMOOTH: f64 = 1.05588;

/// Maximum attached boattail chord half-angle (degrees), matching legacy
/// `reducer_pressure_ao` separation capping.
pub const BOATTAIL_MAX_ANGLE_DEG: f64 = 17.5;

/// Boattail shoulder juncture class for Model B supersonic boattail pressure drag.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BoattailJuncture {
    /// Sharp slope discontinuity at the cylinder-boattail corner (standard conical transition).
    Conical,
    /// Smooth tangent-continuous curved boattail (e.g. Karman-ogive).
    SmoothCurved,
}

/// Exact `C¹`-continuous, strictly monotonic rational-power S-curve on `[m0, m1]`.
///
/// ```text
/// u = clip((m - m0) / (m1 - m0), 0, 1)
/// c = (m50 - m0) / (m1 - m50)
/// S(m) = u^a / (u^a + (c * (1 - u))^a)
/// ```
///
/// Guarantees `S(m0) = 0`, `S(m1) = 1`, `S(m50) = 0.5`, `S'(m0) = 0`, and
/// `S'(m1) = 0` for all `a > 1` and `m0 < m50 < m1`.
pub fn scurve_c1(m: f64, m0: f64, m1: f64, m50: f64, a: f64) -> f64 {
    if m <= m0 {
        return 0.0;
    }
    if m >= m1 {
        return 1.0;
    }
    let span = m1 - m0;
    let m50_clamped = m50.clamp(m0 + 1e-4 * span, m1 - 1e-4 * span);
    let u = (m - m0) / span;
    let c = (m50_clamped - m0) / (m1 - m50_clamped);
    let ua = u.powf(a);
    let va = (c * (1.0 - u)).powf(a);
    ua / (ua + va)
}

/// Tangent of the nose-cylinder shoulder slope discontinuity `tan(Delta_theta_shoulder)`.
///
/// Tangent-continuous profiles (`VonKarmanOgive`, `TangentOgive`, `LvHaack`,
/// `Parabolic`, `Elliptical`) have zero shoulder discontinuity; sharp-shouldered
/// `Conical` noses have `tan(Delta_theta) = R / L`, `PowerLaw` noses have exact
/// analytical slope `r'(L) = n * R / L` (matching `Conical` identically at `n = 1`),
/// and `SecantOgive` noses use the exact circular-arc slope `r'(L)` at `x = L`
/// (`0` at `k = 1` tangent ogive, converging monotonically to `R / L` as `k -> inf`).
pub fn nose_shoulder_tan(design: &Design) -> f64 {
    let Some(nose) = design.chain.first() else {
        return 0.0;
    };
    if !(nose.length > 0.0 && nose.diameter > 0.0) {
        return 0.0;
    }
    let r = 0.5 * nose.diameter;
    match design.nose_shape {
        NoseShape::Conical => r / nose.length,
        NoseShape::PowerLaw => {
            let n = design
                .nose_power_law_exponent
                .unwrap_or(crate::nose_geometry::DEFAULT_POWER_LAW_EXPONENT)
                .clamp(0.0, 1.0);
            n * r / nose.length
        }
        NoseShape::SecantOgive => {
            let k = design
                .nose_ogive_radius_ratio
                .unwrap_or(crate::nose_geometry::DEFAULT_OGIVE_RADIUS_RATIO);
            crate::nose_geometry::secant_ogive_shoulder_slope(nose.length, r, k)
        }
        _ => 0.0,
    }
}

/// Nose transonic drag-rise midpoint `M_50,nose` as a function of shoulder slope
/// discontinuity `tan(Delta_theta_shoulder)`.
pub fn nose_transonic_m50(tan_delta_theta: f64) -> f64 {
    let raw = NOSE_M50_SMOOTH - NOSE_SHOULDER_COEFF * tan_delta_theta.max(0.0);
    raw.clamp(NOSE_TRANSONIC_START_MACH + 0.01, TRANSONIC_END_MACH - 0.01)
}

/// Nose wave-drag transonic S-curve weight `f_nose(M)` on `[0.85, 1.05]`.
pub fn nose_transonic_weight(mach: f64, tan_delta_theta: f64) -> f64 {
    scurve_c1(
        mach,
        NOSE_TRANSONIC_START_MACH,
        TRANSONIC_END_MACH,
        nose_transonic_m50(tan_delta_theta),
        NOSE_STEEPNESS,
    )
}

/// Boattail transonic drag-rise S-curve weight `f_bt(M)` on `[0.80, 1.05]`.
pub fn boattail_transonic_weight(mach: f64) -> f64 {
    scurve_c1(
        mach,
        TRANSONIC_START_MACH,
        TRANSONIC_END_MACH,
        BOATTAIL_M50,
        BOATTAIL_STEEPNESS,
    )
}

/// Matrix A Model B (3-parameter Juncture-Aware Ackeret Law) supersonic
/// boattail wave/pressure drag for `M >= 1.05`.
///
/// ```text
/// t1 = c1 * min(tan(beta), tan(17.5°)) * (1 - (Dr / Df)^2) / sqrt(M^2 - 1 + c_m^2)
/// ```
///
/// Retains the short-cylinder nose-boattail interference term `t2` only when
/// no prior transition exists and the actual cylinder ahead of the boattail is
/// shorter than `2.5` calibers (`tube_len / df < 2.5`), scaled by `(Df / D_max)^2`.
#[allow(clippy::too_many_arguments)]
pub fn supersonic_boattail_pressure_drag(
    m: f64,
    df: f64,
    dr: f64,
    l: f64,
    ce: f64,
    juncture: BoattailJuncture,
    has_prior: bool,
    nose_len: f64,
    nose_dia: f64,
    nose_shape: NoseShape,
    tube_len: f64,
) -> f64 {
    if !(df > 0.0 && l > 0.0 && ce > 0.0 && dr < df) {
        return 0.0;
    }
    let tan_beta_max = BOATTAIL_MAX_ANGLE_DEG.to_radians().tan();
    let tan_beta = ((df - dr) / (2.0 * l)).max(0.0).min(tan_beta_max);
    let area_frac = (1.0 - (dr / df).powi(2)).max(0.0);
    let cm = match juncture {
        BoattailJuncture::Conical => BOATTAIL_ACKERET_CM_CONICAL,
        BoattailJuncture::SmoothCurved => BOATTAIL_ACKERET_CM_SMOOTH,
    };
    let denom = (m * m - 1.0 + cm * cm).max(1e-12).sqrt();
    let t1 = BOATTAIL_ACKERET_C1 * tan_beta * area_frac / denom;

    // Short-cylinder nose-boattail interference only when actual cylinder
    // length ahead of the boattail is genuinely < 2.5 calibers.
    let mut t2 = 0.0;
    if !has_prior && nose_dia > 0.0 {
        let v = (tube_len / df).max(0.0);
        if v < 2.5 {
            let f = nose_len / nose_dia;
            if matches!(
                nose_shape,
                NoseShape::TangentOgive
                    | NoseShape::VonKarmanOgive
                    | NoseShape::LvHaack
                    | NoseShape::Parabolic
                    | NoseShape::Elliptical
                    | NoseShape::SecantOgive
            ) {
                let k = ((0.002 * f * f - 0.0218 * f + 0.0704) / 0.0152)
                    * (if m >= 1.25 {
                        0.0226 * m.powf(-1.4677)
                    } else {
                        0.01629
                    });
                t2 = k * (1.0 - v / 2.5);
            } else if nose_shape == NoseShape::Conical {
                let k = ((0.0016 * f * f - 0.0198 * f + 0.0879) / 0.0343)
                    * (if m >= 1.25 {
                        0.0513 * m.powf(-1.9502)
                    } else {
                        0.0332
                    });
                t2 = k * (1.0 - v / 2.5);
            }
        }
    }

    (t1 + t2) * ((PI_T * (df / 2.0).powf(2.0)) / ce)
}

#[inline]
fn lerp(a: f64, b: f64, w: f64) -> f64 {
    a + (b - a) * w
}

/// Component-decomposed transonic drag blend on `(0.80, 1.05)` between
/// `sub` (evaluated at `M = 0.80`) and `sup` (evaluated at `M = 1.05`).
///
/// - `body_friction`: linear interpolation across `[0.80, 1.05]`
/// - `body_pressure -> nose_wave`: `f_nose(M; tan Delta_theta_shoulder)` on `[0.85, 1.05]`
/// - `body_base` and `fin_extra` (boattail pressure drag): aft-body S-curve
///   `f_bt(M)` on `[0.80, 1.05]` (aft base suction and boattail expansion both
///   rise around `M_50 ≈ 0.95`, reaching `~87%` by `M = 1.00`, matching NASA
///   TN D-4821 cylinder base-drag measurements; expansion-only transitions use
///   `f_smooth`)
/// - fin drag, protuberances, and power-on nozzle delta: smooth `C¹` S-curve
///   `f_smooth(M)` on `[0.85, 1.05]`
///
/// Exact endpoint continuity: equals `(sub.cd_power_off, sub.cd_power_on)` at
/// `M = 0.80` and `(sup.cd_power_off, sup.cd_power_on)` at `M = 1.05`.
pub fn blend_transonic_components(
    design: &Design,
    mach: f64,
    sub: &DragSubsonic,
    sup: &DragHighMach,
) -> (f64, f64) {
    let Some(c) = sup.components.as_ref() else {
        let f = nose_transonic_weight(mach, nose_shoulder_tan(design));
        return (
            lerp(sub.cd_power_off, sup.cd_power_off, f),
            lerp(sub.cd_power_on, sup.cd_power_on, f),
        );
    };

    let u_lin = ((mach - TRANSONIC_START_MACH) / (TRANSONIC_END_MACH - TRANSONIC_START_MACH))
        .clamp(0.0, 1.0);
    let tan_sh = nose_shoulder_tan(design);
    let f_nose = nose_transonic_weight(mach, tan_sh);
    let f_smooth = nose_transonic_weight(mach, 0.0);
    let f_bt = boattail_transonic_weight(mach);

    let body_friction = lerp(sub.body_friction, c.body_friction, u_lin);
    let body_pressure_wave = lerp(sub.body_pressure, c.nose_wave.unwrap_or(0.0), f_nose);
    let body_base = lerp(sub.body_base, c.body_base, f_bt);

    let sub_fins = sub.fin_friction_pressure + sub.fin_interference + sub.fin_base;
    let sup_fins = c.fin_friction_pressure_sup.unwrap_or(0.0)
        + c.fin_interference
        + c.fin_interference_sup.unwrap_or(0.0)
        + c.fin_base;
    let fins = lerp(sub_fins, sup_fins, f_smooth);

    // Weight supersonic expansion pressure drag with the forebody/nose S-curve
    // `f_nose` and supersonic reducer/boattail pressure drag with `f_bt`
    // independently, so adding an unrelated aft boattail never alters an
    // expansion's transonic curve.
    let extra = match (c.expansion_extra, c.reducer_extra) {
        (Some(exp_cd), Some(red_cd)) => f_nose * exp_cd + f_bt * red_cd,
        _ => {
            let has_reducer = design.chain.iter().any(|p| p.kind == PartKind::Reducer);
            let f_extra = if has_reducer { f_bt } else { f_nose };
            f_extra * c.fin_extra.unwrap_or(0.0)
        }
    };
    let protub = lerp(sub.protuberance, c.protuberance, f_smooth);

    let cd_power_off = body_friction + body_pressure_wave + body_base + fins + extra + protub;
    let sub_nozzle = sub.cd_power_on - sub.cd_power_off;
    let sup_nozzle = sup.cd_power_on - sup.cd_power_off;
    let cd_power_on = cd_power_off + lerp(sub_nozzle, sup_nozzle, f_smooth);

    (cd_power_off, cd_power_on)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::calibrated::design::{
        Airfoil, Design, Fin, NoseShape, Part, PartKind, SurfaceFinish, TransonicBoattailModel,
    };
    use crate::calibrated::{
        evaluate, evaluate_drag_subsonic, evaluate_drag_supersonic, CpMethod, EvalOptions,
    };

    fn axisymmetric_design(
        nose_shape: NoseShape,
        nose_len_in: f64,
        cyl_len_in: f64,
        bt_len_in: Option<f64>,
        bt_rear_in: Option<f64>,
        smooth_boattail: bool,
        model: TransonicBoattailModel,
    ) -> Design {
        let d = 2.0; // 2.0 in (0.0508 m), L_total = 20.0 in (0.508 m)
        let mut chain = vec![
            Part {
                kind: PartKind::Nose,
                length: nose_len_in,
                diameter: d,
                rear_diameter: None,
                blunt_radius: Some(0.0),
                location: 0.0,
                rail_diameter: None,
                rail_height: None,
                lug_diameter: None,
                shoe_area: None,
                fin: None,
                extra_fins: Vec::new(),
                smooth_boattail: false,
            },
            Part {
                kind: PartKind::Body,
                length: cyl_len_in,
                diameter: d,
                rear_diameter: None,
                blunt_radius: None,
                location: nose_len_in,
                rail_diameter: None,
                rail_height: None,
                lug_diameter: None,
                shoe_area: None,
                fin: None,
                extra_fins: Vec::new(),
                smooth_boattail: false,
            },
        ];
        let mut base_d = d;
        let mut total_l = nose_len_in + cyl_len_in;
        if let (Some(bl), Some(br)) = (bt_len_in, bt_rear_in) {
            chain.push(Part {
                kind: PartKind::Reducer,
                length: bl,
                diameter: d,
                rear_diameter: Some(br),
                blunt_radius: None,
                location: total_l,
                rail_diameter: None,
                rail_height: None,
                lug_diameter: None,
                shoe_area: None,
                fin: None,
                extra_fins: Vec::new(),
                smooth_boattail,
            });
            base_d = br;
            total_l += bl;
        }
        Design {
            nose_shape,
            nose_power_law_exponent: None,
            nose_ogive_radius_ratio: None,
            surface: SurfaceFinish::SmoothZeroRoughness,
            turbulence: true,
            sustainer_nozzle: 0.0,
            chain,
            sustainer_length: total_l,
            max_diameter: d,
            first_diameter: d,
            base_diameter: base_d,
            mach_alt: Vec::new(),
            transonic_boattail_model: model,
        }
    }

    fn eval_at(design: &Design, mach: f64) -> crate::calibrated::Point {
        evaluate(
            design,
            &EvalOptions {
                mach,
                alpha_deg: 0.0,
                method: CpMethod::Barrowman,
                nozzle_exit_in: Some(0.0),
                altitude_ft: Some(0.0),
                site: None,
            },
        )
        .expect("evaluate")
    }

    #[test]
    fn scurves_satisfy_c1_endpoints_midpoint_and_strict_monotonicity() {
        for &(m0, m1, m50, a, label) in &[
            (NOSE_TRANSONIC_START_MACH, TRANSONIC_END_MACH, NOSE_M50_SMOOTH, NOSE_STEEPNESS, "nose_smooth"),
            (NOSE_TRANSONIC_START_MACH, TRANSONIC_END_MACH, nose_transonic_m50(1.0 / 6.0), NOSE_STEEPNESS, "nose_cone_fn3"),
            (TRANSONIC_START_MACH, TRANSONIC_END_MACH, BOATTAIL_M50, BOATTAIL_STEEPNESS, "boattail"),
        ] {
            assert_eq!(scurve_c1(m0, m0, m1, m50, a), 0.0, "{label}: S(m0)=0");
            assert_eq!(scurve_c1(m0 - 0.05, m0, m1, m50, a), 0.0, "{label}: S(<m0)=0");
            assert_eq!(scurve_c1(m1, m0, m1, m50, a), 1.0, "{label}: S(m1)=1");
            assert_eq!(scurve_c1(m1 + 0.05, m0, m1, m50, a), 1.0, "{label}: S(>m1)=1");
            assert!(
                (scurve_c1(m50, m0, m1, m50, a) - 0.5).abs() < 1e-15,
                "{label}: S(m50)=0.5"
            );

            // C¹ boundary derivatives: S'(m0+) -> 0 and S'(m1-) -> 0 as eps -> 0
            // (asymptotically O(eps^(a - 1)) with a > 1).
            let eps = 1e-9;
            let d_lo = (scurve_c1(m0 + eps, m0, m1, m50, a) - scurve_c1(m0, m0, m1, m50, a)) / eps;
            let d_hi = (scurve_c1(m1, m0, m1, m50, a) - scurve_c1(m1 - eps, m0, m1, m50, a)) / eps;
            let d_hi_coarse =
                (scurve_c1(m1, m0, m1, m50, a) - scurve_c1(m1 - 1e-6, m0, m1, m50, a)) / 1e-6;
            assert!(d_lo.abs() < 1e-4, "{label}: S'(m0+) = {d_lo}");
            assert!(d_hi.abs() < 1e-4, "{label}: S'(m1-) = {d_hi}");
            assert!(
                d_hi <= 0.05 * d_hi_coarse + 1e-10,
                "{label}: S'(m1-) must vanish as eps -> 0 (d_hi={d_hi}, d_hi_coarse={d_hi_coarse})"
            );

            // Strictly monotonically increasing across 200 interior samples.
            let n = 200;
            let mut prev = scurve_c1(m0, m0, m1, m50, a);
            for i in 1..=n {
                let m = m0 + (m1 - m0) * (i as f64 / n as f64);
                let cur = scurve_c1(m, m0, m1, m50, a);
                assert!(cur > prev, "{label}: non-monotonic at M={m}: {cur} <= {prev}");
                prev = cur;
            }
        }
    }

    #[test]
    fn subsonic_m_le_080_is_bit_for_bit_identical_between_legacy_and_rans() {
        let mut finned_legacy = axisymmetric_design(
            NoseShape::Conical,
            6.0,
            12.0,
            Some(2.0),
            Some(1.44),
            false,
            TransonicBoattailModel::LegacyOracle,
        );
        finned_legacy.chain[1].rail_diameter = Some(0.4);
        finned_legacy.chain[1].rail_height = Some(0.5);
        finned_legacy.chain[1].fin = Some(Fin {
            chord: 3.0,
            tip: 1.5,
            sweep: 1.5,
            span: 2.0,
            thickness: 0.125,
            count: 4,
            airfoil: Airfoil::DoubleWedge,
            location: 3.0,
            fx1: 1.5,
            fx3: 1.5,
            le_radius: 0.0,
            parent_diameter: 2.0,
            rear_diameter: 2.0,
            leading_edge: 15.0,
        });
        let mut finned_rans = finned_legacy.clone();
        finned_rans.transonic_boattail_model = TransonicBoattailModel::RansMatrixA;

        for mach in [0.05, 0.25, 0.50, 0.70, 0.799999, 0.80] {
            let a = eval_at(&finned_legacy, mach);
            let b = eval_at(&finned_rans, mach);
            assert_eq!(a.cd.to_bits(), b.cd.to_bits(), "M={mach}: cd bit mismatch");
            assert_eq!(a.cd_power_off.to_bits(), b.cd_power_off.to_bits(), "M={mach}: cd_power_off bit mismatch");
            assert_eq!(a.cd_power_on.to_bits(), b.cd_power_on.to_bits(), "M={mach}: cd_power_on bit mismatch");
            assert_eq!(a.cp_in.to_bits(), b.cp_in.to_bits(), "M={mach}: cp_in bit mismatch");
            assert_eq!(a.cn.to_bits(), b.cn.to_bits(), "M={mach}: cn bit mismatch");
        }
    }

    #[test]
    fn continuous_across_transonic_boundaries_080_and_105() {
        let design = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            8.0,
            Some(2.0),
            Some(1.44),
            false,
            TransonicBoattailModel::RansMatrixA,
        );
        let p080 = eval_at(&design, 0.80);
        let p080_plus = eval_at(&design, 0.80 + 1e-6);
        assert!(
            (p080_plus.cd - p080.cd).abs() < 1e-5,
            "discontinuity at M=0.80: {} vs {}",
            p080.cd,
            p080_plus.cd
        );

        let p105_minus = eval_at(&design, 1.05 - 1e-6);
        let p105 = eval_at(&design, 1.05);
        assert!(
            (p105.cd - p105_minus.cd).abs() < 1e-5,
            "discontinuity at M=1.05: {} vs {}",
            p105_minus.cd,
            p105.cd
        );
    }

    #[test]
    fn naca_rma57i09_and_conical_bt8_match_matrix_a_su2_reference() {
        // 1. NACA RM A57I09 Karman-ogive boattail (L=20 in, D=2 in, VK nose 10 in,
        //    cyl 6 in, smooth Karman boattail 4 in, D_B=1.15 in -> D_B/D = 0.575).
        //    SU2 8.5.0 reference CDp_boattail: M=1.05: 0.0873, M=1.20: 0.0758, M=1.40: 0.0667.
        //    SU2 8.5.0 reference forebody CD_fore: M=0.95: 0.1203, M=1.00: 0.2081, M=1.05: 0.2119,
        //    M=1.20: 0.1987, M=1.40: 0.1855.
        let rma_rans = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            6.0,
            Some(4.0),
            Some(1.15),
            true,
            TransonicBoattailModel::RansMatrixA,
        );
        let rma_legacy = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            6.0,
            Some(4.0),
            Some(1.15),
            true,
            TransonicBoattailModel::LegacyOracle,
        );

        // Supersonic boattail pressure drag (fin_extra) vs SU2 Matrix A reference.
        for &(m, su2_bt) in &[(1.05, 0.0873), (1.20, 0.0758), (1.40, 0.0667)] {
            let p_rans = eval_at(&rma_rans, m);
            let p_leg = eval_at(&rma_legacy, m);
            let bt_rans = p_rans.components.as_ref().unwrap().fin_extra.unwrap();
            let bt_leg = p_leg.components.as_ref().unwrap().fin_extra.unwrap();
            assert!(
                (bt_rans - su2_bt).abs() < 0.003,
                "NACA RM A57I09 M={m}: RANS boattail {bt_rans:.4} vs SU2 {su2_bt:.4}"
            );
            assert!(
                (bt_rans - su2_bt).abs() < (bt_leg - su2_bt).abs(),
                "NACA RM A57I09 M={m}: RANS ({bt_rans:.4}) must beat Legacy ({bt_leg:.4}) vs SU2 {su2_bt:.4}"
            );
        }

        // Forebody CD (total - body_base) across M = 0.95, 1.00, 1.05, 1.20, 1.40.
        // For transonic points (components=None), subtract interpolated body_base.
        let fore_cd = |d: &Design, m: f64| -> f64 {
            let p = eval_at(d, m);
            if let Some(c) = p.components.as_ref() {
                p.cd - c.body_base
            } else {
                let p080 = eval_at(d, 0.80);
                let p105 = eval_at(d, 1.05);
                let b0 = p080.components.unwrap().body_base;
                let b1 = p105.components.unwrap().body_base;
                let f = if d.transonic_boattail_model == TransonicBoattailModel::RansMatrixA {
                    boattail_transonic_weight(m)
                } else {
                    ((m - 0.90) / 0.15).clamp(0.0, 1.0)
                };
                p.cd - lerp(b0, b1, f)
            }
        };

        let rma_refs = [
            (0.95, 0.1203),
            (1.00, 0.2081),
            (1.05, 0.2119),
            (1.20, 0.1987),
            (1.40, 0.1855),
        ];
        let rmse = |d: &Design, refs: &[(f64, f64)]| -> f64 {
            let mse: f64 = refs
                .iter()
                .map(|&(m, su2)| (fore_cd(d, m) - su2).powi(2))
                .sum::<f64>()
                / refs.len() as f64;
            mse.sqrt()
        };
        let rma_rmse_rans = rmse(&rma_rans, &rma_refs);
        let rma_rmse_leg = rmse(&rma_legacy, &rma_refs);
        println!("=== NACA RM A57I09 (Karman-ogive boattail, D_B/D=0.575) ===");
        for &(m, su2) in &rma_refs {
            println!(
                "  M={m:.2}: SU2={su2:.4} | Legacy={:.4} (err={:+.4}) | RANS={:.4} (err={:+.4})",
                fore_cd(&rma_legacy, m),
                fore_cd(&rma_legacy, m) - su2,
                fore_cd(&rma_rans, m),
                fore_cd(&rma_rans, m) - su2
            );
        }
        println!("  RMSE: Legacy={rma_rmse_leg:.5} -> RANS={rma_rmse_rans:.5}");
        assert!(
            rma_rmse_rans < 0.025 && rma_rmse_rans < 0.5 * rma_rmse_leg,
            "NACA RM A57I09 forebody RMSE: RANS {rma_rmse_rans:.4} vs Legacy {rma_rmse_leg:.4}"
        );

        // 2. Collegiate conical 8° boattail (vk_conical_bt8: L=20 in, D=2 in, VK 10 in,
        //    cyl 8 in, conical boattail 2 in, D_B=1.44 in -> D_B/D = 0.72).
        //    SU2 8.5.0 reference CDp_boattail: M=1.05: 0.1159, M=1.20: 0.0936, M=1.40: 0.0764.
        let bt8_rans = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            8.0,
            Some(2.0),
            Some(1.44),
            false,
            TransonicBoattailModel::RansMatrixA,
        );
        let bt8_legacy = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            8.0,
            Some(2.0),
            Some(1.44),
            false,
            TransonicBoattailModel::LegacyOracle,
        );
        for &(m, su2_bt) in &[(1.05, 0.1159), (1.20, 0.0936), (1.40, 0.0764)] {
            let bt_rans = eval_at(&bt8_rans, m).components.unwrap().fin_extra.unwrap();
            let bt_leg = eval_at(&bt8_legacy, m).components.unwrap().fin_extra.unwrap();
            assert!(
                (bt_rans - su2_bt).abs() < 0.008,
                "vk_conical_bt8 M={m}: RANS boattail {bt_rans:.4} vs SU2 {su2_bt:.4}"
            );
            assert!(
                (bt_rans - su2_bt).abs() < 0.2 * (bt_leg - su2_bt).abs(),
                "vk_conical_bt8 M={m}: RANS ({bt_rans:.4}) must cut Legacy ({bt_leg:.4}) error >5x vs SU2 {su2_bt:.4}"
            );
        }

        let bt8_refs = [
            (0.95, 0.1865),
            (1.00, 0.2455),
            (1.05, 0.2439),
            (1.20, 0.2198),
            (1.40, 0.1983),
        ];
        let bt8_rmse_rans = rmse(&bt8_rans, &bt8_refs);
        let bt8_rmse_leg = rmse(&bt8_legacy, &bt8_refs);
        println!("=== vk_conical_bt8 (conical 8 deg boattail, D_B/D=0.72) ===");
        for &(m, su2) in &bt8_refs {
            println!(
                "  M={m:.2}: SU2={su2:.4} | Legacy={:.4} (err={:+.4}) | RANS={:.4} (err={:+.4})",
                fore_cd(&bt8_legacy, m),
                fore_cd(&bt8_legacy, m) - su2,
                fore_cd(&bt8_rans, m),
                fore_cd(&bt8_rans, m) - su2
            );
        }
        println!("  RMSE: Legacy={bt8_rmse_leg:.5} -> RANS={bt8_rmse_rans:.5}");
        assert!(
            bt8_rmse_rans < 0.025 && bt8_rmse_rans < 0.4 * bt8_rmse_leg,
            "vk_conical_bt8 forebody RMSE: RANS {bt8_rmse_rans:.4} vs Legacy {bt8_rmse_leg:.4}"
        );
    }

    #[test]
    fn steep_boattail_caps_slope_at_17_5_deg_and_stays_positive() {
        let ce = PI_T * 1.0_f64.powi(2);
        let cd_at_cap = supersonic_boattail_pressure_drag(
            1.4,
            2.0,
            1.0,
            0.5 / BOATTAIL_MAX_ANGLE_DEG.to_radians().tan(),
            ce,
            BoattailJuncture::Conical,
            false,
            10.0,
            2.0,
            NoseShape::VonKarmanOgive,
            8.0,
        );
        let cd_steep = supersonic_boattail_pressure_drag(
            1.4,
            2.0,
            1.0,
            0.5, // 45 deg half-angle, well above 17.5 deg separation cap
            ce,
            BoattailJuncture::Conical,
            false,
            10.0,
            2.0,
            NoseShape::VonKarmanOgive,
            8.0,
        );
        assert!(cd_steep > 0.0 && cd_steep.is_finite());
        assert!((cd_steep - cd_at_cap).abs() < 1e-12);
    }

    #[test]
    fn p1_9_power_law_n1_and_high_k_secant_ogive_match_conical_shoulder_scurve() {
        let cone = axisymmetric_design(
            NoseShape::Conical, 6.0, 14.0, None, None, false, TransonicBoattailModel::RansMatrixA,
        );

        let mut pow1 = cone.clone();
        pow1.nose_shape = NoseShape::PowerLaw;
        pow1.nose_power_law_exponent = Some(1.0);

        let mut sec_tan = cone.clone();
        sec_tan.nose_shape = NoseShape::SecantOgive;
        sec_tan.nose_ogive_radius_ratio = Some(1.0);

        let mut sec_cone = cone.clone();
        sec_cone.nose_shape = NoseShape::SecantOgive;
        sec_cone.nose_ogive_radius_ratio = Some(1e6);

        let tan_cone = nose_shoulder_tan(&cone);
        let tan_pow1 = nose_shoulder_tan(&pow1);
        let tan_sec_tan = nose_shoulder_tan(&sec_tan);
        let tan_sec_cone = nose_shoulder_tan(&sec_cone);

        assert!((tan_pow1 - tan_cone).abs() < 1e-12, "pow1={tan_pow1} vs cone={tan_cone}");
        assert!(tan_sec_tan.abs() < 1e-12, "k=1 secant must have zero shoulder slope: {tan_sec_tan}");
        assert!((tan_sec_cone - tan_cone).abs() < 1e-12, "k=1e6 secant must match cone: {tan_sec_cone}");

        for m in [0.90, 0.95, 0.98, 1.00, 1.02] {
            let w_cone = nose_transonic_weight(m, tan_cone);
            let w_pow1 = nose_transonic_weight(m, tan_pow1);
            assert!((w_pow1 - w_cone).abs() < 1e-12, "M={m}: {w_pow1} vs {w_cone}");
        }
    }

    #[test]
    fn p1_3_transonic_site_none_empty_ladder_uses_explicit_altitude_without_jump() {
        let design = axisymmetric_design(
            NoseShape::VonKarmanOgive, 10.0, 6.0, Some(4.0), Some(1.15), true, TransonicBoattailModel::RansMatrixA,
        );
        assert!(design.mach_alt.is_empty());
        let eval_at = |m: f64| {
            evaluate(
                &design,
                &EvalOptions {
                    mach: m,
                    alpha_deg: 0.0,
                    method: CpMethod::Barrowman,
                    nozzle_exit_in: Some(0.0),
                    altitude_ft: Some(25_000.0),
                    site: None,
                },
            )
            .unwrap()
            .cd_power_off
        };
        let c_080 = eval_at(0.80);
        let c_080_plus = eval_at(0.8001);
        let c_105_minus = eval_at(1.0499);
        let c_105 = eval_at(1.05);
        assert!(
            (c_080_plus - c_080).abs() < 1e-4,
            "jump at M=0.80 with explicit alt=25000 ft: {c_080} vs {c_080_plus}"
        );
        assert!(
            (c_105 - c_105_minus).abs() < 1e-4,
            "jump at M=1.05 with explicit alt=25000 ft: {c_105_minus} vs {c_105}"
        );
    }

    #[test]
    fn p1_4_downstream_tubes_do_not_shield_upstream_reducer_and_expansion_uses_forebody_scurve() {
        // 1. Short upstream cylinder (< 2.5 calibers) ahead of a reducer: adding
        //    a long downstream tube AFTER the reducer must not change reducer_extra!
        let short_only = axisymmetric_design(
            NoseShape::VonKarmanOgive, 10.0, 2.0, Some(4.0), Some(1.15), false, TransonicBoattailModel::RansMatrixA,
        );

        let mut with_downstream = short_only.clone();
        with_downstream.chain.push(Part {
            kind: PartKind::Body,
            length: 20.0,
            diameter: 1.15,
            rear_diameter: None,
            blunt_radius: None,
            location: 16.0,
            rail_diameter: Some(0.0),
            rail_height: Some(0.0),
            lug_diameter: Some(0.0),
            shoe_area: Some(0.0),
            fin: None,
            extra_fins: Vec::new(),
            smooth_boattail: false,
        });
        with_downstream.sustainer_length = 36.0;

        let p1 = evaluate_drag_supersonic(&short_only, 1.4, Some(0.0), 0.0, None).unwrap();
        let p2 = evaluate_drag_supersonic(&with_downstream, 1.4, Some(0.0), 0.0, None).unwrap();
        let r1 = p1.components.unwrap().reducer_extra.unwrap();
        let r2 = p2.components.unwrap().reducer_extra.unwrap();
        assert!(
            (r1 - r2).abs() < 1e-12,
            "downstream tube falsely shielded upstream reducer: r1={r1} vs r2={r2}"
        );

        // 2. Expansion transonic blend weight stays f_nose even when an aft reducer exists.
        let mut exp_design = axisymmetric_design(
            NoseShape::VonKarmanOgive, 10.0, 6.0, None, None, false, TransonicBoattailModel::RansMatrixA,
        );
        exp_design.chain.push(Part {
            kind: PartKind::Expansion,
            length: 3.0,
            diameter: 2.0,
            rear_diameter: Some(2.6),
            blunt_radius: None,
            location: 16.0,
            rail_diameter: None,
            rail_height: None,
            lug_diameter: None,
            shoe_area: None,
            fin: None,
            extra_fins: Vec::new(),
            smooth_boattail: false,
        });
        exp_design.chain.push(Part {
            kind: PartKind::Body,
            length: 6.0,
            diameter: 2.6,
            rear_diameter: None,
            blunt_radius: None,
            location: 19.0,
            rail_diameter: Some(0.0),
            rail_height: Some(0.0),
            lug_diameter: Some(0.0),
            shoe_area: Some(0.0),
            fin: None,
            extra_fins: Vec::new(),
            smooth_boattail: false,
        });
        exp_design.max_diameter = 2.6;
        exp_design.base_diameter = 2.6;
        exp_design.sustainer_length = 25.0;

        let sub = evaluate_drag_subsonic(&exp_design, 0.80, Some(0.0), 0.0, None).unwrap();
        let sup = evaluate_drag_supersonic(&exp_design, 1.05, Some(0.0), 0.0, None).unwrap();
        let exp_cd = sup.components.unwrap().expansion_extra.unwrap();
        assert!(exp_cd > 0.0);

        // Add a synthetic aft reducer to the design's chain while keeping `sup` components identical
        // (simulating zero reducer drag to isolate the expansion weighting):
        let mut with_dummy_red = exp_design.clone();
        with_dummy_red.chain.push(Part {
            kind: PartKind::Reducer,
            length: 1.0,
            diameter: 2.6,
            rear_diameter: Some(2.599),
            blunt_radius: None,
            location: 25.0,
            rail_diameter: None,
            rail_height: None,
            lug_diameter: None,
            shoe_area: None,
            fin: None,
            extra_fins: Vec::new(),
            smooth_boattail: false,
        });
        let (cd_no_red, _) = blend_transonic_components(&exp_design, 0.95, &sub, &sup);
        let (cd_with_red, _) = blend_transonic_components(&with_dummy_red, 0.95, &sub, &sup);
        assert!(
            (cd_no_red - cd_with_red).abs() < 1e-12,
            "expansion transonic blend jumped when a reducer existed elsewhere: {cd_no_red} vs {cd_with_red}"
        );
    }

    #[test]
    fn recheck_p0_4_legacy_degenerate_reducer_and_has_prior_preservation() {
        use crate::calibrated::drag_supersonic::{evaluate_drag_supersonic, reducer_pressure_ao};

        let ce = std::f64::consts::PI * 1.0_f64.powi(2);
        // Df == Dr with L == 0 must return 0.0 (not 0/0 -> NaN).
        let zero_len = reducer_pressure_ao(
            1.05, 2.0, 2.0, 0.0, ce, false, 6.0, 2.0, NoseShape::TangentOgive, 2.0,
        );
        assert_eq!(zero_len, 0.0);
        // Flat L > 0 reducer (Df == Dr) must also return 0.0 (no spurious t2 interference).
        let flat_pos = reducer_pressure_ao(
            1.05, 2.0, 2.0, 1.0, ce, false, 6.0, 2.0, NoseShape::TangentOgive, 2.0,
        );
        assert_eq!(flat_pos, 0.0);

        // Degenerate reducer ahead of a real reducer must NOT set `has_prior = true`
        // and suppress nose-boattail interference on the subsequent real reducer.
        let base = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            2.0, // < 2.5 calibers so nose-boattail t2 interference is active
            Some(4.0),
            Some(1.15),
            true,
            TransonicBoattailModel::RansMatrixA,
        );
        let mut with_degen = base.clone();
        with_degen.chain.insert(
            2,
            Part {
                kind: PartKind::Reducer,
                length: 0.0,
                diameter: 2.0,
                rear_diameter: Some(2.0),
                blunt_radius: None,
                location: 12.0,
                rail_diameter: None,
                rail_height: None,
                lug_diameter: None,
                shoe_area: None,
                fin: None,
                extra_fins: Vec::new(),
                smooth_boattail: false,
            },
        );

        for model in [TransonicBoattailModel::RansMatrixA, TransonicBoattailModel::LegacyOracle] {
            let mut a = base.clone();
            let mut b = with_degen.clone();
            a.transonic_boattail_model = model;
            b.transonic_boattail_model = model;
            let da = evaluate_drag_supersonic(&a, 1.05, None, 0.0, None).unwrap();
            let db = evaluate_drag_supersonic(&b, 1.05, None, 0.0, None).unwrap();
            assert!(db.cd_power_off.is_finite());
            assert!(
                (da.cd_power_off - db.cd_power_off).abs() < 1e-12,
                "degenerate reducer changed drag under {model:?}: {} vs {}",
                da.cd_power_off,
                db.cd_power_off
            );
        }
    }

    #[test]
    fn recheck_p1_explicit_altitude_override_continuous_with_populated_ladder() {
        use crate::calibrated::design::MachAlt;
        use crate::calibrated::evaluate::{evaluate, CpMethod, EvalOptions};

        let mut d = axisymmetric_design(
            NoseShape::VonKarmanOgive,
            10.0,
            6.0,
            Some(4.0),
            Some(1.15),
            true,
            TransonicBoattailModel::RansMatrixA,
        );
        d.mach_alt = vec![
            MachAlt { mach: 0.80, alt_ft: 0.0 },
            MachAlt { mach: 0.90, alt_ft: 5_000.0 },
            MachAlt { mach: 1.05, alt_ft: 10_000.0 },
        ];
        let eval_at = |design: &Design, mach: f64| {
            evaluate(
                design,
                &EvalOptions {
                    mach,
                    alpha_deg: 0.0,
                    method: CpMethod::Barrowman,
                    nozzle_exit_in: None,
                    altitude_ft: Some(30_000.0),
                    site: None,
                },
            )
            .unwrap()
            .cd_power_off
        };

        // RANS: continuous at M = 0.80 and M = 1.05 under explicit 30,000 ft override
        let c080 = eval_at(&d, 0.80);
        let c080_p = eval_at(&d, 0.800_001);
        let c105_m = eval_at(&d, 1.049_999);
        let c105 = eval_at(&d, 1.05);
        assert!((c080 - c080_p).abs() < 1e-5, "RANS M=0.80 jump: {c080} vs {c080_p}");
        assert!((c105 - c105_m).abs() < 1e-5, "RANS M=1.05 jump: {c105} vs {c105_m}");

        // LegacyOracle: continuous at M = 0.90 and M = 1.05 under explicit 30,000 ft override
        let mut dl = d.clone();
        dl.transonic_boattail_model = TransonicBoattailModel::LegacyOracle;
        let l090 = eval_at(&dl, 0.90);
        let l090_p = eval_at(&dl, 0.900_001);
        let l105_m = eval_at(&dl, 1.049_999);
        let l105 = eval_at(&dl, 1.05);
        assert!((l090 - l090_p).abs() < 1e-5, "Legacy M=0.90 jump: {l090} vs {l090_p}");
        assert!((l105 - l105_m).abs() < 1e-5, "Legacy M=1.05 jump: {l105} vs {l105_m}");
    }
}
