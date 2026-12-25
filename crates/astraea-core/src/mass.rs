//! Mass & center-of-gravity aggregator.
//!
//! Faithful Rust port of the TypeScript oracle `src/core/mass.ts` (which is
//! untouched — it remains the source of truth). The port mirrors the TS
//! control flow exactly, including validation *order*:
//!
//! * structural geometry validates **before** any `massOverride` branch, so an
//!   override replaces mass but never structural integrity of the axial chain;
//! * a present-but-invalid override (`NaN`/`±Inf`/nonpositive) throws rather
//!   than falling through to computed mass;
//! * absent axial offsets default to `0.0`, while a present nonfinite offset
//!   fails closed instead of hiding behind `|| 0`.
//!
//! Shape model (documented engineering approximations, same as TS):
//! conical = exact 1/3 pi r^2 l volume with 3L/4 centroid from the tip
//! (the exact solid-cone centroid, NOT the 2L/3 CP station); ogive ~ 0.57
//! volume with 0.466L centroid; parabolic = exact 1/2 paraboloid volume
//! with 2L/3 centroid; von Karman / elliptical ~ 0.55 volume, L/2 centroid.
//! Hollow parts subtract a seated cavity (base-seated for nosecones, so the
//! shell centroid moves forward of the solid value) via volume-weighted
//! remainder. Body tubes default to a 1.5 mm wall when no inner diameter
//! is given; a *present* inner diameter must be finite and nonnegative.
//!
//! Only std is used (offline-safe). All floats are `f64`, mirroring TS
//! `number` semantics (`sqrt`/`powi`/π all `f64`).

use std::collections::HashSet;
use std::f64::consts::PI;

use crate::fin_planform::{analyze_freeform_planform, FinPoint};

/// Default thin wall (m) selected when a body tube omits its inner diameter.
const DEFAULT_WALL: f64 = 0.0015;
/// Placeholder axial length (m) for point-mass-like components.
const POINT_LENGTH: f64 = 0.05;
/// Fallback reference diameter (m) when no diametral part has been seen.
const DEFAULT_REFERENCE_DIAMETER: f64 = 0.05;

/// Densities (kg/m³) mirroring `STANDARD_MATERIALS` in `src/core/types.ts`.
pub const KNOWN_MATERIALS: &[(&str, f64)] = &[
    ("cardboard", 680.0),
    ("fiberglass", 1850.0),
    ("carbonfiber", 1550.0),
    ("balsa", 160.0),
    ("plywood", 680.0),
    ("aluminum", 2700.0),
    ("pla_3dprint", 1250.0),
    ("abs_3dprint", 1040.0),
    ("petg_3dprint", 1270.0),
];

/// Look up a material density by id. `None` means "unknown material" and must
/// fail closed in [`aggregate_mass`] — never silently roll up zero mass.
pub fn material_density(material_id: &str) -> Option<f64> {
    KNOWN_MATERIALS
        .iter()
        .find(|(id, _)| *id == material_id)
        .map(|(_, d)| *d)
}

/// Nosecone profile. Mirrors `NoseconeShape` in `src/core/types.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NoseShape {
    Conical,
    Ogive,
    Parabolic,
    VonKarman,
    Elliptical,
    LvHaack,
    PowerLaw,
    SecantOgive,
}

/// One vehicle component. Field-for-field mirror of the TS component
/// interfaces, except optional numerics are `Option<f64>` (`None` = absent,
/// which selects the TS `?? default`; `Some(NaN)` fails closed like TS).
///
/// `fin_count` is `i32` because TS rejects non-integers at runtime
/// (`Number.isInteger`); the integer half of that check is enforced by the
/// type system here, the `>= 1` half is validated in the fin calculators.
///
/// [`Component::Unknown`] exists so runtime-unknown component types (outside
/// the static union, as probed by the oracle tests) fail closed with the
/// TS-equivalent `unknown component type` error instead of rolling up zero.
#[derive(Debug, Clone)]
pub enum Component {
    Nosecone {
        shape: NoseShape,
        length: f64,
        base_diameter: f64,
        wall_thickness: f64,
        is_hollow: bool,
        shape_parameter: Option<f64>,
        ogive_radius_ratio: Option<f64>,
        mass_override: Option<f64>,
        cg_override: Option<f64>,
    },
    BodyTube {
        length: f64,
        outer_diameter: f64,
        /// `None` selects the default thin wall; a present value must be
        /// finite and nonnegative (NaN/negative never silently become default).
        inner_diameter: Option<f64>,
        mass_override: Option<f64>,
        cg_override: Option<f64>,
    },
    Transition {
        length: f64,
        fore_diameter: f64,
        aft_diameter: f64,
        wall_thickness: f64,
        is_hollow: bool,
        mass_override: Option<f64>,
        cg_override: Option<f64>,
    },
    TrapezoidFin {
        fin_count: i32,
        root_chord: f64,
        tip_chord: f64,
        span: f64,
        sweep_length: f64,
        thickness: f64,
        axial_offset: Option<f64>,
        mass_override: Option<f64>,
        cg_override: Option<f64>,
    },
    /// Fin set with an arbitrary planform polygon (see `fin_planform`).
    FreeformFin {
        fin_count: i32,
        points: Vec<FinPoint>,
        thickness: f64,
        axial_offset: Option<f64>,
        mass_override: Option<f64>,
        cg_override: Option<f64>,
    },
    EllipticalFin {
        fin_count: i32,
        root_chord: f64,
        span: f64,
        thickness: f64,
        axial_offset: Option<f64>,
        mass_override: Option<f64>,
        cg_override: Option<f64>,
    },
    MassComp {
        mass: f64,
        /// `None` selects the 50&nbsp;mm placeholder (`?? 0.05` in TS).
        length: Option<f64>,
        axial_offset: Option<f64>,
    },
    Parachute {
        mass: f64,
        diameter: f64,
        cd: f64,
        axial_offset: Option<f64>,
    },
    Unknown {
        kind: String,
    },
}

/// One entry of a vehicle: identity + material reference + geometry.
#[derive(Debug, Clone)]
pub struct VehicleComponent {
    pub id: String,
    pub material_id: String,
    pub component: Component,
}

/// Minimal vehicle: an ordered component list forming the axial chain.
#[derive(Debug, Clone, Default)]
pub struct Vehicle {
    pub components: Vec<VehicleComponent>,
    /// Measured mass/CG groups (see [`crate::measured_mass`]); empty = estimates only.
    pub measured: Vec<crate::measured_mass::MeasuredMassGroup>,
}

/// Per-component mass result. Lengths in meters, mass in kg.
#[derive(Debug, Clone)]
pub struct ComponentMassResult {
    /// Principal moments at the component CG (kg m²). Transverse axes coincide in magnitude.
    pub ixx_local: f64,
    pub iyy_local: f64,
    pub izz_local: f64,
    /// Chord-weighted mean square radius of a fin, excluding thickness.
    pub fin_radius_sq: Option<f64>,
    pub id: String,
    pub mass: f64,
    pub local_cg: f64,
    pub global_cg: f64,
    pub axial_start: f64,
    pub axial_end: f64,
    pub length: f64,
}

/// Whole-vehicle rollup: total mass, CG from the nose tip, chain length.
#[derive(Debug, Clone)]
pub struct VehicleMassRollup {
    pub ixx_dry: f64,
    pub iyy_dry: f64,
    pub izz_dry: f64,
    pub total_mass: f64,
    pub cg: f64,
    pub total_length: f64,
    pub max_diameter: f64,
    pub reference_diameter: f64,
    pub components: Vec<ComponentMassResult>,
}

/// Fail-closed geometry guard: nonfinite or nonpositive structural dimensions
/// throw rather than clamping into a silently nominal mass model.
fn require_finite_positive(value: f64, what: &str) -> Result<(), String> {
    if !value.is_finite() || value <= 0.0 {
        return Err(format!(
            "vehicle geometry: {what} must be finite and positive (got {value})"
        ));
    }
    Ok(())
}

/// Axial offset that fails closed on nonfinite values: absent (`None`)
/// defaults to `0.0`, but a present nonfinite offset throws.
fn axial_offset_of(offset: Option<f64>, raw: Option<f64>, id: &str) -> Result<f64, String> {
    let v = offset.unwrap_or(0.0);
    if !v.is_finite() {
        let got = match raw {
            Some(r) => format!("{r}"),
            None => "undefined".to_string(),
        };
        return Err(format!(
            "vehicle geometry: component '{id}' axialOffset must be finite (got {got})"
        ));
    }
    Ok(v)
}
fn check_cg_override(cg_override: Option<f64>, kind: &str) -> Result<(), String> {
    if let Some(cg) = cg_override {
        if !cg.is_finite() {
            return Err(format!(
                "vehicle geometry: {kind} cgOverride must be finite (got {cg})"
            ));
        }
    }
    Ok(())
}

