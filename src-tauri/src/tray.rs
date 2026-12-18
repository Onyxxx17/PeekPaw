//! The pet menu (show/hide, switch pet, settings, quit), from the menu bar icon or by right-clicking the pet.
//! Right-click matters: on a crowded notched menu bar macOS hides new icons.
use crate::AppStore;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, Wry};

const TRAY_ID: &str = "main";

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id(TRAY_ID)
        .icon_templated(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("Peekpaw")
        .menu(&menu(app)?)
        .show_menu_on_left_click(true)
        .build(app)?;
    Ok(())
}

/// Rebuild the menu after the active pet, pet names or visibility change.
pub fn refresh(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY_ID), menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}

pub fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    // Copy out and release the store before building items: menu items are made on the main
    // thread, and a main-thread command waiting on the store would deadlock (after add_pet).
    let (pets, active_id, visible) = {
        let store = app.state::<AppStore>();
        let store = store.lock().unwrap();
        (store.pets.pets.clone(), store.pets.active_id.clone(), store.settings.visible)
    };
    let active = pets.iter().find(|p| Some(&p.id) == active_id.as_ref());
    let name = active.map_or("Peekpaw", |p| p.name.as_str());
    let toggle_label = if visible { format!("Hide {name}") } else { format!("Show {name}") };
    let toggle = MenuItem::with_id(app, "toggle", toggle_label, active.is_some(), Some("Alt+Cmd+P"))?;

    let pet_items = pets
        .iter()
        .map(|p| CheckMenuItem::with_id(app, format!("pet:{}", p.id), &p.name, true, Some(p) == active, None::<&str>))
        .collect::<tauri::Result<Vec<_>>>()?;
    let pet_refs: Vec<&dyn IsMenuItem<Wry>> = pet_items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
    let pets = Submenu::with_items(app, "Pets", !pet_items.is_empty(), &pet_refs)?;

    let settings = MenuItem::with_id(app, "settings", "Settings…", true, Some("Cmd+,"))?;
    let quit = MenuItem::with_id(app, "quit", "Quit Peekpaw", true, Some("Cmd+Q"))?;
    Menu::with_items(app, &[&toggle, &pets, &PredefinedMenuItem::separator(app)?, &settings, &quit])
}

/// Handles both the menu bar menu and the right-click menu.
pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "toggle" => crate::toggle_visible(app),
        "settings" => crate::open_settings(app),
        "quit" => app.exit(0),
        id => {
            if let Some(pet_id) = id.strip_prefix("pet:") {
                crate::select_pet(app, pet_id);
            }
        }
    }
}
