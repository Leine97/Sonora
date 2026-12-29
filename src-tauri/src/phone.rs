use super::*;
use std::{fs, path::Path, sync::OnceLock};
use tauri::{
    Wry,
    plugin::{Builder, PluginHandle, TauriPlugin},
};

static BRIDGE: OnceLock<PluginHandle<Wry>> = OnceLock::new();
pub fn plugin() -> TauriPlugin<Wry> {
    Builder::<Wry>::new("sonora")
        .setup(|_, api| {
            let handle = api.register_android_plugin("app.sonora.abs", "SonoraPlugin")?;
            BRIDGE
                .set(handle)
                .map_err(|_| "Android bridge already initialized")?;
            Ok(())
        })
        .build()
}
pub fn call(command: &str, args: Value) -> Result<Value> {
    BRIDGE
        .get()
        .ok_or("Android service not ready")?
        .run_mobile_plugin(command, args)
        .map_err(|e| e.to_string())
}
pub fn save(path: &Path, login: &Login) -> Result<()> {
    let sealed = call(
        "seal",
        json!({"value":serde_json::to_string(login).map_err(|e|e.to_string())?}),
    )?;
    let temp = path.with_extension("tmp");
    fs::write(
        &temp,
        sealed["value"].as_str().ok_or("Cannot protect session")?,
    )
    .map_err(|e| e.to_string())?;
    fs::rename(temp, path).map_err(|e| e.to_string())
}
pub fn load(path: &Path) -> Result<Login> {
    let clear = call(
        "unseal",
        json!({"value":fs::read_to_string(path).map_err(|e|e.to_string())?}),
    )?;
    serde_json::from_str(clear["value"].as_str().ok_or("Re-enter your credentials")?)
        .map_err(|e| e.to_string())
}
