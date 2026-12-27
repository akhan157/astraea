//! Astraea Tauri shell: IPC DTOs + the frontend-to-core vehicle prepare
//! pipeline. The TS `src/` tree is the read-only oracle; this shell is the
//! ONLY runtime path (replacement build, no TS fallback).
//!
//! IPC rule: seven coarse-grained commands (`run_ensemble`,
//! `run_ensemble_chunk`, `simulate_flight`, `solve_chamber`,
//! `nozzle_performance`, `stability`, `aero_curves`, `aggregate_mass`) —
//! never per-step serialization. `simulate_flight` is the
//! one bounded exception: it returns ONE display telemetry series (at most
//! `astraea_core::telemetry::MAX_TELEMETRY_POINTS` points, decimated in Rust,
//! keeping the first, terminal and event-time samples). Ensembles return
//! coarse metrics only and never carry telemetry.
//!
//! The six_dof kernel takes a PRECOMPUTED vehicle (dry mass, CG station,
//! Barrowman normal-slope split, 25-pt drag tables). The prepare pipeline
//! below assembles that from the frontend's axial component list via the
//! real engines (mass rollup → Barrowman split → transonic curves), exactly
//! mirroring `prepareVehicle` in `src/dynamics/loads.ts`.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

// ---------------------------------------------------------------------------
// Frontend vehicle DTOs (camelCase wire format, matching the TS component
// interfaces in src/core/types.ts)
// ---------------------------------------------------------------------------

/// One vertex of a freeform fin outline (meters).
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct FrontendFinPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendComponent {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub material_id: Option<String>,
    pub shape: Option<String>,
    pub length: Option<f64>,
    pub base_diameter: Option<f64>,
    pub wall_thickness: Option<f64>,
    pub is_hollow: Option<bool>,
    pub outer_diameter: Option<f64>,
    pub inner_diameter: Option<f64>,
    pub is_motor_mount: Option<bool>,
    pub fore_diameter: Option<f64>,
    pub aft_diameter: Option<f64>,
    pub fin_count: Option<f64>,
    pub root_chord: Option<f64>,
    pub tip_chord: Option<f64>,
    pub span: Option<f64>,
    pub sweep_length: Option<f64>,
    pub points: Option<Vec<FrontendFinPoint>>,
    pub thickness: Option<f64>,
    pub cross_section: Option<String>,
    pub axial_offset: Option<f64>,
    pub mass: Option<f64>,
    pub diameter: Option<f64>,
    pub cd: Option<f64>,
    pub mass_override: Option<f64>,
    pub cg_override: Option<f64>,
    /// Rail-guide button diameter (m; body tubes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rail_guide_diameter: Option<f64>,
    /// Rail-guide standoff height (m; body tubes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rail_guide_height: Option<f64>,
    /// Launch-lug outer diameter (m; body tubes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub launch_lug_diameter: Option<f64>,
    /// Launch-shoe frontal area (m^2; body tubes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub launch_shoe_area: Option<f64>,
    /// Calibrated fin airfoil name (trapezoidal fin sets).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub airfoil_section: Option<String>,
    /// Leading-edge bevel length (m; trapezoidal fin sets).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leading_edge_bevel: Option<f64>,
    /// Trailing-edge bevel length (m; trapezoidal fin sets).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trailing_edge_bevel: Option<f64>,
    /// Nose tip (blunt) radius (m). R44: absent is a sharp tip, exactly the
    /// pre-R44 adapter value; a declared value also feeds the calibrated aero
    /// panels, not only the flight.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tip_radius: Option<f64>,
    /// Power Law nosecone exponent `n` in `[0, 1]` (default `0.5`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape_parameter: Option<f64>,
    /// Secant Ogive nosecone radius ratio `k = rho / rho_tan >= 1.0` (default `1.5`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ogive_radius_ratio: Option<f64>,
    /// Leading-edge radius (m; trapezoidal fin sets).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub leading_edge_radius: Option<f64>,
    /// Parachute deployment role, `"drogue"` or `"main"`. Absent keeps the
    /// list-order rule (see `recovery_chutes`), so existing files fly as before.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deploy_role: Option<String>,
    /// Internal structural part kind (`type: "internal"`): `innertube`,
    /// `tubecoupler`, `centeringring`, `bulkhead`, `engineblock`, `shockcord`
    /// or `streamer`. Internal parts carry mass only; they never touch the aero.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
}

/// Mass, length and axial offset of an internal structural part.
///
/// Annular parts (inner tube, coupler, centering ring, bulkhead, engine block)
/// take `material density × π/4 (OD² − ID²) × length` with a uniform CG at
/// mid-length, unless `massOverride` is set. Shock cords and streamers carry
/// their declared `mass` (the importer computes it from the cord's line or the
/// streamer's surface density). Fails closed on missing or invalid geometry.
pub fn internal_part_mass(c: &FrontendComponent) -> Result<(f64, f64, Option<f64>), String> {
    let id = &c.id;
    let part = c.part.as_deref().ok_or_else(|| format!("vehicle geometry: internal part '{id}' has no part kind"))?;
    let length = c.length.unwrap_or(0.01);
    if !(length.is_finite() && length > 0.0) {
        return Err(format!("vehicle geometry: internal part '{id}' length must be positive"));
    }
    if let Some(m) = c.mass_override {
        if !(m.is_finite() && m >= 0.0) {
            return Err(format!("vehicle geometry: internal part '{id}' mass override must be non-negative"));
        }
        return Ok((m, length, c.axial_offset));
    }
    match part {
        "innertube" | "tubecoupler" | "centeringring" | "bulkhead" | "engineblock" => {
            let od = req(c.outer_diameter, "outerDiameter", id)?;
            let idia = if part == "bulkhead" { c.inner_diameter.unwrap_or(0.0) } else { req(c.inner_diameter, "innerDiameter", id)? };
            if !(od.is_finite() && od > 0.0 && idia.is_finite() && idia >= 0.0 && idia < od) {
                return Err(format!("vehicle geometry: internal part '{id}' needs 0 <= innerDiameter < outerDiameter"));
            }
            let material = c.material_id.as_deref().unwrap_or("cardboard");
            let rho = astraea_core::mass::material_density(material)
                .ok_or_else(|| format!("vehicle geometry: unknown materialId '{material}'"))?;
            let mass = rho * std::f64::consts::PI / 4.0 * (od * od - idia * idia) * length;
            Ok((mass, length, c.axial_offset))
        }
        "shockcord" | "streamer" => {
            let m = req(c.mass, "mass", id)?;
            if !(m.is_finite() && m >= 0.0) {
                return Err(format!("vehicle geometry: internal part '{id}' mass must be non-negative"));
            }
            Ok((m, length, c.axial_offset))
        }
        other => Err(format!("vehicle geometry: unknown internal part kind '{other}' (id '{id}')")),
    }
}

