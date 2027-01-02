//! Shared analytical & numerical geometry for extended nosecone profiles:
//! - LV-Haack (Haack series with C = 1/3)
//! - Power Law (`r(x) = R * (x/L)^n`, `n in [0, 1]`, default 0.5)
//! - Secant Ogive (circular arc through `(0, 0)` and `(L, R)` of radius
//!   `rho = k * rho_tan`, `k >= 1.0`, default 1.5; `k = 1` is tangent ogive
//!   and `k -> infinity` approaches conical).
//!
//! Used by `mass`, `aero`, and `calibrated` so mass properties, Barrowman CP,
//! wetted area, and aerodynamic profile radii stay mathematically consistent.

use std::f64::consts::PI;

/// Default Power Law exponent `n` when omitted (`r(x) = R * (x/L)^0.5`).
pub const DEFAULT_POWER_LAW_EXPONENT: f64 = 0.5;
/// Default Secant Ogive radius ratio `k = rho / rho_tan` when omitted.
pub const DEFAULT_OGIVE_RADIUS_RATIO: f64 = 1.5;

/// Positive half of 16-point Gauss-Legendre quadrature nodes and weights on `[-1, 1]`.
const GL16_HALF: [(f64, f64); 8] = [
    (0.09501250983763744, 0.18945061045506850),
    (0.28160355077925891, 0.18260341504492359),
    (0.45801677765722739, 0.16915651939500254),
    (0.61787624440264375, 0.14959598881657673),
    (0.75540440835500303, 0.12462897125553387),
    (0.86563120238783174, 0.09515851168249278),
    (0.94457502307323258, 0.06225352393864789),
    (0.98940093499164993, 0.027152459411754095),
];

/// Validate an optional Power Law exponent (`[0.0, 1.0]`, default `0.5`).
pub fn resolve_power_law_exponent(raw: Option<f64>) -> Result<f64, String> {
    let n = raw.unwrap_or(DEFAULT_POWER_LAW_EXPONENT);
    if !n.is_finite() || !(0.0..=1.0).contains(&n) {
        return Err(format!(
            "vehicle geometry: power-law shapeParameter must be finite in [0, 1] (got {n})"
        ));
    }
    Ok(n)
}

/// Validate an optional Secant Ogive radius ratio (`>= 1.0`, default `1.5`).
pub fn resolve_ogive_radius_ratio(raw: Option<f64>) -> Result<f64, String> {
    let k = raw.unwrap_or(DEFAULT_OGIVE_RADIUS_RATIO);
    if !k.is_finite() || k < 1.0 {
        return Err(format!(
            "vehicle geometry: secant ogive ogiveRadiusRatio must be finite and >= 1.0 (got {k})"
        ));
    }
    Ok(k)
}

/// LV-Haack (Haack series, `C = 1/3`) profile radius at fractional station `u in [0, 1]`.
pub fn lv_haack_radius(base_radius: f64, u: f64) -> f64 {
    let u = u.clamp(0.0, 1.0);
    let theta = (1.0 - 2.0 * u).clamp(-1.0, 1.0).acos();
    let sin_th = theta.sin();
    let val = (theta - (2.0 * theta).sin() / 2.0 + (1.0 / 3.0) * sin_th * sin_th * sin_th).max(0.0);
    (base_radius / PI.sqrt()) * val.sqrt()
}

/// Exact LV-Haack volume fraction `V / (pi * R^2 * L) = 9/16` and solid CG fraction `2/3`.
pub fn lv_haack_volume_and_cg_frac() -> (f64, f64) {
    (9.0 / 16.0, 2.0 / 3.0)
}

/// Exact Barrowman LV-Haack CP fraction `1 - V / (pi * R^2 * L) = 7/16 = 0.4375`.
pub fn lv_haack_cp_frac() -> f64 {
    7.0 / 16.0
}

