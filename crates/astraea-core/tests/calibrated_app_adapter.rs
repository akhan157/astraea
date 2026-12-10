//! App-vehicle adapter: mapping, and the refusal matrix.
//!
//! The mapping test builds the same synthetic vehicle as design 0 of
//! `fixtures/aero-oracle-parity.json` and requires the adapter's design to
//! evaluate to the TS oracle's answers. The refusal tests pin every component
//! the calibrated method does not model, with the user-facing reason.

use astraea_core::aero::{
    Component, ComponentDesignInputs, FinCrossSection, NoseShape, Vehicle, VehicleComponent,
    VehicleDesignInputs,
};
use astraea_core::aero_model::{design_from_app_vehicle, support, AeroSupportStatus};
use astraea_core::calibrated::{
    evaluate, Airfoil, CpMethod, EvalOptions, SurfaceFinish, TransonicBoattailModel,
};
use astraea_core::fin_planform::FinPoint;
use serde_json::Value;
use std::collections::BTreeMap;

fn vc(id: &str, component: Component) -> VehicleComponent {
    VehicleComponent {
        id: id.to_string(),
        name: id.to_string(),
        material_id: "unknown".to_string(),
        component,
    }
}

fn synthetic_1() -> Vehicle {
    Vehicle { measured: Vec::new(),
        components: vec![
            vc(
                "s1-nose",
                Component::Nosecone {
                    shape: NoseShape::Ogive,
                    length: 0.2,
                    base_diameter: 0.0762,
                    wall_thickness: 0.0,
                    is_hollow: true,
                    shape_parameter: None,
                    ogive_radius_ratio: None,
                    mass_override: None,
                    cg_override: None,
                },
            ),
            vc(
                "s1-body",
                Component::BodyTube {
                    length: 0.6,
                    outer_diameter: 0.0762,
                    inner_diameter: Some(0.0762),
                    mass_override: None,
                    cg_override: None,
                },
            ),
            vc(
                "s1-fins",
                Component::TrapezoidFin {
                    fin_count: 4,
                    root_chord: 0.12,
                    tip_chord: 0.05,
                    span: 0.1,
                    sweep_length: 0.08,
                    thickness: 0.006,
                    cross_section: FinCrossSection::Square,
                    axial_offset: Some(0.45),
                    mass_override: None,
                    cg_override: None,
                },
            ),
        ],
        design_inputs: None,
    }
}

fn rel(actual: f64, expected: f64) -> f64 {
    (actual - expected).abs() / expected.abs().max(1e-3)
}

