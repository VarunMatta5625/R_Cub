//! Per-note password encryption: Argon2id key derivation + AES-256-GCM.
//! Stored form: "CUB1:" + base64(salt[16] | nonce[12] | ciphertext+tag).

use aes_gcm::aead::{Aead, KeyInit, OsRng, rand_core::RngCore};
use aes_gcm::{Aes256Gcm, Key, Nonce};
use argon2::Argon2;
use base64::{Engine, engine::general_purpose::STANDARD as B64};

const PREFIX: &str = "CUB1:";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;

pub fn derive_key(password: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let mut key = [0u8; 32];
    Argon2::default()
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("key derivation failed: {e}"))?;
    Ok(key)
}

pub fn encrypt(plain: &str, password: &str) -> Result<String, String> {
    let mut salt = [0u8; SALT_LEN];
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce);
    let key = derive_key(password, &salt)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), plain.as_bytes())
        .map_err(|_| "encryption failed".to_string())?;
    let mut blob = Vec::with_capacity(SALT_LEN + NONCE_LEN + ct.len());
    blob.extend_from_slice(&salt);
    blob.extend_from_slice(&nonce);
    blob.extend_from_slice(&ct);
    Ok(format!("{PREFIX}{}", B64.encode(blob)))
}

pub fn decrypt(stored: &str, password: &str) -> Result<String, String> {
    let blob = stored
        .strip_prefix(PREFIX)
        .and_then(|b| B64.decode(b).ok())
        .filter(|b| b.len() > SALT_LEN + NONCE_LEN)
        .ok_or("corrupt encrypted note")?;
    let (salt, rest) = blob.split_at(SALT_LEN);
    let (nonce, ct) = rest.split_at(NONCE_LEN);
    let key = derive_key(password, salt)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key));
    let plain = cipher
        .decrypt(Nonce::from_slice(nonce), ct)
        .map_err(|_| "Wrong password".to_string())?;
    String::from_utf8(plain).map_err(|_| "corrupt encrypted note".to_string())
}

// Attached files of locked notes are stored as "CUBA1" | salt[16] | nonce[12] | ciphertext+tag.
// The key is derived once per unlock and reused, so showing a picture does not run Argon2 again.
const FILE_MAGIC: &[u8] = b"CUBA1";

pub fn new_salt() -> [u8; SALT_LEN] {
    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    salt
}

pub fn seal_bytes(plain: &[u8], salt: &[u8; SALT_LEN], key: &[u8; 32]) -> Result<Vec<u8>, String> {
    let mut nonce = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce);
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    let ct = cipher.encrypt(Nonce::from_slice(&nonce), plain).map_err(|_| "encryption failed".to_string())?;
    let mut out = Vec::with_capacity(FILE_MAGIC.len() + SALT_LEN + NONCE_LEN + ct.len());
    out.extend_from_slice(FILE_MAGIC);
    out.extend_from_slice(salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ct);
    Ok(out)
}

/// The salt a sealed file was written with, or None if this is not a sealed file.
pub fn salt_of(data: &[u8]) -> Option<[u8; SALT_LEN]> {
    data.strip_prefix(FILE_MAGIC)?.get(..SALT_LEN)?.try_into().ok()
}

pub fn open_bytes(data: &[u8], key: &[u8; 32]) -> Result<Vec<u8>, String> {
    let body = data.strip_prefix(FILE_MAGIC).filter(|b| b.len() > SALT_LEN + NONCE_LEN).ok_or("corrupt encrypted file")?;
    let (nonce, ct) = body[SALT_LEN..].split_at(NONCE_LEN);
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(key));
    cipher.decrypt(Nonce::from_slice(nonce), ct).map_err(|_| "Wrong password".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_and_wrong_password() {
        let enc = encrypt("secret #tag", "pw").unwrap();
        assert!(enc.starts_with(PREFIX));
        assert_eq!(decrypt(&enc, "pw").unwrap(), "secret #tag");
        assert_eq!(decrypt(&enc, "nope").unwrap_err(), "Wrong password");
    }

    #[test]
    fn files_round_trip_with_a_cached_key() {
        let salt = new_salt();
        let key = derive_key("pw", &salt).unwrap();
        let sealed = seal_bytes(b"picture bytes", &salt, &key).unwrap();
        assert_eq!(salt_of(&sealed), Some(salt));
        assert_eq!(open_bytes(&sealed, &key).unwrap(), b"picture bytes");
        assert!(open_bytes(&sealed, &derive_key("other", &salt).unwrap()).is_err());
        assert_eq!(salt_of(b"\x89PNG not sealed"), None);
    }
}
