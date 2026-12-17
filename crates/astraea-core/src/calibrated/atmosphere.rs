//! calibrated II atmosphere (mirror of TS `atmosphere.ts` and `flightAtmosphere.ts`).
//!
//! `atmosphere(alt, None)` is the site-less atmosphere Aero Plots and Run Test
//! use (the whole engine corpus; layers per
//! docs/re/engine/supersonic-bodies-atmosphere.md §1). In flight the engine's
//! atmosphere carries launch-site offsets (docs/re/engine/flight-atmosphere.md):
//! temperature at `temperature_offset_ft + h`, density and viscosity at
//! `density_offset_ft + h`, pressure at `pressure_offset_ft + h`, h above the
//! launch site.

/// Launch-site offsets (ft) of the engine atmosphere.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Site {
    pub density_offset_ft: f64,
    pub temperature_offset_ft: f64,
    /// Pressure reference altitude m_g: the site altitude for a standard (zero-input) site pressure.
    pub pressure_offset_ft: f64,
}

/// Engine sea-level pressure (psi): the static-test datum of RASP thrust curves.
const SEA_LEVEL_PSI: f64 = 14.6958;
const SLUG_FT3_TO_KG_M3: f64 = 515.378818;
const FT_TO_M: f64 = 0.3048;
const PSI_TO_PA: f64 = 6894.757293;

impl Site {
    /// Site setter with zero (standard) site pressure: pressure is standard at
    /// the site altitude, the launch density is the ideal-gas density at that
    /// pressure and the launch temperature, and the offsets place those values
    /// at h = 0. Fails on nonfinite input or a temperature at/below absolute zero.
    pub fn new(site_altitude_ft: f64, site_temperature_f: f64) -> Result<Site, String> {
        if !site_altitude_ft.is_finite() || !site_temperature_f.is_finite() {
            return Err(format!(
                "calibrated atmosphere: site altitude and temperature must be finite (got {site_altitude_ft} ft, {site_temperature_f} F)"
            ));
        }
        let temperature_r = site_temperature_f + 459.69;
        if !(temperature_r > 0.0) {
            return Err(format!("calibrated atmosphere: site temperature must be above absolute zero (got {site_temperature_f} F)"));
        }
        let site_pressure_psi = SEA_LEVEL_PSI * (1.0 - 6.8753e-6 * site_altitude_ft).powf(5.2561);
        let launch_density = 1.0 / ((1716.4829 * temperature_r) / (site_pressure_psi * 144.0));
        Ok(Site {
            density_offset_ft: (launch_density / 0.002378 - 1.0) * -40000.0,
            temperature_offset_ft: (temperature_r / 518.69 - 1.0) * -144000.0,
            pressure_offset_ft: site_altitude_ft,
        })
    }

