//! Rust port of `src/aero/calibrated/fromVehicle.ts` (`calibratedDesignFromVehicle`).
//!
//! Rebuilds the calibrated method input from an Astraea vehicle: the geometric
//! inverse of `designFromCdx1` (inches, nose-referenced stations, same shapes).
//! All input lengths are SI (metres, m^2 for launch-shoe area); the TS
//! arithmetic order (metres / 0.0254) is preserved. `masscomponent` /
//! `parachute` entries are ignored. Anything with no native counterpart is
//! [`CalibratedError::Unsupported`]; missing/invalid inputs are
//! [`CalibratedError::Design`].

use super::design::{
    Airfoil, Design, Fin, NoseShape, Part, PartKind, SurfaceFinish, TransonicBoattailModel,
};
use super::design::FreeformSection;
use super::CalibratedError;
use crate::fin_planform::{analyze_with_strips, FinPoint};

const INCH_M: f64 = 0.0254;

/// Maximum span (m) of a 1- or 2-element protuberance-like non-structural
/// shroud (e.g. a small camera fairing mounted on a nosecone or body tube).
pub const MAX_SHROUD_SPAN_M: f64 = 0.04;
/// Maximum span-to-reference-diameter ratio of a small non-structural shroud.
pub const MAX_SHROUD_SPAN_RATIO: f64 = 0.25;
/// Maximum root chord (m) of a small non-structural shroud.
pub const MAX_SHROUD_CHORD_M: f64 = 0.15;

/// True when a fin-like component is a small 1- or 2-element protuberance
/// shroud (such as a camera fairing on a nosecone) rather than a structural
/// stabilizing fin set. Structural fin sets (3+ fins, or large 1–2 fin
/// surfaces) never match and remain fail-closed.
pub fn is_small_non_structural_shroud(
    fin_count: f64,
    span_m: Option<f64>,
    root_chord_m: Option<f64>,
    ref_diameter_m: f64,
) -> bool {
    if fin_count != 1.0 && fin_count != 2.0 {
        return false;
    }
    let (Some(span), Some(chord)) = (span_m, root_chord_m) else {
        return false;
    };
    span.is_finite()
        && span > 0.0
        && span <= MAX_SHROUD_SPAN_M
        && chord.is_finite()
        && chord > 0.0
        && chord <= MAX_SHROUD_CHORD_M
        && ref_diameter_m.is_finite()
        && ref_diameter_m > 0.0
        && (span / ref_diameter_m) <= MAX_SHROUD_SPAN_RATIO
}

/// True when a non-CDX1 transition is either cylindrical within sub-mm
/// tolerance (<= 0.5 mm diameter delta) or an interior sub-cm radial step ring
/// (< 10 mm long, <= 10 mm and <= 8% diameter step) that should merge smoothly
/// into the adjacent body run rather than triggering a bogus detached-shock
/// frustum or legacy drag fallback.
pub fn is_negligible_step_transition(
    length_m: f64,
    fore_diameter_m: f64,
    aft_diameter_m: f64,
    running_diameter_m: f64,
    calibrated_location: Option<f64>,
    has_more_externals: bool,
) -> bool {
    if calibrated_location.is_some() {
        return false;
    }
    if !(length_m.is_finite() && length_m > 0.0
        && fore_diameter_m.is_finite() && fore_diameter_m > 0.0
        && aft_diameter_m.is_finite() && aft_diameter_m > 0.0
        && running_diameter_m.is_finite() && running_diameter_m > 0.0)
    {
        return false;
    }
    let delta_running = (aft_diameter_m - running_diameter_m).abs();
    let delta_self = (aft_diameter_m - fore_diameter_m).abs();
    // Flat / sub-mm tolerance cylindrical transition.
    if delta_running <= 0.0005 || delta_self <= 0.0005 {
        return true;
    }
    // Interior sub-cm radial step ring (e.g. coupler/separation lip < 10 mm).
    let max_d = running_diameter_m.max(aft_diameter_m);
    has_more_externals && length_m < 0.01 && delta_running <= 0.01 && (delta_running / max_d) <= 0.08
}

fn is_smooth_boattail_shape(shape: Option<&str>) -> bool {
    matches!(shape, Some("ogive" | "parabolic" | "haack" | "elliptical"))
}

/// SI vehicle input (metres, m^2), camelCase JSON of `RocketVehicle`.
#[derive(Clone, Debug, Default)]
pub struct VehicleInput {
    pub surface_finish: Option<String>,
    pub force_turbulent_flow: Option<bool>,
    pub nozzle_exit_diameter: Option<f64>,
    pub transonic_boattail_model: Option<TransonicBoattailModel>,
    pub components: Vec<ComponentInput>,
}

/// One SI vehicle component. Unknown/ignored TS kinds collapse to
/// `Other { kind }` / `Internal` so the adapter classifies them exactly like
/// the TS reference.
#[derive(Clone, Debug)]
pub enum ComponentInput {
    Nosecone {
        id: String,
        shape: String,
        exact_shape: Option<String>,
        length: Option<f64>,
        base_diameter: Option<f64>,
        tip_radius: Option<f64>,
        /// Native calibrated Power Law exponent (required when exact_shape is "Power Law").
        power_law_exponent: Option<f64>,
        /// Secant ogive radius ratio `k = rho / rho_tan >= 1.0` (default 1.5).
        ogive_radius_ratio: Option<f64>,
        /// Native calibrated axial station from the nose datum, meters.
        calibrated_location: Option<f64>,
    },
    BodyTube {
        id: String,
        length: Option<f64>,
        outer_diameter: Option<f64>,
        rail_guide_diameter: Option<f64>,
        rail_guide_height: Option<f64>,
        launch_lug_diameter: Option<f64>,
        launch_shoe_area: Option<f64>,
        /// Native calibrated axial station from the nose datum, meters.
        calibrated_location: Option<f64>,
    },
    Transition {
        id: String,
        length: Option<f64>,
        fore_diameter: Option<f64>,
        aft_diameter: Option<f64>,
        /// Optional transition profile shape (`"conical"`, `"ogive"`,
        /// `"parabolic"`, `"haack"`, `"elliptical"`). Curved shapes route into
        /// `Part::smooth_boattail`.
        shape: Option<String>,
        /// Native calibrated axial station from the nose datum, meters.
        calibrated_location: Option<f64>,
    },
    TrapezoidFinSet {
        id: String,
        fin_count: f64,
        root_chord: Option<f64>,
        tip_chord: Option<f64>,
        span: Option<f64>,
        sweep_length: Option<f64>,
        thickness: Option<f64>,
        cross_section: String,
        axial_offset: Option<f64>,
        airfoil_section: Option<String>,
        leading_edge_bevel: Option<f64>,
        trailing_edge_bevel: Option<f64>,
        leading_edge_radius: Option<f64>,
    },
    FreeformFinSet {
        id: String,
        fin_count: f64,
        points: Vec<FinPoint>,
        thickness: Option<f64>,
        cross_section: String,
        axial_offset: Option<f64>,
        airfoil_section: Option<String>,
        leading_edge_bevel: Option<f64>,
        trailing_edge_bevel: Option<f64>,
        leading_edge_radius: Option<f64>,
    },
    EllipticalFinSet {
        id: String,
    },
    /// `masscomponent` / `parachute`: ignored.
    Internal,
    /// Any other TS `type` (e.g. booster, stage): unsupported after the chain.
    Other {
        id: String,
        kind: String,
    },
}

fn nose_shape(shape: &str, exact_shape: Option<&str>) -> Result<NoseShape, CalibratedError> {
    if exact_shape == Some("Power Law") {
        return Ok(NoseShape::PowerLaw);
    }
    if exact_shape == Some("LV-Haack") {
        return Ok(NoseShape::LvHaack);
    }
    Ok(match shape {
        "ogive" => NoseShape::TangentOgive,
        "vonkarman" => NoseShape::VonKarmanOgive,
        "lvhaack" => NoseShape::LvHaack,
        "conical" => NoseShape::Conical,
        "parabolic" => NoseShape::Parabolic,
        "elliptical" => NoseShape::Elliptical,
        "powerlaw" => NoseShape::PowerLaw,
        "secantogive" => NoseShape::SecantOgive,
        other => {
            return Err(CalibratedError::Unsupported(format!(
                "unsupported nose shape: {other}"
            )))
        }
    })
}

/// Finish an unset vehicle flies with: calibrated II's new-design default.
pub const DEFAULT_SURFACE_FINISH: &str = "Smooth (Zero Roughness)";

fn surface_finish(name: &str) -> Result<SurfaceFinish, CalibratedError> {
    SurfaceFinish::from_calibrated_name(name)
}

fn airfoil(cross_section: &str, airfoil_section: Option<&str>) -> Result<Airfoil, CalibratedError> {
    let derived = match cross_section {
        "square" => "Square",
        "rounded" => "Rounded",
        "double_wedge" => "Double Wedge",
        "airfoil" => "Subsonic NACA",
        _ => "",
    };
    let name = airfoil_section.unwrap_or(derived);
    Airfoil::from_calibrated_name(name).map_err(|_| {
        CalibratedError::Unsupported(format!(
            "unsupported fin airfoil section: {}",
            airfoil_section.unwrap_or(cross_section)
        ))
    })
}

