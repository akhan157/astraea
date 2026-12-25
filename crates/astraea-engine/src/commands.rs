//! Coarse-grained engine commands — the ONLY runtime path (served to the
//! app as WebAssembly through `crate::wasm` and `dispatch`).
//! Never per-step serialization: each command runs a whole engine pass in
//! Rust and returns coarse metrics. (solve_chamber + nozzle_performance are
//! the chamber/nozzle pair behind PropulsionStudio; run_ensemble,
//! run_ensemble_chunk, simulate_flight, stability, aero_curves,
//! aggregate_mass cover the rest; ingredient_library +
//! propellant_performance run any propellant recipe through the general
//! equilibrium solver.)
//!
//! Telemetry exception: `simulate_flight` additionally returns ONE bounded
//! display telemetry series (at most `telemetry::MAX_TELEMETRY_POINTS`
//! points, decimated in Rust from the full native series — first, terminal
//! and event-time samples kept, strictly increasing times). Ensembles return
//! coarse metrics only and never carry telemetry; nothing streams per step.

use crate::models::{
    self, AeroCurvesDto, ChamberDto, ChunkResultDto, ClassifiedDispersionResultDto,
    DispersionResultDto, EnsembleChunkRequest, EnsembleRequest, FlightOptionsDto, FlightResultDto,
    FrontendMotor, FrontendVehicle, MassRollupDto, NozzleDto, SigmasDto, StabilityDto,
};
use astraea_core::monte_carlo::{
    LandingPoint, PerturbationSigmas, PerturbedParams, RunObservation, SamplingVersion,
};
use astraea_core::six_dof::{MotorSpec, Vehicle};
use std::borrow::Cow;

fn opts(o: &FlightOptionsDto) -> astraea_core::six_dof::SixDofOptions {
    astraea_core::six_dof::SixDofOptions {
        rail_length: o.rail_length,
        rail_elevation_deg: o.rail_elevation_deg,
        rail_azimuth_deg: o.rail_azimuth_deg,
        launch_altitude_asl: o.launch_altitude_asl,
        wind_speed_surface: o.wind_speed_surface,
        wind_azimuth_deg: o.wind_azimuth_deg,
        main_deploy_altitude_agl: o.main_deploy_altitude_agl,
        drogue_deploy_delay_s: o.drogue_deploy_delay_s,
        time_step: o.time_step,
        fin_cant_angle_deg: o.fin_cant_angle_deg,
        drag_cd_scale: o.drag_cd_scale,
        launch_site_temperature_c: o.launch_site_temperature_c,
        nozzle_exit_diameter: o.nozzle_exit_diameter,
        thrust_reference_pressure_pa: o.thrust_reference_pressure_pa,
        upper_rail_button_offset_m: o.upper_rail_button_offset_m,
        enable_drogue_tumble_drag: o.enable_drogue_tumble_drag,
        main_inflation_time_s: o.main_inflation_time_s,
        enable_canopy_inflation: o.enable_canopy_inflation,
        enable_geodetic_high_alt: o.enable_geodetic_high_alt,
        launch_latitude_deg: o.launch_latitude_deg,
        terrain_grid: o.terrain_grid.as_ref().map(|g| astraea_core::six_dof::TerrainGrid {
            origin_x_m: g.origin_x_m,
            origin_y_m: g.origin_y_m,
            dx_m: g.dx_m,
            dy_m: g.dy_m,
            nx: g.nx,
            ny: g.ny,
            heights_m: g.heights_m.clone(),
        }),
        atmosphere_table: o.atmosphere_table.clone(),
        wind_table: o.wind_table.clone(),
        wind_speed_scale: None,
        // Internal: never a wire field. Only `simulate_flight` opts in.
        record_telemetry: false,
        record_moment_arm_history: false,
        stop_at_apogee: false,
    }
}

fn scaled_motor(base: &MotorSpec, impulse_scale: f64) -> Result<Cow<'_, MotorSpec>, String> {
    if impulse_scale == 1.0 {
        return Ok(Cow::Borrowed(base));
    }
    if !(impulse_scale > 0.0) || !impulse_scale.is_finite() {
        return Err(format!(
            "runMonteCarlo: impulse scale must be finite and positive (got {impulse_scale})"
        ));
    }
    let mut motor = base.clone();
    for p in &mut motor.thrust_curve {
        p.thrust *= impulse_scale;
    }
    motor.max_thrust *= impulse_scale;
    Ok(Cow::Owned(motor))
}

/// R44: fill the two 25-station drag tables from the calibrated method, using
/// one baseline pass for the altitude ladder.
///
/// Returns `Ok(None)` when the legacy source is in force, so the absent path runs
/// exactly one flight and touches no table. The baseline pass records telemetry
/// (it is the only in-engine source of the ascent rows) but never moment-arm
/// history; its result is discarded except for the ladder.
fn calibrated_tables(
    drag: &models::ResolvedFlightDrag,
    vehicle: &Vehicle,
    motor: &astraea_core::six_dof::MotorSpec,
    options: &astraea_core::six_dof::SixDofOptions,
) -> Result<Option<(Vec<f64>, Vec<f64>)>, String> {
    if !matches!(drag, models::ResolvedFlightDrag::Calibrated { .. }) {
        return Ok(None);
    }
    let mut pass1_options = options.clone();
    pass1_options.record_telemetry = true;
    pass1_options.record_moment_arm_history = false;
    pass1_options.stop_at_apogee = true;
    let pass1 = astraea_core::six_dof::simulate_flight(vehicle, motor, &pass1_options).map_err(|e| {
        format!(
            "simulate6DofFlight: calibrated axial drag needs a baseline ascent pass and it failed \
             ({e}); no flight was run"
        )
    })?;
    let tables = drag.tables(&pass1, motor.burn_time)?;
    if let (Some((mut powered, mut coasting)), models::ResolvedFlightDrag::Calibrated { design, .. }) = (tables, drag) {
        let ratio = design.max_diameter * 0.0254 / vehicle.ref_diameter;
        let factor = ratio * ratio;
        for cd in powered.iter_mut().chain(coasting.iter_mut()) { *cd *= factor; }
        Ok(Some((powered, coasting)))
    } else { Ok(None) }
}

// A worker owns one WASM instance. Keep one successful preparation, never
// a result or a seed. All validation and drag resolution still run on every
// request. The baseline fixes both recording flags, so a preview, a full
// report and different chunk ranges can reuse the same preparation.
type Tables = Option<(Vec<f64>, Vec<f64>)>;

fn apply_tables(
    input: (&FrontendVehicle, &FrontendMotor, &FlightOptionsDto),
    drag: &models::ResolvedFlightDrag,
    vehicle: &mut Vehicle,
    motor: &MotorSpec,
    options: &astraea_core::six_dof::SixDofOptions,
) -> Result<(), String> {
    let models::ResolvedFlightDrag::Calibrated { ladder_state, .. } = drag else {
        return Ok(());
    };
    let build = || calibrated_tables(drag, vehicle, motor, options);
    #[cfg(target_arch = "wasm32")]
    let tables = {
        // Compare complete serialized inputs, including signed zeros. Avoid
        // holding large input documents or a partial key on encoding errors.
        thread_local! {
            static LAST: std::cell::RefCell<Option<(Vec<u8>, Tables, u8)>> =
                const { std::cell::RefCell::new(None) };
        }
        let key = serde_json::to_vec(&input).ok().filter(|bytes| bytes.len() <= 256 * 1024);
        LAST.with(|slot| -> Result<Tables, String> {
            let Some(key) = key else { return build() };
            if let Some((previous, tables, state)) = slot.borrow().as_ref() {
                if *previous == key {
                    ladder_state.set(*state);
                    return Ok(tables.clone());
                }
            }
            let tables = build()?;
            slot.replace(Some((key, tables.clone(), ladder_state.get())));
            Ok(tables)
        })?
    };
    #[cfg(not(target_arch = "wasm32"))]
    let tables: Tables = {
        let _ = (input, ladder_state);
        build()?
    };
    if let Some((powered, coasting)) = tables {
        vehicle.aero_powered_cd = powered;
        vehicle.aero_coasting_cd = coasting;
    }
    Ok(())
}

/// R44 evidence seam (non-product): the two tables this command would fly for
/// these inputs, plus the manifest string, produced by the **same private
/// `calibrated_tables` function the commands call** so the seam cannot drift
/// from what ships.
///
/// No command, wasm route or frontend path references this; it exists so the
/// evidence harness can compare the product's tables with an independent build
/// of the shipped rule (pre-registration amendment 2, E1a'-tables).
#[doc(hidden)]
pub fn evidence_calibrated_tables(
    vehicle: &FrontendVehicle,
    motor: &FrontendMotor,
    options: &FlightOptionsDto,
) -> Result<Option<((Vec<f64>, Vec<f64>), String)>, String> {
    models::validate_nozzle_geometry(vehicle, options)?;
    let flight_vehicle = models::prepare_flight_vehicle(vehicle, motor)?;
    let core_motor = models::to_motor(motor)?;
    let core_options = opts(options);
    let physics = astraea_core::six_dof::flight_physics_inputs(&core_options)?;
    let drag = models::resolve_flight_drag(vehicle, options, &physics)?;
    let tables = calibrated_tables(&drag, &flight_vehicle, &core_motor, &core_options)?;
    let text = drag.manifest_text(models::FlightDragScope::Single);
    Ok(tables.map(|tables| (tables, text)))
}

/// Optional booster recovery chute spec on the wire.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendParachuteSpec {
    pub diameter: f64,
    pub cd: f64,
}

/// Optional separated booster recovery / mass metadata on the wire.
#[derive(Debug, Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendBoosterRecovery {
    #[serde(default)]
    pub drogue: Option<FrontendParachuteSpec>,
    #[serde(default)]
    pub main_chute: Option<FrontendParachuteSpec>,
    #[serde(default)]
    pub dry_mass_override: Option<f64>,
    #[serde(default)]
    pub ref_diameter_override: Option<f64>,
    #[serde(default, rename = "mainDeployAltitudeAGL")]
    pub main_deploy_altitude_agl: Option<f64>,
    #[serde(default)]
    pub length_override: Option<f64>,
}

/// One stage of a serial staged flight on the wire (coverage-10pct R8).
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrontendStage {
    pub vehicle: FrontendVehicle,
    pub motor: FrontendMotor,
    #[serde(default)]
    pub ignition_delay_s: f64,
    #[serde(default)]
    pub separation_delay_s: f64,
    #[serde(default)]
    pub max_ignition_tilt_deg: Option<f64>,
    #[serde(default)]
    pub booster_recovery: Option<FrontendBoosterRecovery>,
    #[serde(default)]
    pub nozzle_exit_diameter: Option<f64>,
    #[serde(default)]
    pub thrust_reference_pressure_pa: Option<f64>,
}

