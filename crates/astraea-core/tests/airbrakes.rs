//! Coverage-10pct R10 subsystem checks for the air-brake model.
use astraea_core::six_dof::{AirbrakeMode, Airbrakes};

fn brakes(mode: AirbrakeMode) -> Airbrakes {
    Airbrakes {
        ref_area_m2: 0.01,
        levels: vec![0.0, 1.0],
        machs: vec![0.1, 0.5],
        cd: vec![vec![0.0, 0.2], vec![1.0, 1.4]],
        mode,
        override_airframe: false,
    }
}

#[test]
fn cd_is_bilinear_and_clamped() {
    let b = brakes(AirbrakeMode::Schedule(vec![(0.0, 0.0), (1.0, 1.0)]));
    assert!((b.cd_at(0.5, 0.3) - 0.65).abs() < 1e-12);
    assert!((b.cd_at(1.0, 0.1) - 1.0).abs() < 1e-12);
    assert!((b.cd_at(2.0, 9.0) - 1.4).abs() < 1e-12, "clamped above the table");
    assert!((b.cd_at(-1.0, 0.0) - 0.0).abs() < 1e-12, "clamped below the table");
}

#[test]
fn schedule_interpolates_and_is_closed_outside() {
    let b = brakes(AirbrakeMode::Schedule(vec![(2.0, 0.0), (4.0, 1.0), (6.0, 1.0)]));
    let lvl = |t: f64| b.level(t, 100.0, 50.0, false, 1.2, 10.0, 0.01);
    assert_eq!(lvl(1.0), 0.0);
    assert!((lvl(3.0) - 0.5).abs() < 1e-12);
    assert_eq!(lvl(5.0), 1.0);
    assert_eq!(lvl(7.0), 0.0);
}

#[test]
fn controller_stays_closed_while_powered_or_descending_and_opens_on_overshoot() {
    let b = brakes(AirbrakeMode::TargetApogee { target_agl_m: 1000.0, band_m: 50.0 });
    assert_eq!(b.level(5.0, 500.0, 200.0, true, 1.2, 10.0, 0.01), 0.0, "powered");
    assert_eq!(b.level(5.0, 500.0, -1.0, false, 1.2, 10.0, 0.01), 0.0, "descending");
    assert_eq!(b.level(5.0, 990.0, 200.0, false, 1.2, 10.0, 0.01), 1.0, "large overshoot");
    assert_eq!(b.level(5.0, 100.0, 10.0, false, 1.2, 10.0, 0.01), 0.0, "short of target");
}

#[test]
fn validation_refuses_malformed_inputs() {
    let mut b = brakes(AirbrakeMode::Schedule(vec![(0.0, 0.5)]));
    assert!(b.validate().is_ok());
    b.levels = vec![0.1, 1.0];
    assert!(b.validate().is_err(), "levels must start at 0");
    let mut b = brakes(AirbrakeMode::Schedule(vec![(1.0, 0.5), (0.5, 0.5)]));
    assert!(b.validate().is_err(), "schedule times must rise");
    b.mode = AirbrakeMode::TargetApogee { target_agl_m: -5.0, band_m: 10.0 };
    assert!(b.validate().is_err());
}