/// Shortest-round-trip number text matching TS `${n}` (JS prints
/// Infinity/-Infinity where Rust prints inf/-inf).
fn ts_num(n: f64) -> String {
    if n == f64::INFINITY {
        "Infinity".to_string()
    } else if n == f64::NEG_INFINITY {
        "-Infinity".to_string()
    } else {
        format!("{n}")
    }
}
/// Required finite number, converted to inches.
fn inches(value: f64, label: &str) -> Result<f64, CalibratedError> {
    if !value.is_finite() {
        return Err(CalibratedError::Design(format!("{label} must be a finite number")));
    }
    Ok(value / INCH_M)
}

fn req_inches(value: Option<f64>, label: &str) -> Result<f64, CalibratedError> {
    match value {
        Some(v) => inches(v, label),
        None => Err(CalibratedError::Design(format!("{label} must be a finite number"))),
    }
}

/// Required positive finite length, converted to inches (rejects zero/negative transitions).
fn req_pos_inches(value: Option<f64>, label: &str) -> Result<f64, CalibratedError> {
    let v = req_inches(value, label)?;
    if !(v > 0.0) {
        return Err(CalibratedError::Design(format!(
            "{label} must be a positive finite number"
        )));
    }
    Ok(v)
}

/// Absent optional numbers mean 0, exactly as designFromCdx1's optionalNumber does.
fn opt_inches(value: Option<f64>, label: &str) -> Result<f64, CalibratedError> {
    match value {
        None => Ok(0.0),
        Some(v) => inches(v, label),
    }
}

#[derive(Clone, Debug)]
struct AttachedFin {
    index: usize,
    tube_front: f64,
}

#[derive(Clone, Debug)]
struct MainBody {
    front: f64,
    length: f64,
    diameter: f64,
    rail_diameter: f64,
    rail_height: f64,
    lug_diameter: f64,
    shoe_area: f64,
    fins: Vec<AttachedFin>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum TailKind {
    Fincan,
    Boat,
    Standalone,
}

/// Optional native station (meters) in inches; absent stays absent.
fn opt_station(value: Option<f64>, label: &str) -> Result<Option<f64>, CalibratedError> {
    match value {
        None => Ok(None),
        Some(m) => inches(m, label).map(Some),
    }
}

/// Tail parse state: TS `consumeFincan` / `consumeBoat` and their shared
/// cursor, in the same order and with the same refusals.
struct Tail {
    pos: usize,
    cursor: f64,
    /// Running outer diameter from the nose base (engine load-time junction
    /// rule, `ar.cs` `j()`): each section's fore diameter is this value.
    running: f64,
    expansion: Option<usize>,
    follower: Option<usize>,
    follower_front: f64,
    follower_fins: Vec<AttachedFin>,
    fincan_inside: f64,
    fincan_dia: f64,
    boat: Option<usize>,
    boat_front: f64,
    standalone: Option<usize>,
    standalone_front: f64,
    order: Vec<TailKind>,
}

impl Tail {
    fn consume_fincan(&mut self, v: &VehicleInput, ext: &[usize]) -> Result<(), CalibratedError> {
        let gi = ext[self.pos];
        let (t_id, t_len, t_fore, t_aft, t_loc) = match &v.components[gi] {
            ComponentInput::Transition { id, length, fore_diameter, aft_diameter, calibrated_location, .. } => {
                (id.clone(), *length, *fore_diameter, *aft_diameter, *calibrated_location)
            }
            _ => return Ok(()),
        };
        let follower = ext
            .get(self.pos + 1)
            .copied()
            .filter(|&f| matches!(v.components[f], ComponentInput::BodyTube { .. }));
        let Some(f) = follower else {
            // A native Transition is independent geometry. Only interpret it as a
            // FinCan shoulder when its immediately following tube has the matching
            // rear diameter. The standalone W20 transition has no follower tube.
            if self.standalone.is_some() {
                return Err(CalibratedError::Unsupported(format!(
                    "multiple standalone expanding transitions are unsupported (at '{t_id}')"
                )));
            }
            let len = req_pos_inches(t_len, &format!("transition '{t_id}'.length"))?;
            let aft = req_inches(t_aft, &format!("transition '{t_id}'.aftDiameter"))?;
            let front = match opt_station(t_loc, &format!("transition '{t_id}'.noseStationM"))? {
                Some(station) => station,
                None => self.cursor,
            };
            self.standalone = Some(gi);
            self.standalone_front = self.running;
            self.running = aft;
            self.cursor = self.cursor.max(front + len);
            self.pos += 1;
            self.order.push(TailKind::Standalone);
            return Ok(());
        };
        let (f_id, f_len, f_outer, f_loc) = match &v.components[f] {
            ComponentInput::BodyTube { id, length, outer_diameter, calibrated_location, .. } => {
                (id.clone(), *length, *outer_diameter, *calibrated_location)
            }
            _ => unreachable!(),
        };
        // Validated; the engine overwrites the follower with the running
        // diameter (junction rule), so the raw value never reaches the chain.
        req_inches(f_outer, &format!("bodytube '{f_id}'.outerDiameter"))?;
        let fore = req_inches(t_fore, &format!("transition '{t_id}'.foreDiameter"))?;
        let aft = req_inches(t_aft, &format!("transition '{t_id}'.aftDiameter"))?;
        // Junction rule (`j()`): FinCan inside := running; outside keeps the
        // raw wall delta (inside + raw diameter - raw inside).
        self.fincan_inside = self.running;
        self.fincan_dia = self.running + (aft - fore);
        self.running = self.fincan_dia;
        self.expansion = Some(gi);
        self.follower = Some(f);
        let exp_len = req_pos_inches(t_len, &format!("transition '{t_id}'.length"))?;
        let follower_len = req_inches(f_len, &format!("bodytube '{f_id}'.length"))?;
        self.follower_front = match opt_station(f_loc, &format!("bodytube '{f_id}'.noseStationM"))? {
            Some(station) => station,
            None => self.cursor + exp_len,
        };
        self.cursor = self.cursor.max(self.follower_front + follower_len);
        self.pos += 2;
        while self.pos < ext.len() {
            let mgi = ext[self.pos];
            match &v.components[mgi] {
                ComponentInput::TrapezoidFinSet { fin_count, span, root_chord, .. } => {
                    if is_small_non_structural_shroud(*fin_count, *span, *root_chord, self.fincan_dia * INCH_M) {
                        self.pos += 1;
                        continue;
                    }
                    self.follower_fins.push(AttachedFin { index: mgi, tube_front: self.follower_front });
                    self.pos += 1;
                }
                ComponentInput::EllipticalFinSet { .. } => {
                    return Err(CalibratedError::Unsupported(
                        "elliptical fin sets are not supported by the calibrated method".into(),
                    ));
                }
                _ => break,
            }
        }
        self.order.push(TailKind::Fincan);
        Ok(())
    }

