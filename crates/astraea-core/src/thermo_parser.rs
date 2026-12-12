use super::data::{Interval, Species};

fn field(line: &str, from: usize, to: usize) -> &str {
    let end = to.min(line.len());
    if from >= end {
        ""
    } else {
        line[from..end].trim()
    }
}

fn num(s: &str) -> Result<f64, String> {
    if s.is_empty() {
        return Ok(0.0);
    }
    s.replace(['D', 'd'], "E")
        .parse::<f64>()
        .map_err(|e| format!("thermo: bad number '{}': {}", s, e))
}

pub fn parse(raw: &str) -> Result<Vec<Species>, String> {
    let lines: Vec<&str> = raw.lines().collect();
    let start = lines
        .iter()
        .position(|l| l.starts_with("thermo"))
        .ok_or("thermo: missing 'thermo' header")?
        + 2;
    let mut out = Vec::new();
    let mut reactants = false;
    let mut i = start;
    while i < lines.len() {
        let line = lines[i];
        if line.starts_with("END PRODUCTS") {
            reactants = true;
            i += 1;
            continue;
        }
        if line.starts_with("END REACTANTS") {
            break;
        }
        if line.starts_with('!') || line.trim().is_empty() {
            i += 1;
            continue;
        }
        let name = line.split_whitespace().next().unwrap_or("").to_string();
        let head = lines.get(i + 1).ok_or("thermo: truncated record")?;
        let n_int = num(field(head, 0, 2))? as usize;
        let mut elements = Vec::new();
        for k in 0..5 {
            let sym = field(head, 10 + 8 * k, 12 + 8 * k).to_uppercase();
            let cnt = num(field(head, 12 + 8 * k, 18 + 8 * k))?;
            if !sym.is_empty() && cnt != 0.0 {
                elements.push((sym, cnt));
            }
        }
        let condensed = num(field(head, 50, 52))? != 0.0;
        let mol_weight = num(field(head, 52, 65))?;
        let hf298 = num(field(head, 65, 80))?;
        let mut intervals = Vec::with_capacity(n_int);
        for k in 0..n_int {
            let base = i + 2 + 3 * k;
            let (tl, c1, c2) = (
                lines.get(base).ok_or("thermo: truncated interval")?,
                lines.get(base + 1).ok_or("thermo: truncated interval")?,
                lines.get(base + 2).ok_or("thermo: truncated interval")?,
            );
            let exps = field(tl, 23, 63);
            if !exps.starts_with("-2.0 -1.0  0.0  1.0  2.0  3.0  4.0") {
                return Err(format!("thermo: {} has non-standard exponents", name));
            }
            let mut a = [0.0; 7];
            for (j, slot) in a.iter_mut().enumerate().take(5) {
                *slot = num(field(c1, 16 * j, 16 * j + 16))?;
            }
            a[5] = num(field(c2, 0, 16))?;
            a[6] = num(field(c2, 16, 32))?;
            intervals.push(Interval {
                t_min: num(field(tl, 0, 11))?,
                t_max: num(field(tl, 11, 22))?,
                a,
                b1: num(field(c2, 48, 64))?,
                b2: num(field(c2, 64, 80))?,
            });
        }
        i += 2 + if n_int > 0 { 3 * n_int } else { 1 };
        out.push(Species {
            name,
            elements,
            condensed,
            mol_weight,
            hf298,
            intervals,
            reactant_only: reactants,
        });
    }
    Ok(out)
}