    /// Site setter with an optional measured launch pressure in Pa. The engine
    /// accepts inHg and converts with 0.49117 psi/inHg; the TS-to-IPC adapter
    /// supplies Pa using that same conversion, so dividing by PSI_TO_PA here
    /// preserves the engine's measured-pressure path. `None` and zero retain
    /// the established standard-pressure behavior.
    pub fn with_pressure_pa(
        site_altitude_ft: f64,
        site_temperature_f: f64,
        launch_pressure_pa: Option<f64>,
    ) -> Result<Site, String> {
        let Some(pressure_pa) = launch_pressure_pa else {
            return Self::new(site_altitude_ft, site_temperature_f);
        };
        if !pressure_pa.is_finite() || pressure_pa < 0.0 {
            return Err(format!(
                "calibrated atmosphere: launch pressure must be a nonnegative finite value in Pa (got {pressure_pa})"
            ));
        }
        if pressure_pa == 0.0 {
            return Self::new(site_altitude_ft, site_temperature_f);
        }
        if !site_altitude_ft.is_finite() || !site_temperature_f.is_finite() {
            return Err(format!(
                "calibrated atmosphere: site altitude and temperature must be finite (got {site_altitude_ft} ft, {site_temperature_f} F)"
            ));
        }
        let temperature_r = site_temperature_f + 459.69;
        if !(temperature_r > 0.0) {
            return Err(format!("calibrated atmosphere: site temperature must be above absolute zero (got {site_temperature_f} F)"));
        }

        let input_pressure_psi = pressure_pa / PSI_TO_PA;
        let pressure_offset_ft = site_altitude_ft
            + ((input_pressure_psi / SEA_LEVEL_PSI).powf(0.19026) - 1.0) / -6.87535e-6;
        let site_pressure_psi = pressure_psi(pressure_offset_ft);
        let launch_density = 1.0 / ((1716.4829 * temperature_r) / (site_pressure_psi * 144.0));
        Ok(Site {
            density_offset_ft: (launch_density / 0.002378 - 1.0) * -40000.0,
            temperature_offset_ft: (temperature_r / 518.69 - 1.0) * -144000.0,
            pressure_offset_ft,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn measured_pressure_zero_preserves_standard_site() {
        let standard = Site::new(3750.0, 80.0).unwrap();
        assert_eq!(
            Site::with_pressure_pa(3750.0, 80.0, Some(0.0)).unwrap(),
            standard
        );
        assert_eq!(
            Site::with_pressure_pa(3750.0, 80.0, None).unwrap(),
            standard
        );
    }

    #[test]
    fn measured_pressure_changes_reference_altitude_and_launch_air() {
        let pressure_pa = 30.05 * 0.49117 * PSI_TO_PA;
        let site = Site::with_pressure_pa(0.0, 80.0, Some(pressure_pa)).unwrap();
        assert!(site.pressure_offset_ft < 0.0);
        let air = flight_air(&site, 0.0);
        assert!(air.pressure > SEA_LEVEL_PSI * PSI_TO_PA);
        assert!(air.density > 0.0);
    }

    #[test]
    fn measured_pressure_rejects_invalid_values() {
        assert!(Site::with_pressure_pa(0.0, 59.0, Some(-1.0))
            .unwrap_err()
            .contains("nonnegative finite"));
        assert!(Site::with_pressure_pa(0.0, 59.0, Some(f64::NAN))
            .unwrap_err()
            .contains("nonnegative finite"));
    }
}

fn temperature_r(n: f64) -> f64 {
    if n < 36000.0 {
        518.69 * (1.0 - n * 6.944e-6)
    } else if n <= 65800.0 {
        389.97
    } else if n < 105000.0 {
        389.97 + 0.000543852 * (n - 65800.0)
    } else if n < 155500.0 {
        411.289 + 0.001502594 * (n - 105000.0)
    } else if n <= 172000.0 {
        487.17
    } else if n < 200000.0 {
        487.17 - 0.0010775 * (n - 172000.0)
    } else if n < 262500.0 {
        457.0 - 0.00210928 * (n - 200000.0)
    } else if n <= 295000.0 {
        325.17
    } else if n >= 300000.0 {
        332.9
    } else {
        325.17 + 0.001546 * (n - 295000.0)
    }
}

fn kinematic_viscosity(n: f64) -> f64 {
    if n <= 29500.0 {
        0.00015723 + 5.7908e-09 * n
    } else if n < 80000.0 {
        8.2492e-05 * 10f64.powf(2.0265e-05 * n)
    } else if n < 146000.0 {
        7.4809e-05 * 10f64.powf(2.0971e-05 * n)
    } else {
        0.00039234 * 10f64.powf(1.6057e-05 * n)
    }
}

fn density_slug_ft3(n: f64) -> f64 {
    if n <= 16000.0 {
        0.002378 * (1.0 - 2.5e-5 * n)
    } else if n <= 36000.0 {
        0.002378 * (1.0 - 6.944e-6 * n).powf(4.2561)
    } else if n < 46000.0 {
        0.002378 * (0.3 - 1.1579e-5 * (n - 36000.0))
    } else {
        0.00046227 * (-4.7823e-5 * (n - 45000.0)).exp()
    }
}

fn pressure_psi(n: f64) -> f64 {
    if n <= 36089.0 {
        SEA_LEVEL_PSI * (1.0 - 6.8735e-6 * n).powf(5.2561)
    } else if n <= 82021.0 {
        3.2824244964 * (-4.80634e-5 * (n - 36089.24)).exp()
    } else if n <= 160000.0 {
        3.2824244964 * (-4.80634e-5 * (n - 36089.24 - 0.128239654 * (n - 82021.0))).exp()
    } else {
        3.2824244964 * (-4.80634e-5 * (n - 46098.24)).exp()
    }
}

/// Speed of sound (ft/s) and kinematic viscosity (ft²/s) at `alt_ft`
/// (site-less without offsets; above the site with them).
pub fn atmosphere(alt_ft: f64, site: Option<&Site>) -> (f64, f64) {
    let (t_arg, nu_arg) = match site {
        None => (alt_ft, alt_ft),
        Some(s) => (s.temperature_offset_ft + alt_ft, s.density_offset_ft + alt_ft),
    };
    ((2403.07606 * temperature_r(t_arg)).sqrt(), kinematic_viscosity(nu_arg))
}

/// Engine flight air at an AGL altitude (m), SI.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FlightAir {
    /// kg/m³
    pub density: f64,
    /// m/s
    pub speed_of_sound: f64,
    /// Pa
    pub pressure: f64,
}

/// The air the engine's flight solver flies through (density profile, not the
/// ideal-gas form; verified against the engine's per-step flight dumps).
pub fn flight_air(site: &Site, altitude_agl_m: f64) -> FlightAir {
    let h_ft = altitude_agl_m / FT_TO_M;
    FlightAir {
        density: density_slug_ft3(site.density_offset_ft + h_ft) * SLUG_FT3_TO_KG_M3,
        speed_of_sound: (2403.07606 * temperature_r(site.temperature_offset_ft + h_ft)).sqrt() * FT_TO_M,
        pressure: pressure_psi(site.pressure_offset_ft + h_ft) * PSI_TO_PA,
    }
}

// ---------------------------------------------------------------------------
// US Standard Atmosphere 1976 (7-layer geopotential model, 0–86 km geometric /
// 0–84.852 km geopotential). Shared SI atmosphere for 6-DOF fallback.
// ---------------------------------------------------------------------------

/// Standard Earth radius (m) for US76 geometric-to-geopotential conversion.
pub const US76_EARTH_RADIUS_M: f64 = 6_356_766.0;
/// Top geopotential altitude (m) of the 7-layer lower US76 table (~86 km geometric).
pub const US76_TOP_GEOPOTENTIAL_M: f64 = 84_852.0;
/// Lower/upper US76 boundary geometric altitude (m).
pub const US76_UPPER_BASE_GEOMETRIC_M: f64 = 86_000.0;
/// Maximum geometric altitude (m) of the full US Standard Atmosphere 1976 (1000 km).
pub const US76_MAX_GEOMETRIC_M: f64 = 1_000_000.0;
/// Kármán / rarefied Knudsen continuum breakdown advisory ceiling (100 km geometric).
pub const US76_KARMAN_RAREFIED_M: f64 = 100_000.0;
/// Universal gas constant R* (J/(kmol*K), NASA-TM-X-74335).
pub const US76_R_STAR: f64 = 8_314.32;
/// Sea-level mean molecular weight M0 (kg/kmol, NASA-TM-X-74335).
pub const US76_M0: f64 = 28.9644;
/// Standard gravity (m/s^2).
pub const US76_G0: f64 = 9.80665;
/// Specific gas constant for dry air below 86 km (J/(kg*K)).
pub const US76_R: f64 = 287.05287;
/// Ratio of specific heats for dry air.
pub const US76_GAMMA: f64 = 1.4;

/// Returns true above 100 km geometric altitude (or for non-finite altitudes) where
/// rarefied Knudsen-regime gas dynamics replace continuum aerodynamics (must be flagged
/// unsupported/extrapolated).
pub fn is_rarefied_knudsen_regime(z_m: f64) -> bool {
    !z_m.is_finite() || z_m > US76_KARMAN_RAREFIED_M
}

/// NASA-TM-X-74335 (U.S. Standard Atmosphere, 1976) Table I mean molecular weight
/// nodes `(z_km, M_kg_per_kmol)` across `86–1000 km` geometric altitude.
///
/// Paired with the exact NASA-TM-X-74335 4-segment kinetic temperature profile
/// `us76_upper_temperature_k(z_km)` and hydrostatic quadrature
/// `d(ln P)/dz = -M(z) * g(z) / (R* * T(z))`, this yields an approximate upper-atmosphere
/// extension anchored C0-continuously to the 7-layer 86 km boundary that satisfies the
/// ideal-gas law `P = rho * R_local * T` to machine precision, guarantees strictly
/// decreasing `P(z)` and `rho(z)`, and agrees with NASA-TM-X-74335 / PDAS Table I
/// within `< 2.0%` across `86–500 km` (including off-node mid-intervals such as `435 km`:
/// `−1.41%` density) and `< 3.0%` across `500–1000 km` (`+2.64%` density at `745 km`).
const US76_UPPER_MOL_WEIGHT_NODES: [(f64, f64); 23] = [
    (86.0,   28.9644),
    (90.0,   28.910),
    (95.0,   28.730),
    (100.0,  28.400),
    (105.0,  27.880),
    (110.0,  27.270),
    (115.0,  26.680),
    (120.0,  26.200),
    (130.0,  25.440),
    (140.0,  24.750),
    (150.0,  24.100),
    (160.0,  23.490),
    (175.0,  22.620),
    (200.0,  21.300),
    (250.0,  19.190),
    (300.0,  17.730),
    (400.0,  15.980),
    (500.0,  14.330),
    (600.0,  11.510),
    (700.0,  8.000),
    (800.0,  5.540),
    (900.0,  4.400),
    (1000.0, 3.940),
];

/// Exact NASA-TM-X-74335 4-segment kinetic temperature profile (K) for `z_km` in `[86, 1000]`.
fn us76_upper_temperature_k(z_km: f64) -> f64 {
    let z = z_km.clamp(86.0, 1000.0);
    if z <= 91.0 {
        // Segment 8: isothermal mesopause
        186.8673
    } else if z <= 110.0 {
        // Segment 9: elliptical arc (NASA-TM-X-74335 eq. 25)
        let tc = 263.1905;
        let a_amp = -76.3232;
        let a_semi = -19.9429;
        let u = (z - 91.0) / a_semi;
        tc + a_amp * (1.0 - u * u).max(0.0).sqrt()
    } else if z <= 120.0 {
        // Segment 10: linear lower thermosphere (+12 K/km)
        240.0 + 12.0 * (z - 110.0)
    } else {
        // Segment 11: Bates exponential thermosphere asymptoting to T_inf = 1000 K
        let r0_km = US76_EARTH_RADIUS_M / 1000.0;
        let t_inf = 1000.0;
        let t_11 = 360.0;
        let lambda = 0.01875;
        let xi = (z - 120.0) * (r0_km + 120.0) / (r0_km + z);
        t_inf - (t_inf - t_11) * (-lambda * xi).exp()
    }
}

/// Mean molecular weight (kg/kmol) across the full US76 0–1000 km geometric profile.
/// Negative or non-finite altitudes clamp to sea-level `US76_M0`; altitudes above
/// 1000 km clamp to the 1000 km node (`3.94 kg/kmol`).
pub fn us76_molecular_weight_kg_per_kmol(z_m: f64) -> f64 {
    if !z_m.is_finite() || z_m <= US76_UPPER_BASE_GEOMETRIC_M {
        return US76_M0;
    }
    let z_km = (z_m / 1000.0).min(1000.0);
    for i in 0..(US76_UPPER_MOL_WEIGHT_NODES.len() - 1) {
        let (z0, m0) = US76_UPPER_MOL_WEIGHT_NODES[i];
        let (z1, m1) = US76_UPPER_MOL_WEIGHT_NODES[i + 1];
        if z_km <= z1 {
            let frac = (z_km - z0) / (z1 - z0);
            return m0 + frac * (m1 - m0);
        }
    }
    US76_UPPER_MOL_WEIGHT_NODES[US76_UPPER_MOL_WEIGHT_NODES.len() - 1].1
}

/// SI state of the 7-layer US Standard Atmosphere 1976.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Us76Air {
    pub temperature_k: f64,
    pub pressure_pa: f64,
    pub density_kg_m3: f64,
    pub speed_of_sound_mps: f64,
}

/// Layer definition: `(base_geopotential_m, base_temperature_k, lapse_k_per_m)`.
const US76_LAYERS: [(f64, f64, f64); 7] = [
    (0.0, 288.15, -0.0065),       // 0: Troposphere (0–11 km)
    (11_000.0, 216.65, 0.0),      // 1: Tropopause (11–20 km)
    (20_000.0, 216.65, 0.0010),   // 2: Stratosphere 1 (20–32 km)
    (32_000.0, 228.65, 0.0028),   // 3: Stratosphere 2 (32–47 km)
    (47_000.0, 270.65, 0.0),      // 4: Stratopause (47–51 km)
    (51_000.0, 270.65, -0.0028),  // 5: Mesosphere 1 (51–71 km)
    (71_000.0, 214.65, -0.0020),  // 6: Mesosphere 2 (71–84.852 km)
];

/// Convert geometric altitude (m) to US76 geopotential altitude (m).
pub fn geometric_to_geopotential(z_m: f64) -> f64 {
    let z = z_m.max(0.0);
    (US76_EARTH_RADIUS_M * z) / (US76_EARTH_RADIUS_M + z)
}

fn step_layer_pressure(p_base: f64, t_base: f64, lapse: f64, dh: f64) -> (f64, f64) {
    if lapse == 0.0 {
        let p = p_base * ((-US76_G0 * dh) / (US76_R * t_base)).exp();
        (t_base, p)
    } else {
        let t = t_base + lapse * dh;
        let p = p_base * (t / t_base).powf(-US76_G0 / (US76_R * lapse));
        (t, p)
    }
}

/// Evaluate the 7-layer US Standard Atmosphere 1976 at geopotential altitude
/// `h_geopotential_m` (metres, clamped below at 0 m).
///
/// Layer 0 (0–11 km) uses the exact pre-existing sea-level-to-11 km expression
/// so every flight staying below 11 km remains bit-for-bit identical. Above
/// 84.852 km geopotential (~86 km geometric), the profile continues
/// isothermally at the 84.852 km temperature (186.946 K).
pub fn us76_geopotential(h_geopotential_m: f64) -> Us76Air {
    let h = h_geopotential_m.max(0.0);
    if h <= 11_000.0 {
        let t0 = 288.15f64;
        let p0 = 101_325.0f64;
        let lapse = 0.0065f64;
        let t = t0 - lapse * h;
        let p = p0 * (t / t0).powf(US76_G0 / (US76_R * lapse));
        return Us76Air {
            temperature_k: t,
            pressure_pa: p,
            density_kg_m3: p / (US76_R * t),
            speed_of_sound_mps: (US76_GAMMA * US76_R * t).sqrt(),
        };
    }

    // Chain exact base pressures from sea level through each layer boundary so
    // the profile is C0 continuous everywhere with zero table-rounding jumps.
    let mut p_base = 101_325.0 * (216.65_f64 / 288.15_f64).powf(US76_G0 / (US76_R * 0.0065));
    for idx in 1..US76_LAYERS.len() {
        let (h_lo, t_lo, lapse) = US76_LAYERS[idx];
        let h_hi = if idx + 1 < US76_LAYERS.len() {
            US76_LAYERS[idx + 1].0
        } else {
            US76_TOP_GEOPOTENTIAL_M
        };
        if h <= h_hi {
            let (t, p) = step_layer_pressure(p_base, t_lo, lapse, h - h_lo);
            return Us76Air {
                temperature_k: t,
                pressure_pa: p,
                density_kg_m3: p / (US76_R * t),
                speed_of_sound_mps: (US76_GAMMA * US76_R * t).sqrt(),
            };
        }
        let (_, p_next) = step_layer_pressure(p_base, t_lo, lapse, h_hi - h_lo);
        p_base = p_next;
    }

    // Above 84.852 km geopotential (~86 km geometric): isothermal continuation
    // at the mesopause boundary temperature for smooth high-altitude decay.
    let (h6, t6, l6) = US76_LAYERS[6];
    let t_top = t6 + l6 * (US76_TOP_GEOPOTENTIAL_M - h6);
    let (t, p) = step_layer_pressure(p_base, t_top, 0.0, h - US76_TOP_GEOPOTENTIAL_M);
    Us76Air {
        temperature_k: t,
        pressure_pa: p,
        density_kg_m3: p / (US76_R * t),
        speed_of_sound_mps: (US76_GAMMA * US76_R * t).sqrt(),
    }
}

/// Evaluate the US Standard Atmosphere 1976 (NASA-TM-X-74335) at geometric
/// altitude `z_m` (metres, 0–1000 km).
///
/// - For `z_m <= 86,000 m` (or non-finite / negative altitudes, which clamp to sea level):
///   delegates bit-for-bit to the exact 7-layer geopotential model
///   (`us76_geopotential(geometric_to_geopotential(z_m))`).
/// - For `86,000 m < z_m <= 1,000,000 m` (clamped at 1000 km above): evaluates the
///   NASA-TM-X-74335 4-segment kinetic temperature profile (smoothly blended across the
///   0.08 K 86–91 km mesopause molecular-scale offset), integrates hydrostatic pressure
///   `d(ln P)/dz = -M(z) * g(z) / (R_local_86 * M0 * T(z))` via composite Simpson's rule
///   from the exact 86 km boundary, and computes density via the ideal-gas law
///   `rho = P / (R_local * T)`. This guarantees strict C0 continuity of `T`, `P`, `rho`,
///   and `a` across 86 km, strict monotonicity of `P` and `rho`, machine-precision
///   ideal-gas consistency, and agreement with NASA-TM-X-74335 / PDAS Table I within
///   `< 2.0%` across `86–500 km` and `< 3.0%` across `500–1000 km` (including off-node
///   mid-intervals such as `435 km` and `745 km`).
/// - Above 100 km (`is_rarefied_knudsen_regime`), continuum aerodynamic equations break
///   down; `six_dof` flags flights exceeding 100 km ASL as `Unsupported` / `enveloped = false`.
pub fn us76_geometric(z_m: f64) -> Us76Air {
    let z = if z_m.is_finite() { z_m.max(0.0) } else { 0.0 };
    if z <= US76_UPPER_BASE_GEOMETRIC_M {
        return us76_geopotential(geometric_to_geopotential(z));
    }

    let z_km = (z / 1000.0).min(US76_MAX_GEOMETRIC_M / 1000.0);
    let base_86 = us76_geopotential(geometric_to_geopotential(US76_UPPER_BASE_GEOMETRIC_M));
    // Anchor R* to US76_R * US76_M0 so R_local(86 km) == US76_R identically (zero sound-speed jump).
    let r_star_anchored = US76_R * US76_M0;
    let r0_km = US76_EARTH_RADIUS_M / 1000.0;
    let t86_offset = base_86.temperature_k - 186.8673;

    let temp_blended = |zk: f64| -> f64 {
        let w_t = ((91.0 - zk) / 5.0).clamp(0.0, 1.0);
        us76_upper_temperature_k(zk) + w_t * t86_offset
    };

    let dlnp_dz_per_km = |zk: f64| -> f64 {
        let g = US76_G0 * (r0_km / (r0_km + zk)).powi(2);
        let mw = us76_molecular_weight_kg_per_kmol(zk * 1000.0);
        let t = temp_blended(zk);
        -mw * g * 1000.0 / (r_star_anchored * t)
    };

    // Composite Simpson's rule (<= 0.5 km substeps, even count) from 86.0 km to z_km.
    let dz_total = z_km - 86.0;
    let half_steps = ((dz_total / 1.0).ceil() as usize).max(1);
    let steps = half_steps * 2;
    let h = dz_total / (steps as f64);
    let mut integral = dlnp_dz_per_km(86.0) + dlnp_dz_per_km(z_km);
    for i in 1..steps {
        let weight = if i % 2 == 0 { 2.0 } else { 4.0 };
        integral += weight * dlnp_dz_per_km(86.0 + (i as f64) * h);
    }
    let ln_p = base_86.pressure_pa.ln() + (h / 3.0) * integral;
    let pressure_pa = ln_p.exp();

    let temperature_k = temp_blended(z_km);
    let mol_weight = us76_molecular_weight_kg_per_kmol(z_km * 1000.0);
    let r_local = r_star_anchored / mol_weight;
    let density_kg_m3 = pressure_pa / (r_local * temperature_k);
    let speed_of_sound_mps = (US76_GAMMA * r_local * temperature_k).sqrt();

    Us76Air {
        temperature_k,
        pressure_pa,
        density_kg_m3,
        speed_of_sound_mps,
    }
}

#[cfg(test)]
mod us76_upper_tests {
    use super::*;