    fn consume_boat(&mut self, v: &VehicleInput, ext: &[usize]) -> Result<(), CalibratedError> {
        let gi = ext[self.pos];
        let (t_id, t_len, t_aft, t_loc) = match &v.components[gi] {
            ComponentInput::Transition { id, length, aft_diameter, calibrated_location, .. } => {
                (id.clone(), *length, *aft_diameter, *calibrated_location)
            }
            _ => return Ok(()),
        };
        let boat_len = req_pos_inches(t_len, &format!("transition '{t_id}'.length"))?;
        let aft = req_inches(t_aft, &format!("transition '{t_id}'.aftDiameter"))?;
        self.boat = Some(gi);
        // Junction rule: a BoatTail takes the running diameter as its front
        // diameter and passes its aft diameter on to any continuation stages.
        self.boat_front = self.running;
        self.running = aft;
        let front = match opt_station(t_loc, &format!("transition '{t_id}'.noseStationM"))? {
            Some(station) => station,
            None => self.cursor,
        };
        self.cursor = self.cursor.max(front + boat_len);
        self.pos += 1;
        self.order.push(TailKind::Boat);
        Ok(())
    }
}

fn fin_id(v: &[ComponentInput], index: usize) -> String {
    match &v[index] {
        ComponentInput::FreeformFinSet { id, .. } |
        ComponentInput::TrapezoidFinSet { id, .. } => id.clone(),
        ComponentInput::EllipticalFinSet { id } => id.clone(),
        _ => format!("component {index}"),
    }
}

fn comp_id(v: &[ComponentInput], index: usize) -> String {
    match &v[index] {
        ComponentInput::Nosecone { id, .. } => id.clone(),
        ComponentInput::BodyTube { id, .. } => id.clone(),
        ComponentInput::Transition { id, .. } => id.clone(),
        ComponentInput::FreeformFinSet { id, .. } |
        ComponentInput::TrapezoidFinSet { id, .. } => id.clone(),
        ComponentInput::EllipticalFinSet { id } => id.clone(),
        ComponentInput::Other { id, .. } => id.clone(),
        ComponentInput::Internal => format!("component {index}"),
    }
}

fn comp_kind(v: &[ComponentInput], index: usize) -> String {
    match &v[index] {
        ComponentInput::Nosecone { .. } => "nosecone".to_string(),
        ComponentInput::BodyTube { .. } => "bodytube".to_string(),
        ComponentInput::Transition { .. } => "transition".to_string(),
        ComponentInput::FreeformFinSet { .. } => "freeformfinset".to_string(),
        ComponentInput::TrapezoidFinSet { .. } => "trapezoidfinset".to_string(),
        ComponentInput::EllipticalFinSet { .. } => "ellipticalfinset".to_string(),
        ComponentInput::Internal => "internal".to_string(),
        ComponentInput::Other { kind, .. } => kind.clone(),
    }
}

/// Rebuild the calibrated method input from an Astraea vehicle. See module docs.
pub fn design_from_vehicle(v: &VehicleInput) -> Result<Design, CalibratedError> {
    // Normalize only the attachment fields so every chain layout, including
    // fin cans and trailing reducers, uses the same parent and overhang rules.
    let mut outlines = std::collections::HashMap::new();
    let mut normalized = std::borrow::Cow::Borrowed(v);
    for (i, component) in v.components.iter().enumerate() {
        let ComponentInput::FreeformFinSet {
            id, fin_count, points, thickness, cross_section, axial_offset,
            airfoil_section, leading_edge_bevel, trailing_edge_bevel, leading_edge_radius,
        } = component else { continue };
        let mut strips = Vec::new();
        let p = analyze_with_strips(points, |mut strip| {
            strip.y /= INCH_M;
            strip.height /= INCH_M;
            strip.lead /= INCH_M;
            strip.chord /= INCH_M;
            strips.push(strip);
        })
            .map_err(|msg| CalibratedError::Design(format!("fin set '{id}': {msg}")))?;
        let geometry = p.scaled(1.0 / INCH_M);
        if ![geometry.area, geometry.span, geometry.root_chord, geometry.mac_length,
            geometry.mid_chord_length].iter().all(|v| v.is_finite() && *v > 0.0)
            || ![geometry.mac_lead, geometry.mac_span, geometry.mean_abs_sweep,
                geometry.centroid_x, geometry.cos_leading_edge_squared].iter().all(|v| v.is_finite())
            || strips.iter().any(|s| !s.le_slope.is_finite() || !s.chord_slope.is_finite())
        {
            return Err(CalibratedError::Design(format!("fin set '{id}': invalid planform")));
        }
        req_pos_inches(*thickness, &format!("fin set '{id}'.thickness"))?;
        if !p.trapezoidal {
            outlines.insert(i, (geometry, strips));
        }
        let root = p.root_chord;
        let mean_chord = p.area / p.span;
        let bevel = (cross_section == "double_wedge").then_some(mean_chord / 2.0);
        normalized.to_mut().components[i] = ComponentInput::TrapezoidFinSet {
            id: id.clone(), fin_count: *fin_count, root_chord: Some(root),
            tip_chord: Some(p.tip_chord), span: Some(p.span),
            sweep_length: Some(p.tip_lead), thickness: *thickness,
            cross_section: cross_section.clone(), axial_offset: *axial_offset,
            airfoil_section: airfoil_section.clone(),
            leading_edge_bevel: leading_edge_bevel.or(bevel),
            trailing_edge_bevel: trailing_edge_bevel.or(bevel),
            leading_edge_radius: *leading_edge_radius,
        };
    }
    let v = normalized.as_ref();
    let externals: Vec<usize> = v
        .components
        .iter()
        .enumerate()
        .filter(|(_, c)| !matches!(c, ComponentInput::Internal))
        .map(|(i, _)| i)
        .collect();
    let (nose_shape_str, nose_exact, nose_len_raw, nose_dia_raw, nose_blunt_raw, nose_exponent, nose_ogive_ratio, nose_loc) =
        match externals.first().and_then(|&i| match &v.components[i] {
            ComponentInput::Nosecone { shape, exact_shape, length, base_diameter, tip_radius, power_law_exponent, ogive_radius_ratio, calibrated_location, .. } => Some((
                shape.clone(),
                exact_shape.clone(),
                *length,
                *base_diameter,
                *tip_radius,
                *power_law_exponent,
                *ogive_radius_ratio,
                *calibrated_location,
            )),
            _ => None,
        }) {
            Some(t) => t,
            None => {
                return Err(CalibratedError::Unsupported(
                    "expected a single nosecone as the first component".into(),
                ))
            }
        };
    let exact_power_law = nose_exact.as_deref() == Some("Power Law");
    let power_law = exact_power_law || nose_shape_str == "powerlaw";
    let resolved_exponent = if exact_power_law {
        match nose_exponent {
            None => {
                return Err(CalibratedError::Unsupported(
                    "Power Law nose requires the native PowerLaw exponent".into(),
                ))
            }
            Some(e) if !e.is_finite() || !(0.0..=1.0).contains(&e) => {
                return Err(CalibratedError::Design(format!(
                    "Power Law nose exponent must be in [0, 1] (got {})",
                    ts_num(e)
                )))
            }
            Some(e) => Some(e),
        }
    } else if power_law {
        let e = nose_exponent.unwrap_or(crate::nose_geometry::DEFAULT_POWER_LAW_EXPONENT);
        if !e.is_finite() || !(0.0..=1.0).contains(&e) {
            return Err(CalibratedError::Design(format!(
                "Power Law nose exponent must be in [0, 1] (got {})",
                ts_num(e)
            )));
        }
        Some(e)
    } else {
        None
    };
    let nose_shape = nose_shape(&nose_shape_str, nose_exact.as_deref())?;
    let resolved_ogive_ratio = if nose_shape == NoseShape::SecantOgive {
        let k = nose_ogive_ratio.unwrap_or(crate::nose_geometry::DEFAULT_OGIVE_RADIUS_RATIO);
        if !k.is_finite() || k < 1.0 {
            return Err(CalibratedError::Design(format!(
                "Secant Ogive radius ratio must be >= 1.0 (got {})",
                ts_num(k)
            )));
        }
        Some(k)
    } else {
        None
    };

    // Unset finish flies calibrated II's own new-design default (mirrors TS
    // `DEFAULT_SURFACE_FINISH` in src/core/types.ts).
    let surface = surface_finish(v.surface_finish.as_deref().unwrap_or(DEFAULT_SURFACE_FINISH))?;
    let turbulence = v.force_turbulent_flow.unwrap_or(false);
    let sustainer_nozzle = opt_inches(v.nozzle_exit_diameter, "vehicle.nozzleExitDiameter")?;

    let nose_len = req_inches(nose_len_raw, "nosecone.length")?;
    let nose_dia = req_inches(nose_dia_raw, "nosecone.baseDiameter")?;
    let nose_blunt = opt_inches(nose_blunt_raw, "nosecone.tipRadius")?;

    let nose_front = opt_station(nose_loc, "nosecone.noseStationM")?.unwrap_or(0.0);
    let mut cursor = nose_front + nose_len;
    let mut body: Option<MainBody> = None;
    let mut last_tube_front = 0.0;
    let mut pos = 1usize;

    // Main body run: consecutive body tubes merge into one body part (lengths
    // summed, supporting one or more fin sets such as canards + main fins or
    // same-diameter sustainer + booster fin stacks). Engine load-time junction
    // rule (`ar.cs` `j()`): each tube takes the running diameter from the nose
    // base, so a raw outer-diameter difference never forms a junction step.
    let mut running = nose_dia;
    while pos < externals.len() {
        let gi = externals[pos];
        match &v.components[gi] {
            ComponentInput::BodyTube { id, length, outer_diameter, rail_guide_diameter, rail_guide_height, launch_lug_diameter, launch_shoe_area, calibrated_location } => {
                let len = req_inches(*length, &format!("bodytube '{id}'.length"))?;
                // Validated; overwritten at load (junction rule).
                req_inches(*outer_diameter, &format!("bodytube '{id}'.outerDiameter"))?;
                let tube_front = opt_station(*calibrated_location, &format!("bodytube '{id}'.noseStationM"))?
                    .unwrap_or(cursor);
                if let Some(b) = &body {
                    if (tube_front - (b.front + b.length)).abs() > 1e-9 {
                        return Err(CalibratedError::Unsupported(format!(
                            "body tube '{id}' is not contiguous with the preceding normalized body run"
                        )));
                    }
                }
                let shoe = match launch_shoe_area {
                    None => 0.0,
                    Some(a) => inches(*a, &format!("bodytube '{id}'.launchShoeArea"))? / INCH_M,
                };
                let prot = (
                    opt_inches(*rail_guide_diameter, &format!("bodytube '{id}'.railGuideDiameter"))?,
                    opt_inches(*rail_guide_height, &format!("bodytube '{id}'.railGuideHeight"))?,
                    opt_inches(*launch_lug_diameter, &format!("bodytube '{id}'.launchLugDiameter"))?,
                    shoe,
                );
                let has_prot = prot.0 != 0.0 || prot.1 != 0.0 || prot.2 != 0.0 || prot.3 != 0.0;
                match &mut body {
                    None => {
                        body = Some(MainBody {
                            front: tube_front,
                            length: 0.0,
                            diameter: running,
                            rail_diameter: prot.0,
                            rail_height: prot.1,
                            lug_diameter: prot.2,
                            shoe_area: prot.3,
                            fins: Vec::new(),
                        });
                    }
                    Some(b) => {
                        if has_prot {
                            // calibrated carries one rail/lug/shoe set per body part; merging two would invent a combination.
                            if b.rail_diameter != 0.0 || b.rail_height != 0.0 || b.lug_diameter != 0.0 || b.shoe_area != 0.0 {
                                return Err(CalibratedError::Unsupported(format!(
                                    "rail guide / launch lug / launch shoe inputs on more than one merged body tube (at '{id}')"
                                )));
                            }
                            b.rail_diameter = prot.0;
                            b.rail_height = prot.1;
                            b.lug_diameter = prot.2;
                            b.shoe_area = prot.3;
                        }
                    }
                }
                if let Some(b) = &mut body {
                    b.length += len;
                }
                last_tube_front = tube_front;
                cursor = cursor.max(tube_front + len);
                pos += 1;
            }
            ComponentInput::TrapezoidFinSet { fin_count, span, root_chord, .. } => {
                if is_small_non_structural_shroud(*fin_count, *span, *root_chord, running * INCH_M) {
                    pos += 1;
                    continue;
                }
                if body.is_none() {
                    return Err(CalibratedError::Unsupported(format!(
                        "fin set '{}' does not follow a body tube",
                        fin_id(&v.components, gi)
                    )));
                }
                if let Some(b) = &mut body {
                    b.fins.push(AttachedFin { index: gi, tube_front: last_tube_front });
                }
                pos += 1;
            }
            ComponentInput::Transition { id, length, fore_diameter, aft_diameter, calibrated_location, .. } => {
                let Some(b) = &mut body else { break; };
                let (Some(len_m), Some(fore_m), Some(aft_m)) = (*length, *fore_diameter, *aft_diameter) else {
                    break;
                };
                if !is_negligible_step_transition(
                    len_m,
                    fore_m,
                    aft_m,
                    running * INCH_M,
                    *calibrated_location,
                    pos + 1 < externals.len(),
                ) {
                    break;
                }
                // Validate finite inputs via standard converters and absorb
                // the negligible step ring's length into the contiguous body run.
                let t_len = req_pos_inches(Some(len_m), &format!("transition '{id}'.length"))?;
                req_inches(Some(fore_m), &format!("transition '{id}'.foreDiameter"))?;
                let aft_in = req_inches(Some(aft_m), &format!("transition '{id}'.aftDiameter"))?;
                let loc = opt_station(*calibrated_location, &format!("transition '{id}'.noseStationM"))?
                    .unwrap_or(cursor);
                b.length += t_len;
                cursor = cursor.max(loc + t_len);
                pos += 1;
                // If this was a non-flat sub-cm diameter step, update the running
                // diameter and close the current body segment so downstream tubes
                // and base area preserve the post-step diameter instead of the
                // stale pre-step diameter.
                let is_flat = (aft_m - fore_m).abs() <= 0.0005 || (aft_m - running * INCH_M).abs() <= 0.0005;
                if !is_flat {
                    running = aft_in;
                    break;
                }
            }
            ComponentInput::EllipticalFinSet { .. } => {
                return Err(CalibratedError::Unsupported(
                    "elliptical fin sets are not supported by the calibrated method".into(),
                ));
            }
            _ => break,
        }
    }
    let mut body = match body {
        Some(b) => b,
        None => {
            return Err(CalibratedError::Unsupported(
                "expected at least one body tube after the nosecone".into(),
            ))
        }
    };

    // Tail: optionally an expanding transition immediately followed by a
    // bodytube (fin can) and/or a reducing transition (boattail), in either
    // order relative to each other, plus at most one standalone expanding
    // transition, and nothing external after.
    let mut tail = Tail {
        pos,
        cursor,
        running,
        expansion: None,
        follower: None,
        follower_front: 0.0,
        follower_fins: Vec::new(),
        fincan_inside: 0.0,
        fincan_dia: 0.0,
        boat: None,
        boat_front: 0.0,
        standalone: None,
        standalone_front: 0.0,
        order: Vec::new(),
    };
    let at_transition = |pos: usize| -> bool {
        pos < externals.len() && matches!(v.components[externals[pos]], ComponentInput::Transition { .. })
    };
    // Junction rule: a Transition is an Expansion when its rewritten front
    // (running) is below its rear, a Reducer otherwise (a6.cs LoadRocketParts).
    let classify = |gi: usize, running: f64| -> &'static str {
        match &v.components[gi] {
            ComponentInput::Transition { aft_diameter, .. } => {
                let aft = match aft_diameter {
                    Some(m) => inches(*m, "transition.aftDiameter").unwrap_or(f64::NAN),
                    None => f64::NAN,
                };
                if aft > running {
                    "fincan"
                } else if aft < running {
                    "boat"
                } else {
                    "flat"
                }
            }
            _ => "flat",
        }
    };
    let flat_error = |gi: usize| {
        CalibratedError::Unsupported(format!(
            "transition '{}' with equal fore/aft diameters cannot be classified as a fin can or a boattail",
            comp_id(&v.components, gi)
        ))
    };

