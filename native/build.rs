fn main() {
    println!("cargo:rerun-if-env-changed=SONORA_READER");
    if std::env::var_os("CARGO_FEATURE_BUNDLED_READER").is_some() {
        let path = std::env::var("SONORA_READER")
            .expect("Build the ebook reader first with native/build.ps1");
        println!("cargo:rerun-if-changed={path}");
    }
    println!("cargo:rerun-if-changed=../src-tauri/icons/icon.ico");
    tauri_winres::WindowsResource::new()
        .set_icon("../src-tauri/icons/icon.ico")
        .set("ProductName", "Sonora")
        .set("FileDescription", "Sonora")
        .compile()
        .expect("Windows application resources");
    slint_build::compile_with_config(
        "window.slint",
        slint_build::CompilerConfiguration::new()
            .embed_resources(slint_build::EmbedResourcesKind::EmbedFiles),
    )
    .unwrap();
}
