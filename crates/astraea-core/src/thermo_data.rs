//! Shared types and source reader for build-time packing and parity tests.
#[derive(Debug, Clone, PartialEq)]
pub struct Interval {
    pub t_min: f64,
    pub t_max: f64,
    pub a: [f64; 7],
    pub b1: f64,
    pub b2: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Species {
    pub name: String,
    /// Element symbols (upper case, e.g. "AL", "CL") with atom counts.
    pub elements: Vec<(String, f64)>,
    /// True for condensed (solid or liquid) phases.
    pub condensed: bool,
    /// Molecular weight, kg/kmol.
    pub mol_weight: f64,
    /// Heat of formation at 298.15 K, J/mol.
    pub hf298: f64,
    /// Polynomial intervals, sorted by temperature. Empty for reactant-only
    /// records that carry an assigned enthalpy but no fit.
    pub intervals: Vec<Interval>,
    /// True for records from the REACTANTS section (never a product).
    pub reactant_only: bool,
}