    if at_transition(tail.pos) {
        let gi = externals[tail.pos];
        match classify(gi, tail.running) {
            "fincan" => tail.consume_fincan(v, &externals)?,
            "boat" => tail.consume_boat(v, &externals)?,
            "flat" => {
                let (len_opt, fore_opt, aft_opt, cal_loc, t_id) = match &v.components[gi] {
                    ComponentInput::Transition { id, length, fore_diameter, aft_diameter, calibrated_location, .. } => {
                        (*length, *fore_diameter, *aft_diameter, *calibrated_location, id.as_str())
                    }
                    _ => (None, None, None, None, ""),
                };
                req_pos_inches(len_opt, &format!("transition '{t_id}'.length"))?;
                let negligible = is_negligible_step_transition(
                    len_opt.unwrap_or(f64::NAN),
                    fore_opt.unwrap_or(f64::NAN),
                    aft_opt.unwrap_or(f64::NAN),
                    tail.running * INCH_M,
                    cal_loc,
                    tail.pos + 1 < externals.len(),
                );
                if !negligible {
                    return Err(flat_error(gi));
                }
            }
            _ => return Err(flat_error(gi)),
        }
    }
    if at_transition(tail.pos) {
        let gi = externals[tail.pos];
        match classify(gi, tail.running) {
            "fincan" if tail.expansion.is_none() => tail.consume_fincan(v, &externals)?,
            "boat" if tail.boat.is_none() => tail.consume_boat(v, &externals)?,
            "flat" => {
                let (len_opt, fore_opt, aft_opt, cal_loc, t_id) = match &v.components[gi] {
                    ComponentInput::Transition { id, length, fore_diameter, aft_diameter, calibrated_location, .. } => {
                        (*length, *fore_diameter, *aft_diameter, *calibrated_location, id.as_str())
                    }
                    _ => (None, None, None, None, ""),
                };
                req_pos_inches(len_opt, &format!("transition '{t_id}'.length"))?;
                let negligible = is_negligible_step_transition(
                    len_opt.unwrap_or(f64::NAN),
                    fore_opt.unwrap_or(f64::NAN),
                    aft_opt.unwrap_or(f64::NAN),
                    tail.running * INCH_M,
                    cal_loc,
                    tail.pos + 1 < externals.len(),
                );
                if !negligible {
                    return Err(flat_error(gi));
                }
            }
            // Additional transitions (e.g. multi-stage interstage stacks) are
            // consumed by the general multi-section continuation loop below.
            _ => {}
        }
    }
    // A fin set listed after a terminal boattail still attaches to the last body
    // tube before it (the app's placement rule: fins sit on the preceding
    // tube by axial offset). Accepted when there is no fin can (coverage-10pct
    // R4; ARCAS is laid out this way).
    while tail.pos < externals.len() && tail.follower.is_none() && tail.boat.is_some() {
        let gi = externals[tail.pos];
        if let ComponentInput::TrapezoidFinSet { fin_count, span, root_chord, .. } = &v.components[gi] {
            if !is_small_non_structural_shroud(*fin_count, *span, *root_chord, body.diameter * INCH_M) {
                body.fins.push(AttachedFin { index: gi, tube_front: last_tube_front });
            }
            tail.pos += 1;
        } else {
            break;
        }
    }

