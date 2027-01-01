#ifndef RIDER_PRIVATE_MLS_H
#define RIDER_PRIVATE_MLS_H
#include <stdint.h>
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif

/* Native-only staged interface. Caller guarantees allocations, lifetime and
 * non-overlap for all pointer spans. Every handle belongs to creating thread;
 * serialize calls on that thread. No pointer, key or callback is exposed to JS.
 * Native callback context remains valid until rc_mls_destroy returns success.
 * Callback must not retain pointers, reenter, unwind, or do network I/O. */
typedef int32_t (*rc_mls_callback)(
    void *ctx, const uint8_t *request, size_t request_len,
    const uint8_t *wire, size_t wire_len,
    uint8_t *out, size_t cap, size_t *out_len);
typedef struct {
    void *context; rc_mls_callback storage_key; rc_mls_callback signer; rc_mls_callback authority;
} rc_mls_callbacks;
typedef struct { int32_t status; uint64_t handle; size_t length; } rc_mls_result;
enum {RC_MLS_OK=0, RC_MLS_INVALID=1, RC_MLS_UNAUTHORIZED=2, RC_MLS_STATE=3,
      RC_MLS_STORAGE=4, RC_MLS_CRYPTO=5, RC_MLS_BUSY=6, RC_MLS_PANIC=7};

/* identity JSON device record (rider_id, device_id, public_key [32 bytes], active).
 * create is exactly 0 (reopen existing) or 1 (explicit new). Storage-key callback
 * gets account/device/create JSON; writes exactly 32 bytes from native custody.
 * Signer callback is internal to Rust operations, receives MLS payload in wire,
 * writes exactly 64 Ed25519 signature bytes. Authority callback receives typed
 * metadata JSON + exact opaque wire bytes; returns verified JSON result.
 * Path must be absolute in the trusted native device-only directory; no
 * existing-file creation, symlink, hard-link, or special-file reopen.
 * One reservation per device and canonical database path across process
 * threads, retained until explicit destroy even after revocation.
 * Returned open handle is Core, never a raw pointer. */
rc_mls_result rc_mls_open(const uint8_t *path,size_t path_len,const uint8_t *identity,size_t identity_len,
                          uint8_t create,rc_mls_callbacks callbacks);
/* Request JSON <=4096 bytes; opaque payload <=1MiB. Nonempty successful output
 * returns buffer handle + length; no-output success returns zero handle.
 * Staged/pending response: big-endian u64 epoch, u32 commit_len, u32 welcome_len,
 * then exact commit/welcome bytes. Decrypt output: fixed 36 ASCII-byte device UUID,
 * then plaintext. Encrypt/key-package output: exact TLS bytes.
 * PANIC invalidates all handles on owning thread. No error strings or secrets.
 * Destroy every output (zeroized); native must zero its own plaintext copy.
 * Before any call or buffer copy, exact current device authority is rechecked;
 * output copies also verify their bound epoch/roster. An observed revocation
 * or stale output scope closes the core and destroys held output; no caller
 * destination bytes are written. Native must still destroy the revoked handle
 * before releasing callback context and independently clear its own copies. */
rc_mls_result rc_mls_call(uint64_t core,const uint8_t *request,size_t request_len,
                          const uint8_t *payload,size_t payload_len);
/* Versioned internal preview only; existing ABI layout and calls unchanged.
 * Strict bounded plan JSON <=4096; exact frame is three u32 big-endian lengths
 * (Commit, Welcome, KeyPackage) followed by exact bytes, each <=1MiB.
 * Separate callback gets exact metadata/frame, same retained context and
 * one-byte output capacity. Return successful length=1, byte=1 only after
 * authenticating the current independent candidate/plan/claim snapshot.
 * Callback is synchronous, no network/reentry/pointer retention.
 * Returns only 32-byte context digest via owned buffer; all MLS mutations
 * rolled back. Retained/Welcome roles must match authenticated expected digest.
 * No production caller, key/plaintext output or generic JS exposure. */
rc_mls_result rc_mls_preview_v1(uint64_t core,const uint8_t *request,size_t request_len,
                               const uint8_t *wire,size_t wire_len,rc_mls_callback preview_authority);
/* Fixed status-only actual locally installed committed GroupContext check.
 * Typed JSON <=4096: group, epoch, application_revision, exact sorted roster,
 * context_digest[32] and binding_digest[32]. Independent native scope callback
 * verifies exact current signed metadata/receipt/session/device twice, with
 * empty wire. The local SQLCipher database must actually contain the committed
 * active epoch, matching exact roster/context and no pending commit. No output,
 * native key, remote attestation, generic JS route or transport authority. */
rc_mls_result rc_mls_verify_committed_context_v1(uint64_t core,const uint8_t *request,size_t request_len,
    rc_mls_callback scope_authority);
/* Fixed-purpose native voice provider install, not generic buffer or JS API.
 * Exact typed voice lease JSON <=16384 bytes, at most 20 members. Separate verifier receives JSON,
 * empty wire and one-byte output capacity, returns 1 only for current
 * authenticated exact session/room/epoch/application revision/committed
 * context and per-device metadata binding digest/roster/participant scope.
 * The real persisted committed GroupContext and current lease must match
 * before BEGIN, before COMMIT, and after COMMIT before success. Local durable
 * generation/lease reservation precedes BEGIN. Old V1 metadata is rejected.
 * Installer stages a private provider with gate closed; operation BEGIN=1,
 * KEY=2 (member_index into canonical sorted roster; borrowed key_len=32),
 * COMMIT=3 (recheck lease/generation, atomically complete closed provider),
 * ABORT=4 (destroy exact staged/committed closed provider, including partial
 * failures and revocation during COMMIT; cleanup must not require a current
 * lease and must never affect a different provider).
 * Other operations receive member_index=UINT32_MAX, NULL key, length=0.
 * Return 0 only for actual success. No callback may reenter, log, retain
 * pointers, do network, unwind, or expose key via JS/generic provider.
 * Return status only (zero handle/length). Failure 8 native install, 9
 * native teardown not confirmed: keep gate closed/discard native session.
 * No production caller/transport or App Store build is implemented. */
typedef int32_t (*rc_mls_voice_installer)(void *ctx,uint32_t operation,
    const uint8_t *request,size_t request_len,uint32_t member_index,
    const uint8_t *key,size_t key_len);
enum {RC_MLS_VOICE_INSTALL_FAILED=8,RC_MLS_VOICE_CLEANUP_FAILED=9};
rc_mls_result rc_mls_install_voice_epoch_v2(uint64_t core,const uint8_t *request,size_t request_len,
    rc_mls_callback voice_authority,rc_mls_voice_installer installer);
rc_mls_result rc_mls_buffer_copy(uint64_t buffer,uint8_t *dst,size_t length);
rc_mls_result rc_mls_buffer_destroy(uint64_t buffer);
rc_mls_result rc_mls_destroy(uint64_t core);
#ifdef __cplusplus
}
#endif
#endif