#[test]
fn adapter_design_matches_the_oracle_fixture() {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/aero-oracle-parity.json")).expect("fixture");
    // Explicit Classic Rogers/RASAero parity mode matches the frozen TS oracle bit-for-bit.
    let mut vehicle = synthetic_1();
    vehicle.design_inputs = Some(VehicleDesignInputs {
        transonic_boattail_model: Some(TransonicBoattailModel::LegacyOracle),
        ..VehicleDesignInputs::default()
    });
    let design = design_from_app_vehicle(&vehicle).expect("adapter");
    assert_eq!(design.transonic_boattail_model, TransonicBoattailModel::LegacyOracle);
    // Default app adapter uses Astraea 1.1 Matrix A RANS-calibrated transonic/boattail model,
    // which stays bit-for-bit identical to the oracle for all subsonic M <= 0.80.
    let default_design = design_from_app_vehicle(&synthetic_1()).expect("default adapter");
    assert_eq!(default_design.transonic_boattail_model, TransonicBoattailModel::RansMatrixA);
    let mut compared = 0;
    for p in fixture["points"].as_array().expect("points") {
        if p["design"].as_u64() != Some(0) {
            continue;
        }
        let options = EvalOptions {
            mach: p["mach"].as_f64().unwrap(),
            alpha_deg: p["alpha"].as_f64().unwrap(),
            method: if p["method"].as_str() == Some("rogers") {
                CpMethod::Rogers
            } else {
                CpMethod::Barrowman
            },
            nozzle_exit_in: Some(0.0),
            altitude_ft: Some(0.0),
            site: None,
        };
        let got = evaluate(&design, &options).expect("evaluate");
        // Deliberate deviation (5f75634, RESULTS-R14-S14-CFD.md): square-section fin
        // pressure drag follows Niskanen above Mach 0.9, which the frozen TS oracle
        // predates. Drag on the square-fin design is excluded there; every other
        // quantity and point keeps the floating-point parity bound.
        let niskanen = p["mach"].as_f64().unwrap() > 0.9; // design 0 has square fins
        for (name, actual, expected) in [
            ("cd", if niskanen { p["cd"].as_f64().unwrap() } else { got.cd }, p["cd"].as_f64().unwrap()),
            ("cn", got.cn, p["cn"].as_f64().unwrap()),
            ("cpIn", got.cp_in, p["cpIn"].as_f64().unwrap()),
            ("reynolds", got.reynolds, p["reynolds"].as_f64().unwrap()),
        ] {
            assert!(
                rel(actual, expected) <= 1e-15,
                "{name} at M{} a{} {}: {actual} vs {expected}",
                p["mach"], p["alpha"], p["method"]
            );
        }
        if options.mach <= 0.80 {
            let got_default = evaluate(&default_design, &options).expect("evaluate default");
            assert_eq!(
                got_default.cd.to_bits(),
                got.cd.to_bits(),
                "default RANS model must match oracle bit-for-bit at M={}",
                options.mach
            );
        }
        compared += 1;
    }
    assert_eq!(compared, 72, "design 0 has 72 points (2 methods x 12 Mach x 3 alpha)");
}

#[test]
fn freeform_fins_convert_to_the_equivalent_trapezoid() {
    let mut vehicle = synthetic_1();
    vehicle.components[2] = vc(
        "s1-fins",
        Component::FreeformFin {
            fin_count: 4,
            points: vec![
                FinPoint { x: 0.0, y: 0.0 },
                FinPoint { x: 0.05, y: 0.1 },
                FinPoint { x: 0.08, y: 0.1 },
                FinPoint { x: 0.12, y: 0.0 },
            ],
            thickness: 0.006,
            cross_section: FinCrossSection::Square,
            axial_offset: Some(0.45),
            mass_override: None,
            cg_override: None,
        },
    );
    if let Err(e) = design_from_app_vehicle(&vehicle) { panic!("{e:?}"); }
    let s = support(&vehicle);
    assert_eq!(s.status, AeroSupportStatus::Supported);
    assert!(s.assumptions.iter().any(|a| a.contains("'s1-fins' (freeform)") && a.contains("equivalent trapezoid")), "{:?}", s.assumptions);
}

#[test]
fn elliptical_fins_convert_to_the_equivalent_trapezoid() {
    let mut vehicle = synthetic_1();
    vehicle.components[2] = vc(
        "s1-fins",
        Component::EllipticalFin {
            fin_count: 3,
            root_chord: 0.12,
            span: 0.1,
            thickness: 0.006,
            axial_offset: Some(0.45),
            mass_override: None,
            cg_override: None,
        },
    );
    if let Err(e) = design_from_app_vehicle(&vehicle) { panic!("{e:?}"); }
    let s = support(&vehicle);
    assert_eq!(s.status, AeroSupportStatus::Supported);
    assert!(s.assumptions.iter().any(|a| a.contains("(elliptical)") && a.contains("equivalent trapezoid")), "{:?}", s.assumptions);
}

#[test]
fn airfoil_cross_section_derives_the_subsonic_naca_section() {
    let mut vehicle = synthetic_1();
    vehicle.components[2] = vc(
        "s1-fins",
        Component::TrapezoidFin {
            fin_count: 4,
            root_chord: 0.12,
            tip_chord: 0.05,
            span: 0.1,
            sweep_length: 0.08,
            thickness: 0.006,
            cross_section: FinCrossSection::Airfoil,
            axial_offset: Some(0.45),
            mass_override: None,
            cg_override: None,
        },
    );
    let design = design_from_app_vehicle(&vehicle).expect("airfoil derives a section");
    let fin = design.chain[1].fin.as_ref().expect("fin attached");
    assert_eq!(fin.airfoil, Airfoil::SubsonicNaca);
}