    let build_fin = |attached: &AttachedFin,
                     parent_aft: f64,
                     parent_diameter: f64,
                     rear_diameter: f64|
     -> Result<Fin, CalibratedError> {
        let (id, fin_count, root_chord, tip_chord, span, sweep_length, thickness, cross_section, axial_offset, airfoil_section, le_bevel, te_bevel, le_radius) =
            match &v.components[attached.index] {
                ComponentInput::TrapezoidFinSet { id, fin_count, root_chord, tip_chord, span, sweep_length, thickness, cross_section, axial_offset, airfoil_section, leading_edge_bevel, trailing_edge_bevel, leading_edge_radius } => (
                    id.clone(), *fin_count, *root_chord, *tip_chord, *span, *sweep_length, *thickness,
                    cross_section.clone(), *axial_offset, airfoil_section.clone(),
                    *leading_edge_bevel, *trailing_edge_bevel, *leading_edge_radius,
                ),
                _ => unreachable!(),
            };
        if fin_count.fract() != 0.0 || !(3.0..=8.0).contains(&fin_count) {
            // TS: Number.isInteger (+ range); NaN/Infinity fail isInteger -> Design error.
            // Rust f64::fract on NaN/Inf is defined; range check rejects them the same way.
            return Err(CalibratedError::Design(format!(
                "fin set '{id}'.finCount must be an integer from 3 through 8, as calibrated requires (got {})",
                ts_num(fin_count)
            )));
        }
        let af = airfoil(&cross_section, airfoil_section.as_deref())?;
        let chord = req_inches(root_chord, &format!("fin set '{id}'.rootChord"))?;
        let axial = req_inches(axial_offset, &format!("fin set '{id}'.axialOffset"))?;
        let leading_edge = attached.tube_front + axial;
        Ok(Fin {
            chord,
            tip: req_inches(tip_chord, &format!("fin set '{id}'.tipChord"))?,
            sweep: req_inches(sweep_length, &format!("fin set '{id}'.sweepLength"))?,
            span: req_inches(span, &format!("fin set '{id}'.span"))?,
            thickness: req_inches(thickness, &format!("fin set '{id}'.thickness"))?,
            count: fin_count as u32,
            airfoil: match outlines.get(&attached.index) {
                Some((geometry, strips)) => Airfoil::Freeform(Box::new(FreeformSection {
                    section: af, geometry: *geometry, strips: strips.clone(),
                })),
                None => af,
            },
            location: parent_aft - leading_edge,
            fx1: opt_inches(le_bevel, &format!("fin set '{id}'.leadingEdgeBevel"))?,
            fx3: opt_inches(te_bevel, &format!("fin set '{id}'.trailingEdgeBevel"))?,
            le_radius: opt_inches(le_radius, &format!("fin set '{id}'.leadingEdgeRadius"))?,
            parent_diameter,
            rear_diameter,
            leading_edge,
        })
    };

    let frustum = |kind: PartKind, length: f64, diameter: f64, rear: f64, location: f64, smooth_boattail: bool| Part {
        kind,
        length,
        diameter,
        rear_diameter: Some(rear),
        blunt_radius: None,
        location,
        rail_diameter: None,
        rail_height: None,
        lug_diameter: None,
        shoe_area: None,
        fin: None,
        extra_fins: Vec::new(),
        smooth_boattail: kind == PartKind::Reducer && smooth_boattail,
    };
    // The front station after everything pushed so far (TS `boatLocation`).
    let next_station = |chain: &[Part]| -> f64 { chain.iter().map(|p| p.length).sum() };

    let mut chain: Vec<Part> = vec![
        Part {
            kind: PartKind::Nose,
            length: nose_len,
            diameter: nose_dia,
            rear_diameter: None,
            blunt_radius: Some(nose_blunt),
            location: nose_front,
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
            length: body.length,
            diameter: body.diameter,
            rear_diameter: None,
            blunt_radius: None,
            location: body.front,
            rail_diameter: Some(body.rail_diameter),
            rail_height: Some(body.rail_height),
            lug_diameter: Some(body.lug_diameter),
            shoe_area: Some(body.shoe_area),
            fin: None,
            extra_fins: Vec::new(),
            smooth_boattail: false,
        },
    ];

    let exp_len = match tail.expansion {
        Some(gi) => match &v.components[gi] {
            ComponentInput::Transition { id, length, .. } => {
                req_inches(*length, &format!("transition '{id}'.length"))?
            }
            _ => unreachable!(),
        },
        None => 0.0,
    };
    let follower_len = match tail.follower {
        Some(f) => match &v.components[f] {
            ComponentInput::BodyTube { id, length, .. } => {
                req_inches(*length, &format!("bodytube '{id}'.length"))?
            }
            _ => unreachable!(),
        },
        None => 0.0,
    };
    // For a fin on the main body when a fin can follows, the parent aft end is
    // the RAW body end (body aft + shoulder + fin-can length), matching the
    // engine's raw-length wiring.
    let body_parent_aft = if tail.expansion.is_some() && tail.follower.is_some() {
        body.front + body.length + exp_len + follower_len
    } else {
        body.front + body.length
    };

    let (mut boat_front, mut boat_rear, mut boat_len, mut boat_loc, mut boat_smooth) = (0.0, 0.0, 0.0, None, false);
    if let Some(gi) = tail.boat {
        match &v.components[gi] {
            ComponentInput::Transition { id, length, aft_diameter, shape, calibrated_location, .. } => {
                boat_front = tail.boat_front;
                boat_rear = req_inches(*aft_diameter, &format!("transition '{id}'.aftDiameter"))?;
                boat_len = req_pos_inches(*length, &format!("transition '{id}'.length"))?;
                boat_loc = opt_station(*calibrated_location, &format!("transition '{id}'.noseStationM"))?;
                boat_smooth = is_smooth_boattail_shape(shape.as_deref());
            }
            _ => unreachable!(),
        }
    }
    for attached in &body.fins {
        let (fin_id_str, root_chord, axial_offset) = match &v.components[attached.index] {
            ComponentInput::TrapezoidFinSet { id, root_chord, axial_offset, .. } => {
                (id.clone(), *root_chord, *axial_offset)
            }
            _ => unreachable!(),
        };
        let chord = req_inches(root_chord, &format!("fin set '{fin_id_str}'.rootChord"))?;
        // Fin overhang taper: when the root chord extends past the parent's aft
        // end onto a following boattail, the rear diameter is the boattail
        // diameter at the trailing station (overhang = max(chord - location, 0)).
        let mut rear = body.diameter;
        if tail.boat.is_some() {
            let location = body_parent_aft
                - (attached.tube_front
                    + req_inches(axial_offset, &format!("fin set '{fin_id_str}'.axialOffset"))?);
            let overhang = (chord - location).max(0.0);
            if overhang > 0.0 {
                rear = boat_front - ((boat_front - boat_rear) / boat_len) * overhang;
            }
        }
        let built = build_fin(attached, body_parent_aft, body.diameter, rear)?;
        if chain[1].fin.is_none() {
            chain[1].fin = Some(built);
        } else {
            chain[1].extra_fins.push(built);
        }
    }

    for kind in &tail.order {
        match kind {
            TailKind::Fincan => {
                let exp_gi = tail.expansion.unwrap();
                let fol_gi = tail.follower.unwrap();
                let (exp_id, exp_loc) = match &v.components[exp_gi] {
                    ComponentInput::Transition { id, calibrated_location, .. } => {
                        (id.clone(), *calibrated_location)
                    }
                    _ => unreachable!(),
                };
                // Junction rule: inside := running, outside keeps the raw wall
                // delta; the follower tube takes the outside diameter (`j()`).
                let inside = tail.fincan_inside;
                let fc_dia = tail.fincan_dia;
                let (fol_id, fol_rail_d, fol_rail_h, fol_lug, fol_shoe) = match &v.components[fol_gi] {
                    ComponentInput::BodyTube { id, rail_guide_diameter, rail_guide_height, launch_lug_diameter, launch_shoe_area, .. } => (
                        id.clone(), *rail_guide_diameter, *rail_guide_height,
                        *launch_lug_diameter, *launch_shoe_area,
                    ),
                    _ => unreachable!(),
                };
                let shoe = match fol_shoe {
                    None => 0.0,
                    Some(a) => inches(a, &format!("bodytube '{fol_id}'.launchShoeArea"))? / INCH_M,
                };
                let exp_location = opt_station(exp_loc, &format!("transition '{exp_id}'.noseStationM"))?
                    .unwrap_or(body.front + body.length);
                chain.push(frustum(PartKind::Expansion, exp_len, inside, fc_dia, exp_location, false));
                let mut built_follower_fins: Vec<Fin> = Vec::with_capacity(tail.follower_fins.len());
                for a in &tail.follower_fins {
                    built_follower_fins.push(build_fin(a, tail.follower_front + follower_len, fc_dia, fc_dia)?);
                }
                let primary_fin = if !built_follower_fins.is_empty() {
                    Some(built_follower_fins.remove(0))
                } else {
                    None
                };
                chain.push(Part {
                    kind: PartKind::Body,
                    length: follower_len,
                    diameter: fc_dia,
                    rear_diameter: None,
                    blunt_radius: None,
                    location: tail.follower_front,
                    rail_diameter: Some(opt_inches(
                        fol_rail_d,
                        &format!("bodytube '{fol_id}'.railGuideDiameter"),
                    )?),
                    rail_height: Some(opt_inches(
                        fol_rail_h,
                        &format!("bodytube '{fol_id}'.railGuideHeight"),
                    )?),
                    lug_diameter: Some(opt_inches(
                        fol_lug,
                        &format!("bodytube '{fol_id}'.launchLugDiameter"),
                    )?),
                    shoe_area: Some(shoe),
                    fin: primary_fin,
                    extra_fins: built_follower_fins,
                    smooth_boattail: false,
                });
            }
            TailKind::Boat => {
                let location = boat_loc.unwrap_or_else(|| next_station(&chain));
                chain.push(frustum(PartKind::Reducer, boat_len, boat_front, boat_rear, location, boat_smooth));
            }
            TailKind::Standalone => {
                let gi = tail.standalone.unwrap();
                match &v.components[gi] {
                    ComponentInput::Transition { id, length, aft_diameter, calibrated_location, .. } => {
                        let len = req_pos_inches(*length, &format!("transition '{id}'.length"))?;
                        let fore = tail.standalone_front;
                        let aft = req_inches(*aft_diameter, &format!("transition '{id}'.aftDiameter"))?;
                        let location = opt_station(*calibrated_location, &format!("transition '{id}'.noseStationM"))?
                            .unwrap_or_else(|| next_station(&chain));
                        chain.push(frustum(PartKind::Expansion, len, fore, aft, location, false));
                    }
                    _ => unreachable!(),
                }
            }
        }
    }