/// Serial staged flight: each stage's vehicle is prepared and given its drag
/// tables exactly as a single-stage flight would be (calibrated tables from a
/// staged legacy baseline pass, then flown), and the run manifest names the
/// drag source of every stage.
pub fn simulate_staged_flight(stages: Vec<FrontendStage>, options: FlightOptionsDto) -> Result<FlightResultDto, String> {
    if stages.is_empty() { return Err("simulateStagedFlight: at least one stage is required".to_string()); }
    let mut core_options = opts(&options);
    core_options.record_telemetry = true;
    let physics = astraea_core::six_dof::flight_physics_inputs(&core_options)?;
    let mut specs = Vec::with_capacity(stages.len());
    let mut drags = Vec::with_capacity(stages.len());
    for (idx, st) in stages.iter().enumerate() {
        let mut stage_nozzle_opts = options.clone();
        if st.nozzle_exit_diameter.is_some() {
            stage_nozzle_opts.nozzle_exit_diameter = st.nozzle_exit_diameter;
        }
        models::validate_nozzle_geometry(&st.vehicle, &stage_nozzle_opts)?;
        let vehicle = models::prepare_flight_vehicle(&st.vehicle, &st.motor)?;
        let motor = models::to_motor(&st.motor)?;
        drags.push(models::resolve_flight_drag(&st.vehicle, &options, &physics)?);
        let mut booster_recovery = st.booster_recovery.as_ref().map(|r| astraea_core::six_dof::BoosterRecovery {
            drogue: r.drogue.as_ref().map(|c| astraea_core::six_dof::Parachute { diameter: c.diameter, cd: c.cd }),
            main_chute: r.main_chute.as_ref().map(|c| astraea_core::six_dof::Parachute { diameter: c.diameter, cd: c.cd }),
            dry_mass_override: r.dry_mass_override,
            ref_diameter_override: r.ref_diameter_override,
            main_deploy_altitude_agl: r.main_deploy_altitude_agl,
            length_override: r.length_override,
        });
        // Derive true booster-only reference diameter from the jettisoned booster
        // components (parts in stage `idx` absent from stage `idx + 1`) whenever
        // the caller did not supply an explicit override.
        if idx + 1 < stages.len()
            && booster_recovery.as_ref().and_then(|r| r.ref_diameter_override).is_none()
        {
            let upper_ids: std::collections::HashSet<&str> = stages[idx + 1]
                .vehicle
                .components
                .iter()
                .map(|c| c.id.as_str())
                .collect();
            let mut booster_max_d = 0.0_f64;
            for c in &st.vehicle.components {
                if upper_ids.contains(c.id.as_str()) {
                    continue;
                }
                match c.kind.as_str() {
                    "bodytube" => {
                        if let Some(d) = c.outer_diameter.filter(|v| v.is_finite() && *v > 0.0) {
                            booster_max_d = booster_max_d.max(d);
                        }
                    }
                    "nosecone" => {
                        if let Some(d) = c.base_diameter.filter(|v| v.is_finite() && *v > 0.0) {
                            booster_max_d = booster_max_d.max(d);
                        }
                    }
                    "transition" => {
                        for d in [c.fore_diameter, c.aft_diameter].into_iter().flatten() {
                            if d.is_finite() && d > 0.0 {
                                booster_max_d = booster_max_d.max(d);
                            }
                        }
                    }
                    _ => {}
                }
            }
            if booster_max_d > 0.0 {
                let rec = booster_recovery.get_or_insert_with(Default::default);
                rec.ref_diameter_override = Some(booster_max_d);
            }
        }
        specs.push(astraea_core::six_dof::StageSpec {
            vehicle,
            motor,
            ignition_delay_s: st.ignition_delay_s,
            separation_delay_s: st.separation_delay_s,
            max_ignition_tilt_deg: st.max_ignition_tilt_deg,
            booster_recovery,
            nozzle_exit_diameter: st.nozzle_exit_diameter,
            thrust_reference_pressure_pa: st.thrust_reference_pressure_pa,
        });
    }
    if drags.iter().any(|d| matches!(d, models::ResolvedFlightDrag::Calibrated { .. })) {
        let mut pass1_options = core_options.clone();
        pass1_options.record_moment_arm_history = false;
        pass1_options.stop_at_apogee = true;
        let pass1 = astraea_core::six_dof::simulate_staged_flight(&specs, &pass1_options).map_err(|e| {
            format!("simulateStagedFlight: calibrated axial drag needs a baseline ascent pass and it failed ({e}); no flight was run")
        })?;
        let tl = astraea_core::six_dof::stage_timeline(&specs);
        for (k, drag) in drags.iter().enumerate() {
            let (stage_start, stage_ign, stage_burnout, stage_end) = tl[k];
            if let (Some((mut powered, mut coasting)), models::ResolvedFlightDrag::Calibrated { design, .. }) =
                (drag.tables_for_stage(&pass1, stage_start, stage_ign, stage_burnout, stage_end)?, drag)
            {
                let ratio = design.max_diameter * 0.0254 / specs[k].vehicle.ref_diameter;
                for cd in powered.iter_mut().chain(coasting.iter_mut()) { *cd *= ratio * ratio; }
                specs[k].vehicle.aero_powered_cd = powered;
                specs[k].vehicle.aero_coasting_cd = coasting;
            }
        }
    }
    let result = astraea_core::six_dof::simulate_staged_flight(&specs, &core_options)?;
    let mut dto = models::to_flight_dto(&result);
    models::apply_flight_physics(&mut dto, &physics);
    if stages.iter().any(|s| s.nozzle_exit_diameter.is_some() || s.thrust_reference_pressure_pa.is_some()) {
        let per_stage_pressure: Vec<String> = stages.iter().enumerate().map(|(k, s)| {
            let eff_d = s.nozzle_exit_diameter.or(options.nozzle_exit_diameter);
            let eff_p = s.thrust_reference_pressure_pa.or(options.thrust_reference_pressure_pa).unwrap_or(101_325.0);
            match eff_d {
                Some(d) if d > 0.0 => {
                    let ae = std::f64::consts::PI * (d / 2.0).powi(2);
                    format!("stage {}: A_e = {ae} m^2 (nozzleExitDiameter {d} m, p_ref = {eff_p} Pa)", k + 1)
                }
                Some(d) => format!("stage {}: A_e = 0 (nozzleExitDiameter {d} m)", k + 1),
                None => format!("stage {}: no back-pressure term (A_e = 0)", k + 1),
            }
        }).collect();
        dto.run_manifest.insert(
            "thrustPressure".to_string(),
            serde_json::Value::String(per_stage_pressure.join(" | ")),
        );
    }
    let texts: Vec<String> = drags.iter().enumerate().map(|(k, d)| format!("stage {}: {}", k + 1, d.manifest_text(models::FlightDragScope::Single))).collect();
    models::apply_axial_drag(&mut dto, &texts.join(" | "));
    dto.run_manifest.insert("staging".to_string(), serde_json::Value::String(format!(
        "{} serial stages; each stage flies its own vehicle (mass, CG, aero tables, canopies) and motor on stage-local motor time; the rigid state carries through separation; delays (ignition, separation) s: {}",
        stages.len(),
        stages.iter().map(|s| format!("({}, {})", s.ignition_delay_s, s.separation_delay_s)).collect::<Vec<_>>().join(", ")
    )));
    dto.telemetry = models::flight_telemetry_dto(&result)?;
    Ok(dto)
}

pub fn simulate_flight(
    vehicle: FrontendVehicle,
    motor: FrontendMotor,
    options: FlightOptionsDto,
) -> Result<FlightResultDto, String> {
    simulate_flight_with_history(vehicle, motor, options, false)
}

/// Explicit reporting request; the ordinary public call above stays unchanged.
pub fn simulate_flight_with_history(
    vehicle: FrontendVehicle, motor: FrontendMotor, options: FlightOptionsDto,
    report_moment_arm_history: bool,
) -> Result<FlightResultDto, String> {
    models::validate_nozzle_geometry(&vehicle, &options)?;
    let mut flight_vehicle = models::prepare_flight_vehicle(&vehicle, &motor)?;
    let core_motor = models::to_motor(&motor)?;
    // Telemetry is opt-in inside the core so ensembles pay nothing; this is the
    // one command that asks for it, then decimates it to the bounded wire
    // series (fail closed: no silent truncation).
    let mut core_options = opts(&options);
    core_options.record_telemetry = true;
    core_options.record_moment_arm_history = report_moment_arm_history;
    // R44: resolve the optional flight physics once, so the drag air, the
    // manifest and the flight cannot disagree.
    let physics = astraea_core::six_dof::flight_physics_inputs(&core_options)?;
    let drag = models::resolve_flight_drag(&vehicle, &options, &physics)?;
    apply_tables((&vehicle, &motor, &options), &drag, &mut flight_vehicle, &core_motor, &core_options)?;
    let result = astraea_core::six_dof::simulate_flight(&flight_vehicle, &core_motor, &core_options)?;
    let mut dto = models::to_flight_dto(&result);
    // R42: same resolved inputs the flight used, so the manifest cannot drift.
    models::apply_flight_physics(&mut dto, &physics);
    models::apply_axial_drag(&mut dto, &drag.manifest_text(models::FlightDragScope::Single));
    models::apply_airbrakes(&mut dto, flight_vehicle.airbrakes.as_ref());
    if let Some(t) = core_motor.mass_table.as_ref() {
        dto.run_manifest.insert("motorMass".to_string(), serde_json::Value::String(format!(
            "motor mass and CG from the motor's mass table ({} points; tank motor), not the solid impulse law", t.len())));
    }
    dto.telemetry = models::flight_telemetry_dto(&result)?;
    if report_moment_arm_history {
        dto.moment_arm_history = Some(crate::moment_arm_history::to_dto(&result, &flight_vehicle)?);
    }
    Ok(dto)
}

/// Native diagnostic wrapper; intentionally absent from the app JSON dispatch.
/// Uses the actual frontend conversion, preparation, and core production RHS.
pub fn diagnose_flight_loads(
    vehicle: &FrontendVehicle, motor: &FrontendMotor,
    state: &astraea_core::six_dof::RigidState, time: f64,
    options: &FlightOptionsDto,
) -> Result<astraea_core::six_dof::FlightLoadsDiagnostic, String> {
    let prepared = models::prepare_flight_vehicle(vehicle, motor)?;
    let motor = models::to_motor(motor)?;
    astraea_core::six_dof::diagnose_flight_loads(time, state, false, false, false,
        options.launch_altitude_asl.unwrap_or(0.0),
        options.wind_speed_surface.unwrap_or(0.0),
        options.wind_azimuth_deg.unwrap_or(0.0),
        options.fin_cant_angle_deg.unwrap_or(0.0).to_radians(),
        &prepared, &motor, options.drag_cd_scale.unwrap_or(1.0))
}

/// `simulate_flight` without the display telemetry: the same flight and the
/// same coarse metrics, for live previews that only need the numbers.
pub fn flight_summary(
    vehicle: FrontendVehicle,
    motor: FrontendMotor,
    options: FlightOptionsDto,
) -> Result<FlightResultDto, String> {
    models::validate_nozzle_geometry(&vehicle, &options)?;
    let mut flight_vehicle = models::prepare_flight_vehicle(&vehicle, &motor)?;
    let core_motor = models::to_motor(&motor)?;
    let core_options = opts(&options);
    let physics = astraea_core::six_dof::flight_physics_inputs(&core_options)?;
    let drag = models::resolve_flight_drag(&vehicle, &options, &physics)?;
    apply_tables((&vehicle, &motor, &options), &drag, &mut flight_vehicle, &core_motor, &core_options)?;
    let result = astraea_core::six_dof::simulate_flight(&flight_vehicle, &core_motor, &core_options)?;
    let mut dto = models::to_flight_dto(&result);
    models::apply_flight_physics(&mut dto, &physics);
    models::apply_axial_drag(&mut dto, &drag.manifest_text(models::FlightDragScope::Single));
    models::apply_airbrakes(&mut dto, flight_vehicle.airbrakes.as_ref());
    if let Some(t) = core_motor.mass_table.as_ref() {
        dto.run_manifest.insert("motorMass".to_string(), serde_json::Value::String(format!(
            "motor mass and CG from the motor's mass table ({} points; tank motor), not the solid impulse law", t.len())));
    }
    Ok(dto)
}

pub fn run_ensemble(req: EnsembleRequest) -> Result<DispersionResultDto, String> {
    if req.n_runs < 1 {
        return Err(format!(
            "runMonteCarlo: nRuns must be a positive integer (got {})",
            req.n_runs
        ));
    }
    // TS parity: n=1 with any sigmas still flies a single unperturbed-then-
    // perturbed run; statistics reduce over whatever lands.
    let parts = ensemble_parts(&req.vehicle, &req.motor, &req.options, &req.sigmas, &req.version)?;
    let fly = parts.fly();
    let result = astraea_core::monte_carlo::run_ensemble(
        &parts.base,
        &parts.sigmas,
        req.n_runs,
        req.seed,
        parts.version,
        &fly,
    )?;
    Ok(models::to_dispersion_dto(
        &result,
        parts.vehicle.normal_law_identity(),
        &parts.axial_drag,
    ))
}

/// One absolute run range of a `per-run-v2` ensemble (S5 background host).
///
/// The chunk path shares `run_chunk` with `run_ensemble`, so a chunk is
/// bit-identical to the same range inside a single call; a host may therefore
/// partition an ensemble to report progress and stop early on cancel without
/// changing the numbers a completed run would have produced. `legacy-sequential-v1`
/// is refused here: its RNG stream is order-dependent, so only the whole-ensemble
/// command can run it.
pub fn run_ensemble_chunk(req: EnsembleChunkRequest) -> Result<ChunkResultDto, String> {
    let parts = ensemble_parts(&req.vehicle, &req.motor, &req.options, &req.sigmas, &req.version)?;
    if parts.version != SamplingVersion::PerRunV2 {
        return Err(
            "runMonteCarloChunk: chunked hosting requires the per-run-v2 sampling version; \
             legacy-sequential-v1 is order-dependent and runs only as a whole ensemble"
                .to_string(),
        );
    }
    let fly = parts.fly_classified();
    let chunk = astraea_core::monte_carlo::run_chunk_classified(
        &parts.base,
        &parts.sigmas,
        req.n_runs,
        req.seed,
        req.run_start,
        req.run_end,
        &fly,
    )?;
    let counts = astraea_core::monte_carlo::OutcomeCounts::from_runs(
        &chunk.runs,
        chunk.run_end - chunk.run_start,
    );
    Ok(ChunkResultDto {
        run_start: chunk.run_start,
        run_end: chunk.run_end,
        // Existing field and existing meaning: finite endpoints in absolute
        // index order. Classification is carried alongside, never by narrowing.
        landings: chunk
            .runs
            .iter()
            .filter_map(|r| r.endpoint)
            .map(|p| models::LandingPointDto { x: p.x, y: p.y })
            .collect(),
        failed_runs: counts.computational_failure,
        first_failure_message: chunk
            .runs
            .iter()
            .find_map(|r| r.failure_message.clone()),
        runs: chunk.runs.iter().map(models::to_run_outcome_dto).collect(),
        counts: models::to_outcome_counts_dto(&counts),
        normal_law_id: parts.vehicle.normal_law_identity().0.to_string(),
        boattail_policy: parts.vehicle.normal_law_identity().1.to_string(),
        fin_interference_id: astraea_core::aero::FIN_INTERFERENCE_ID.to_string(),
        axial_drag: parts.axial_drag.clone(),
        outcome_policy: models::CLASSIFIED_OUTCOME_POLICY.to_string(),
    })
}

/// Classified whole-ensemble entry point, sharing normal-law identity metadata.
/// Kept separate from `run_ensemble` to preserve legacy endpoint accounting
/// and its all-failed Err. Returns the complete ledger even when every run is a
/// timeout/unsupported/failure; statistics are absent when no supported
/// nominal terminal sample exists.
pub fn run_ensemble_classified(req: EnsembleRequest) -> Result<ClassifiedDispersionResultDto, String> {
    if req.n_runs < 1 {
        return Err(format!(
            "runMonteCarlo: nRuns must be a positive integer (got {})",
            req.n_runs
        ));
    }
    let parts = ensemble_parts(&req.vehicle, &req.motor, &req.options, &req.sigmas, &req.version)?;
    let fly = parts.fly_classified();
    let result = astraea_core::monte_carlo::run_ensemble_classified(
        &parts.base,
        &parts.sigmas,
        req.n_runs,
        req.seed,
        parts.version,
        &fly,
    )?;
    let mut dto = models::to_classified_dispersion_dto(
        &result,
        parts.vehicle.normal_law_identity(),
        &parts.axial_drag,
    );
    if parts.hazard_branch != "nominal" {
        dto.hazard_branch = Some(parts.hazard_branch.clone());
    }
    Ok(dto)
}

#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedEnsembleRequest {
    pub stages: Vec<FrontendStage>,
    pub options: FlightOptionsDto,
    pub sigmas: SigmasDto,
    pub n_runs: i64,
    pub seed: i64,
    pub version: String,
}

fn validate_and_apply_hazard_branch(
    vehicle: &mut Vehicle,
    branch: Option<&str>,
    allow_stage2_no_light: bool,
) -> Result<String, String> {
    let b = branch.unwrap_or("nominal");
    match b {
        "nominal" => Ok("nominal".to_string()),
        "drogue-only" => {
            // Conditional unweighted off-nominal branch: main chute fails to deploy;
            // drogue-only descent continues to touchdown. Fail closed on single-deploy
            // vehicles that have no distinct drogue canopy.
            if vehicle.has_distinct_drogue() {
                vehicle.main_chute = None;
                Ok("drogue-only".to_string())
            } else {
                Err("runMonteCarlo: hazardBranch 'drogue-only' requires a dual-deploy vehicle with a distinct drogue canopy; use 'ballistic' for single-deploy no-chute descent".to_string())
            }
        }
        "ballistic" => {
            vehicle.drogue = None;
            vehicle.main_chute = None;
            Ok("ballistic".to_string())
        }
        "stage2-no-light" if allow_stage2_no_light => Ok("stage2-no-light".to_string()),
        other => Err(format!(
            "runMonteCarlo: unsupported hazardBranch '{other}' (expected 'nominal', 'drogue-only', 'ballistic'{})",
            if allow_stage2_no_light { ", or 'stage2-no-light'" } else { "" }
        )),
    }
}

