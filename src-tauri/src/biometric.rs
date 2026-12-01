//! Touch ID unlock for locked notes. A note's password is kept in the login keychain only if the
//! user opts in, and is handed back only after the system's Touch ID (or Mac password) prompt succeeds.
//! Notes stay encrypted with the password; this only saves typing it.

const SERVICE: &str = "app.local.cub.notes";

#[cfg(target_os = "macos")]
mod imp {
    use super::SERVICE;
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAPolicy};
    use std::sync::mpsc;
    use std::time::Duration;

    // Touch ID, falling back to the Mac login password (e.g. with the lid closed).
    const POLICY: LAPolicy = LAPolicy::DeviceOwnerAuthentication;

    pub fn available() -> bool {
        unsafe { LAContext::new().canEvaluatePolicy_error(POLICY).is_ok() }
    }

    /// Blocks until the user approves or cancels the system prompt.
    pub fn authenticate(reason: &str) -> Result<(), String> {
        let ctx = unsafe { LAContext::new() };
        unsafe { ctx.canEvaluatePolicy_error(POLICY) }.map_err(|e| e.localizedDescription().to_string())?;
        let (tx, rx) = mpsc::channel::<Option<String>>();
        let reply = RcBlock::new(move |ok: Bool, err: *mut NSError| {
            let failure = (!ok.as_bool()).then(|| {
                if err.is_null() { "Cancelled".to_string() } else { unsafe { (*err).localizedDescription().to_string() } }
            });
            let _ = tx.send(failure);
        });
        unsafe { ctx.evaluatePolicy_localizedReason_reply(POLICY, &NSString::from_str(reason), &reply) };
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(None) => Ok(()),
            Ok(Some(msg)) => Err(msg),
            Err(_) => Err("Timed out".into()),
        }
    }

    pub fn save(note_id: &str, password: &str) -> Result<(), String> {
        security_framework::passwords::set_generic_password(SERVICE, note_id, password.as_bytes()).map_err(|e| e.to_string())
    }

    pub fn read(note_id: &str) -> Result<String, String> {
        let bytes = security_framework::passwords::get_generic_password(SERVICE, note_id).map_err(|e| e.to_string())?;
        String::from_utf8(bytes).map_err(|e| e.to_string())
    }

    pub fn delete(note_id: &str) {
        let _ = security_framework::passwords::delete_generic_password(SERVICE, note_id);
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub fn available() -> bool {
        false
    }
    pub fn authenticate(_: &str) -> Result<(), String> {
        Err("Touch ID needs macOS".into())
    }
    pub fn save(_: &str, _: &str) -> Result<(), String> {
        Err("Touch ID needs macOS".into())
    }
    pub fn read(_: &str) -> Result<String, String> {
        Err("Touch ID needs macOS".into())
    }
    pub fn delete(_: &str) {}
}

pub use imp::{available, delete, save};

/// Shows the Touch ID prompt, then returns the remembered password.
pub fn recall(note_id: &str) -> Result<String, String> {
    imp::authenticate("Unlock your note")?;
    imp::read(note_id)
}