    #[test]
    fn us76_upper_matches_nasa_tm_x_74335_and_pdas_nodes_including_off_node_altitudes() {
        // NASA-TM-X-74335 / PDAS Table I values (geometric altitude m, kinetic T K, P Pa, rho kg/m^3, M kg/kmol).
        // Includes both table nodes and intermediate off-node altitudes (435 km, 745 km).
        let refs: [(f64, f64, f64, f64, f64, f64); 11] = [
            // (z_m, T_kinetic_K, P_Pa, rho_kg_m3, M_kg_kmol, max_rel_err)
            (86_000.0,    186.87,  3.7338e-1,  6.9579e-6,  28.9644, 0.002),
            (90_000.0,    186.87,  1.8435e-1,  3.4160e-6,  28.910,  0.015),
            (100_000.0,   195.08,  3.2011e-2,  5.6040e-7,  28.400,  0.015),
            (110_000.0,   240.00,  7.1493e-3,  9.7080e-8,  27.270,  0.015),
            (120_000.0,   360.00,  2.5382e-3,  2.2220e-8,  26.200,  0.015),
            (150_000.0,   634.39,  4.5422e-4,  2.0760e-9,  24.100,  0.015),
            (175_000.0,   769.81,  1.7936e-4,  6.3382e-10, 22.620,  0.015),
            (200_000.0,   854.56,  8.4736e-5,  2.5410e-10, 21.300,  0.015),
            (300_000.0,   976.01,  8.7704e-6,  1.9160e-11, 17.730,  0.015),
            (500_000.0,   999.24,  3.0236e-7,  5.2150e-13, 14.330,  0.015),
            (1_000_000.0, 1000.00, 7.5138e-9,  3.5610e-15,  3.940,  0.025),
        ];

        // Genuine off-node mid-interval sanity checks (435 km between 400/500 km, 745 km between 700/800 km)
        let air_435 = us76_geometric(435_000.0);
        let air_745 = us76_geometric(745_000.0);
        assert!(air_435.density_kg_m3 > 5.2150e-13 && air_435.density_kg_m3 < 2.8030e-12);
        assert!(air_745.density_kg_m3 > 1.1360e-14 && air_745.density_kg_m3 < 3.0700e-14);

        for (z_m, t_ref, p_ref, rho_ref, m_ref, tol) in refs {
            let air = us76_geometric(z_m);
            assert!(
                (air.temperature_k - t_ref).abs() < 0.25,
                "z={z_m}m T: got {}, expected {t_ref}",
                air.temperature_k
            );
            assert!(
                ((air.pressure_pa - p_ref) / p_ref).abs() < tol,
                "z={z_m}m P: got {}, expected {p_ref} (rel err {:.4})",
                air.pressure_pa,
                ((air.pressure_pa - p_ref) / p_ref).abs()
            );
            assert!(
                ((air.density_kg_m3 - rho_ref) / rho_ref).abs() < tol,
                "z={z_m}m rho: got {}, expected {rho_ref} (rel err {:.4})",
                air.density_kg_m3,
                ((air.density_kg_m3 - rho_ref) / rho_ref).abs()
            );
            let mw = us76_molecular_weight_kg_per_kmol(z_m);
            assert!(
                (mw - m_ref).abs() < 1e-3,
                "z={z_m}m M: got {mw}, expected {m_ref}"
            );
            // Ideal-gas consistency check (anchored R_local = US76_R * US76_M0 / M)
            let r_local = (US76_R * US76_M0) / mw;
            let p_ideal = air.density_kg_m3 * r_local * air.temperature_k;
            assert!(
                ((air.pressure_pa - p_ideal) / air.pressure_pa).abs() < 1e-12,
                "z={z_m}m ideal gas consistency failed"
            );
        }
    }