fn validate_wind_layer_spreads(spreads: Option<&Vec<[f64; 3]>>) -> Result<(), String> {
    let Some(rows) = spreads else { return Ok(()) };
    for (i, row) in rows.iter().enumerate() {
        if !row[0].is_finite() || !row[1].is_finite() || !row[2].is_finite() || row[1] < 0.0 || row[2] < 0.0 {
            return Err(format!(
                "runMonteCarlo: windLayerSpreads[{i}] must hold finite [altAslM, uSigmaMps >= 0, vSigmaMps >= 0]"
            ));
        }
        if i > 0 && row[0] <= rows[i - 1][0] {
            return Err(format!(
                "runMonteCarlo: windLayerSpreads altitudes must be strictly increasing at index {i}"
            ));
        }
    }
    Ok(())
}

/// Apply Wave 2 vertically correlated ENU `(u(z), v(z))` wind perturbation to `options`
/// when `wind_uv_sigma_mps > 0` or `wind_gust_floor_mps > 0`.
fn apply_uv_wind_perturbation(
    o: &mut astraea_core::six_dof::SixDofOptions,
    p: &PerturbedParams,
    sigmas: &PerturbationSigmas,
    layer_spreads: Option<&[[f64; 3]]>,
) {
    if !(sigmas.wind_uv_sigma_mps > 0.0
        || sigmas.wind_gust_floor_mps > 0.0
        || sigmas.enable_layer_spread_draws)
    {
        return;
    }
    let pad_asl = o.launch_altitude_asl.unwrap_or(0.0);
    let base_layers: Vec<[f64; 3]> = if let Some(tbl) = o.wind_table.as_ref() {
        let scale = o.wind_speed_scale.unwrap_or(1.0);
        tbl.iter().map(|&[alt, spd, dir]| [alt, spd * scale, dir]).collect()
    } else {
        // Match six_dof.rs::wind_vector_at's exact power-law `v_surf * (h / 2)^0.14`
        // across dense knots up to 25 km AGL so zero-draw mean stays unbiased!
        let v_surf = o.wind_speed_surface.unwrap_or(3.0);
        let dir = o.wind_azimuth_deg.unwrap_or(astraea_core::monte_carlo::DEFAULT_WIND_AZIMUTH_DEG);
        [
            0.0_f64, 2.0, 10.0, 50.0, 150.0, 350.0, 750.0, 1500.0, 3000.0, 6000.0, 10_000.0,
            16_000.0, 25_000.0,
        ]
        .into_iter()
        .map(|agl| {
            let speed = if agl <= 2.0 {
                v_surf
            } else {
                v_surf * (agl / 2.0).powf(0.14)
            };
            [pad_asl + agl, speed, dir]
        })
        .collect()
    };
    let perturbed = astraea_core::monte_carlo::perturb_wind_table_uv(
        &base_layers,
        pad_asl,
        p,
        sigmas.wind_uv_sigma_mps,
        sigmas.wind_gust_floor_mps,
        layer_spreads,
    );
    o.wind_table = Some(perturbed);
    // Speed scale has already been baked into `perturbed` above.
    o.wind_speed_scale = None;
}

/// Dual-stage classified Monte Carlo ensemble (Astraea 2.2 Wave 2).
///
/// Runs `simulate_staged_flight` with complete fail-closed outcome accounting for
/// the sustainer, independent booster landing cloud & statistics, staging delay
/// jitter (`separation_delay_sigma_s`, `ignition_delay_sigma_s`), vertically
/// correlated `(u(z), v(z))` wind perturbations, and optional conditional off-nominal
/// hazard branches (`"nominal"`, `"drogue-only"`, `"ballistic"`, `"stage2-no-light"`).
pub fn run_staged_ensemble_classified(
    req: StagedEnsembleRequest,
) -> Result<models::StagedClassifiedDispersionResultDto, String> {
    if req.n_runs < 1 {
        return Err(format!(
            "runStagedMonteCarlo: nRuns must be a positive integer (got {})",
            req.n_runs
        ));
    }
    if req.stages.is_empty() {
        return Err("runStagedMonteCarlo: at least one stage is required".to_string());
    }
    validate_wind_layer_spreads(req.sigmas.wind_layer_spreads.as_ref())?;
    let version = astraea_core::monte_carlo::parse_sampling_version(&req.version)?;
    let core_options = opts(&req.options);
    let physics = astraea_core::six_dof::flight_physics_inputs(&core_options)?;

    let mut base_specs = Vec::with_capacity(req.stages.len());
    let mut drags = Vec::with_capacity(req.stages.len());
    for (idx, st) in req.stages.iter().enumerate() {
        let mut stage_nozzle_opts = req.options.clone();
        if st.nozzle_exit_diameter.is_some() {
            stage_nozzle_opts.nozzle_exit_diameter = st.nozzle_exit_diameter;
        }
        models::validate_nozzle_geometry(&st.vehicle, &stage_nozzle_opts)?;
        let vehicle = models::prepare_flight_vehicle(&st.vehicle, &st.motor)?;
        let motor = models::to_motor(&st.motor)?;
        drags.push(models::resolve_flight_drag(&st.vehicle, &req.options, &physics)?);
        let mut booster_recovery = st.booster_recovery.as_ref().map(|r| astraea_core::six_dof::BoosterRecovery {
            drogue: r.drogue.as_ref().map(|c| astraea_core::six_dof::Parachute { diameter: c.diameter, cd: c.cd }),
            main_chute: r.main_chute.as_ref().map(|c| astraea_core::six_dof::Parachute { diameter: c.diameter, cd: c.cd }),
            dry_mass_override: r.dry_mass_override,
            ref_diameter_override: r.ref_diameter_override,
            main_deploy_altitude_agl: r.main_deploy_altitude_agl,
            length_override: r.length_override,
        });
        if idx + 1 < req.stages.len()
            && booster_recovery.as_ref().and_then(|r| r.ref_diameter_override).is_none()
        {
            let upper_ids: std::collections::HashSet<&str> = req.stages[idx + 1]
                .vehicle
                .components
                .iter()
                .map(|c| c.id.as_str())
                .collect();
            let mut booster_max_d = 0.0_f64;
            for c in &st.vehicle.components {
                if upper_ids.contains(c.id.as_str()) { continue; }
                match c.kind.as_str() {
                    "bodytube" => if let Some(d) = c.outer_diameter.filter(|v| v.is_finite() && *v > 0.0) { booster_max_d = booster_max_d.max(d); },
                    "nosecone" => if let Some(d) = c.base_diameter.filter(|v| v.is_finite() && *v > 0.0) { booster_max_d = booster_max_d.max(d); },
                    "transition" => for d in [c.fore_diameter, c.aft_diameter].into_iter().flatten() {
                        if d.is_finite() && d > 0.0 { booster_max_d = booster_max_d.max(d); }
                    },
                    _ => {}
                }
            }
            if booster_max_d > 0.0 {
                let rec = booster_recovery.get_or_insert_with(Default::default);
                rec.ref_diameter_override = Some(booster_max_d);
            }
        }
        base_specs.push(astraea_core::six_dof::StageSpec {
            vehicle,
            motor,
            ignition_delay_s: st.ignition_delay_s,
            separation_delay_s: st.separation_delay_s,
            max_ignition_tilt_deg: st.max_ignition_tilt_deg,
            booster_recovery,
            nozzle_exit_diameter: st.nozzle_exit_diameter,
            thrust_reference_pressure_pa: st.thrust_reference_pressure_pa,
        });
    }

    if drags.iter().any(|d| matches!(d, models::ResolvedFlightDrag::Calibrated { .. })) {
        let mut pass1_options = core_options.clone();
        pass1_options.record_telemetry = true;
        pass1_options.record_moment_arm_history = false;
        pass1_options.stop_at_apogee = true;
        let pass1 = astraea_core::six_dof::simulate_staged_flight(&base_specs, &pass1_options).map_err(|e| {
            format!("runStagedMonteCarlo: calibrated axial drag baseline pass failed ({e})")
        })?;
        let tl = astraea_core::six_dof::stage_timeline(&base_specs);
        for (k, drag) in drags.iter().enumerate() {
            let (stage_start, stage_ign, stage_burnout, stage_end) = tl[k];
            if let (Some((mut powered, mut coasting)), models::ResolvedFlightDrag::Calibrated { design, .. }) =
                (drag.tables_for_stage(&pass1, stage_start, stage_ign, stage_burnout, stage_end)?, drag)
            {
                let ratio = design.max_diameter * 0.0254 / base_specs[k].vehicle.ref_diameter;
                for cd in powered.iter_mut().chain(coasting.iter_mut()) { *cd *= ratio * ratio; }
                base_specs[k].vehicle.aero_powered_cd = powered;
                base_specs[k].vehicle.aero_coasting_cd = coasting;
            }
        }
    }

    // Apply conditional off-nominal hazard branch to the upper/sustainer stage
    let last_idx = base_specs.len() - 1;
    let is_multi_stage = base_specs.len() > 1;
    let hazard_branch = validate_and_apply_hazard_branch(
        &mut base_specs[last_idx].vehicle,
        req.sigmas.hazard_branch.as_deref(),
        is_multi_stage,
    )?;
    let force_lockout_from_stage = if hazard_branch == "stage2-no-light" { Some(1) } else { None };

    let base = PerturbedParams {
        wind_azimuth_deg: req.options.wind_azimuth_deg,
        rail_elevation_deg: req.options.rail_elevation_deg,
        ..PerturbedParams::default()
    };
    let has_layer_spreads = req.sigmas.wind_layer_spreads.as_ref().is_some_and(|v| !v.is_empty());
    let sigmas = PerturbationSigmas {
        wind_azimuth_deg_sigma: req.sigmas.wind_azimuth_deg_sigma.unwrap_or(0.0),
        rail_angle_deg_sigma: req.sigmas.rail_angle_deg_sigma.unwrap_or(0.0),
        impulse_pct_sigma: req.sigmas.impulse_pct_sigma.unwrap_or(0.0),
        wind_speed_pct_sigma: req.sigmas.wind_speed_pct_sigma.unwrap_or(0.0),
        drag_pct_sigma: req.sigmas.drag_pct_sigma.unwrap_or(0.0),
        dry_mass_pct_sigma: req.sigmas.dry_mass_pct_sigma.unwrap_or(0.0),
        chute_cd_pct_sigma: req.sigmas.chute_cd_pct_sigma.unwrap_or(0.0),
        main_deploy_alt_sigma_m: req.sigmas.main_deploy_alt_sigma_m.unwrap_or(0.0),
        drogue_delay_sigma_s: req.sigmas.drogue_delay_sigma_s.unwrap_or(0.0),
        wind_uv_sigma_mps: req.sigmas.wind_uv_sigma_mps.unwrap_or(0.0),
        wind_gust_floor_mps: req.sigmas.wind_gust_floor_mps.unwrap_or(0.0),
        separation_delay_sigma_s: req.sigmas.separation_delay_sigma_s.unwrap_or(0.0),
        ignition_delay_sigma_s: req.sigmas.ignition_delay_sigma_s.unwrap_or(0.0),
        enable_layer_spread_draws: has_layer_spreads,
    };
    let layer_spreads = req.sigmas.wind_layer_spreads.as_deref();
    let booster_landings: std::cell::RefCell<Vec<LandingPoint>> = std::cell::RefCell::new(Vec::new());
    let booster_counts: std::cell::Cell<models::BoosterOutcomeCountsDto> = std::cell::Cell::new(models::BoosterOutcomeCountsDto {
        requested: req.n_runs,
        touched_down: 0,
        timed_out: 0,
        missing_or_failed: 0,
    });
    let locked_out_runs: std::cell::Cell<i64> = std::cell::Cell::new(0);

    let fly = |p: &PerturbedParams| -> Result<RunObservation, String> {
        let mut o = core_options.clone();
        if let (Some(table), Some(drawn)) = (o.wind_table.as_mut(), p.wind_azimuth_deg) {
            let delta = drawn - core_options.wind_azimuth_deg.unwrap_or(astraea_core::monte_carlo::DEFAULT_WIND_AZIMUTH_DEG);
            if delta != 0.0 {
                for row in table.iter_mut() { row[2] += delta; }
            }
        }
        o.wind_azimuth_deg = p.wind_azimuth_deg;
        o.rail_elevation_deg = p.rail_elevation_deg;
        if p.wind_speed_scale != 1.0 {
            o.wind_speed_surface = Some(o.wind_speed_surface.unwrap_or(3.0) * p.wind_speed_scale);
            if o.wind_table.is_some() { o.wind_speed_scale = Some(p.wind_speed_scale); }
        }
        apply_uv_wind_perturbation(&mut o, p, &sigmas, layer_spreads);
        if p.drag_scale != 1.0 {
            o.drag_cd_scale = Some(o.drag_cd_scale.unwrap_or(1.0) * p.drag_scale);
        }
        if p.main_deploy_offset_m != 0.0 {
            let b = o.main_deploy_altitude_agl.unwrap_or(250.0);
            o.main_deploy_altitude_agl = Some((b + p.main_deploy_offset_m).max(1.0));
        }
        if p.drogue_deploy_delay_s != 0.0 {
            let b = o.drogue_deploy_delay_s.unwrap_or(0.0);
            o.drogue_deploy_delay_s = Some((b + p.drogue_deploy_delay_s).max(0.0));
        }

        let mut specs_run = base_specs.clone();
        for (k, sp) in specs_run.iter_mut().enumerate() {
            if p.dry_mass_scale != 1.0 || p.chute_cd_scale != 1.0 {
                sp.vehicle.dry_mass *= p.dry_mass_scale;
                if let Some(i) = &mut sp.vehicle.dry_inertia_b {
                    i.x *= p.dry_mass_scale;
                    i.y *= p.dry_mass_scale;
                    i.z *= p.dry_mass_scale;
                }
                if let Some(c) = sp.vehicle.drogue.as_mut() { c.cd *= p.chute_cd_scale; }
                if let Some(c) = sp.vehicle.main_chute.as_mut() { c.cd *= p.chute_cd_scale; }
            }
            if p.impulse_scale != 1.0 {
                sp.motor = scaled_motor(&sp.motor, p.impulse_scale)?.into_owned();
            }
            if k + 1 < base_specs.len() && p.separation_delay_offset_s != 0.0 {
                sp.separation_delay_s = (sp.separation_delay_s + p.separation_delay_offset_s).max(0.0);
            }
            if k > 0 && p.ignition_delay_offset_s != 0.0 {
                sp.ignition_delay_s = (sp.ignition_delay_s + p.ignition_delay_offset_s).max(0.0);
            }
        }

        let r = match astraea_core::six_dof::simulate_staged_flight_with_forced_lockout(
            &specs_run,
            &o,
            force_lockout_from_stage,
        ) {
            Ok(res) => res,
            Err(e) => {
                let mut bc = booster_counts.get();
                bc.missing_or_failed += 1;
                booster_counts.set(bc);
                return Err(e);
            }
        };
        if r.ignition_locked_out {
            locked_out_runs.set(locked_out_runs.get() + 1);
        }
        let mut bc = booster_counts.get();
        match r.booster_trajectory.as_ref() {
            Some(b) if b.terminated && b.landing_position.x.is_finite() && b.landing_position.y.is_finite() => {
                bc.touched_down += 1;
                booster_landings.borrow_mut().push(LandingPoint {
                    x: b.landing_position.x,
                    y: b.landing_position.y,
                });
            }
            Some(b) if !b.terminated => {
                bc.timed_out += 1;
            }
            _ => {
                bc.missing_or_failed += 1;
            }
        }
        booster_counts.set(bc);
        Ok(RunObservation {
            endpoint: LandingPoint { x: r.landing_position.x, y: r.landing_position.y },
            terminated: r.terminated,
            termination_reason: if r.terminated { "touchdown".to_string() } else { "timeout".to_string() },
            touchdown_nominal: if r.terminated { r.touchdown_nominal } else { false },
            validity: r.validity,
            enveloped: r.enveloped,
            off_nominal_excursion: r.off_nominal_excursion,
            excursion: r.envelope_excursion,
            apogee_m: r.apogee_altitude,
            landing_speed_mps: r.landing_velocity,
            landing_descent_rate_mps: r.landing_descent_rate,
        })
    };

    let result = astraea_core::monte_carlo::run_ensemble_classified(
        &base,
        &sigmas,
        req.n_runs,
        req.seed,
        version,
        &fly,
    )?;
    let axial_texts: Vec<String> = drags
        .iter()
        .enumerate()
        .map(|(k, d)| format!("stage {}: {}", k + 1, d.manifest_text(models::FlightDragScope::Ensemble)))
        .collect();
    let mut sustainer = models::to_classified_dispersion_dto(
        &result,
        base_specs[last_idx].vehicle.normal_law_identity(),
        &axial_texts.join(" | "),
    );
    if hazard_branch != "nominal" {
        sustainer.hazard_branch = Some(hazard_branch.clone());
    }
    // Exclude mid-air time-limit endpoints; include only actual terminal touchdowns.
    let terminal_landings: Vec<LandingPoint> = result
        .runs
        .iter()
        .filter(|r| r.terminated == Some(true))
        .filter_map(|r| r.endpoint)
        .collect();
    let all_endpoints_statistics = if terminal_landings.is_empty() {
        None
    } else {
        astraea_core::monte_carlo::compute_dispersion_statistics(&terminal_landings)
            .ok()
            .map(|s| models::to_dispersion_statistics_dto(&s))
    };
    let b_pts = booster_landings.into_inner();
    let booster_statistics = if b_pts.is_empty() {
        None
    } else {
        astraea_core::monte_carlo::compute_dispersion_statistics(&b_pts)
            .ok()
            .map(|s| models::to_dispersion_statistics_dto(&s))
    };

    Ok(models::StagedClassifiedDispersionResultDto {
        hazard_branch,
        sustainer,
        all_endpoints_statistics,
        booster_landings: b_pts
            .into_iter()
            .map(|p| models::LandingPointDto { x: p.x, y: p.y })
            .collect(),
        booster_outcome_counts: booster_counts.get(),
        booster_statistics,
        locked_out_runs: locked_out_runs.get(),
    })
}