#[test]
fn design_inputs_reach_the_calibrated_design() {
    let mut vehicle = synthetic_1();
    let mut components = BTreeMap::new();
    components.insert(
        "s1-body".to_string(),
        ComponentDesignInputs {
            rail_guide_diameter: Some(0.004),
            rail_guide_height: Some(0.006),
            launch_lug_diameter: Some(0.005),
            launch_shoe_area: Some(0.001),
            ..ComponentDesignInputs::default()
        },
    );
    components.insert(
        "s1-fins".to_string(),
        ComponentDesignInputs {
            airfoil_section: Some("Double Wedge".to_string()),
            leading_edge_bevel: Some(0.002),
            trailing_edge_bevel: Some(0.003),
            leading_edge_radius: Some(0.0015),
            ..ComponentDesignInputs::default()
        },
    );
    vehicle.design_inputs = Some(VehicleDesignInputs {
        surface_finish: Some("Polished".to_string()),
        force_turbulent_flow: Some(true),
        nozzle_exit_diameter: Some(0.02),
        transonic_boattail_model: None,
        components,
    });

    let design = design_from_app_vehicle(&vehicle).expect("design inputs");
    assert_eq!(design.surface, SurfaceFinish::Polished);
    assert!(design.turbulence);
    assert_eq!(design.sustainer_nozzle, 0.02 / 0.0254);

    let body = &design.chain[1];
    assert_eq!(body.rail_diameter, Some(0.004 / 0.0254));
    assert_eq!(body.rail_height, Some(0.006 / 0.0254));
    assert_eq!(body.lug_diameter, Some(0.005 / 0.0254));
    assert_eq!(body.shoe_area, Some((0.001 / 0.0254) / 0.0254));

    let fin = body.fin.as_ref().expect("fin attached");
    // The explicit section wins over the cross-section-derived default.
    assert_eq!(fin.airfoil, Airfoil::DoubleWedge);
    assert_eq!(fin.fx1, 0.002 / 0.0254);
    assert_eq!(fin.fx3, 0.003 / 0.0254);
    assert_eq!(fin.le_radius, 0.0015 / 0.0254);

    let report = support(&vehicle);
    assert_eq!(report.status, AeroSupportStatus::Supported);
    assert!(report.assumptions.is_empty(), "every input is recorded");
}

#[test]
fn support_lists_only_absent_vehicle_inputs() {
    let mut vehicle = synthetic_1();
    vehicle.design_inputs = Some(VehicleDesignInputs {
        surface_finish: Some("Smooth Paint".to_string()),
        force_turbulent_flow: None,
        nozzle_exit_diameter: Some(0.02),
        transonic_boattail_model: None,
        components: BTreeMap::new(),
    });
    let report = support(&vehicle);
    assert_eq!(report.status, AeroSupportStatus::Supported);
    assert_eq!(report.assumptions, vec!["turbulent flow not forced".to_string()]);
}

#[test]
fn support_reports_supported_with_its_assumptions() {
    let report = support(&synthetic_1());
    assert_eq!(report.status, AeroSupportStatus::Supported);
    assert!(report.reasons.is_empty());
    assert_eq!(report.assumptions.len(), 3, "surface, turbulence and nozzle");
    assert!(report.assumptions.iter().any(|a| a.contains("surface finish")));
    assert!(report.assumptions.iter().any(|a| a.contains("nozzle exit diameter")));
}

