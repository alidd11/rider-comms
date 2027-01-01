//! Prints only the directory of the exact pinned official registry source.
fn main() {
    assert_eq!(sqlcipher_src::SQLCIPHER_VERSION,"4.22.0");
    assert_eq!(sqlcipher_src::SQLITE_VERSION,"3.55.0");
    println!("{}",sqlcipher_src::source_dir().display());
}