fn check_mass_override(mass_override: Option<f64>, kind: &str) -> Result<(), String> {
    if let Some(m) = mass_override {
        if !(m >= 0.0 && m.is_finite()) {
            return Err(format!(
                "vehicle geometry: {kind} massOverride must be finite and non-negative (got {m})"
            ));
        }
    }
    Ok(())
}

fn require_finite_non_negative(value: f64, what: &str) -> Result<(), String> {
    if !value.is_finite() || value < 0.0 {
        return Err(format!(
            "vehicle geometry: {what} must be finite and non-negative (got {value})"
        ));
    }
    Ok(())
}

struct MassCg {
    mass: f64,
    local_cg: f64,
}

#[allow(clippy::too_many_arguments)]
fn compute_nosecone_mass(
    shape: NoseShape,
    length: f64,
    base_diameter: f64,
    wall_thickness: f64,
    is_hollow: bool,
    shape_parameter: Option<f64>,
    ogive_radius_ratio: Option<f64>,
    mass_override: Option<f64>,
    cg_override: Option<f64>,
) -> Result<MassCg, String> {
    // Geometry validates BEFORE any override branch: an override replaces
    // mass, never structural integrity for the axial chain.
    require_finite_positive(length, "nosecone length")?;
    require_finite_positive(base_diameter, "nosecone baseDiameter")?;
    check_cg_override(cg_override, "nosecone")?;
    check_mass_override(mass_override, "nosecone")?;
    if shape == NoseShape::PowerLaw {
        crate::nose_geometry::resolve_power_law_exponent(shape_parameter)?;
    }
    if shape == NoseShape::SecantOgive {
        crate::nose_geometry::resolve_ogive_radius_ratio(ogive_radius_ratio)?;
    }
    if is_hollow && (!wall_thickness.is_finite() || !(wall_thickness > 0.0) || !(wall_thickness < base_diameter / 2.0)) {
        return Err(format!(
            "vehicle geometry: hollow nosecone needs 0 < wallThickness < radius (got {wall_thickness})"
        ));
    }
    if let Some(m) = mass_override {
        let cg = cg_override.unwrap_or(length * 0.55);
        return Ok(MassCg { mass: m, local_cg: cg });
    }

    let r = base_diameter / 2.0;
    let l = length;
    let (mut volume, centroid_frac) = match shape {
        NoseShape::Conical => ((1.0 / 3.0) * PI * r * r * l, 0.75),
        NoseShape::Ogive => {
            let props = crate::nose_geometry::secant_ogive_properties(l, r, 1.0);
            (props.volume, props.solid_cg_frac)
        }
        NoseShape::Parabolic => (0.5 * PI * r * r * l, 2.0 / 3.0),
        NoseShape::VonKarman => (0.5 * PI * r * r * l, 11.0 / 16.0),
        NoseShape::Elliptical => ((2.0 / 3.0) * PI * r * r * l, 5.0 / 8.0),
        NoseShape::LvHaack => {
            let (vol_frac, cg_frac) = crate::nose_geometry::lv_haack_volume_and_cg_frac();
            (vol_frac * PI * r * r * l, cg_frac)
        }
        NoseShape::PowerLaw => {
            let n = crate::nose_geometry::resolve_power_law_exponent(shape_parameter)?;
            let (vol_frac, cg_frac) = crate::nose_geometry::power_law_volume_and_cg_frac(n);
            (vol_frac * PI * r * r * l, cg_frac)
        }
        NoseShape::SecantOgive => {
            let k = crate::nose_geometry::resolve_ogive_radius_ratio(ogive_radius_ratio)?;
            let props = crate::nose_geometry::secant_ogive_properties(l, r, k);
            (props.volume, props.solid_cg_frac)
        }
    };
    let mut local_cg = centroid_frac * l;

    if is_hollow {
        // Invalid hollow walls fail closed: a nonpositive, nonfinite, or
        // through-wall thickness must never silently select solid geometry.
        if !wall_thickness.is_finite() || !(wall_thickness > 0.0) || !(wall_thickness < r) {
            return Err(format!(
                "vehicle geometry: hollow nosecone needs 0 < wallThickness < radius (got {wall_thickness} vs r={r})"
            ));
        }
        let r_inner = r - wall_thickness;
        let l_inner = l - wall_thickness;
        if !(l_inner > 0.0) {
            return Err(
                "vehicle geometry: hollow nosecone wall leaves no cavity length".to_string(),
            );
        }
        let inner_volume = volume * (r_inner / r).powi(2) * (l_inner / l);
        let cavity_cg = (l - l_inner) + centroid_frac * l_inner;
        let shell_volume = volume - inner_volume;
        if !(shell_volume > 0.0) {
            return Err(
                "vehicle geometry: hollow nosecone shell has no volume".to_string(),
            );
        }
        local_cg = (volume * local_cg - inner_volume * cavity_cg) / shell_volume;
        volume = shell_volume;
    }

    Ok(MassCg {
        mass: volume, // density applied by caller
        local_cg: cg_override.unwrap_or(local_cg),
    })
}

fn compute_bodytube_mass(
    length: f64,
    outer_diameter: f64,
    inner_diameter: Option<f64>,
    mass_override: Option<f64>,
    cg_override: Option<f64>,
) -> Result<MassCg, String> {
    require_finite_positive(length, "bodytube length")?;
    require_finite_positive(outer_diameter, "bodytube outerDiameter")?;
    check_cg_override(cg_override, "bodytube")?;
    check_mass_override(mass_override, "bodytube")?;
    let r_outer = outer_diameter / 2.0;
    // An absent inner diameter selects the default thin wall; a PRESENT one
    // must be finite and nonnegative — NaN/negative values must never
    // silently become a default wall.
    let r_inner = match inner_diameter {
        None => (r_outer - DEFAULT_WALL).max(0.0),
        Some(d) => {
            if !d.is_finite() || d < 0.0 {
                return Err(format!(
                    "vehicle geometry: bodytube innerDiameter must be finite and nonnegative (got {d})"
                ));
            }
            d / 2.0
        }
    };
    if !(r_inner < r_outer) {
        let got = match inner_diameter {
            Some(d) => format!("{d}"),
            None => "undefined".to_string(),
        };
        return Err(format!(
            "vehicle geometry: bodytube innerDiameter must leave positive wall (got {got} vs outer {outer_diameter})"
        ));
    }
    if let Some(m) = mass_override {
        return Ok(MassCg {
            mass: m,
            local_cg: cg_override.unwrap_or(length / 2.0),
        });
    }
    let cross_section = PI * (r_outer * r_outer - r_inner * r_inner);
    let _volume = cross_section * length;
    Ok(MassCg {
        // Density applied by caller via `with_density`.
        mass: _volume,
        local_cg: cg_override.unwrap_or(length / 2.0),
    })
}

