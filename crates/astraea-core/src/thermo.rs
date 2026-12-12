//! NASA Glenn thermodynamic database (NASA-9 polynomials) — the species data
//! NASA CEA uses.
//!
//! Data: `data/thermo-propellant.inp`, a verbatim subset of CEA's `thermo.inp`
//! (McBride, Zehe & Gordon, NASA/TP-2002-211556) restricted to
//! propellant-relevant elements, ions dropped. Regenerate with
//! `scripts/build-thermo-subset.py`.
//!
//! Per species and temperature interval (NASA/TP-2002-211556 eqs. 2–4):
//! - cp/R = a1 T⁻² + a2 T⁻¹ + a3 + a4 T + a5 T² + a6 T³ + a7 T⁴
//! - H°/RT = −a1 T⁻² + a2 ln T / T + a3 + a4 T/2 + a5 T²/3 + a6 T³/4 + a7 T⁴/5 + b1/T
//! - S°/R = −a1 T⁻²/2 − a2 T⁻¹ + a3 ln T + a4 T + a5 T²/2 + a6 T³/3 + a7 T⁴/4 + b2
//!
//! H° is the absolute enthalpy (formation enthalpy at 298.15 K included);
//! the standard state is 1 bar.

use std::sync::OnceLock;

const PACKED: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/thermo.bin"));

/// Universal gas constant, J/(kmol·K) (CEA value).
pub const R: f64 = 8_314.51;
/// Standard-state pressure of the database, Pa (1 bar).
pub const P_STANDARD: f64 = 100_000.0;

#[path = "thermo_data.rs"]
mod data;
#[cfg(test)]
#[path = "thermo_parser.rs"]
mod parser;
pub use data::{Interval, Species};

impl Species {
    fn interval(&self, t: f64) -> &Interval {
        let iv = &self.intervals;
        if t <= iv[0].t_min {
            return &iv[0];
        }
        iv.iter().find(|i| t <= i.t_max).unwrap_or(&iv[iv.len() - 1])
    }

    /// cp/R at T.
    pub fn cp_r(&self, t: f64) -> f64 {
        let a = &self.interval(t).a;
        a[0] / (t * t) + a[1] / t + a[2] + t * (a[3] + t * (a[4] + t * (a[5] + t * a[6])))
    }

    /// H°/RT at T.
    pub fn h_rt(&self, t: f64) -> f64 {
        let i = self.interval(t);
        let a = &i.a;
        -a[0] / (t * t)
            + a[1] * t.ln() / t
            + a[2]
            + t * (a[3] / 2.0 + t * (a[4] / 3.0 + t * (a[5] / 4.0 + t * a[6] / 5.0)))
            + i.b1 / t
    }

    /// S°/R at T (1 bar).
    pub fn s_r(&self, t: f64) -> f64 {
        let i = self.interval(t);
        let a = &i.a;
        -a[0] / (2.0 * t * t) - a[1] / t
            + a[2] * t.ln()
            + t * (a[3] + t * (a[4] / 2.0 + t * (a[5] / 3.0 + t * a[6] / 4.0)))
            + i.b2
    }

    /// Temperature range covered by the fits, K.
    pub fn t_range(&self) -> (f64, f64) {
        (self.intervals[0].t_min, self.intervals[self.intervals.len() - 1].t_max)
    }

    /// Atoms of `element` (upper case) per molecule.
    pub fn count(&self, element: &str) -> f64 {
        self.elements
            .iter()
            .find(|(e, _)| e == element)
            .map(|(_, c)| *c)
            .unwrap_or(0.0)
    }
}

/// Standard atomic weights used by CEA (kg/kmol), upper-case symbols.
pub fn atomic_weight(element: &str) -> Option<f64> {
    Some(match element {
        "H" => 1.00794,
        "B" => 10.811,
        "C" => 12.0107,
        "N" => 14.0067,
        "O" => 15.9994,
        "F" => 18.9984032,
        "LI" => 6.941,
        "NA" => 22.989770,
        "MG" => 24.3050,
        "AL" => 26.981538,
        "S" => 32.065,
        "CL" => 35.453,
        "K" => 39.0983,
        "CA" => 40.078,
        "TI" => 47.867,
        "FE" => 55.845,
        "CU" => 63.546,
        "ZN" => 65.39,
        "SR" => 87.62,
        "BA" => 137.327,
        _ => return None,
    })
}