    // Multi-section continuation (2-stage booster stacks, multi-transition
    // profiles, body tubes following transitions/reducers). Never runs when
    // the standard sustainer + tail grammar already consumed all components,
    // preserving bit-for-bit parity for single-stage designs.
    if tail.pos < externals.len() {
        let mut ext_pos = tail.pos;
        let mut ext_running = tail.running;
        let mut ext_cursor = next_station(&chain);
        let mut last_body_tube_front = if tail.follower.is_some() {
            tail.follower_front
        } else {
            last_tube_front
        };
        while ext_pos < externals.len() {
            let gi = externals[ext_pos];
            match &v.components[gi] {
                ComponentInput::BodyTube { .. } => {
                    let mut seg_front = ext_cursor;
                    let mut seg_len = 0.0;
                    let mut seg_rail_d = 0.0;
                    let mut seg_rail_h = 0.0;
                    let mut seg_lug = 0.0;
                    let mut seg_shoe = 0.0;
                    let mut seg_fins: Vec<AttachedFin> = Vec::new();
                    let mut seg_last_tube_front = ext_cursor;
                    let mut first_tube = true;
                    let mut next_ext_running = ext_running;
                    while ext_pos < externals.len() {
                        let c_gi = externals[ext_pos];
                        match &v.components[c_gi] {
                            ComponentInput::BodyTube { id, length, outer_diameter, rail_guide_diameter, rail_guide_height, launch_lug_diameter, launch_shoe_area, calibrated_location } => {
                                let len = req_inches(*length, &format!("bodytube '{id}'.length"))?;
                                req_inches(*outer_diameter, &format!("bodytube '{id}'.outerDiameter"))?;
                                let tube_front = opt_station(*calibrated_location, &format!("bodytube '{id}'.noseStationM"))?
                                    .unwrap_or(ext_cursor);
                                if first_tube {
                                    seg_front = tube_front;
                                    first_tube = false;
                                } else if (tube_front - (seg_front + seg_len)).abs() > 1e-9 {
                                    return Err(CalibratedError::Unsupported(format!(
                                        "body tube '{id}' is not contiguous with the preceding normalized body run"
                                    )));
                                }
                                let shoe = match launch_shoe_area {
                                    None => 0.0,
                                    Some(a) => inches(*a, &format!("bodytube '{id}'.launchShoeArea"))? / INCH_M,
                                };
                                let prot = (
                                    opt_inches(*rail_guide_diameter, &format!("bodytube '{id}'.railGuideDiameter"))?,
                                    opt_inches(*rail_guide_height, &format!("bodytube '{id}'.railGuideHeight"))?,
                                    opt_inches(*launch_lug_diameter, &format!("bodytube '{id}'.launchLugDiameter"))?,
                                    shoe,
                                );
                                if prot.0 != 0.0 || prot.1 != 0.0 || prot.2 != 0.0 || prot.3 != 0.0 {
                                    if seg_rail_d != 0.0 || seg_rail_h != 0.0 || seg_lug != 0.0 || seg_shoe != 0.0 {
                                        return Err(CalibratedError::Unsupported(format!(
                                            "rail guide / launch lug / launch shoe inputs on more than one merged body tube (at '{id}')"
                                        )));
                                    }
                                    seg_rail_d = prot.0;
                                    seg_rail_h = prot.1;
                                    seg_lug = prot.2;
                                    seg_shoe = prot.3;
                                }
                                seg_len += len;
                                seg_last_tube_front = tube_front;
                                ext_cursor = ext_cursor.max(tube_front + len);
                                ext_pos += 1;
                            }
                            ComponentInput::TrapezoidFinSet { fin_count, span, root_chord, .. } => {
                                if is_small_non_structural_shroud(*fin_count, *span, *root_chord, ext_running * INCH_M) {
                                    ext_pos += 1;
                                    continue;
                                }
                                seg_fins.push(AttachedFin { index: c_gi, tube_front: seg_last_tube_front });
                                ext_pos += 1;
                            }
                            ComponentInput::Transition { id, length, fore_diameter, aft_diameter, calibrated_location, .. } => {
                                let (Some(len_m), Some(fore_m), Some(aft_m)) = (*length, *fore_diameter, *aft_diameter) else {
                                    break;
                                };
                                if !is_negligible_step_transition(
                                    len_m,
                                    fore_m,
                                    aft_m,
                                    ext_running * INCH_M,
                                    *calibrated_location,
                                    ext_pos + 1 < externals.len(),
                                ) {
                                    break;
                                }
                                let t_len = req_pos_inches(Some(len_m), &format!("transition '{id}'.length"))?;
                                req_inches(Some(fore_m), &format!("transition '{id}'.foreDiameter"))?;
                                let aft_in = req_inches(Some(aft_m), &format!("transition '{id}'.aftDiameter"))?;
                                let loc = opt_station(*calibrated_location, &format!("transition '{id}'.noseStationM"))?
                                    .unwrap_or(ext_cursor);
                                seg_len += t_len;
                                ext_cursor = ext_cursor.max(loc + t_len);
                                ext_pos += 1;
                                let is_flat = (aft_m - fore_m).abs() <= 0.0005 || (aft_m - ext_running * INCH_M).abs() <= 0.0005;
                                if !is_flat {
                                    next_ext_running = aft_in;
                                    break;
                                }
                            }
                            ComponentInput::EllipticalFinSet { .. } => {
                                return Err(CalibratedError::Unsupported(
                                    "elliptical fin sets are not supported by the calibrated method".into(),
                                ));
                            }
                            _ => break,
                        }
                    }
                    let mut built_fins: Vec<Fin> = Vec::with_capacity(seg_fins.len());
                    for a in &seg_fins {
                        built_fins.push(build_fin(a, seg_front + seg_len, ext_running, ext_running)?);
                    }
                    let primary_fin = if !built_fins.is_empty() {
                        Some(built_fins.remove(0))
                    } else {
                        None
                    };
                    chain.push(Part {
                        kind: PartKind::Body,
                        length: seg_len,
                        diameter: ext_running,
                        rear_diameter: None,
                        blunt_radius: None,
                        location: seg_front,
                        rail_diameter: Some(seg_rail_d),
                        rail_height: Some(seg_rail_h),
                        lug_diameter: Some(seg_lug),
                        shoe_area: Some(seg_shoe),
                        fin: primary_fin,
                        extra_fins: built_fins,
                        smooth_boattail: false,
                    });
                    last_body_tube_front = seg_last_tube_front;
                    ext_running = next_ext_running;
                }
                ComponentInput::Transition { id, length, fore_diameter, aft_diameter, shape, calibrated_location } => {
                    let t_len = req_pos_inches(*length, &format!("transition '{id}'.length"))?;
                    let fore = req_inches(*fore_diameter, &format!("transition '{id}'.foreDiameter"))?;
                    let aft = req_inches(*aft_diameter, &format!("transition '{id}'.aftDiameter"))?;
                    let loc = opt_station(*calibrated_location, &format!("transition '{id}'.noseStationM"))?
                        .unwrap_or(ext_cursor);
                    let len_m = length.unwrap_or(f64::NAN);
                    let fore_m = fore_diameter.unwrap_or(f64::NAN);
                    let aft_m = aft_diameter.unwrap_or(f64::NAN);
                    if is_negligible_step_transition(
                        len_m,
                        fore_m,
                        aft_m,
                        ext_running * INCH_M,
                        *calibrated_location,
                        ext_pos + 1 < externals.len(),
                    ) {
                        if let Some(last) = chain.last_mut().filter(|p| p.kind == PartKind::Body) {
                            last.length += t_len;
                        } else {
                            chain.push(Part {
                                kind: PartKind::Body,
                                length: t_len,
                                diameter: ext_running,
                                rear_diameter: None,
                                blunt_radius: None,
                                location: loc,
                                rail_diameter: Some(0.0),
                                rail_height: Some(0.0),
                                lug_diameter: Some(0.0),
                                shoe_area: Some(0.0),
                                fin: None,
                                extra_fins: Vec::new(),
                                smooth_boattail: false,
                            });
                        }
                        let is_flat = (aft_m - fore_m).abs() <= 0.0005 || (aft_m - ext_running * INCH_M).abs() <= 0.0005;
                        if !is_flat {
                            ext_running = aft;
                        }
                    } else if aft > ext_running {
                        let followed_by_tube = ext_pos + 1 < externals.len()
                            && matches!(v.components[externals[ext_pos + 1]], ComponentInput::BodyTube { .. });
                        let next_dia = if followed_by_tube { ext_running + (aft - fore) } else { aft };
                        chain.push(frustum(PartKind::Expansion, t_len, ext_running, next_dia, loc, false));
                        ext_running = next_dia;
                    } else if aft < ext_running {
                        let smooth = is_smooth_boattail_shape(shape.as_deref());
                        chain.push(frustum(PartKind::Reducer, t_len, ext_running, aft, loc, smooth));
                        ext_running = aft;
                    } else {
                        return Err(flat_error(gi));
                    }
                    ext_cursor = ext_cursor.max(loc + t_len);
                    ext_pos += 1;
                }
                ComponentInput::TrapezoidFinSet { fin_count, span, root_chord, .. } => {
                    if is_small_non_structural_shroud(*fin_count, *span, *root_chord, ext_running * INCH_M) {
                        ext_pos += 1;
                        continue;
                    }
                    // Trailing fin set listed after a terminal reducer attaches
                    // to the last Body part before it, anchored to the last
                    // body tube's front station (matching line 1072 / line 748).
                    let Some(parent_part) = chain.iter_mut().rev().find(|p| p.kind == PartKind::Body) else {
                        return Err(CalibratedError::Unsupported(format!(
                            "fin set '{}' does not follow a body tube",
                            fin_id(&v.components, gi)
                        )));
                    };
                    let attached = AttachedFin { index: gi, tube_front: last_body_tube_front };
                    let built = build_fin(
                        &attached,
                        parent_part.location + parent_part.length,
                        parent_part.diameter,
                        parent_part.diameter,
                    )?;
                    if parent_part.fin.is_none() {
                        parent_part.fin = Some(built);
                    } else {
                        parent_part.extra_fins.push(built);
                    }
                    ext_pos += 1;
                }
                ComponentInput::EllipticalFinSet { .. } => {
                    return Err(CalibratedError::Unsupported(
                        "elliptical fin sets are not supported by the calibrated method".into(),
                    ));
                }
                _ => {
                    return Err(CalibratedError::Unsupported(format!(
                        "unsupported component '{}' of type '{}' after the sustainer chain",
                        comp_id(&v.components, gi),
                        comp_kind(&v.components, gi)
                    )));
                }
            }
        }
    }