/// Power Law profile radius `R * u^n` at fractional station `u in [0, 1]`.
pub fn power_law_radius(base_radius: f64, n: f64, u: f64) -> f64 {
    let u = u.clamp(0.0, 1.0);
    let n = n.clamp(0.0, 1.0);
    if n == 0.0 {
        return if u == 0.0 { 0.0 } else { base_radius };
    }
    base_radius * u.powf(n)
}

/// Exact Power Law volume fraction `1 / (2n + 1)` and solid CG fraction `(2n + 1) / (2n + 2)`.
pub fn power_law_volume_and_cg_frac(n: f64) -> (f64, f64) {
    let n = n.clamp(0.0, 1.0);
    (1.0 / (2.0 * n + 1.0), (2.0 * n + 1.0) / (2.0 * n + 2.0))
}

/// Exact Barrowman Power Law CP fraction `2n / (2n + 1)`.
pub fn power_law_cp_frac(n: f64) -> f64 {
    let n = n.clamp(0.0, 1.0);
    (2.0 * n) / (2.0 * n + 1.0)
}

/// Smooth monotonic blend weight `w(k) = 1 - 1/k in [0, 1)` from tangent ogive
/// (`k = 1 => w = 0`) toward conical (`k -> infinity => w -> 1`).
///
/// Matches the circular-arc curvature ratio `kappa / kappa_tan = 1 / k`.
pub fn secant_ogive_blend_weight(k: f64) -> f64 {
    if !k.is_finite() {
        return 1.0;
    }
    let k_clamped = k.max(1.0);
    1.0 - 1.0 / k_clamped
}

/// Threshold above which a secant ogive circular arc is indistinguishable from
/// a straight cone (`sagitta / R <= 2.5e-7`) and is evaluated via the exact
/// conical limit directly, preventing `rho^2` overflow for arbitrarily large
/// finite `k` (e.g. `k = 1e160`).
pub const SECANT_OGIVE_CONE_LIMIT_K: f64 = 1e6;

/// Circle parameters `(rho, x_c, y_neg)` for the convex circular arc of radius
/// `rho = k * rho_tan` passing through `(0, 0)` and `(L, R)`.
///
/// Uses overflow-free `hypot` and dimensionless ratio `q = chord / (2 * rho)`
/// so intermediate squares never overflow for any `k < SECANT_OGIVE_CONE_LIMIT_K`.
fn secant_ogive_circle(length: f64, base_radius: f64, k: f64) -> (f64, f64, f64) {
    let l = length;
    let r = base_radius;
    let k_eff = k.max(1.0).max(r / l);
    let chord = crate::v8_math::js_hypot(l, r);
    let rho_tan = (0.5 * chord) * (chord / r);
    let rho = k_eff * rho_tan;
    let q = (0.5 * chord) / rho;
    let h = rho * (1.0 - q * q).max(0.0).sqrt();
    let x_c = 0.5 * l + h * (r / chord);
    let y_neg = (h * (l / chord) - 0.5 * r).max(0.0);
    (rho, x_c, y_neg)
}

/// Exact secant ogive shoulder slope `r'(L) = tan(Delta_theta_shoulder) >= 0`
/// at the nose-cylinder junction `x = L`.
///
/// Equals `0.0` for tangent ogive (`k = 1.0`) and converges monotonically to
/// the exact conical slope `R / L` for `k >= SECANT_OGIVE_CONE_LIMIT_K`.
pub fn secant_ogive_shoulder_slope(length: f64, base_radius: f64, k: f64) -> f64 {
    if !(length > 0.0) || !(base_radius > 0.0) {
        return 0.0;
    }
    if !k.is_finite() || k >= SECANT_OGIVE_CONE_LIMIT_K {
        return base_radius / length;
    }
    let (_, x_c, y_neg) = secant_ogive_circle(length, base_radius, k);
    let denom = base_radius + y_neg;
    if denom > 0.0 {
        ((x_c - length) / denom).max(0.0)
    } else {
        base_radius / length
    }
}

