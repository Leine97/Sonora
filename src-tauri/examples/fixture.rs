#![windows_subsystem = "windows"]
fn main() {
    let dir = std::env::temp_dir().join(format!("sonora-fixture-{}", uuid::Uuid::new_v4()));
    app_lib::run_with_dir(Some(dir));
}