#[test]
fn support_refuses_an_unknown_component_with_the_adapter_reason() {
    let mut vehicle = synthetic_1();
    vehicle.components.push(vc("pod", Component::Unknown { kind: "pod".to_string() }));
    let report = support(&vehicle);
    assert_eq!(report.status, AeroSupportStatus::Refused);
    assert_eq!(report.reasons.len(), 1);
    assert!(report.reasons[0].contains("pod"), "{:?}", report.reasons);
}

/// Coverage-10pct R4: fins listed after a boattail attach to the fuselage
/// before it, exactly as when listed straight after the tube.
#[test]
fn fins_listed_after_the_boattail_attach_to_the_fuselage() {
    let boat = vc("s1-boat", Component::Transition {
        length: 0.05, fore_diameter: 0.0762, aft_diameter: 0.06, wall_thickness: 0.002, is_hollow: true,
        mass_override: None, cg_override: None,
    });
    let mut before = synthetic_1();
    before.components.push(boat.clone()); // nose, body, fins, boattail
    let mut after = synthetic_1();
    let fins = after.components.remove(2);
    after.components.push(boat); // nose, body, boattail, fins
    after.components.push(fins);
    let opts = EvalOptions { mach: 2.0, alpha_deg: 0.0, method: CpMethod::Barrowman, nozzle_exit_in: None, altitude_ft: None, site: None };
    let a = evaluate(&design_from_app_vehicle(&before).unwrap(), &opts).unwrap();
    let b = evaluate(&design_from_app_vehicle(&after).unwrap(), &opts).unwrap();
    assert_eq!(a.cd, b.cd);
    assert_eq!(a.cp_in, b.cp_in);
}

/// A double-wedge section without bevels takes the symmetric double wedge
/// (half-chord bevels) and says so; with none, supersonic wave drag diverged.
#[test]
fn double_wedge_without_bevels_defaults_to_half_chord_and_says_so() {
    let mut v = synthetic_1();
    if let Component::TrapezoidFin { cross_section, .. } = &mut v.components[2].component { *cross_section = FinCrossSection::DoubleWedge; }
    let s = support(&v);
    assert!(s.assumptions.iter().any(|a| a.contains("symmetric double wedge assumed")), "{:?}", s.assumptions);
    let d = design_from_app_vehicle(&v).unwrap();
    let opts = EvalOptions { mach: 1.5, alpha_deg: 0.0, method: CpMethod::Barrowman, nozzle_exit_in: None, altitude_ft: None, site: None };
    let p = evaluate(&d, &opts).unwrap();
    assert!(p.cd > 0.0 && p.cd < 2.0, "supersonic CD stays physical: {}", p.cd);
}

