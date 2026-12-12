// The wire path may emit fields in a different order. Compare every decoded
// value with the native command path, including nested telemetry and errors.
use astraea_engine::{dispatch, dispatch_json};
use serde_json::{json, Value};

#[test]
fn wire_and_native_replies_agree() {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/telemetry-parity.json")).unwrap();
    let args = json!({
        "vehicle": fixture["vehicle"],
        "motor": fixture["motor"],
        "options": fixture["cases"][1]["options"],
    });
    for cmd in ["aggregate_mass", "simulate_flight", "unknown\"command"] {
        let wire: Value = serde_json::from_str(&dispatch_json(cmd, &args.to_string())).unwrap();
        let expected = match dispatch(cmd, &args) {
            Ok(value) => json!({ "ok": value }),
            Err(error) => {
                assert_eq!(cmd, "unknown\"command");
                json!({ "error": error })
            }
        };
        assert_eq!(wire, expected);
    }
}

#[test]
fn malformed_json_returns_an_error_envelope() {
    let wire: Value = serde_json::from_str(&dispatch_json("aggregate_mass", "{")).unwrap();
    assert!(wire["error"].as_str().unwrap().contains("not valid JSON"));
}
