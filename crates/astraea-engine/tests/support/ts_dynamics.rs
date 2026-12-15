//! Frozen TS oracle only. Production constructors use component dynamics.
use astraea_core::six_dof::{DampingGeometry, Vehicle};

pub fn apply(vehicle: &mut Vehicle) {
    vehicle.dry_inertia_b = None;
    vehicle.damping = DampingGeometry::reference(|v, rho, speed| {
        let r = v.ref_diameter / 2.0;
        let pitch = 0.5 * rho * speed * v.ref_area() * v.total_length * v.total_length * 1.5;
        let roll = 0.25 * rho * speed * v.ref_area() * r * r * 4.0;
        (pitch, roll)
    });
}