/// Exact secant ogive profile radius `r(x)` at axial station `x in [0, L]`.
///
/// Uses the exact conical limit for `k >= SECANT_OGIVE_CONE_LIMIT_K` and the
/// rationalized overflow-free identity below it, satisfying `r(0) = 0`,
/// `r(L) = R`, tangent ogive at `k = 1`, and exact cone as `k -> infinity`.
pub fn secant_ogive_radius(length: f64, base_radius: f64, k: f64, x: f64) -> f64 {
    if !(length > 0.0) || !(base_radius > 0.0) {
        return 0.0;
    }
    let x = x.clamp(0.0, length);
    if x == 0.0 {
        return 0.0;
    }
    if x == length {
        return base_radius;
    }
    if !k.is_finite() || k >= SECANT_OGIVE_CONE_LIMIT_K {
        return base_radius * (x / length);
    }
    let (_, x_c, y_neg) = secant_ogive_circle(length, base_radius, k);
    let num = x * (2.0 * x_c - x);
    let rad = y_neg.hypot(num.max(0.0).sqrt());
    let denom = rad + y_neg;
    if denom > 0.0 {
        (num / denom).clamp(0.0, base_radius)
    } else {
        base_radius * (x / length)
    }
}

/// Numerical (16-point Gauss-Legendre) geometric properties of a secant ogive.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SecantOgiveProperties {
    /// Solid volume of revolution `pi * int_0^L r(x)^2 dx`.
    pub volume: f64,
    /// Solid centroid from nose tip `(int_0^L x r(x)^2 dx) / (int_0^L r(x)^2 dx)`.
    pub solid_cg: f64,
    /// Solid centroid fraction `solid_cg / L`.
    pub solid_cg_frac: f64,
    /// Wetted surface area `2 * pi * int_0^L r(x) * sqrt(1 + r'(x)^2) dx`.
    pub wetted_area: f64,
    /// Planform area `2 * int_0^L r(x) dx`.
    pub planform_area: f64,
    /// Planform centroid from nose tip `(int_0^L x r(x) dx) / (int_0^L r(x) dx)`.
    pub planform_centroid: f64,
    /// Barrowman slender-body CP fraction `1 - V / (pi * R^2 * L)`.
    pub cp_fraction: f64,
}

