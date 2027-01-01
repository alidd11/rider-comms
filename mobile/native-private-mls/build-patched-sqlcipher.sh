#!/usr/bin/env bash
# Supported external linkage for OpenMLS SQLite 0.4/rusqlite 0.41.
# Compile only the exact pinned upstream SQLCipher amalgamation; no C crypto edits.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
platform="${1:?platform (linux, ios, ios-sim)}"
output="${2:?absolute private output directory}"
[[ "$output" = /* && ! -e "$output" ]] || { echo 'fresh absolute output directory required' >&2; exit 1; }
source_dir="$(cargo run --locked --quiet --manifest-path "$here/sqlcipher-source/Cargo.toml")"
[[ -f "$source_dir/sqlcipher.c" && -f "$source_dir/sqlite3.h" ]]
mkdir -p "$output/include" "$output/lib/pkgconfig"
cp "$source_dir/sqlite3.h" "$output/include/"
common=(-O2 -fPIC -DSQLITE_HAS_CODEC=1 -DSQLITE_TEMP_STORE=3 -DSQLITE_THREADSAFE=1
 -DSQLITE_EXTRA_INIT=sqlcipher_extra_init -DSQLITE_EXTRA_INIT_MUTEXED=sqlcipher_extra_init
 -DSQLITE_EXTRA_SHUTDOWN=sqlcipher_extra_shutdown
 -DSQLITE_OMIT_LOAD_EXTENSION=1 -DHAVE_STDINT_H=1)
case "$platform" in
 linux)
  cc_bin=cc; ar_bin=ar; compile=(-DSQLCIPHER_CRYPTO_OPENSSL=1); libs='-lcrypto -ldl -lpthread -lm'
  ;;
 ios|ios-sim)
  sdk=iphoneos; target=arm64-apple-ios16.4
  if [[ "$platform" = ios-sim ]];then sdk=iphonesimulator;target=arm64-apple-ios16.4-simulator;fi
  cc_bin="$(xcrun --sdk "$sdk" -f clang)"; ar_bin="$(xcrun --sdk "$sdk" -f ar)"
  compile=(-target "$target" -isysroot "$(xcrun --sdk "$sdk" --show-sdk-path)" -DSQLCIPHER_CRYPTO_CC=1)
  libs='-framework Security -framework CoreFoundation'
  ;;
 *) echo 'unsupported platform' >&2;exit 1;;
esac
"$cc_bin" "${common[@]}" "${compile[@]}" -I"$source_dir" -c "$source_dir/sqlcipher.c" -o "$output/sqlcipher.o"
"$ar_bin" crs "$output/lib/libsqlcipher.a" "$output/sqlcipher.o"
rm "$output/sqlcipher.o"
(cd "$source_dir" && { if command -v sha256sum > /dev/null; then sha256sum sqlcipher.c sqlite3.h; else shasum -a 256 sqlcipher.c sqlite3.h; fi; }) > "$output/source.sha256"
(cd "$output" && { if command -v sha256sum > /dev/null; then sha256sum lib/libsqlcipher.a include/sqlite3.h; else shasum -a 256 lib/libsqlcipher.a include/sqlite3.h; fi; }) > "$output/artifacts.sha256"
cat > "$output/lib/pkgconfig/sqlcipher.pc" <<PC
prefix=$output
libdir=\${prefix}/lib
includedir=\${prefix}/include
Name: SQLCipher
Description: Pinned SQLCipher 4.22.0 (SQLite 3.55.0)
Version: 3.55.0
Libs: -L\${libdir} -lsqlcipher $libs
Cflags: -I\${includedir}
PC
