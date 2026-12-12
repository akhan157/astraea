//! Raw WebAssembly boundary: no bindings generator, just linear memory.
//!
//! The host allocates input buffers with `engine_alloc`, writes UTF-8 bytes,
//! calls `engine_call`, then reads the reply (`engine_reply_ptr` /
//! `engine_reply_len`) and frees what it allocated. One call at a time per
//! instance: each worker owns its own instance.

use std::cell::RefCell;

thread_local! {
    static REPLY: RefCell<String> = const { RefCell::new(String::new()) };
}

#[no_mangle]
pub extern "C" fn engine_alloc(len: usize) -> *mut u8 {
    let mut buf = Vec::<u8>::with_capacity(len.max(1));
    let ptr = buf.as_mut_ptr();
    std::mem::forget(buf);
    ptr
}

/// # Safety
/// `ptr`/`len` must come from one `engine_alloc(len)` call, freed once.
#[no_mangle]
pub unsafe extern "C" fn engine_free(ptr: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(ptr, 0, len.max(1)));
}

/// # Safety
/// Both ranges must be live `engine_alloc` buffers holding UTF-8.
#[no_mangle]
pub unsafe extern "C" fn engine_call(cmd_ptr: *const u8, cmd_len: usize, args_ptr: *const u8, args_len: usize) {
    let cmd = std::str::from_utf8(std::slice::from_raw_parts(cmd_ptr, cmd_len)).unwrap_or("");
    let args = std::str::from_utf8(std::slice::from_raw_parts(args_ptr, args_len)).unwrap_or("null");
    let reply = crate::dispatch_json(cmd, args);
    REPLY.with(|r| *r.borrow_mut() = reply);
}

#[no_mangle]
pub extern "C" fn engine_reply_ptr() -> *const u8 {
    REPLY.with(|r| r.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn engine_reply_len() -> usize {
    REPLY.with(|r| r.borrow().len())
}

// The original engine_call ABI remains available to JSON-only consumers.
// v1 transfers bounded telemetry as 26 little-endian doubles per sample.
// All other fields, including optional history, keep their JSON contract.
struct Packed(String, Vec<f64>);

impl crate::Output for Packed {
    fn encode<T: serde::Serialize>(value: T) -> Result<Self, String> {
        Ok(Self(String::encode(value)?, Vec::new()))
    }

    fn flight(mut value: crate::models::FlightResultDto) -> Result<Self, String> {
        let mut data = Vec::with_capacity(value.telemetry.len() * 26);
        for p in &value.telemetry {
            let row: [f64; 26] = [
                p.time, p.position.x, p.position.y, p.position.z,
                p.velocity.x, p.velocity.y, p.velocity.z, p.speed, p.mach,
                p.altitude, p.acceleration, p.angular_velocity.p, p.angular_velocity.q,
                p.angular_velocity.r, p.angle_of_attack_deg, p.q.w, p.q.x, p.q.y,
                p.q.z, p.pitch_deg, p.roll_deg, p.yaw_deg, p.drag, p.thrust,
                p.mass, p.dynamic_pressure,
            ];
            // Preserve serde_json's null representation of non-finite fields.
            if !row.iter().all(|x| x.is_finite()) {
                return Self::encode(value);
            }
            data.extend_from_slice(&row);
        }
        value.telemetry.clear();
        Ok(Self(String::encode(value)?, data))
    }
}

thread_local! {
    static SAMPLES: RefCell<Vec<f64>> = const { RefCell::new(Vec::new()) };
}

/// # Safety
/// Same allocation and lifetime requirements as engine_call. Both reply
/// buffers are borrowed until the next packed call on this instance.
#[no_mangle]
pub unsafe extern "C" fn engine_call_packed_v1(cmd_ptr: *const u8, cmd_len: usize, args_ptr: *const u8, args_len: usize) {
    let cmd = std::str::from_utf8(std::slice::from_raw_parts(cmd_ptr, cmd_len)).unwrap_or("");
    let args = std::str::from_utf8(std::slice::from_raw_parts(args_ptr, args_len)).unwrap_or("null");
    let Packed(json, samples) = crate::dispatch_text(cmd, args)
        .unwrap_or_else(|message| Packed(crate::error_reply(message), Vec::new()));
    REPLY.with(|r| *r.borrow_mut() = json);
    SAMPLES.with(|s| *s.borrow_mut() = samples);
}

#[no_mangle]
pub extern "C" fn engine_samples_ptr() -> *const f64 {
    SAMPLES.with(|s| s.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn engine_samples_len() -> usize {
    SAMPLES.with(|s| s.borrow().len())
}
