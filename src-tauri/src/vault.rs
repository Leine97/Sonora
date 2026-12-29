use super::{Login, Result};
use std::{
    fs,
    path::Path,
    ptr::{null, null_mut},
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
};

fn crypt(mut bytes: Vec<u8>, protect: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_mut_ptr(),
    };
    let mut out = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: null_mut(),
    };
    // DPAPI reads input synchronously and returns a LocalAlloc-owned buffer.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error().to_string());
        }
        let result = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
        LocalFree(out.pbData.cast());
        Ok(result)
    }
}
pub(super) fn save(file: &Path, login: &Login) -> Result<()> {
    let bytes = crypt(serde_json::to_vec(login).map_err(|e| e.to_string())?, true)?;
    fs::write(file, bytes).map_err(|e| e.to_string())
}
pub(super) fn load(file: &Path) -> Result<Login> {
    let bytes = crypt(fs::read(file).map_err(|e| e.to_string())?, false)?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}
#[test]
fn roundtrip() {
    let plain = b"test-only".to_vec();
    let cipher = crypt(plain.clone(), true).unwrap();
    assert_ne!(plain, cipher);
    assert_eq!(crypt(cipher, false).unwrap(), plain);
}
