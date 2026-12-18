//! Pets and settings on disk: `pets.json`, `settings.json`, `pets/<id>/cutout.png` in the app data dir.
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pet {
    pub id: String,
    pub name: String,
    pub created_at: u64,
    /// The photo faces left, so the sticker is mirrored to make "facing right" true.
    #[serde(default)]
    pub flipped: bool,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pets {
    pub pets: Vec<Pet>,
    pub active_id: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub size: u32,
    pub speed: u32,
    pub nap_seconds: u32,
    pub sounds: bool,
    pub hotkey: bool,
    pub launch_at_login: bool,
    pub visible: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self { size: 120, speed: 40, nap_seconds: 120, sounds: false, hotkey: true, launch_at_login: false, visible: true }
    }
}

pub struct Store {
    pub dir: PathBuf,
    pub pets: Pets,
    pub settings: Settings,
}

impl Store {
    pub fn open(dir: PathBuf) -> Self {
        let pets = load(&dir.join("pets.json"));
        let settings = load(&dir.join("settings.json"));
        Self { dir, pets, settings }
    }

    pub fn cutout_path(&self, id: &str) -> PathBuf {
        self.dir.join("pets").join(id).join("cutout.png")
    }

    /// Runs the Vision sidecar on `photo` and saves the pet. On rejection returns its reason: `no_animal`, `no_subject`, `unreadable` or `error`.
    pub fn add_pet(&mut self, sidecar: &Path, photo: &Path) -> Result<Pet, String> {
        let pet = cut_out(&self.dir, sidecar, photo)?;
        self.insert_pet(pet)
    }

    /// Saves a pet made by `cut_out` and makes it active.
    pub fn insert_pet(&mut self, pet: Pet) -> Result<Pet, String> {
        self.pets.pets.push(pet.clone());
        self.pets.active_id = Some(pet.id.clone());
        self.save_pets()?;
        Ok(pet)
    }

    pub fn rename_pet(&mut self, id: &str, name: &str) -> Result<(), String> {
        let pet = self.pets.pets.iter_mut().find(|p| p.id == id).ok_or("unknown pet")?;
        pet.name = name.trim().to_string();
        self.save_pets()
    }

    pub fn set_pet_flipped(&mut self, id: &str, flipped: bool) -> Result<(), String> {
        let pet = self.pets.pets.iter_mut().find(|p| p.id == id).ok_or("unknown pet")?;
        pet.flipped = flipped;
        self.save_pets()
    }

    pub fn remove_pet(&mut self, id: &str) -> Result<(), String> {
        self.pets.pets.retain(|p| p.id != id);
        if self.pets.active_id.as_deref() == Some(id) {
            self.pets.active_id = self.pets.pets.first().map(|p| p.id.clone());
        }
        self.save_pets()?;
        // After saving, so a failed delete leaves an orphan folder rather than a pet without a cut-out.
        let _ = fs::remove_dir_all(self.dir.join("pets").join(id));
        Ok(())
    }

    pub fn set_active_pet(&mut self, id: &str) -> Result<(), String> {
        if !self.pets.pets.iter().any(|p| p.id == id) {
            return Err("unknown pet".into());
        }
        self.pets.active_id = Some(id.to_string());
        self.save_pets()
    }

    pub fn set_settings(&mut self, settings: Settings) -> Result<(), String> {
        save(&self.dir.join("settings.json"), &settings)?;
        self.settings = settings;
        Ok(())
    }

    fn save_pets(&self) -> Result<(), String> {
        save(&self.dir.join("pets.json"), &self.pets)
    }
}

/// Missing file → defaults. Unreadable file → kept as `.bak` (so nothing is lost) and defaults.
fn load<T: DeserializeOwned + Default>(path: &Path) -> T {
    let Ok(text) = fs::read_to_string(path) else { return T::default() };
    serde_json::from_str(&text).unwrap_or_else(|_| {
        let _ = fs::rename(path, path.with_extension("json.bak"));
        T::default()
    })
}

/// Write to a temp file, then rename: a crash mid-write never leaves a half-written file.
fn save<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let dir = path.parent().unwrap();
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(value).unwrap()).map_err(|e| e.to_string())?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// The slow half of adding a pet (the sidecar takes a second or two): needs no `Store`, so callers run it without holding the store lock.
pub fn cut_out(dir: &Path, sidecar: &Path, photo: &Path) -> Result<Pet, String> {
    let created_at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64;
    let id = format!("{created_at:x}");
    let pet_dir = dir.join("pets").join(&id);

    let output = Command::new(sidecar).arg(photo).arg(&pet_dir).output().map_err(|e| format!("error: {e}"))?;
    let result: serde_json::Value = serde_json::from_slice(&output.stdout).map_err(|_| "error".to_string())?;
    if result["ok"] != true {
        let _ = fs::remove_dir_all(&pet_dir);
        return Err(result["reason"].as_str().unwrap_or("error").to_string());
    }
    Ok(Pet { id, name: "New pet".into(), created_at, flipped: result["facing"] == "left" })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("peekpaw-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn missing_files_give_defaults() {
        let store = Store::open(temp_dir("missing"));
        assert_eq!(store.pets, Pets::default());
        assert_eq!(store.settings, Settings::default());
    }

    #[test]
    fn settings_and_pets_survive_reopen() {
        let dir = temp_dir("reopen");
        let mut store = Store::open(dir.clone());
        store.set_settings(Settings { size: 200, sounds: true, ..Settings::default() }).unwrap();
        store.pets.pets.push(Pet { id: "a".into(), name: "Mochi".into(), created_at: 1, flipped: false });
        store.pets.pets.push(Pet { id: "b".into(), name: "Tofu".into(), created_at: 2, flipped: true });
        store.set_active_pet("a").unwrap();
        store.rename_pet("b", "  Tofu Jr ").unwrap();
        store.set_pet_flipped("b", false).unwrap();
        store.remove_pet("a").unwrap();

        let again = Store::open(dir);
        assert_eq!(again.settings.size, 200);
        assert!(again.settings.sounds);
        assert_eq!(again.pets.pets.len(), 1);
        assert_eq!(again.pets.pets[0].name, "Tofu Jr");
        assert!(!again.pets.pets[0].flipped);
        assert_eq!(again.pets.active_id.as_deref(), Some("b"), "removing the active pet activates the next one");
    }

    #[test]
    fn corrupt_file_is_kept_as_backup() {
        let dir = temp_dir("corrupt");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("pets.json"), "{ not json").unwrap();
        let store = Store::open(dir.clone());
        assert_eq!(store.pets, Pets::default());
        assert_eq!(fs::read_to_string(dir.join("pets.json.bak")).unwrap(), "{ not json");
    }

    #[test]
    fn missing_settings_fields_fall_back_to_defaults() {
        let dir = temp_dir("partial");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("settings.json"), r#"{"size":90}"#).unwrap();
        let store = Store::open(dir);
        assert_eq!(store.settings, Settings { size: 90, ..Settings::default() });
    }
}
