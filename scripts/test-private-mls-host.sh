#!/usr/bin/env bash
# Required host proof. Synthetic fixtures only; no Expo, native signing or production access.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"
base="${1:?fresh absolute evidence directory}"
[[ "$base" = /* && ! -e "$base" ]] || { echo 'fresh absolute host output required' >&2; exit 1; }
: "${CARGO_TARGET_DIR:?absolute Cargo target directory required}"
[[ "$CARGO_TARGET_DIR" = /* ]]
mkdir -p "$base"
exec > >(tee "$base/host-receipt.txt") 2>&1
rustc --version
cargo --version
cc --version | sed -n '1p'
sha256sum mobile/native-private-mls/Cargo.lock mobile/native-private-mls/sqlcipher-source/Cargo.lock mobile/native-private-mls-ffi/Cargo.lock
mobile/native-private-mls/build-patched-sqlcipher.sh linux "$base/sqlcipher"
export SQLCIPHER_LIB_DIR="$base/sqlcipher/lib"
export SQLCIPHER_INCLUDE_DIR="$base/sqlcipher/include"
export SQLCIPHER_STATIC=1
export PKG_CONFIG_PATH="$SQLCIPHER_LIB_DIR/pkgconfig"
cargo test --locked --manifest-path mobile/native-private-mls/Cargo.toml
cargo test --locked --manifest-path mobile/native-private-mls-ffi/Cargo.toml
cargo build --locked --manifest-path mobile/native-private-mls-ffi/Cargo.toml
cargo build --locked --manifest-path mobile/native-private-mls/Cargo.toml --bin validate-key-package --example synthetic_fixture_with_seed
test -s "$CARGO_TARGET_DIR/debug/librider_private_mls_ffi.a"
nm -g --defined-only "$CARGO_TARGET_DIR/debug/librider_private_mls_ffi.a" > "$base/host-symbols.txt" 2>/dev/null
for symbol in open call buffer_copy buffer_destroy destroy preview_v1 verify_committed_context_v1 install_voice_epoch_v2; do
  grep -Eq " [Tt] rc_mls_${symbol}$" "$base/host-symbols.txt"
done
cc -Wall -Werror -x c -I mobile/native-private-mls-ffi/include -fsyntax-only - <<'C'
#include "rider_private_mls.h"
int main(void) { return 0; }
C
sha256sum "$CARGO_TARGET_DIR/debug/librider_private_mls_ffi.a" "$CARGO_TARGET_DIR/debug/validate-key-package" "$CARGO_TARGET_DIR/debug/examples/synthetic_fixture_with_seed"
