mod idle; // macOS only, like the app (PRD)
pub mod store;

use std::path::PathBuf;
use std::sync::Mutex;
use store::{Pet, Pets, Settings, Store};
use tauri::{Manager, State};

type AppStore = Mutex<Store>;

/// The Vision sidecar sits next to the app binary (`externalBin` in tauri.conf.json).
fn sidecar() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(exe.with_file_name("peekpaw-vision"))
}

#[tauri::command]
async fn add_pet(path: PathBuf, store: State<'_, AppStore>) -> Result<Pet, String> {
    store.lock().unwrap().add_pet(&sidecar()?, &path)
}

#[tauri::command]
fn list_pets(store: State<AppStore>) -> Pets {
    let store = store.lock().unwrap();
    Pets { pets: store.pets.pets.clone(), active_id: store.pets.active_id.clone() }
}

#[tauri::command]
fn rename_pet(id: String, name: String, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().rename_pet(&id, &name)
}

#[tauri::command]
fn remove_pet(id: String, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().remove_pet(&id)
}

#[tauri::command]
fn set_active_pet(id: String, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().set_active_pet(&id)
}

#[tauri::command]
fn get_settings(store: State<AppStore>) -> Settings {
    store.lock().unwrap().settings.clone()
}

#[tauri::command]
fn set_settings(settings: Settings, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().set_settings(settings)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Desktop pet: menu bar app, no Dock icon.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            app.manage(Mutex::new(Store::open(app.path().app_data_dir()?)));
            idle::watch(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            add_pet,
            list_pets,
            rename_pet,
            remove_pet,
            set_active_pet,
            get_settings,
            set_settings,
            idle::is_napping
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
