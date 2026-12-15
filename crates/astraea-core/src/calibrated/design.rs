//! Model input of the calibrated method (mirror of TS `CalibratedDesign`).
//!
//! Exactly the fields the aero passes read. Lengths in inches, stations from
//! the nose tip. The TS side serialises corpus designs to
//! `extract/native-runs/corpus/<slug>/design.json`; names below map 1:1 to
//! those JSON keys (camelCase there, snake_case here).

use super::CalibratedError;
use crate::fin_planform::{FreeformPlanform, Strip};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NoseShape {
    TangentOgive,
    VonKarmanOgive,
    LvHaack,
    Conical,
    Parabolic,
    Elliptical,
    PowerLaw,
    SecantOgive,
}

impl NoseShape {
    /// calibrated's display name (CDX1 `NoseCone.Shape`).
    pub fn from_calibrated_name(name: &str) -> Result<Self, CalibratedError> {
        Ok(match name {
            "Tangent Ogive" => NoseShape::TangentOgive,
            "Von Karman Ogive" => NoseShape::VonKarmanOgive,
            "LV-Haack" => NoseShape::LvHaack,
            "Conical" => NoseShape::Conical,
            "Parabolic" => NoseShape::Parabolic,
            "Elliptical" => NoseShape::Elliptical,
            "Power Law" => NoseShape::PowerLaw,
            "Secant Ogive" => NoseShape::SecantOgive,
            other => return Err(CalibratedError::Unsupported(format!("unsupported NoseCone shape: {other}"))),
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SurfaceFinish {
    SmoothZeroRoughness,
    Polished,
    SheetMetal,
    SmoothPaint,
    CamouflagePaint,
    RoughCamouflagePaint,
    GalvanizedMetal,
    CastIronVeryRough,
}

impl SurfaceFinish {
    pub fn from_calibrated_name(name: &str) -> Result<Self, CalibratedError> {
        Ok(match name {
            "Smooth (Zero Roughness)" => SurfaceFinish::SmoothZeroRoughness,
            "Polished" => SurfaceFinish::Polished,
            "Sheet Metal" => SurfaceFinish::SheetMetal,
            "Smooth Paint" => SurfaceFinish::SmoothPaint,
            "Camouflage Paint" => SurfaceFinish::CamouflagePaint,
            "Rough Camouflage Paint" => SurfaceFinish::RoughCamouflagePaint,
            "Galvanized Metal" => SurfaceFinish::GalvanizedMetal,
            "Cast Iron (Very Rough)" => SurfaceFinish::CastIronVeryRough,
            other => return Err(CalibratedError::Unsupported(format!("unknown surface finish: {other}"))),
        })
    }

    /// Equivalent sand roughness (inches) — TS `ROUGHNESS`.
    pub fn roughness_in(self) -> f64 {
        match self {
            SurfaceFinish::SmoothZeroRoughness => 0.0,
            SurfaceFinish::Polished => 5e-05,
            SurfaceFinish::SheetMetal => 0.00016,
            SurfaceFinish::SmoothPaint => 0.00025,
            SurfaceFinish::CamouflagePaint => 0.0004,
            SurfaceFinish::RoughCamouflagePaint => 0.0012,
            SurfaceFinish::GalvanizedMetal => 0.006,
            SurfaceFinish::CastIronVeryRough => 0.01,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Airfoil {
    DoubleWedge,
    Hexagonal,
    SingleWedge,
    HexagonalBluntBase,
    Biconvex,
    SubsonicNaca,
    Rounded,
    Square,
    /// Section with a non-trapezoidal outline. Keeps existing Fin literals valid.
    Freeform(Box<FreeformSection>),
}

/// All calibrated lengths, including strip coordinates, are inches.
#[derive(Clone, Debug, PartialEq)]
pub struct FreeformSection {
    pub(crate) section: Airfoil,
    pub geometry: FreeformPlanform,
    pub(crate) strips: Vec<Strip>,
}

impl FreeformSection {
    /// Area inboard of the exposed root, extrapolating the innermost edges.
    pub(crate) fn extension(&self, distance: f64) -> f64 {
        let p = self.geometry;
        let width =
            if p.root_chord_slope > 0.0 { distance.min(p.root_chord / p.root_chord_slope) } else { distance };
        width * (p.root_chord - width * p.root_chord_slope / 2.0)
    }

    /// Remove the shielded span at the root for the supersonic lift model.
    pub(crate) fn exposed(&self, y: f64) -> (f64, f64, f64) {
        if y < 0.0 {
            let p = self.geometry;
            return (
                y * p.root_le_slope,
                (p.root_chord + y * p.root_chord_slope).max(0.0),
                p.area + self.extension(-y),
            );
        }
        let mut area = 0.0;
        let mut root = None;
        for strip in &self.strips {
            let dy = (y - strip.y).max(0.0);
            if dy >= strip.height {
                continue;
            }
            let chord = strip.chord + dy * strip.chord_slope;
            root.get_or_insert((strip.lead + dy * strip.le_slope, chord));
            let h = strip.height - dy;
            area += h * (chord + h * strip.chord_slope / 2.0);
        }
        let (lead, chord) = root.unwrap_or((self.geometry.tip_lead, self.geometry.tip_chord));
        (lead, chord, area)
    }
}

impl Fin {
    pub fn section(&self) -> Airfoil {
        match &self.airfoil {
            Airfoil::Freeform(f) => f.section.clone(),
            section => section.clone(),
        }
    }

    pub fn freeform(&self) -> Option<&FreeformSection> {
        match &self.airfoil {
            Airfoil::Freeform(f) => Some(f),
            _ => None,
        }
    }
}

impl Airfoil {
    pub fn from_calibrated_name(name: &str) -> Result<Self, CalibratedError> {
        Ok(match name {
            "Double Wedge" => Airfoil::DoubleWedge,
            "Hexagonal" => Airfoil::Hexagonal,
            "Single Wedge" => Airfoil::SingleWedge,
            "Hexagonal Blunt Base" => Airfoil::HexagonalBluntBase,
            "Biconvex" => Airfoil::Biconvex,
            "Subsonic NACA" => Airfoil::SubsonicNaca,
            "Rounded" => Airfoil::Rounded,
            "Square" => Airfoil::Square,
            other => return Err(CalibratedError::Unsupported(format!("unsupported fin airfoil section: {other}"))),
        })
    }

    /// Sharp-edged sections whose leading-edge bevel (fx1) sets the sweep/thickness factor.
    pub fn is_beveled(&self) -> bool {
        if let Self::Freeform(f) = self {
            return f.section.is_beveled();
        }
        matches!(
            self,
            Airfoil::DoubleWedge | Airfoil::Hexagonal | Airfoil::SingleWedge | Airfoil::HexagonalBluntBase | Airfoil::Biconvex
        )
    }
}

/// One fin set (TS `FinDesign`).
#[derive(Clone, Debug, PartialEq)]
pub struct Fin {
    pub chord: f64,
    pub tip: f64,
    pub sweep: f64,
    pub span: f64,
    pub thickness: f64,
    pub count: u32,
    pub airfoil: Airfoil,
    /// Raw CDX1 location, measured forward from the parent's aft end.
    pub location: f64,
    /// Leading-edge bevel length.
    pub fx1: f64,
    /// Trailing-edge bevel length (supersonic extra drag only).
    pub fx3: f64,
    pub le_radius: f64,
    /// Local body diameter at the fin (parent tube, or FinCan diameter).
    pub parent_diameter: f64,
    /// Tapered diameter at the fin trailing station (overhang onto a boattail).
    pub rear_diameter: f64,
    /// Nose-referenced leading-edge station of the fin root.
    pub leading_edge: f64,
}

/// Transonic drag-rise & supersonic boattail pressure-drag formulation.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum TransonicBoattailModel {
    /// Classic Rogers/RASAero piecewise-linear transonic ramp on `(0.90, 1.05)`
    /// and original `reducer_pressure_ao` boattail correlation. Preserves
    /// bit-for-bit parity with the TS oracle (`calibrated_oracle_parity`) and
    /// the 40-design RASAero engine corpus (`engine_corpus_parity`).
    #[default]
    LegacyOracle,
    /// Astraea 1.1 Matrix A RANS-calibrated model: component-decomposed `C¹`
    /// monotonic transonic S-curve on `(0.80, 1.05)`, Barrowman/Niskanen
    /// separated subsonic boattail pressure drag for steep reducers (`L/ΔD < 3`),
    /// and juncture-aware Ackeret supersonic boattail pressure-drag law
    /// (`M >= 1.05`). Bit-for-bit identical to `LegacyOracle` for all subsonic
    /// `M <= 0.80` without steep boattails (`L/ΔD < 3`).
    RansMatrixA,
}

impl TransonicBoattailModel {
    pub fn from_wire_name(name: &str) -> Result<Self, CalibratedError> {
        match name {
            "rans_matrix_a" => Ok(Self::RansMatrixA),
            "classic_oracle" => Ok(Self::LegacyOracle),
            other => Err(CalibratedError::Design(format!(
                "unknown transonicBoattailModel '{other}' (expected 'rans_matrix_a' or 'classic_oracle')"
            ))),
        }
    }

    pub fn as_wire_name(self) -> &'static str {
        match self {
            Self::RansMatrixA => "rans_matrix_a",
            Self::LegacyOracle => "classic_oracle",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PartKind {
    Nose,
    Body,
    Expansion,
    Reducer,
}

impl PartKind {
    pub fn from_calibrated_name(name: &str) -> Result<Self, CalibratedError> {
        Ok(match name {
            "nose" => PartKind::Nose,
            "body" => PartKind::Body,
            "expansion" => PartKind::Expansion,
            "reducer" => PartKind::Reducer,
            other => return Err(CalibratedError::Unsupported(format!("unsupported chain part type: {other}"))),
        })
    }
}

/// One sustainer chain part (TS `CalibratedComponent`). Optional TS fields are
/// `None` exactly where the TS object omits them.
#[derive(Clone, Debug, PartialEq)]
pub struct Part {
    pub kind: PartKind,
    pub length: f64,
    pub diameter: f64,
    /// Aft diameter of expansion/reducer frustums.
    pub rear_diameter: Option<f64>,
    pub blunt_radius: Option<f64>,
    pub location: f64,
    pub rail_diameter: Option<f64>,
    pub rail_height: Option<f64>,
    pub lug_diameter: Option<f64>,
    pub shoe_area: Option<f64>,
    pub fin: Option<Fin>,
    /// Additional fin sets attached to this same body part (e.g., forward
    /// canards + aft main fins, or same-diameter upper + booster fin sets).
    /// Empty for every single-fin-set body part so existing single-fin paths
    /// stay bit-for-bit identical.
    pub extra_fins: Vec<Fin>,
    /// True for smooth zero-slope curved boattails (e.g., Karman/ogive
    /// transitions) vs sharp-juncture conical transitions (`false`, default).
    /// Used only by `TransonicBoattailModel::RansMatrixA`.
    pub smooth_boattail: bool,
}

impl Part {
    /// Aft diameter: `rear_diameter` for frustums, else `diameter` (TS `rearDiameter ?? diameter`).
    pub fn aft_diameter(&self) -> f64 {
        self.rear_diameter.unwrap_or(self.diameter)
    }

    /// Iterate over every fin set attached to this part (primary first, then any extra fin sets).
    pub fn fins(&self) -> impl Iterator<Item = &Fin> {
        self.fin.iter().chain(self.extra_fins.iter())
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MachAlt {
    pub mach: f64,
    pub alt_ft: f64,
}

/// TS `CalibratedDesign`.
#[derive(Clone, Debug, PartialEq)]
pub struct Design {
    pub nose_shape: NoseShape,
    /// CDX1 PowerLaw exponent, required when `nose_shape` is `PowerLaw`.
    pub nose_power_law_exponent: Option<f64>,
    /// Secant ogive radius ratio `k = rho / rho_tan >= 1.0` (default `1.5`),
    /// used when `nose_shape` is `SecantOgive`.
    pub nose_ogive_radius_ratio: Option<f64>,
    pub surface: SurfaceFinish,
    pub turbulence: bool,
    /// Sustainer nozzle exit diameter (in); 0 when absent.
    pub sustainer_nozzle: f64,
    /// Ordered sustainer model chain (nose + shrunk bodies + expansions + reducers + followers).
    pub chain: Vec<Part>,
    /// Sustainer wetted length be.
    pub sustainer_length: f64,
    /// Max model diameter cd.
    pub max_diameter: f64,
    /// First-part base diameter cc.
    pub first_diameter: f64,
    /// Last-part base diameter cb.
    pub base_diameter: f64,
    /// Mach-altitude ladder, sorted by Mach.
    pub mach_alt: Vec<MachAlt>,
    /// Transonic drag-rise & supersonic boattail pressure-drag model.
    pub transonic_boattail_model: TransonicBoattailModel,
}

impl Design {
    /// Validated CDX1 exponent for a Power Law nose.
    pub fn power_law_exponent(&self) -> Result<f64, CalibratedError> {
        match self.nose_power_law_exponent {
            Some(d) if d.is_finite() && (0.0..=1.0).contains(&d) => Ok(d),
            Some(d) => Err(CalibratedError::Unsupported(format!(
                "Power Law exponent outside the engine range [0, 1]: {d}"
            ))),
            None => Err(CalibratedError::Unsupported(
                "power-law nose requires its exponent".into(),
            )),
        }
    }

    /// Validated Secant Ogive radius ratio `k >= 1.0` (defaults to `1.5` when absent).
    pub fn ogive_radius_ratio(&self) -> Result<f64, CalibratedError> {
        let k = self
            .nose_ogive_radius_ratio
            .unwrap_or(crate::nose_geometry::DEFAULT_OGIVE_RADIUS_RATIO);
        if k.is_finite() && k >= 1.0 {
            Ok(k)
        } else {
            Err(CalibratedError::Design(format!(
                "Secant Ogive radius ratio must be finite and >= 1.0 (got {k})"
            )))
        }
    }
    /// Total number of active fin sets across all parts in the design chain.
    pub fn total_fin_sets(&self) -> usize {
        self.chain
            .iter()
            .filter(|p| p.kind == PartKind::Body || p.kind == PartKind::Reducer)
            .map(|p| p.fins().filter(|f| f.count != 0 && f.chord != 0.0).count())
            .sum()
    }
}

/// Interpolated evaluation altitude (ft) for a Mach number on the ladder; 0 without one.
pub fn altitude_for_mach(design: &Design, mach: f64) -> f64 {
    let ladder = &design.mach_alt;
    let Some(first) = ladder.first() else { return 0.0 };
    if mach <= first.mach {
        return first.alt_ft;
    }
    for i in 1..ladder.len() {
        if mach <= ladder[i].mach {
            let prev = ladder[i - 1];
            let next = ladder[i];
            if next.mach == prev.mach {
                return next.alt_ft;
            }
            let t = (mach - prev.mach) / (next.mach - prev.mach);
            return prev.alt_ft + t * (next.alt_ft - prev.alt_ft);
        }
    }
    ladder[ladder.len() - 1].alt_ft
}