/// Prepared ensemble inputs shared by the whole-ensemble and chunk commands.
struct EnsembleParts {
    base: PerturbedParams,
    sigmas: PerturbationSigmas,
    wind_layer_spreads: Option<Vec<[f64; 3]>>,
    hazard_branch: String,
    vehicle: Vehicle,
    options: astraea_core::six_dof::SixDofOptions,
    motor: MotorSpec,
    version: SamplingVersion,
    /// R44: the resolved axial-drag identity these runs flew (always present).
    axial_drag: String,
}

impl EnsembleParts {
    /// Applies one member's perturbations to the shared vehicle and options.
    /// Unperturbed fields (scale 1, offset 0) leave the inputs untouched, so
    /// an ensemble with only the original three sigmas flies exactly as before.
    fn member(&self, p: &PerturbedParams) -> Result<(std::borrow::Cow<'_, Vehicle>, astraea_core::six_dof::SixDofOptions, Cow<'_, MotorSpec>), String> {
        let mut o = self.options.clone();
        // A layered profile carries its own directions: the wind-direction
        // draw rotates every layer by the same offset from the nominal.
        if let (Some(table), Some(drawn)) = (o.wind_table.as_mut(), p.wind_azimuth_deg) {
            let delta = drawn - self.options.wind_azimuth_deg.unwrap_or(astraea_core::monte_carlo::DEFAULT_WIND_AZIMUTH_DEG);
            if delta != 0.0 {
                for row in table.iter_mut() {
                    row[2] += delta;
                }
            }
        }
        o.wind_azimuth_deg = p.wind_azimuth_deg;
        o.rail_elevation_deg = p.rail_elevation_deg;
        if p.wind_speed_scale != 1.0 {
            o.wind_speed_surface = Some(o.wind_speed_surface.unwrap_or(3.0) * p.wind_speed_scale);
            if o.wind_table.is_some() {
                o.wind_speed_scale = Some(p.wind_speed_scale);
            }
        }
        apply_uv_wind_perturbation(&mut o, p, &self.sigmas, self.wind_layer_spreads.as_deref());
        if p.drag_scale != 1.0 {
            o.drag_cd_scale = Some(o.drag_cd_scale.unwrap_or(1.0) * p.drag_scale);
        }
        if p.main_deploy_offset_m != 0.0 {
            // Absent means the core's own default deploy altitude (250 m AGL); disperse about it.
            let base = o.main_deploy_altitude_agl.unwrap_or(250.0);
            // The engine requires a positive deploy altitude; floor a large negative draw at 1 m.
            o.main_deploy_altitude_agl = Some((base + p.main_deploy_offset_m).max(1.0));
        }
        if p.drogue_deploy_delay_s != 0.0 {
            let base = o.drogue_deploy_delay_s.unwrap_or(0.0);
            o.drogue_deploy_delay_s = Some((base + p.drogue_deploy_delay_s).max(0.0));
        }
        let vehicle = if p.dry_mass_scale != 1.0 || p.chute_cd_scale != 1.0 {
            let mut v = self.vehicle.clone();
            v.dry_mass *= p.dry_mass_scale;
            if let Some(i) = &mut v.dry_inertia_b {
                i.x *= p.dry_mass_scale;
                i.y *= p.dry_mass_scale;
                i.z *= p.dry_mass_scale;
            }
            if let Some(c) = v.drogue.as_mut() { c.cd *= p.chute_cd_scale; }
            if let Some(c) = v.main_chute.as_mut() { c.cd *= p.chute_cd_scale; }
            std::borrow::Cow::Owned(v)
        } else {
            std::borrow::Cow::Borrowed(&self.vehicle)
        };
        let motor = scaled_motor(&self.motor, p.impulse_scale)?;
        Ok((vehicle, o, motor))
    }

    /// The per-run flight closure: perturbed options + impulse-scaled motor.
    fn fly(&self) -> impl Fn(&PerturbedParams) -> Result<LandingPoint, String> + '_ {
        move |p: &PerturbedParams| -> Result<LandingPoint, String> {
            let (vehicle, o, motor) = self.member(p)?;
            let r = astraea_core::six_dof::simulate_flight(&vehicle, &motor, &o)?;
            Ok(LandingPoint {
                x: r.landing_position.x,
                y: r.landing_position.y,
            })
        }
    }

    /// Classified closure: same trajectory, but every native outcome field is
    /// carried. The termination/touchdown normalization mirrors `to_flight_dto`
    /// exactly so the ledger cannot drift from the single-flight wire result.
    fn fly_classified(&self) -> impl Fn(&PerturbedParams) -> Result<RunObservation, String> + '_ {
        move |p: &PerturbedParams| -> Result<RunObservation, String> {
            let (vehicle, o, motor) = self.member(p)?;
            let r = astraea_core::six_dof::simulate_flight(&vehicle, &motor, &o)?;
            Ok(RunObservation {
                endpoint: LandingPoint {
                    x: r.landing_position.x,
                    y: r.landing_position.y,
                },
                terminated: r.terminated,
                termination_reason: if r.terminated {
                    "touchdown".to_string()
                } else {
                    "timeout".to_string()
                },
                touchdown_nominal: if r.terminated { r.touchdown_nominal } else { false },
                validity: r.validity,
                enveloped: r.enveloped,
                off_nominal_excursion: r.off_nominal_excursion,
                excursion: r.envelope_excursion,
                apogee_m: r.apogee_altitude,
                landing_speed_mps: r.landing_velocity,
                landing_descent_rate_mps: r.landing_descent_rate,
            })
        }
    }
}

fn ensemble_parts(
    vehicle: &FrontendVehicle,
    motor: &FrontendMotor,
    options: &FlightOptionsDto,
    sigmas: &SigmasDto,
    version: &str,
) -> Result<EnsembleParts, String> {
    models::validate_nozzle_geometry(vehicle, options)?;
    validate_wind_layer_spreads(sigmas.wind_layer_spreads.as_ref())?;
    let expanded_motor = models::to_motor(motor)?;
    let mut flight_vehicle = models::prepare_flight_vehicle(vehicle, motor)?;
    let hazard_branch = validate_and_apply_hazard_branch(
        &mut flight_vehicle,
        sigmas.hazard_branch.as_deref(),
        false,
    )?;
    let core_options = opts(options);
    // R44: one drag decision and one altitude ladder per command. The ladder is
    // sampled from the nominal (unperturbed) flight and shared by every member,
    // because `EnsembleParts` shares one prepared vehicle; the manifest says so.
    let physics = astraea_core::six_dof::flight_physics_inputs(&core_options)?;
    let drag = models::resolve_flight_drag(vehicle, options, &physics)?;
    apply_tables((vehicle, motor, options), &drag, &mut flight_vehicle, &expanded_motor, &core_options)?;
    let has_layer_spreads = sigmas.wind_layer_spreads.as_ref().is_some_and(|v| !v.is_empty());
    Ok(EnsembleParts {
        base: PerturbedParams {
            wind_azimuth_deg: options.wind_azimuth_deg,
            rail_elevation_deg: options.rail_elevation_deg,
            ..PerturbedParams::default()
        },
        sigmas: PerturbationSigmas {
            wind_azimuth_deg_sigma: sigmas.wind_azimuth_deg_sigma.unwrap_or(0.0),
            rail_angle_deg_sigma: sigmas.rail_angle_deg_sigma.unwrap_or(0.0),
            impulse_pct_sigma: sigmas.impulse_pct_sigma.unwrap_or(0.0),
            wind_speed_pct_sigma: sigmas.wind_speed_pct_sigma.unwrap_or(0.0),
            drag_pct_sigma: sigmas.drag_pct_sigma.unwrap_or(0.0),
            dry_mass_pct_sigma: sigmas.dry_mass_pct_sigma.unwrap_or(0.0),
            chute_cd_pct_sigma: sigmas.chute_cd_pct_sigma.unwrap_or(0.0),
            main_deploy_alt_sigma_m: sigmas.main_deploy_alt_sigma_m.unwrap_or(0.0),
            drogue_delay_sigma_s: sigmas.drogue_delay_sigma_s.unwrap_or(0.0),
            wind_uv_sigma_mps: sigmas.wind_uv_sigma_mps.unwrap_or(0.0),
            wind_gust_floor_mps: sigmas.wind_gust_floor_mps.unwrap_or(0.0),
            separation_delay_sigma_s: sigmas.separation_delay_sigma_s.unwrap_or(0.0),
            ignition_delay_sigma_s: sigmas.ignition_delay_sigma_s.unwrap_or(0.0),
            enable_layer_spread_draws: has_layer_spreads,
        },
        wind_layer_spreads: sigmas.wind_layer_spreads.clone(),
        hazard_branch,
        vehicle: flight_vehicle,
        options: core_options,
        motor: expanded_motor,
        version: astraea_core::monte_carlo::parse_sampling_version(version)?,
        axial_drag: drag.manifest_text(models::FlightDragScope::Ensemble),
    })
}

pub fn solve_chamber(pressure: f64) -> Result<ChamberDto, String> {
    let eq = astraea_core::gibbs::solve_chamber(pressure)?;
    Ok(ChamberDto {
        tc: eq.tc,
        gamma: eq.gamma,
        mol_weight: eq.mol_weight,
    })
}

pub fn nozzle_performance(
    tc: f64,
    gamma: f64,
    mol_weight: f64,
    pc: f64,
    pe: f64,
    pa: f64,
) -> Result<NozzleDto, String> {
    let p = astraea_core::gibbs::performance(tc, gamma, mol_weight, pc, pe, pa)?;
    Ok(NozzleDto {
        isp_vac: p.isp_vac,
        isp_sea: p.isp_sea,
        cstar: p.cstar,
        cf_vac: p.cf_vac,
        cf_sea: p.cf_sea,
        exit_mach: p.exit_mach,
    })
}

/// Built-in propellant ingredients (formula, heat of formation, density).
pub fn ingredient_library() -> Vec<crate::propellant::IngredientDto> {
    astraea_core::propellant::ingredient_library()
        .into_iter()
        .map(Into::into)
        .collect()
}

/// Theoretical performance of a propellant recipe (CEA rocket problem).
pub fn propellant_performance(
    request: crate::propellant::PropellantRequestDto,
) -> Result<crate::propellant::PropellantResultDto, String> {
    crate::propellant::run(request)
}