/// The parachute a flight opens at apogee and the one it opens at the main
/// deploy altitude, as `(drogue, main)`. Shared by the legacy preparation and
/// the native candidate so the two can never pick different chutes.
///
/// No chute declares a role: the long-standing rule by list order: the first
/// parachute is the drogue, the second the main, and a single parachute serves
/// as both. This is exactly the selection before roles existed.
///
/// A declared role wins over position, so reordering parts cannot swap the two.
/// A slot no chute declares is filled from the chutes without a role, in list
/// order, the drogue slot first. A role says when a chute opens, so a declared
/// main is never also flown as the drogue: with no other chute, the slot stays
/// empty (no canopy from apogee until the main opens; a lone declared drogue
/// stays open to the ground). Two chutes declaring the same role, or a role
/// other than drogue/main, are refused: the engine flies one of each and must
/// not choose silently.
///
/// Mirrored by TS `src/sim/parachuteRoles.ts` (`recoveryChutes`).
pub fn recovery_chutes(
    components: &[FrontendComponent],
) -> Result<(Option<&FrontendComponent>, Option<&FrontendComponent>), String> {
    let chutes: Vec<&FrontendComponent> =
        components.iter().filter(|c| c.kind == "parachute").collect();
    let mut drogue: Option<&FrontendComponent> = None;
    let mut main: Option<&FrontendComponent> = None;
    let mut automatic: Vec<&FrontendComponent> = Vec::new();
    for chute in &chutes {
        let role = match chute.deploy_role.as_deref() {
            None => {
                automatic.push(chute);
                continue;
            }
            Some(role @ ("drogue" | "main")) => role,
            Some(other) => {
                return Err(format!(
                    "parachute '{}': deployRole '{other}' is not 'drogue' or 'main'",
                    chute.id
                ))
            }
        };
        let slot = if role == "drogue" { &mut drogue } else { &mut main };
        if let Some(previous) = slot {
            return Err(format!(
                "parachutes '{}' and '{}' are both set as the {role}; a flight opens one {role} -- set one of them to the other role or to automatic",
                previous.id, chute.id
            ));
        }
        *slot = Some(chute);
    }
    let mut pool = automatic.into_iter();
    match (drogue, main) {
        (None, None) => {
            let first = pool.next();
            let second = pool.next();
            Ok((first, second.or(first)))
        }
        (None, Some(m)) => Ok((pool.next(), Some(m))),
        (Some(d), None) => Ok((Some(d), pool.next())),
        (Some(d), Some(m)) => Ok((Some(d), Some(m))),
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendVehicle {
    pub components: Vec<FrontendComponent>,
    /// Calibrated surface-finish name; absent keeps the method default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub surface_finish: Option<String>,
    /// Force turbulent skin friction; absent keeps the method default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub force_turbulent_flow: Option<bool>,
    /// Nozzle exit diameter (m); absent keeps the method default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nozzle_exit_diameter: Option<f64>,
    /// Transonic & supersonic boattail drag formulation (`"rans_matrix_a"` or
    /// `"classic_oracle"`); absent keeps the method default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transonic_boattail_model: Option<String>,
    /// Air brakes (coverage-10pct R10); absent flies exactly as before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub airbrakes: Option<FrontendAirbrakes>,
    /// Measured mass/CG groups (collegiate 1.0); absent = estimated mass properties only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub measured_mass: Option<Vec<FrontendMeasuredMass>>,
}

/// A measured mass and/or CG for a group of components (`componentIds` empty
/// or absent = the whole vehicle without its motor). The CG is metres from the
/// group's front station (the nose tip for the whole vehicle).
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendMeasuredMass {
    #[serde(default)]
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mass_kg: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cg_from_front_m: Option<f64>,
}

pub fn measured_groups(fv: &FrontendVehicle) -> Result<Vec<astraea_core::measured_mass::MeasuredMassGroup>, String> {
    let Some(groups) = &fv.measured_mass else { return Ok(Vec::new()) };
    groups
        .iter()
        .map(|g| {
            if g.mass_kg.is_none() && g.cg_from_front_m.is_none() {
                return Err(format!("vehicle geometry: measured group '{}' gives neither a mass nor a CG", g.name));
            }
            Ok(astraea_core::measured_mass::MeasuredMassGroup {
                name: g.name.clone(),
                component_ids: g.component_ids.clone().unwrap_or_default(),
                mass: g.mass_kg,
                cg_from_front: g.cg_from_front_m,
            })
        })
        .collect()
}

/// Air brakes on the vehicle: a CD table over deployment level × Mach on its
/// own reference area, and either a time schedule or a target apogee.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendAirbrakes {
    pub ref_area_m2: f64,
    pub levels: Vec<f64>,
    pub machs: Vec<f64>,
    pub cd: Vec<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schedule: Option<Vec<[f64; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_apogee_m: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub band_m: Option<f64>,
    #[serde(default)]
    pub override_airframe_drag: bool,
}

fn to_airbrakes(a: &FrontendAirbrakes) -> Result<astraea_core::six_dof::Airbrakes, String> {
    use astraea_core::six_dof::{AirbrakeMode, Airbrakes};
    let mode = match (&a.schedule, a.target_apogee_m) {
        (Some(s), None) => AirbrakeMode::Schedule(s.iter().map(|p| (p[0], p[1])).collect()),
        (None, Some(t)) => AirbrakeMode::TargetApogee { target_agl_m: t, band_m: a.band_m.unwrap_or(0.05 * t) },
        _ => return Err("air brakes: give exactly one of a schedule or a target apogee".to_string()),
    };
    let ab = Airbrakes { ref_area_m2: a.ref_area_m2, levels: a.levels.clone(), machs: a.machs.clone(), cd: a.cd.clone(), mode, override_airframe: a.override_airframe_drag };
    ab.validate()?;
    Ok(ab)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendThrustPoint {
    pub time: f64,
    pub thrust: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendMotor {
    pub designation: Option<String>,
    pub diameter: f64,
    pub length: f64,
    pub burn_time: f64,
    pub propellant_mass: f64,
    pub total_mass: f64,
    pub dry_mass: f64,
    pub max_thrust: Option<f64>,
    pub thrust_curve: Vec<FrontendThrustPoint>,
    /// Tank-motor mass table (coverage-10pct R11/R12); absent = solid law.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mass_table: Option<Vec<FrontendMotorMassPoint>>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendMotorMassPoint {
    pub time: f64,
    pub mass_kg: f64,
    pub cg_from_aft_m: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerrainGridDto {
    pub origin_x_m: f64,
    pub origin_y_m: f64,
    pub dx_m: f64,
    pub dy_m: f64,
    pub nx: usize,
    pub ny: usize,
    pub heights_m: Vec<f64>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FlightOptionsDto {
    pub rail_length: Option<f64>,
    pub rail_elevation_deg: Option<f64>,
    pub rail_azimuth_deg: Option<f64>,
    #[serde(rename = "launchAltitudeASL")]
    pub launch_altitude_asl: Option<f64>,
    pub wind_speed_surface: Option<f64>,
    pub wind_azimuth_deg: Option<f64>,
    #[serde(rename = "mainDeployAltitudeAGL")]
    pub main_deploy_altitude_agl: Option<f64>,
    /// Delay between physical apogee and drogue parachute deployment, s (default 0).
    pub drogue_deploy_delay_s: Option<f64>,
    pub time_step: Option<f64>,
    pub fin_cant_angle_deg: Option<f64>,
    /// Airframe axial-drag multiplier (default 1.0). Positive finite when present.
    pub drag_cd_scale: Option<f64>,
    /// Launch-site air temperature, °C (R42). Absent keeps the product ISA-1976
    /// atmosphere in every bit; present selects the site-anchored hydrostatic
    /// column. Domain [-60, 60] °C, fail closed outside it.
    pub launch_site_temperature_c: Option<f64>,
    /// Nozzle exit diameter for the flight back-pressure term, metres (R42).
    /// Absent = no term. This is NOT `FrontendVehicle::nozzle_exit_diameter`
    /// (that one stays the aero method's design input): the flight path never
    /// reads the vehicle field, so no existing project changes.
    pub nozzle_exit_diameter: Option<f64>,
    /// Static-test reference ambient pressure (Pa) for `ThrustPressureTerm` (default 101325 Pa).
    pub thrust_reference_pressure_pa: Option<f64>,
    /// Distance from rocket aft end to forward/upper rail button (m, default 0).
    pub upper_rail_button_offset_m: Option<f64>,
    /// Enable tumbling-airframe broadside drag under distinct dual-deploy drogues (default true).
    pub enable_drogue_tumble_drag: Option<bool>,
    /// Optional explicit main canopy opening/inflation duration (s).
    pub main_inflation_time_s: Option<f64>,
    /// Opt-in Knacke main canopy opening inflation ramp.
    pub enable_canopy_inflation: Option<bool>,
    /// Opt-in inverse-square altitude gravity g(h).
    pub enable_geodetic_high_alt: Option<bool>,
    /// Optional launch-site geodetic latitude (deg, [-90, 90]) for ENU Coriolis & g(h).
    pub launch_latitude_deg: Option<f64>,
    /// Optional local 3D DEM heightgrid for terrain-surface touchdown z_ground(x, y).
    pub terrain_grid: Option<TerrainGridDto>,
    /// Measured atmosphere column `[[altitude m ASL, pressure Pa, temperature K], ...]`
    /// (a radiosonde sounding). Absent keeps every other path bit for bit; present
    /// replaces the flight air. The first knot must be at or below the launch site.
    pub atmosphere_table: Option<Vec<[f64; 3]>>,
    /// Layered wind `[[altitude m ASL, speed m/s, direction FROM deg], ...]`.
    /// Absent keeps the surface power-law wind bit for bit; present replaces
    /// the wind at every altitude (Open-Meteo sounding or a measured profile).
    pub wind_table: Option<Vec<[f64; 3]>>,
    /// Axial-drag source for this flight (R44). Absent keeps the legacy
    /// 25-station build-up tables bit for bit; `"calibrated"` fills them from
    /// the in-repo calibrated method at the run's own ascent altitudes. Any
    /// other value is refused. The removed `aeroModel` / `launchTemperatureK` /
    /// `launchPressurePa` names stay unknown fields (see
    /// `removed_calibrated_options_are_rejected_by_the_dto`).
    pub flight_drag_source: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnsembleRequest {
    pub vehicle: FrontendVehicle,
    pub motor: FrontendMotor,
    pub options: FlightOptionsDto,
    pub sigmas: SigmasDto,
    pub n_runs: i64,
    pub seed: i64,
    pub version: String,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SigmasDto {
    pub wind_azimuth_deg_sigma: Option<f64>,
    pub rail_angle_deg_sigma: Option<f64>,
    pub impulse_pct_sigma: Option<f64>,
    pub wind_speed_pct_sigma: Option<f64>,
    pub drag_pct_sigma: Option<f64>,
    pub dry_mass_pct_sigma: Option<f64>,
    pub chute_cd_pct_sigma: Option<f64>,
    pub main_deploy_alt_sigma_m: Option<f64>,
    pub drogue_delay_sigma_s: Option<f64>,
    /// 2.2 Wave 2: Vertically correlated ENU `(u(z), v(z))` wind vector spread (m/s).
    #[serde(default)]
    pub wind_uv_sigma_mps: Option<f64>,
    /// 2.2 Wave 2: Irreducible local gust floor `σ_floor` (m/s).
    #[serde(default)]
    pub wind_gust_floor_mps: Option<f64>,
    /// 2.2 Wave 2: Per-layer ensemble spread `[[alt_asl_m, u_sigma_mps, v_sigma_mps], ...]`.
    #[serde(default)]
    pub wind_layer_spreads: Option<Vec<[f64; 3]>>,
    /// 2.2 Wave 2: Staging separation delay jitter (1σ, s) for dual-stage ensembles.
    #[serde(default)]
    pub separation_delay_sigma_s: Option<f64>,
    /// 2.2 Wave 2: Upper-stage ignition delay jitter (1σ, s) for dual-stage ensembles.
    #[serde(default)]
    pub ignition_delay_sigma_s: Option<f64>,
    /// 2.2 Wave 2: Conditional off-nominal hazard branch (`"nominal"` | `"drogue-only"` | `"ballistic"` | `"stage2-no-light"`).
    /// Always unweighted `Engineering model` conditional envelope; never assigns failure probabilities.
    #[serde(default)]
    pub hazard_branch: Option<String>,
}

/// One absolute run range of a `per-run-v2` ensemble (S5 background host).
/// Chunk results are bit-identical to the same range inside a single
/// `run_ensemble` call, so a host may partition the ensemble freely.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnsembleChunkRequest {
    pub vehicle: FrontendVehicle,
    pub motor: FrontendMotor,
    pub options: FlightOptionsDto,
    pub sigmas: SigmasDto,
    pub n_runs: i64,
    pub seed: i64,
    pub version: String,
    pub run_start: i64,
    pub run_end: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkResultDto {
    pub run_start: i64,
    pub run_end: i64,
    pub landings: Vec<LandingPointDto>,
    pub failed_runs: i64,
    pub first_failure_message: Option<String>,
    /// One classified ledger entry per absolute run index in this chunk.
    pub runs: Vec<RunOutcomeDto>,
    pub counts: OutcomeCountsDto,
    pub outcome_policy: String,
    /// Normal-force law and boattail policy evaluated by every run in the chunk.
    pub normal_law_id: String,
    pub boattail_policy: String,
    /// Fin-interference station rule shared by every run in the chunk.
    pub fin_interference_id: String,
    /// R44: the axial-drag source these runs flew, and (when calibrated) the
    /// statement that every member shares the nominal baseline ladder.
    pub axial_drag: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvelopeExcursionDto {
    pub reason: String,
    pub phase: String,
    pub duration_s: f64,
    pub peak_q_pa: f64,
    pub peak_alpha_deg: f64,
    pub peak_mach: f64,
}

impl From<&astraea_core::six_dof::EnvelopeExcursionDiagnostic> for EnvelopeExcursionDto {
    fn from(e: &astraea_core::six_dof::EnvelopeExcursionDiagnostic) -> Self {
        Self {
            reason: e.reason.clone(),
            phase: e.phase.clone(),
            duration_s: e.duration_s,
            peak_q_pa: e.peak_q_pa,
            peak_alpha_deg: e.peak_alpha_deg,
            peak_mach: e.peak_mach,
        }
    }
}

/// One run's carried native classification. Fields are `null` only when the
/// native result is genuinely unknown (a command error or non-finite endpoint).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunOutcomeDto {
    pub run_index: i64,
    pub outcome: String,
    pub endpoint: Option<LandingPointDto>,
    pub terminated: Option<bool>,
    pub termination_reason: Option<String>,
    pub touchdown_nominal: Option<bool>,
    pub validity: Option<String>,
    pub enveloped: Option<bool>,
    pub off_nominal_excursion: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub excursion: Option<EnvelopeExcursionDto>,
    pub failure_message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub apogee_m: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub landing_speed_mps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub landing_descent_rate_mps: Option<f64>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutcomeCountsDto {
    pub requested: i64,
    pub supported_nominal_terminal: i64,
    pub unsupported_nominal_touchdown: i64,
    pub non_nominal_impact: i64,
    pub time_limit_endpoint: i64,
    pub computational_failure: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedLandingDto {
    pub run_index: i64,
    pub point: LandingPointDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DispersionStatisticsDto {
    pub mean: LandingPointDto,
    pub covariance: CovarianceDto,
    pub sigma1: f64,
    pub sigma2: f64,
    pub theta_deg: f64,
    pub containment_radii: ContainmentDto,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClassifiedDispersionResultDto {
    pub normal_law_id: String,
    pub boattail_policy: String,
    pub fin_interference_id: String,
    /// R44: axial-drag source identity for every run in this dispersion.
    pub axial_drag: String,
    pub requested_runs: i64,
    pub runs: Vec<RunOutcomeDto>,
    pub counts: OutcomeCountsDto,
    /// Legacy meaning: every finite endpoint in absolute index order.
    pub landings: Vec<LandingPointDto>,
    pub endpoints: Vec<IndexedLandingDto>,
    pub eligible_endpoints: Vec<IndexedLandingDto>,
    pub successful_runs: i64,
    pub failed_runs: i64,
    pub statistics_available: bool,
    pub statistics: Option<DispersionStatisticsDto>,
    pub outcome_policy: String,
    /// Conditional unweighted hazard branch label when non-nominal (`"drogue-only"` | `"ballistic"`).
    /// Absent on nominal runs to preserve existing serialized shapes verbatim.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hazard_branch: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoosterOutcomeCountsDto {
    pub requested: i64,
    pub touched_down: i64,
    pub timed_out: i64,
    pub missing_or_failed: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedClassifiedDispersionResultDto {
    pub hazard_branch: String,
    pub sustainer: ClassifiedDispersionResultDto,
    /// Complete-cloud statistics over all terminal touchdowns (supported + unsupported nominal,
    /// excluding mid-air time-limit endpoints), reported alongside strict `sustainer.statistics`.
    pub all_endpoints_statistics: Option<DispersionStatisticsDto>,
    /// Separated booster landing points (East/North m relative to pad) from every run whose booster touched down.
    pub booster_landings: Vec<LandingPointDto>,
    pub booster_outcome_counts: BoosterOutcomeCountsDto,
    pub booster_statistics: Option<DispersionStatisticsDto>,
    /// Number of staged runs where upper-stage ignition was locked out by tilt lockout or `stage2-no-light`.
    pub locked_out_runs: i64,
}

pub const CLASSIFIED_OUTCOME_POLICY: &str = "classified-v1";

pub fn to_run_outcome_dto(r: &astraea_core::monte_carlo::ClassifiedRun) -> RunOutcomeDto {
    RunOutcomeDto {
        run_index: r.run_index,
        outcome: r.outcome.as_str().to_string(),
        endpoint: r.endpoint.map(|p| LandingPointDto { x: p.x, y: p.y }),
        terminated: r.terminated,
        termination_reason: r.termination_reason.clone(),
        touchdown_nominal: r.touchdown_nominal,
        validity: r.validity.clone(),
        enveloped: r.enveloped,
        off_nominal_excursion: r.off_nominal_excursion,
        excursion: r.excursion.as_ref().map(EnvelopeExcursionDto::from),
        failure_message: r.failure_message.clone(),
        apogee_m: r.apogee_m,
        landing_speed_mps: r.landing_speed_mps,
        landing_descent_rate_mps: r.landing_descent_rate_mps,
    }
}

pub fn to_outcome_counts_dto(c: &astraea_core::monte_carlo::OutcomeCounts) -> OutcomeCountsDto {
    OutcomeCountsDto {
        requested: c.requested,
        supported_nominal_terminal: c.supported_nominal_terminal,
        unsupported_nominal_touchdown: c.unsupported_nominal_touchdown,
        non_nominal_impact: c.non_nominal_impact,
        time_limit_endpoint: c.time_limit_endpoint,
        computational_failure: c.computational_failure,
    }
}

fn to_indexed_endpoint_dto(e: &astraea_core::monte_carlo::IndexedEndpoint) -> IndexedLandingDto {
    IndexedLandingDto {
        run_index: e.run_index,
        point: LandingPointDto { x: e.point.x, y: e.point.y },
    }
}

pub fn to_dispersion_statistics_dto(
    s: &astraea_core::monte_carlo::DispersionStatistics,
) -> DispersionStatisticsDto {
    DispersionStatisticsDto {
        mean: LandingPointDto { x: s.mean.x, y: s.mean.y },
        covariance: CovarianceDto {
            xx: s.covariance.xx,
            xy: s.covariance.xy,
            yy: s.covariance.yy,
        },
        sigma1: s.sigma1,
        sigma2: s.sigma2,
        theta_deg: s.theta_deg,
        containment_radii: ContainmentDto {
            r50: s.containment.r50,
            r90: s.containment.r90,
            r99: s.containment.r99,
        },
    }
}

pub fn to_classified_dispersion_dto(
    r: &astraea_core::monte_carlo::ClassifiedDispersionResult,
    normal_identity: (&str, &str),
    axial_drag: &str,
) -> ClassifiedDispersionResultDto {
    ClassifiedDispersionResultDto {
        normal_law_id: normal_identity.0.to_string(),
        boattail_policy: normal_identity.1.to_string(),
        fin_interference_id: astraea_core::aero::FIN_INTERFERENCE_ID.to_string(),
        axial_drag: axial_drag.to_string(),
        requested_runs: r.requested_runs,
        runs: r.runs.iter().map(to_run_outcome_dto).collect(),
        counts: to_outcome_counts_dto(&r.counts),
        landings: r.landings.iter().map(|p| LandingPointDto { x: p.x, y: p.y }).collect(),
        endpoints: r.endpoints.iter().map(to_indexed_endpoint_dto).collect(),
        eligible_endpoints: r.eligible_endpoints.iter().map(to_indexed_endpoint_dto).collect(),
        successful_runs: r.successful_runs,
        failed_runs: r.failed_runs,
        statistics_available: r.statistics_available,
        statistics: r.statistics.as_ref().map(to_dispersion_statistics_dto),
        outcome_policy: CLASSIFIED_OUTCOME_POLICY.to_string(),
        hazard_branch: None,
    }
}

// ---------------------------------------------------------------------------
// Small converters (TS wire <-> core enums)
// ---------------------------------------------------------------------------

fn nose_shape(s: Option<&str>) -> Result<astraea_core::mass::NoseShape, String> {
    use astraea_core::mass::NoseShape as NS;
    match s.unwrap_or("conical") {
        "conical" => Ok(NS::Conical),
        "ogive" => Ok(NS::Ogive),
        "parabolic" => Ok(NS::Parabolic),
        "vonkarman" => Ok(NS::VonKarman),
        "elliptical" => Ok(NS::Elliptical),
        "lvhaack" => Ok(NS::LvHaack),
        "powerlaw" => Ok(NS::PowerLaw),
        "secantogive" => Ok(NS::SecantOgive),
        other => Err(format!("vehicle geometry: unknown nosecone shape '{other}'")),
    }
}

fn aero_nose_shape(s: Option<&str>) -> Result<astraea_core::aero::NoseShape, String> {
    use astraea_core::aero::NoseShape as NS;
    match s.unwrap_or("conical") {
        "conical" => Ok(NS::Conical),
        "ogive" => Ok(NS::Ogive),
        "parabolic" => Ok(NS::Parabolic),
        "vonkarman" => Ok(NS::VonKarman),
        "elliptical" => Ok(NS::Elliptical),
        "lvhaack" => Ok(NS::LvHaack),
        "powerlaw" => Ok(NS::PowerLaw),
        "secantogive" => Ok(NS::SecantOgive),
        other => Err(format!("vehicle geometry: unknown nosecone shape '{other}'")),
    }
}

fn aero_cross_section(s: Option<&str>) -> astraea_core::aero::FinCrossSection {
    use astraea_core::aero::FinCrossSection as XS;
    match s.unwrap_or("rounded") {
        "square" => XS::Square,
        "double_wedge" => XS::DoubleWedge,
        "airfoil" => XS::Airfoil,
        _ => XS::Rounded,
    }
}

fn req(value: Option<f64>, what: &str, id: &str) -> Result<f64, String> {
    match value {
        Some(v) => Ok(v),
        None => Err(format!("vehicle geometry: component '{id}' is missing {what}")),
    }
}

fn fin_points(
    points: &Option<Vec<FrontendFinPoint>>,
    id: &str,
) -> Result<Vec<astraea_core::fin_planform::FinPoint>, String> {
    match points {
        Some(p) => Ok(p
            .iter()
            .map(|q| astraea_core::fin_planform::FinPoint { x: q.x, y: q.y })
            .collect()),
        None => Err(format!(
            "vehicle geometry: component '{id}' is missing points"
        )),
    }
}

fn fin_count(value: Option<f64>, id: &str) -> Result<i32, String> {
    match value {
        Some(v) if v.is_finite() && v.fract() == 0.0 && v >= 1.0 && v <= 100.0 => Ok(v as i32),
        Some(v) => Err(format!(
            "vehicle geometry: finCount must be a positive integer (got {v})"
        )),
        None => Err(format!(
            "vehicle geometry: component '{id}' is missing finCount"
        )),
    }
}

// ---------------------------------------------------------------------------
// mass::Vehicle conversion (fails closed with TS-equivalent messages)
// ---------------------------------------------------------------------------

pub fn to_mass_vehicle(fv: &FrontendVehicle) -> Result<astraea_core::mass::Vehicle, String> {
    use astraea_core::mass::{Component as C, VehicleComponent as VC};
    let mut components = Vec::with_capacity(fv.components.len());
    for c in &fv.components {
        let material_id = c.material_id.clone().unwrap_or_else(|| "cardboard".to_string());
        let comp = match c.kind.as_str() {
            "nosecone" => C::Nosecone {
                shape: nose_shape(c.shape.as_deref())?,
                length: req(c.length, "length", &c.id)?,
                base_diameter: req(c.base_diameter, "baseDiameter", &c.id)?,
                wall_thickness: c.wall_thickness.unwrap_or(0.002),
                is_hollow: c.is_hollow.unwrap_or(false),
                shape_parameter: c.shape_parameter,
                ogive_radius_ratio: c.ogive_radius_ratio,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "bodytube" => C::BodyTube {
                length: req(c.length, "length", &c.id)?,
                outer_diameter: req(c.outer_diameter, "outerDiameter", &c.id)?,
                inner_diameter: c.inner_diameter,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "transition" => C::Transition {
                length: req(c.length, "length", &c.id)?,
                fore_diameter: req(c.fore_diameter, "foreDiameter", &c.id)?,
                aft_diameter: req(c.aft_diameter, "aftDiameter", &c.id)?,
                wall_thickness: c.wall_thickness.unwrap_or(0.003),
                is_hollow: c.is_hollow.unwrap_or(true),
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "trapezoidfinset" => C::TrapezoidFin {
                fin_count: fin_count(c.fin_count, &c.id)?,
                root_chord: req(c.root_chord, "rootChord", &c.id)?,
                tip_chord: req(c.tip_chord, "tipChord", &c.id)?,
                span: req(c.span, "span", &c.id)?,
                sweep_length: c.sweep_length.unwrap_or(0.0),
                thickness: req(c.thickness, "thickness", &c.id)?,
                axial_offset: c.axial_offset,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "freeformfinset" => C::FreeformFin {
                fin_count: fin_count(c.fin_count, &c.id)?,
                points: fin_points(&c.points, &c.id)?,
                thickness: req(c.thickness, "thickness", &c.id)?,
                axial_offset: c.axial_offset,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "ellipticalfinset" => C::EllipticalFin {
                fin_count: fin_count(c.fin_count, &c.id)?,
                root_chord: req(c.root_chord, "rootChord", &c.id)?,
                span: req(c.span, "span", &c.id)?,
                thickness: req(c.thickness, "thickness", &c.id)?,
                axial_offset: c.axial_offset,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "masscomponent" => C::MassComp {
                mass: req(c.mass, "mass", &c.id)?,
                length: c.length,
                axial_offset: c.axial_offset,
            },
            "internal" => {
                let (mass, length, axial_offset) = internal_part_mass(c)?;
                C::MassComp { mass, length: Some(length), axial_offset }
            }
            "parachute" => C::Parachute {
                mass: req(c.mass, "mass", &c.id)?,
                diameter: req(c.diameter, "diameter", &c.id)?,
                cd: req(c.cd, "cd", &c.id)?,
                axial_offset: c.axial_offset,
            },
            other => C::Unknown {
                kind: other.to_string(),
            },
        };
        components.push(VC {
            id: c.id.clone(),
            material_id,
            component: comp,
        });
    }
    Ok(astraea_core::mass::Vehicle { components, measured: measured_groups(fv)? })
}

// ---------------------------------------------------------------------------
// aero::Vehicle conversion (same fields, aero module-local types)
// ---------------------------------------------------------------------------

fn component_design_inputs(
    c: &FrontendComponent,
) -> Result<astraea_core::aero::ComponentDesignInputs, String> {
    // R44: the declared nose tip radius is a calibrated design input. Validate
    // before it can reach a design: a typo here would otherwise change drag
    // silently, and a value on a non-nose component would be dropped.
    if let Some(r) = c.tip_radius {
        if !r.is_finite() {
            return Err(format!(
                "prepareVehicle: nose tipRadius {r} m on component '{}' must be finite",
                c.id
            ));
        }
        if r < 0.0 {
            return Err(format!(
                "prepareVehicle: nose tipRadius {r} m on component '{}' must be nonnegative",
                c.id
            ));
        }
        if c.kind != "nosecone" {
            return Err(format!(
                "prepareVehicle: nose tipRadius {r} m on component '{}' is only supported on a \
                 nosecone (kind '{}')",
                c.id, c.kind
            ));
        }
        match c.base_diameter {
            Some(d) if r > d => {
                return Err(format!(
                    "prepareVehicle: nose tipRadius {r} m on component '{}' exceeds its nose base \
                     diameter {d} m",
                    c.id
                ))
            }
            Some(_) => {}
            None => {
                return Err(format!(
                    "prepareVehicle: nose tipRadius {r} m on component '{}' requires baseDiameter",
                    c.id
                ))
            }
        }
    }
    let transition_shape = if c.kind == "transition" {
        match c.shape.as_deref() {
            None | Some("conical") => c.shape.clone(),
            Some("ogive" | "parabolic" | "haack" | "elliptical") => c.shape.clone(),
            Some(other) => {
                return Err(format!(
                    "prepareVehicle: unknown transition shape '{other}' on component '{}' (expected conical, ogive, parabolic, haack, or elliptical)",
                    c.id
                ));
            }
        }
    } else {
        None
    };
    Ok(astraea_core::aero::ComponentDesignInputs {
        rail_guide_diameter: c.rail_guide_diameter,
        rail_guide_height: c.rail_guide_height,
        launch_lug_diameter: c.launch_lug_diameter,
        launch_shoe_area: c.launch_shoe_area,
        airfoil_section: c.airfoil_section.clone(),
        leading_edge_bevel: c.leading_edge_bevel,
        trailing_edge_bevel: c.trailing_edge_bevel,
        leading_edge_radius: c.leading_edge_radius,
        tip_radius: c.tip_radius,
        transition_shape,
    })
}

fn has_component_design_inputs(inputs: &astraea_core::aero::ComponentDesignInputs) -> bool {
    inputs.rail_guide_diameter.is_some()
        || inputs.rail_guide_height.is_some()
        || inputs.launch_lug_diameter.is_some()
        || inputs.launch_shoe_area.is_some()
        || inputs.airfoil_section.is_some()
        || inputs.leading_edge_bevel.is_some()
        || inputs.trailing_edge_bevel.is_some()
        || inputs.leading_edge_radius.is_some()
        || inputs.tip_radius.is_some()
        || inputs.transition_shape.is_some()
}

pub fn to_aero_vehicle(fv: &FrontendVehicle) -> Result<astraea_core::aero::Vehicle, String> {
    use astraea_core::aero::{Component as C, VehicleComponent as VC};
    let mut components = Vec::with_capacity(fv.components.len());
    let mut design_components = BTreeMap::new();
    for c in &fv.components {
        let material_id = c.material_id.clone().unwrap_or_else(|| "cardboard".to_string());
        let comp = match c.kind.as_str() {
            "nosecone" => C::Nosecone {
                shape: aero_nose_shape(c.shape.as_deref())?,
                length: req(c.length, "length", &c.id)?,
                base_diameter: req(c.base_diameter, "baseDiameter", &c.id)?,
                wall_thickness: c.wall_thickness.unwrap_or(0.002),
                is_hollow: c.is_hollow.unwrap_or(false),
                shape_parameter: c.shape_parameter,
                ogive_radius_ratio: c.ogive_radius_ratio,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "bodytube" => C::BodyTube {
                length: req(c.length, "length", &c.id)?,
                outer_diameter: req(c.outer_diameter, "outerDiameter", &c.id)?,
                inner_diameter: c.inner_diameter,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "transition" => C::Transition {
                length: req(c.length, "length", &c.id)?,
                fore_diameter: req(c.fore_diameter, "foreDiameter", &c.id)?,
                aft_diameter: req(c.aft_diameter, "aftDiameter", &c.id)?,
                wall_thickness: c.wall_thickness.unwrap_or(0.003),
                is_hollow: c.is_hollow.unwrap_or(true),
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "trapezoidfinset" => C::TrapezoidFin {
                fin_count: fin_count(c.fin_count, &c.id)?,
                root_chord: req(c.root_chord, "rootChord", &c.id)?,
                tip_chord: req(c.tip_chord, "tipChord", &c.id)?,
                span: req(c.span, "span", &c.id)?,
                sweep_length: c.sweep_length.unwrap_or(0.0),
                thickness: req(c.thickness, "thickness", &c.id)?,
                cross_section: aero_cross_section(c.cross_section.as_deref()),
                axial_offset: c.axial_offset,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "freeformfinset" => C::FreeformFin {
                fin_count: fin_count(c.fin_count, &c.id)?,
                points: fin_points(&c.points, &c.id)?,
                thickness: req(c.thickness, "thickness", &c.id)?,
                cross_section: aero_cross_section(c.cross_section.as_deref()),
                axial_offset: c.axial_offset,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "ellipticalfinset" => C::EllipticalFin {
                fin_count: fin_count(c.fin_count, &c.id)?,
                root_chord: req(c.root_chord, "rootChord", &c.id)?,
                span: req(c.span, "span", &c.id)?,
                thickness: req(c.thickness, "thickness", &c.id)?,
                axial_offset: c.axial_offset,
                mass_override: c.mass_override,
                cg_override: c.cg_override,
            },
            "masscomponent" => C::MassComp {
                mass: req(c.mass, "mass", &c.id)?,
                length: c.length,
                axial_offset: c.axial_offset,
            },
            "internal" => {
                let (mass, length, axial_offset) = internal_part_mass(c)?;
                C::MassComp { mass, length: Some(length), axial_offset }
            }
            "parachute" => C::Parachute {
                mass: req(c.mass, "mass", &c.id)?,
                diameter: req(c.diameter, "diameter", &c.id)?,
                cd: req(c.cd, "cd", &c.id)?,
                axial_offset: c.axial_offset,
            },
            other => C::Unknown {
                kind: other.to_string(),
            },
        };
        let design = component_design_inputs(c)?;
        if has_component_design_inputs(&design) {
            design_components.insert(c.id.clone(), design);
        }
        components.push(VC {
            id: c.id.clone(),
            name: c.name.clone(),
            material_id,
            component: comp,
        });
    }
    let transonic_boattail_model = match fv.transonic_boattail_model.as_deref() {
        Some(raw) => Some(
            astraea_core::calibrated::TransonicBoattailModel::from_wire_name(raw)
                .map_err(|e| e.to_string())?,
        ),
        None => None,
    };
    let design_inputs = if fv.surface_finish.is_some()
        || fv.force_turbulent_flow.is_some()
        || fv.nozzle_exit_diameter.is_some()
        || transonic_boattail_model.is_some()
        || !design_components.is_empty()
    {
        Some(astraea_core::aero::VehicleDesignInputs {
            surface_finish: fv.surface_finish.clone(),
            force_turbulent_flow: fv.force_turbulent_flow,
            nozzle_exit_diameter: fv.nozzle_exit_diameter,
            transonic_boattail_model,
            components: design_components,
        })
    } else {
        None
    };
    Ok(astraea_core::aero::Vehicle {
        components,
        design_inputs,
        measured: measured_groups(fv)?,
    })
}

// ---------------------------------------------------------------------------
// Motor conversion (TS MotorSpec wire record -> six_dof::MotorSpec)
// ---------------------------------------------------------------------------

/// Convert and validate a wire motor. Every flight-path command uses this, so an
/// invalid record (for example zero total impulse) is refused before integration.
pub fn to_motor(fm: &FrontendMotor) -> Result<astraea_core::six_dof::MotorSpec, String> {
    let motor = to_motor_unvalidated(fm)?;
    astraea_core::six_dof::validate_motor_spec(&motor)?;
    Ok(motor)
}

/// Conversion only. The native candidate path validates the motor itself inside
/// `PreparedCandidate::prepare`, which reports typed `invalid-input` refusals.
pub(crate) fn to_motor_unvalidated(fm: &FrontendMotor) -> Result<astraea_core::six_dof::MotorSpec, String> {
    use astraea_core::six_dof::{MotorSpec, ThrustPoint};
    if fm.thrust_curve.len() < 2 {
        let what = fm.designation.clone().unwrap_or_else(|| "motor".to_string());
        return Err(format!("motor validation: {what} thrust curve needs at least two points"));
    }
    let motor = MotorSpec {
        designation: fm
            .designation
            .clone()
            .unwrap_or_else(|| "imported_motor".to_string()),
        diameter: fm.diameter,
        length: fm.length,
        burn_time: fm.burn_time,
        propellant_mass: fm.propellant_mass,
        total_mass: fm.total_mass,
        dry_mass: fm.dry_mass,
        max_thrust: fm.max_thrust.unwrap_or(0.0),
        thrust_curve: fm
            .thrust_curve
            .iter()
            .map(|p| ThrustPoint {
                time: p.time,
                thrust: p.thrust,
            })
            .collect(),
        mass_table: fm.mass_table.as_ref().map(|t| {
            t.iter()
                .map(|p| astraea_core::six_dof::MotorMassPoint { time: p.time, mass: p.mass_kg, cg_from_aft: p.cg_from_aft_m })
                .collect()
        }),
    };
    Ok(motor)
}

// ---------------------------------------------------------------------------
// Prepare pipeline: frontend axial list -> precomputed six_dof::Vehicle.
//
// Mirrors `prepareVehicle` (src/dynamics/loads.ts): mass rollup -> Barrowman
// fin/body normal-slope split -> 25-pt transonic drag tables (powered +
// coasting) -> motor-aft-station resolution with mount uniqueness, bore fit,
// and 50%-retention checks. Tables here are generated per-vehicle (not the
// Estes-Alpha fixture) by sampling `compute_aerodynamic_curves` engines at
// the 25 Mach stations the kernel interpolates over.
// ---------------------------------------------------------------------------

fn drag_table(vehicle: &astraea_core::aero::Vehicle, powered: bool) -> Result<Vec<f64>, String> {
    // 37 stations over M 0..6 at exact 1/6-Mach spacing; stations 0..=24
    // coincide bit-for-bit with the legacy 25-station M 0..4 grid.
    let curves = astraea_core::aero::compute_aerodynamic_curves_with_max_mach(
        vehicle,
        powered,
        DRAG_STATIONS,
        astraea_core::six_dof::DRAG_TABLE_MAX_MACH,
    )?;
    Ok(curves.drag_curves.iter().map(|d| d.total_cd).collect())
}

pub(crate) fn mass_rollup(fv: &FrontendVehicle) -> Result<astraea_core::mass::VehicleMassRollup, String> {
    let vehicle = to_mass_vehicle(fv)?;
    astraea_core::mass::aggregate_mass_with_annuli(&vehicle, |id| {
        let c = fv.components.iter().find(|c| c.id == id && c.kind == "internal")?;
        let outer = c.outer_diameter? / 2.0;
        let inner = c.inner_diameter.unwrap_or(0.0) / 2.0;
        (outer > inner && inner >= 0.0).then_some((outer, inner))
    })
}

pub(crate) fn dry_inertia(rollup: &astraea_core::mass::VehicleMassRollup) -> astraea_core::six_dof::Vec3 {
    astraea_core::six_dof::Vec3 { x: rollup.iyy_dry, y: rollup.ixx_dry, z: rollup.izz_dry }
}

pub fn prepare_flight_vehicle(
    fv: &FrontendVehicle,
    fm: &FrontendMotor,
) -> Result<astraea_core::six_dof::Vehicle, String> {
    let rollup = mass_rollup(fv)?;
    let aero_v = to_aero_vehicle(fv)?;
    let stab = astraea_core::aero::stability(&aero_v)?;

    // Signed Barrowman superposition: preserve force and first moment separately.
    // A zero or negative group force must not discard its nonzero moment.
    let mut cna_fins = 0.0;
    let mut cp_fins_moment = 0.0;
    let mut cna_body = 0.0;
    let mut cp_body_moment = 0.0;
    let mut body_abs_cna = 0.0;
    let mut fin_abs_cna = 0.0;
    // Published supersonic normal law (Option B): per-fin-set planform and the
    // positive non-fin area growth (nose + diameter increases). The attached
    // copy is retained so the boattail arm can be switched without a rebuild.
    let mut fin_sets: Vec<astraea_core::six_dof::FinNormalSet> = Vec::new();
    let mut body_positive_cna = 0.0;
    let mut body_positive_moment = 0.0;
    let mut body_positive_abs_cna = 0.0;
    let mut damping = astraea_core::six_dof::DampingGeometry::default();
    for s in &stab.contributions {
        if let (Some(cna), Some(cp)) = (s.cna, s.cp) {
            let radius_sq = rollup.components.iter().find(|r| r.id == s.id)
                .and_then(|r| r.fin_radius_sq);
            damping.add(cna, cp, radius_sq);
        }
        if is_fin_kind(&s.kind) {
            add_normal_contribution(s.cna, s.cp, &s.id,
                &mut cna_fins, &mut cp_fins_moment, &mut fin_abs_cna)?;
            if let Some(cna) = s.cna {
                if cna != 0.0 {
                    let cp = s.cp.ok_or_else(|| {
                        format!("prepareVehicle: nonzero normal slope for '{}' requires finite CP", s.id)
                    })?;
                    let component = fv
                        .components
                        .iter()
                        .find(|c| c.id == s.id)
                        .ok_or_else(|| {
                            format!("prepareVehicle: fin contribution '{}' has no component", s.id)
                        })?;
                    let (aspect_ratio, leading_edge_cos) = fin_normal_planform(component)?;
                    fin_sets.push(astraea_core::six_dof::FinNormalSet {
                        cna_per_rad: cna,
                        cp_station_m: cp,
                        aspect_ratio,
                        leading_edge_cos,
                    });
                }
            }
        } else {
            add_normal_contribution(s.cna, s.cp, &s.id,
                &mut cna_body, &mut cp_body_moment, &mut body_abs_cna)?;
            if let Some(cna) = s.cna {
                if cna > 0.0 {
                    let cp = s.cp.unwrap_or(0.0);
                    body_positive_cna += cna;
                    body_positive_moment += cna * cp;
                    body_positive_abs_cna += cna.abs();
                }
            }
        }
    }

    // Motor mount resolution (mirrors resolveMotorCentroid audit §5.5):
    // exactly one flagged mount or the aft-end fallback; bore fit + retention.
    let mounts: Vec<&FrontendComponent> = fv
        .components
        .iter()
        .filter(|c| c.kind == "bodytube" && c.is_motor_mount == Some(true))
        .collect();
    if mounts.len() > 1 {
        let ids: Vec<&str> = mounts.iter().map(|m| m.id.as_str()).collect();
        return Err(format!(
            "prepareVehicle: {} motor mounts flagged ({}) — assignment must be unique",
            mounts.len(),
            ids.join(", ")
        ));
    }
    // An imported OpenRocket inner tube flagged as the motor mount (no body-tube
    // mount set) seats the motor at its own aft end, with its bore and length.
    let inner_mounts: Vec<&FrontendComponent> = fv
        .components
        .iter()
        .filter(|c| c.kind == "internal" && c.part.as_deref() == Some("innertube") && c.is_motor_mount == Some(true))
        .collect();
    if mounts.is_empty() && inner_mounts.len() > 1 {
        let ids: Vec<&str> = inner_mounts.iter().map(|m| m.id.as_str()).collect();
        return Err(format!(
            "prepareVehicle: {} inner-tube motor mounts flagged ({}) — assignment must be unique",
            inner_mounts.len(),
            ids.join(", ")
        ));
    }
    let motor_aft_station_from_nose = match mounts.first() {
        None if inner_mounts.len() == 1 => {
            let mount = inner_mounts[0];
            let rec = rollup.components.iter().find(|r| r.id == mount.id).ok_or_else(|| {
                format!("prepareVehicle: inner-tube mount '{}' has no mass-rollup record", mount.id)
            })?;
            let bore = mount.inner_diameter.unwrap_or(0.0);
            if !(bore > 0.0) {
                return Err(format!("prepareVehicle: inner-tube mount '{}' has no bore", mount.id));
            }
            if !(fm.diameter <= bore) {
                return Err(format!(
                    "prepareVehicle: motor diameter {} m exceeds inner-tube mount '{}' bore {bore} m",
                    fm.diameter, mount.id
                ));
            }
            let overlap = fm.length.min(rec.length);
            if !(overlap >= 0.5 * fm.length) {
                return Err(format!(
                    "prepareVehicle: motor length {} m is not retained by inner-tube mount '{}' (overlap {overlap} m < 50%)",
                    fm.length, mount.id
                ));
            }
            rec.axial_start + rec.length
        }
        None => rollup.total_length,
        Some(mount) => {
            let rec = rollup
                .components
                .iter()
                .find(|r| r.id == mount.id)
                .ok_or_else(|| {
                    format!("prepareVehicle: mount '{}' has no mass-rollup record", mount.id)
                })?;
            let mount_end = rec.axial_start + rec.length;
            let bore = mount
                .inner_diameter
                .unwrap_or_else(|| (mount.outer_diameter.unwrap_or(0.0) - 0.003).max(0.0));
            if !(bore > 0.0) {
                return Err(format!(
                    "prepareVehicle: mount '{}' has no bore (solid tube cannot seat a motor)",
                    mount.id
                ));
            }
            if !(fm.diameter <= bore) {
                return Err(format!(
                    "prepareVehicle: motor diameter {} m exceeds mount '{}' bore {bore} m",
                    fm.diameter, mount.id
                ));
            }
            // Retained length: the mount plus the contiguous chain ahead of it
            // that the motor passes through (mirrors TS `retainedLength`).
            let mut start = rec.axial_start;
            if let Some(i) = rollup.components.iter().position(|r| r.id == mount.id) {
                for r in rollup.components[..i].iter().rev() {
                    let Some(c) = fv.components.iter().find(|c| c.id == r.id) else { continue };
                    if !(r.length > 0.0) { continue; }
                    if c.kind != "bodytube" && c.kind != "transition" {
                        if c.kind == "nosecone" { break; }
                        continue;
                    }
                    if (r.axial_start + r.length - start).abs() > 1e-9 { break; }
                    let clear = if c.kind == "bodytube" {
                        c.inner_diameter.unwrap_or_else(|| (c.outer_diameter.unwrap_or(0.0) - 0.003).max(0.0))
                    } else {
                        c.fore_diameter.unwrap_or(0.0).min(c.aft_diameter.unwrap_or(0.0))
                            - 2.0 * c.wall_thickness.unwrap_or(0.0015)
                    };
                    if !(fm.diameter <= clear) { break; }
                    start = r.axial_start;
                }
            }
            let overlap = fm.length.min(mount_end - start);
            if !(overlap >= 0.5 * fm.length) {
                return Err(format!(
                    "prepareVehicle: motor length {} m is not retained by mount '{}' (overlap {overlap} m < 50%)",
                    fm.length, mount.id
                ));
            }
            mount_end
        }
    };

    astraea_core::six_dof::validate_motor_placement(motor_aft_station_from_nose, fm.length)?;

    let powered = drag_table(&aero_v, true)?;
    let coasting = drag_table(&aero_v, false)?;

    // Drogue and main: declared roles first, else list order (first = drogue,
    // second-or-first = main). See `recovery_chutes`; mirrored by TS
    // `src/sim/parachuteRoles.ts`.
    let (drogue_component, main_component) =
        recovery_chutes(&fv.components).map_err(|e| format!("prepareVehicle: {e}"))?;
    let to_chute = |c: &FrontendComponent| {
        Some(astraea_core::six_dof::Parachute {
            diameter: c.diameter?,
            cd: c.cd?,
        })
    };
    let drogue = drogue_component.and_then(to_chute);
    let main_chute = main_component.and_then(to_chute);

    Ok(astraea_core::six_dof::Vehicle {
        dry_inertia_b: Some(dry_inertia(&rollup)),
        damping,
        dry_mass: rollup.total_mass,
        cg_from_nose: rollup.cg,
        total_length: rollup.total_length,
        ref_diameter: rollup.reference_diameter,
        cna_body,
        cna_fins,
        body_first_moment: cp_body_moment,
        fin_first_moment: cp_fins_moment,
        body_abs_cna,
        fin_abs_cna,
        motor_aft_station_from_nose,
        drogue,
        main_chute,
        aero_powered_cd: powered,
        aero_coasting_cd: coasting,
        supersonic_normal: Some(astraea_core::six_dof::SupersonicNormal {
            fin_sets,
            body_positive_cna,
            body_positive_moment,
            body_positive_abs_cna,
            body_attached_cna: cna_body,
            body_attached_moment: cp_body_moment,
            body_attached_abs_cna: body_abs_cna,
            boattail_lift: astraea_core::six_dof::BoattailLift::Suppressed,
        }),
        airbrakes: fv.airbrakes.as_ref().map(to_airbrakes).transpose()?,
    })
}

fn is_fin_kind(kind: &str) -> bool {
    matches!(kind, "trapezoidfinset" | "ellipticalfinset" | "freeformfinset")
}

/// Published-law planform inputs for one fin component.
fn fin_normal_planform(c: &FrontendComponent) -> Result<(f64, f64), String> {
    match c.kind.as_str() {
        "trapezoidfinset" => Ok(astraea_core::aero::trapezoid_fin_normal_planform(
            req(c.root_chord, "rootChord", &c.id)?,
            req(c.tip_chord, "tipChord", &c.id)?,
            req(c.span, "span", &c.id)?,
            c.sweep_length.unwrap_or(0.0),
        )),
        "ellipticalfinset" => {
            let root = req(c.root_chord, "rootChord", &c.id)?;
            let span = req(c.span, "span", &c.id)?;
            let area = std::f64::consts::PI / 4.0 * root * span;
            if !(area > 0.0) {
                return Err(format!(
                    "prepareVehicle: elliptical fin '{}' has no planform area",
                    c.id
                ));
            }
            // An elliptical planform has no straight leading-edge sweep to
            // resolve; use the unswept normal Mach (cos = 1).
            Ok(((2.0 * span * span) / area, 1.0))
        }
        "freeformfinset" => {
            let points = fin_points(&c.points, &c.id)?;
            astraea_core::aero::freeform_fin_normal_planform(&points)
        }
        other => Err(format!(
            "prepareVehicle: fin normal planform for unsupported component kind '{other}'"
        )),
    }
}

/// No aerodynamic contribution (None/zero) has zero first moment. Every
/// nonzero signed contribution requires a finite station; never substitute CG.
fn add_normal_contribution(
    cna: Option<f64>, cp: Option<f64>, id: &str,
    sum: &mut f64, moment: &mut f64, abs_sum: &mut f64,
) -> Result<(), String> {
    let cna = match cna { None => return Ok(()), Some(v) => v };
    if !cna.is_finite() {
        return Err(format!("prepareVehicle: nonfinite normal slope for '{id}'"));
    }
    if cna == 0.0 { return Ok(()); }
    let cp = cp.filter(|v| v.is_finite())
        .ok_or_else(|| format!("prepareVehicle: nonzero normal slope requires finite CP for '{id}'"))?;
    *sum += cna;
    *moment += cna * cp;
    *abs_sum += cna.abs();
    if !sum.is_finite() || !moment.is_finite() || !abs_sum.is_finite() {
        return Err(format!("prepareVehicle: nonfinite normal force/moment sum at '{id}'"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Coarse result DTOs (snake_case core -> camelCase wire, matching the TS
// result interfaces so ported studios keep their shapes)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vec3Dto {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// Body rates in the simulator convention (rad/s): roll `p`, pitch `q`, yaw `r`.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BodyRatesDto {
    pub p: f64,
    pub q: f64,
    pub r: f64,
}

/// Canonical body-to-nav attitude (unit quaternion).
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuatDto {
    pub w: f64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// One display telemetry sample: camelCase mirror of `SixDofTelemetryPoint`
/// (`src/sim/sixDofSimulator.ts:41-65`) — same names, units and semantics.
/// Single-stage runs set no `stage`/`stageTime`/`motorTime`, so the wire
/// carries none of them.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryPointDto {
    pub time: f64,
    pub position: Vec3Dto,
    pub velocity: Vec3Dto,
    pub speed: f64,
    pub mach: f64,
    pub altitude: f64,
    pub acceleration: f64,
    pub angular_velocity: BodyRatesDto,
    pub angle_of_attack_deg: f64,
    pub q: QuatDto,
    pub pitch_deg: f64,
    pub roll_deg: f64,
    pub yaw_deg: f64,
    pub drag: f64,
    pub thrust: f64,
    pub mass: f64,
    pub dynamic_pressure: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlightEventDto {
    pub time: f64,
    pub name: String,
    pub altitude: f64,
    pub velocity: f64,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoosterPointDto {
    pub time: f64,
    pub x: f64,
    pub y: f64,
    pub altitude: f64,
    pub speed: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BoosterTrajectoryDto {
    pub separation_time: f64,
    pub separation_altitude: f64,
    pub apogee_altitude: f64,
    pub apogee_time: f64,
    pub landing_position: Vec3Dto,
    pub landing_distance: f64,
    pub landing_velocity: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub landing_elevation_rel_m: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub landing_terrain_slope_deg: Option<f64>,
    pub impact_time: f64,
    pub descent_time: f64,
    pub booster_mass: f64,
    pub has_recovery: bool,
    pub terminated: bool,
    pub points: Vec<BoosterPointDto>,
}

fn to_booster_trajectory_dto(b: &astraea_core::six_dof::BoosterTrajectory) -> BoosterTrajectoryDto {
    let final_z = if b.terminated {
        b.landing_elevation_rel_m
    } else {
        b.points.last().map(|p| p.altitude).unwrap_or(0.0)
    };
    BoosterTrajectoryDto {
        separation_time: b.separation_time,
        separation_altitude: b.separation_altitude,
        apogee_altitude: b.apogee_altitude,
        apogee_time: b.apogee_time,
        landing_position: Vec3Dto { x: b.landing_position.x, y: b.landing_position.y, z: final_z },
        landing_distance: b.landing_distance,
        landing_velocity: b.landing_velocity,
        landing_elevation_rel_m: if b.landing_elevation_rel_m != 0.0 || b.landing_terrain_slope_deg != 0.0 {
            Some(b.landing_elevation_rel_m)
        } else {
            None
        },
        landing_terrain_slope_deg: if b.landing_elevation_rel_m != 0.0 || b.landing_terrain_slope_deg != 0.0 {
            Some(b.landing_terrain_slope_deg)
        } else {
            None
        },
        impact_time: b.impact_time,
        descent_time: b.descent_time,
        booster_mass: b.booster_mass,
        has_recovery: b.has_recovery,
        terminated: b.terminated,
        points: b
            .points
            .iter()
            .map(|p| BoosterPointDto {
                time: p.time,
                x: p.x,
                y: p.y,
                altitude: p.altitude,
                speed: p.speed,
            })
            .collect(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlightResultDto {
    #[serde(rename = "apogeeAltitude")]
    pub apogee_altitude: f64,
    #[serde(rename = "apogeeTime")]
    pub apogee_time: f64,
    #[serde(rename = "apogeePosition")]
    pub apogee_position: Vec3Dto,
    #[serde(rename = "maxVelocity")]
    pub max_velocity: f64,
    #[serde(rename = "maxMach")]
    pub max_mach: f64,
    #[serde(rename = "maxAccelerationG")]
    pub max_acceleration_g: f64,
    #[serde(rename = "burnoutAltitude")]
    pub burnout_altitude: f64,
    #[serde(rename = "burnoutVelocity")]
    pub burnout_velocity: f64,
    #[serde(rename = "burnoutTime")]
    pub burnout_time: f64,
    #[serde(rename = "railExitVelocity")]
    pub rail_exit_velocity: f64,
    #[serde(rename = "effectiveRailLengthM", skip_serializing_if = "Option::is_none")]
    pub effective_rail_length_m: Option<f64>,
    #[serde(rename = "isRailExitSafe")]
    pub is_rail_exit_safe: bool,
    #[serde(rename = "weathercockAngleDeg")]
    pub weathercock_angle_deg: f64,
    #[serde(rename = "landingPosition")]
    pub landing_position: Vec3Dto,
    #[serde(rename = "landingDistance")]
    pub landing_distance: f64,
    #[serde(rename = "landingVelocity")]
    pub landing_velocity: f64,
    #[serde(rename = "landingDescentRate")]
    pub landing_descent_rate: f64,
    #[serde(rename = "landingKineticEnergy")]
    pub landing_kinetic_energy: f64,
    #[serde(rename = "landingElevationRelM", skip_serializing_if = "Option::is_none")]
    pub landing_elevation_rel_m: Option<f64>,
    #[serde(rename = "landingTerrainSlopeDeg", skip_serializing_if = "Option::is_none")]
    pub landing_terrain_slope_deg: Option<f64>,
    #[serde(rename = "drogueOpeningShockN", skip_serializing_if = "Option::is_none")]
    pub drogue_opening_shock_n: Option<f64>,
    #[serde(rename = "mainOpeningShockN", skip_serializing_if = "Option::is_none")]
    pub main_opening_shock_n: Option<f64>,
    #[serde(rename = "isLandingSafe")]
    pub is_landing_safe: bool,
    #[serde(rename = "isLandingVelocitySafe")]
    pub is_landing_velocity_safe: bool,
    pub terminated: bool,
    #[serde(rename = "terminationReason")]
    pub termination_reason: String,
    #[serde(rename = "touchdownNominal")]
    pub touchdown_nominal: bool,
    #[serde(rename = "unsupportedHandling")]
    /// Classified-domain continuation only; undefined normal-station errors
    /// propagate as command errors before a result can be returned.
    pub unsupported_handling: String,
    #[serde(rename = "runManifest")]
    pub run_manifest: HashMap<String, serde_json::Value>,
    #[serde(rename = "landingMass")]
    pub landing_mass: f64,
    #[serde(rename = "flightDuration")]
    pub flight_duration: f64,
    pub validity: String,
    pub enveloped: bool,
    #[serde(rename = "offNominalExcursion")]
    pub off_nominal_excursion: bool,
    /// Why, when and how far the flight left the model's declared range.
    /// Diagnostic only: it never changes `validity`.
    #[serde(rename = "envelopeExcursion", skip_serializing_if = "Option::is_none")]
    pub envelope_excursion: Option<EnvelopeExcursionDto>,
    pub events: Vec<FlightEventDto>,
    /// ONE bounded display telemetry series (decimated); empty for every
    /// caller that did not ask the core to record (`to_flight_dto` leaves it
    /// empty — `simulate_flight` fills it via `flight_telemetry_dto`).
    pub telemetry: Vec<TelemetryPointDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moment_arm_history: Option<crate::moment_arm_history::MomentArmHistoryDto>,
    #[serde(rename = "ignitionLockedOut", skip_serializing_if = "Option::is_none")]
    pub ignition_locked_out: Option<bool>,
    #[serde(rename = "ignitionTiltDeg", skip_serializing_if = "Option::is_none")]
    pub ignition_tilt_deg: Option<f64>,
    #[serde(rename = "lockoutReason", skip_serializing_if = "Option::is_none")]
    pub lockout_reason: Option<String>,
    #[serde(rename = "boosterTrajectory", skip_serializing_if = "Option::is_none")]
    pub booster_trajectory: Option<BoosterTrajectoryDto>,
}

pub fn to_flight_dto(r: &astraea_core::six_dof::SimulationResult) -> FlightResultDto {
    let certified = r.validity == "PASS";
    let mut manifest = HashMap::new();
    manifest.insert(
        "frames".to_string(),
        serde_json::Value::String(
            "ENU x-East y-North z-Up; body origin at instantaneous combined CG; body +Y_B along vehicle axis"
                .to_string(),
        ),
    );
    manifest.insert(
        "ground".to_string(),
        serde_json::Value::String("flat z=0 AGL touchdown plane".to_string()),
    );
    manifest.insert(
        "atmosphere".to_string(),
        serde_json::Value::String(
            "ISA-1976 via getAtmosphereAt; power-law surface wind shear".to_string(),
        ),
    );
    manifest.insert(
        "depletion".to_string(),
        serde_json::Value::String(
            "impulse-proportional on thrust-curve integral (validateMotorSpec entry gate)".to_string(),
        ),
    );
    manifest.insert(
        "railContact".to_string(),
        serde_json::Value::String(
            "projected unilateral base contact with signed along-rail sliding; moments locked on rail"
                .to_string(),
        ),
    );
    manifest.insert(
        "recovery".to_string(),
        serde_json::Value::String(
            "canopy drag with declared empirical constant CD; zero airframe-CP static moment; inflation/shock absent"
                .to_string(),
        ),
    );
    // Semantic identity of the normal-force law. The historical assembly id
    // remains `flight-signed-normal-plus-wind-drag-v1`; these keys name the
    // law and the boattail policy that actually produced the run.
    manifest.insert(
        "normalLawId".to_string(),
        serde_json::Value::String(r.normal_law_id.to_string()),
    );
    manifest.insert(
        "boattailPolicy".to_string(),
        serde_json::Value::String(r.boattail_policy.to_string()),
    );
    manifest.insert(
        "finInterferenceId".to_string(),
        serde_json::Value::String(r.fin_interference_id.to_string()),
    );
    manifest.insert(
        "unsupportedHandling".to_string(),
        serde_json::Value::String(
            "continue-and-mark-UNKNOWN: classified out-of-domain loads continue with validity UNKNOWN and safety outputs closed; undefined normal-force CP (nonfinite, C < 1e-4, or C <= 64*epsilon*sumAbs) fails the command before arm use"
                .to_string(),
        ),
    );
    manifest.insert(
        "unsupportedScope".to_string(),
        serde_json::Value::Array(
            [
                "multi-stage separation and staging events",
                "rail tip-off dynamics and rail friction",
                "canopy inflation, attachment, and opening-shock loads",
                "non-flat terrain and terrain-relative deployment",
                "ensemble, uncertainty, and containment analysis",
                "sensor, interoperability, and competition-rule engines",
            ]
            .iter()
            .map(|s| serde_json::Value::String(s.to_string()))
            .collect(),
        ),
    );
    FlightResultDto {
        apogee_altitude: r.apogee_altitude,
        apogee_time: r.apogee_time,
        apogee_position: Vec3Dto {
            x: r.apogee_position.x,
            y: r.apogee_position.y,
            z: r.apogee_position.z,
        },
        max_velocity: r.max_velocity,
        max_mach: r.max_mach,
        max_acceleration_g: r.max_acceleration_g,
        burnout_altitude: r.burnout_altitude,
        burnout_velocity: r.burnout_velocity,
        burnout_time: r.burnout_time,
        rail_exit_velocity: r.rail_exit_velocity,
        effective_rail_length_m: Some(r.effective_rail_length_m),
        is_rail_exit_safe: certified && r.rail_exit_velocity >= 15.0,
        weathercock_angle_deg: r.weathercock_angle_deg,
        landing_position: Vec3Dto {
            x: r.landing_position.x,
            y: r.landing_position.y,
            z: r.landing_elevation_rel_m,
        },
        landing_distance: r.landing_distance,
        landing_velocity: r.landing_velocity,
        landing_descent_rate: r.landing_descent_rate,
        landing_kinetic_energy: r.landing_kinetic_energy,
        landing_elevation_rel_m: if r.landing_elevation_rel_m != 0.0 || r.landing_terrain_slope_deg != 0.0 {
            Some(r.landing_elevation_rel_m)
        } else {
            None
        },
        landing_terrain_slope_deg: if r.landing_elevation_rel_m != 0.0 || r.landing_terrain_slope_deg != 0.0 {
            Some(r.landing_terrain_slope_deg)
        } else {
            None
        },
        drogue_opening_shock_n: r.drogue_opening_shock_n,
        main_opening_shock_n: r.main_opening_shock_n,
        is_landing_safe: certified && r.terminated && r.landing_kinetic_energy <= 20.0,
        is_landing_velocity_safe: certified && r.terminated && r.landing_descent_rate <= 6.0,
        terminated: r.terminated,
        termination_reason: if r.terminated {
            "touchdown".to_string()
        } else {
            "timeout".to_string()
        },
        touchdown_nominal: if r.terminated {
            r.touchdown_nominal
        } else {
            false
        },
        unsupported_handling: "continue-and-mark-UNKNOWN".to_string(),
        run_manifest: manifest,
        landing_mass: r.landing_mass,
        flight_duration: r.flight_time,
        validity: r.validity.clone(),
        enveloped: r.enveloped,
        off_nominal_excursion: r.off_nominal_excursion,
        envelope_excursion: r.envelope_excursion.as_ref().map(EnvelopeExcursionDto::from),
        events: r
            .events
            .iter()
            .map(|e| FlightEventDto {
                time: e.time,
                name: e.name.clone(),
                altitude: e.altitude,
                velocity: e.velocity,
                description: e.description.clone(),
            })
            .collect(),
        telemetry: Vec::new(),
        moment_arm_history: None,
        ignition_locked_out: if r.ignition_locked_out || r.ignition_tilt_deg.is_some() {
            Some(r.ignition_locked_out)
        } else {
            None
        },
        ignition_tilt_deg: r.ignition_tilt_deg,
        lockout_reason: r.lockout_reason.clone(),
        booster_trajectory: r.booster_trajectory.as_ref().map(to_booster_trajectory_dto),
    }
}

// ---------------------------------------------------------------------------
// R44: calibrated axial drag on the flight path (opt-in)
//
// The 6-DOF consumes two 25-point Mach tables (`Vehicle::aero_powered_cd` /
// `aero_coasting_cd`) and interpolates them; nothing in the solver changes. R44
// only decides WHAT fills those two tables: the legacy build-up (absent) or the
// in-repo calibrated method evaluated at the run's own ascent altitudes. One
// `ResolvedFlightDrag` per command produces both the tables and the manifest
// text, so a run cannot claim a model it did not use.
// ---------------------------------------------------------------------------

/// Which run is asking. The ladder construction is identical; an ensemble
/// shares one ladder across its members, so its manifest says so.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FlightDragScope {
    Single,
    Ensemble,
}

/// One command's resolved drag decision. `Calibrated` carries everything the
/// table build and the manifest need; nothing is re-derived from the DTO later.
pub enum ResolvedFlightDrag {
    /// `flightDragSource` absent: the legacy tables, byte for byte.
    Legacy,
    /// The option asked for the calibrated method and the vehicle is refused by
    /// it (elliptical/freeform fins, second fin set, unknown component, ...).
    /// The flight still runs, on legacy drag, and the manifest says why.
    Refused { reason: String },
    /// The calibrated method models this vehicle.
    Calibrated {
        design: Box<astraea_core::calibrated::Design>,
        nozzle_in: Option<f64>,
        site: Option<astraea_core::calibrated::Site>,
        site_ft: f64,
        /// The declared site altitude in metres, printed verbatim by the
        /// manifest (the `Site` itself needs feet).
        site_altitude_m: f64,
        site_temperature_c: Option<f64>,
        tip_radius_m: Option<f64>,
        ladder_state: std::cell::Cell<u8>,
        /// Fin sets modelled as their equivalent trapezoid (coverage-10pct R2/R3).
        fin_conversions: Vec<String>,
    },
}

/// The station grid the solver interpolates over (mirrors `aero_at_mach`):
/// 37 stations over M 0..6 at exact 1/6-Mach spacing so stations 0..=24 match
/// the legacy 25-station M 0..4 grid bit-for-bit.
/// Note: extending the drag-table Mach ceiling to 6.0 does NOT claim
/// flight-validated accuracy above the demonstrated corpus (M <= 3.11).
const DRAG_STATIONS: usize = astraea_core::six_dof::DRAG_TABLE_STATIONS;
/// Half-width of a station bin in Mach (half of the 1/6-Mach station spacing).
const DRAG_HALF_WINDOW: f64 = 4.0 / 48.0;
/// Minimum ascent rows before a station contributes a ladder altitude.
const DRAG_MIN_ROWS: usize = 5;

fn drag_median(mut v: Vec<f64>) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).expect("ladder altitudes are finite"));
    let n = v.len();
    if n % 2 == 1 {
        v[n / 2]
    } else {
        0.5 * (v[n / 2 - 1] + v[n / 2])
    }
}

/// Per-station median AGL altitude of one phase (R41's frozen rule).
///
/// `TelemetryPoint.altitude` is metres AGL; `EvalOptions.altitude_ft` is feet.
/// Convert once here, never at the `calibrated::evaluate` call.
fn station_altitudes(
    rows: &[&astraea_core::telemetry::TelemetryPoint],
    burn: f64,
    powered: bool,
) -> Vec<Option<f64>> {
    station_altitudes_window(rows, f64::NEG_INFINITY, burn, powered, DRAG_MIN_ROWS)
}

/// Per-station median AGL altitude of one phase within a stage's active slice.
/// A row is powered iff `ign <= row.time < burn`; otherwise it is coasting.
/// Passing `ign = f64::NEG_INFINITY, min_rows = DRAG_MIN_ROWS` reproduces the
/// single-stage `station_altitudes` rule bit-for-bit.
fn station_altitudes_window(
    rows: &[&astraea_core::telemetry::TelemetryPoint],
    ign: f64,
    burn: f64,
    powered: bool,
    min_rows: usize,
) -> Vec<Option<f64>> {
    let mut vals: Vec<Option<f64>> = vec![None; DRAG_STATIONS];
    for (i, slot) in vals.iter_mut().enumerate() {
        // Exact 1/6-Mach spacing: i = 0..=24 matches legacy `i * 4.0 / 24.0`
        // bit-for-bit, and i = 36 hits 6.0 exactly.
        let m = i as f64 * 4.0 / 24.0;
        let mut win = Vec::new();
        for row in rows {
            let is_powered_row = row.time >= ign && row.time < burn;
            if is_powered_row != powered
                || row.mach <= 0.02
                || row.angle_of_attack_deg.abs() > 2.0
            {
                continue;
            }
            if (row.mach - m).abs() <= DRAG_HALF_WINDOW {
                win.push(row.altitude / 0.3048);
            }
        }
        if win.len() >= min_rows {
            *slot = Some(drag_median(win));
        }
    }
    let populated: Vec<usize> = vals
        .iter()
        .enumerate()
        .filter(|(_, v)| v.is_some())
        .map(|(i, _)| i)
        .collect();
    if populated.is_empty() {
        return vals;
    }
    for i in 0..DRAG_STATIONS {
        if vals[i].is_none() {
            let j = *populated
                .iter()
                .min_by_key(|&&k| (k as i64 - i as i64).abs())
                .expect("populated is non-empty");
            vals[i] = vals[j];
        }
    }
    vals
}

fn drag_opt_inches(value: Option<f64>) -> Option<f64> {
    value.map(|v| v / 0.0254)
}

/// Resolve the flight's axial-drag source from the declared inputs.
///
/// `physics` is the resolved R42 input set (the same value the flight uses), so
/// an invalid site temperature keeps R42's own refusal text and the drag air
/// cannot disagree with the flight air.
pub fn validate_nozzle_geometry(fv: &FrontendVehicle, fo: &FlightOptionsDto) -> Result<(), String> {
    if fv.nozzle_exit_diameter.is_none() && fo.nozzle_exit_diameter.is_none() { return Ok(()); }
    let aft = fv.components.iter().rev().find_map(|c| match c.kind.as_str() {
        "transition" => c.aft_diameter,
        "bodytube" => c.outer_diameter,
        "nosecone" => c.base_diameter,
        _ => None,
    }).ok_or_else(|| "simulate6DofFlight: no aft-body diameter for nozzle validation".to_string())?;
    for (name, value) in [("vehicle.nozzleExitDiameter", fv.nozzle_exit_diameter), ("options.nozzleExitDiameter", fo.nozzle_exit_diameter)] {
        if let Some(d) = value {
            if !d.is_finite() || d < 0.0 || d > aft {
                return Err(format!("simulate6DofFlight: {name} {d:?} m must be finite and within 0..={aft:?} m (aft-body diameter)"));
            }
        }
    }
    Ok(())
}

pub fn resolve_flight_drag(
    fv: &FrontendVehicle,
    fo: &FlightOptionsDto,
    physics: &astraea_core::six_dof::FlightPhysicsInputs,
) -> Result<ResolvedFlightDrag, String> {
    let Some(raw) = fo.flight_drag_source.as_deref() else {
        return Ok(ResolvedFlightDrag::Legacy);
    };
    if raw != "calibrated" {
        return Err(format!(
            "simulate6DofFlight: flightDragSource \"{raw}\" is not a supported drag source \
             (supported: \"calibrated\")"
        ));
    }
    // to_aero_vehicle also validates the declared nose tip radius.
    let aero = to_aero_vehicle(fv)?;
    let site_ft = physics.site_altitude_m / 0.3048;
    // The manifest prints the declared inputs, never a unit round trip.
    let site_temperature_c = fo.launch_site_temperature_c;
    let site = match physics.site_temperature_k {
        None => None,
        Some(ts) => Some(
            astraea_core::calibrated::Site::new(site_ft, (ts - 273.15) * 1.8 + 32.0)
                .map_err(|e| format!("simulate6DofFlight: calibrated drag site: {e}"))?,
        ),
    };
    let nozzle_in = drag_opt_inches(fv.nozzle_exit_diameter);
    let tip_radius_m = fv
        .components
        .iter()
        .find(|c| c.kind == "nosecone")
        .and_then(|c| c.tip_radius);
    match astraea_core::aero_model::design_from_app_vehicle(&aero) {
        Ok(design) => Ok(ResolvedFlightDrag::Calibrated {
            design: Box::new(design),
            nozzle_in,
            site,
            site_ft,
            site_altitude_m: physics.site_altitude_m,
            site_temperature_c,
            tip_radius_m,
            ladder_state: std::cell::Cell::new(0),
            fin_conversions: astraea_core::aero_model::fin_conversions(&aero),
        }),
        Err(e) => Ok(ResolvedFlightDrag::Refused {
            reason: e.to_string(),
        }),
    }
}

impl ResolvedFlightDrag {
    /// The two 25-point tables, from the baseline pass's own ascent rows.
    /// `Ok(None)` for the legacy source; `Err` when the calibrated method asked
    /// for a table it cannot build (fail closed, no silent legacy fallback).
    pub fn tables(
        &self,
        pass1: &astraea_core::six_dof::SimulationResult,
        burn_time: f64,
    ) -> Result<Option<(Vec<f64>, Vec<f64>)>, String> {
        let ResolvedFlightDrag::Calibrated {
            design,
            nozzle_in,
            site,
            site_ft,
            ladder_state,
            ..
        } = self
        else {
            return Ok(None);
        };
        let rows: Vec<&astraea_core::telemetry::TelemetryPoint> = pass1
            .telemetry
            .iter()
            .filter(|p| p.time <= pass1.apogee_time)
            .collect();
        // AGL ladder; without a site temperature the method's air is anchored at
        // sea level, so the station altitude is absolute (R41's dev construction).
        let offset_ft = if site.is_some() { 0.0 } else { *site_ft };
        let mut powered_alt = station_altitudes(&rows, burn_time, true);
        let mut coasting_alt = station_altitudes(&rows, burn_time, false);
        let p_empty = powered_alt.iter().all(Option::is_none);
        let c_empty = coasting_alt.iter().all(Option::is_none);
        if p_empty && c_empty {
            ladder_state.set(2);
            return Ok(None);
        }
        if p_empty { powered_alt.clone_from(&coasting_alt); ladder_state.set(1); }
        if c_empty { coasting_alt.clone_from(&powered_alt); ladder_state.set(1); }
        Self::evaluate_ladder(design, *nozzle_in, *site, offset_ft, &powered_alt, &coasting_alt)
    }

    /// Stage-sliced calibrated drag tables for multi-stage flights.
    ///
    /// Slices `pass1.telemetry` strictly to stage `k`'s active interval
    /// `[stage_start, stage_end]` (capped at `pass1.apogee_time`) and splits
    /// powered vs coasting using stage `k`'s own `[stage_ignition, stage_burnout)`
    /// burn window. If the stage slice is too sparse (< 5 rows per Mach bin in
    /// both phases), relaxes to >= 1 row per bin within the stage slice before
    /// falling back to the full baseline ascent ladder so short stages never
    /// fail spuriously.
    pub fn tables_for_stage(
        &self,
        pass1: &astraea_core::six_dof::SimulationResult,
        stage_start: f64,
        stage_ignition: f64,
        stage_burnout: f64,
        stage_end: f64,
    ) -> Result<Option<(Vec<f64>, Vec<f64>)>, String> {
        let ResolvedFlightDrag::Calibrated {
            design,
            nozzle_in,
            site,
            site_ft,
            ladder_state,
            ..
        } = self
        else {
            return Ok(None);
        };
        let upper_t = stage_end.min(pass1.apogee_time);
        let stage_rows: Vec<&astraea_core::telemetry::TelemetryPoint> = pass1
            .telemetry
            .iter()
            .filter(|p| p.time >= stage_start && p.time <= upper_t)
            .collect();
        let offset_ft = if site.is_some() { 0.0 } else { *site_ft };
        let mut powered_alt =
            station_altitudes_window(&stage_rows, stage_ignition, stage_burnout, true, DRAG_MIN_ROWS);
        let mut coasting_alt =
            station_altitudes_window(&stage_rows, stage_ignition, stage_burnout, false, DRAG_MIN_ROWS);
        let mut p_empty = powered_alt.iter().all(Option::is_none);
        let mut c_empty = coasting_alt.iter().all(Option::is_none);
        if p_empty && c_empty && !stage_rows.is_empty() {
            // Relax minimum bin density within the stage's own slice before widening.
            powered_alt = station_altitudes_window(&stage_rows, stage_ignition, stage_burnout, true, 1);
            coasting_alt = station_altitudes_window(&stage_rows, stage_ignition, stage_burnout, false, 1);
            p_empty = powered_alt.iter().all(Option::is_none);
            c_empty = coasting_alt.iter().all(Option::is_none);
        }
        if p_empty && c_empty {
            // Safe fallback if this stage had no eligible ascent rows at all.
            return self.tables(pass1, stage_burnout);
        }
        if p_empty { powered_alt.clone_from(&coasting_alt); ladder_state.set(1); }
        if c_empty { coasting_alt.clone_from(&powered_alt); ladder_state.set(1); }
        Self::evaluate_ladder(design, *nozzle_in, *site, offset_ft, &powered_alt, &coasting_alt)
    }

    fn evaluate_ladder(
        design: &astraea_core::calibrated::Design,
        nozzle_in: Option<f64>,
        site: Option<astraea_core::calibrated::Site>,
        offset_ft: f64,
        powered_alt: &[Option<f64>],
        coasting_alt: &[Option<f64>],
    ) -> Result<Option<(Vec<f64>, Vec<f64>)>, String> {
        let mut powered = Vec::with_capacity(DRAG_STATIONS);
        let mut coasting = Vec::with_capacity(DRAG_STATIONS);
        for i in 0..DRAG_STATIONS {
            let mach = (i as f64 * 4.0 / 24.0).max(0.01);
            for (out, alt, is_powered) in [
                (&mut powered, powered_alt, true),
                (&mut coasting, coasting_alt, false),
            ] {
                let Some(a) = alt[i] else {
                    return Err(format!(
                        "simulate6DofFlight: calibrated axial drag has no ascent rows for Mach \
                         station {i} in the {} phase",
                        if is_powered { "powered" } else { "coasting" }
                    ));
                };
                let point = astraea_core::calibrated::evaluate(
                    design,
                    &astraea_core::calibrated::EvalOptions {
                        mach,
                        alpha_deg: 0.0,
                        method: astraea_core::calibrated::CpMethod::Barrowman,
                        nozzle_exit_in: nozzle_in,
                        altitude_ft: Some(a + offset_ft),
                        site,
                    },
                )
                .map_err(|e| {
                    format!("simulate6DofFlight: calibrated axial drag at Mach {mach}: {e}")
                })?;
                out.push(if is_powered {
                    point.cd_power_on
                } else {
                    point.cd_power_off
                });
            }
        }
        Ok(Some((powered, coasting)))
    }

    /// The `axialDrag` manifest string for this run. Always present: an absent
    /// option must be visible, not silent.
    pub fn manifest_text(&self, scope: FlightDragScope) -> String {
        const LEGACY: &str = "legacy 25-station Mach drag tables from compute_aerodynamic_curves";
        match self {
            ResolvedFlightDrag::Legacy => format!("{LEGACY}; calibrated drag not requested"),
            ResolvedFlightDrag::Refused { reason } => {
                format!("{LEGACY}; legacy drag used (refused: {reason})")
            }
            ResolvedFlightDrag::Calibrated {
                site_temperature_c,
                site_altitude_m,
                tip_radius_m,
                nozzle_in,
                ladder_state,
                fin_conversions,
                ..
            } => {
                if ladder_state.get() == 2 { return format!("{LEGACY}; legacy drag used (refused: no eligible ascent ladder rows in either phase)"); }
                let ladder = match scope {
                    FlightDragScope::Single => {
                        "25-station table at the run's own ascent altitudes".to_string()
                    }
                    FlightDragScope::Ensemble => {
                        "25-station table at the nominal baseline flight's ascent altitudes"
                            .to_string()
                    }
                };
                let sharing = match scope {
                    FlightDragScope::Single => String::new(),
                    FlightDragScope::Ensemble => {
                        "; drag ladder from the nominal baseline flight; ensemble members share it"
                            .to_string()
                    }
                };
                let radius = match tip_radius_m {
                    Some(r) => format!("nose tipRadius {r} m"),
                    None => "nose tipRadius none (sharp)".to_string(),
                };
                let nozzle = match nozzle_in {
                    Some(d) => format!("design nozzle exit {d} in"),
                    None => "design nozzle exit none (method default)".to_string(),
                };
                let air = match site_temperature_c {
                    Some(c) => format!("site-anchored air at {site_altitude_m} m ASL, {c} degC"),
                    None => "method reference air at altitude above sea level".to_string(),
                };
                let cross_phase = if ladder_state.get() == 1 { "; cross-phase nearest fill" } else { "" };
                let fins: String = fin_conversions.iter().map(|n| format!("; {n}")).collect();
                format!(
                    "calibrated build-up axial drag (alpha = 0) from the in-repo method port; \
                     {ladder} (median AGL per Mach bin over the baseline pass, minimum 5 rows per \
                     bin, nearest-station fill){cross_phase}{sharing}{fins}; {radius}; {nozzle}; {air}; \
                     Niskanen square-fin pressure above Mach 0.9; not a validated \
                     model"
                )
            }
        }
    }
}

/// R44: write the resolved drag source into the result's model manifest.
/// `text` comes from the same `ResolvedFlightDrag` that filled the tables.
/// Coverage-10pct R10: name the air-brake model the run flew, if any.
pub fn apply_airbrakes(dto: &mut FlightResultDto, ab: Option<&astraea_core::six_dof::Airbrakes>) {
    let Some(ab) = ab else { return };
    let mode = match &ab.mode {
        astraea_core::six_dof::AirbrakeMode::Schedule(p) => format!("time schedule of {} points", p.len()),
        astraea_core::six_dof::AirbrakeMode::TargetApogee { target_agl_m, band_m } =>
            format!("apogee controller, target {target_agl_m} m AGL, full open at {band_m} m predicted overshoot (closed while powered or descending)"),
    };
    let how = if ab.override_airframe { "replaces the airframe drag while deployed" } else { "adds to the airframe drag while deployed" };
    dto.run_manifest.insert(
        "airbrakes".to_string(),
        serde_json::Value::String(format!(
            "air brakes: CD table {}×{} (level × Mach) on {} m², {how}; {mode}; never under a canopy",
            ab.levels.len(), ab.machs.len(), ab.ref_area_m2
        )),
    );
}

pub fn apply_axial_drag(dto: &mut FlightResultDto, text: &str) {
    dto.run_manifest.insert(
        "axialDrag".to_string(),
        serde_json::Value::String(text.to_string()),
    );
}

/// R42: write the optional flight-physics inputs into the result's model
/// manifest.
///
/// The strings are built from the resolved inputs the flight actually used
/// (`astraea_core::six_dof::flight_physics_inputs`), never from a second reading
/// of the DTO, so the manifest cannot claim a model the run did not use. The
/// pre-existing `atmosphere` text is replaced only when the anchored column ran;
/// `thrustPressure` is always stated (coordinator decision D-R42-2), so a run
/// without the inputs says so explicitly instead of staying silent.
pub fn apply_flight_physics(
    dto: &mut FlightResultDto,
    physics: &astraea_core::six_dof::FlightPhysicsInputs,
) {
    if let Some(ts) = physics.site_temperature_k {
        dto.run_manifest.insert(
            "atmosphere".to_string(),
            serde_json::Value::String(format!(
                "site-anchored dry-air lapse from the declared launch-site temperature: \
                 Ts = {ts} K at hs = {} m ASL, L = 0.0065 K/m to 11 km ASL then isothermal; \
                 pressure, density and speed of sound hydrostatically consistent; \
                 not a measured sounding",
                physics.site_altitude_m
            )),
        );
    }
    let measured = physics.terms.as_ref().and_then(|t| t.measured.as_ref());
    if let Some(m) = measured {
        let k = m.knots();
        dto.run_manifest.insert(
            "atmosphere".to_string(),
            serde_json::Value::String(format!(
                "measured atmosphere table: {} knots from {} to {} m ASL (T linear, ln p linear \
                 in altitude; isothermal hydrostatic above the top knot); density and speed of \
                 sound from p and T; replaces the site-anchored lapse for the flight air",
                k.len(), k[0][0], k[k.len() - 1][0]
            )),
        );
    }
    let p_ref = physics.thrust_reference_pressure_pa.unwrap_or(101_325.0);
    let pressure_text = match (physics.nozzle_exit_diameter_m, physics.exit_area_m2) {
        (None, _) => {
            "no back-pressure term: no flight nozzleExitDiameter supplied (A_e = 0)".to_string()
        }
        (Some(d), None) => {
            format!("no back-pressure term: nozzleExitDiameter = {d} m (A_e = 0)")
        }
        (Some(d), Some(a)) => format!(
            "A_e = {a} m^2 from nozzleExitDiameter {d} m; p_ref = {p_ref} Pa; \
             p_amb from the {} atmosphere at altitude ASL, while motor thrust > 0",
            if measured.is_some() {
                "measured-table"
            } else if physics.site_temperature_k.is_some() {
                "site-anchored"
            } else {
                "ISA-1976"
            }
        ),
    };
    dto.run_manifest.insert(
        "thrustPressure".to_string(),
        serde_json::Value::String(pressure_text),
    );
    dto.run_manifest.insert(
        "recoveryTumbleDrag".to_string(),
        serde_json::Value::String(if physics.drogue_tumble_drag_enabled {
            format!(
                "enabled (Cd_tumble = {} on D*L under distinct dual-deploy drogue and unrecovered booster; single-deploy unchanged)",
                astraea_core::six_dof::DROGUE_BODY_TUMBLE_CD
            )
        } else {
            "disabled (enableDrogueTumbleDrag = false)".to_string()
        }),
    );
}

/// Bounded display telemetry for the wire (IPC rule: one series, never
/// per-step streaming).
///
/// Decimates the FULL native series (`SimulationResult::telemetry`, recorded
/// only when the core options asked for it) to at most
/// `astraea_core::telemetry::MAX_TELEMETRY_POINTS` points, always keeping the
/// first, terminal and event-time samples, with strictly increasing times.
/// Fails closed — never truncates silently — on a non-finite value or an
/// unsatisfiable series.
pub fn flight_telemetry_dto(
    r: &astraea_core::six_dof::SimulationResult,
) -> Result<Vec<TelemetryPointDto>, String> {
    let event_times: Vec<f64> = r.events.iter().map(|e| e.time).collect();
    let bounded = astraea_core::telemetry::decimate_telemetry(
        &r.telemetry,
        &event_times,
        astraea_core::telemetry::MAX_TELEMETRY_POINTS,
    )?;
    let mut out = Vec::with_capacity(bounded.len());
    for p in bounded {
        let finite = p.time.is_finite()
            && p.position.x.is_finite()
            && p.position.y.is_finite()
            && p.position.z.is_finite()
            && p.velocity.x.is_finite()
            && p.velocity.y.is_finite()
            && p.velocity.z.is_finite()
            && p.speed.is_finite()
            && p.mach.is_finite()
            && p.altitude.is_finite()
            && p.acceleration.is_finite()
            && p.angular_velocity.p.is_finite()
            && p.angular_velocity.q.is_finite()
            && p.angular_velocity.r.is_finite()
            && p.angle_of_attack_deg.is_finite()
            && p.q.w.is_finite()
            && p.q.x.is_finite()
            && p.q.y.is_finite()
            && p.q.z.is_finite()
            && p.pitch_deg.is_finite()
            && p.roll_deg.is_finite()
            && p.yaw_deg.is_finite()
            && p.drag.is_finite()
            && p.thrust.is_finite()
            && p.mass.is_finite()
            && p.dynamic_pressure.is_finite();
        if !finite {
            return Err(format!(
                "simulate_flight: telemetry at t={} s is non-finite; refusing to emit a display series",
                p.time
            ));
        }
        out.push(TelemetryPointDto {
            time: p.time,
            position: Vec3Dto { x: p.position.x, y: p.position.y, z: p.position.z },
            velocity: Vec3Dto { x: p.velocity.x, y: p.velocity.y, z: p.velocity.z },
            speed: p.speed,
            mach: p.mach,
            altitude: p.altitude,
            acceleration: p.acceleration,
            angular_velocity: BodyRatesDto {
                p: p.angular_velocity.p,
                q: p.angular_velocity.q,
                r: p.angular_velocity.r,
            },
            angle_of_attack_deg: p.angle_of_attack_deg,
            q: QuatDto { w: p.q.w, x: p.q.x, y: p.q.y, z: p.q.z },
            pitch_deg: p.pitch_deg,
            roll_deg: p.roll_deg,
            yaw_deg: p.yaw_deg,
            drag: p.drag,
            thrust: p.thrust,
            mass: p.mass,
            dynamic_pressure: p.dynamic_pressure,
        });
    }
    Ok(out)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LandingPointDto {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DispersionResultDto {
    pub normal_law_id: String,
    pub boattail_policy: String,
    pub fin_interference_id: String,
    /// R44: axial-drag source identity for every run in this dispersion.
    pub axial_drag: String,
    pub mean: LandingPointDto,
    pub covariance: CovarianceDto,
    pub sigma1: f64,
    pub sigma2: f64,
    #[serde(rename = "thetaDeg")]
    pub theta_deg: f64,
    #[serde(rename = "containmentRadii")]
    pub containment_radii: ContainmentDto,
    pub landings: Vec<LandingPointDto>,
    #[serde(rename = "successfulRuns")]
    pub successful_runs: i64,
    #[serde(rename = "failedRuns")]
    pub failed_runs: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CovarianceDto {
    pub xx: f64,
    pub xy: f64,
    pub yy: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainmentDto {
    pub r50: f64,
    pub r90: f64,
    pub r99: f64,
}

pub fn to_dispersion_dto(
    r: &astraea_core::monte_carlo::DispersionResult,
    normal_identity: (&str, &str),
    axial_drag: &str,
) -> DispersionResultDto {
    DispersionResultDto {
        normal_law_id: normal_identity.0.to_string(),
        boattail_policy: normal_identity.1.to_string(),
        fin_interference_id: astraea_core::aero::FIN_INTERFERENCE_ID.to_string(),
        axial_drag: axial_drag.to_string(),
        mean: LandingPointDto {
            x: r.mean.x,
            y: r.mean.y,
        },
        covariance: CovarianceDto {
            xx: r.covariance.xx,
            xy: r.covariance.xy,
            yy: r.covariance.yy,
        },
        sigma1: r.sigma1,
        sigma2: r.sigma2,
        theta_deg: r.theta_deg,
        containment_radii: ContainmentDto {
            r50: r.containment.r50,
            r90: r.containment.r90,
            r99: r.containment.r99,
        },
        landings: r
            .landings
            .iter()
            .map(|p| LandingPointDto { x: p.x, y: p.y })
            .collect(),
        successful_runs: r.successful_runs,
        failed_runs: r.failed_runs,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChamberDto {
    #[serde(rename = "Tc")]
    pub tc: f64,
    pub gamma: f64,
    pub mol_weight: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NozzleDto {
    #[serde(rename = "ispVac")]
    pub isp_vac: f64,
    #[serde(rename = "ispSea")]
    pub isp_sea: f64,
    pub cstar: f64,
    #[serde(rename = "cfVac")]
    pub cf_vac: f64,
    #[serde(rename = "cfSea")]
    pub cf_sea: f64,
    #[serde(rename = "exitMach")]
    pub exit_mach: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MassComponentDto {
    pub id: String,
    pub mass: f64,
    #[serde(rename = "localCG")]
    pub local_cg: f64,
    #[serde(rename = "globalCG")]
    pub global_cg: f64,
    #[serde(rename = "axialStart")]
    pub axial_start: f64,
    #[serde(rename = "axialEnd")]
    pub axial_end: f64,
    pub length: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MassRollupDto {
    pub total_mass: f64,
    pub cg: f64,
    pub total_length: f64,
    pub max_diameter: f64,
    pub reference_diameter: f64,
    pub components: Vec<MassComponentDto>,
}

pub fn to_mass_dto(r: &astraea_core::mass::VehicleMassRollup) -> MassRollupDto {
    MassRollupDto {
        total_mass: r.total_mass,
        cg: r.cg,
        total_length: r.total_length,
        max_diameter: r.max_diameter,
        reference_diameter: r.reference_diameter,
        components: r
            .components
            .iter()
            .map(|c| MassComponentDto {
                id: c.id.clone(),
                mass: c.mass,
                local_cg: c.local_cg,
                global_cg: c.global_cg,
                axial_start: c.axial_start,
                axial_end: c.axial_end,
                length: c.length,
            })
            .collect(),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContributionDto {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub mass: f64,
    pub cg: f64,
    pub cp: Option<f64>,
    pub cna: Option<f64>,
    #[serde(rename = "axialStart")]
    pub axial_start: f64,
    #[serde(rename = "axialEnd")]
    pub axial_end: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StabilityDto {
    pub total_length: f64,
    pub max_diameter: f64,
    pub reference_diameter: f64,
    pub total_mass: f64,
    pub cg: f64,
    pub cp: f64,
    #[serde(rename = "staticMarginCalibers")]
    pub static_margin_calibers: f64,
    #[serde(rename = "totalCNa")]
    pub total_cna: f64,
    #[serde(rename = "isStable")]
    pub is_stable: bool,
    #[serde(rename = "isOverStable")]
    pub is_over_stable: bool,
    pub contributions: Vec<ContributionDto>,
    /// Present only when the built-up provider produced the totals.
    #[serde(rename = "modelId", skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(rename = "modelVersion", skip_serializing_if = "Option::is_none")]
    pub model_version: Option<String>,
    /// True when the totals have no labelled component breakdown (provider
    /// path). Omitted on the legacy path so its bytes stay identical.
    #[serde(rename = "breakdownUnavailable", skip_serializing_if = "is_false")]
    pub breakdown_unavailable: bool,
}

pub fn to_stability_dto(r: &astraea_core::aero::StabilityAnalysis) -> StabilityDto {
    StabilityDto {
        total_length: r.total_length,
        max_diameter: r.max_diameter,
        reference_diameter: r.reference_diameter,
        total_mass: r.total_mass,
        cg: r.cg,
        cp: r.cp,
        static_margin_calibers: r.static_margin_calibers,
        total_cna: r.total_cna,
        is_stable: r.is_stable,
        is_over_stable: r.is_over_stable,
        contributions: r
            .contributions
            .iter()
            .map(|c| ContributionDto {
                id: c.id.clone(),
                name: c.name.clone(),
                kind: c.kind.clone(),
                mass: c.mass,
                cg: c.cg,
                cp: c.cp,
                cna: c.cna,
                axial_start: c.axial_start,
                axial_end: c.axial_end,
            })
            .collect(),
        model_id: None,
        model_version: None,
        breakdown_unavailable: false,
    }
}

/// Stability DTO for the built-up provider: totals, identity, and the explicit
/// "no labelled breakdown" marker; contributions stay empty.
pub fn to_provider_stability_dto(
    r: &astraea_core::aero::StabilityAnalysis,
    model_id: &str,
    model_version: &str,
) -> StabilityDto {
    StabilityDto {
        total_length: r.total_length,
        max_diameter: r.max_diameter,
        reference_diameter: r.reference_diameter,
        total_mass: r.total_mass,
        cg: r.cg,
        cp: r.cp,
        static_margin_calibers: r.static_margin_calibers,
        total_cna: r.total_cna,
        is_stable: r.is_stable,
        is_over_stable: r.is_over_stable,
        contributions: Vec::new(),
        model_id: Some(model_id.to_string()),
        model_version: Some(model_version.to_string()),
        breakdown_unavailable: true,
    }
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DragPointDto {
    pub mach: f64,
    #[serde(rename = "totalCd")]
    pub total_cd: f64,
    #[serde(rename = "frictionCd")]
    pub friction_cd: f64,
    #[serde(rename = "waveCd")]
    pub wave_cd: f64,
    #[serde(rename = "baseCd")]
    pub base_cd: f64,
    #[serde(rename = "protuberanceCd")]
    pub protuberance_cd: f64,
    pub cp: f64,
    #[serde(rename = "staticMarginCalibers")]
    pub static_margin_calibers: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AeroCurvesDto {
    #[serde(rename = "machPoints")]
    pub mach_points: Vec<f64>,
    #[serde(rename = "dragCurves")]
    pub drag_curves: Vec<DragPointDto>,
    #[serde(rename = "maxTransonicCd")]
    pub max_transonic_cd: f64,
    #[serde(rename = "machAtMaxCd")]
    pub mach_at_max_cd: f64,
    #[serde(rename = "subsonicCd")]
    pub subsonic_cd: f64,
    #[serde(rename = "supersonicCdMach2")]
    pub supersonic_cd_mach2: f64,
    #[serde(rename = "modelId", skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(rename = "modelVersion", skip_serializing_if = "Option::is_none")]
    pub model_version: Option<String>,
    #[serde(rename = "breakdownUnavailable", skip_serializing_if = "is_false")]
    pub breakdown_unavailable: bool,
    /// Present only for the composed (hybrid) model.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub composition: Option<CompositionDto>,
}

/// The hybrid's band and reference state, recorded with composed curves.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositionDto {
    pub kind: &'static str,
    pub band_low_mach: f64,
    pub band_high_mach: f64,
    pub reference_atmosphere: &'static str,
}

pub fn to_curves_dto(r: &astraea_core::aero::AeroCurveResult) -> AeroCurvesDto {
    AeroCurvesDto {
        mach_points: r.mach_points.clone(),
        drag_curves: r
            .drag_curves
            .iter()
            .map(|d| DragPointDto {
                mach: d.mach,
                total_cd: d.total_cd,
                friction_cd: d.friction_cd,
                wave_cd: d.wave_cd,
                base_cd: d.base_cd,
                protuberance_cd: d.protuberance_cd,
                cp: d.cp,
                static_margin_calibers: d.static_margin_calibers,
            })
            .collect(),
        max_transonic_cd: r.max_transonic_cd,
        mach_at_max_cd: r.mach_at_max_cd,
        subsonic_cd: r.subsonic_cd,
        supersonic_cd_mach2: r.supersonic_cd_mach2,
        model_id: None,
        model_version: None,
        breakdown_unavailable: false,
        composition: None,
    }
}

/// Curves DTO for the built-up provider (method-only or hybrid).
pub fn to_provider_curves_dto(
    r: &astraea_core::aero::AeroCurveResult,
    breakdown_available: bool,
    model_id: &str,
    model_version: &str,
    composition: Option<&crate::aero_provider::CompositionMeta>,
) -> AeroCurvesDto {
    let mut dto = to_curves_dto(r);
    dto.model_id = Some(model_id.to_string());
    dto.model_version = Some(model_version.to_string());
    dto.breakdown_unavailable = !breakdown_available;
    dto.composition = composition.map(|meta| CompositionDto {
        kind: "total-cd-band",
        band_low_mach: meta.band_low_mach,
        band_high_mach: meta.band_high_mach,
        reference_atmosphere: meta.reference_atmosphere,
    });
    dto
}

#[cfg(test)]
mod dto_tests {
    use super::*;

    fn alpha_vehicle_json() -> serde_json::Value {
        serde_json::json!({
            "components": [
                {"id":"alpha-nc","name":"Ogive Nosecone","type":"nosecone","materialId":"pla_3dprint",
                 "shape":"ogive","length":0.165,"baseDiameter":0.0248,"wallThickness":0.0015,"isHollow":true},
                {"id":"alpha-bt","name":"Main Body Tube (BT-50)","type":"bodytube",
                 "length":0.311,"outerDiameter":0.0248,"innerDiameter":0.0241,
                 "isMotorMount":true,"materialId":"cardboard"},
                {"id":"alpha-fins","name":"Stabilizer Fins (3-Fin)","type":"trapezoidfinset",
                 "finCount":3.0,"rootChord":0.070,"tipChord":0.028,"span":0.051,
                 "sweepLength":0.038,"thickness":0.002,"crossSection":"rounded",
                 "axialOffset":0.241,"materialId":"pla_3dprint"},
                {"id":"alpha-chute","name":"12in Parachute","type":"parachute",
                 "mass":0.008,"diameter":0.305,"cd":0.8,"axialOffset":0.05,"materialId":"cardboard"}
            ]
        })
    }

    fn c6_motor() -> FrontendMotor {
        FrontendMotor {
            designation: Some("Estes C6".to_string()),
            diameter: 0.018,
            length: 0.070,
            burn_time: 1.86,
            propellant_mass: 0.0125,
            total_mass: 0.0248,
            dry_mass: 0.0123,
            max_thrust: Some(14.2),
            thrust_curve: vec![
                FrontendThrustPoint { time: 0.0, thrust: 0.0 },
                FrontendThrustPoint { time: 0.08, thrust: 4.5 },
                FrontendThrustPoint { time: 0.18, thrust: 14.2 },
                FrontendThrustPoint { time: 0.28, thrust: 8.5 },
                FrontendThrustPoint { time: 0.50, thrust: 4.8 },
                FrontendThrustPoint { time: 1.00, thrust: 4.4 },
                FrontendThrustPoint { time: 1.50, thrust: 4.2 },
                FrontendThrustPoint { time: 1.86, thrust: 0.0 },
            ],
            mass_table: None,
        }
    }

    /// Mirrors the TS `retains a motor across a short aft fin can` test: the
    /// retained length runs forward through contiguous parts the motor clears.
    #[test]
    fn motor_retention_spans_the_contiguous_chain_ahead_of_the_mount() {
        let vehicle = |body_bore: f64| -> FrontendVehicle {
            serde_json::from_value(serde_json::json!({"components": [
                {"id":"n","name":"n","type":"nosecone","materialId":"cardboard","shape":"ogive","length":0.2,"baseDiameter":0.042,"wallThickness":0.001,"isHollow":true},
                {"id":"b","name":"b","type":"bodytube","materialId":"cardboard","length":0.6,"outerDiameter":0.042,"innerDiameter":body_bore},
                {"id":"f","name":"f","type":"bodytube","materialId":"cardboard","length":0.1,"outerDiameter":0.042,"innerDiameter":0.040,"isMotorMount":true}
            ]})).unwrap()
        };
        let mut motor = c6_motor();
        motor.length = 0.3;
        motor.diameter = 0.038;
        assert!(prepare_flight_vehicle(&vehicle(0.040), &motor).is_ok());
        let err = prepare_flight_vehicle(&vehicle(0.030), &motor).unwrap_err();
        assert!(err.contains("not retained by mount 'f'"), "{err}");
    }

    #[test]
    fn signed_normal_contribution_requires_finite_station_and_keeps_couples() {
        let (mut c, mut j, mut s) = (0.0, 0.0, 0.0);
        add_normal_contribution(Some(2.0), Some(1.0), "positive", &mut c, &mut j, &mut s).unwrap();
        add_normal_contribution(Some(-2.0), Some(2.0), "negative", &mut c, &mut j, &mut s).unwrap();
        assert_eq!((c,j,s),(0.0,-2.0,4.0));
        for cp in [None, Some(f64::NAN), Some(f64::INFINITY)] {
            assert!(add_normal_contribution(Some(-1.0), cp, "bad", &mut c, &mut j, &mut s).is_err());
        }
        assert!(add_normal_contribution(Some(f64::NAN), Some(1.0), "bad", &mut c, &mut j, &mut s).is_err());
        add_normal_contribution(Some(0.0), None, "zero", &mut c, &mut j, &mut s).unwrap();
        assert_eq!((c,j,s),(0.0,-2.0,4.0));
    }

    #[test]
    fn actual_native_preparation_and_loads_match_signed_stability_at_low_mach() {
        use astraea_core::six_dof::{self, Quat, RigidState, Vec3};
        for aft in [0.023, 0.027] { // contraction and expansion controls
            let mut value = alpha_vehicle_json();
            let components = value["components"].as_array_mut().unwrap();
            components[1]["outerDiameter"] = serde_json::json!(aft);
            components[1]["innerDiameter"] = serde_json::json!(aft-0.0007);
            components.insert(1,serde_json::json!({"id":"signed-transition","name":"Signed transition","type":"transition",
                "length":0.08,"foreDiameter":0.0248,"aftDiameter":aft,"wallThickness":0.001,
                "isHollow":true,"materialId":"pla_3dprint"}));
            let fv: FrontendVehicle = serde_json::from_value(value).unwrap();
            let stab = astraea_core::aero::stability(&to_aero_vehicle(&fv).unwrap()).unwrap();
            let vehicle = prepare_flight_vehicle(&fv,&c6_motor()).unwrap();
            assert!((vehicle.cna_body+vehicle.cna_fins-stab.total_cna).abs()<1e-12);
            assert!((vehicle.body_first_moment+vehicle.fin_first_moment-stab.total_cna*stab.cp).abs()<1e-12);
            for direction in [-1.0,1.0] {
                for pitch in [true,false] {
                    let st = RigidState {r:Vec3::zero(),v:Vec3{x:if pitch{0.0}else{direction*10.0},y:100.0,z:if pitch{direction*10.0}else{0.0}},
                        q:Quat{w:1.0,x:0.0,y:0.0,z:0.0},w:Vec3::zero()};
                    let d = six_dof::diagnose_flight_loads(3.0,&st,false,false,false,0.0,0.0,0.0,0.0,&vehicle,&to_motor(&c6_motor()).unwrap(),1.0).unwrap();
                    assert!((d.cp-stab.cp).abs()<1e-12);
                    assert!((d.cna-stab.total_cna).abs()<1e-12);
                    let alpha = (10.0f64/100.0).atan();
                    let expected_f = -direction*(d.q_inf*d.ref_area*stab.total_cna+d.drag_wind_axis)*alpha.sin();
                    let force = if pitch{d.aero_force_body.z}else{d.aero_force_body.x};
                    assert!((force-expected_f).abs()<1e-10);
                    let expected_m = (d.cp-d.combined_cg)*expected_f*if pitch{-1.0}else{1.0};
                    let moment = if pitch{d.total_moment_body.x}else{d.total_moment_body.z};
                    assert!((moment-expected_m).abs()<1e-10);
                }
            }
        }
    }

    /// Plan #9: explicit parachute roles. Two chutes with distinct canopies so
    /// the prepared vehicle shows which one each event opens.
    fn two_chute_vehicle(first_role: Option<&str>, second_role: Option<&str>) -> FrontendVehicle {
        let mut value = alpha_vehicle_json();
        let components = value["components"].as_array_mut().unwrap();
        components[3]["id"] = serde_json::json!("small");
        components[3]["diameter"] = serde_json::json!(0.305);
        components.push(serde_json::json!({"id":"large","name":"Large","type":"parachute",
            "mass":0.02,"diameter":0.9,"cd":1.5,"axialOffset":0.1,"materialId":"cardboard"}));
        if let Some(role) = first_role { components[3]["deployRole"] = serde_json::json!(role); }
        if let Some(role) = second_role { components[4]["deployRole"] = serde_json::json!(role); }
        serde_json::from_value(value).unwrap()
    }

    fn picked(fv: &FrontendVehicle) -> (Option<String>, Option<String>) {
        let (d, m) = recovery_chutes(&fv.components).unwrap();
        (d.map(|c| c.id.clone()), m.map(|c| c.id.clone()))
    }

    fn ids(d: Option<&str>, m: Option<&str>) -> (Option<String>, Option<String>) {
        (d.map(str::to_string), m.map(str::to_string))
    }

    #[test]
    fn absent_roles_keep_the_list_order_rule() {
        // Two chutes: first = drogue, second = main.
        assert_eq!(picked(&two_chute_vehicle(None, None)), ids(Some("small"), Some("large")));
        // One chute serves as both; none leaves both empty.
        let one: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        assert_eq!(picked(&one), ids(Some("alpha-chute"), Some("alpha-chute")));
        let mut none = one.clone();
        none.components.retain(|c| c.kind != "parachute");
        assert_eq!(picked(&none), (None, None));
        // A third chute is still not flown, exactly as before.
        let mut three = two_chute_vehicle(None, None);
        let mut extra = three.components[4].clone();
        extra.id = "third".to_string();
        three.components.push(extra);
        assert_eq!(picked(&three), ids(Some("small"), Some("large")));
        // The prepared vehicle is the pre-role preparation, field for field.
        let v = prepare_flight_vehicle(&two_chute_vehicle(None, None), &c6_motor()).unwrap();
        assert_eq!(v.drogue.as_ref().map(|c| (c.diameter, c.cd)), Some((0.305, 0.8)));
        assert_eq!(v.main_chute.as_ref().map(|c| (c.diameter, c.cd)), Some((0.9, 1.5)));
        let single = prepare_flight_vehicle(&one, &c6_motor()).unwrap();
        assert_eq!(single.drogue.as_ref().map(|c| c.diameter), Some(0.305));
        assert_eq!(single.main_chute.as_ref().map(|c| c.diameter), Some(0.305));
    }

    #[test]
    fn a_declared_role_overrides_list_order() {
        // Reordered parts: the big chute listed first but declared the main.
        let swapped = two_chute_vehicle(Some("main"), Some("drogue"));
        assert_eq!(picked(&swapped), ids(Some("large"), Some("small")));
        let v = prepare_flight_vehicle(&swapped, &c6_motor()).unwrap();
        assert_eq!(v.drogue.as_ref().map(|c| (c.diameter, c.cd)), Some((0.9, 1.5)));
        assert_eq!(v.main_chute.as_ref().map(|c| (c.diameter, c.cd)), Some((0.305, 0.8)));
        // One declared role: the other slot takes the automatic chute.
        assert_eq!(picked(&two_chute_vehicle(None, Some("drogue"))), ids(Some("large"), Some("small")));
        assert_eq!(picked(&two_chute_vehicle(Some("main"), None)), ids(Some("large"), Some("small")));
        assert_eq!(picked(&two_chute_vehicle(Some("drogue"), None)), ids(Some("small"), Some("large")));
    }

    #[test]
    fn a_lone_declared_chute_opens_only_at_its_own_event() {
        let lone = |role: &str| {
            let mut value = alpha_vehicle_json();
            value["components"][3]["deployRole"] = serde_json::json!(role);
            serde_json::from_value::<FrontendVehicle>(value).unwrap()
        };
        assert_eq!(picked(&lone("main")), ids(None, Some("alpha-chute")));
        assert_eq!(picked(&lone("drogue")), ids(Some("alpha-chute"), None));
        let v = prepare_flight_vehicle(&lone("main"), &c6_motor()).unwrap();
        assert!(v.drogue.is_none());
        assert_eq!(v.main_chute.as_ref().map(|c| c.diameter), Some(0.305));
    }

    #[test]
    fn duplicate_or_unknown_roles_are_refused() {
        let both_main = two_chute_vehicle(Some("main"), Some("main"));
        let err = recovery_chutes(&both_main.components).unwrap_err();
        assert!(err.contains("'small' and 'large' are both set as the main"), "{err}");
        let err = prepare_flight_vehicle(&both_main, &c6_motor()).unwrap_err();
        assert!(err.starts_with("prepareVehicle: parachutes"), "{err}");
        let err = recovery_chutes(&two_chute_vehicle(Some("reserve"), None).components).unwrap_err();
        assert!(err.contains("deployRole 'reserve'"), "{err}");
    }

    #[test]
    fn deploy_role_round_trips_on_the_wire() {
        let fv = two_chute_vehicle(Some("main"), None);
        let wire = serde_json::to_value(&fv).unwrap();
        assert_eq!(wire["components"][3]["deployRole"], "main");
        assert!(wire["components"][4].get("deployRole").is_none());
    }

    #[test]
    fn alpha_mass_oracle() {
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let mv = to_mass_vehicle(&fv).unwrap();
        let rollup = astraea_core::mass::aggregate_mass(&mv).unwrap();
        let rel = ((rollup.total_mass - 0.04489914454800763) / 0.04489914454800763).abs();
        assert!(rel < 1e-9, "dry mass rel err {rel} (got {})", rollup.total_mass);
        assert!(
            (rollup.cg - 0.30154212654623314).abs() / 0.30154212654623314 < 1e-9,
            "cg got {}",
            rollup.cg
        );
    }

    #[test]
    fn alpha_prepare_flight_oracle() {
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let v = prepare_flight_vehicle(&fv, &c6_motor()).unwrap();
        let inertia = v.dry_inertia_b.expect("prepared airframe moments");
        assert!((inertia.x - 0.0009676025649728318).abs() < 1e-14, "inertia.x={} inertia.y={}", inertia.x, inertia.y);
        assert!((inertia.y - 2.8553789137667578e-5).abs() < 1e-15, "inertia.x={} inertia.y={}", inertia.x, inertia.y);
        assert_eq!(inertia.x, inertia.z);
        assert!((v.dry_mass - 0.04489914454800763).abs() / 0.04489914454800763 < 1e-9);
        assert!((v.cg_from_nose - 0.30154212654623314).abs() / 0.30154212654623314 < 1e-9);
        assert!((v.total_length - 0.476).abs() < 1e-12);
        assert!((v.ref_diameter - 0.0248).abs() < 1e-12);
        assert!((v.motor_aft_station_from_nose - 0.476).abs() < 1e-12);
        assert_eq!(v.aero_powered_cd.len(), DRAG_STATIONS);
        assert_eq!(v.aero_coasting_cd.len(), DRAG_STATIONS);
    }

    #[test]
    fn alpha_stability_oracle_via_dto() {
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let av = to_aero_vehicle(&fv).unwrap();
        let s = astraea_core::aero::stability(&av).unwrap();
        assert!(s.static_margin_calibers >= 1.0, "alpha must be stable");
        assert!(s.total_cna > 20.0, "slender-body CNa {}", s.total_cna);
    }

    #[test]
    fn provider_stability_dto_withholds_the_breakdown() {
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let av = to_aero_vehicle(&fv).unwrap();
        let analysis = astraea_core::aero::stability(&av).unwrap();

        let legacy = to_stability_dto(&analysis);
        assert!(
            serde_json::to_value(&legacy).unwrap().get("parts").is_none(),
            "legacy JSON must omit the parts key"
        );

        let provider = to_provider_stability_dto(&analysis, "aero-buildup", "1.0.0");
        assert!(provider.contributions.is_empty());
        assert!(provider.breakdown_unavailable);
        let provider_json = serde_json::to_value(&provider).unwrap();
        assert!(provider_json.get("parts").is_none(), "parts is not part of this app DTO");
    }

    fn flight_opts_90() -> astraea_core::six_dof::SixDofOptions {
        astraea_core::six_dof::SixDofOptions {
            rail_length: Some(1.0),
            rail_elevation_deg: Some(90.0),
            rail_azimuth_deg: Some(0.0),
            wind_speed_surface: Some(0.0),
            wind_azimuth_deg: Some(90.0),
            main_deploy_altitude_agl: Some(250.0),
            ..astraea_core::six_dof::SixDofOptions::default()
        }
    }

    /// IPC-boundary parity: the full DTO path (JSON wire -> prepare pipeline
    /// -> kernel -> camelCase DTO -> JSON wire) reproduces the TS oracle for
    /// this vehicle and motor. Fails here mean the IPC layer drifted; per the
    /// lane rule, fix Rust, never src/.
    ///
    /// Oracle re-derived 2026-10-16 from TS `simulate6DofFlight` on this exact
    /// vehicle/motor after the body-friction correction (0bb8cbc, applied to
    /// both `transonicAero.ts` and `aero.rs`): apogee 328.8253523345511 ->
    /// 320.5894538955301 m, flight 89.698 -> 90.863 s. Re-derived 2026-10-21
    /// after adding published fin leading-edge pressure and trailing-edge base
    /// drag (`compute_fin_edge_drag` / `computeFinEdgeDrag`): 320.5894538955301 m,
    /// flight 87.561 s. Re-derived 2026-11-09 for the R38 E-1b cylinder base
    /// drag (measured NASA TN D-4821, mirrored in `transonicAero.ts`):
    /// 320.3159751148401 m, flight 87.48915485382867 s. Re-derived 2026-12-25
    /// after replacing the Barrowman-CP proxy (0.466 L) and 0.57 volume
    /// approximation for Ogive nosecones with exact tangent-ogive solid-of-
    /// revolution properties (`secant_ogive_properties(l, r, 1.0)` in both
    /// `mass.rs`/`aero.rs` and `src/core/mass.ts`): 322.37162072807484 m,
    /// flight 88.57569022553288 s. Native matched TS
    /// bit-for-bit each time. The core `zero_wind_landing_parity` fixture keeps
    /// its frozen pre-correction drag tables (kernel parity on fixed inputs);
    /// this test is the live-aero oracle.
    #[test]
    fn ipc_flight_matches_zero_wind_alpha_c6_oracle() {
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let v = prepare_flight_vehicle(&fv, &c6_motor()).unwrap();
        let m = to_motor(&c6_motor()).unwrap();
        let r = astraea_core::six_dof::simulate_flight(&v, &m, &flight_opts_90()).unwrap();
        let dto = to_flight_dto(&r);
        let wire = serde_json::to_value(&dto).unwrap();
        let rel = ((dto.apogee_altitude - 322.37162072807484) / 322.37162072807484).abs();
        assert!(
            rel <= 0.005,
            "apogee rel err {rel} exceeds 0.5% (got {} m, dur={}, vel={})",
            dto.apogee_altitude, dto.flight_duration, dto.landing_velocity
        );
        assert!(rel < 1e-6, "apogee drifted from oracle: rel err {rel}");
        assert!(dto.landing_distance <= 5.0, "drift {} > 5 m", dto.landing_distance);
        assert!((dto.flight_duration - 88.57569022553288).abs() < 0.05, "flight time {}", dto.flight_duration);
        assert!((dto.landing_velocity - 3.958484395557278).abs() < 0.05, "landing vel {}", dto.landing_velocity);
        // Wire shape is camelCase and carries the TS result contract keys.
        assert!(wire.get("apogeeAltitude").is_some());
        assert_eq!(wire.get("flightDuration").unwrap().as_f64().unwrap(), dto.flight_duration);
        assert_eq!(wire.get("landingVelocity").unwrap().as_f64().unwrap(), dto.landing_velocity);
        assert_eq!(wire.get("terminationReason").unwrap().as_str().unwrap(), "touchdown");
    }

    #[test]
    fn ipc_ensemble_matches_oracle_accounting() {
        use astraea_core::monte_carlo::{
            parse_sampling_version, run_ensemble, PerturbedParams, PerturbationSigmas,
        };
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let flight_vehicle = prepare_flight_vehicle(&fv, &c6_motor()).unwrap();
        let base_options = flight_opts_90();
        let base_motor = c6_motor();
        let fly = |p: &PerturbedParams| -> Result<astraea_core::monte_carlo::LandingPoint, String> {
            let mut o = base_options.clone();
            o.wind_azimuth_deg = p.wind_azimuth_deg;
            o.rail_elevation_deg = p.rail_elevation_deg;
            let mut motor = to_motor(&base_motor).unwrap();
            for tp in &mut motor.thrust_curve {
                tp.thrust *= p.impulse_scale;
            }
            motor.max_thrust *= p.impulse_scale;
            let r = astraea_core::six_dof::simulate_flight(&flight_vehicle, &motor, &o)?;
            Ok(astraea_core::monte_carlo::LandingPoint { x: r.landing_position.x, y: r.landing_position.y })
        };
        let sigmas = PerturbationSigmas {
            wind_azimuth_deg_sigma: 5.0,
            rail_angle_deg_sigma: 1.0,
            impulse_pct_sigma: 2.0,
            ..Default::default()
        };
        let base = PerturbedParams { wind_azimuth_deg: None, rail_elevation_deg: None, impulse_scale: 1.0, ..Default::default() };
        let version = parse_sampling_version("per-run-v2").unwrap();
        let result = run_ensemble(&base, &sigmas, 8, 7, version, &fly).unwrap();
        let dto = to_dispersion_dto(
            &result,
            flight_vehicle.normal_law_identity(),
            "legacy 25-station Mach drag tables from compute_aerodynamic_curves; calibrated drag not requested",
        );
        assert_eq!(dto.successful_runs + dto.failed_runs, 8);
        assert!(dto.sigma1 >= 0.0 && dto.sigma2 >= 0.0);
        let wire = serde_json::to_value(&dto).unwrap();
        assert!(wire.get("successfulRuns").is_some());
        assert!(wire.get("containmentRadii").is_some());
        assert!(wire.get("thetaDeg").is_some());
    }

    #[test]
    fn ipc_chamber_matches_apcp_oracle() {
        let eq = astraea_core::gibbs::solve_chamber(10_000_000.0).unwrap();
        let dto = ChamberDto { tc: eq.tc, gamma: eq.gamma, mol_weight: eq.mol_weight };
        let rel_tc = ((dto.tc - 3522.814668872915) / 3522.814668872915).abs();
        let rel_g = ((dto.gamma - 1.1817718046095134) / 1.1817718046095134).abs();
        let rel_mw = ((dto.mol_weight - 24.60469503516949) / 24.60469503516949).abs();
        assert!(rel_tc <= 5e-3, "Tc rel err {rel_tc}");
        assert!(rel_g <= 5e-3, "gamma rel err {rel_g}");
        assert!(rel_mw <= 5e-3, "MW rel err {rel_mw}");
        let wire = serde_json::to_value(&dto).unwrap();
        assert!(wire.get("Tc").is_some(), "chamber wire keeps Tc key");
        assert!(wire.get("molWeight").is_some(), "chamber wire keeps molWeight key");
    }

    #[test]
    fn unknown_type_fails_closed() {
        let fv = FrontendVehicle { measured_mass: None,
            components: vec![FrontendComponent {
                id: "x".to_string(),
                name: "Warp".to_string(),
                kind: "warpdrive".to_string(),
                material_id: Some("cardboard".to_string()),
                shape: None,
                length: None,
                base_diameter: None,
                wall_thickness: None,
                is_hollow: None,
                outer_diameter: None,
                inner_diameter: None,
                is_motor_mount: None,
                fore_diameter: None,
                aft_diameter: None,
                fin_count: None,
                root_chord: None,
                tip_chord: None,
                span: None,
                sweep_length: None,
                points: None,
                thickness: None,
                cross_section: None,
                axial_offset: None,
                mass: None,
                diameter: None,
                cd: None,
                mass_override: None,
                cg_override: None,
                rail_guide_diameter: None,
                rail_guide_height: None,
                launch_lug_diameter: None,
                launch_shoe_area: None,
                airfoil_section: None,
                leading_edge_bevel: None,
                trailing_edge_bevel: None,
                leading_edge_radius: None,
                tip_radius: None,
                shape_parameter: None,
                ogive_radius_ratio: None,
                deploy_role: None,
                part: None,
            }],
            surface_finish: None,
            force_turbulent_flow: None,
            nozzle_exit_diameter: None,
            transonic_boattail_model: None,
            airbrakes: None,
        };
        let mv = to_mass_vehicle(&fv).unwrap();
        let err = astraea_core::mass::aggregate_mass(&mv).unwrap_err();
        assert!(err.contains("unknown component type"), "unexpected: {err}");
    }

    #[test]
    fn design_inputs_survive_the_wire_and_reach_the_aero_vehicle() {
        let fv: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "surfaceFinish": "Polished",
            "forceTurbulentFlow": true,
            "nozzleExitDiameter": 0.02,
            "transonicBoattailModel": "classic_oracle",
            "components": [
                {"id": "bt", "name": "Body", "type": "bodytube", "length": 0.6,
                 "outerDiameter": 0.0762, "railGuideDiameter": 0.004, "railGuideHeight": 0.006,
                 "launchLugDiameter": 0.005, "launchShoeArea": 0.001},
                {"id": "fins", "name": "Fins", "type": "trapezoidfinset", "finCount": 4,
                 "rootChord": 0.12, "tipChord": 0.05, "span": 0.1, "sweepLength": 0.08,
                 "thickness": 0.006, "crossSection": "airfoil", "airfoilSection": "Double Wedge",
                 "leadingEdgeBevel": 0.002, "trailingEdgeBevel": 0.003, "leadingEdgeRadius": 0.0015}
            ]
        }))
        .expect("vehicle");
        let aero = to_aero_vehicle(&fv).expect("aero vehicle");
        let inputs = aero.design_inputs.as_ref().expect("design inputs");
        assert_eq!(inputs.surface_finish.as_deref(), Some("Polished"));
        assert_eq!(inputs.force_turbulent_flow, Some(true));
        assert_eq!(inputs.nozzle_exit_diameter, Some(0.02));
        assert_eq!(
            inputs.transonic_boattail_model,
            Some(astraea_core::calibrated::TransonicBoattailModel::LegacyOracle)
        );
        assert_eq!(inputs.components.len(), 2);
        let body = inputs.components.get("bt").expect("body inputs");
        assert_eq!(body.rail_guide_diameter, Some(0.004));
        assert_eq!(body.rail_guide_height, Some(0.006));
        assert_eq!(body.launch_lug_diameter, Some(0.005));
        assert_eq!(body.launch_shoe_area, Some(0.001));
        assert!(body.airfoil_section.is_none());
        let fins = inputs.components.get("fins").expect("fin inputs");
        assert_eq!(fins.airfoil_section.as_deref(), Some("Double Wedge"));
        assert_eq!(fins.leading_edge_bevel, Some(0.002));
        assert_eq!(fins.trailing_edge_bevel, Some(0.003));
        assert_eq!(fins.leading_edge_radius, Some(0.0015));
        assert!(fins.rail_guide_diameter.is_none());

        // A component input alone still creates the design-input carrier; the
        // absent vehicle-level fields stay None so the adapter keeps defaults.
        let component_only: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "components": [{"id": "bt", "name": "Body", "type": "bodytube", "length": 0.6,
                            "outerDiameter": 0.0762, "railGuideDiameter": 0.004}]
        }))
        .expect("component-only vehicle");
        let aero = to_aero_vehicle(&component_only).expect("aero vehicle");
        let inputs = aero.design_inputs.as_ref().expect("component input");
        assert_eq!(inputs.surface_finish, None);
        assert_eq!(inputs.force_turbulent_flow, None);
        assert_eq!(inputs.nozzle_exit_diameter, None);
        assert_eq!(inputs.components.len(), 1);
        assert_eq!(inputs.components["bt"].rail_guide_diameter, Some(0.004));
    }

    #[test]
    fn absent_design_inputs_stay_absent_on_read_and_write() {
        let fv: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "components": [{"id": "bt", "name": "Body", "type": "bodytube",
                            "length": 0.6, "outerDiameter": 0.0762}]
        }))
        .expect("vehicle");
        assert!(to_aero_vehicle(&fv).unwrap().design_inputs.is_none());
        // Absent optional fields must not appear on the wire: the candidate
        // identity preimage serializes this DTO exactly as before the fields.
        let wire = serde_json::to_value(&fv).unwrap();
        assert!(wire.get("surfaceFinish").is_none());
        assert!(wire.get("forceTurbulentFlow").is_none());
        assert!(wire.get("nozzleExitDiameter").is_none());
        assert!(wire.get("transonicBoattailModel").is_none());

        // Unknown transonicBoattailModel fails closed.
        let bad: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "transonicBoattailModel": "unknown_variant",
            "components": [{"id": "bt", "name": "Body", "type": "bodytube",
                            "length": 0.6, "outerDiameter": 0.0762}]
        }))
        .expect("vehicle");
        assert!(to_aero_vehicle(&bad).unwrap_err().contains("transonicBoattailModel"));
        let component = &wire["components"][0];
        for key in [
            "railGuideDiameter",
            "railGuideHeight",
            "launchLugDiameter",
            "launchShoeArea",
            "airfoilSection",
            "leadingEdgeBevel",
            "trailingEdgeBevel",
            "leadingEdgeRadius",
        ] {
            assert!(component.get(key).is_none(), "{key} must stay off the wire");
        }
    }

    #[test]
    fn flight_output_carries_the_normal_law_identity() {
        let fv: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        let vehicle = prepare_flight_vehicle(&fv, &c6_motor()).unwrap();
        assert_eq!(
            vehicle.normal_law_identity(),
            ("published-supersonic-normal-v1", "suppressed")
        );
        let motor = to_motor(&c6_motor()).unwrap();
        let result = astraea_core::six_dof::simulate_flight(&vehicle, &motor, &flight_opts_90()).unwrap();
        let dto = to_flight_dto(&result);
        assert_eq!(
            dto.run_manifest.get("normalLawId").and_then(|v| v.as_str()),
            Some("published-supersonic-normal-v1")
        );
        assert_eq!(
            dto.run_manifest.get("boattailPolicy").and_then(|v| v.as_str()),
            Some("suppressed")
        );
        assert_eq!(
            dto.run_manifest.get("finInterferenceId").and_then(|v| v.as_str()),
            Some("fin-station-v2")
        );
        // The historical assembly id is unchanged in the diagnostic/history.
        assert_eq!(result.normal_law_id, "published-supersonic-normal-v1");
        assert_eq!(result.boattail_policy, "suppressed");
        assert_eq!(result.fin_interference_id, "fin-station-v2");

        let mut legacy = vehicle.clone();
        legacy.supersonic_normal = None;
        assert_eq!(
            legacy.normal_law_identity(),
            ("legacy-finsonly-degrade-v1", "not-applicable")
        );
        let mut attached = vehicle.clone();
        if let Some(p) = attached.supersonic_normal.as_mut() {
            p.boattail_lift = astraea_core::six_dof::BoattailLift::Attached;
        }
        assert_eq!(
            attached.normal_law_identity(),
            ("published-supersonic-normal-v1", "attached")
        );
    }

    #[test]
    fn oversized_nozzle_is_refused_and_following_flight_works() {
        let mut v: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        v.components[0].base_diameter = Some(0.076);
        v.components[1].outer_diameter = Some(0.076);
        v.components[1].is_motor_mount = Some(false);
        for d in [0.5, 1.0] {
            v.nozzle_exit_diameter = Some(d);
            let options = FlightOptionsDto { nozzle_exit_diameter: Some(d), ..Default::default() };
            let err = crate::commands::simulate_flight(v.clone(), c6_motor(), options).unwrap_err();
            assert!(err.contains("aft-body diameter"), "{err}");
        }
        for d in [0.05, 0.076] {
            v.nozzle_exit_diameter = Some(d);
            let options = FlightOptionsDto { nozzle_exit_diameter: Some(d), ..Default::default() };
            assert!(crate::commands::simulate_flight(v.clone(), c6_motor(), options).is_ok());
        }
    }

    #[test]
    fn nozzle_validation_uses_aft_bodytube_even_when_marked_motor_mount() {
        let mut v: FrontendVehicle = serde_json::from_value(alpha_vehicle_json()).unwrap();
        // Forward nosecone is narrower (0.04 m) than the aft external body tube
        // (0.076 m), which is marked `isMotorMount: true`.
        v.components[0].base_diameter = Some(0.04);
        v.components[1].outer_diameter = Some(0.076);
        v.components[1].is_motor_mount = Some(true);

        // 0.06 m fits inside the 0.076 m aft motor-mount body tube (would fail if
        // validate_nozzle_geometry skipped the motor-mount bodytube and fell back to 0.04 m).
        v.nozzle_exit_diameter = Some(0.06);
        assert!(validate_nozzle_geometry(&v, &FlightOptionsDto::default()).is_ok());

        // 0.08 m exceeds the 0.076 m aft motor-mount body tube and must be refused.
        v.nozzle_exit_diameter = Some(0.08);
        let err = validate_nozzle_geometry(&v, &FlightOptionsDto::default()).unwrap_err();
        assert!(err.contains("0.076"), "{err}");
    }

    #[test]
    fn station_altitudes_convert_metres_to_feet() {
        use astraea_core::six_dof::{Quat, Vec3};
        use astraea_core::telemetry::{BodyRates, TelemetryPoint};

        fn point(altitude_m: f64) -> TelemetryPoint {
            TelemetryPoint {
                time: 1.0,
                position: Vec3 { x: 0.0, y: 0.0, z: altitude_m },
                velocity: Vec3 { x: 0.0, y: 0.0, z: 1.0 },
                speed: 1.0,
                mach: 1.0,
                altitude: altitude_m,
                acceleration: 0.0,
                angular_velocity: BodyRates { p: 0.0, q: 0.0, r: 0.0 },
                angle_of_attack_deg: 0.0,
                q: Quat { w: 1.0, x: 0.0, y: 0.0, z: 0.0 },
                pitch_deg: 90.0,
                roll_deg: 0.0,
                yaw_deg: 0.0,
                drag: 0.0,
                thrust: 0.0,
                mass: 1.0,
                dynamic_pressure: 0.0,
            }
        }

        let rows: Vec<TelemetryPoint> = (0..DRAG_MIN_ROWS + 1).map(|_| point(1000.0)).collect();
        let refs: Vec<&TelemetryPoint> = rows.iter().collect();
        let vals = station_altitudes(&refs, 0.5, false);
        // 25 stations over Mach 0..4: index 6 is Mach 1.0.
        let got = vals[6].expect("station 6 populated");
        assert!((got - 1000.0 / 0.3048).abs() < 1e-9, "station altitude must be feet, got {got}");
    }

}

#[cfg(test)]
mod internal_part_tests {
    use super::*;

    fn part(json: serde_json::Value) -> FrontendComponent {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn annular_parts_take_material_mass_and_cords_their_declared_mass() {
        let ring = part(serde_json::json!({"id":"cr","name":"CR","type":"internal","part":"centeringring","materialId":"plywood","length":0.01,"outerDiameter":0.1,"innerDiameter":0.05,"axialOffset":0.2}));
        let (m, l, off) = internal_part_mass(&ring).unwrap();
        let rho = astraea_core::mass::material_density("plywood").unwrap();
        assert!((m - rho * std::f64::consts::PI / 4.0 * (0.01 - 0.0025) * 0.01).abs() < 1e-12);
        assert_eq!((l, off), (0.01, Some(0.2)));
        let cord = part(serde_json::json!({"id":"sc","name":"Cord","type":"internal","part":"shockcord","length":0.05,"mass":0.108,"axialOffset":0.1}));
        assert_eq!(internal_part_mass(&cord).unwrap().0, 0.108);
        // Explicit zero-mass shockcord and zero-mass inner-tube motor mount are valid.
        let zero_cord = part(serde_json::json!({"id":"sc0","name":"Cord 0","type":"internal","part":"shockcord","length":0.05,"mass":0.0,"axialOffset":0.1}));
        assert_eq!(internal_part_mass(&zero_cord).unwrap().0, 0.0);
        let neg_cord = part(serde_json::json!({"id":"scneg","name":"Cord neg","type":"internal","part":"shockcord","length":0.05,"mass":-0.01,"axialOffset":0.1}));
        assert!(internal_part_mass(&neg_cord).is_err());
        let bad = part(serde_json::json!({"id":"b","name":"B","type":"internal","part":"innertube","length":0.1,"outerDiameter":0.05,"innerDiameter":0.06,"axialOffset":0.0}));
        assert!(internal_part_mass(&bad).is_err());
        let unknown = part(serde_json::json!({"id":"u","name":"U","type":"internal","part":"sleeve","length":0.1,"axialOffset":0.0}));
        assert!(internal_part_mass(&unknown).is_err());
    }

    #[test]
    fn zero_mass_inner_tube_motor_mount_stays_in_mass_rollup_and_prepares_flight() {
        let fv: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "components": [
                {"id":"nc","name":"Nose","type":"nosecone","materialId":"fiberglass","shape":"ogive","length":0.3,"baseDiameter":0.1,"wallThickness":0.002,"isHollow":true,"massOverride":0.5},
                {"id":"bt","name":"Tube","type":"bodytube","materialId":"fiberglass","length":1.0,"outerDiameter":0.1,"innerDiameter":0.096,"massOverride":1.5},
                {"id":"mmt","name":"Motor Tube","type":"internal","part":"innertube","materialId":"cardboard","length":0.4,"outerDiameter":0.058,"innerDiameter":0.054,"axialOffset":0.6,"isMotorMount":true,"massOverride":0.0},
                {"id":"sc","name":"Cord","type":"internal","part":"shockcord","materialId":"cardboard","length":0.05,"mass":0.0,"axialOffset":0.1},
                {"id":"bal","name":"Ballast","type":"masscomponent","materialId":"cardboard","length":0.03,"mass":0.0,"axialOffset":0.1},
                {"id":"ch","name":"Chute","type":"parachute","materialId":"cardboard","diameter":0.9,"cd":1.5,"mass":0.0,"axialOffset":0.2},
                {"id":"f","name":"Fins","type":"trapezoidfinset","materialId":"fiberglass","finCount":4,"rootChord":0.15,"tipChord":0.07,"span":0.1,"sweepLength":0.06,"thickness":0.004,"axialOffset":0.85}
            ]
        })).unwrap();
        let rollup = crate::commands::aggregate_mass(fv.clone()).unwrap();
        assert!(rollup.components.iter().any(|c| c.id == "mmt" && c.mass == 0.0));
        let motor: FrontendMotor = serde_json::from_value(serde_json::json!({
            "designation": "Test J500",
            "diameter": 0.054,
            "length": 0.3,
            "burnTime": 1.0,
            "propellantMass": 0.3,
            "totalMass": 0.6,
            "dryMass": 0.3,
            "maxThrust": 500.0,
            "thrustCurve": [{"time":0.0,"thrust":0.0},{"time":0.5,"thrust":500.0},{"time":1.0,"thrust":0.0}]
        })).unwrap();
        let prepared = prepare_flight_vehicle(&fv, &motor).expect("zero-mass inner-tube mount prepares cleanly");
        assert!((prepared.motor_aft_station_from_nose - 1.3).abs() < 1e-9);
    }
}

#[cfg(test)]
mod measured_mass_tests {
    use super::*;

    fn vehicle(measured: serde_json::Value) -> FrontendVehicle {
        serde_json::from_value(serde_json::json!({
            "components": [
                {"id":"nc","name":"Nose","type":"nosecone","materialId":"pla_3dprint","shape":"ogive","length":0.3,"baseDiameter":0.1,"wallThickness":0.002,"isHollow":true},
                {"id":"bt","name":"Tube","type":"bodytube","materialId":"cardboard","length":1.0,"outerDiameter":0.1,"innerDiameter":0.096,"isMotorMount":true},
                {"id":"m","name":"Avionics","type":"masscomponent","materialId":"aluminum","mass":0.5,"length":0.1,"axialOffset":0.2},
                {"id":"f","name":"Fins","type":"trapezoidfinset","materialId":"plywood","finCount":3,"rootChord":0.15,"tipChord":0.07,"span":0.1,"sweepLength":0.06,"thickness":0.004,"axialOffset":0.85}
            ],
            "measuredMass": measured
        })).unwrap()
    }

    #[test]
    fn downward_and_cg_only_and_whole_vehicle_measurements_reach_mass_and_stability() {
        let base = crate::commands::aggregate_mass(vehicle(serde_json::Value::Null)).unwrap();
        let est = base.total_mass;
        // Whole-vehicle, lighter than the estimate (the UND-ARC V4 case).
        let light = crate::commands::aggregate_mass(vehicle(serde_json::json!([{"name":"Rocket","massKg": est * 0.8}]))).unwrap();
        assert!((light.total_mass - est * 0.8).abs() < 1e-12);
        assert!((light.cg - base.cg).abs() < 1e-12, "mass-only keeps the CG");
        // CG-only.
        let cg = crate::commands::aggregate_mass(vehicle(serde_json::json!([{"name":"Rocket","cgFromFrontM": 0.7}]))).unwrap();
        assert!((cg.total_mass - est).abs() < 1e-12);
        assert!((cg.cg - 0.7).abs() < 1e-12);
        // Stability (static margin) sees the measured CG.
        let s0 = crate::commands::stability(vehicle(serde_json::Value::Null), None).unwrap();
        let s1 = crate::commands::stability(vehicle(serde_json::json!([{"name":"Rocket","massKg": est * 1.1, "cgFromFrontM": 0.7}])), None).unwrap();
        assert!((s1.cg - 0.7).abs() < 1e-12);
        assert!((s1.total_mass - est * 1.1).abs() < 1e-12);
        assert!((s1.cp - s0.cp).abs() < 1e-12, "a mass measurement never moves the CP");
        // A group measured from its own front.
        let g = crate::commands::aggregate_mass(vehicle(serde_json::json!([{"name":"Booster","componentIds":["bt","m","f"],"massKg":1.0,"cgFromFrontM":0.5}]))).unwrap();
        let group: Vec<_> = g.components.iter().filter(|c| c.id != "nc").collect();
        let gm: f64 = group.iter().map(|c| c.mass).sum();
        let gx: f64 = group.iter().map(|c| c.mass * c.global_cg).sum::<f64>() / gm;
        assert!((gm - 1.0).abs() < 1e-12);
        assert!((gx - 0.8).abs() < 1e-12, "0.3 m nose + 0.5 m into the group");
        // Fail closed.
        assert!(crate::commands::aggregate_mass(vehicle(serde_json::json!([{"name":"Empty"}]))).is_err());
        assert!(crate::commands::aggregate_mass(vehicle(serde_json::json!([{"name":"Bad","massKg":-1.0}]))).is_err());
        assert!(crate::commands::aggregate_mass(vehicle(serde_json::json!([{"name":"Far","cgFromFrontM":5.0}]))).is_err());
    }

    #[test]
    fn measured_mass_changes_the_flight() {
        let opts = || FlightOptionsDto::default();
        let a = crate::commands::simulate_flight(vehicle(serde_json::Value::Null), c6_like(), opts()).unwrap();
        let est = crate::commands::aggregate_mass(vehicle(serde_json::Value::Null)).unwrap().total_mass;
        let b = crate::commands::simulate_flight(vehicle(serde_json::json!([{"name":"Rocket","massKg": est * 0.7}])), c6_like(), opts()).unwrap();
        assert!(b.apogee_altitude > a.apogee_altitude, "a lighter measured rocket flies higher");
    }

    fn c6_like() -> FrontendMotor {
        serde_json::from_value(serde_json::json!({
            "id":"h","designation":"H128","manufacturer":"T","impulseClass":"H","diameter":0.029,"length":0.194,
            "burnTime":1.5,"totalImpulse":200.0,"avgThrust":133.0,"propellantMass":0.094,"totalMass":0.2,"dryMass":0.106,"maxThrust":180.0,
            "thrustCurve":[{"time":0.0,"thrust":0.0},{"time":0.05,"thrust":180.0},{"time":1.4,"thrust":120.0},{"time":1.5,"thrust":0.0}]
        })).unwrap()
    }

    #[test]
    fn extended_nose_shapes_wire_through_mass_stability_calibrated_and_mach6_curves() {
        let make_vehicle = |nose: serde_json::Value| -> FrontendVehicle {
            serde_json::from_value(serde_json::json!({
                "components": [
                    nose,
                    {"id":"bt","name":"Body","type":"bodytube","length":0.8,"outerDiameter":0.075,"innerDiameter":0.071,"isMotorMount":true,"materialId":"fiberglass"},
                    {"id":"f","name":"Fins","type":"trapezoidfinset","finCount":3,"rootChord":0.12,"tipChord":0.05,"span":0.08,"sweepLength":0.05,"thickness":0.003,"crossSection":"double_wedge","axialOffset":0.68,"materialId":"fiberglass"}
                ]
            })).unwrap()
        };

        let shapes = [
            serde_json::json!({"id":"nc","name":"LV-Haack","type":"nosecone","shape":"lvhaack","length":0.3,"baseDiameter":0.075,"wallThickness":0.002,"isHollow":true,"materialId":"fiberglass"}),
            serde_json::json!({"id":"nc","name":"PowerLaw 0.75","type":"nosecone","shape":"powerlaw","shapeParameter":0.75,"length":0.3,"baseDiameter":0.075,"wallThickness":0.002,"isHollow":true,"materialId":"fiberglass"}),
            serde_json::json!({"id":"nc","name":"Secant 1.5","type":"nosecone","shape":"secantogive","ogiveRadiusRatio":1.5,"length":0.3,"baseDiameter":0.075,"wallThickness":0.002,"isHollow":true,"materialId":"fiberglass"}),
        ];

        for nose in shapes {
            let fv = make_vehicle(nose);
            let mass = crate::commands::aggregate_mass(fv.clone()).unwrap();
            assert!(mass.total_mass > 0.0 && mass.cg > 0.0);

            let stab = crate::commands::stability(fv.clone(), None).unwrap();
            assert!(stab.cp > 0.0 && stab.total_cna > 0.0);

            // Built-up calibrated aero curves cover Mach 0..=6.0 (61 points).
            let sel = crate::aero_provider::AeroModelSelection {
                model_id: crate::aero_provider::AERO_MODEL_ID.to_string(),
                model_version: crate::aero_provider::AERO_MODEL_VERSION_METHOD_ONLY.to_string(),
                terms: crate::aero_provider::AeroTerms { transonic: "buildup".to_string() },
            };
            let curves = crate::commands::aero_curves(fv.clone(), false, Some(sel)).unwrap();
            assert_eq!(curves.mach_points.len(), 61);
            assert_eq!(curves.mach_points[60], 6.0);
            assert!(curves.drag_curves.iter().all(|p| p.total_cd.is_finite() && p.total_cd > 0.0));

            // Calibrated flight drag resolves cleanly (not refused).
            let mut fo = FlightOptionsDto::default();
            fo.flight_drag_source = Some("calibrated".to_string());
            let physics = astraea_core::six_dof::flight_physics_inputs(&astraea_core::six_dof::SixDofOptions::default()).unwrap();
            let resolved = resolve_flight_drag(&fv, &fo, &physics).unwrap();
            assert!(matches!(resolved, ResolvedFlightDrag::Calibrated { .. }));
        }
    }
}