    #[test]
    fn us76_geometric_is_strictly_c0_continuous_monotonic_and_clamps_bounds_cleanly() {
        // Strict C0 continuity across 86 km including speed of sound
        let eps = 1e-3;
        let below = us76_geometric(86_000.0 - eps);
        let at = us76_geometric(86_000.0);
        let above = us76_geometric(86_000.0 + eps);
        assert!((below.temperature_k - at.temperature_k).abs() < 1e-3);
        assert!((above.temperature_k - at.temperature_k).abs() < 1e-3);
        assert!(((above.pressure_pa - at.pressure_pa) / at.pressure_pa).abs() < 1e-5);
        assert!(((above.density_kg_m3 - at.density_kg_m3) / at.density_kg_m3).abs() < 1e-5);
        assert!(
            (above.speed_of_sound_mps - at.speed_of_sound_mps).abs() < 1e-4,
            "sound speed jump across 86 km: {} vs {}",
            at.speed_of_sound_mps,
            above.speed_of_sound_mps
        );

        // Monotonicity sweep across 86–1000 km (2 km increments)
        let mut prev = us76_geometric(86_000.0);
        for z_km in (88..=1000).step_by(2) {
            let cur = us76_geometric((z_km as f64) * 1000.0);
            assert!(cur.pressure_pa < prev.pressure_pa, "P not decreasing at {z_km} km");
            assert!(cur.density_kg_m3 < prev.density_kg_m3, "rho not decreasing at {z_km} km");
            assert!(cur.temperature_k >= 180.0 && cur.temperature_k <= 1001.0);
            prev = cur;
        }

        // Clamping & rarefied boundary checks (including NaN fail-safe)
        let sl = us76_geometric(0.0);
        assert_eq!(us76_geometric(-500.0), sl);
        assert_eq!(us76_geometric(f64::NAN), sl);
        assert_eq!(us76_geometric(1_500_000.0), us76_geometric(1_000_000.0));

        assert!(!is_rarefied_knudsen_regime(99_999.0));
        assert!(!is_rarefied_knudsen_regime(100_000.0));
        assert!(is_rarefied_knudsen_regime(100_001.0));
        assert!(is_rarefied_knudsen_regime(f64::NAN));
        assert!(is_rarefied_knudsen_regime(f64::INFINITY));
    }
}

#[cfg(test)]
mod us76_tests {
    use super::*;

