//! Adapter from the app's [`aero::Vehicle`] to the calibrated method input.
//!
//! The calibrated module keeps its own neutral [`VehicleInput`]; this file is
//! the only place the app's component model is translated. Every unsupported
//! combination refuses here with a user-facing reason. The one approximation is
//! the equivalent trapezoid for freeform and elliptical fins, which is named in
//! the run manifest and the support surface.
//!
//! Units: the app is SI (metres); the adapter passes SI through and the
//! calibrated method converts once at its boundary.

use crate::aero::{Component, ComponentDesignInputs, FinCrossSection, NoseShape, Vehicle};
use crate::fin_planform::{analyze_freeform_planform, FinPoint, FreeformPlanform};
use crate::calibrated::from_vehicle::{
    is_negligible_step_transition, is_small_non_structural_shroud,
};
use crate::calibrated::{
    design_from_vehicle, CalibratedError, ComponentInput, Design, VehicleInput,
};

/// Nose profile name used by the calibrated adapter (`from_vehicle::nose_shape`).
fn nose_shape_name(shape: NoseShape) -> &'static str {
    match shape {
        NoseShape::Conical => "conical",
        NoseShape::Ogive => "ogive",
        NoseShape::Parabolic => "parabolic",
        NoseShape::VonKarman => "vonkarman",
        NoseShape::Elliptical => "elliptical",
        NoseShape::LvHaack => "lvhaack",
        NoseShape::PowerLaw => "powerlaw",
        NoseShape::SecantOgive => "secantogive",
    }
}

/// Fin cross-section name the calibrated method derives a section family from.
///
/// The app's `airfoil` label is a real section family here: the calibrated
/// method resolves it to its Subsonic NACA section unless an explicit
/// `airfoil_section` name is supplied.
fn fin_cross_section_name(section: FinCrossSection) -> &'static str {
    match section {
        FinCrossSection::Square => "square",
        FinCrossSection::Rounded => "rounded",
        FinCrossSection::DoubleWedge => "double_wedge",
        FinCrossSection::Airfoil => "airfoil",
    }
}

/// Equivalent trapezoid of a non-trapezoidal fin planform.
///
/// The calibrated method models trapezoidal fins. A freeform or elliptical
/// fin is replaced by the trapezoid with the same **span, area, mid-chord
/// line length and isolated-fin centre of pressure** (MAC leading edge +
/// MAC/4, from the root leading edge). Span and area fix aspect ratio and
/// wetted area; with the mid-chord length they fix the Barrowman fin lift
/// slope exactly; the fin CP station is matched exactly. The chord split
/// (root vs tip) is the remaining freedom: it moves only the body-lift
/// station (0.45·root chord) and the friction Reynolds length.
///
/// With `S = cr + ct = 2A/s` and mid-chord shift `δ = m + (ct − cr)/2 =
/// σ√(l² − s²)` (σ the sign of the planform's aft shift), the trapezoid CP
/// is `x(cr) = (δ − S/2 + cr)(2S − cr)/(3S) + (S − cr(S − cr)/S)/6`. The root
/// of `x(cr) = target` in `[S/2, S]` (tip not longer than root) is taken,
/// else in `[0, S/2]`; with no root, the `cr` of smallest residual.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EquivalentTrapezoid {
    pub root_chord: f64,
    pub tip_chord: f64,
    pub span: f64,
    pub sweep_length: f64,
}