fn compute_transition_mass(
    length: f64,
    fore_diameter: f64,
    aft_diameter: f64,
    wall_thickness: f64,
    is_hollow: bool,
    mass_override: Option<f64>,
    cg_override: Option<f64>,
) -> Result<MassCg, String> {
    require_finite_positive(length, "transition length")?;
    if !fore_diameter.is_finite() || fore_diameter < 0.0 {
        return Err(format!(
            "vehicle geometry: transition foreDiameter must be finite and nonnegative (got {fore_diameter})"
        ));
    }
    if !aft_diameter.is_finite() || aft_diameter < 0.0 {
        return Err(format!(
            "vehicle geometry: transition aftDiameter must be finite and nonnegative (got {aft_diameter})"
        ));
    }
    if !(fore_diameter > 0.0 || aft_diameter > 0.0) {
        return Err("vehicle geometry: transition needs a positive diameter".to_string());
    }
    check_cg_override(cg_override, "transition")?;
    check_mass_override(mass_override, "transition")?;
    if let Some(m) = mass_override {
        return Ok(MassCg {
            mass: m,
            local_cg: cg_override.unwrap_or(length / 2.0),
        });
    }
    let r1 = fore_diameter / 2.0;
    let r2 = aft_diameter / 2.0;
    let l = length;
    // Frustum solid volume.
    let solid_vol = (1.0 / 3.0) * PI * l * (r1 * r1 + r1 * r2 + r2 * r2);
    let mut volume = solid_vol;
    // Frustum CG from the fore face: l/4 for a cone tapering aft, l/2 for a
    // cylinder — datum matches the axial chain.
    let denom = r1 * r1 + r1 * r2 + r2 * r2;
    let mut local_cg = if denom > 0.0 {
        (l / 4.0) * ((r1 * r1 + 2.0 * r1 * r2 + 3.0 * r2 * r2) / denom)
    } else {
        l / 2.0
    };

    if is_hollow {
        if !wall_thickness.is_finite() || !(wall_thickness > 0.0) || !(wall_thickness < r1.max(r2)) {
            return Err(format!(
                "vehicle geometry: hollow transition needs 0 < wallThickness < max radius (got {wall_thickness})"
            ));
        }
        let ir1 = (r1 - wall_thickness).max(0.0);
        let ir2 = (r2 - wall_thickness).max(0.0);
        let inner_vol = (1.0 / 3.0) * PI * l * (ir1 * ir1 + ir1 * ir2 + ir2 * ir2);
        let shell_volume = solid_vol - inner_vol;
        if !(shell_volume > 0.0) {
            return Err("vehicle geometry: hollow transition shell has no volume".to_string());
        }
        let i_denom = ir1 * ir1 + ir1 * ir2 + ir2 * ir2;
        let cavity_cg = if i_denom > 0.0 {
            (l / 4.0) * ((ir1 * ir1 + 2.0 * ir1 * ir2 + 3.0 * ir2 * ir2) / i_denom)
        } else {
            l / 2.0
        };
        local_cg = (solid_vol * local_cg - inner_vol * cavity_cg) / shell_volume;
        volume = shell_volume;
    }

    Ok(MassCg {
        mass: volume, // density applied by caller
        local_cg: cg_override.unwrap_or(local_cg),
    })
}

fn compute_trapezoid_fin_mass(
    fin_count: i32,
    root_chord: f64,
    tip_chord: f64,
    span: f64,
    sweep_length: f64,
    thickness: f64,
    mass_override: Option<f64>,
    cg_override: Option<f64>,
) -> Result<MassCg, String> {
    // Longitudinal CG of trapezoid relative to root leading edge.
    let cr = root_chord;
    let ct = tip_chord;
    let s = sweep_length;
    require_finite_positive(cr, "fin rootChord")?;
    if !ct.is_finite() || ct < 0.0 {
        return Err(format!(
            "vehicle geometry: fin tipChord must be finite and nonnegative (got {ct})"
        ));
    }
    require_finite_positive(span, "fin span")?;
    require_finite_positive(thickness, "fin thickness")?;
    if fin_count < 1 {
        return Err(format!(
            "vehicle geometry: finCount must be a positive integer (got {fin_count})"
        ));
    }
    if !s.is_finite() || s < 0.0 {
        return Err(format!(
            "vehicle geometry: fin sweepLength must be finite and nonnegative (got {s})"
        ));
    }
    check_cg_override(cg_override, "fin")?;
    check_mass_override(mass_override, "fin")?;
    if let Some(m) = mass_override {
        return Ok(MassCg {
            mass: m,
            local_cg: cg_override.unwrap_or(root_chord / 2.0),
        });
    }
    let fin_area = 0.5 * (cr + ct) * span;
    let volume = fin_area * thickness * f64::from(fin_count);
    let denom = 3.0 * (cr + ct);
    let local_cg = if denom > 0.0 {
        (cr * cr + cr * ct + ct * ct + (cr + 2.0 * ct) * s) / denom
    } else {
        cr / 2.0
    };
    Ok(MassCg {
        mass: volume, // density applied by caller
        local_cg: cg_override.unwrap_or(local_cg),
    })
}

/// Uniform plate over the polygon: mass = area·thickness·count (density
/// applied by the caller), CG = the polygon's area centroid from the root
/// leading edge.
fn compute_freeform_fin_mass(
    fin_count: i32,
    points: &[FinPoint],
    thickness: f64,
    mass_override: Option<f64>,
    cg_override: Option<f64>,
) -> Result<MassCg, String> {
    let planform = analyze_freeform_planform(points)?;
    require_finite_positive(thickness, "fin thickness")?;
    if fin_count < 1 {
        return Err(format!(
            "vehicle geometry: finCount must be a positive integer (got {fin_count})"
        ));
    }
    check_cg_override(cg_override, "fin")?;
    check_mass_override(mass_override, "fin")?;
    if let Some(m) = mass_override {
        return Ok(MassCg {
            mass: m,
            local_cg: cg_override.unwrap_or(planform.root_chord / 2.0),
        });
    }
    let volume = planform.area * thickness * f64::from(fin_count);
    Ok(MassCg {
        mass: volume, // density applied by caller
        local_cg: cg_override.unwrap_or(planform.centroid_x),
    })
}

fn compute_elliptical_fin_mass(
    fin_count: i32,
    root_chord: f64,
    span: f64,
    thickness: f64,
    mass_override: Option<f64>,
    cg_override: Option<f64>,
) -> Result<MassCg, String> {
    // Quarter ellipse area = (pi / 4) * rootChord * span.
    require_finite_positive(root_chord, "fin rootChord")?;
    require_finite_positive(span, "fin span")?;
    require_finite_positive(thickness, "fin thickness")?;
    if fin_count < 1 {
        return Err(format!(
            "vehicle geometry: finCount must be a positive integer (got {fin_count})"
        ));
    }
    check_cg_override(cg_override, "fin")?;
    check_mass_override(mass_override, "fin")?;
    if let Some(m) = mass_override {
        return Ok(MassCg {
            mass: m,
            local_cg: cg_override.unwrap_or(root_chord / 2.0),
        });
    }
    let fin_area = (PI / 4.0) * root_chord * span;
    let volume = fin_area * thickness * f64::from(fin_count);
    let local_cg = 0.5 * root_chord;
    Ok(MassCg {
        mass: volume, // density applied by caller
        local_cg: cg_override.unwrap_or(local_cg),
    })
}

/// Apply measured mass/CG groups to the per-component records (in place).
fn apply_measured(
    groups: &[crate::measured_mass::MeasuredMassGroup],
    results: &mut [ComponentMassResult],
) -> Result<(), String> {
    if groups.is_empty() {
        return Ok(());
    }
    let ids: Vec<String> = results.iter().map(|r| r.id.clone()).collect();
    let id_refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let mut mass: Vec<f64> = results.iter().map(|r| r.mass).collect();
    let mut cg: Vec<f64> = results.iter().map(|r| r.global_cg).collect();
    let start: Vec<f64> = results.iter().map(|r| r.axial_start).collect();
    let end: Vec<f64> = results.iter().map(|r| r.axial_end).collect();
    crate::measured_mass::apply_measured_groups(groups, &id_refs, &mut mass, &mut cg, &start, &end)?;
    for (i, r) in results.iter_mut().enumerate() {
        r.mass = mass[i];
        r.global_cg = cg[i];
        r.local_cg = cg[i] - r.axial_start;
    }
    Ok(())
}

// Area-normalized second moments. For axisymmetric sets each transverse
// direction receives half the polar moment plus the axial variance.
#[derive(Clone, Copy)]
struct ShapeMoments {
    polar: f64,
    axial_variance: f64,
    fin_radius_sq: Option<f64>,
}

impl ShapeMoments {
    fn solid(polar: f64, axial_variance: f64) -> Self {
        Self {
            polar,
            axial_variance,
            fin_radius_sq: None,
        }
    }

    fn fin(radius_sq: f64, axial_variance: f64, thickness: f64) -> Self {
        Self {
            polar: radius_sq + thickness.powi(2) / 12.0,
            axial_variance,
            fin_radius_sq: Some(radius_sq),
        }
    }
}

// Integrate annular slices. Three-point Gauss is exact for linear frusta
// (including cones). Split curved profiles to resolve the tip and shoulder.
fn revolved(length: f64, panels: usize, radii: impl Fn(f64) -> (f64, f64)) -> (ShapeMoments, f64) {
    let (mut area, mut first, mut second, mut polar) = (0., 0., 0., 0.);
    let g = (3.0_f64 / 5.).sqrt();
    for i in 0..panels {
        for (node, weight) in [(-g, 5.), (0., 8.), (g, 5.)] {
            let u = (i as f64 + (node + 1.) / 2.) / panels as f64;
            let (ro, ri) = radii(u);
            let da = weight * (ro - ri) * (ro + ri);
            area += da;
            first += da * u;
            second += da * u * u;
            polar += da * (ro * ro + ri * ri) / 2.;
        }
    }
    (
        ShapeMoments::solid(
            polar / area,
            length * length * (second / area - (first / area).powi(2)),
        ),
        first / area,
    )
}

