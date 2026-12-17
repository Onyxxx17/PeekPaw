//! Tells the overlay when the user has been away long enough for the pet to nap.
use crate::AppStore;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(source_state: i32, event_type: u32) -> f64;
}
const COMBINED_SESSION_STATE: i32 = 0;
const ANY_INPUT_EVENT: u32 = u32::MAX;

static NAPPING: AtomicBool = AtomicBool::new(false);

/// For an overlay that (re)loads mid-nap and missed the last `idle-changed`.
#[tauri::command]
pub fn is_napping() -> bool {
    NAPPING.load(Ordering::Relaxed)
}

/// Seconds since the last mouse or keyboard input anywhere on the Mac.
fn seconds_idle() -> f64 {
    unsafe { CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT_EVENT) }
}

/// Emits `idle-changed` (true = nap, false = wake) when crossing the nap timeout.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            let napping = NAPPING.load(Ordering::Relaxed);
            let limit = app.state::<AppStore>().lock().unwrap().settings.nap_seconds as f64;
            if (seconds_idle() >= limit) != napping {
                NAPPING.store(!napping, Ordering::Relaxed);
                let _ = app.emit("idle-changed", !napping);
            }
            // Check often while napping so the pet wakes as soon as the user is back.
            std::thread::sleep(Duration::from_secs(if NAPPING.load(Ordering::Relaxed) { 1 } else { 5 }));
        }
    });
}