pub fn equivalent_trapezoid(p: &FreeformPlanform) -> EquivalentTrapezoid {
    let s = p.chord_sum;
    let shift_mag = (p.mid_chord_length * p.mid_chord_length - p.span * p.span).max(0.0).sqrt();
    let sign = if p.centroid_x >= p.root_chord / 2.0 { 1.0 } else { -1.0 };
    let delta = sign * shift_mag;
    let target = p.mac_lead + 0.25 * p.mac_length;
    let cp = |cr: f64| (delta - s / 2.0 + cr) * (2.0 * s - cr) / (3.0 * s) + (s - cr * (s - cr) / s) / 6.0;
    let f = |cr: f64| cp(cr) - target;
    let bisect = |mut lo: f64, mut hi: f64| -> f64 {
        let mut flo = f(lo);
        for _ in 0..200 {
            let mid = 0.5 * (lo + hi);
            let fm = f(mid);
            if (fm < 0.0) == (flo < 0.0) {
                lo = mid;
                flo = fm;
            } else {
                hi = mid;
            }
        }
        0.5 * (lo + hi)
    };
    let find = |lo: f64, hi: f64| -> Option<f64> {
        const N: usize = 400;
        // Scan from the long-root end so the most root-heavy solution wins.
        for i in (0..N).rev() {
            let x0 = lo + (hi - lo) * i as f64 / N as f64;
            let x1 = lo + (hi - lo) * (i + 1) as f64 / N as f64;
            if f(x0) == 0.0 {
                return Some(x0);
            }
            if (f(x0) < 0.0) != (f(x1) < 0.0) {
                return Some(bisect(x0, x1));
            }
        }
        None
    };
    let cr = find(s / 2.0, s).or_else(|| find(0.0, s / 2.0)).unwrap_or_else(|| {
        (0..=2000)
            .map(|i| s * i as f64 / 2000.0)
            .min_by(|a, b| f(*a).abs().partial_cmp(&f(*b).abs()).expect("finite"))
            .expect("non-empty")
    });
    let ct = s - cr;
    EquivalentTrapezoid {
        root_chord: cr,
        tip_chord: ct,
        span: p.span,
        sweep_length: delta + (cr - ct) / 2.0,
    }
}

/// Outline of an elliptical fin: semi-ellipse with the root chord as its
/// major axis, symmetric about the root mid-chord (the OpenRocket outline).
pub fn elliptical_fin_points(root_chord: f64, span: f64, samples: usize) -> Vec<FinPoint> {
    let n = samples.max(8);
    let half = root_chord / 2.0;
    let mut pts = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let th = std::f64::consts::PI * (i as f64) / (n as f64);
        // From the root leading edge (th = 0) over the tip to the trailing edge.
        let x = half * (1.0 - th.cos());
        let y = if i == 0 || i == n { 0.0 } else { span * th.sin() };
        pts.push(FinPoint { x, y });
    }
    pts
}

/// Assumption line the support surface shows for a converted fin set.
fn converted_fin_note(id: &str, kind: &str, t: &EquivalentTrapezoid) -> String {
    format!(
        "fin set '{id}' ({kind}) modelled as its equivalent trapezoid (same span, area, mid-chord \
         length and fin CP): root {:.4} m, tip {:.4} m, span {:.4} m, sweep {:.4} m",
        t.root_chord, t.tip_chord, t.span, t.sweep_length
    )
}

/// Assumption line the support surface shows for a strip-integrated freeform fin set.
fn freeform_fin_note(id: &str, p: &FreeformPlanform) -> String {
    format!(
        "fin set '{id}' (freeform) modelled via strip-integrated polygon planform \
         (root {:.4} m, tip {:.4} m, span {:.4} m, area {:.4} m²)",
        p.root_chord, p.tip_chord, p.span, p.area
    )
}

fn planform_error(id: &str, msg: String) -> CalibratedError {
    CalibratedError::Unsupported(format!("fin set '{id}': {msg}"))
}

fn trapezoid_input(
    id: String,
    fin_count: i32,
    t: &EquivalentTrapezoid,
    thickness: f64,
    cross_section: &str,
    axial_offset: Option<f64>,
    design: Option<&ComponentDesignInputs>,
) -> ComponentInput {
    ComponentInput::TrapezoidFinSet {
        id,
        fin_count: f64::from(fin_count),
        root_chord: Some(t.root_chord),
        tip_chord: Some(t.tip_chord),
        span: Some(t.span),
        sweep_length: Some(t.sweep_length),
        thickness: Some(thickness),
        cross_section: cross_section.to_string(),
        axial_offset,
        airfoil_section: design.and_then(|d| d.airfoil_section.clone()),
        leading_edge_bevel: design.and_then(|d| d.leading_edge_bevel)
            .or(if cross_section == "double_wedge" { Some(0.25 * (t.root_chord + t.tip_chord)) } else { None }),
        trailing_edge_bevel: design.and_then(|d| d.trailing_edge_bevel)
            .or(if cross_section == "double_wedge" { Some(0.25 * (t.root_chord + t.tip_chord)) } else { None }),
        leading_edge_radius: design.and_then(|d| d.leading_edge_radius),
    }
}