// Green's theorem evaluates the radial chord integral and axial variance
// exactly, including swept and non-convex outlines, in either winding.
fn polygon_fin(points: &[FinPoint], radius: f64, thickness: f64) -> ShapeMoments {
    let (mut twice_area, mut x, mut xx, mut rr) = (0., 0., 0., 0.);
    for (a, b) in points.iter().zip(points.iter().cycle().skip(1)) {
        let cross = a.x * b.y - b.x * a.y;
        twice_area += cross;
        x += cross * (a.x + b.x);
        xx += cross * (a.x * a.x + a.x * b.x + b.x * b.x);
        rr += cross * (a.y * a.y + a.y * b.y + b.y * b.y + 4. * radius * (a.y + b.y));
    }
    ShapeMoments::fin(
        radius * radius + rr / (6. * twice_area),
        xx / (6. * twice_area) - (x / (3. * twice_area)).powi(2),
        thickness,
    )
}

pub(crate) fn trapezoid_radius_sq(root: f64, tip: f64, span: f64, radius: f64) -> f64 {
    radius.powi(2)
        + 2. * radius * span * (root + 2. * tip) / (3. * (root + tip))
        + span.powi(2) * (root + 3. * tip) / (6. * (root + tip))
}

fn nose_profile(component: &Component) -> Result<impl Fn(f64) -> f64, String> {
    use crate::nose_geometry as nose;
    let Component::Nosecone {
        shape,
        length,
        base_diameter,
        shape_parameter,
        ogive_radius_ratio,
        ..
    } = *component
    else {
        unreachable!()
    };
    let r = base_diameter / 2.0;
    let n = if shape == NoseShape::PowerLaw {
        nose::resolve_power_law_exponent(shape_parameter)?
    } else {
        1.
    };
    let k = if shape == NoseShape::SecantOgive {
        nose::resolve_ogive_radius_ratio(ogive_radius_ratio)?
    } else {
        1.
    };
    Ok(move |u: f64| match shape {
        NoseShape::Conical => r * u,
        NoseShape::Parabolic => r * u.sqrt(),
        NoseShape::Elliptical => r * (u * (2. - u)).sqrt(),
        NoseShape::PowerLaw => nose::power_law_radius(r, n, u),
        NoseShape::LvHaack => nose::lv_haack_radius(r, u),
        NoseShape::VonKarman => {
            let theta = (1. - 2. * u).acos();
            r * ((theta - theta.sin() * theta.cos()) / PI).sqrt()
        }
        NoseShape::Ogive | NoseShape::SecantOgive => {
            nose::secant_ogive_radius(length, r, k, u * length)
        }
    })
}

// Use the structural span carrying the largest part of the root chord,
// matching the stability model even when the fins follow multiple tubes.
fn mounting_radius(
    vehicle: &Vehicle,
    parts: &[ComponentMassResult],
    fin: &ComponentMassResult,
    fallback: f64,
) -> Result<f64, String> {
    let mut radius = fallback;
    let mut best = 0.0;
    for (entry, part) in vehicle.components.iter().zip(parts) {
        let overlap = fin.axial_end.min(part.axial_end) - fin.axial_start.max(part.axial_start);
        if overlap <= best + 1e-9 * fin.length {
            continue;
        }
        let u =
            ((fin.axial_start + fin.length / 2.0 - part.axial_start) / part.length).clamp(0.0, 1.0);
        radius = match entry.component {
            Component::BodyTube { outer_diameter, .. } => outer_diameter / 2.0,
            Component::Transition {
                fore_diameter,
                aft_diameter,
                ..
            } => (fore_diameter * (1.0 - u) + aft_diameter * u) / 2.0,
            Component::Nosecone { .. } => nose_profile(&entry.component)?(u),
            _ => continue,
        };
        best = overlap;
    }
    Ok(radius)
}

fn shape_moments(
    component: &Component,
    length: f64,
    radius: f64,
    annulus: Option<(f64, f64)>,
) -> Result<ShapeMoments, String> {
    Ok(match *component {
        Component::Nosecone {
            shape,
            base_diameter,
            is_hollow,
            wall_thickness,
            ..
        } => {
            let r = base_diameter / 2.;
            let wall = if is_hollow { wall_thickness } else { 0. };
            let profile = nose_profile(component)?;
            let (mut s, centroid) = revolved(
                length,
                if shape == NoseShape::Conical { 1 } else { 32 },
                |u| (profile(u), 0.),
            );
            if is_hollow && wall < length {
                // The mass model subtracts a geometrically similar cavity
                // seated at the base. Integrate each solid on its own domain.
                let a = (r - wall) / r;
                let b = (length - wall) / length;
                let f = a * a * b;
                let shift = wall * (1. - centroid);
                s.polar *= (1. - f * a * a) / (1. - f);
                s.axial_variance =
                    s.axial_variance * (1. - f * b * b) / (1. - f) - f * (shift / (1. - f)).powi(2);
            }
            s
        }
        Component::Transition {
            fore_diameter,
            aft_diameter,
            is_hollow,
            wall_thickness,
            ..
        } => {
            let (a, b) = (fore_diameter / 2., aft_diameter / 2.);
            if is_hollow && !(wall_thickness > 0. && wall_thickness < a.max(b)) {
                return Err("vehicle geometry: invalid hollow transition wall".into());
            }
            revolved(length, 1, |u| {
                (
                    a * (1. - u) + b * u,
                    if is_hollow {
                        (a - wall_thickness).max(0.) * (1. - u) + (b - wall_thickness).max(0.) * u
                    } else {
                        0.
                    },
                )
            })
            .0
        }
        Component::BodyTube {
            outer_diameter,
            inner_diameter,
            ..
        } => {
            let ro = outer_diameter / 2.;
            let ri = inner_diameter.map_or((ro - DEFAULT_WALL).max(0.), |d| d / 2.);
            ShapeMoments::solid((ro * ro + ri * ri) / 2., length * length / 12.)
        }
        Component::TrapezoidFin {
            root_chord,
            tip_chord,
            span,
            sweep_length,
            thickness,
            ..
        } => {
            // Within-strip variance plus the variance of the swept mid-chord.
            let sum = root_chord + tip_chord;
            let mean_u = (root_chord + 2.0 * tip_chord) / (3.0 * sum);
            let var_u = (root_chord + 3.0 * tip_chord) / (6.0 * sum) - mean_u.powi(2);
            let mid_sweep = sweep_length + (tip_chord - root_chord) / 2.0;
            let axial = (root_chord.powi(2) + tip_chord.powi(2)) / 24.0 + mid_sweep.powi(2) * var_u;
            ShapeMoments::fin(
                trapezoid_radius_sq(root_chord, tip_chord, span, radius),
                axial,
                thickness,
            )
        }
        Component::FreeformFin {
            ref points,
            thickness,
            ..
        } => polygon_fin(points, radius, thickness),
        Component::EllipticalFin {
            root_chord,
            span,
            thickness,
            ..
        } => ShapeMoments::fin(
            radius * radius + 8. * radius * span / (3. * PI) + span * span / 4.,
            // Symmetric half-ellipse (semi-axis a = cr/2) has axial second moment a^2/4 = cr^2/16 about x_cg = cr/2.
            root_chord.powi(2) / 16.0,
            thickness,
        ),
        Component::MassComp { .. } | Component::Parachute { .. } => {
            let (ro, ri) = annulus.unwrap_or((radius, 0.));
            ShapeMoments::solid((ro * ro + ri * ri) / 2., length * length / 12.)
        }
        Component::Unknown { .. } => unreachable!(),
    })
}

/// Aggregate all components into an axial chain: total mass and CG.
///
/// Nosecone/bodytube/transition segments advance the chain; fin sets, mass
/// components and parachutes anchor at `lastBodyTubeStart + axialOffset`.
///
/// # Errors
///
/// Fails closed with TS-equivalent messages on: empty vehicle, duplicate
/// component ids, unknown materials, nonpositive material density, unknown
/// component types, and any invalid geometry (see module docs).
pub fn aggregate_mass(vehicle: &Vehicle) -> Result<VehicleMassRollup, String> {
    aggregate_mass_with_annuli(vehicle, |_| None)
}