pub fn stability(
    vehicle: FrontendVehicle,
    aero_model: Option<crate::aero_provider::AeroModelSelection>,
) -> Result<StabilityDto, String> {
    let av = models::to_aero_vehicle(&vehicle)?;
    match aero_model {
        None => Ok(models::to_stability_dto(&astraea_core::aero::stability(&av)?)),
        Some(selection) => {
            crate::aero_provider::validate(&selection)?;
            let s = crate::aero_provider::stability(&av)?;
            Ok(models::to_provider_stability_dto(
                &s,
                &selection.model_id,
                &selection.model_version,
            ))
        }
    }
}

pub(crate) fn aero_curves_pair(
    vehicle: FrontendVehicle,
    selection: crate::aero_provider::AeroModelSelection,
) -> Result<[AeroCurvesDto; 2], String> {
    let av = models::to_aero_vehicle(&vehicle)?;
    crate::aero_provider::validate(&selection)?;
    let pair = crate::aero_provider::panel_pair(&av, selection.terms.transonic == "legacy")?;
    Ok(pair.map(|provider| models::to_provider_curves_dto(
        &provider.curves, provider.breakdown_available, &selection.model_id,
        &selection.model_version, provider.composition.as_ref(),
    )))
}

pub fn aero_curves(
    vehicle: FrontendVehicle,
    motor_burning: bool,
    aero_model: Option<crate::aero_provider::AeroModelSelection>,
) -> Result<AeroCurvesDto, String> {
    let av = models::to_aero_vehicle(&vehicle)?;
    match aero_model {
        None => Ok(models::to_curves_dto(&astraea_core::aero::aero_curves(
            &av,
            motor_burning,
        )?)),
        Some(selection) => {
            crate::aero_provider::validate(&selection)?;
            let composed = selection.terms.transonic == "legacy";
            let provider = if composed {
                crate::aero_provider::composed_curves(
                    &av,
                    motor_burning,
                    astraea_core::aero::AERO_CURVE_POINTS,
                )?
            } else {
                crate::aero_provider::curves(
                    &av,
                    motor_burning,
                    astraea_core::aero::AERO_CURVE_POINTS,
                )?
            };
            Ok(models::to_provider_curves_dto(
                &provider.curves,
                provider.breakdown_available,
                &selection.model_id,
                &selection.model_version,
                provider.composition.as_ref(),
            ))
        }
    }
}

/// Scoped pre-run status for a selected aero model.
pub fn aero_model_status(
    vehicle: FrontendVehicle,
    aero_model: crate::aero_provider::AeroModelSelection,
) -> Result<crate::aero_provider::AeroModelStatus, String> {
    let av = models::to_aero_vehicle(&vehicle)?;
    crate::aero_provider::status(&av, &aero_model)
}

pub fn aggregate_mass(vehicle: FrontendVehicle) -> Result<MassRollupDto, String> {
    let r = models::mass_rollup(&vehicle)?;
    Ok(models::to_mass_dto(&r))
}

#[cfg(test)]
mod ensemble_chunk_tests {
    use super::*;
    use crate::models::{EnsembleChunkRequest, EnsembleRequest, FrontendThrustPoint};

    /// Same Estes Alpha-class fixture the DTO oracles use.
    fn vehicle() -> FrontendVehicle {
        serde_json::from_value(serde_json::json!({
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
        }))
        .unwrap()
    }