// The build script writes these records from the checked-in source. No
// external bytes are accepted. Preserve all float bits and original order.
fn unpack(mut bytes: &[u8]) -> Vec<Species> {
    fn take<const N: usize>(bytes: &mut &[u8]) -> [u8; N] {
        let (head, rest) = bytes.split_at(N);
        *bytes = rest;
        head.try_into().unwrap()
    }
    fn number(bytes: &mut &[u8]) -> f64 {
        f64::from_le_bytes(take(bytes))
    }
    fn count(bytes: &mut &[u8]) -> usize {
        u16::from_le_bytes(take(bytes)) as usize
    }
    fn text(bytes: &mut &[u8]) -> String {
        let n = count(bytes);
        let (head, rest) = bytes.split_at(n);
        *bytes = rest;
        std::str::from_utf8(head).unwrap().to_owned()
    }
    let mut db = Vec::with_capacity(count(&mut bytes));
    while !bytes.is_empty() {
        let name = text(&mut bytes);
        let [condensed, reactant_only] = take(&mut bytes);
        let mol_weight = number(&mut bytes);
        let hf298 = number(&mut bytes);
        let elements = (0..count(&mut bytes))
            .map(|_| (text(&mut bytes), number(&mut bytes)))
            .collect();
        let intervals = (0..count(&mut bytes))
            .map(|_| Interval {
                t_min: number(&mut bytes),
                t_max: number(&mut bytes),
                a: std::array::from_fn(|_| number(&mut bytes)),
                b1: number(&mut bytes),
                b2: number(&mut bytes),
            })
            .collect();
        db.push(Species {
            name, elements, intervals, mol_weight, hf298,
            condensed: condensed != 0, reactant_only: reactant_only != 0,
        });
    }
    db
}

/// The database is materialized once per engine instance.
pub fn database() -> &'static [Species] {
    static DB: OnceLock<Vec<Species>> = OnceLock::new();
    DB.get_or_init(|| unpack(PACKED))
}

/// Product species (gas and condensed with fits) built only from `elements`.
pub fn products_for(elements: &[String]) -> Vec<usize> {
    database()
        .iter()
        .enumerate()
        .filter(|(_, s)| {
            !s.reactant_only
                && !s.intervals.is_empty()
                && s.elements.iter().all(|(e, _)| elements.iter().any(|x| x == e))
        })
        .map(|(i, _)| i)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn find(name: &str) -> &'static Species {
        database().iter().find(|s| s.name == name).unwrap()
    }

    #[test]
    fn parses_whole_subset() {
        let db = database();
        let source = include_str!("../data/thermo-propellant.inp");
        assert_eq!(db, parser::parse(source).unwrap());
        assert!(db.len() > 900, "species parsed: {}", db.len());
        assert!(db.iter().any(|s| s.reactant_only));
        for s in db {
            assert!(s.mol_weight > 0.0, "{}", s.name);
            assert!(!s.elements.is_empty(), "{}", s.name);
        }
    }

    #[test]
    fn enthalpy_at_298_equals_heat_of_formation() {
        // H°(298.15)/R·T must reproduce the tabulated ΔHf (J/mol).
        for name in ["H2O", "CO2", "KCL(cr)", "AL2O3(a)", "N2", "KOH"] {
            let s = find(name);
            let h = s.h_rt(298.15) * R * 298.15 / 1000.0;
            assert!((h - s.hf298).abs() < 5.0, "{}: {} vs {}", name, h, s.hf298);
        }
    }

    #[test]
    fn known_values() {
        // JANAF: H2O(g) cp(1000 K) = 41.268 J/mol/K, S°(298.15) = 188.834.
        let w = find("H2O");
        assert!((w.cp_r(1000.0) * R / 1000.0 - 41.268).abs() < 0.05);
        assert!((w.s_r(298.15) * R / 1000.0 - 188.834).abs() < 0.05);
        let k = find("KNO3(a)");
        assert!(k.condensed);
        assert!((k.mol_weight - 101.1032).abs() < 1e-4);
    }

    #[test]
    fn molecular_weights_match_atomic_weights() {
        for s in database().iter().filter(|s| !s.reactant_only) {
            let mw: f64 = s
                .elements
                .iter()
                .map(|(e, c)| atomic_weight(e).unwrap() * c)
                .sum();
            assert!((mw - s.mol_weight).abs() / s.mol_weight < 1e-4, "{}", s.name);
        }
    }
}
