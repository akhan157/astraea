//! arcas_aero — ARCAS production aero smoke-test CLI.
//!
//! Reads a vehicle description from a JSON file (first argument) or stdin,
//! calls the same `stability` and `aero_curves` entry-points that Tauri
//! invokes, and emits machine-readable JSON to stdout.
//!
//! ```
//!   cargo run --manifest-path crates/astraea-core/Cargo.toml --example arcas_aero -- fixture.json
//!   cargo run --manifest-path crates/astraea-core/Cargo.toml --example arcas_aero < fixture.json
//! ```
//!
//! See `docs/internal/arcas-rust-smoke.md` for the input schema and runtime smoke command.

use std::io::Read;

use astraea_core::aero::{
    aero_curves, compute_aerodynamic_curves_at_reynolds, stability, AeroCurveResult, Component,
    FinCrossSection, NoseShape, Vehicle, VehicleComponent,
};
use serde::Deserialize;
use serde_json::{json, Value};

// ---------------------------------------------------------------------------
// JSON input schema — mirrors the TS RocketVehicle camelCase conventions.
// All field names match the TS component interfaces in src/core/types.ts.
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InputVehicle {
    components: Vec<InputComponent>,
    reynolds_per_meter: Option<f64>,
    #[serde(default)]
    force_turbulent_flow: Option<bool>,
    #[serde(default)]
    surface_finish: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InputComponent {
    id: String,
    name: String,
    material_id: String,
    #[serde(rename = "type")]
    kind: String,
    // nosecone
    shape: Option<String>,
    is_hollow: Option<bool>,
    wall_thickness: Option<f64>,
    // bodytube / nosecone
    length: Option<f64>,
    base_diameter: Option<f64>,
    outer_diameter: Option<f64>,
    inner_diameter: Option<f64>,
    // transition
    fore_diameter: Option<f64>,
    aft_diameter: Option<f64>,
    // fin sets
    fin_count: Option<i32>,
    root_chord: Option<f64>,
    tip_chord: Option<f64>,
    span: Option<f64>,
    sweep_length: Option<f64>,
    thickness: Option<f64>,
    cross_section: Option<String>,
    axial_offset: Option<f64>,
    // mass component / parachute
    mass: Option<f64>,
    diameter: Option<f64>,
    cd: Option<f64>,
    // overrides
    mass_override: Option<f64>,
    cg_override: Option<f64>,
    // calibrated per-component design inputs (as the flight path passes them)
    airfoil_section: Option<String>,
    leading_edge_bevel: Option<f64>,
    trailing_edge_bevel: Option<f64>,
    leading_edge_radius: Option<f64>,
    tip_radius: Option<f64>,
    rail_guide_diameter: Option<f64>,
    rail_guide_height: Option<f64>,
}

fn parse_nose_shape(s: &str) -> Result<NoseShape, String> {
    match s {
        "conical" => Ok(NoseShape::Conical),
        "ogive" => Ok(NoseShape::Ogive),
        "parabolic" => Ok(NoseShape::Parabolic),
        "vonkarman" | "von_karman" | "vonKarman" => Ok(NoseShape::VonKarman),
        "elliptical" => Ok(NoseShape::Elliptical),
        "lvhaack" | "lv_haack" | "lvHaack" => Ok(NoseShape::LvHaack),
        "powerlaw" | "power_law" | "powerLaw" => Ok(NoseShape::PowerLaw),
        "secantogive" | "secant_ogive" | "secantOgive" => Ok(NoseShape::SecantOgive),
        other => Err(format!(
            "unknown shape '{other}' (expected: conical, ogive, parabolic, vonkarman, elliptical, lvhaack, powerlaw, secantogive)"
        )),
    }
}

fn parse_cross_section(s: &str) -> FinCrossSection {
    match s {
        "doublewedge" | "double_wedge" | "doubleWedge" => FinCrossSection::DoubleWedge,
        "airfoil" => FinCrossSection::Airfoil,
        "square" => FinCrossSection::Square,
        _ => FinCrossSection::Rounded,
    }
}

fn convert_component(ic: InputComponent) -> Result<VehicleComponent, String> {
    let id = &ic.id;
    let component = match ic.kind.as_str() {
        "nosecone" => Component::Nosecone {
            shape: parse_nose_shape(ic.shape.as_deref().unwrap_or("ogive"))?,
            length: ic.length.ok_or_else(|| format!("'{id}': nosecone missing length"))?,
            base_diameter: ic
                .base_diameter
                .ok_or_else(|| format!("'{id}': nosecone missing baseDiameter"))?,
            wall_thickness: ic.wall_thickness.unwrap_or(0.002),
            is_hollow: ic.is_hollow.unwrap_or(false),
            shape_parameter: None,
            ogive_radius_ratio: None,
            mass_override: ic.mass_override,
            cg_override: ic.cg_override,
        },
        "bodytube" => Component::BodyTube {
            length: ic.length.ok_or_else(|| format!("'{id}': bodytube missing length"))?,
            outer_diameter: ic
                .outer_diameter
                .ok_or_else(|| format!("'{id}': bodytube missing outerDiameter"))?,
            inner_diameter: ic.inner_diameter,
            mass_override: ic.mass_override,
            cg_override: ic.cg_override,
        },
        "transition" => Component::Transition {
            length: ic.length.ok_or_else(|| format!("'{id}': transition missing length"))?,
            fore_diameter: ic
                .fore_diameter
                .ok_or_else(|| format!("'{id}': transition missing foreDiameter"))?,
            aft_diameter: ic
                .aft_diameter
                .ok_or_else(|| format!("'{id}': transition missing aftDiameter"))?,
            wall_thickness: ic.wall_thickness.unwrap_or(0.002),
            is_hollow: ic.is_hollow.unwrap_or(false),
            mass_override: ic.mass_override,
            cg_override: ic.cg_override,
        },
        "trapezoidfinset" => Component::TrapezoidFin {
            fin_count: ic
                .fin_count
                .ok_or_else(|| format!("'{id}': trapezoidfinset missing finCount"))?,
            root_chord: ic
                .root_chord
                .ok_or_else(|| format!("'{id}': trapezoidfinset missing rootChord"))?,
            tip_chord: ic.tip_chord.unwrap_or(0.0),
            span: ic
                .span
                .ok_or_else(|| format!("'{id}': trapezoidfinset missing span"))?,
            sweep_length: ic.sweep_length.unwrap_or(0.0),
            thickness: ic
                .thickness
                .ok_or_else(|| format!("'{id}': trapezoidfinset missing thickness"))?,
            cross_section: parse_cross_section(
                ic.cross_section.as_deref().unwrap_or("rounded"),
            ),
            axial_offset: ic.axial_offset,
            mass_override: ic.mass_override,
            cg_override: ic.cg_override,
        },
        "ellipticalfinset" => Component::EllipticalFin {
            fin_count: ic
                .fin_count
                .ok_or_else(|| format!("'{id}': ellipticalfinset missing finCount"))?,
            root_chord: ic
                .root_chord
                .ok_or_else(|| format!("'{id}': ellipticalfinset missing rootChord"))?,
            span: ic
                .span
                .ok_or_else(|| format!("'{id}': ellipticalfinset missing span"))?,
            thickness: ic
                .thickness
                .ok_or_else(|| format!("'{id}': ellipticalfinset missing thickness"))?,
            axial_offset: ic.axial_offset,
            mass_override: ic.mass_override,
            cg_override: ic.cg_override,
        },
        "masscomponent" => Component::MassComp {
            mass: ic.mass.ok_or_else(|| format!("'{id}': masscomponent missing mass"))?,
            length: ic.length,
            axial_offset: ic.axial_offset,
        },
        "parachute" => Component::Parachute {
            mass: ic.mass.ok_or_else(|| format!("'{id}': parachute missing mass"))?,
            diameter: ic
                .diameter
                .ok_or_else(|| format!("'{id}': parachute missing diameter"))?,
            cd: ic.cd.ok_or_else(|| format!("'{id}': parachute missing cd"))?,
            axial_offset: ic.axial_offset,
        },
        other => Component::Unknown {
            kind: other.to_string(),
        },
    };
    Ok(VehicleComponent {
        id: ic.id,
        name: ic.name,
        material_id: ic.material_id,
        component,
    })
}

fn format_curves(curves: &AeroCurveResult) -> Value {
    let pts: Vec<Value> = curves
        .drag_curves
        .iter()
        .map(|d| {
            json!({
                "mach": d.mach,
                "total_cd": d.total_cd,
                "friction_cd": d.friction_cd,
                "wave_cd": d.wave_cd,
                "base_cd": d.base_cd,
                "protuberance_cd": d.protuberance_cd,
                "cp_m": d.cp,
                "static_margin_calibers": d.static_margin_calibers,
            })
        })
        .collect();
    json!({
        "subsonic_cd": curves.subsonic_cd,
        "supersonic_cd_mach2": curves.supersonic_cd_mach2,
        "max_transonic_cd": curves.max_transonic_cd,
        "mach_at_max_cd": curves.mach_at_max_cd,
        "drag_curves": pts,
    })
}

fn run(json_text: &str) -> Result<(), String> {

    let InputVehicle {
        components,
        reynolds_per_meter,
        ..
    } = serde_json::from_str(json_text).map_err(|e| format!("JSON parse error: {e}"))?;

    let vehicle = Vehicle { measured: Vec::new(),
        components: components
            .into_iter()
            .map(convert_component)
            .collect::<Result<Vec<_>, _>>()?,
        design_inputs: None,
    };

    let stab = stability(&vehicle)?;
    let (curves_off, curves_on) = if let Some(reynolds_per_meter) = reynolds_per_meter {
        (
            compute_aerodynamic_curves_at_reynolds(&vehicle, false, 41, reynolds_per_meter)?,
            compute_aerodynamic_curves_at_reynolds(&vehicle, true, 41, reynolds_per_meter)?,
        )
    } else {
        (aero_curves(&vehicle, false)?, aero_curves(&vehicle, true)?)
    };

    let contributions: Vec<Value> = stab
        .contributions
        .iter()
        .map(|c| {
            json!({
                "id": c.id,
                "name": c.name,
                "kind": c.kind,
                "mass_kg": c.mass,
                "cg_m": c.cg,
                "cp_m": c.cp,
                "cna": c.cna,
                "axial_start_m": c.axial_start,
                "axial_end_m": c.axial_end,
            })
        })
        .collect();

    let output = json!({
        "stability": {
            "total_length_m": stab.total_length,
            "max_diameter_m": stab.max_diameter,
            "reference_diameter_m": stab.reference_diameter,
            "total_mass_kg": stab.total_mass,
            "cg_m": stab.cg,
            "cp_m": stab.cp,
            "total_cna": stab.total_cna,
            "static_margin_calibers": stab.static_margin_calibers,
            "is_stable": stab.is_stable,
            "is_over_stable": stab.is_over_stable,
            "contributions": contributions,
        },
        "powered_off": format_curves(&curves_off),
        "powered_on": format_curves(&curves_on),
    });

    serde_json::to_writer_pretty(std::io::stdout().lock(), &output)
        .map_err(|e| format!("output serialization error: {e}"))?;
    println!();
    Ok(())
}

/// `--calibrated <Re per ft> <mach,mach,…> [file]`: the calibrated method (the
/// flight drag model) at each Mach, altitude bisected so the method's body
/// Reynolds number equals the tunnel's per-foot value × body length
/// (coverage-10pct criterion 3). Body base drag comes from the component breakdown;
/// in the transonic blend (no breakdown) it is interpolated between the nearest
/// points that have one.
fn run_calibrated(json_text: &str, re_per_ft: f64, machs: &[f64]) -> Result<(), String> {
    use astraea_core::calibrated::{evaluate, CpMethod, EvalOptions};
    let InputVehicle { components, force_turbulent_flow, surface_finish, .. } = serde_json::from_str(json_text).map_err(|e| format!("JSON parse error: {e}"))?;
    // TN D-4013 tripped the model (No. 120 grit near the nose and each fin LE) for turbulent flow.
    // Per-component calibrated inputs (fin section, bevels, LE/tip radius, rail guides) are
    // forwarded as the flight path forwards them; vehicles without them are unchanged.
    let mut comp_inputs = std::collections::BTreeMap::new();
    for c in &components {
        let d = astraea_core::aero::ComponentDesignInputs {
            airfoil_section: c.airfoil_section.clone(),
            leading_edge_bevel: c.leading_edge_bevel,
            trailing_edge_bevel: c.trailing_edge_bevel,
            leading_edge_radius: c.leading_edge_radius,
            tip_radius: c.tip_radius,
            rail_guide_diameter: c.rail_guide_diameter,
            rail_guide_height: c.rail_guide_height,
            ..Default::default()
        };
        if d.airfoil_section.is_some() || d.leading_edge_bevel.is_some() || d.trailing_edge_bevel.is_some() || d.leading_edge_radius.is_some() || d.tip_radius.is_some() || d.rail_guide_diameter.is_some() {
            comp_inputs.insert(c.id.clone(), d);
        }
    }
    let design_inputs = if force_turbulent_flow.is_some() || surface_finish.is_some() || !comp_inputs.is_empty() {
        Some(astraea_core::aero::VehicleDesignInputs { force_turbulent_flow, surface_finish, components: comp_inputs, ..Default::default() })
    } else { None };
    let vehicle = Vehicle { measured: Vec::new(), components: components.into_iter().map(convert_component).collect::<Result<Vec<_>, _>>()?, design_inputs };
    let design = astraea_core::aero_model::design_from_app_vehicle(&vehicle).map_err(|e| e.to_string())?;
    let target = re_per_ft * design.sustainer_length / 12.0;
    let eval = |mach: f64, alt: f64| evaluate(&design, &EvalOptions { mach, alpha_deg: 0.0, method: CpMethod::Barrowman, nozzle_exit_in: None, altitude_ft: Some(alt), site: None }).map_err(|e| e.to_string());
    // TN D-4013's CA,corr removes the pressure on the model base face only; fin
    // trailing-edge base drag stays part of the measured forebody force.
    let base_of = |p: &astraea_core::calibrated::Point| p.components.as_ref().map(|c| c.body_base);
    let mut rows = Vec::new();
    for &m in machs {
        let (mut lo, mut hi) = (-5000.0f64, 120000.0f64);
        for _ in 0..80 {
            let mid = 0.5 * (lo + hi);
            if eval(m, mid)?.reynolds > target { lo = mid; } else { hi = mid; }
        }
        let alt = 0.5 * (lo + hi);
        let p = eval(m, alt)?;
        let base = match base_of(&p) {
            Some(b) => b,
            None => {
                let (mut a, mut b) = (m, m);
                let mut ba = None; let mut bb = None;
                while ba.is_none() && a > 0.05 { a -= 0.01; ba = base_of(&eval(a, alt)?); }
                while bb.is_none() && b < 6.0 { b += 0.01; bb = base_of(&eval(b, alt)?); }
                match (ba, bb) { (Some(x), Some(y)) => x + (y - x) * (m - a) / (b - a), _ => f64::NAN }
            }
        };
        rows.push(json!({ "mach": m, "altitude_ft": alt, "reynolds": p.reynolds, "ca_power_off": p.ca_power_off, "cd_power_off": p.cd_power_off, "base": base, "ca_no_base": p.ca_power_off - base, "components": p.components.as_ref().map(|c| format!("{c:?}")), "cp_in": p.cp_in, "body_length_in": design.sustainer_length }));
    }
    serde_json::to_writer_pretty(std::io::stdout().lock(), &json!({ "calibrated": rows })).map_err(|e| e.to_string())?;
    println!();
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--calibrated") {
        let re: f64 = args.get(2).and_then(|s| s.parse().ok()).unwrap_or_else(|| { eprintln!("--calibrated <Re/ft> <machs> [file]"); std::process::exit(2) });
        let machs: Vec<f64> = args.get(3).map(|s| s.split(',').filter_map(|x| x.parse().ok()).collect()).unwrap_or_default();
        let text = match args.get(4) {
            Some(path) => std::fs::read_to_string(path).unwrap_or_else(|e| { eprintln!("error reading '{path}': {e}"); std::process::exit(1) }),
            None => { let mut b = String::new(); std::io::stdin().read_to_string(&mut b).unwrap(); b }
        };
        if let Err(e) = run_calibrated(&text, re, &machs) { eprintln!("aero error: {e}"); std::process::exit(1); }
        return;
    }
    let json_text = match std::env::args().nth(1) {
        Some(path) => std::fs::read_to_string(&path).unwrap_or_else(|e| {
            eprintln!("error reading '{path}': {e}");
            std::process::exit(1);
        }),
        None => {
            let mut buf = String::new();
            std::io::stdin()
                .read_to_string(&mut buf)
                .unwrap_or_else(|e| {
                    eprintln!("error reading stdin: {e}");
                    std::process::exit(1);
                });
            buf
        }
    };

    if let Err(e) = run(&json_text) {
        eprintln!("aero error: {e}");
        std::process::exit(1);
    }
}
