//! Add a pet without the UI (settings window comes in PLAN step 10):
//! cargo run --example add_pet -- <photo>
use peekpaw_lib::store::Store;
use std::path::PathBuf;

fn main() {
    let photo = std::env::args().nth(1).expect("usage: add_pet <photo>");
    let dir = dirs_home().join("Library/Application Support/com.peekpaw.app");
    let sidecar = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries/peekpaw-vision-aarch64-apple-darwin");
    let mut store = Store::open(dir);
    match store.add_pet(&sidecar, photo.as_ref()) {
        Ok(pet) => println!("added {} → {}", pet.id, store.cutout_path(&pet.id).display()),
        Err(reason) => println!("rejected: {reason}"),
    }
}

fn dirs_home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").expect("HOME"))
}