/// A double-wedge section needs its bevel (LE to maximum thickness): with none
/// given the method's wedge angle is unbounded and supersonic fin wave drag
/// diverges (ARCAS CD 5.5 at M 1.2). Absent inputs default to the symmetric
/// double wedge, half the mean chord (which stays strictly inside `(0, mean_chord)`
/// even for delta fins where `tip_chord == 0`), and the support surface says so.
fn double_wedge_default(section: FinCrossSection, mean_chord: f64) -> Option<f64> {
    if matches!(section, FinCrossSection::DoubleWedge) { Some(mean_chord / 2.0) } else { None }
}

/// Translate one app component, or refuse it.
fn component_input(
    vc: &crate::aero::VehicleComponent,
    design: Option<&ComponentDesignInputs>,
) -> Result<ComponentInput, CalibratedError> {
    let id = vc.id.clone();
    Ok(match &vc.component {
        Component::Nosecone {
            shape,
            length,
            base_diameter,
            shape_parameter,
            ogive_radius_ratio,
            ..
        } => ComponentInput::Nosecone {
            id,
            shape: nose_shape_name(*shape).to_string(),
            exact_shape: None,
            length: Some(*length),
            base_diameter: Some(*base_diameter),
            // R44: the declared blunt tip travels through the adapter; absent
            // stays `None`, which the method converts to a sharp tip (0 in).
            tip_radius: design.and_then(|d| d.tip_radius),
            power_law_exponent: if *shape == NoseShape::PowerLaw {
                Some(shape_parameter.unwrap_or(crate::nose_geometry::DEFAULT_POWER_LAW_EXPONENT))
            } else {
                None
            },
            ogive_radius_ratio: if *shape == NoseShape::SecantOgive {
                Some(ogive_radius_ratio.unwrap_or(crate::nose_geometry::DEFAULT_OGIVE_RADIUS_RATIO))
            } else {
                None
            },
            calibrated_location: None,
        },
        Component::BodyTube { length, outer_diameter, .. } => ComponentInput::BodyTube {
            id,
            length: Some(*length),
            outer_diameter: Some(*outer_diameter),
            rail_guide_diameter: design.and_then(|d| d.rail_guide_diameter),
            rail_guide_height: design.and_then(|d| d.rail_guide_height),
            launch_lug_diameter: design.and_then(|d| d.launch_lug_diameter),
            launch_shoe_area: design.and_then(|d| d.launch_shoe_area),
            calibrated_location: None,
        },
        Component::Transition { length, fore_diameter, aft_diameter, .. } => {
            ComponentInput::Transition {
                id,
                length: Some(*length),
                fore_diameter: Some(*fore_diameter),
                aft_diameter: Some(*aft_diameter),
                shape: design.and_then(|d| d.transition_shape.clone()),
                calibrated_location: None,
            }
        }
        Component::TrapezoidFin {
            fin_count,
            root_chord,
            tip_chord,
            span,
            sweep_length,
            thickness,
            cross_section,
            axial_offset,
            ..
        } => ComponentInput::TrapezoidFinSet {
            id,
            fin_count: f64::from(*fin_count),
            root_chord: Some(*root_chord),
            tip_chord: Some(*tip_chord),
            span: Some(*span),
            sweep_length: Some(*sweep_length),
            thickness: Some(*thickness),
            cross_section: fin_cross_section_name(*cross_section).to_string(),
            axial_offset: *axial_offset,
            airfoil_section: design.and_then(|d| d.airfoil_section.clone()),
            leading_edge_bevel: design.and_then(|d| d.leading_edge_bevel)
                .or(double_wedge_default(*cross_section, 0.5 * (*root_chord + *tip_chord))),
            trailing_edge_bevel: design.and_then(|d| d.trailing_edge_bevel)
                .or(double_wedge_default(*cross_section, 0.5 * (*root_chord + *tip_chord))),
            leading_edge_radius: design.and_then(|d| d.leading_edge_radius),
        },
        Component::EllipticalFin { fin_count, root_chord, span, thickness, axial_offset, .. } => {
            let planform = analyze_freeform_planform(&elliptical_fin_points(*root_chord, *span, 64))
                .map_err(|m| planform_error(&id, m))?;
            let t = equivalent_trapezoid(&planform);
            trapezoid_input(id, *fin_count, &t, *thickness, "square", *axial_offset, design)
        }
        Component::FreeformFin { fin_count, points, thickness, cross_section, axial_offset, .. } => {
            let planform = analyze_freeform_planform(points).map_err(|m| planform_error(&id, m))?;
            let mean_chord = planform.area / planform.span;
            ComponentInput::FreeformFinSet {
                id,
                fin_count: f64::from(*fin_count),
                points: points.clone(),
                thickness: Some(*thickness),
                cross_section: fin_cross_section_name(*cross_section).to_string(),
                axial_offset: *axial_offset,
                airfoil_section: design.and_then(|d| d.airfoil_section.clone()),
                leading_edge_bevel: design.and_then(|d| d.leading_edge_bevel)
                    .or(double_wedge_default(*cross_section, mean_chord)),
                trailing_edge_bevel: design.and_then(|d| d.trailing_edge_bevel)
                    .or(double_wedge_default(*cross_section, mean_chord)),
                leading_edge_radius: design.and_then(|d| d.leading_edge_radius),
            }
        }
        Component::MassComp { .. } | Component::Parachute { .. } => ComponentInput::Internal,
        Component::Unknown { kind } => ComponentInput::Other {
            id,
            kind: kind.clone(),
        },
    })
}