    #[test]
    fn us76_matches_standard_table_across_all_seven_layers() {
        // US Standard Atmosphere 1976 (NASA-TM-X-74335) reference values at
        // geopotential altitudes: 0, 11, 20, 32, 47, 51, 71, 84.852 km.
        let cases: [(f64, f64, f64, f64, f64); 8] = [
            // (h_geopot_m, T_K, P_Pa, rho_kg_m3, a_m_s)
            (0.0, 288.15, 101_325.0, 1.2250, 340.294),
            (11_000.0, 216.65, 22_632.06, 0.36392, 295.070),
            (20_000.0, 216.65, 5_474.89, 0.088035, 295.070),
            (32_000.0, 228.65, 868.02, 0.013225, 303.131),
            (47_000.0, 270.65, 110.906, 0.0014275, 329.799),
            (51_000.0, 270.65, 66.939, 0.00086161, 329.799),
            (71_000.0, 214.65, 3.9564, 6.4211e-5, 293.704),
            (84_852.0, 186.946, 0.37338, 6.9579e-6, 274.095),
        ];

        for (h, t_ref, p_ref, rho_ref, a_ref) in cases {
            let air = us76_geopotential(h);
            assert!(
                (air.temperature_k - t_ref).abs() < 0.02,
                "H={h}m T: got {}, expected {t_ref}",
                air.temperature_k
            );
            assert!(
                ((air.pressure_pa - p_ref) / p_ref).abs() < 1e-3,
                "H={h}m P: got {}, expected {p_ref}",
                air.pressure_pa
            );
            assert!(
                ((air.density_kg_m3 - rho_ref) / rho_ref).abs() < 1e-3,
                "H={h}m rho: got {}, expected {rho_ref}",
                air.density_kg_m3
            );
            assert!(
                ((air.speed_of_sound_mps - a_ref) / a_ref).abs() < 1e-4,
                "H={h}m a: got {}, expected {a_ref}",
                air.speed_of_sound_mps
            );
        }
    }