    let sustainer_length: f64 = chain.iter().map(|p| p.length).sum();
    let mut max_diameter: f64 = 0.0;
    for part in &chain {
        max_diameter = max_diameter.max(part.diameter).max(part.aft_diameter());
    }
    let first_diameter = chain[0].diameter;
    let base_diameter = chain.last().map_or(first_diameter, Part::aft_diameter);

    Ok(Design {
        nose_shape,
        nose_power_law_exponent: resolved_exponent,
        nose_ogive_radius_ratio: resolved_ogive_ratio,
        surface,
        turbulence,
        sustainer_nozzle,
        chain,
        sustainer_length,
        max_diameter,
        first_diameter,
        base_diameter,
        mach_alt: Vec::new(),
        transonic_boattail_model: v
            .transonic_boattail_model
            .unwrap_or(TransonicBoattailModel::RansMatrixA),
    })
}

#[cfg(test)]
mod from_vehicle_unit_tests {
    use super::*;

    fn simple_vehicle() -> VehicleInput {
        VehicleInput {
            surface_finish: Some("Smooth (Zero Roughness)".to_string()),
            force_turbulent_flow: Some(false),
            nozzle_exit_diameter: None,
            transonic_boattail_model: None,
            components: vec![
                ComponentInput::Nosecone {
                    id: "nose".to_string(),
                    shape: "ogive".to_string(),
                    exact_shape: None,
                    length: Some(0.3),
                    base_diameter: Some(0.075),
                    tip_radius: None,
                    power_law_exponent: None,
                    ogive_radius_ratio: None,
                    calibrated_location: None,
                },
                ComponentInput::BodyTube {
                    id: "a".to_string(),
                    length: Some(1.0),
                    outer_diameter: Some(0.075),
                    rail_guide_diameter: None,
                    rail_guide_height: None,
                    launch_lug_diameter: None,
                    launch_shoe_area: None,
                    calibrated_location: None,
                },
            ],
        }
    }

    use crate::calibrated::{component_values, evaluate, CpMethod, EvalOptions};

    fn polygon(points: &[(f64, f64)], section: &str) -> VehicleInput {
        let mut v = simple_vehicle();
        v.components.push(ComponentInput::FreeformFinSet {
            id: "fin".into(),
            fin_count: 4.0,
            points: points.iter().map(|&(x, y)| FinPoint { x, y }).collect(),
            thickness: Some(0.005),
            cross_section: section.into(),
            axial_offset: Some(0.74),
            airfoil_section: None,
            leading_edge_bevel: None,
            trailing_edge_bevel: None,
            leading_edge_radius: None,
        });
        v
    }

    fn options(mach: f64, method: CpMethod) -> EvalOptions {
        EvalOptions { mach, method, alpha_deg: 4.0, nozzle_exit_in: None, altitude_ft: Some(1000.0), site: None }
    }