/// Build the calibrated method input from an app vehicle.
///
/// Vehicle-level inputs absent from [`Vehicle::design_inputs`] stay absent so
/// the method's documented defaults apply. Fins attach to the preceding body
/// part by the adapter's own order rules (one fin set per body).
pub fn design_from_app_vehicle(vehicle: &Vehicle) -> Result<Design, CalibratedError> {
    let inputs = vehicle.design_inputs.as_ref();
    let mut components = Vec::with_capacity(vehicle.components.len());
    for vc in &vehicle.components {
        let design = inputs.and_then(|i| i.components.get(&vc.id));
        components.push(component_input(vc, design)?);
    }
    design_from_vehicle(&VehicleInput {
        surface_finish: inputs.and_then(|i| i.surface_finish.clone()),
        force_turbulent_flow: inputs.and_then(|i| i.force_turbulent_flow),
        nozzle_exit_diameter: inputs.and_then(|i| i.nozzle_exit_diameter),
        transonic_boattail_model: inputs.and_then(|i| i.transonic_boattail_model),
        components,
    })
}

/// Pre-run support status for the calibrated provider.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AeroSupportStatus {
    /// The method models this vehicle; assumptions still apply.
    Supported,
    /// The method models part of the vehicle; a named term uses another source.
    Fallback,
    /// The method cannot model this vehicle; no result is produced.
    Refused,
}

/// What the UI shows before a run.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AeroSupport {
    pub status: AeroSupportStatus,
    /// Refusal or fallback reasons, in user-facing wording.
    pub reasons: Vec<String>,
    /// Defaults the run applies because the app vehicle carries no such input.
    /// The status surface must show these; they are not silent.
    pub assumptions: Vec<String>,
}