    fn motor() -> FrontendMotor {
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
                FrontendThrustPoint { time: 0.18, thrust: 14.2 },
                FrontendThrustPoint { time: 0.50, thrust: 4.8 },
                FrontendThrustPoint { time: 1.86, thrust: 0.0 },
            ],
            mass_table: None,
        }
    }

    #[test]
    fn undefined_normal_station_reaches_native_flight_command_as_error() {
        let mut v = vehicle();
        v.components.retain(|c| c.kind == "bodytube");
        let err = simulate_flight(v,motor(),options()).unwrap_err();
        assert!(err.contains("unsupported total CNalpha"), "{err}");
        let ordinary = simulate_flight(vehicle(),motor(),options()).unwrap();
        let policy = ordinary.run_manifest["unsupportedHandling"].as_str().unwrap();
        assert!(policy.contains("classified out-of-domain loads continue"));
        assert!(policy.contains("undefined normal-force CP"));
        assert!(policy.contains("fails the command before arm use"));
    }

    fn options() -> FlightOptionsDto {
        FlightOptionsDto {
            rail_length: Some(1.0),
            rail_elevation_deg: Some(85.0),
            rail_azimuth_deg: Some(0.0),
            wind_speed_surface: Some(3.0),
            wind_azimuth_deg: Some(270.0),
            main_deploy_altitude_agl: Some(250.0),
            ..FlightOptionsDto::default()
        }
    }

    #[test]
    fn empty_ladders_use_legacy_with_refused_manifest() {
        let v = vehicle(); let m = motor();
        let o = FlightOptionsDto { flight_drag_source: Some("calibrated".into()), wind_speed_surface: Some(0.0), ..options() };
        let prepared = models::prepare_flight_vehicle(&v, &m).unwrap();
        let cm = models::to_motor(&m).unwrap(); let mut co = opts(&o); co.record_telemetry = true;
        let physics = astraea_core::six_dof::flight_physics_inputs(&co).unwrap();
        let drag = models::resolve_flight_drag(&v, &o, &physics).unwrap();
        let mut flight = astraea_core::six_dof::simulate_flight(&prepared, &cm, &co).unwrap();
        flight.telemetry.clear();
        assert!(drag.tables(&flight, cm.burn_time).unwrap().is_none());
        assert!(drag.manifest_text(models::FlightDragScope::Single).contains("legacy drag used (refused: no eligible ascent ladder rows"));
    }

    #[test]
    fn calibrated_drag_force_survives_reference_area_change() {
        let mut v = vehicle();
        v.components[0].base_diameter = Some(0.03);
        let m = motor();
        let o = FlightOptionsDto { flight_drag_source: Some("calibrated".into()), wind_speed_surface: Some(0.0), ..options() };
        let prepared = models::prepare_flight_vehicle(&v, &m).unwrap();
        assert_eq!(prepared.ref_diameter, 0.0248);
        let cm = models::to_motor(&m).unwrap();
        let co = opts(&o);
        let physics = astraea_core::six_dof::flight_physics_inputs(&co).unwrap();
        let drag = models::resolve_flight_drag(&v, &o, &physics).unwrap();
        let mut baseline_opts = co.clone(); baseline_opts.record_telemetry = true;
        let flight = astraea_core::six_dof::simulate_flight(&prepared, &cm, &baseline_opts).unwrap();
        let raw = drag.tables(&flight, cm.burn_time).unwrap().unwrap();
        let scaled = calibrated_tables(&drag, &prepared, &cm, &co).unwrap().unwrap();
        for (r, s) in raw.0.iter().chain(raw.1.iter()).zip(scaled.0.iter().chain(scaled.1.iter())) {
            let original_force_factor = r * 0.03_f64.powi(2);
            let solver_force_factor = s * prepared.ref_diameter.powi(2);
            assert!((original_force_factor - solver_force_factor).abs() < 1e-14,
                "raw={r} scaled={s}, force {original_force_factor} != {solver_force_factor}");
        }
    }

    #[test]
    fn unknown_option_field_is_rejected_by_the_dto() {
        let err = serde_json::from_value::<FlightOptionsDto>(serde_json::json!({
            "railLength": 1.0,
            "dragCdScaleCurve": 0.5
        }))
        .unwrap_err();
        assert!(
            err.to_string().contains("unknown field"),
            "unknown option field must be rejected: {err}"
        );
    }

    #[test]
    fn drag_cd_scale_wire_name_maps_through_opts() {
        let dto: FlightOptionsDto =
            serde_json::from_value(serde_json::json!({ "dragCdScale": 0.6118 })).unwrap();
        assert_eq!(dto.drag_cd_scale, Some(0.6118));
        assert_eq!(opts(&dto).drag_cd_scale, Some(0.6118));

        let absent: FlightOptionsDto = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(absent.drag_cd_scale, None);
        assert_eq!(opts(&absent).drag_cd_scale, None);
    }

    #[test]
    fn simulate_flight_rejects_nonpositive_drag_cd_scale() {
        let err = simulate_flight(
            vehicle(),
            motor(),
            FlightOptionsDto { drag_cd_scale: Some(0.0), ..options() },
        )
        .unwrap_err();
        assert!(
            err.contains("dragCdScale must be a positive finite number"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn ensemble_applies_drag_cd_scale_to_every_run() {
        let request = |scale: Option<f64>| EnsembleRequest {
            vehicle: vehicle(),
            motor: motor(),
            options: FlightOptionsDto { drag_cd_scale: scale, ..options() },
            sigmas: sigmas(),
            n_runs: 4,
            seed: 20260909,
            version: "per-run-v2".to_string(),
        };
        // Same seed => identical perturbed params per run, so any landing change
        // is the drag calibration itself: it must reach EVERY run.
        let plain = run_ensemble(request(None)).unwrap();
        let scaled = run_ensemble(request(Some(0.5))).unwrap();
        assert_eq!(plain.landings.len(), scaled.landings.len());
        assert_eq!(plain.landings.len(), 4);
        for (i, (a, b)) in plain.landings.iter().zip(scaled.landings.iter()).enumerate() {
            assert!(
                a.x != b.x || a.y != b.y,
                "run {i} landing ({}, {}) unchanged by dragCdScale 0.5",
                a.x,
                a.y
            );
        }
    }

    #[test]
    fn whole_ensemble_commands_serialize_the_prepared_normal_identity() {
        for version in ["legacy-sequential-v1", "per-run-v2"] {
            let req = EnsembleRequest {
                vehicle: vehicle(), motor: motor(), options: options(), sigmas: sigmas(),
                n_runs: 1, seed: 20260909, version: version.to_string(),
            };
            let plain = run_ensemble(req.clone()).unwrap();
            let classified = run_ensemble_classified(req).unwrap();
            for wire in [serde_json::to_value(plain).unwrap(), serde_json::to_value(classified).unwrap()] {
                assert_eq!(wire["normalLawId"], "published-supersonic-normal-v1");
                assert_eq!(wire["boattailPolicy"], "suppressed");
                assert_eq!(wire["finInterferenceId"], "fin-station-v2");
            }
        }
    }

    #[test]
    fn classified_commands_expose_the_complete_outcome_ledger() {
        let req = EnsembleRequest {
            vehicle: vehicle(),
            motor: motor(),
            options: options(),
            sigmas: sigmas(),
            n_runs: 4,
            seed: 20260909,
            version: "per-run-v2".to_string(),
        };
        let whole = run_ensemble_classified(req.clone()).unwrap();
        assert_eq!(whole.runs.len(), 4);
        assert_eq!(whole.counts.requested, 4);
        assert_eq!(whole.outcome_policy, models::CLASSIFIED_OUTCOME_POLICY);
        let total = whole.counts.supported_nominal_terminal
            + whole.counts.unsupported_nominal_touchdown
            + whole.counts.non_nominal_impact
            + whole.counts.time_limit_endpoint
            + whole.counts.computational_failure;
        assert_eq!(total, 4, "all five outcome counts must sum to requested");
        assert_eq!(whole.runs.iter().map(|r| r.run_index).collect::<Vec<_>>(), vec![0, 1, 2, 3]);

        let chunk = run_ensemble_chunk(EnsembleChunkRequest {
            vehicle: req.vehicle,
            motor: req.motor,
            options: req.options,
            sigmas: req.sigmas,
            n_runs: req.n_runs,
            seed: req.seed,
            version: req.version,
            run_start: 0,
            run_end: 4,
        })
        .unwrap();
        assert_eq!(chunk.normal_law_id, whole.normal_law_id);
        assert_eq!(chunk.boattail_policy, whole.boattail_policy);
        assert_eq!(chunk.fin_interference_id, whole.fin_interference_id);
        assert_eq!(chunk.fin_interference_id, "fin-station-v2");
        assert_eq!(chunk.runs.len(), 4);
        assert_eq!(chunk.counts.requested, 4);
        assert_eq!(chunk.outcome_policy, models::CLASSIFIED_OUTCOME_POLICY);
        assert_eq!(chunk.landings.len(), chunk.runs.iter().filter(|r| r.endpoint.is_some()).count());
    }

    /// The removed calibrated wire options are now unknown fields: a stale
    /// bridge payload fails closed instead of silently dropping an option.
    #[test]
    fn removed_calibrated_options_are_rejected_by_the_dto() {
        for key in ["aeroModel", "launchTemperatureK", "launchPressurePa"] {
            let mut value = serde_json::Map::new();
            value.insert(key.to_string(), serde_json::json!(1.0));
            let err = serde_json::from_value::<FlightOptionsDto>(serde_json::Value::Object(value))
                .unwrap_err();
            assert!(
                err.to_string().contains("unknown field"),
                "{key} must be rejected: {err}"
            );
        }
    }

    fn sigmas() -> SigmasDto {
        SigmasDto {
            wind_azimuth_deg_sigma: Some(5.0),
            rail_angle_deg_sigma: Some(1.0),
            impulse_pct_sigma: Some(3.0),
            ..Default::default()
        }
    }

    #[test]
    fn engineering_dispersions_spread_apogee_and_landing_and_report_per_run_outputs() {
        let req = |s: SigmasDto| EnsembleRequest {
            vehicle: vehicle(), motor: motor(), options: options(), sigmas: s,
            n_runs: 12, seed: 7, version: "per-run-v2".to_string(),
        };
        let zero = run_ensemble_classified(req(SigmasDto::default())).unwrap();
        let apogees = |r: &ClassifiedDispersionResultDto| -> Vec<f64> { r.runs.iter().filter_map(|x| x.apogee_m).collect() };
        let z = apogees(&zero);
        assert_eq!(z.len(), 12);
        assert!(z.iter().all(|a| (a - z[0]).abs() < 1e-9), "zero sigmas fly identical members");
        let wide = run_ensemble_classified(req(SigmasDto { drag_pct_sigma: Some(10.0), dry_mass_pct_sigma: Some(5.0), ..SigmasDto::default() })).unwrap();
        let w = apogees(&wide);
        let spread = w.iter().cloned().fold(f64::MIN, f64::max) - w.iter().cloned().fold(f64::MAX, f64::min);
        assert!(spread > 1.0, "drag+mass dispersion must spread apogee (got {spread} m)");
        assert!(wide.runs.iter().all(|r| r.landing_speed_mps.is_some()));
        // Chute Cd dispersion changes the landing speed.
        let chute = run_ensemble_classified(req(SigmasDto { chute_cd_pct_sigma: Some(15.0), ..SigmasDto::default() })).unwrap();
        let ls: Vec<f64> = chute.runs.iter().filter_map(|r| r.landing_speed_mps).collect();
        let ls_spread = ls.iter().cloned().fold(f64::MIN, f64::max) - ls.iter().cloned().fold(f64::MAX, f64::min);
        assert!(ls_spread > 0.01, "chute Cd dispersion must change landing speed (got {ls_spread})");
    }

    #[test]
    fn main_deploy_dispersion_applies_without_an_explicit_deploy_altitude() {
        let mut o = options();
        o.main_deploy_altitude_agl = None;
        o.wind_speed_surface = Some(8.0);
        // Dual deploy: a small drogue at apogee, the main at the (default) deploy altitude.
        let mut v = vehicle();
        let mut drogue = v.components.iter().find(|c| c.kind == "parachute").unwrap().clone();
        drogue.id = "drogue".into(); drogue.diameter = Some(0.1); drogue.deploy_role = Some("drogue".into());
        for c in v.components.iter_mut().filter(|c| c.kind == "parachute") { c.deploy_role = Some("main".into()); }
        v.components.push(drogue);
        let req = |s: SigmasDto| EnsembleRequest { vehicle: v.clone(), motor: motor(), options: o.clone(), sigmas: s, n_runs: 8, seed: 3, version: "per-run-v2".to_string() };
        let off = run_ensemble_classified(req(SigmasDto::default())).unwrap();
        let on = run_ensemble_classified(req(SigmasDto { main_deploy_alt_sigma_m: Some(40.0), ..SigmasDto::default() })).unwrap();
        let xs = |r: &ClassifiedDispersionResultDto| -> Vec<f64> { r.runs.iter().filter_map(|x| x.endpoint.as_ref().map(|p| p.x)).collect() };
        let (a, b) = (xs(&off), xs(&on));
        assert!(a.iter().all(|v| (v - a[0]).abs() < 1e-9));
        let spread = b.iter().cloned().fold(f64::MIN, f64::max) - b.iter().cloned().fold(f64::MAX, f64::min);
        assert!(spread > 0.5, "deploy dispersion must move the landing (spread {spread} m)");
    }

    #[test]
    fn drogue_delay_sigma_replays_bit_for_bit_at_zero_and_varies_drift_when_nonzero() {
        let mut o = options();
        o.wind_speed_surface = Some(8.0);
        o.wind_azimuth_deg = Some(270.0);
        o.main_deploy_altitude_agl = Some(40.0);
        let req = |s: SigmasDto| EnsembleRequest {
            vehicle: vehicle(), motor: motor(), options: o.clone(), sigmas: s,
            n_runs: 10, seed: 11, version: "per-run-v2".to_string(),
        };
        let absent = run_ensemble_classified(req(SigmasDto { wind_azimuth_deg_sigma: Some(5.0), ..SigmasDto::default() })).unwrap();
        let zero = run_ensemble_classified(req(SigmasDto { wind_azimuth_deg_sigma: Some(5.0), drogue_delay_sigma_s: Some(0.0), ..SigmasDto::default() })).unwrap();
        assert_eq!(absent.landings.len(), zero.landings.len());
        for (a, b) in absent.landings.iter().zip(zero.landings.iter()) {
            assert_eq!(a.x.to_bits(), b.x.to_bits());
            assert_eq!(a.y.to_bits(), b.y.to_bits());
        }
        let base_off = run_ensemble_classified(req(SigmasDto::default())).unwrap();
        let delayed = run_ensemble_classified(req(SigmasDto { drogue_delay_sigma_s: Some(1.2), ..SigmasDto::default() })).unwrap();
        let xs = |r: &ClassifiedDispersionResultDto| -> Vec<f64> { r.runs.iter().filter_map(|x| x.endpoint.as_ref().map(|p| p.x)).collect() };
        let (a, b) = (xs(&base_off), xs(&delayed));
        assert!(a.iter().all(|v| (v - a[0]).abs() < 1e-9));
        let spread = b.iter().cloned().fold(f64::MIN, f64::max) - b.iter().cloned().fold(f64::MAX, f64::min);
        assert!(spread > 0.5, "drogue delay dispersion must spread landing drift (spread {spread} m)");
    }

    #[test]
    fn wind_table_is_accepted_on_the_wire_and_moves_the_landing() {
        let mut o = options();
        o.wind_speed_surface = Some(0.0);
        let calm = simulate_flight(vehicle(), motor(), o.clone()).unwrap();
        o.wind_table = Some(vec![[0.0, 0.0, 270.0], [50.0, 10.0, 270.0], [5000.0, 10.0, 270.0]]);
        let aloft = simulate_flight(vehicle(), motor(), o).unwrap();
        assert!(aloft.landing_position.x > calm.landing_position.x + 1.0);
        let parsed: FlightOptionsDto = serde_json::from_value(serde_json::json!({"windTable": [[0.0, 1.0, 90.0]]})).unwrap();
        assert_eq!(parsed.wind_table.unwrap().len(), 1);
    }

    #[test]
    fn chunked_ranges_reproduce_the_whole_ensemble_landings() {
        let n_runs = 6;
        let whole = run_ensemble(EnsembleRequest {
            vehicle: vehicle(),
            motor: motor(),
            options: options(),
            sigmas: sigmas(),
            n_runs,
            seed: 20260909,
            version: "per-run-v2".to_string(),
        })
        .unwrap();

        let mut chunked: Vec<(f64, f64)> = Vec::new();
        let mut failed = 0;
        for (start, end) in [(0, 4), (4, 6)] {
            let chunk = (run_ensemble_chunk(EnsembleChunkRequest {
                vehicle: vehicle(),
                motor: motor(),
                options: options(),
                sigmas: sigmas(),
                n_runs,
                seed: 20260909,
                version: "per-run-v2".to_string(),
                run_start: start,
                run_end: end,
            }))
            .unwrap();
            assert_eq!(chunk.run_start, start);
            assert_eq!(chunk.run_end, end);
            failed += chunk.failed_runs;
            chunked.extend(chunk.landings.iter().map(|p| (p.x, p.y)));
        }

        let whole_pts: Vec<(f64, f64)> = whole.landings.iter().map(|p| (p.x, p.y)).collect();
        assert_eq!(chunked.len(), whole_pts.len(), "chunked run count differs");
        for (i, (got, want)) in chunked.iter().zip(whole_pts.iter()).enumerate() {
            assert_eq!(got, want, "run {i} landing differs between chunked and whole ensemble");
        }
        assert_eq!(failed, whole.failed_runs);
    }

    #[test]
    fn chunk_command_refuses_the_order_dependent_legacy_version() {
        let err = (run_ensemble_chunk(EnsembleChunkRequest {
            vehicle: vehicle(),
            motor: motor(),
            options: options(),
            sigmas: sigmas(),
            n_runs: 4,
            seed: 20260909,
            version: "legacy-sequential-v1".to_string(),
            run_start: 0,
            run_end: 2,
        }))
        .unwrap_err();
        assert!(err.contains("per-run-v2"), "unexpected error: {err}");
    }

    fn vertical_rail_request(n_runs: i64) -> EnsembleRequest {
        EnsembleRequest {
            vehicle: vehicle(),
            motor: motor(),
            options: FlightOptionsDto {
                rail_elevation_deg: Some(astraea_core::six_dof::RAIL_ELEVATION_MAX_DEG),
                wind_speed_surface: Some(0.0),
                ..options()
            },
            sigmas: SigmasDto {
                wind_azimuth_deg_sigma: Some(0.0),
                rail_angle_deg_sigma: Some(1.0),
                impulse_pct_sigma: Some(0.0),
                ..Default::default()
            },
            n_runs,
            seed: 20260909,
            version: "per-run-v2".to_string(),
        }
    }

    #[test]
    fn vertical_rail_ensemble_has_no_domain_failures() {
        // R9 measured roughly half the runs failing at this configuration
        // before the sampler was folded into the solver domain.
        let r = run_ensemble(vertical_rail_request(64)).unwrap();
        assert_eq!(r.failed_runs, 0, "90° rail with 1° sigma must not lose runs");
        assert_eq!(r.successful_runs, 64);
    }

    /// One-off evidence probe. Ignored by default because 10,000 real 6-DOF
    /// flights are minutes of compute; run once with `--release --ignored`.
    #[test]
    #[ignore = "10k real 6-DOF flights; one-off P2 evidence probe"]
    fn vertical_rail_10k_probe() {
        let r = run_ensemble(vertical_rail_request(10_000)).unwrap();
        eprintln!(
            "P2 probe: 90° rail, 1° sigma, per-run-v2 — {} successful, {} failed",
            r.successful_runs, r.failed_runs
        );
        assert_eq!(r.failed_runs, 0);
        assert_eq!(r.successful_runs, 10_000);
    }
}

#[cfg(test)]
mod aero_provider_command_tests {
    use super::*;

    fn alpha() -> FrontendVehicle {
        serde_json::from_str(include_str!("../tests/fixtures/alpha-vehicle.json")).expect("alpha")
    }

    fn selection(version: &str, term: &str) -> crate::aero_provider::AeroModelSelection {
        crate::aero_provider::AeroModelSelection {
            model_id: crate::aero_provider::AERO_MODEL_ID.to_string(),
            model_version: version.to_string(),
            terms: crate::aero_provider::AeroTerms { transonic: term.to_string() },
        }
    }

    fn method_only() -> crate::aero_provider::AeroModelSelection {
        selection("1.0.0", "buildup")
    }

    fn composed() -> crate::aero_provider::AeroModelSelection {
        selection("1.1.0", "legacy")
    }

    #[test]
    fn legacy_stability_keeps_its_bytes_and_has_no_model_id() {
        let dto = stability(alpha(), None).expect("legacy");
        let json = serde_json::to_value(&dto).expect("json");
        assert!(json.get("modelId").is_none());
        assert!(json.get("modelVersion").is_none());
        assert!(json.get("breakdownUnavailable").is_none());
        assert!(json.get("parts").is_none(), "legacy bytes must not gain a parts key");
        assert!(!dto.contributions.is_empty());
    }

    #[test]
    fn method_only_stability_names_the_model_and_withholds_the_breakdown() {
        let dto = stability(alpha(), Some(method_only())).expect("provider");
        assert_eq!(dto.model_id.as_deref(), Some("aero-buildup"));
        assert_eq!(dto.model_version.as_deref(), Some("1.0.0"));
        assert!(dto.breakdown_unavailable);
        assert!(dto.contributions.is_empty());
        assert!(dto.cp.is_finite() && dto.total_cna > 0.0);
    }

    #[test]
    fn provider_stability_withholds_breakdown_and_keeps_cp() {
        let vehicle = alpha();
        let legacy = stability(vehicle.clone(), None).expect("legacy");
        for selection in [method_only(), composed()] {
            let provider = stability(vehicle.clone(), Some(selection)).expect("provider");
            assert!(provider.contributions.is_empty());
            assert!(provider.breakdown_unavailable);
            assert_ne!(
                provider.cp.to_bits(),
                legacy.cp.to_bits(),
                "provider CP must stay the selected model's value"
            );
        }
    }

    #[test]
    fn method_only_curves_carry_no_composition() {
        let dto = aero_curves(alpha(), false, Some(method_only())).expect("curves");
        assert_eq!(dto.model_version.as_deref(), Some("1.0.0"));
        assert!(dto.composition.is_none());
        assert!(dto.breakdown_unavailable);
        assert_eq!(dto.mach_points.len(), astraea_core::aero::AERO_CURVE_POINTS);
    }

    #[test]
    fn composed_curves_record_the_band_and_withhold_the_breakdown() {
        let dto = aero_curves(alpha(), false, Some(composed())).expect("composed");
        assert_eq!(dto.model_version.as_deref(), Some("1.1.0"));
        let composition = dto.composition.expect("composition metadata");
        assert_eq!(composition.kind, "total-cd-band");
        assert_eq!(composition.band_low_mach, 0.80);
        assert_eq!(composition.band_high_mach, 1.20);
        assert!(composition.reference_atmosphere.contains("sea-level"));
        assert!(dto.breakdown_unavailable);
        assert!(dto.drag_curves.iter().all(|d| d.total_cd.is_finite() && d.total_cd > 0.0));
    }

    #[test]
    fn defective_and_undefined_pairs_refuse_before_any_number() {
        let error = stability(alpha(), Some(selection("1.0.0", "legacy"))).unwrap_err();
        assert!(error.contains("never implemented the composition"), "{error}");
        let error = aero_curves(alpha(), true, Some(selection("1.0.0", "legacy"))).unwrap_err();
        assert!(error.contains("never implemented the composition"), "{error}");
        let error = stability(alpha(), Some(selection("1.1.0", "buildup"))).unwrap_err();
        assert!(error.contains("undefined"), "{error}");
        let error = aero_curves(alpha(), true, Some(selection("1.1.0", "buildup"))).unwrap_err();
        assert!(error.contains("undefined"), "{error}");
    }

    #[test]
    fn unknown_version_refuses_before_any_number() {
        let error = stability(alpha(), Some(selection("9.9.9", "buildup"))).unwrap_err();
        assert!(error.contains("refuses rather than substituting"), "{error}");
        let error = aero_curves(alpha(), true, Some(selection("9.9.9", "buildup"))).unwrap_err();
        assert!(error.contains("refuses rather than substituting"), "{error}");
    }
}

#[cfg(test)]
mod two_stage_and_lockout_tests {
    use super::*;
    use crate::models::FrontendThrustPoint;

    fn motor_c6(name: &str) -> FrontendMotor {
        FrontendMotor {
            designation: Some(name.to_string()),
            diameter: 0.018,
            length: 0.070,
            burn_time: 1.86,
            propellant_mass: 0.0125,
            total_mass: 0.0248,
            dry_mass: 0.0123,
            max_thrust: Some(14.2),
            thrust_curve: vec![
                FrontendThrustPoint { time: 0.0, thrust: 0.0 },
                FrontendThrustPoint { time: 0.18, thrust: 14.2 },
                FrontendThrustPoint { time: 0.50, thrust: 4.8 },
                FrontendThrustPoint { time: 1.86, thrust: 0.0 },
            ],
            mass_table: None,
        }
    }

    fn motor_d12(name: &str) -> FrontendMotor {
        FrontendMotor {
            designation: Some(name.to_string()),
            diameter: 0.024,
            length: 0.070,
            burn_time: 1.65,
            propellant_mass: 0.0211,
            total_mass: 0.0431,
            dry_mass: 0.0220,
            max_thrust: Some(29.7),
            thrust_curve: vec![
                FrontendThrustPoint { time: 0.0, thrust: 0.0 },
                FrontendThrustPoint { time: 0.20, thrust: 29.7 },
                FrontendThrustPoint { time: 0.45, thrust: 10.5 },
                FrontendThrustPoint { time: 1.65, thrust: 0.0 },
            ],
            mass_table: None,
        }
    }

    fn sustainer_vehicle() -> FrontendVehicle {
        serde_json::from_value(serde_json::json!({
            "components": [
                {"id":"s2-nc","name":"Sustainer Nose","type":"nosecone","materialId":"pla_3dprint",
                 "shape":"ogive","length":0.14,"baseDiameter":0.025,"wallThickness":0.0015,"isHollow":true},
                {"id":"s2-bt","name":"Sustainer Tube","type":"bodytube",
                 "length":0.30,"outerDiameter":0.025,"innerDiameter":0.0235,
                 "isMotorMount":true,"materialId":"cardboard"},
                {"id":"s2-fins","name":"Sustainer Fins","type":"trapezoidfinset",
                 "finCount":4.0,"rootChord":0.060,"tipChord":0.024,"span":0.042,
                 "sweepLength":0.028,"thickness":0.002,"crossSection":"rounded",
                 "axialOffset":0.23,"materialId":"balsa"},
                {"id":"s2-chute","name":"Sustainer Chute","type":"parachute",
                 "mass":0.008,"diameter":0.35,"cd":0.8,"axialOffset":0.04,"materialId":"cardboard"}
            ]
        }))
        .unwrap()
    }

    fn booster_stack_vehicle() -> FrontendVehicle {
        serde_json::from_value(serde_json::json!({
            "components": [
                {"id":"s2-nc","name":"Sustainer Nose","type":"nosecone","materialId":"pla_3dprint",
                 "shape":"ogive","length":0.14,"baseDiameter":0.025,"wallThickness":0.0015,"isHollow":true},
                {"id":"s2-bt","name":"Sustainer Tube","type":"bodytube",
                 "length":0.30,"outerDiameter":0.025,"innerDiameter":0.0235,
                 "isMotorMount":false,"materialId":"cardboard"},
                {"id":"s2-fins","name":"Sustainer Fins","type":"trapezoidfinset",
                 "finCount":4.0,"rootChord":0.060,"tipChord":0.024,"span":0.042,
                 "sweepLength":0.028,"thickness":0.002,"crossSection":"rounded",
                 "axialOffset":0.23,"materialId":"balsa"},
                {"id":"s2-chute","name":"Sustainer Chute","type":"parachute",
                 "mass":0.008,"diameter":0.35,"cd":0.8,"axialOffset":0.04,"materialId":"cardboard"},
                {"id":"interstage","name":"Interstage Transition","type":"transition",
                 "length":0.04,"foreDiameter":0.025,"aftDiameter":0.032,"wallThickness":0.0015,
                 "isHollow":true,"materialId":"pla_3dprint"},
                {"id":"s1-bt","name":"Booster Tube","type":"bodytube",
                 "length":0.16,"outerDiameter":0.032,"innerDiameter":0.030,
                 "isMotorMount":true,"materialId":"cardboard"},
                {"id":"s1-fins","name":"Booster Fins","type":"trapezoidfinset",
                 "finCount":4.0,"rootChord":0.075,"tipChord":0.032,"span":0.056,
                 "sweepLength":0.035,"thickness":0.0025,"crossSection":"rounded",
                 "axialOffset":0.08,"materialId":"balsa"},
                {"id":"unburned-s2","name":"Unburned S2 Motor","type":"masscomponent",
                 "mass":0.0248,"length":0.070,"axialOffset":-0.11,"materialId":"cardboard"}
            ]
        }))
        .unwrap()
    }

    fn base_opts() -> FlightOptionsDto {
        FlightOptionsDto {
            rail_length: Some(1.2),
            rail_elevation_deg: Some(88.0),
            rail_azimuth_deg: Some(0.0),
            launch_altitude_asl: Some(0.0),
            wind_speed_surface: Some(0.0),
            wind_azimuth_deg: Some(270.0),
            main_deploy_altitude_agl: Some(250.0),
            ..FlightOptionsDto::default()
        }
    }

    #[test]
    fn staged_calibrated_drag_slices_telemetry_and_burnout_per_stage() {
        let s1_veh = booster_stack_vehicle();
        let s2_veh = sustainer_vehicle();
        let m1 = motor_d12("Booster D12");
        let m2 = motor_c6("Sustainer C6");
        let o = FlightOptionsDto {
            flight_drag_source: Some("calibrated".into()),
            ..base_opts()
        };

        let mut co = opts(&o);
        co.record_telemetry = true;
        let physics = astraea_core::six_dof::flight_physics_inputs(&co).unwrap();
        let drag1 = models::resolve_flight_drag(&s1_veh, &o, &physics).unwrap();
        let drag2 = models::resolve_flight_drag(&s2_veh, &o, &physics).unwrap();
        assert!(matches!(drag1, models::ResolvedFlightDrag::Calibrated { .. }), "2-fin booster stack with interstage must resolve as calibrated");
        assert!(matches!(drag2, models::ResolvedFlightDrag::Calibrated { .. }), "sustainer must resolve as calibrated");

        let specs = vec![
            astraea_core::six_dof::StageSpec {
                vehicle: models::prepare_flight_vehicle(&s1_veh, &m1).unwrap(),
                motor: models::to_motor(&m1).unwrap(),
                ignition_delay_s: 0.0,
                separation_delay_s: 0.4,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
            astraea_core::six_dof::StageSpec {
                vehicle: models::prepare_flight_vehicle(&s2_veh, &m2).unwrap(),
                motor: models::to_motor(&m2).unwrap(),
                ignition_delay_s: 0.5,
                separation_delay_s: 0.0,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
        ];
        let pass1 = astraea_core::six_dof::simulate_staged_flight(&specs, &co).unwrap();
        let tl = astraea_core::six_dof::stage_timeline(&specs);
        assert!(tl[0].2 < tl[1].2, "stage 1 burnout precedes stage 2 burnout");

        // Compare stage-sliced tables vs the old buggy global-burnout tables.
        let s1_sliced = drag1.tables_for_stage(&pass1, tl[0].0, tl[0].1, tl[0].2, tl[0].3).unwrap().unwrap();
        let s2_sliced = drag2.tables_for_stage(&pass1, tl[1].0, tl[1].1, tl[1].2, tl[1].3).unwrap().unwrap();
        let s2_global_bug = drag2.tables(&pass1, pass1.burnout_time).unwrap().unwrap();

        // Stage 1 and Stage 2 must produce distinct calibrated drag tables.
        assert_ne!(s1_sliced.0, s2_sliced.0);
        // Stage 2 sliced to its higher-altitude window must differ from unfiltered
        // global telemetry (which mixes Stage 1 low-altitude rows into Stage 2).
        assert_ne!(s2_sliced.0, s2_global_bug.0, "stage 2 drag table must reflect stage 2's own altitude slice");

        // Full staged command must report calibrated drag for BOTH stages with no refusal.
        let dto = simulate_staged_flight(
            vec![
                FrontendStage {
                    vehicle: s1_veh,
                    motor: m1,
                    ignition_delay_s: 0.0,
                    separation_delay_s: 0.4,
                    max_ignition_tilt_deg: None,
                    booster_recovery: None,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
                FrontendStage {
                    vehicle: s2_veh,
                    motor: m2,
                    ignition_delay_s: 0.5,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None,
                    booster_recovery: None,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
            ],
            o,
        )
        .unwrap();
        let axial = dto.run_manifest["axialDrag"].as_str().unwrap();
        assert!(axial.contains("stage 1: calibrated"), "{axial}");
        assert!(axial.contains("stage 2: calibrated"), "{axial}");
        assert!(!axial.contains("refused"), "{axial}");
    }

    #[test]
    fn upper_stage_tilt_lockout_gates_ignition_and_booster_trajectory_reaches_ground() {
        let make_stages = |limit: Option<f64>, booster_rec: Option<FrontendBoosterRecovery>| {
            vec![
                FrontendStage {
                    vehicle: booster_stack_vehicle(),
                    motor: motor_d12("Booster D12"),
                    ignition_delay_s: 0.0,
                    separation_delay_s: 0.3,
                    max_ignition_tilt_deg: None,
                    booster_recovery: booster_rec,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
                FrontendStage {
                    vehicle: sustainer_vehicle(),
                    motor: motor_c6("Sustainer C6"),
                    ignition_delay_s: 0.4,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: limit,
                    booster_recovery: None,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
            ]
        };

        // 1. No lockout option: exact baseline behavior, lockout fields omitted.
        let nominal = simulate_staged_flight(make_stages(None, None), base_opts()).unwrap();
        assert_eq!(nominal.ignition_locked_out, None);
        assert_eq!(nominal.ignition_tilt_deg, None);
        assert_eq!(nominal.lockout_reason, None);
        assert!(nominal.events.iter().any(|e| e.name == "Stage 1 separation"));
        assert!(nominal.events.iter().any(|e| e.name == "Stage 2 ignition"));

        // 2. Generous tilt limit (30 deg) on near-vertical 88 deg rail -> clears & fires.
        let cleared = simulate_staged_flight(make_stages(Some(30.0), None), base_opts()).unwrap();
        assert_eq!(cleared.ignition_locked_out, Some(false));
        assert!(cleared.ignition_tilt_deg.unwrap() < 15.0);
        assert!(cleared.lockout_reason.is_none());
        assert!((cleared.apogee_altitude - nominal.apogee_altitude).abs() < 1e-6);

        // 3. Tilted rail (74 deg => 16 deg zenith tilt) + 10 deg lockout -> triggers lockout!
        let tilted_opts = FlightOptionsDto {
            rail_elevation_deg: Some(74.0),
            wind_speed_surface: Some(5.0),
            ..base_opts()
        };
        let unlocked_tilted = simulate_staged_flight(make_stages(None, None), tilted_opts.clone()).unwrap();
        let locked_tilted = simulate_staged_flight(make_stages(Some(10.0), None), tilted_opts).unwrap();
        assert_eq!(locked_tilted.ignition_locked_out, Some(true));
        assert!(locked_tilted.ignition_tilt_deg.unwrap() > 10.0);
        assert!(locked_tilted.lockout_reason.as_deref().unwrap().contains("locked out"));
        assert!(locked_tilted.events.iter().any(|e| e.name == "Stage 2 ignition lockout"));
        assert!(!locked_tilted.events.iter().any(|e| e.name == "Stage 2 ignition"));
        assert!(
            locked_tilted.apogee_altitude < unlocked_tilted.apogee_altitude * 0.75,
            "locked-out upper stage must not fire (locked={} vs fired={})",
            locked_tilted.apogee_altitude,
            unlocked_tilted.apogee_altitude
        );
        assert!(locked_tilted.terminated, "locked-out upper stage coasts safely to recovery touchdown");

        // 4. Booster post-separation trajectory: ballistic vs recovered with parachute.
        let ballistic_booster = nominal.booster_trajectory.as_ref().expect("booster trajectory present");
        assert!(ballistic_booster.terminated);
        assert!(ballistic_booster.separation_altitude > 0.0);
        assert!(ballistic_booster.apogee_altitude >= ballistic_booster.separation_altitude);
        assert!(ballistic_booster.impact_time > ballistic_booster.separation_time);
        assert!(!ballistic_booster.has_recovery);
        assert!(ballistic_booster.points.len() >= 3);
        assert!((ballistic_booster.points.last().unwrap().altitude).abs() < 1e-9);

        let with_chute = simulate_staged_flight(
            make_stages(
                None,
                Some(FrontendBoosterRecovery {
                    drogue: None,
                    main_chute: Some(FrontendParachuteSpec { diameter: 0.45, cd: 0.85 }),
                    main_deploy_altitude_agl: None,
                    dry_mass_override: None,
                    ref_diameter_override: None,
                    length_override: None,
                }),
            ),
            base_opts(),
        )
        .unwrap();
        let recovered_booster = with_chute.booster_trajectory.as_ref().expect("recovered booster");
        assert!(recovered_booster.terminated);
        assert!(recovered_booster.has_recovery);
        assert!(
            recovered_booster.landing_velocity < ballistic_booster.landing_velocity * 0.7,
            "booster parachute must slow touchdown ({} < {})",
            recovered_booster.landing_velocity,
            ballistic_booster.landing_velocity
        );
    }

    #[test]
    fn p1_7_staged_command_infers_true_booster_only_diameter_for_narrow_booster() {
        // 0.10 m sustainer above a 0.05 m booster: inferred booster drag area is 4x smaller
        // than using the 0.10 m attached stack diameter.
        let sustainer: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "components": [
                {"id":"s2-nc","name":"Sustainer Nose","type":"nosecone","materialId":"pla_3dprint",
                 "shape":"ogive","length":0.25,"baseDiameter":0.10,"wallThickness":0.002,"isHollow":true},
                {"id":"s2-bt","name":"Sustainer Tube","type":"bodytube",
                 "length":0.50,"outerDiameter":0.10,"innerDiameter":0.096,
                 "isMotorMount":true,"materialId":"cardboard"},
                {"id":"s2-fins","name":"Sustainer Fins","type":"trapezoidfinset",
                 "finCount":4.0,"rootChord":0.10,"tipChord":0.04,"span":0.06,
                 "sweepLength":0.03,"thickness":0.003,"crossSection":"rounded",
                 "axialOffset":0.38,"materialId":"plywood"},
                {"id":"s2-chute","name":"Sustainer Chute","type":"parachute",
                 "mass":0.05,"diameter":0.90,"cd":0.8,"axialOffset":0.10,"materialId":"cardboard"}
            ]
        }))
        .unwrap();
        let stack: FrontendVehicle = serde_json::from_value(serde_json::json!({
            "components": [
                {"id":"s2-nc","name":"Sustainer Nose","type":"nosecone","materialId":"pla_3dprint",
                 "shape":"ogive","length":0.25,"baseDiameter":0.10,"wallThickness":0.002,"isHollow":true},
                {"id":"s2-bt","name":"Sustainer Tube","type":"bodytube",
                 "length":0.50,"outerDiameter":0.10,"innerDiameter":0.096,
                 "isMotorMount":false,"materialId":"cardboard"},
                {"id":"s2-fins","name":"Sustainer Fins","type":"trapezoidfinset",
                 "finCount":4.0,"rootChord":0.10,"tipChord":0.04,"span":0.06,
                 "sweepLength":0.03,"thickness":0.003,"crossSection":"rounded",
                 "axialOffset":0.38,"materialId":"plywood"},
                {"id":"s2-chute","name":"Sustainer Chute","type":"parachute",
                 "mass":0.05,"diameter":0.90,"cd":0.8,"axialOffset":0.10,"materialId":"cardboard"},
                {"id":"s1-bt","name":"Booster Tube","type":"bodytube",
                 "length":0.30,"outerDiameter":0.05,"innerDiameter":0.046,
                 "isMotorMount":true,"materialId":"cardboard"},
                {"id":"s1-fins","name":"Booster Fins","type":"trapezoidfinset",
                 "finCount":4.0,"rootChord":0.08,"tipChord":0.03,"span":0.05,
                 "sweepLength":0.02,"thickness":0.003,"crossSection":"rounded",
                 "axialOffset":0.20,"materialId":"plywood"},
                {"id":"unburned-s2","name":"Unburned S2 Motor","type":"masscomponent",
                 "mass":0.0248,"length":0.070,"axialOffset":-0.11,"materialId":"cardboard"}
            ]
        }))
        .unwrap();

        let inferred = simulate_staged_flight(
            vec![
                FrontendStage {
                    vehicle: stack.clone(),
                    motor: motor_d12("Booster D12"),
                    ignition_delay_s: 0.0,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None,
                    booster_recovery: None,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
                FrontendStage {
                    vehicle: sustainer.clone(),
                    motor: motor_c6("Sustainer C6"),
                    ignition_delay_s: 0.2,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None,
                    booster_recovery: None,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
            ],
            base_opts(),
        )
        .unwrap();
        let forced_stack_d = simulate_staged_flight(
            vec![
                FrontendStage {
                    vehicle: stack,
                    motor: motor_d12("Booster D12"),
                    ignition_delay_s: 0.0,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None,
                    booster_recovery: Some(FrontendBoosterRecovery {
                        drogue: None,
                        main_chute: None,
                        main_deploy_altitude_agl: None,
                        dry_mass_override: None,
                        ref_diameter_override: Some(0.10),
                        length_override: None,
                    }),
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
                FrontendStage {
                    vehicle: sustainer,
                    motor: motor_c6("Sustainer C6"),
                    ignition_delay_s: 0.2,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None,
                    booster_recovery: None,
                    nozzle_exit_diameter: None,
                    thrust_reference_pressure_pa: None,
                },
            ],
            base_opts(),
        )
        .unwrap();
        let b_inf = inferred.booster_trajectory.as_ref().expect("inferred booster");
        let b_stk = forced_stack_d.booster_trajectory.as_ref().expect("stack-d booster");
        // Broadside tumbling drag scales linearly with diameter (0.45 * D * L),
        // so halving D from 0.10 m to 0.05 m increases terminal velocity by up to sqrt(2) (~1.29x from low D12 separation).
        assert!(
            b_inf.landing_velocity > b_stk.landing_velocity * 1.2,
            "inferred 0.05 m booster must fall faster than 0.10 m stack diameter ({} vs {})",
            b_inf.landing_velocity,
            b_stk.landing_velocity
        );
    }

    #[test]
    fn wave1_dto_wire_terrain_rail_button_geodetic_shock_and_booster_main_deploy() {
        // 1. Sloped TerrainGrid (+10 m per 100 m east) + upper rail button offset + geodetic + inflation
        let terrain = models::TerrainGridDto {
            origin_x_m: -1000.0,
            origin_y_m: -1000.0,
            dx_m: 1000.0,
            dy_m: 1000.0,
            nx: 3,
            ny: 3,
            // heights_m[iy * nx + ix]: x = -1000 -> -100 m, x = 0 -> 0 m, x = +1000 -> +100 m (slope = 0.1 = 5.71 deg)
            heights_m: vec![
                -100.0, 0.0, 100.0,
                -100.0, 0.0, 100.0,
                -100.0, 0.0, 100.0,
            ],
        };
        let flat = simulate_flight(
            sustainer_vehicle(),
            motor_c6("Sustainer C6"),
            FlightOptionsDto {
                rail_length: Some(1.5),
                rail_elevation_deg: Some(85.0),
                rail_azimuth_deg: Some(90.0), // east
                wind_speed_surface: Some(4.0),
                wind_azimuth_deg: Some(270.0), // blowing from west -> east drift
                main_deploy_altitude_agl: Some(120.0),
                ..FlightOptionsDto::default()
            },
        )
        .unwrap();
        let with_wave1 = simulate_flight(
            sustainer_vehicle(),
            motor_c6("Sustainer C6"),
            FlightOptionsDto {
                rail_length: Some(1.5),
                rail_elevation_deg: Some(85.0),
                rail_azimuth_deg: Some(90.0),
                wind_speed_surface: Some(4.0),
                wind_azimuth_deg: Some(270.0),
                main_deploy_altitude_agl: Some(120.0),
                upper_rail_button_offset_m: Some(0.5),
                enable_canopy_inflation: Some(true),
                enable_geodetic_high_alt: Some(true),
                launch_latitude_deg: Some(32.99),
                terrain_grid: Some(terrain.clone()),
                ..FlightOptionsDto::default()
            },
        )
        .unwrap();

        assert!(with_wave1.terminated);
        assert!((with_wave1.effective_rail_length_m.unwrap() - 1.0).abs() < 1e-9);
        assert!(with_wave1.rail_exit_velocity < flat.rail_exit_velocity);
        let td_elev = with_wave1.landing_elevation_rel_m.unwrap();
        assert!(td_elev > 1.0, "downwind slope is uphill");
        assert!((with_wave1.landing_terrain_slope_deg.unwrap() - 0.1_f64.atan().to_degrees()).abs() < 0.05);
        assert!(with_wave1.main_opening_shock_n.unwrap() > 0.0);
        // Terminal telemetry point and touchdown event must agree with terrain elevation.
        let last_pt = with_wave1.telemetry.last().unwrap();
        assert!((last_pt.altitude - td_elev).abs() < 1e-9, "telemetry last alt {} vs td_elev {}", last_pt.altitude, td_elev);
        let td_ev = with_wave1.events.iter().find(|e| e.name == "Ground Touchdown").unwrap();
        assert!((td_ev.altitude - td_elev).abs() < 1e-9, "touchdown event alt {} vs td_elev {}", td_ev.altitude, td_elev);
        assert!(with_wave1.run_manifest["recoveryTumbleDrag"].as_str().unwrap().contains("enabled"));

        // 2. Staged flight with per-stage nozzle exit diameter, terrain grid, and dual-deploy booster
        let staged = simulate_staged_flight(
            vec![
                FrontendStage {
                    vehicle: booster_stack_vehicle(),
                    motor: motor_d12("Booster D12"),
                    ignition_delay_s: 0.0,
                    separation_delay_s: 0.3,
                    max_ignition_tilt_deg: None,
                    booster_recovery: Some(FrontendBoosterRecovery {
                        drogue: Some(FrontendParachuteSpec { diameter: 0.25, cd: 0.75 }),
                        main_chute: Some(FrontendParachuteSpec { diameter: 0.65, cd: 0.85 }),
                        main_deploy_altitude_agl: Some(90.0),
                        dry_mass_override: None,
                        ref_diameter_override: None,
                        length_override: Some(0.28),
                    }),
                    nozzle_exit_diameter: Some(0.012),
                    thrust_reference_pressure_pa: Some(95_000.0),
                },
                FrontendStage {
                    vehicle: sustainer_vehicle(),
                    motor: motor_c6("Sustainer C6"),
                    ignition_delay_s: 0.4,
                    separation_delay_s: 0.0,
                    max_ignition_tilt_deg: None,
                    booster_recovery: None,
                    nozzle_exit_diameter: Some(0.008),
                    thrust_reference_pressure_pa: Some(101_325.0),
                },
            ],
            FlightOptionsDto {
                wind_speed_surface: Some(4.0),
                wind_azimuth_deg: Some(270.0),
                terrain_grid: Some(terrain.clone()),
                ..base_opts()
            },
        )
        .unwrap();
        let booster = staged.booster_trajectory.as_ref().expect("booster trajectory");
        assert!(booster.terminated);
        assert!(booster.has_recovery);
        assert!(booster.landing_elevation_rel_m.unwrap().is_finite());
        assert!(booster.landing_velocity < 10.0);
        let tp_manifest = staged.run_manifest["thrustPressure"].as_str().unwrap();
        assert!(tp_manifest.contains("stage 1:") && tp_manifest.contains("95000 Pa"), "{tp_manifest}");
        assert!(tp_manifest.contains("stage 2:") && tp_manifest.contains("0.008 m"), "{tp_manifest}");

        // 3. Oversized stage nozzleExitDiameter must fail closed against that stage's aft body diameter.
        let bad_nozzle = simulate_staged_flight(
            vec![FrontendStage {
                vehicle: sustainer_vehicle(),
                motor: motor_c6("Sustainer C6"),
                ignition_delay_s: 0.0,
                separation_delay_s: 0.0,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: Some(0.50),
                thrust_reference_pressure_pa: None,
            }],
            base_opts(),
        );
        assert!(bad_nozzle.is_err(), "oversized stage nozzle must fail closed");
    }

    #[test]
    fn wave2_dual_stage_monte_carlo_uv_wind_and_conditional_hazard_branches() {
        let stages = vec![
            FrontendStage {
                vehicle: booster_stack_vehicle(),
                motor: motor_d12("Booster D12"),
                ignition_delay_s: 0.0,
                separation_delay_s: 0.3,
                max_ignition_tilt_deg: None,
                booster_recovery: Some(FrontendBoosterRecovery {
                    drogue: None,
                    main_chute: Some(FrontendParachuteSpec { diameter: 0.45, cd: 0.85 }),
                    main_deploy_altitude_agl: Some(120.0),
                    dry_mass_override: None,
                    ref_diameter_override: None,
                    length_override: None,
                }),
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
            FrontendStage {
                vehicle: sustainer_vehicle(),
                motor: motor_c6("Sustainer C6"),
                ignition_delay_s: 0.4,
                separation_delay_s: 0.0,
                max_ignition_tilt_deg: None,
                booster_recovery: None,
                nozzle_exit_diameter: None,
                thrust_reference_pressure_pa: None,
            },
        ];

        // 1. Nominal dual-stage ensemble with vertically correlated (u, v) winds + staging delay jitter
        let nom = run_staged_ensemble_classified(StagedEnsembleRequest {
            stages: stages.clone(),
            options: FlightOptionsDto {
                wind_speed_surface: Some(4.0),
                wind_azimuth_deg: Some(270.0),
                ..base_opts()
            },
            sigmas: SigmasDto {
                wind_uv_sigma_mps: Some(2.0),
                wind_gust_floor_mps: Some(1.0),
                separation_delay_sigma_s: Some(0.1),
                ignition_delay_sigma_s: Some(0.1),
                ..SigmasDto::default()
            },
            n_runs: 6,
            seed: 2026,
            version: "per-run-v2".to_string(),
        })
        .unwrap();
        assert_eq!(nom.hazard_branch, "nominal");
        assert_eq!(nom.sustainer.counts.requested, 6);
        assert_eq!(nom.sustainer.runs.len(), 6);
        assert_eq!(nom.booster_landings.len(), 6);
        assert!(nom.booster_statistics.is_some());
        assert!(nom.all_endpoints_statistics.is_some());
        assert_eq!(nom.locked_out_runs, 0);

        // 2. Conditional stage2-no-light branch forces all 6 runs locked out
        let nolight = run_staged_ensemble_classified(StagedEnsembleRequest {
            stages: stages.clone(),
            options: FlightOptionsDto {
                wind_speed_surface: Some(4.0),
                wind_azimuth_deg: Some(270.0),
                ..base_opts()
            },
            sigmas: SigmasDto {
                wind_uv_sigma_mps: Some(1.5),
                hazard_branch: Some("stage2-no-light".to_string()),
                ..SigmasDto::default()
            },
            n_runs: 6,
            seed: 2026,
            version: "per-run-v2".to_string(),
        })
        .unwrap();
        assert_eq!(nolight.hazard_branch, "stage2-no-light");
        assert_eq!(nolight.locked_out_runs, 6);
        let mean_nom_apo: f64 = nom.sustainer.runs.iter().filter_map(|r| r.apogee_m).sum::<f64>() / 6.0;
        let mean_nl_apo: f64 = nolight.sustainer.runs.iter().filter_map(|r| r.apogee_m).sum::<f64>() / 6.0;
        assert!(mean_nl_apo < mean_nom_apo * 0.75, "stage2-no-light must cut apogee ({mean_nl_apo} vs {mean_nom_apo})");

        // 3. Conditional ballistic branch lands much faster than nominal recovery
        let ball = run_staged_ensemble_classified(StagedEnsembleRequest {
            stages: stages.clone(),
            options: base_opts(),
            sigmas: SigmasDto {
                hazard_branch: Some("ballistic".to_string()),
                ..SigmasDto::default()
            },
            n_runs: 3,
            seed: 7,
            version: "per-run-v2".to_string(),
        })
        .unwrap();
        assert_eq!(ball.hazard_branch, "ballistic");
        let ball_v: f64 = ball.sustainer.runs.iter().filter_map(|r| r.landing_speed_mps).sum::<f64>() / 3.0;
        assert!(ball_v > 20.0, "ballistic touchdown must be high speed (got {ball_v})");

        // 4. Unknown hazard branch fails closed
        let bad = run_staged_ensemble_classified(StagedEnsembleRequest {
            stages,
            options: base_opts(),
            sigmas: SigmasDto {
                hazard_branch: Some("magic".to_string()),
                ..SigmasDto::default()
            },
            n_runs: 2,
            seed: 1,
            version: "per-run-v2".to_string(),
        });
        assert!(bad.is_err());
    }
}