#[test]
fn two_stage_booster_stack_with_interstage_resolves_through_calibrated() {
    let stack = Vehicle {
        measured: Vec::new(),
        design_inputs: None,
        components: vec![
            vc("nose", Component::Nosecone {
                shape: NoseShape::Ogive, length: 0.25, base_diameter: 0.054,
                wall_thickness: 0.002, is_hollow: true, shape_parameter: None,
                ogive_radius_ratio: None, mass_override: None, cg_override: None,
            }),
            vc("sustainer-bt", Component::BodyTube {
                length: 0.60, outer_diameter: 0.054, inner_diameter: Some(0.050),
                mass_override: None, cg_override: None,
            }),
            vc("sustainer-fins", Component::TrapezoidFin {
                fin_count: 4, root_chord: 0.10, tip_chord: 0.04, span: 0.055,
                sweep_length: 0.04, thickness: 0.003, cross_section: FinCrossSection::Rounded,
                axial_offset: Some(0.48), mass_override: None, cg_override: None,
            }),
            vc("interstage", Component::Transition {
                length: 0.08, fore_diameter: 0.054, aft_diameter: 0.075,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
            vc("booster-bt", Component::BodyTube {
                length: 0.55, outer_diameter: 0.075, inner_diameter: Some(0.071),
                mass_override: None, cg_override: None,
            }),
            vc("booster-fins", Component::TrapezoidFin {
                fin_count: 4, root_chord: 0.15, tip_chord: 0.06, span: 0.085,
                sweep_length: 0.06, thickness: 0.004, cross_section: FinCrossSection::Rounded,
                axial_offset: Some(0.38), mass_override: None, cg_override: None,
            }),
            vc("booster-boat", Component::Transition {
                length: 0.06, fore_diameter: 0.075, aft_diameter: 0.060,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
        ],
    };
    let s = support(&stack);
    assert_eq!(s.status, AeroSupportStatus::Supported, "2-stage booster stack must resolve: {:?}", s.reasons);
    let design = design_from_app_vehicle(&stack).expect("2-stage stack design");
    assert_eq!(design.total_fin_sets(), 2);
    assert_eq!(design.chain.len(), 5, "nose + sustainer body + interstage expansion + booster body + boattail");

    for mach in [0.4, 0.98, 2.0] {
        let pt = evaluate(&design, &EvalOptions {
            mach, alpha_deg: 2.0, method: CpMethod::Barrowman,
            nozzle_exit_in: None, altitude_ft: Some(0.0), site: None,
        }).expect("evaluate 2-stage stack");
        assert!(pt.cd_power_off.is_finite() && pt.cd_power_off > 0.1 && pt.cd_power_off < 3.0, "M={mach} cd={}", pt.cd_power_off);
        assert!(pt.cp_in.is_finite() && pt.cp_in > 0.0 && pt.cp_in < design.sustainer_length, "M={mach} cp_in={}", pt.cp_in);
    }

    // Also verify a reducing interstage followed by a narrower body tube resolves cleanly.
    let necked = Vehicle {
        measured: Vec::new(),
        design_inputs: None,
        components: vec![
            vc("nose", Component::Nosecone {
                shape: NoseShape::Ogive, length: 0.25, base_diameter: 0.075,
                wall_thickness: 0.002, is_hollow: true, shape_parameter: None,
                ogive_radius_ratio: None, mass_override: None, cg_override: None,
            }),
            vc("upper-bt", Component::BodyTube {
                length: 0.45, outer_diameter: 0.075, inner_diameter: Some(0.071),
                mass_override: None, cg_override: None,
            }),
            vc("reducer", Component::Transition {
                length: 0.07, fore_diameter: 0.075, aft_diameter: 0.054,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
            vc("lower-bt", Component::BodyTube {
                length: 0.50, outer_diameter: 0.054, inner_diameter: Some(0.050),
                mass_override: None, cg_override: None,
            }),
            vc("lower-fins", Component::TrapezoidFin {
                fin_count: 4, root_chord: 0.12, tip_chord: 0.05, span: 0.07,
                sweep_length: 0.04, thickness: 0.003, cross_section: FinCrossSection::Rounded,
                axial_offset: Some(0.36), mass_override: None, cg_override: None,
            }),
        ],
    };
    assert_eq!(support(&necked).status, AeroSupportStatus::Supported);
    let necked_design = design_from_app_vehicle(&necked).unwrap();
    let necked_pt = evaluate(&necked_design, &EvalOptions {
        mach: 1.8, alpha_deg: 0.0, method: CpMethod::Barrowman,
        nozzle_exit_in: None, altitude_ft: Some(0.0), site: None,
    }).unwrap();
    assert!(necked_pt.cd_power_off.is_finite() && necked_pt.cd_power_off > 0.1);
}

#[test]
fn canard_naca1307_downwash_shifts_cp_conservatively_forward_and_increases_drag() {
    let base = synthetic_1();
    let canard = vc(
        "s1-canards",
        Component::TrapezoidFin {
            fin_count: 4,
            root_chord: 0.055,
            tip_chord: 0.025,
            span: 0.045,
            sweep_length: 0.020,
            thickness: 0.003,
            cross_section: FinCrossSection::Rounded,
            axial_offset: Some(0.05),
            mass_override: None,
            cg_override: None,
        },
    );
    let mut with_canards = base.clone();
    with_canards.components.insert(2, canard.clone());

    let mut reversed_order = base.clone();
    reversed_order.components.push(canard);

    // Canard-only and aft-only designs to compute naive superposition (no downwash).
    let mut canard_only = base.clone();
    canard_only.components[2] = with_canards.components[2].clone();
    let mut finless = base.clone();
    finless.components.retain(|c| c.id != "s1-fins");

    let d_canards = design_from_app_vehicle(&with_canards).expect("canard rocket resolves");
    let d_reversed = design_from_app_vehicle(&reversed_order).expect("reversed order resolves");
    let d_base = design_from_app_vehicle(&base).unwrap();
    let d_canard_only = design_from_app_vehicle(&canard_only).unwrap();
    let d_finless = design_from_app_vehicle(&finless).unwrap();

    assert_eq!(d_canards.total_fin_sets(), 2);

    for (mach, method) in [
        (0.4, CpMethod::Barrowman),
        (0.4, CpMethod::Rogers),
        (2.0, CpMethod::Barrowman),
    ] {
        let opts = EvalOptions {
            mach, alpha_deg: 0.0, method,
            nozzle_exit_in: None, altitude_ft: Some(0.0), site: None,
        };
        let p_full = evaluate(&d_canards, &opts).unwrap();
        let p_rev = evaluate(&d_reversed, &opts).unwrap();
        let p_base = evaluate(&d_base, &opts).unwrap();
        let p_can = evaluate(&d_canard_only, &opts).unwrap();
        let p_body = evaluate(&d_finless, &opts).unwrap();

        // Listing order of canards vs main fins must not change CP or CNalpha.
        assert!((p_full.cp_in - p_rev.cp_in).abs() < 1e-12, "order invariance cp M={mach}");
        assert!((p_full.cn_alpha04 - p_rev.cn_alpha04).abs() < 1e-12, "order invariance cna M={mach}");

        // Naive superposition (no downwash): CN_naive = CN_body + dCN_canard + dCN_aft.
        // At alpha=0 (or Barrowman linear slope), reconstruct naive CP from the three isolated solves.
        let opts_lin = EvalOptions { alpha_deg: 1.0, ..opts };
        let l_full = evaluate(&d_canards, &opts_lin).unwrap();
        let l_base = evaluate(&d_base, &opts_lin).unwrap();
        let l_can = evaluate(&d_canard_only, &opts_lin).unwrap();
        let l_body = evaluate(&d_finless, &opts_lin).unwrap();
        let naive_cn = l_body.cn_potential
            + (l_can.cn_potential - l_body.cn_potential)
            + (l_base.cn_potential - l_body.cn_potential);
        let naive_moment = l_body.cn_potential * p_body.cp_in
            + (l_can.cn_potential * p_can.cp_in - l_body.cn_potential * p_body.cp_in)
            + (l_base.cn_potential * p_base.cp_in - l_body.cn_potential * p_body.cp_in);
        let naive_cp = naive_moment / naive_cn;

        // NACA 1307 downwash reduces aft-fin effectiveness, strictly reducing total
        // linear CN and moving CP strictly forward (more conservative static margin).
        assert!(
            l_full.cn_potential < naive_cn,
            "M={mach} {:?}: downwash must reduce total CN_pot ({} < {})",
            method, l_full.cn_potential, naive_cn
        );
        assert!(
            p_full.cp_in < naive_cp - 0.1,
            "M={mach} {:?}: downwash must move CP strictly forward ({} in < naive {} in)",
            method, p_full.cp_in, naive_cp
        );
        // Drag across two fin sets must strictly exceed single fin set drag.
        assert!(
            p_full.cd_power_off > p_base.cd_power_off,
            "M={mach} {:?}: 2 fin sets must have higher drag ({} > {})",
            method, p_full.cd_power_off, p_base.cd_power_off
        );
    }
}

#[test]
fn small_non_body_tube_freeform_shroud_keeps_calibrated_drag_and_discloses() {
    // B10 NUSTARS-style 6" rocket with a pair of 19.5 mm freeform camera
    // housings mounted on the nosecone (before the first body tube).
    let mut v = Vehicle {
        measured: Vec::new(),
        design_inputs: None,
        components: vec![
            vc("nose", Component::Nosecone {
                shape: NoseShape::VonKarman, length: 0.762, base_diameter: 0.1524,
                wall_thickness: 0.003, is_hollow: true, shape_parameter: None,
                ogive_radius_ratio: None, mass_override: None, cg_override: None,
            }),
            vc("camera-shroud", Component::FreeformFin {
                fin_count: 2,
                points: vec![
                    FinPoint { x: 0.0, y: 0.0 },
                    FinPoint { x: 0.038, y: 0.0153 },
                    FinPoint { x: 0.0666, y: 0.0195 },
                    FinPoint { x: 0.0777, y: 0.0186 },
                    FinPoint { x: 0.0777, y: 0.0 },
                ],
                thickness: 0.0127,
                cross_section: FinCrossSection::Rounded,
                axial_offset: Some(0.68),
                mass_override: Some(0.0),
                cg_override: None,
            }),
            vc("body", Component::BodyTube {
                length: 1.8, outer_diameter: 0.1524, inner_diameter: Some(0.146),
                mass_override: None, cg_override: None,
            }),
            vc("main-fins", Component::TrapezoidFin {
                fin_count: 4, root_chord: 0.25, tip_chord: 0.10, span: 0.15,
                sweep_length: 0.12, thickness: 0.005, cross_section: FinCrossSection::Rounded,
                axial_offset: Some(1.50), mass_override: None, cg_override: None,
            }),
        ],
    };

    let s = support(&v);
    assert_eq!(s.status, AeroSupportStatus::Supported, "small shroud must not force legacy fallback: {:?}", s.reasons);
    assert!(
        s.assumptions.iter().any(|a| a.contains("camera-shroud") && a.contains("protuberance shroud")),
        "omitted shroud must be explicitly disclosed: {:?}", s.assumptions
    );
    let design = design_from_app_vehicle(&v).unwrap();
    assert_eq!(design.total_fin_sets(), 1, "only structural 4-fin set enters calibrated fin aero");
    let pt = evaluate(&design, &EvalOptions {
        mach: 0.78, alpha_deg: 0.0, method: CpMethod::Barrowman,
        nozzle_exit_in: None, altitude_ft: Some(0.0), site: None,
    }).unwrap();
    assert!(pt.cd_power_off.is_finite() && pt.cd_power_off > 0.1 && pt.cd_power_off < 1.5);

    // Fail-closed preservation: a 3-fin structural set before the body tube MUST still refuse.
    let mut three_fin_on_nose = v.clone();
    three_fin_on_nose.components[1] = vc("nose-fins", Component::TrapezoidFin {
        fin_count: 3, root_chord: 0.08, tip_chord: 0.04, span: 0.019,
        sweep_length: 0.02, thickness: 0.004, cross_section: FinCrossSection::Rounded,
        axial_offset: Some(0.68), mass_override: None, cg_override: None,
    });
    let refused_3 = support(&three_fin_on_nose);
    assert_eq!(refused_3.status, AeroSupportStatus::Refused);
    assert!(refused_3.reasons[0].contains("does not follow a body tube"), "{:?}", refused_3.reasons);

    // Fail-closed preservation: a large 2-fin surface on the body tube MUST still refuse.
    v.components.remove(1);
    v.components.push(vc("large-two-fin", Component::TrapezoidFin {
        fin_count: 2, root_chord: 0.20, tip_chord: 0.10, span: 0.09,
        sweep_length: 0.05, thickness: 0.004, cross_section: FinCrossSection::Rounded,
        axial_offset: Some(0.50), mass_override: None, cg_override: None,
    }));
    let refused_2 = support(&v);
    assert_eq!(refused_2.status, AeroSupportStatus::Refused);
    assert!(refused_2.reasons[0].contains("finCount"), "{:?}", refused_2.reasons);
}

#[test]
fn sub_cm_and_flat_step_transitions_smooth_into_body_run_and_keep_boattail() {
    // B14 EPFL Wildhorn-style airframe with three 2-5 mm radial step rings
    // plus a 69 mm terminal boattail and a flat 0-delta transition.
    let wildhorn = Vehicle {
        measured: Vec::new(),
        design_inputs: None,
        components: vec![
            vc("nose", Component::Nosecone {
                shape: NoseShape::VonKarman, length: 0.53, base_diameter: 0.1016,
                wall_thickness: 0.003, is_hollow: true, shape_parameter: None,
                ogive_radius_ratio: None, mass_override: None, cg_override: None,
            }),
            vc("upper-bt", Component::BodyTube {
                length: 1.13, outer_diameter: 0.1016, inner_diameter: Some(0.096),
                mass_override: None, cg_override: None,
            }),
            vc("step-1", Component::Transition {
                length: 0.002, fore_diameter: 0.1016, aft_diameter: 0.1050,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
            vc("mid-bt", Component::BodyTube {
                length: 0.15, outer_diameter: 0.1050, inner_diameter: Some(0.100),
                mass_override: None, cg_override: None,
            }),
            vc("flat-ring", Component::Transition {
                length: 0.015, fore_diameter: 0.1016, aft_diameter: 0.1016,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
            vc("step-2", Component::Transition {
                length: 0.002, fore_diameter: 0.1050, aft_diameter: 0.1020,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
            vc("step-3", Component::Transition {
                length: 0.005, fore_diameter: 0.1020, aft_diameter: 0.1050,
                wall_thickness: 0.002, is_hollow: true, mass_override: None, cg_override: None,
            }),
            vc("booster-bt", Component::BodyTube {
                length: 1.255, outer_diameter: 0.1050, inner_diameter: Some(0.100),
                mass_override: None, cg_override: None,
            }),
            vc("fins", Component::TrapezoidFin {
                fin_count: 4, root_chord: 0.26, tip_chord: 0.08, span: 0.11,
                sweep_length: 0.14, thickness: 0.004, cross_section: FinCrossSection::DoubleWedge,
                axial_offset: Some(0.95), mass_override: None, cg_override: None,
            }),
            vc("boattail", Component::Transition {
                length: 0.069, fore_diameter: 0.1050, aft_diameter: 0.0920,
                wall_thickness: 0.003, is_hollow: true, mass_override: None, cg_override: None,
            }),
        ],
    };

    let s = support(&wildhorn);
    assert_eq!(s.status, AeroSupportStatus::Supported, "sub-cm steps must stay calibrated: {:?}", s.reasons);
    assert!(s.assumptions.iter().any(|a| a.contains("step-1") && a.contains("smoothed")), "{:?}", s.assumptions);
    assert!(s.assumptions.iter().any(|a| a.contains("flat-ring") && a.contains("smoothed")), "{:?}", s.assumptions);

    let design = design_from_app_vehicle(&wildhorn).unwrap();
    // Nose + merged body (with all 4 step/flat rings absorbed) + real 69 mm boattail.
    assert_eq!(design.chain.len(), 3, "expected Nose + Body + Boattail chain");
    let expected_len_in = (0.53 + 1.13 + 0.002 + 0.15 + 0.015 + 0.002 + 0.005 + 1.255 + 0.069) / 0.0254;
    assert!((design.sustainer_length - expected_len_in).abs() < 1e-9);

    for mach in [0.4, 1.44] {
        let pt = evaluate(&design, &EvalOptions {
            mach, alpha_deg: 0.0, method: CpMethod::Barrowman,
            nozzle_exit_in: Some(0.062 / 0.0254), altitude_ft: Some(500.0), site: None,
        }).unwrap();
        assert!(pt.cd_power_off.is_finite() && pt.cd_power_off > 0.1 && pt.cd_power_off < 2.0, "M={mach} cd={}", pt.cd_power_off);
    }
}