/// One line per fin set the adapter converted to its equivalent trapezoid.
/// Empty for a vehicle with trapezoidal fins only. The run manifest and the
/// pre-run support surface both print these, so the conversion is never silent.
pub fn fin_conversions(vehicle: &Vehicle) -> Vec<String> {
    let mut notes = Vec::new();
    let externals: Vec<usize> = vehicle
        .components
        .iter()
        .enumerate()
        .filter(|(_, vc)| !matches!(vc.component, Component::MassComp { .. } | Component::Parachute { .. }))
        .map(|(i, _)| i)
        .collect();
    let mut running_dia_m = match externals.first().map(|&i| &vehicle.components[i].component) {
        Some(Component::Nosecone { base_diameter, .. }) => *base_diameter,
        _ => 0.0,
    };
    for (pos, &gi) in externals.iter().enumerate() {
        let vc = &vehicle.components[gi];
        let has_more = pos + 1 < externals.len();
        match &vc.component {
            Component::Transition { length, fore_diameter, aft_diameter, .. } => {
                if is_negligible_step_transition(*length, *fore_diameter, *aft_diameter, running_dia_m, None, has_more) {
                    notes.push(format!(
                        "sub-cm/flat step transition '{}' (length {:.1} mm, {:.1}->{:.1} mm) smoothed into adjacent body run for calibrated drag",
                        vc.id,
                        length * 1000.0,
                        fore_diameter * 1000.0,
                        aft_diameter * 1000.0,
                    ));
                    // Preserve post-step running diameter for non-flat sub-cm steps so
                    // downstream tubes & base area never inherit the stale pre-step diameter.
                    if (*aft_diameter - *fore_diameter).abs() > 0.0005 && aft_diameter.is_finite() && *aft_diameter > 0.0 {
                        running_dia_m = *aft_diameter;
                    }
                } else if aft_diameter.is_finite() && *aft_diameter > 0.0 {
                    running_dia_m = *aft_diameter;
                }
                continue;
            }
            Component::TrapezoidFin { fin_count, span, root_chord, cross_section, .. } => {
                if is_small_non_structural_shroud(f64::from(*fin_count), Some(*span), Some(*root_chord), running_dia_m) {
                    notes.push(format!(
                        "small protuberance shroud '{}' ({}x, span {:.1} mm) omitted from calibrated fin drag (preserved in mass and stability)",
                        vc.id,
                        fin_count,
                        span * 1000.0,
                    ));
                    continue;
                }
                let given = vehicle.design_inputs.as_ref().and_then(|i| i.components.get(&vc.id))
                    .map_or(false, |d| d.leading_edge_bevel.is_some() || d.trailing_edge_bevel.is_some());
                if matches!(cross_section, FinCrossSection::DoubleWedge) && !given {
                    notes.push(format!("fin set '{}': double-wedge bevels not given, symmetric double wedge assumed (bevels at half the root chord)", vc.id));
                }
                continue;
            }
            Component::FreeformFin { fin_count, points, cross_section, .. } => {
                if let Ok(p) = analyze_freeform_planform(points) {
                    if is_small_non_structural_shroud(f64::from(*fin_count), Some(p.span), Some(p.root_chord), running_dia_m) {
                        notes.push(format!(
                            "small protuberance shroud '{}' ({}x, span {:.1} mm) omitted from calibrated fin drag (preserved in mass and stability)",
                            vc.id,
                            fin_count,
                            p.span * 1000.0,
                        ));
                        continue;
                    }
                    notes.push(freeform_fin_note(&vc.id, &p));
                }
                let given = vehicle.design_inputs.as_ref().and_then(|i| i.components.get(&vc.id))
                    .map_or(false, |d| d.leading_edge_bevel.is_some() || d.trailing_edge_bevel.is_some());
                if matches!(cross_section, FinCrossSection::DoubleWedge) && !given {
                    notes.push(format!("fin set '{}': double-wedge bevels not given, symmetric double wedge assumed (bevels at half the root chord)", vc.id));
                }
                continue;
            }
            Component::EllipticalFin { root_chord, span, .. } => {
                if let Ok(p) = analyze_freeform_planform(&elliptical_fin_points(*root_chord, *span, 64)) {
                    let t = equivalent_trapezoid(&p);
                    notes.push(converted_fin_note(&vc.id, "elliptical", &t));
                }
                continue;
            }
            _ => {}
        }
    }
    notes
}