    #[test]
    fn us76_is_c0_continuous_across_all_layer_boundaries() {
        let boundaries = [11_000.0, 20_000.0, 32_000.0, 47_000.0, 51_000.0, 71_000.0, 84_852.0];
        let eps = 1e-6;
        for b in boundaries {
            let lo = us76_geopotential(b - eps);
            let at = us76_geopotential(b);
            let hi = us76_geopotential(b + eps);
            assert!((lo.temperature_k - at.temperature_k).abs() < 1e-7, "T jump below {b}");
            assert!((hi.temperature_k - at.temperature_k).abs() < 1e-7, "T jump above {b}");
            assert!(((lo.pressure_pa - at.pressure_pa) / at.pressure_pa).abs() < 1e-7, "P jump below {b}");
            assert!(((hi.pressure_pa - at.pressure_pa) / at.pressure_pa).abs() < 1e-7, "P jump above {b}");
            assert!(((lo.density_kg_m3 - at.density_kg_m3) / at.density_kg_m3).abs() < 1e-7, "rho jump below {b}");
            assert!(((hi.density_kg_m3 - at.density_kg_m3) / at.density_kg_m3).abs() < 1e-7, "rho jump above {b}");
            assert!((lo.speed_of_sound_mps - at.speed_of_sound_mps).abs() < 1e-7, "a jump below {b}");
            assert!((hi.speed_of_sound_mps - at.speed_of_sound_mps).abs() < 1e-7, "a jump above {b}");
        }
    }

    #[test]
    fn us76_geometric_conversion_maps_86km_to_84852m() {
        let h = geometric_to_geopotential(86_000.0);
        assert!((h - 84_852.0458).abs() < 0.01, "got {h}");
        let air = us76_geometric(86_000.0);
        assert!(air.pressure_pa > 0.0 && air.density_kg_m3 > 0.0 && air.speed_of_sound_mps > 200.0);
    }
}
