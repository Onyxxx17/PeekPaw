mod idle; // macOS only, like the app (PRD)
pub mod store;
mod tray;

use std::path::PathBuf;
use std::sync::Mutex;
use store::{Pet, Pets, Settings, Store};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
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
        pets_changed(app);
    }
}

/// Tell the overlay and settings window, and rebuild the pet menu.
fn pets_changed(app: &AppHandle) {
    let _ = app.emit("pets-changed", ());
    tray::refresh(app);
}

/// Open the settings window, or bring it to the front if it's already open.
pub fn open_settings(app: &AppHandle) {
    let window = match app.get_webview_window("settings") {
        Some(window) => window,
        None => match tauri::WebviewWindowBuilder::new(app, "settings", tauri::WebviewUrl::App("settings.html".into()))
            .title("Peekpaw")
            .inner_size(560.0, 520.0)
            .resizable(false)
            .build()
        {
            Ok(window) => window,
            Err(e) => return eprintln!("couldn't open settings: {e}"),
        },
    };
    let _ = window.show();
    // No Dock icon means the app is never frontmost by itself; focusing activates it.
    let _ = window.set_focus();
}

#[tauri::command]
fn show_pet_menu(window: tauri::Window) -> Result<(), String> {
    let menu = tray::menu(window.app_handle()).map_err(|e| e.to_string())?;
    window.popup_menu(&menu).map_err(|e| e.to_string())
}

// Panels may take clicks without activating the app: the full-screen app stays in front.
// can_become_key_window must be true: Step 2's panel had it false and the webview stopped getting clicks.
#[cfg(target_os = "macos")]
tauri_nspanel::tauri_panel! {
    panel!(OverlayPanel {
        config: {
            can_become_key_window: true,
            is_floating_panel: true
        }
    })
}

/// Plain windows never show on other apps' full-screen Spaces; a non-activating panel does.
#[cfg(target_os = "macos")]
fn make_overlay_panel(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    use tauri_nspanel::{CollectionBehavior, PanelLevel, StyleMask, WebviewWindowExt};
    let window = app.get_webview_window("overlay").ok_or("no overlay window")?;
    let panel = window.to_panel::<OverlayPanel>()?;
    panel.add_style_mask(StyleMask::empty().nonactivating_panel().into()).map_err(|e| format!("{e:?}"))?;
    panel.set_hides_on_deactivate(false);
    panel.set_level(PanelLevel::Floating.value());
    panel.set_collection_behavior(
        CollectionBehavior::new().can_join_all_spaces().full_screen_auxiliary().stationary().ignores_cycle().into(),
    );
    Ok(())
}

fn hide_hotkey() -> Shortcut {
    Shortcut::new(Some(Modifiers::ALT | Modifiers::SUPER), Code::KeyP)
}

#[tauri::command]
async fn add_pet(path: PathBuf, app: AppHandle, store: State<'_, AppStore>) -> Result<Pet, String> {
    let dir = store.lock().unwrap().dir.clone();
    let pet = store::cut_out(&dir, &sidecar()?, &path)?; // unlocked: the window stays responsive meanwhile
    let pet = store.lock().unwrap().insert_pet(pet)?;
    pets_changed(&app);
    Ok(pet)
}

/// A photo picked with the file chooser arrives as bytes (no path); the raw request body avoids JSON-encoding the image.
#[tauri::command]
async fn add_pet_bytes(request: tauri::ipc::Request<'_>, app: AppHandle, store: State<'_, AppStore>) -> Result<Pet, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("error".into()) };
    let tmp = std::env::temp_dir().join(format!("peekpaw-photo-{}", std::process::id()));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    let dir = store.lock().unwrap().dir.clone();
    let result = store::cut_out(&dir, &sidecar()?, &tmp);
    let _ = std::fs::remove_file(&tmp);
    let pet = store.lock().unwrap().insert_pet(result?)?;
    pets_changed(&app);
    Ok(pet)
}

#[tauri::command]
fn list_pets(store: State<AppStore>) -> Pets {
    let store = store.lock().unwrap();
    Pets { pets: store.pets.pets.clone(), active_id: store.pets.active_id.clone() }
}

#[tauri::command]
fn rename_pet(id: String, name: String, app: AppHandle, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().rename_pet(&id, &name)?;
    pets_changed(&app);
    Ok(())
}

#[tauri::command]
fn set_pet_flipped(id: String, flipped: bool, app: AppHandle, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().set_pet_flipped(&id, flipped)?;
    pets_changed(&app);
    Ok(())
}

#[tauri::command]
fn remove_pet(id: String, app: AppHandle, store: State<AppStore>) -> Result<(), String> {
    store.lock().unwrap().remove_pet(&id)?;
    pets_changed(&app);
    Ok(())
}

#[tauri::command]
fn set_active_pet(id: String, app: AppHandle) -> Result<(), String> {
    select_pet(&app, &id);
    Ok(())
}

#[tauri::command]
fn get_settings(store: State<AppStore>) -> Settings {
    store.lock().unwrap().settings.clone()
}

/// Visibility belongs to the hotkey and menu, so a settings window opened earlier can't undo a hide.
#[tauri::command]
fn set_settings(settings: Settings, app: AppHandle, store: State<AppStore>) -> Result<(), String> {
    let was = store.lock().unwrap().settings.clone();
    // Login item first, so a failure leaves the switch off rather than lying.
    if settings.launch_at_login != was.launch_at_login {
        let login = app.autolaunch();
        let result = if settings.launch_at_login { login.enable() } else { login.disable() };
        result.map_err(|e| e.to_string())?;
    }
    store.lock().unwrap().set_settings(Settings { visible: was.visible, ..settings.clone() })?;
    if settings.hotkey != was.hotkey {
        let shortcuts = app.global_shortcut();
        let _ = if settings.hotkey { shortcuts.register(hide_hotkey()) } else { shortcuts.unregister(hide_hotkey()) };
    }
    let _ = app.emit("settings-changed", ());
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(tauri_nspanel::init());
    builder
        .on_menu_event(tray::on_menu_event)
        .setup(|app| {
            // Desktop pet: menu bar app, no Dock icon.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            #[cfg(target_os = "macos")]
            make_overlay_panel(app.handle())?;
            app.manage(Mutex::new(Store::open(app.path().app_data_dir()?)));
            idle::watch(app.handle().clone());
            tray::create(app.handle())?;
            // First launch: nothing on screen yet and the menu bar icon may hide behind the notch, so show where to start.
            if app.state::<AppStore>().lock().unwrap().pets.pets.is_empty() {
                open_settings(app.handle());
            }
            // Login item: a LaunchAgent plist, which needs no Automation permission (AppleScript would).
            app.handle().plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))?;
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
            add_pet_bytes,
            list_pets,
            rename_pet,
            set_pet_flipped,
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
