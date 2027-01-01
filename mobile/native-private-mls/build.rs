use std::{env, path::PathBuf};

fn main() {
    for name in ["SQLCIPHER_LIB_DIR", "SQLCIPHER_INCLUDE_DIR", "SQLCIPHER_STATIC"] {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let path = |name| PathBuf::from(env::var_os(name).expect("Run build-patched-sqlcipher.sh and set its explicit library/include paths"));
    let lib = path("SQLCIPHER_LIB_DIR").join("libsqlcipher.a");
    let header = path("SQLCIPHER_INCLUDE_DIR").join("sqlite3.h");
    assert_eq!(env::var("SQLCIPHER_STATIC").as_deref(), Ok("1"), "Require pinned static SQLCipher");
    assert!(lib.is_absolute() && lib.is_file() && header.is_absolute() && header.is_file(), "Missing pinned SQLCipher build artifact");
    println!("cargo:rerun-if-changed={}", lib.display());
    println!("cargo:rerun-if-changed={}", header.display());
}
