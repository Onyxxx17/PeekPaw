mod idle; // macOS only, like the app (PRD)
pub mod store;
mod tray;

use std::path::PathBuf;
use std::sync::Mutex;
use store::{Pet, Pets, Settings, Store};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

type AppStore = Mutex<Store>;

/// The Vision sidecar sits next to the app binary (`externalBin` in tauri.conf.json).
fn sidecar() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(exe.with_file_name("peekpaw-vision"))
}

/// Show or hide the pet (hotkey and menu bar). Remembered across restarts.
pub fn toggle_visible(app: &AppHandle) {
    let visible = {
        let store = app.state::<AppStore>();
        let mut store = store.lock().unwrap();
        if store.pets.active_id.is_none() {
            return; // nothing to show yet
        }
        let settings = Settings { visible: !store.settings.visible, ..store.settings.clone() };
        if let Err(e) = store.set_settings(settings) {
            eprintln!("couldn't save visibility: {e}");
        }
        store.settings.visible
    };
    if let Some(overlay) = app.get_webview_window("overlay") {
        let _ = if visible { overlay.show() } else { overlay.hide() };
    }
    let _ = app.emit("visibility-changed", visible);
    tray::refresh(app);
}

pub fn select_pet(app: &AppHandle, id: &str) {
    if app.state::<AppStore>().lock().unwrap().set_active_pet(id).is_ok() {
        let _ = app.emit("active-pet-changed", id);
        tray::refresh(app);
    }
}

#[tauri::command]
fn show_pet_menu(window: tauri::Window) -> Result<(), String> {
    let menu = tray::menu(window.app_handle()).map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

fn hide_hotkey() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SUPER), Code::KeyP)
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
        .on_menu_event(tray::on_menu_event)
        .setup(|app| {
            // Desktop pet: menu bar app, no Dock icon.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            app.manage(Mutex::new(Store::open(app.path().app_data_dir()?)));
            idle::watch(app.handle().clone());
            tray::create(app.handle())?;
            app.handle().plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, shortcut, event| {
                        if event.state() == ShortcutState::Pressed && *shortcut == hide_hotkey() {
                            toggle_visible(app);
                        }
                    })
                    .build(),
            )?;
            if app.state::<AppStore>().lock().unwrap().settings.hotkey {
                app.global_shortcut().register(hide_hotkey())?;
            }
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
            idle::is_napping,
            show_pet_menu
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
