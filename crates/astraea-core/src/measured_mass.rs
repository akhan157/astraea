//! Measured mass and CG overrides (collegiate 1.0).
//!
//! A team weighs and balances its rocket (or one section of it) and enters the
//! numbers. The measurement replaces the estimated mass properties of the parts
//! it covers, in either direction: a measured stage lighter than the sum of its
//! estimated parts is honoured exactly like a heavier one, and a CG measured
//! without a new weight moves only the CG.
//!
//! Semantics (OpenRocket's "override subcomponents" convention):
//! * the group's members are the listed component ids, or every component when
//!   the list is empty (the whole vehicle without its motor);
//! * a measured mass scales every member's mass by `measured / estimated`, so
//!   the group's estimated CG is kept until a measured CG is given;
//! * a measured CG (metres from the group's front station; the nose tip for the
//!   whole vehicle) shifts every member's mass station by the same distance, so
//!   the group's mass is unchanged and its CG lands on the measurement.
//!
//! Groups apply in order, so an inner group listed first is seen, already
//! corrected, by an outer group that contains it. Every input fails closed.

/// One measured group. `component_ids` empty = the whole vehicle.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct MeasuredMassGroup {
    pub name: String,
    pub component_ids: Vec<String>,
    /// Measured total mass of the group, kg (motor excluded).
    pub mass: Option<f64>,
    /// Measured CG, metres from the group's front station.
    pub cg_from_front: Option<f64>,
}

/// Apply `groups` to a rollup's per-component records in place.
///
/// `mass[i]` and `global_cg[i]` are updated; `start[i]`/`end[i]` are the
/// components' axial extents (unchanged). Returns an error naming the group on
/// any invalid measurement, unknown id or empty group.
pub fn apply_measured_groups(
    groups: &[MeasuredMassGroup],
    ids: &[&str],
    mass: &mut [f64],
    global_cg: &mut [f64],
    start: &[f64],
    end: &[f64],
) -> Result<(), String> {
    for g in groups {
        let label = if g.name.is_empty() { "measured mass" } else { g.name.as_str() };
        let members: Vec<usize> = if g.component_ids.is_empty() {
            (0..ids.len()).collect()
        } else {
            let mut out = Vec::with_capacity(g.component_ids.len());
            for want in &g.component_ids {
                match ids.iter().position(|id| id == want) {
                    Some(i) => {
                        if !out.contains(&i) {
                            out.push(i);
                        }
                    }
                    None => {
                        return Err(format!(
                            "vehicle geometry: measured group '{label}' names component '{want}', which is not in the vehicle"
                        ))
                    }
                }
            }
            out
        };
        if members.is_empty() {
            return Err(format!("vehicle geometry: measured group '{label}' covers no components"));
        }
        let m0: f64 = members.iter().map(|&i| mass[i]).sum();
        if !(m0 > 0.0) || !m0.is_finite() {
            return Err(format!("vehicle geometry: measured group '{label}' has no estimated mass to replace"));
        }
        if let Some(m) = g.mass {
            if !(m.is_finite() && m > 0.0) {
                return Err(format!(
                    "vehicle geometry: measured group '{label}' mass must be finite and positive (got {m})"
                ));
            }
            let k = m / m0;
            for &i in &members {
                mass[i] *= k;
            }
        }
        if let Some(cg) = g.cg_from_front {
            if !cg.is_finite() {
                return Err(format!("vehicle geometry: measured group '{label}' CG must be finite (got {cg})"));
            }
            let front = members.iter().map(|&i| start[i]).fold(f64::INFINITY, f64::min);
            let back = members.iter().map(|&i| end[i]).fold(f64::NEG_INFINITY, f64::max);
            let target = front + cg;
            if target < front - 1e-9 || target > back + 1e-9 {
                return Err(format!(
                    "vehicle geometry: measured group '{label}' CG {cg} m from its front lies outside its parts (0 to {:.4} m)",
                    back - front
                ));
            }
            let m: f64 = members.iter().map(|&i| mass[i]).sum();
            let x0 = members.iter().map(|&i| mass[i] * global_cg[i]).sum::<f64>() / m;
            let shift = target - x0;
            for &i in &members {
                global_cg[i] += shift;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(groups: &[MeasuredMassGroup]) -> Result<(Vec<f64>, Vec<f64>), String> {
        let ids = ["a", "b", "c"];
        let mut m = vec![1.0, 2.0, 1.0];
        let mut x = vec![0.1, 0.5, 0.9];
        apply_measured_groups(groups, &ids, &mut m, &mut x, &[0.0, 0.2, 0.8], &[0.2, 0.8, 1.0])?;
        Ok((m, x))
    }
    fn cg(m: &[f64], x: &[f64]) -> f64 {
        m.iter().zip(x).map(|(a, b)| a * b).sum::<f64>() / m.iter().sum::<f64>()
    }

    #[test]
    fn downward_mass_scales_and_keeps_cg() {
        let (m, x) = run(&[MeasuredMassGroup { mass: Some(2.0), ..Default::default() }]).unwrap();
        assert!((m.iter().sum::<f64>() - 2.0).abs() < 1e-12);
        assert!((cg(&m, &x) - 0.5).abs() < 1e-12);
    }

    #[test]
    fn cg_only_moves_cg_not_mass() {
        let (m, x) = run(&[MeasuredMassGroup { cg_from_front: Some(0.62), ..Default::default() }]).unwrap();
        assert!((m.iter().sum::<f64>() - 4.0).abs() < 1e-12);
        assert!((cg(&m, &x) - 0.62).abs() < 1e-12);
    }

    #[test]
    fn group_cg_is_from_its_front() {
        let g = MeasuredMassGroup { component_ids: vec!["b".into(), "c".into()], mass: Some(1.5), cg_from_front: Some(0.3), ..Default::default() };
        let (m, x) = run(&[g]).unwrap();
        assert_eq!(m[0], 1.0);
        assert!((m[1] + m[2] - 1.5).abs() < 1e-12);
        let gx = (m[1] * x[1] + m[2] * x[2]) / (m[1] + m[2]);
        assert!((gx - 0.5).abs() < 1e-12);
    }

    #[test]
    fn invalid_inputs_fail_closed() {
        assert!(run(&[MeasuredMassGroup { mass: Some(0.0), ..Default::default() }]).is_err());
        assert!(run(&[MeasuredMassGroup { mass: Some(f64::NAN), ..Default::default() }]).is_err());
        assert!(run(&[MeasuredMassGroup { cg_from_front: Some(2.0), ..Default::default() }]).is_err());
        assert!(run(&[MeasuredMassGroup { component_ids: vec!["zz".into()], mass: Some(1.0), ..Default::default() }]).is_err());
    }
}