/// Defaults the run applies because the vehicle does not record them.
///
/// Only an absent vehicle-level input produces an assumption; a recorded input
/// is an explicit choice, not a default.
fn default_assumptions(vehicle: &Vehicle) -> Vec<String> {
    let inputs = vehicle.design_inputs.as_ref();
    let mut assumptions = Vec::new();
    assumptions.extend(fin_conversions(vehicle));
    if inputs.and_then(|i| i.surface_finish.as_ref()).is_none() {
        assumptions.push("surface finish assumed smooth (zero roughness)".to_string());
    }
    if inputs.and_then(|i| i.force_turbulent_flow).is_none() {
        assumptions.push("turbulent flow not forced".to_string());
    }
    if inputs.and_then(|i| i.nozzle_exit_diameter).is_none() {
        assumptions.push(
            "nozzle exit diameter unknown; power-on drag uses the method default".to_string(),
        );
    }
    assumptions
}

/// Classify a vehicle for the calibrated provider.
///
/// `Fallback` is not produced yet: the term-level transonic switch arrives with
/// the selection surface. Until then a supported vehicle uses the build-up for
/// every term, and an unsupported one refuses.
pub fn support(vehicle: &Vehicle) -> AeroSupport {
    match design_from_app_vehicle(vehicle) {
        Ok(_) => AeroSupport {
            status: AeroSupportStatus::Supported,
            reasons: Vec::new(),
            assumptions: default_assumptions(vehicle),
        },
        Err(CalibratedError::Unsupported(message)) => AeroSupport {
            status: AeroSupportStatus::Refused,
            reasons: vec![message],
            assumptions: Vec::new(),
        },
        Err(CalibratedError::Design(message)) => AeroSupport {
            status: AeroSupportStatus::Refused,
            reasons: vec![message],
            assumptions: Vec::new(),
        },
    }
}

#[cfg(test)]
mod equivalent_trapezoid_tests {
    //! Coverage-10pct R2/R3 component check (METRICS §2): the equivalent
    //! trapezoid must reproduce the strip-integrated planform's Barrowman fin
    //! CNα within 3 % and its CP within 0.5 % of body length.
    use super::*;
    use crate::aero::{compute_freeform_fin_aero, compute_trapezoid_fin_aero};

    fn pts(v: &[(f64, f64)]) -> Vec<FinPoint> {
        v.iter().map(|&(x, y)| FinPoint { x, y }).collect()
    }

    fn check(name: &str, n: i32, outline: &[FinPoint], body_d: f64, body_len: f64) {
        let p = analyze_freeform_planform(outline).unwrap();
        let t = equivalent_trapezoid(&p);
        let a = compute_freeform_fin_aero(n, &p, 0.5, body_d, body_d);
        let b = compute_trapezoid_fin_aero(
            n, t.root_chord, t.tip_chord, t.span, t.sweep_length, 0.5, body_d, body_d,
        );
        let dcna = (b.cna / a.cna - 1.0).abs();
        let dcp = (b.cp - a.cp).abs() / body_len;
        // Preserved exactly by construction.
        let area_t = t.span * (t.root_chord + t.tip_chord) / 2.0;
        assert!((area_t / p.area - 1.0).abs() < 1e-12, "{name}: area");
        assert!(dcna <= 0.03, "{name}: CNα {:.4} vs {:.4} ({:.2} %)", b.cna, a.cna, dcna * 100.0);
        assert!(dcp <= 0.005, "{name}: CP {:.5} vs {:.5} m ({:.3} % L)", b.cp, a.cp, dcp * 100.0);
    }

    #[test]
    fn trapezoid_round_trips_exactly() {
        let o = pts(&[(0.0, 0.0), (0.05, 0.08), (0.11, 0.08), (0.15, 0.0)]);
        let t = equivalent_trapezoid(&analyze_freeform_planform(&o).unwrap());
        assert!((t.root_chord - 0.15).abs() < 1e-12 && (t.tip_chord - 0.06).abs() < 1e-12);
        assert!((t.sweep_length - 0.05).abs() < 1e-12 && (t.span - 0.08).abs() < 1e-12);
    }

    #[test]
    fn dofpro_freeform_fins() {
        // Outlines from the DOFPro ORK files (development inputs).
        check("top shot", 4, &pts(&[(0.0, 0.0), (0.0381, 0.0127), (0.0889, 0.0635), (0.1397, 0.0635), (0.1016, 0.0)]), 0.042, 0.70);
        check("adventurer", 3, &pts(&[(0.0, 0.0), (0.153162, 0.0762), (0.200025, 0.08255), (0.230188, 0.0)]), 0.054, 1.30);
        check("emerald streak", 3, &pts(&[(0.0, 0.0), (0.0463, 0.0438), (0.0694, 0.0435792), (0.0608040, 0.0079639), (0.0535, 0.0)]), 0.028, 0.55);
    }