    #[test]
    fn freeform_trapezoid_matches_native_across_regimes() {
        for section in ["square", "rounded", "airfoil", "double_wedge"] {
            let v = polygon(&[(0.0, 0.0), (0.04, 0.05), (0.08, 0.10), (0.13, 0.10), (0.16, 0.0)], section);
            let polygon_design = design_from_vehicle(&v).unwrap();
            let mut native = simple_vehicle();
            // Symmetric double-wedge default bevel is half the mean chord: 0.25 * (0.16 + 0.05) = 0.0525 m.
            let bevel = (section == "double_wedge").then_some(0.0525);
            native.components.push(ComponentInput::TrapezoidFinSet {
                id: "fin".into(),
                fin_count: 4.0,
                root_chord: Some(0.16),
                tip_chord: Some(0.05),
                sweep_length: Some(0.08),
                span: Some(0.10),
                thickness: Some(0.005),
                cross_section: section.into(),
                axial_offset: Some(0.74),
                airfoil_section: None,
                leading_edge_bevel: bevel,
                trailing_edge_bevel: bevel,
                leading_edge_radius: None,
            });
            let reference = design_from_vehicle(&native).unwrap();
            for method in [CpMethod::Barrowman, CpMethod::Rogers] {
                for mach in [0.25, 0.8, 0.9, 0.98, 1.05, 1.2, 2.5, 5.0] {
                    let opts = options(mach, method);
                    let a = evaluate(&polygon_design, &opts).unwrap();
                    let b = evaluate(&reference, &opts).unwrap();
                    for (actual, expected) in [
                        (a.cd, b.cd),
                        (a.cd_power_on, b.cd_power_on),
                        (a.cn_alpha04, b.cn_alpha04),
                        (a.cp_in, b.cp_in),
                        (a.cp04_in, b.cp04_in),
                    ] {
                        assert!(
                            (actual - expected).abs() < 1e-9,
                            "{section} M{mach} {method:?}: {actual} vs {expected}"
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn freeform_crank_integrates_area_and_moments_and_runs_the_sweep() {
        // Piecewise chords 0.16 -> 0.14 -> 0.04 over two equal intervals.
        let points = [(0.0, 0.0), (-0.02, 0.05), (0.06, 0.10), (0.10, 0.10), (0.12, 0.05), (0.16, 0.0)];
        for section in ["square", "rounded", "airfoil", "double_wedge"] {
            let design = design_from_vehicle(&polygon(&points, section)).unwrap();
            let fin = design.chain[1].fin.as_ref().unwrap();
            let p = fin.freeform().unwrap().geometry;
            assert!((p.area * INCH_M.powi(2) - 0.012).abs() < 1e-14);
            assert!((p.mac_span * INCH_M - 1.0 / 24.0).abs() < 1e-14);
            assert!((p.tip_chord * INCH_M - 0.04).abs() < 1e-14);
            let slots = component_values(&design, false).unwrap();
            let slot = slots.comps.iter().find(|c| c.p > 0.0).unwrap();
            assert!((slot.s - fin.leading_edge - p.mac_lead - p.mac_length / 4.0).abs() < 1e-12);
            for i in 0..=60 {
                let pt = evaluate(&design, &options(i as f64 / 10.0, CpMethod::Rogers)).unwrap();
                assert!(
                    pt.cd.is_finite() && pt.cd > 0.0 && pt.cn_alpha04.is_finite() && pt.cp_in.is_finite(),
                    "{section} {i}: {pt:?}"
                );
                if i == 20 {
                    let c = pt.components.unwrap();
                    assert!(c.fin_friction_pressure_sup.unwrap() > 0.0);
                    assert!(c.fin_interference_sup.unwrap() > 0.0);
                    assert!(c.fin_interference > 0.0);
                    if section == "square" {
                        let cos2 = 0.5 / (1.0 + 0.4_f64.powi(2)) + 0.5 / (1.0 + 1.6_f64.powi(2));
                        let expected = crate::aero::square_fin_leading_edge_pressure(2.0)
                            * cos2
                            * fin.thickness
                            * fin.span
                            * 4.0
                            / slots.reference.ce;
                        assert!((c.fin_interference_sup.unwrap() - expected).abs() < 1e-12);
                    }
                }
            }
        }
    }

    #[test]
    fn freeform_pointed_tip_and_collinear_subdivision_preserve_loads() {
        let points = [(0.0, 0.0), (0.02, 0.04), (0.07, 0.10), (0.11, 0.08), (0.15, 0.04), (0.16, 0.0)];
        let mut split = points.to_vec();
        split.insert(1, (0.01, 0.02));
        for section in ["square", "airfoil"] {
            let mut a = design_from_vehicle(&polygon(&points, section)).unwrap();
            let mut b = design_from_vehicle(&polygon(&split, section)).unwrap();
            assert_eq!(a.chain[1].fin.as_ref().unwrap().tip, 0.0);
            for mode in [TransonicBoattailModel::RansMatrixA, TransonicBoattailModel::LegacyOracle] {
                a.transonic_boattail_model = mode;
                b.transonic_boattail_model = mode;
                for mach in [0.5, 0.97, 1.1, 3.0] {
                    let opts = options(mach, CpMethod::Barrowman);
                    let x = evaluate(&a, &opts).unwrap();
                    let y = evaluate(&b, &opts).unwrap();
                    assert!((x.cd - y.cd).abs() < 1e-10);
                    assert!((x.cn_alpha04 - y.cn_alpha04).abs() < 1e-10);
                    assert!((x.cp04_in - y.cp04_in).abs() < 1e-10);
                }
            }
        }
    }

    #[test]
    fn freeform_invalid_outlines_fail_before_attachment() {
        for points in
            [vec![(0.0, 0.0), (0.1, 0.1), (0.02, 0.1), (0.12, 0.0)], vec![(0.0, 0.0), (0.1, 0.0), (0.12, 0.0)]]
        {
            assert!(matches!(design_from_vehicle(&polygon(&points, "square")),
                Err(CalibratedError::Design(msg)) if msg.contains("fin set 'fin'")));
        }
    }

    #[test]
    fn minimal_vehicle_builds_chain() {
        let d = design_from_vehicle(&simple_vehicle()).unwrap();
        assert_eq!(d.chain.len(), 2);
        assert_eq!(d.mach_alt.len(), 0);
        assert!(!d.turbulence);
    }

    #[test]
    fn junction_step_normalizes_to_the_running_diameter() {
        let mut v = simple_vehicle();
        match &mut v.components[1] {
            // Nose base 0.075 against a 0.0712 body: a raw junction step.
            ComponentInput::BodyTube { outer_diameter, .. } => *outer_diameter = Some(0.0712),
            _ => unreachable!(),
        }
        // Engine load-time junction rule (ar.cs j()): the body tube takes the
        // running diameter (the nose base), so the step never reaches the chain.
        let d = design_from_vehicle(&v).unwrap();
        assert!((d.chain[1].diameter - d.chain[0].diameter).abs() < 1e-12);
        assert!((d.chain[1].diameter - 0.075 / INCH_M).abs() < 1e-9);
    }

    #[test]
    fn fin_after_boattail_following_fincan_anchors_to_follower_tube() {
        // [nose, tube1, expansion, tube2 (follower), boattail, trailing fin]
        let v = VehicleInput {
            components: vec![
                ComponentInput::Nosecone {
                    id: "nose".into(),
                    shape: "ogive".into(),
                    exact_shape: None,
                    length: Some(0.20),
                    base_diameter: Some(0.05),
                    tip_radius: None,
                    power_law_exponent: None,
                    ogive_radius_ratio: None,
                    calibrated_location: None,
                },
                ComponentInput::BodyTube {
                    id: "tube1".into(),
                    length: Some(0.40),
                    outer_diameter: Some(0.05),
                    rail_guide_diameter: None,
                    rail_guide_height: None,
                    launch_lug_diameter: None,
                    launch_shoe_area: None,
                    calibrated_location: None,
                },
                ComponentInput::Transition {
                    id: "exp".into(),
                    length: Some(0.10),
                    fore_diameter: Some(0.05),
                    aft_diameter: Some(0.08),
                    shape: None,
                    calibrated_location: None,
                },
                ComponentInput::BodyTube {
                    id: "tube2".into(),
                    length: Some(0.50),
                    outer_diameter: Some(0.08),
                    rail_guide_diameter: None,
                    rail_guide_height: None,
                    launch_lug_diameter: None,
                    launch_shoe_area: None,
                    calibrated_location: None,
                },
                ComponentInput::Transition {
                    id: "boat".into(),
                    length: Some(0.10),
                    fore_diameter: Some(0.08),
                    aft_diameter: Some(0.05),
                    shape: None,
                    calibrated_location: None,
                },
                ComponentInput::TrapezoidFinSet {
                    id: "fins".into(),
                    fin_count: 4.0,
                    root_chord: Some(0.12),
                    tip_chord: Some(0.06),
                    span: Some(0.08),
                    sweep_length: Some(0.04),
                    thickness: Some(0.003),
                    cross_section: "square".into(),
                    axial_offset: Some(0.38),
                    airfoil_section: None,
                    leading_edge_bevel: None,
                    trailing_edge_bevel: None,
                    leading_edge_radius: None,
                },
            ],
            ..VehicleInput::default()
        };
        let d = design_from_vehicle(&v).unwrap();
        let follower = d.chain.iter().rev().find(|p| p.kind == PartKind::Body).unwrap();
        let fin = follower.fin.as_ref().expect("fin should attach to follower body tube");
        // Follower starts at 0.20 + 0.40 + 0.10 = 0.70 m; axial_offset = 0.38 m => LE = 1.08 m.
        let expected_le_in = (0.20 + 0.40 + 0.10 + 0.38) / INCH_M;
        assert!(
            (fin.leading_edge - expected_le_in).abs() < 1e-9,
            "expected LE {expected_le_in} in, got {} in",
            fin.leading_edge
        );
    }

    #[test]
    fn consecutive_expansion_and_reducer_preserve_order_and_base_diameter() {
        // [nose, tube 50mm, standalone expansion 50->60mm, reducer 60->40mm]
        let v = VehicleInput {
            components: vec![
                ComponentInput::Nosecone {
                    id: "nose".into(),
                    shape: "ogive".into(),
                    exact_shape: None,
                    length: Some(0.20),
                    base_diameter: Some(0.05),
                    tip_radius: None,
                    power_law_exponent: None,
                    ogive_radius_ratio: None,
                    calibrated_location: None,
                },
                ComponentInput::BodyTube {
                    id: "tube".into(),
                    length: Some(0.40),
                    outer_diameter: Some(0.05),
                    rail_guide_diameter: None,
                    rail_guide_height: None,
                    launch_lug_diameter: None,
                    launch_shoe_area: None,
                    calibrated_location: None,
                },
                ComponentInput::Transition {
                    id: "exp".into(),
                    length: Some(0.10),
                    fore_diameter: Some(0.05),
                    aft_diameter: Some(0.06),
                    shape: None,
                    calibrated_location: None,
                },
                ComponentInput::Transition {
                    id: "red".into(),
                    length: Some(0.10),
                    fore_diameter: Some(0.06),
                    aft_diameter: Some(0.04),
                    shape: None,
                    calibrated_location: None,
                },
            ],
            ..VehicleInput::default()
        };
        let d = design_from_vehicle(&v).unwrap();
        assert_eq!(d.chain.len(), 4);
        assert_eq!(d.chain[2].kind, PartKind::Expansion);
        assert_eq!(d.chain[3].kind, PartKind::Reducer);
        assert!((d.chain[2].location - 0.60 / INCH_M).abs() < 1e-9);
        assert!((d.chain[3].location - 0.70 / INCH_M).abs() < 1e-9);
        assert!((d.chain[3].aft_diameter() - 0.04 / INCH_M).abs() < 1e-9);
    }
}