/// Compute volume, CG, wetted area, planform area/centroid, and Barrowman CP
/// fraction of a secant ogive using 16-point Gauss-Legendre quadrature.
pub fn secant_ogive_properties(length: f64, base_radius: f64, k: f64) -> SecantOgiveProperties {
    let l = length;
    let r_base = base_radius;
    if !(l > 0.0) || !(r_base > 0.0) {
        return SecantOgiveProperties {
            volume: 0.0,
            solid_cg: 0.5 * l.max(0.0),
            solid_cg_frac: 0.5,
            wetted_area: 0.0,
            planform_area: 0.0,
            planform_centroid: 0.5 * l.max(0.0),
            cp_fraction: 0.5,
        };
    }
    if !k.is_finite() || k >= SECANT_OGIVE_CONE_LIMIT_K {
        return SecantOgiveProperties {
            volume: (PI / 3.0) * r_base * r_base * l,
            solid_cg: 0.75 * l,
            solid_cg_frac: 0.75,
            wetted_area: PI * r_base * l.hypot(r_base),
            planform_area: r_base * l,
            planform_centroid: (2.0 / 3.0) * l,
            cp_fraction: 2.0 / 3.0,
        };
    }
    let (rho, x_c, y_neg) = secant_ogive_circle(l, r_base, k);

    let mut int_r = 0.0;
    let mut int_xr = 0.0;
    let mut int_r2 = 0.0;
    let mut int_xr2 = 0.0;
    let mut int_wetted = 0.0;

    let half_l = 0.5 * l;
    for &(node, weight) in &GL16_HALF {
        let w = half_l * weight;
        for sign in [-1.0_f64, 1.0_f64] {
            let x = half_l * (1.0 + sign * node);
            let num = x * (2.0 * x_c - x);
            let rad = crate::v8_math::js_hypot(y_neg, num.max(0.0).sqrt());
            let denom = rad + y_neg;
            let r = if denom > 0.0 {
                (num / denom).clamp(0.0, r_base)
            } else {
                r_base * (x / l)
            };
            // On the circle (x - x_c)^2 + (r + y_neg)^2 = rho^2,
            // sqrt(1 + r'(x)^2) = rho / (r + y_neg) = rho / rad.
            let ds_dx = if rad > 0.0 { rho / rad } else { 1.0 };

            let r2 = r * r;
            int_r += w * r;
            int_xr += w * x * r;
            int_r2 += w * r2;
            int_xr2 += w * x * r2;
            int_wetted += w * r * ds_dx;
        }
    }

    let volume = PI * int_r2;
    let solid_cg = if int_r2 > 0.0 { int_xr2 / int_r2 } else { 0.5 * l };
    let wetted_area = 2.0 * PI * int_wetted;
    let planform_area = 2.0 * int_r;
    let planform_centroid = if int_r > 0.0 { int_xr / int_r } else { 0.5 * l };
    let cyl_vol = PI * r_base * r_base * l;
    let cp_fraction = if cyl_vol > 0.0 {
        1.0 - volume / cyl_vol
    } else {
        0.5
    };

    SecantOgiveProperties {
        volume,
        solid_cg,
        solid_cg_frac: if l > 0.0 { solid_cg / l } else { 0.5 },
        wetted_area,
        planform_area,
        planform_centroid,
        cp_fraction,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secant_ogive_endpoints_positivity_and_limits() {
        let l = 0.30;
        let r = 0.05;
        let rho_tan = (r * r + l * l) / (2.0 * r);

        // Exact endpoints and strict positivity on (0, L] across k values.
        for k in [1.0, 1.25, 1.5, 2.0, 5.0, 100.0, 1e6] {
            assert_eq!(secant_ogive_radius(l, r, k, 0.0), 0.0);
            assert_eq!(secant_ogive_radius(l, r, k, l), r);
            let mut prev = 0.0;
            for i in 1..=20 {
                let x = l * (i as f64) / 20.0;
                let rx = secant_ogive_radius(l, r, k, x);
                assert!(rx > prev && rx <= r + 1e-15, "k={k} x={x}: rx={rx} prev={prev}");
                prev = rx;
            }
        }

        // k = 1.0 matches tangent ogive to machine precision.
        for i in 0..=20 {
            let x = l * (i as f64) / 20.0;
            let dx = l - x;
            let r_tan = (rho_tan * rho_tan - dx * dx).max(0.0).sqrt() + r - rho_tan;
            let r_sec = secant_ogive_radius(l, r, 1.0, x);
            assert!((r_sec - r_tan).abs() < 1e-14, "x={x}: sec={r_sec} tan={r_tan}");
        }

        // Large k converges smoothly to conical R * x / L without cancellation.
        for i in 1..20 {
            let x = l * (i as f64) / 20.0;
            let r_cone = r * (x / l);
            let r_sec = secant_ogive_radius(l, r, 1e6, x);
            assert!((r_sec - r_cone).abs() < 1e-7, "x={x}: sec={r_sec} cone={r_cone}");
        }
    }

    #[test]
    fn secant_ogive_quadrature_matches_tangent_ogive_and_conical_exact_formulas() {
        let l = 0.30;
        let r = 0.05;
        let d = 2.0 * r;

        // k = 1.0: wetted area matches exact analytical tangent-ogive surface area.
        let p_tan = secant_ogive_properties(l, r, 1.0);
        let r2 = d / 4.0 + l * l / d;
        let exact_tan_wetted = 2.0 * PI * r2 * (l - (r2 - r) * (l / r2).asin());
        assert!(
            ((p_tan.wetted_area - exact_tan_wetted) / exact_tan_wetted).abs() < 1e-12,
            "tan wetted: got {}, exact {exact_tan_wetted}",
            p_tan.wetted_area
        );
        // Barrowman CP fraction for L/D = 3 tangent ogive is ~0.466.
        assert!((p_tan.cp_fraction - 0.465).abs() < 0.005, "tan cp_frac={}", p_tan.cp_fraction);

        // Large k: volume, CG, wetted area, planform, and CP converge to exact cone.
        let p_cone = secant_ogive_properties(l, r, 1e6);
        let exact_cone_vol = (1.0 / 3.0) * PI * r * r * l;
        let exact_cone_wetted = PI * r * (r * r + l * l).sqrt();
        assert!(((p_cone.volume - exact_cone_vol) / exact_cone_vol).abs() < 1e-5);
        assert!((p_cone.solid_cg_frac - 0.75).abs() < 1e-5);
        assert!(((p_cone.wetted_area - exact_cone_wetted) / exact_cone_wetted).abs() < 1e-5);
        assert!(((p_cone.planform_area - 0.5 * l * d) / (0.5 * l * d)).abs() < 1e-5);
        assert!((p_cone.planform_centroid / l - 2.0 / 3.0).abs() < 1e-5);
        assert!((p_cone.cp_fraction - 2.0 / 3.0).abs() < 1e-5);

        // Monotonic CP transition from tangent ogive (~0.466) toward conical (0.667) as k grows.
        let ks = [1.0, 1.25, 1.5, 2.0, 4.0, 10.0, 100.0];
        let cps: Vec<f64> = ks.iter().map(|&k| secant_ogive_properties(l, r, k).cp_fraction).collect();
        for w in cps.windows(2) {
            assert!(w[1] > w[0], "CP fraction must increase monotonically with k: {cps:?}");
        }
    }

    #[test]
    fn lv_haack_and_power_law_profiles_and_integrals() {
        let r = 0.05;
        assert_eq!(lv_haack_radius(r, 0.0), 0.0);
        assert!((lv_haack_radius(r, 1.0) - r).abs() < 1e-15);
        assert!(lv_haack_radius(r, 0.5) > 0.0);

        // PowerLaw n=1 matches cone; n=0.5 matches paraboloid.
        assert!((power_law_radius(r, 1.0, 0.4) - r * 0.4).abs() < 1e-15);
        assert!((power_law_radius(r, 0.5, 0.25) - r * 0.5).abs() < 1e-15);
        assert!((power_law_cp_frac(1.0) - 2.0 / 3.0).abs() < 1e-15);
        assert!((power_law_cp_frac(0.5) - 0.5).abs() < 1e-15);
        assert_eq!(power_law_volume_and_cg_frac(1.0), (1.0 / 3.0, 0.75));
        assert_eq!(power_law_volume_and_cg_frac(0.5), (0.5, 2.0 / 3.0));
    }

    #[test]
    fn p0_3_secant_ogive_extreme_large_k_stays_finite_and_matches_cone() {
        let l = 0.30;
        let r = 0.05;
        let k = 1e160;
        let r_mid = secant_ogive_radius(l, r, k, 0.15);
        assert!(r_mid.is_finite() && (r_mid - 0.025).abs() < 1e-12, "r_mid={r_mid}");
        let props = secant_ogive_properties(l, r, k);
        assert!(props.volume.is_finite() && props.volume > 0.0);
        assert!(props.solid_cg.is_finite() && (props.solid_cg_frac - 0.75).abs() < 1e-12);
        assert!(props.wetted_area.is_finite() && props.wetted_area > 0.0);
        assert!(props.planform_area.is_finite() && props.planform_centroid.is_finite());
        assert!(props.cp_fraction.is_finite() && (props.cp_fraction - 2.0 / 3.0).abs() < 1e-12);
        let slope = secant_ogive_shoulder_slope(l, r, k);
        assert!(slope.is_finite() && (slope - r / l).abs() < 1e-12);
        // Tangent ogive k = 1.0 has zero shoulder slope.
        assert!(secant_ogive_shoulder_slope(l, r, 1.0).abs() < 1e-12);
    }
}