/// Preserve annular geometry for imported internals carried as MassComp.
/// The callback returns outer and inner radii (m) by component ID.
pub fn aggregate_mass_with_annuli(vehicle: &Vehicle, annulus: impl Fn(&str) -> Option<(f64,f64)>) -> Result<VehicleMassRollup,String> {
    if vehicle.components.is_empty() {
        return Err(
            "vehicle geometry: vehicle has no components — mass rollup is undefined".to_string(),
        );
    }
    // Duplicate component identities fail closed: silent zero-mass
    // fallthrough is not a rollup.
    let mut seen = HashSet::new();
    for comp in &vehicle.components {
        if !seen.insert(comp.id.as_str()) {
            return Err(format!(
                "vehicle geometry: duplicate component id '{}'",
                comp.id
            ));
        }
    }

    let mut current_axial_x = 0.0;
    let mut last_body_tube_start = 0.0;
    let mut max_diameter = 0.0;
    let mut reference_diameter = DEFAULT_REFERENCE_DIAMETER;
    let mut results: Vec<ComponentMassResult> = Vec::with_capacity(vehicle.components.len());
    let mut known_ids: Vec<&str> = Vec::new();

    for entry in &vehicle.components {
        let density = match material_density(&entry.material_id) {
            Some(d) => d,
            None => {
                if known_ids.is_empty() {
                    known_ids = KNOWN_MATERIALS.iter().map(|(id, _)| *id).collect();
                }
                return Err(format!(
                    "vehicle geometry: unknown materialId '{}' (known: {})",
                    entry.material_id,
                    known_ids.join(", ")
                ));
            }
        };
        if !density.is_finite() || density <= 0.0 {
            return Err(format!(
                "vehicle geometry: material '{}' has nonpositive density",
                entry.material_id
            ));
        }

        let id = entry.id.as_str();
        let (mass, local_cg, axial_start, length) = match &entry.component {
            Component::Nosecone {
                shape,
                length,
                base_diameter,
                wall_thickness,
                is_hollow,
                shape_parameter,
                ogive_radius_ratio,
                mass_override,
                cg_override,
            } => {
                let mut res = compute_nosecone_mass(
                    *shape,
                    *length,
                    *base_diameter,
                    *wall_thickness,
                    *is_hollow,
                    *shape_parameter,
                    *ogive_radius_ratio,
                    *mass_override,
                    *cg_override,
                )?;
                if mass_override.is_none() {
                    res.mass *= density;
                }
                let axial_start = current_axial_x;
                current_axial_x += *length;
                if *base_diameter > max_diameter {
                    max_diameter = *base_diameter;
                }
                reference_diameter = *base_diameter;
                (res.mass, res.local_cg, axial_start, *length)
            }
            Component::BodyTube {
                length,
                outer_diameter,
                inner_diameter,
                mass_override,
                cg_override,
            } => {
                let mut res = compute_bodytube_mass(
                    *length,
                    *outer_diameter,
                    *inner_diameter,
                    *mass_override,
                    *cg_override,
                )?;
                if mass_override.is_none() {
                    res.mass *= density;
                }
                let axial_start = current_axial_x;
                last_body_tube_start = current_axial_x;
                current_axial_x += *length;
                if *outer_diameter > max_diameter {
                    max_diameter = *outer_diameter;
                }
                reference_diameter = *outer_diameter;
                (res.mass, res.local_cg, axial_start, *length)
            }
            Component::Transition {
                length,
                fore_diameter,
                aft_diameter,
                wall_thickness,
                is_hollow,
                mass_override,
                cg_override,
            } => {
                let mut res = compute_transition_mass(
                    *length,
                    *fore_diameter,
                    *aft_diameter,
                    *wall_thickness,
                    *is_hollow,
                    *mass_override,
                    *cg_override,
                )?;
                if mass_override.is_none() {
                    res.mass *= density;
                }
                let axial_start = current_axial_x;
                current_axial_x += *length;
                let comp_max = fore_diameter.max(*aft_diameter);
                if comp_max > max_diameter {
                    max_diameter = comp_max;
                }
                (res.mass, res.local_cg, axial_start, *length)
            }
            Component::TrapezoidFin {
                fin_count,
                root_chord,
                tip_chord,
                span,
                sweep_length,
                thickness,
                axial_offset,
                mass_override,
                cg_override,
            } => {
                let mut res = compute_trapezoid_fin_mass(
                    *fin_count,
                    *root_chord,
                    *tip_chord,
                    *span,
                    *sweep_length,
                    *thickness,
                    *mass_override,
                    *cg_override,
                )?;
                if mass_override.is_none() {
                    res.mass *= density;
                }
                let axial_start =
                    last_body_tube_start + axial_offset_of(*axial_offset, *axial_offset, id)?;
                (res.mass, res.local_cg, axial_start, *root_chord)
            }
            Component::FreeformFin {
                fin_count,
                points,
                thickness,
                axial_offset,
                mass_override,
                cg_override,
            } => {
                let mut res = compute_freeform_fin_mass(
                    *fin_count,
                    points,
                    *thickness,
                    *mass_override,
                    *cg_override,
                )?;
                if mass_override.is_none() {
                    res.mass *= density;
                }
                let axial_start =
                    last_body_tube_start + axial_offset_of(*axial_offset, *axial_offset, id)?;
                (res.mass, res.local_cg, axial_start, analyze_freeform_planform(points)?.root_chord)
            }
            Component::EllipticalFin {
                fin_count,
                root_chord,
                span,
                thickness,
                axial_offset,
                mass_override,
                cg_override,
            } => {
                let mut res = compute_elliptical_fin_mass(
                    *fin_count,
                    *root_chord,
                    *span,
                    *thickness,
                    *mass_override,
                    *cg_override,
                )?;
                if mass_override.is_none() {
                    res.mass *= density;
                }
                let axial_start =
                    last_body_tube_start + axial_offset_of(*axial_offset, *axial_offset, id)?;
                (res.mass, res.local_cg, axial_start, *root_chord)
            }
            Component::MassComp {
                mass,
                length,
                axial_offset,
            } => {
                require_finite_non_negative(*mass, &format!("masscomponent '{id}' mass"))?;
                let comp_length = length.unwrap_or(POINT_LENGTH);
                require_finite_positive(
                    comp_length,
                    &format!("masscomponent '{id}' length"),
                )?;
                let axial_start =
                    last_body_tube_start + axial_offset_of(*axial_offset, *axial_offset, id)?;
                (*mass, comp_length / 2.0, axial_start, comp_length)
            }
            Component::Parachute {
                mass,
                diameter,
                cd,
                axial_offset,
            } => {
                require_finite_non_negative(*mass, &format!("parachute '{id}' mass"))?;
                require_finite_positive(*diameter, &format!("parachute '{id}' diameter"))?;
                require_finite_positive(*cd, &format!("parachute '{id}' cd"))?;
                let axial_start =
                    last_body_tube_start + axial_offset_of(*axial_offset, *axial_offset, id)?;
                (*mass, POINT_LENGTH / 2.0, axial_start, POINT_LENGTH)
            }
            Component::Unknown { kind } => {
                return Err(format!(
                    "vehicle geometry: unknown component type '{kind}' (id '{id}')"
                ));
            }
        };

        results.push(ComponentMassResult {
            ixx_local: 0.0,
            iyy_local: 0.0,
            izz_local: 0.0,
            fin_radius_sq: None,
            id: entry.id.clone(),
            mass,
            local_cg,
            global_cg: axial_start + local_cg,
            axial_start,
            axial_end: axial_start + length,
            length,
        });
    }

    apply_measured(&vehicle.measured, &mut results)?;
    let total_mass: f64 = results.iter().map(|r| r.mass).sum();
    let total_moment: f64 = results.iter().map(|r| r.mass * r.global_cg).sum();
    // Every component mass is validated positive above: a nonpositive total
    // is unreachable through valid inputs, and falls closed instead of
    // halving the vehicle length as a nominal CG.
    if !(total_mass > 0.0) {
        return Err("vehicle geometry: total mass must be positive".to_string());
    }
    let cg = total_moment / total_mass;
    let (mut ixx_dry, mut iyy_dry) = (0.0, 0.0);
    for (index, entry) in vehicle.components.iter().enumerate() {
        let mut radius = reference_diameter / 2.0;
        if matches!(entry.component,
            Component::TrapezoidFin { .. } | Component::FreeformFin { .. } | Component::EllipticalFin { .. }
        ) {
            radius = mounting_radius(vehicle, &results, &results[index], radius)?;
        }
        let part = &mut results[index];
        let ring = if matches!(entry.component, Component::MassComp { .. }) {
            annulus(&entry.id)
        } else {
            None
        };
        let shape = shape_moments(&entry.component, part.length, radius, ring)?;
        if !(shape.polar > 0.0 && shape.axial_variance >= 0.0) {
            return Err(format!("vehicle geometry: invalid moments for '{}'", entry.id));
        }
        // Scale the geometric moments only after measured mass and CG overrides.
        part.fin_radius_sq = shape.fin_radius_sq;
        part.ixx_local = part.mass * shape.polar;
        part.iyy_local = part.mass * (shape.axial_variance + shape.polar / 2.0);
        part.izz_local = part.iyy_local;
        ixx_dry += part.ixx_local;
        iyy_dry += part.iyy_local + part.mass * (part.global_cg - cg).powi(2);
    }
    require_finite_positive(ixx_dry, "dry roll inertia")?;
    require_finite_positive(iyy_dry, "dry transverse inertia")?;
    Ok(VehicleMassRollup {
        ixx_dry,
        iyy_dry,
        izz_dry: iyy_dry,
        total_mass,
        cg,
        total_length: current_axial_x,
        max_diameter: if max_diameter != 0.0 {
            max_diameter
        } else {
            reference_diameter
        },
        reference_diameter: if reference_diameter != 0.0 {
            reference_diameter
        } else {
            DEFAULT_REFERENCE_DIAMETER
        },
        components: results,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const REL: f64 = 1e-9;

    fn assert_rel(got: f64, want: f64) {
        let denom = want.abs().max(1e-300);
        let rel = ((got - want) / denom).abs();
        assert!(
            rel <= REL,
            "got {} want {} (rel err {} > {})", got, want, rel, REL
        );
    }

    fn nosecone(over: Option<(Option<f64>, Option<f64>, bool, NoseShape)>) -> VehicleComponent {
        let (mass_override, cg_override, is_hollow, shape) =
            over.unwrap_or((None, None, false, NoseShape::Conical));
        VehicleComponent {
            id: "nc".to_string(),
            material_id: "pla_3dprint".to_string(),
            component: Component::Nosecone {
                shape,
                length: 0.2,
                base_diameter: 0.05,
                wall_thickness: 0.002,
                is_hollow,
                shape_parameter: None,
                ogive_radius_ratio: None,
                mass_override,
                cg_override,
            },
        }
    }

    fn base_vehicle() -> Vehicle {
        Vehicle { measured: Vec::new(),
            components: vec![
                VehicleComponent {
                    id: "nc".to_string(),
                    material_id: "pla_3dprint".to_string(),
                    component: Component::Nosecone {
                        shape: NoseShape::Conical,
                        length: 0.2,
                        base_diameter: 0.05,
                        wall_thickness: 0.002,
                        is_hollow: true,
                        shape_parameter: None,
                        ogive_radius_ratio: None,
                        mass_override: None,
                        cg_override: None,
                    },
                },
                VehicleComponent {
                    id: "bt".to_string(),
                    material_id: "cardboard".to_string(),
                    component: Component::BodyTube {
                        length: 0.8,
                        outer_diameter: 0.05,
                        inner_diameter: Some(0.047),
                        mass_override: None,
                        cg_override: None,
                    },
                },
            ],
        }
    }

    fn single(component: Component, id: &str, material: &str) -> Vehicle {
        Vehicle { measured: Vec::new(),
            components: vec![VehicleComponent {
                id: id.to_string(),
                material_id: material.to_string(),
                component,
            }],
        }
    }

    #[test]
    fn elliptical_strip_integral_and_freeform_sweep_match_closed_forms() {
        let ellipse = Component::EllipticalFin {
            fin_count: 4, root_chord: 0.12, span: 0.08, thickness: 0.002,
            axial_offset: None, mass_override: None, cg_override: None,
        };
        let s = shape_moments(&ellipse, 0.12, 0.04, None).unwrap();
        // RocketPy EllipticalFins roll_geometrical_constant.
        let (r, b, c) = (0.04, 0.08, 0.12);
        let integral = c * b * (3.0 * PI * b * b + 32.0 * r * b + 12.0 * PI * r * r) / 48.0;
        assert_rel(s.fin_radius_sq.unwrap() * PI * c * b / 4.0, integral);
        assert_rel(s.axial_variance, c * c / 16.0);

        let polygon = polygon_fin(&[
            FinPoint { x: 0.0, y: 0.0 }, FinPoint { x: 0.12, y: 0.0 },
            FinPoint { x: 0.11, y: 0.08 }, FinPoint { x: 0.05, y: 0.08 },
        ], r, 0.002);
        let trap = Component::TrapezoidFin {
            fin_count: 4, root_chord: c, tip_chord: 0.06, span: b, sweep_length: 0.05,
            thickness: 0.002, axial_offset: None, mass_override: None, cg_override: None,
        };
        let expected = shape_moments(&trap, c, r, None).unwrap();
        assert_rel(polygon.polar, expected.polar);
        assert_rel(polygon.axial_variance, expected.axial_variance);
    }

    #[test]
    fn dry_tensor_matches_cone_tube_and_two_body_parallel_axis() {
        let mut vehicle = base_vehicle();
        vehicle.components[0] = nosecone(None);
        let rollup = aggregate_mass(&vehicle).unwrap();
        let (nose, tube) = (&rollup.components[0], &rollup.components[1]);
        let r2 = 0.025_f64.powi(2);
        let nr = 0.3 * nose.mass * r2;
        let np = nr / 2.0 + 3.0 * nose.mass * 0.2_f64.powi(2) / 80.0;
        let tr = tube.mass * (r2 + 0.0235_f64.powi(2)) / 2.0;
        let tp = tr / 2.0 + tube.mass * 0.8_f64.powi(2) / 12.0;
        assert_rel(nose.ixx_local, nr);
        assert_rel(nose.iyy_local, np);
        assert_rel(tube.ixx_local, tr);
        assert_rel(tube.iyy_local, tp);
        assert_rel(rollup.ixx_dry, nr + tr);
        let reduced_mass = nose.mass * tube.mass / rollup.total_mass;
        assert_rel(rollup.iyy_dry, np + tp + reduced_mass * 0.45_f64.powi(2));
        assert_eq!(rollup.iyy_dry, rollup.izz_dry);
    }

    #[test]
    fn hollow_cone_and_measured_group_keep_central_moments() {
        let mut vehicle = base_vehicle();
        let base = aggregate_mass(&vehicle).unwrap();
        let cone = &base.components[0];
        let solid = |r: f64, l: f64| {
            let mass = 1250.0 * PI * r * r * l / 3.0;
            let roll = 0.3 * mass * r * r;
            (
                roll,
                roll / 2.0 + mass * (3.0 * l * l / 80.0 + (0.2 - l / 4.0 - cone.global_cg).powi(2)),
            )
        };
        let (outer_r, outer_p) = solid(0.025, 0.2);
        let (inner_r, inner_p) = solid(0.023, 0.198);
        assert_rel(cone.ixx_local, outer_r - inner_r);
        assert_rel(cone.iyy_local, outer_p - inner_p);
        vehicle
            .measured
            .push(crate::measured_mass::MeasuredMassGroup {
                mass: Some(0.6 * base.total_mass),
                cg_from_front: Some(0.5),
                ..Default::default()
            });
        let adjusted = aggregate_mass(&vehicle).unwrap();
        assert_rel(adjusted.cg, 0.5);
        assert_rel(adjusted.ixx_dry, 0.6 * base.ixx_dry);
        assert_rel(adjusted.iyy_dry, 0.6 * base.iyy_dry);
    }

    #[test]
    fn fin_set_includes_radial_and_axial_offsets() {
        let mut vehicle = base_vehicle();
        let bare = aggregate_mass(&vehicle).unwrap();
        vehicle.components.push(VehicleComponent {
            id: "fins".into(),
            material_id: "balsa".into(),
            component: Component::TrapezoidFin {
                fin_count: 4,
                root_chord: 0.1,
                tip_chord: 0.1,
                span: 0.06,
                sweep_length: 0.0,
                thickness: 0.002,
                axial_offset: Some(0.7),
                mass_override: None,
                cg_override: None,
            },
        });
        let with = aggregate_mass(&vehicle).unwrap();
        let m = 4.0 * 160.0 * 0.1 * 0.06 * 0.002;
        let rr = 0.055_f64.powi(2) + 0.06_f64.powi(2) / 12.0;
        let roll = m * (rr + 0.002_f64.powi(2) / 12.0);
        assert_rel(with.components[2].fin_radius_sq.unwrap(), rr);
        assert_rel(with.ixx_dry, bare.ixx_dry + roll);
        assert_rel(
            with.iyy_dry,
            bare.iyy_dry
                + roll / 2.0
                + m * 0.1_f64.powi(2) / 12.0
                + m * bare.total_mass / with.total_mass * (0.95 - bare.cg).powi(2),
        );
    }

    #[test]
    fn frustum_annulus_and_internal_ring_agree_with_tube() {
        let ring = single(
            Component::MassComp {
                mass: 0.2,
                length: Some(0.1),
                axial_offset: None,
            },
            "ring",
            "plywood",
        );
        let ring = aggregate_mass_with_annuli(&ring, |_| Some((0.03, 0.02))).unwrap();
        let transition = single(
            Component::Transition {
                length: 0.1,
                fore_diameter: 0.06,
                aft_diameter: 0.06,
                wall_thickness: 0.01,
                is_hollow: true,
                mass_override: Some(0.2),
                cg_override: None,
            },
            "t",
            "plywood",
        );
        let transition = aggregate_mass(&transition).unwrap();
        assert_rel(ring.ixx_dry, 0.00013);
        assert_rel(transition.ixx_dry, ring.ixx_dry);
        assert_rel(transition.iyy_dry, ring.iyy_dry);
    }

    #[test]
    fn solid_cone_centroid_at_three_quarters_not_two_thirds() {
        // Oracle anchor: node-computed solid conical nosecone, L=0.2 D=0.05 PLA.
        let rollup = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![nosecone(None)],
        })
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.1636246173744684);
        assert_rel(rollup.components[0].local_cg, 0.75 * 0.2);
    }

    #[test]
    fn hollow_shell_lighter_with_forward_centroid() {
        let solid = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![nosecone(None)],
        })
        .unwrap();
        let hollow = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![nosecone(Some((None, None, true, NoseShape::Conical)))],
        })
        .unwrap();
        assert_rel(hollow.components[0].mass, 0.026517659990175885);
        assert_rel(hollow.components[0].local_cg, 0.14741479909171692);
        assert!(hollow.components[0].mass < solid.components[0].mass);
        assert!(hollow.components[0].local_cg < solid.components[0].local_cg);
        assert!(hollow.components[0].local_cg > 0.0);
        assert!(hollow.components[0].local_cg < 0.2);
    }

    #[test]
    fn other_profiles_match_oracle_volumes_and_centroids() {
        for (shape, mass, cg) in [
            // Exact solid-of-revolution volumes and centroids (no Barrowman-CP proxy):
            (NoseShape::Ogive, 0.26296510861790806, 0.13729094496056785),
            (NoseShape::Parabolic, 0.24543692606170264, (2.0 / 3.0) * 0.2),
            (NoseShape::VonKarman, 0.24543692606170264, (11.0 / 16.0) * 0.2),
            (NoseShape::Elliptical, 0.3272492347489368, (5.0 / 8.0) * 0.2),
        ] {
            let rollup = aggregate_mass(&Vehicle { measured: Vec::new(),
                components: vec![nosecone(Some((None, None, false, shape)))],
            })
            .unwrap();
            assert_rel(rollup.components[0].mass, mass);
            assert_rel(rollup.components[0].local_cg, cg);
        }
    }

    #[test]
    fn hollow_bodytube_matches_oracle() {
        let rollup = aggregate_mass(&single(
            Component::BodyTube {
                length: 0.8,
                outer_diameter: 0.05,
                inner_diameter: Some(0.047),
                mass_override: None,
                cg_override: None,
            },
            "bt",
            "cardboard",
        ))
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.12433167085846987);
        assert_rel(rollup.components[0].local_cg, 0.4);
    }

    #[test]
    fn absent_inner_diameter_selects_default_wall() {
        // Oracle anchor: L=0.5, outer=0.05, cardboard, wall defaults to 1.5mm.
        let rollup = aggregate_mass(&single(
            Component::BodyTube {
                length: 0.5,
                outer_diameter: 0.05,
                inner_diameter: None,
                mass_override: None,
                cg_override: None,
            },
            "bt",
            "cardboard",
        ))
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.07770729428654366);
        assert_rel(rollup.components[0].local_cg, 0.25);
    }

    #[test]
    fn frustum_transition_matches_oracle() {
        let rollup = aggregate_mass(&single(
            Component::Transition {
                length: 0.1,
                fore_diameter: 0.05,
                aft_diameter: 0.03,
                wall_thickness: 0.002,
                is_hollow: false,
                mass_override: None,
                cg_override: None,
            },
            "tr",
            "cardboard",
        ))
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.08723155601467658);
        assert_rel(rollup.components[0].local_cg, 0.04183673469387756);
    }

    #[test]
    fn hollow_transition_subtracts_shell() {
        let rollup = aggregate_mass(&single(
            Component::Transition {
                length: 0.1,
                fore_diameter: 0.05,
                aft_diameter: 0.03,
                wall_thickness: 0.002,
                is_hollow: true,
                mass_override: None,
                cg_override: None,
            },
            "tr",
            "cardboard",
        ))
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.01623575083375204);
        assert_rel(rollup.components[0].local_cg, 0.04561403508771935);
    }

    #[test]
    fn trapezoid_fin_matches_oracle() {
        let rollup = aggregate_mass(&single(
            Component::TrapezoidFin {
                fin_count: 3,
                root_chord: 0.07,
                tip_chord: 0.028,
                span: 0.051,
                sweep_length: 0.038,
                thickness: 0.002,
                axial_offset: Some(0.2),
                mass_override: None,
                cg_override: None,
            },
            "f",
            "balsa",
        ))
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.0023990400000000003);
        assert_rel(rollup.components[0].local_cg, 0.04228571428571429);
    }

    #[test]
    fn elliptical_fin_matches_oracle() {
        let rollup = aggregate_mass(&single(
            Component::EllipticalFin {
                fin_count: 3,
                root_chord: 0.07,
                span: 0.051,
                thickness: 0.002,
                axial_offset: Some(0.2),
                mass_override: None,
                cg_override: None,
            },
            "f",
            "balsa",
        ))
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.002691716585595735);
        assert_rel(rollup.components[0].local_cg, 0.035);
    }

    #[test]
    fn full_vehicle_rollup_matches_oracle() {
        // Oracle anchor: hollow conical nose + hollow bodytube.
        let rollup = aggregate_mass(&base_vehicle()).unwrap();
        assert_rel(rollup.total_length, 1.0);
        assert_rel(rollup.max_diameter, 0.05);
        assert_rel(rollup.total_mass, 0.15084933084864577);
        assert_rel(rollup.cg, 0.5204404792069448);
        assert!(rollup.total_mass > 0.05);
        assert!(rollup.cg > 0.2 && rollup.cg < 1.0);
    }

    #[test]
    fn fins_anchor_at_last_body_tube_start_plus_offset() {
        let mut vehicle = base_vehicle();
        vehicle.components.push(VehicleComponent {
            id: "f".to_string(),
            material_id: "balsa".to_string(),
            component: Component::TrapezoidFin {
                fin_count: 3,
                root_chord: 0.07,
                tip_chord: 0.028,
                span: 0.051,
                sweep_length: 0.038,
                thickness: 0.002,
                axial_offset: Some(0.5),
                mass_override: None,
                cg_override: None,
            },
        });
        let rollup = aggregate_mass(&vehicle).unwrap();
        let fin = rollup.components.iter().find(|c| c.id == "f").unwrap();
        // Last body tube starts at x=0.2; offset 0.5 -> axial start 0.7.
        assert_rel(fin.axial_start, 0.7);
        assert_rel(fin.global_cg, 0.7 + 0.04228571428571429);
        // Chain length is unchanged by anchored components.
        assert_rel(rollup.total_length, 1.0);
    }

    #[test]
    fn mass_override_replaces_mass_and_shifts_cg_forward() {
        let mut overridden = base_vehicle();
        if let Component::Nosecone { mass_override, .. } =
            &mut overridden.components[0].component
        {
            *mass_override = Some(0.5);
        } else {
            panic!("expected nosecone");
        }
        let rollup = aggregate_mass(&overridden).unwrap();
        let nc = rollup.components.iter().find(|c| c.id == "nc").unwrap();
        assert_rel(nc.mass, 0.5);
        let original = aggregate_mass(&base_vehicle()).unwrap();
        assert!(rollup.cg < original.cg);
    }

    #[test]
    fn override_branches_honor_cg_override() {
        let rollup = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![nosecone(Some((Some(0.5), Some(0.07), false, NoseShape::Conical)))],
        })
        .unwrap();
        assert_rel(rollup.components[0].mass, 0.5);
        assert_rel(rollup.components[0].local_cg, 0.07);
    }

    #[test]
    fn rejects_nonpositive_and_nonfinite_dimensions() {
        // Zero nosecone length.
        let mut bad = Vehicle { measured: Vec::new(),
            components: vec![nosecone(None)],
        };
        if let Component::Nosecone { length, .. } = &mut bad.components[0].component {
            *length = 0.0;
        }
        assert!(aggregate_mass(&bad).unwrap_err().contains("finite and positive"));

        // Negative base diameter.
        let mut bad = Vehicle { measured: Vec::new(),
            components: vec![nosecone(None)],
        };
        if let Component::Nosecone { base_diameter, .. } = &mut bad.components[0].component {
            *base_diameter = -0.01;
        }
        assert!(aggregate_mass(&bad).unwrap_err().contains("finite and positive"));

        // Negative hollow wall.
        let mut bad = Vehicle { measured: Vec::new(),
            components: vec![nosecone(Some((None, None, true, NoseShape::Conical)))],
        };
        if let Component::Nosecone { wall_thickness, .. } = &mut bad.components[0].component {
            *wall_thickness = -0.001;
        }
        assert!(aggregate_mass(&bad).unwrap_err().contains("wallThickness"));

        // Through-wall hollow wall (0.05 > r=0.025).
        let mut bad = Vehicle { measured: Vec::new(),
            components: vec![nosecone(Some((None, None, true, NoseShape::Conical)))],
        };
        if let Component::Nosecone { wall_thickness, .. } = &mut bad.components[0].component {
            *wall_thickness = 0.05;
        }
        assert!(aggregate_mass(&bad).unwrap_err().contains("wallThickness"));

        // Body tube with no wall (inner == outer).
        let err = aggregate_mass(&single(
            Component::BodyTube {
                length: 0.5,
                outer_diameter: 0.05,
                inner_diameter: Some(0.05),
                mass_override: None,
                cg_override: None,
            },
            "bt",
            "cardboard",
        ))
        .unwrap_err();
        assert!(err.contains("positive wall"), "unexpected: {}", err);

        // Empty vehicle.
        let err = aggregate_mass(&Vehicle { measured: Vec::new(), components: vec![] }).unwrap_err();
        assert!(err.contains("no components"), "unexpected: {}", err);
    }

    #[test]
    fn rejects_unknown_materials_nan_offsets_and_bad_fins_chutes() {
        // NaN axial offset on a fin.
        let mut vehicle = base_vehicle();
        vehicle.components.push(VehicleComponent {
            id: "f".to_string(),
            material_id: "balsa".to_string(),
            component: Component::TrapezoidFin {
                fin_count: 3,
                root_chord: 0.07,
                tip_chord: 0.028,
                span: 0.051,
                sweep_length: 0.038,
                thickness: 0.002,
                axial_offset: Some(f64::NAN),
                mass_override: None,
                cg_override: None,
            },
        });
        let err = aggregate_mass(&vehicle).unwrap_err();
        assert!(err.contains("axialOffset must be finite"), "unexpected: {}", err);

        // Zero fin count.
        let mut vehicle = base_vehicle();
        vehicle.components.push(VehicleComponent {
            id: "f".to_string(),
            material_id: "balsa".to_string(),
            component: Component::TrapezoidFin {
                fin_count: 0,
                root_chord: 0.07,
                tip_chord: 0.028,
                span: 0.051,
                sweep_length: 0.038,
                thickness: 0.002,
                axial_offset: Some(0.2),
                mass_override: None,
                cg_override: None,
            },
        });
        let err = aggregate_mass(&vehicle).unwrap_err();
        assert!(
            err.contains("finCount must be a positive integer"),
            "unexpected: {}", err
        );

        // Negative parachute diameter.
        let mut vehicle = base_vehicle();
        vehicle.components.push(VehicleComponent {
            id: "p".to_string(),
            material_id: "cardboard".to_string(),
            component: Component::Parachute {
                mass: 0.008,
                diameter: -0.3,
                cd: 0.8,
                axial_offset: Some(0.05),
            },
        });
        let err = aggregate_mass(&vehicle).unwrap_err();
        assert!(err.contains("diameter"), "unexpected: {}", err);
        assert!(err.contains("finite and positive"), "unexpected: {}", err);

        // Unknown material.
        let err = aggregate_mass(&single(
            Component::BodyTube {
                length: 0.5,
                outer_diameter: 0.05,
                inner_diameter: Some(0.047),
                mass_override: None,
                cg_override: None,
            },
            "bt",
            "unobtanium",
        ))
        .unwrap_err();
        assert!(err.contains("unknown materialId"), "unexpected: {}", err);
    }

    #[test]
    fn validates_geometry_before_overrides_and_rejects_bad_identities() {
        // Bad wall still throws under a mass override.
        let err = aggregate_mass(&single(
            Component::BodyTube {
                length: 0.5,
                outer_diameter: 0.05,
                inner_diameter: Some(0.05),
                mass_override: Some(0.4),
                cg_override: None,
            },
            "bt",
            "cardboard",
        ))
        .unwrap_err();
        assert!(err.contains("positive wall"), "unexpected: {}", err);

        // Negative override throws rather than falling through; 0.0 is valid
        // when a part's mass is weighed inside another assembly or motor.
        let err = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![nosecone(Some((Some(-0.1), None, false, NoseShape::Conical)))],
        })
        .unwrap_err();
        assert!(
            err.contains("massOverride must be finite and non-negative"),
            "unexpected: {}", err
        );

        // Duplicate component ids throw.
        let dup = nosecone(None);
        let err = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![dup.clone(), dup],
        })
        .unwrap_err();
        assert!(err.contains("duplicate component id"), "unexpected: {}", err);

        // Unknown component types throw instead of rolling up zero mass.
        let err = aggregate_mass(&Vehicle { measured: Vec::new(),
            components: vec![VehicleComponent {
                id: "x".to_string(),
                material_id: "cardboard".to_string(),
                component: Component::Unknown {
                    kind: "warpdrive".to_string(),
                },
            }],
        })
        .unwrap_err();
        assert!(err.contains("unknown component type"), "unexpected: {}", err);
    }

    #[test]
    fn zero_mass_non_structural_components_preserve_zero_and_still_reject_negative() {
        let base = Vehicle {
            measured: Vec::new(),
            components: vec![
                nosecone(Some((Some(0.5), None, false, NoseShape::Conical))),
                VehicleComponent {
                    id: "ballast".to_string(),
                    material_id: "cardboard".to_string(),
                    component: Component::MassComp {
                        mass: 0.0,
                        length: Some(0.05),
                        axial_offset: Some(0.1),
                    },
                },
                VehicleComponent {
                    id: "chute".to_string(),
                    material_id: "cardboard".to_string(),
                    component: Component::Parachute {
                        mass: 0.0,
                        diameter: 0.6,
                        cd: 1.55,
                        axial_offset: Some(0.2),
                    },
                },
            ],
        };
        let rollup = aggregate_mass(&base).expect("zero-mass non-structural parts accepted");
        assert_rel(rollup.total_mass, 0.5);
        assert_eq!(rollup.components[1].mass, 0.0);
        assert_eq!(rollup.components[2].mass, 0.0);

        let neg_mass = Vehicle {
            measured: Vec::new(),
            components: vec![
                nosecone(Some((Some(0.5), None, false, NoseShape::Conical))),
                VehicleComponent {
                    id: "neg".to_string(),
                    material_id: "cardboard".to_string(),
                    component: Component::MassComp {
                        mass: -0.01,
                        length: Some(0.05),
                        axial_offset: Some(0.1),
                    },
                },
            ],
        };
        let err = aggregate_mass(&neg_mass).unwrap_err();
        assert!(err.contains("finite and non-negative"), "unexpected: {err}");

        let neg_chute = Vehicle {
            measured: Vec::new(),
            components: vec![
                nosecone(Some((Some(0.5), None, false, NoseShape::Conical))),
                VehicleComponent {
                    id: "neg-chute".to_string(),
                    material_id: "cardboard".to_string(),
                    component: Component::Parachute {
                        mass: -0.01,
                        diameter: 0.6,
                        cd: 1.55,
                        axial_offset: Some(0.1),
                    },
                },
            ],
        };
        let err = aggregate_mass(&neg_chute).unwrap_err();
        assert!(err.contains("finite and non-negative"), "unexpected: {err}");
    }
}
