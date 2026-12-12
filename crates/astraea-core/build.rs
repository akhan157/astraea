// Parse the reference text on the build host once. See thermo::unpack for
// the decoder. No generated files are checked in.
#[path = "src/thermo_data.rs"]
mod data;
#[path = "src/thermo_parser.rs"]
mod parser;

fn count(out: &mut Vec<u8>, n: usize) {
    out.extend(
        u16::try_from(n)
            .expect("thermo record too large")
            .to_le_bytes(),
    );
}

fn text(out: &mut Vec<u8>, s: &str) {
    count(out, s.len());
    out.extend(s.as_bytes());
}

fn main() {
    println!("cargo:rerun-if-changed=data/thermo-propellant.inp");
    println!("cargo:rerun-if-changed=src/thermo_parser.rs");
    println!("cargo:rerun-if-changed=src/thermo_data.rs");
    let db = parser::parse(include_str!("data/thermo-propellant.inp")).expect("thermo data");
    let mut out = Vec::new();
    count(&mut out, db.len());
    for s in db {
        text(&mut out, &s.name);
        out.extend([s.condensed as u8, s.reactant_only as u8]);
        out.extend(s.mol_weight.to_le_bytes());
        out.extend(s.hf298.to_le_bytes());
        count(&mut out, s.elements.len());
        for (name, amount) in s.elements {
            text(&mut out, &name);
            out.extend(amount.to_le_bytes());
        }
        count(&mut out, s.intervals.len());
        for row in s.intervals {
            for n in [row.t_min, row.t_max]
                .into_iter()
                .chain(row.a)
                .chain([row.b1, row.b2])
            {
                out.extend(n.to_le_bytes());
            }
        }
    }
    let dir = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::fs::write(dir.join("thermo.bin"), out).unwrap();
}
