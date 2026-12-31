//! Generates the Kotlin (later Swift) bindings for `gallery-ffi`.
//!
//! cargo run -p uniffi-bindgen -- generate --library <libgallery_ffi.so> \
//!     --language kotlin --out-dir <dir>
fn main() {
    uniffi::uniffi_bindgen_main()
}