    #[test]
    fn elliptical_fin() {
        check("elliptical", 3, &elliptical_fin_points(0.12, 0.08, 64), 0.054, 1.0);
        let p = analyze_freeform_planform(&elliptical_fin_points(0.12, 0.08, 256)).unwrap();
        let exact = std::f64::consts::PI * 0.12 * 0.08 / 4.0;
        assert!((p.area / exact - 1.0).abs() < 1e-3);
    }

    #[test]
    fn delta_fin_double_wedge_default_bevel_stays_positive_and_bounded() {
        use crate::aero::{Component, FinCrossSection, NoseShape, Vehicle, VehicleComponent};
        use crate::calibrated::drag_supersonic::fin_bevel;
        use crate::calibrated::{evaluate, Airfoil, CpMethod, EvalOptions};

        // Regression for delta fins (tip_chord == 0): root_chord / 2 equals mean_chord,
        // which used to blow up (x ~ 237) or flip negative (-4.5e15) at 1-ULP overshoot.
        for (root_chord, span, sweep_length) in [(0.12, 0.06, 0.06), (0.15, 0.08, 0.10)] {
            let v = Vehicle {
                components: vec![
                    VehicleComponent {
                        id: "nose".into(),
                        name: "Nose".into(),
                        material_id: "fiberglass".into(),
                        component: Component::Nosecone {
                            shape: NoseShape::Ogive,
                            length: 0.25,
                            base_diameter: 0.054,
                            wall_thickness: 0.002,
                            is_hollow: true,
                            mass_override: None,
                            cg_override: None,
                            shape_parameter: None,
                            ogive_radius_ratio: None,
                        },
                    },
                    VehicleComponent {
                        id: "body".into(),
                        name: "Body".into(),
                        material_id: "fiberglass".into(),
                        component: Component::BodyTube {
                            length: 0.80,
                            outer_diameter: 0.054,
                            inner_diameter: Some(0.050),
                            mass_override: None,
                            cg_override: None,
                        },
                    },
                    VehicleComponent {
                        id: "delta".into(),
                        name: "Delta".into(),
                        material_id: "fiberglass".into(),
                        component: Component::TrapezoidFin {
                            fin_count: 4,
                            root_chord,
                            tip_chord: 0.0,
                            span,
                            sweep_length,
                            thickness: 0.003,
                            cross_section: FinCrossSection::DoubleWedge,
                            axial_offset: Some(0.80 - root_chord),
                            mass_override: None,
                            cg_override: None,
                        },
                    },
                ],
                design_inputs: None,
                measured: Vec::new(),
            };
            let design = super::design_from_app_vehicle(&v).unwrap();
            for mach in [1.05, 1.5, 2.5] {
                let res = evaluate(
                    &design,
                    &EvalOptions {
                        mach,
                        method: CpMethod::Barrowman,
                        alpha_deg: 0.0,
                        nozzle_exit_in: None,
                        altitude_ft: Some(1000.0),
                        site: None,
                    },
                )
                .unwrap();
                assert!(
                    res.cd.is_finite() && res.cd > 0.1 && res.cd < 2.5,
                    "delta double_wedge root={root_chord} M={mach}: unexpected cd={}",
                    res.cd
                );
            }
        }

        // Direct fin_bevel guard: out-of-range fx1 (> mean_chord or <= 0) must stay positive.
        let over = fin_bevel(Airfoil::DoubleWedge, 2.952755905511811, 2.9527559055118115, 0.0);
        assert!(over.x.is_finite() && over.x > 0.0 && over.s < 2.952755905511811);
        let neg = fin_bevel(Airfoil::DoubleWedge, 2.0, -0.5, 0.0);
        assert!(neg.x.is_finite() && neg.x > 0.0 && neg.s > 0.0);
    }
}
