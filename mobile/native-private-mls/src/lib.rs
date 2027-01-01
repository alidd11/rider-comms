#![forbid(unsafe_code)]
//! Staged native MLS core. It is not wired to any production transport or UI.
//! The caller must implement authenticated, fresh membership/directory/receipt
//! authority and keep the signer and storage key in device-only native custody.

pub mod voice_gate;

use std::{collections::BTreeSet, fs::OpenOptions, path::Path};
use std::os::unix::fs::OpenOptionsExt;
use openmls::prelude::*;
use openmls_rust_crypto::RustCrypto;
use openmls_sqlite_storage::{Codec, SqliteStorageProvider};
use openmls_traits::{OpenMlsProvider, crypto::OpenMlsCrypto, random::OpenMlsRand, signatures::Signer, storage::StorageProvider, types::HashType};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior, params};
use serde::{Serialize, de::DeserializeOwned};
use tls_codec::{Deserialize as _, Serialize as _};
use zeroize::Zeroizing;

const SUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519;
const CREDENTIAL_DOMAIN: &str = "rider-comms:private-device-mls:v1";
const MAX_WIRE: usize = 1_048_576;
const MAX_MESSAGE: usize = 32_768;
const MAX_GROUP: usize = 128;
const KEY_PACKAGE_LIFETIME_SECONDS: u64 = 600;
const KEY_PACKAGE_CLOCK_SKEW_SECONDS: u64 = 60;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error { Invalid, Unauthorized, State, Storage, Crypto }
type Result<T> = std::result::Result<T, Error>;
fn db<T>(r: std::result::Result<T, rusqlite::Error>) -> Result<T> { r.map_err(|_| Error::Storage) }
fn crypto<T,E>(r: std::result::Result<T,E>) -> Result<T> { r.map_err(|_| Error::Crypto) }

/// Registry identity: canonical lower-case device UUID, existing rider ID and raw Ed25519 public key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub rider_id: String,
    pub device_id: String,
    pub public_key: [u8; 32],
    pub active: bool,
}
fn valid_account(s: &str) -> bool {
    (1..=128).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}
fn valid_uuid(s: &str) -> bool {
    s.len() == 36 && s.bytes().enumerate().all(|(i,b)| {
        if [8,13,18,23].contains(&i) { b == b'-' }
        else { b.is_ascii_digit() || (b'a'..=b'f').contains(&b) }
    })
}
fn valid_group(group: &[u8]) -> bool { (16..=64).contains(&group.len()) }
fn bounded_wire(wire: &[u8]) -> Result<()> {
    if wire.is_empty() || wire.len() > MAX_WIRE { Err(Error::Invalid) } else { Ok(()) }
}
impl Device {
    fn valid(&self) -> bool { valid_account(&self.rider_id) && valid_uuid(&self.device_id) }
    fn identity(&self) -> Result<Vec<u8>> {
        if !self.valid() { return Err(Error::Invalid); }
        serde_json::to_vec(&[CREDENTIAL_DOMAIN, &self.rider_id, &self.device_id]).map_err(|_| Error::Invalid)
    }
    fn credential(&self) -> Result<CredentialWithKey> {
        Ok(CredentialWithKey {
            credential: BasicCredential::new(self.identity()?).into(),
            signature_key: self.public_key.to_vec().into(),
        })
    }
}

/// Must be sourced from authenticated current account/device records and
/// authenticated exact group/epoch membership and commit receipts. In particular,
/// a plaintext untrusted delivery-service assertion is NOT an implementation.
/// No production authority implementation exists in this crate.
pub trait Authority {
    fn device(&self, device_id: &str) -> Option<Device>;
    fn live_epoch(&self, group: &[u8]) -> Option<u64>;
    /// Returns exact membership device IDs for a verified epoch/approved transition.
    fn roster(&self, group: &[u8], epoch: u64) -> Option<BTreeSet<String>>;
    fn can_stage(&self, group: &[u8], epoch: u64, actor: &str) -> bool;
    /// Authenticate an exact single-use KeyPackage lease for this transition.
    fn key_package_authorized(&self, group: &[u8], epoch: u64, actor: &str, target: &str, package: &[u8]) -> bool;
    /// Receipt must authenticate the exact bytes, group, base epoch, and actor.
    fn commit_accepted(&self, group: &[u8], base_epoch: u64, actor: &str, commit: &[u8]) -> bool;
    fn welcome_accepted(&self, group: &[u8], epoch: u64, recipient: &str, welcome: &[u8]) -> bool;
}

/// Verified candidate plan from an independent authenticated, current
/// application membership authority. No production adapter exists yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreviewOperation { Add(String), Remove(String), Rekey }

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CandidatePlan {
    pub candidate_id: String,
    pub plan_id: String,
    pub group: Vec<u8>,
    pub base_epoch: u64,
    pub application_revision: u64,
    pub actor: String,
    pub operation: PreviewOperation,
    pub old_roster: BTreeSet<String>,
    pub new_roster: BTreeSet<String>,
    pub commit: Vec<u8>,
    pub welcome: Option<Vec<u8>>,
    pub claim_receipt_id: Option<String>,
    pub key_package: Option<Vec<u8>>,
}

/// Deliberately separate from final accepted receipt APIs. The adapter must
/// authenticate exact plan/current scope/revision/bytes, claim receipt and
/// exact claimed KeyPackage bytes for admission, and pin identities;
/// a bare backend candidate or untrusted relay response is not sufficient.
pub trait PreviewAuthority: Authority {
    fn candidate_plan(&self, group: &[u8], base_epoch: u64, plan_id: &str,
        application_revision: u64, candidate_id: &str) -> Option<CandidatePlan>;
}

/// SHA256 of ASCII domain + NUL + u32 big-endian TLS length + the upstream
/// canonical RFC MLS GroupContext (version, suite, group, epoch, tree hash,
/// confirmed transcript hash, and extensions). Does not include content keys.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreviewContext {
    pub epoch: u64,
    pub digest: [u8;32],
}
fn preview_digest(provider: &RustCrypto, context: &GroupContext, group: &[u8], epoch: u64) -> Result<PreviewContext> {
    if context.protocol_version()!=ProtocolVersion::Mls10 || context.ciphersuite()!=SUITE
        || context.group_id().as_slice()!=group || context.epoch().as_u64()!=epoch
        || context.tree_hash().len()!=32 || context.confirmed_transcript_hash().len()!=32 {
        return Err(Error::Unauthorized);
    }
    let tls=crypto(context.tls_serialize_detached())?;
    bounded_wire(&tls)?;
    let mut canonical=b"rider-comms:private-mls-group-context:v1\0".to_vec();
    canonical.extend_from_slice(&(tls.len() as u32).to_be_bytes());
    canonical.extend_from_slice(&tls);
    let digest=crypto(provider.hash(HashType::Sha2_256,&canonical))?.try_into().map_err(|_|Error::Crypto)?;
    Ok(PreviewContext{epoch,digest})
}

fn preview_plan(authority:&impl PreviewAuthority,group:&[u8],base:u64,plan_id:&str,revision:u64,candidate_id:&str)->Result<CandidatePlan>{
    if !valid_uuid(plan_id)||!valid_uuid(candidate_id)||revision>i64::MAX as u64{return Err(Error::Invalid);}
    live(authority,group,base)?;
    let epoch=next(base)?;
    let plan=authority.candidate_plan(group,base,plan_id,revision,candidate_id).ok_or(Error::Unauthorized)?;
    if plan.group!=group || plan.base_epoch!=base || plan.plan_id!=plan_id || plan.candidate_id!=candidate_id
        || plan.application_revision!=revision || plan.old_roster!=expected(authority,group,base)?
        || plan.new_roster!=expected(authority,group,epoch)? || !plan.old_roster.contains(&plan.actor)
        || !plan.new_roster.contains(&plan.actor) || plan.old_roster.len()>20 || plan.new_roster.len()>20
        || !authority.can_stage(group,base,&plan.actor) {return Err(Error::Unauthorized);}
    bounded_wire(&plan.commit)?;
    let added:Vec<_>=plan.new_roster.difference(&plan.old_roster).cloned().collect();
    let removed:Vec<_>=plan.old_roster.difference(&plan.new_roster).cloned().collect();
    match &plan.operation {
        PreviewOperation::Add(target) if added==[target.clone()] && removed.is_empty() => {
            bounded_wire(plan.welcome.as_deref().ok_or(Error::Unauthorized)?)?;
            if !plan.claim_receipt_id.as_deref().is_some_and(valid_uuid){return Err(Error::Unauthorized);}
            let package=plan.key_package.as_deref().ok_or(Error::Unauthorized)?;
            let target=authority.device(target).ok_or(Error::Unauthorized)?;
            validate_public_key_package(package,&target)?;
        },
        PreviewOperation::Remove(target) if removed==[target.clone()] && added.is_empty() && plan.welcome.is_none() && plan.claim_receipt_id.is_none() && plan.key_package.is_none()=>{},
        PreviewOperation::Rekey if added.is_empty() && removed.is_empty() && plan.welcome.is_none() && plan.claim_receipt_id.is_none() && plan.key_package.is_none()=>{},
        _=>return Err(Error::Unauthorized),
    }
    if plan.new_roster.len()<2 || plan.actor.is_empty() {return Err(Error::Unauthorized);}
    for device in &plan.new_roster {
        if !authority.device(device).is_some_and(|d|d.valid()&&d.device_id==*device&&d.active){return Err(Error::Unauthorized);}
    }
    Ok(plan)
}

/// Native voice only. Authority verifies the exact active session, signed
/// group/epoch/room generation and participant mapping independently of relay.
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct VoiceMember {
    pub rider_id:String,
    pub device_id:String,
    pub participant_id:String,
}
#[derive(Debug,Clone,PartialEq,Eq)]
pub struct VoiceLease {
    pub lease_id:String,
    pub session_id:String,
    pub actor_rider_id:String,
    pub actor_device_id:String,
    pub group:Vec<u8>,
    pub epoch:u64,
    pub application_revision:u64,
    pub context_digest:[u8;32],
    // Per-device metadata binding is authenticated by the native authority,
    // but deliberately omitted from the shared sender key derivation.
    pub binding_digest:[u8;32],
    pub room_generation:String,
    pub room_id:String,
    pub expires_at:u64,
    pub members:Vec<VoiceMember>,
}
pub trait VoiceAuthority:Authority {
    /// Fetch already authenticated immutable current snapshot, not network;
    /// verify session, pins, scope, current membership/block/revocation,
    /// signed room generation and per-device participant identity.
    fn voice_lease(&self,id:&str)->Option<VoiceLease>;
}
/// Native-only staged provider capability. All callbacks synchronous under
/// native serialized owner; begin creates a closed temporary provider, install
/// copies borrowed key into native private cryptor only, commit rechecks native
/// lease/generation and atomically makes complete provider available to the
/// still-closed media gate. Abort must destroy the exact staged provider even
/// after commit succeeds if its authority becomes stale, and must not require
/// the revoked lease to still be current. This includes partial begin/install/
/// commit failure. No callback may unwind or retain Rust pointers.
pub trait VoiceInstaller {
    fn begin(&mut self,lease:&VoiceLease)->bool;
    fn install(&mut self,lease:&VoiceLease,member:&VoiceMember,key:&[u8;32])->bool;
    fn commit(&mut self,lease:&VoiceLease)->bool;
    fn abort(&mut self,lease:&VoiceLease);
}
struct VoiceInstallGuard<'a,I:VoiceInstaller>{installer:&'a mut I,lease:&'a VoiceLease,armed:bool}
impl<I:VoiceInstaller> Drop for VoiceInstallGuard<'_,I>{
    fn drop(&mut self){if self.armed{self.installer.abort(self.lease);}}
}
// RFC 4648 base64url encoding, no padding. This is public context encoding,
// not cryptography; raw group input is separately bounded to 16..64 bytes.
fn canonical_group_id(group:&[u8])->String{
    const ALPHABET:&[u8;64]=b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out=String::new();
    for chunk in group.chunks(3){
        let a=chunk[0];let b=chunk.get(1).copied().unwrap_or(0);let c=chunk.get(2).copied().unwrap_or(0);
        out.push(ALPHABET[(a>>2) as usize] as char);
        out.push(ALPHABET[(((a&3)<<4)|(b>>4)) as usize] as char);
        if chunk.len()>1{out.push(ALPHABET[(((b&15)<<2)|(c>>6)) as usize] as char);}
        if chunk.len()>2{out.push(ALPHABET[(c&63) as usize] as char);}
    }
    out
}
fn voice_context(lease:&VoiceLease,member:&VoiceMember)->Result<Vec<u8>>{
    serde_json::to_vec(&["rider-comms:private-voice-context:v2",&canonical_group_id(&lease.group),
        &lease.epoch.to_string(),&lease.application_revision.to_string(),&canonical_group_id(&lease.context_digest),
        &lease.room_generation,&lease.room_id,&member.rider_id,&member.device_id,&member.participant_id]).map_err(|_|Error::Invalid)
}
fn validate_voice_lease(authority:&impl VoiceAuthority,lease:&VoiceLease,own:&Device)->Result<BTreeSet<String>>{
    let now=unix_seconds()?;
    if !valid_uuid(&lease.lease_id)||!valid_account(&lease.session_id)||!valid_uuid(&lease.room_generation)
        ||!valid_account(&lease.room_id)||lease.application_revision>i64::MAX as u64
        ||lease.context_digest.iter().all(|b|*b==0)||lease.binding_digest.iter().all(|b|*b==0)||lease.actor_rider_id!=own.rider_id||lease.actor_device_id!=own.device_id
        ||lease.expires_at<=now||lease.expires_at>now.saturating_add(60)
        ||lease.members.len()<2||lease.members.len()>20||authority.voice_lease(&lease.lease_id).as_ref()!=Some(lease){
        return Err(Error::Unauthorized);
    }
    live(authority,&lease.group,lease.epoch)?;
    let roster=expected(authority,&lease.group,lease.epoch)?;
    Core::check_own(own,authority,&roster)?;
    let mut riders=BTreeSet::new();let mut devices=BTreeSet::new();let mut participants=BTreeSet::new();
    for member in &lease.members{
        if !valid_account(&member.rider_id)||!valid_uuid(&member.device_id)||!valid_account(&member.participant_id)
            ||!riders.insert(member.rider_id.clone())||!devices.insert(member.device_id.clone())||!participants.insert(member.participant_id.clone()){
            return Err(Error::Unauthorized);
        }
        if !authority.device(&member.device_id).is_some_and(|d|d.valid()&&d.active&&d.device_id==member.device_id&&d.rider_id==member.rider_id){
            return Err(Error::Unauthorized);
        }
    }
    if devices!=roster{return Err(Error::Unauthorized);}
    // Exact sorted canonical roster avoids equivalent reordered snapshots.
    if !lease.members.windows(2).all(|w|w[0].device_id<w[1].device_id){return Err(Error::Unauthorized);}
    Ok(roster)
}

#[derive(Default)]
struct JsonCodec;
impl Codec for JsonCodec {
    type Error = serde_json::Error;
    fn to_vec<T: Serialize>(value: &T) -> std::result::Result<Vec<u8>, Self::Error> { serde_json::to_vec(value) }
    fn from_slice<T: DeserializeOwned>(bytes: &[u8]) -> std::result::Result<T, Self::Error> { serde_json::from_slice(bytes) }
}
struct Provider<'a> { crypto: RustCrypto, storage: SqliteStorageProvider<JsonCodec, &'a Connection> }
impl<'a> OpenMlsProvider for Provider<'a> {
    type CryptoProvider = RustCrypto;
    type RandProvider = RustCrypto;
    type StorageProvider = SqliteStorageProvider<JsonCodec, &'a Connection>;
    fn crypto(&self) -> &Self::CryptoProvider { &self.crypto }
    fn rand(&self) -> &Self::RandProvider { &self.crypto }
    fn storage(&self) -> &Self::StorageProvider { &self.storage }
}

/// Explicit database creation/reopen operations. No fallback to memory/unencrypted SQLite.
pub struct Core {
    connection: Connection,
    own: Device,
}
#[derive(Clone, PartialEq, Eq)]
pub struct PendingCommit { pub base_epoch: u64, pub commit: Vec<u8>, pub welcome: Option<Vec<u8>> }
pub struct Decrypted { pub sender_device_id: String, pub plaintext: Vec<u8> }

fn bind_credential(authority: &impl Authority, credential: &Credential, key: &[u8], allow_inactive: bool) -> Result<Device> {
    if credential.credential_type() != CredentialType::Basic { return Err(Error::Unauthorized); }
    let parts: [String; 3] = serde_json::from_slice(credential.serialized_content()).map_err(|_| Error::Unauthorized)?;
    if parts[0] != CREDENTIAL_DOMAIN || !valid_account(&parts[1]) || !valid_uuid(&parts[2]) { return Err(Error::Unauthorized); }
    let device = authority.device(&parts[2]).ok_or(Error::Unauthorized)?;
    if !device.valid() || device.rider_id != parts[1] || device.device_id != parts[2] || device.public_key.as_slice() != key
        || (!allow_inactive && !device.active) || device.identity()?.as_slice() != credential.serialized_content()
    { return Err(Error::Unauthorized); }
    Ok(device)
}
fn expected(authority: &impl Authority, group: &[u8], epoch: u64) -> Result<BTreeSet<String>> {
    if !valid_group(group) || epoch > i64::MAX as u64 { return Err(Error::Invalid); }
    let roster = authority.roster(group,epoch).ok_or(Error::Unauthorized)?;
    if roster.is_empty() || roster.len() > MAX_GROUP || roster.iter().any(|id| !valid_uuid(id)) { return Err(Error::Unauthorized); }
    Ok(roster)
}
fn check_roster(
    authority: &impl Authority, members: impl Iterator<Item=Member>,
    roster: &BTreeSet<String>, permitted_inactive: &BTreeSet<String>,
) -> Result<()> {
    let mut found = BTreeSet::new();
    for member in members {
        let device = bind_credential(authority, &member.credential, &member.signature_key, true)?;
        if (!device.active && !permitted_inactive.contains(&device.device_id)) || !found.insert(device.device_id) {
            return Err(Error::Unauthorized);
        }
    }
    if &found != roster { return Err(Error::Unauthorized); }
    Ok(())
}
fn live(authority: &impl Authority, group: &[u8], epoch: u64) -> Result<()> {
    if authority.live_epoch(group) != Some(epoch) { return Err(Error::Unauthorized); }
    Ok(())
}
/// Only public TLS KeyPackage bytes and authenticated target registry descriptor are accepted.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct VerifiedKeyPackage {
    pub package_ref: [u8;32],
    pub not_before: u64,
    pub not_after: u64,
}
fn parse_public_key_package(provider: &RustCrypto, wire: &[u8]) -> Result<KeyPackage> {
    bounded_wire(wire)?;
    let package=crypto(crypto(KeyPackageIn::tls_deserialize_exact(wire))?.validate(provider,ProtocolVersion::Mls10))?;
    let lifetime=package.life_time();
    let now=unix_seconds()?;
    if package.ciphersuite()!=SUITE || package.last_resort()
        || lifetime.not_after().saturating_sub(lifetime.not_before())>KEY_PACKAGE_LIFETIME_SECONDS+KEY_PACKAGE_CLOCK_SKEW_SECONDS
        || lifetime.not_after()>now.saturating_add(KEY_PACKAGE_LIFETIME_SECONDS+KEY_PACKAGE_CLOCK_SKEW_SECONDS) {return Err(Error::Unauthorized);}
    Ok(package)
}
/// Stateless public verifier for a proof-bound reservation service. This proves
/// a package matches the supplied registered key/identity, NOT that the caller
/// authenticated that registry descriptor or that a group/epoch lease exists.
pub fn validate_public_key_package(wire:&[u8],target:&Device)->Result<VerifiedKeyPackage>{
    if !target.valid()||!target.active{return Err(Error::Unauthorized);}
    let provider=RustCrypto::default();
    let package=parse_public_key_package(&provider,wire)?;
    let leaf=package.leaf_node();
    if leaf.credential().credential_type()!=CredentialType::Basic ||
        leaf.credential().serialized_content()!=target.identity()? ||
        leaf.signature_key().as_slice()!=target.public_key {return Err(Error::Unauthorized);}
    let package_ref=crypto(package.hash_ref(&provider))?.as_slice().try_into().map_err(|_|Error::Crypto)?;
    Ok(VerifiedKeyPackage{package_ref,not_before:package.life_time().not_before(),not_after:package.life_time().not_after()})
}
fn unix_seconds()->Result<u64>{
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d|d.as_secs()).map_err(|_|Error::Invalid)
}
fn next(epoch: u64) -> Result<u64> { epoch.checked_add(1).filter(|v| *v <= i64::MAX as u64).ok_or(Error::Invalid) }
fn load(provider: &Provider, group: &[u8], epoch: u64) -> Result<MlsGroup> {
    if !valid_group(group) { return Err(Error::Invalid); }
    let state = crypto(MlsGroup::load(provider.storage(), &GroupId::from_slice(group)))?.ok_or(Error::State)?;
    if !state.is_active() || state.epoch().as_u64() != epoch || state.ciphersuite() != SUITE { return Err(Error::State); }
    Ok(state)
}
fn check_installed_digest(provider:&Provider,group:&[u8],epoch:u64,digest:&[u8;32])->Result<()> {
    // Exact pinned OpenMLS storage-provider wire type, read from the same
    // authenticated SQLCipher transaction used to load MlsGroup.
    let persisted:GroupContext=provider.storage().group_context(&GroupId::from_slice(group))
        .map_err(|_|Error::Storage)?.ok_or(Error::State)?;
    if &preview_digest(provider.crypto(),&persisted,group,epoch)?.digest!=digest{return Err(Error::Unauthorized);}
    Ok(())
}
fn protocol(wire: &[u8], group: &[u8], epoch: u64) -> Result<ProtocolMessage> {
    bounded_wire(wire)?;
    let message = crypto(crypto(MlsMessageIn::tls_deserialize_exact(wire))?.try_into_protocol_message())?;
    if message.group_id().as_slice() != group || message.epoch().as_u64() != epoch { return Err(Error::Invalid); }
    Ok(message)
}
fn sender_id(authority: &impl Authority, group: &MlsGroup, message: &ProcessedMessage) -> Result<String> {
    let Sender::Member(index) = message.sender() else { return Err(Error::Unauthorized); };
    let member = group.member_at(*index).ok_or(Error::Unauthorized)?;
    if &member.credential != message.credential() { return Err(Error::Unauthorized); }
    Ok(bind_credential(authority,&member.credential,&member.signature_key,false)?.device_id)
}

impl Core {
    /// The storage key is high-entropy random bytes from native Keychain; it is
    /// not persisted or returned by this crate. Native wrapper must ensure private,
    /// non-backup device-only directory, file protection and rollback detection.
    pub fn create(path: &Path, storage_key: &[u8;32], own: Device) -> Result<Self> {
        if !own.valid() || !own.active || storage_key.iter().all(|b| *b==0) { return Err(Error::Invalid); }
        OpenOptions::new().create_new(true).write(true).mode(0o600).open(path).map_err(|_| Error::Storage)?;
        Self::open_inner(path, storage_key, own, true)
    }
    pub fn reopen(path: &Path, storage_key: &[u8;32], own: Device) -> Result<Self> {
        Self::open_inner(path,storage_key,own,false)
    }
    fn open_inner(path: &Path, key: &[u8;32], own: Device, create: bool) -> Result<Self> {
        if !own.valid() || !own.active || key.iter().all(|b| *b==0) { return Err(Error::Invalid); }
        let mut connection = db(Connection::open_with_flags(path,OpenFlags::SQLITE_OPEN_READ_WRITE))?;
        // Direct PRAGMA is required before any helper can inspect the schema.
        // Only fixed, hexadecimal encoding of a 32-byte key enters this string.
        let mut literal = Zeroizing::new(String::from("PRAGMA key = \"x'"));
        use std::fmt::Write;
        for item in key { write!(&mut *literal,"{item:02x}").map_err(|_|Error::Storage)?; }
        literal.push_str("'\";");
        db(connection.execute_batch(literal.as_str()))?;
        let cipher: String = db(connection.query_row("PRAGMA cipher_version", [], |r|r.get(0)))?;
        if cipher.split_whitespace().next()!=Some("4.22.0") { return Err(Error::Storage); }
        let sqlite:String=db(connection.query_row("SELECT sqlite_version()",[],|r|r.get(0)))?;
        if sqlite!="3.55.0" {return Err(Error::Storage);}
        // SQLCipher 4.22 supports both extra-init hooks; without the
        // mutexed hook another first-open thread can reach codec attach
        // before cipher setup completes. Refuse an erroneously linked build.
        let mutexed:i64=db(connection.query_row("SELECT sqlite_compileoption_used('EXTRA_INIT_MUTEXED')",[],|r|r.get(0)))?;
        if mutexed!=1{return Err(Error::Storage);}
        // First real database read authenticates existing encrypted pages.
        db(connection.query_row("SELECT count(*) FROM sqlite_master",[],|r|r.get::<_,i64>(0)))?;
        db(connection.pragma_update(None,"foreign_keys","ON"))?;
        db(connection.pragma_update(None,"journal_mode","DELETE"))?;
        // Never expose voice material before durable reservation survives a process exit.
        db(connection.pragma_update(None,"synchronous","FULL"))?;
        db(connection.pragma_update(None,"secure_delete","ON"))?;
        if create {
            SqliteStorageProvider::<JsonCodec,_>::new(&mut connection).run_migrations().map_err(|_| Error::Storage)?;
            let tx = db(connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
            db(tx.execute_batch("CREATE TABLE rider_identity(singleton INTEGER PRIMARY KEY CHECK(singleton=1), identity BLOB NOT NULL, public_key BLOB NOT NULL); CREATE TABLE rider_pending(group_id BLOB PRIMARY KEY, base_epoch INTEGER NOT NULL, commit_wire BLOB NOT NULL, welcome_wire BLOB); CREATE TABLE rider_used_key_packages(package_ref BLOB PRIMARY KEY, expires_at INTEGER NOT NULL); CREATE TABLE rider_consumed_voice_generations(generation TEXT PRIMARY KEY NOT NULL, lease_id TEXT UNIQUE NOT NULL);"))?;
            db(tx.execute("INSERT INTO rider_identity VALUES(1,?1,?2)",params![own.identity()?,own.public_key.as_slice()]))?;
            db(tx.commit())?;
        } else {
            let (identity, public_key): (Vec<u8>,Vec<u8>) = db(connection.query_row("SELECT identity, public_key FROM rider_identity WHERE singleton=1",[],|r|Ok((r.get(0)?,r.get(1)?))))?;
            if identity != own.identity()? || public_key != own.public_key { return Err(Error::Unauthorized); }
        }
        Ok(Self { connection, own })
    }

    fn atomic<T>(&mut self, work: impl FnOnce(&Provider, &Connection, &Device)->Result<T>) -> Result<T> {
        let tx = db(self.connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let result = {
            let p = Provider { crypto: RustCrypto::default(), storage: SqliteStorageProvider::new(&*tx) };
            work(&p,&tx,&self.own)
        }?;
        db(tx.commit())?;
        Ok(result)
    }

    /// No mutation is durable, including read ratchets and KeyPackage
    /// consumption. Explicit rollback success is required before returning.
    fn rollback_only<T>(&mut self, work: impl FnOnce(&Provider,&Connection,&Device)->Result<T>)->Result<T>{
        let tx=db(self.connection.transaction_with_behavior(TransactionBehavior::Immediate))?;
        let result={
            let p=Provider{crypto:RustCrypto::default(),storage:SqliteStorageProvider::new(&*tx)};
            work(&p,&tx,&self.own)
        };
        db(tx.rollback())?;
        result
    }

    /// Sponsor re-opens its exact persisted pending commit, merges only in a
    /// rollback transaction and returns the actual new GroupContext digest.
    pub fn preview_pending(&mut self,authority:&impl PreviewAuthority,group:&[u8],base:u64,plan_id:&str,revision:u64,candidate_id:&str)->Result<PreviewContext>{
        self.rollback_only(|p,c,own|{
            let plan=preview_plan(authority,group,base,plan_id,revision,candidate_id)?;
            if own.device_id!=plan.actor{return Err(Error::Unauthorized);}
            Self::check_own(own,authority,&plan.old_roster)?;
            let mut state=load(p,group,base)?;
            check_roster(authority,state.members(),&plan.old_roster,&plan.old_roster.difference(&plan.new_roster).cloned().collect())?;
            let (commit,welcome):(Vec<u8>,Option<Vec<u8>>)=db(c.query_row("SELECT commit_wire,welcome_wire FROM rider_pending WHERE group_id=?1 AND base_epoch=?2",params![group,base as i64],|r|Ok((r.get(0)?,r.get(1)?))))?;
            if commit!=plan.commit||welcome!=plan.welcome{return Err(Error::Unauthorized);}
            let staged=state.pending_commit().ok_or(Error::State)?;
            validate_preview_proposals(staged,&plan,&state,authority)?;
            let digest=preview_digest(p.crypto(),staged.group_context(),group,next(base)?)?;
            crypto(state.merge_pending_commit(p))?;
            if state.epoch().as_u64()!=digest.epoch||!state.is_active(){return Err(Error::State);}
            check_roster(authority,state.members(),&plan.new_roster,&BTreeSet::new())?;
            db(c.execute("DELETE FROM rider_pending WHERE group_id=?1",params![group]))?;
            Ok(digest)
        })
    }

    /// Retained member independently processes exact authenticated Commit,
    /// without advancing live epoch or consuming ratchet state.
    pub fn preview_commit(&mut self,authority:&impl PreviewAuthority,group:&[u8],base:u64,plan_id:&str,revision:u64,candidate_id:&str,wire:&[u8])->Result<PreviewContext>{
        self.rollback_only(|p,c,own|{
            let plan=preview_plan(authority,group,base,plan_id,revision,candidate_id)?;
            if own.device_id==plan.actor||wire!=plan.commit{return Err(Error::Unauthorized);}
            Self::check_own(own,authority,&plan.old_roster)?;
            Self::check_own(own,authority,&plan.new_roster)?;
            let mut state=load(p,group,base)?;
            ensure_no_pending(c,group,&state)?;
            check_roster(authority,state.members(),&plan.old_roster,&plan.old_roster.difference(&plan.new_roster).cloned().collect())?;
            let message=crypto(state.process_message(p,protocol(wire,group,base)?))?;
            if sender_id(authority,&state,&message)?!=plan.actor{return Err(Error::Unauthorized);}
            let ProcessedMessageContent::StagedCommitMessage(commit)=message.into_content() else{return Err(Error::Invalid);};
            validate_preview_proposals(&commit,&plan,&state,authority)?;
            let digest=preview_digest(p.crypto(),commit.group_context(),group,next(base)?)?;
            crypto(state.merge_staged_commit(p,*commit))?;
            if state.epoch().as_u64()!=digest.epoch||!state.is_active(){return Err(Error::State);}
            check_roster(authority,state.members(),&plan.new_roster,&BTreeSet::new())?;
            Ok(digest)
        })
    }

    /// New target independently authenticates exact Welcome and context, not
    /// the preceding Commit (which it cannot decrypt). HPKE KeyPackage state
    /// and any group creation are rolled back, including successful preview.
    pub fn preview_welcome(&mut self,authority:&impl PreviewAuthority,group:&[u8],base:u64,plan_id:&str,revision:u64,candidate_id:&str,wire:&[u8])->Result<PreviewContext>{
        self.rollback_only(|p,_,own|{
            let plan=preview_plan(authority,group,base,plan_id,revision,candidate_id)?;
            if plan.operation!=PreviewOperation::Add(own.device_id.clone()) || plan.old_roster.contains(&own.device_id)
                || plan.welcome.as_deref()!=Some(wire){return Err(Error::Unauthorized);}
            Self::check_own(own,authority,&plan.new_roster)?;
            if crypto(MlsGroup::load(p.storage(),&GroupId::from_slice(group)))?.is_some(){return Err(Error::State);}
            let MlsMessageBodyIn::Welcome(welcome)=crypto(MlsMessageIn::tls_deserialize_exact(wire))?.extract() else{return Err(Error::Invalid);};
            let checked=validate_public_key_package(plan.key_package.as_deref().ok_or(Error::Unauthorized)?,own)?;
            if welcome.ciphersuite()!=SUITE || welcome.secrets().len()!=1
                || welcome.secrets()[0].new_member().as_slice()!=checked.package_ref{return Err(Error::Unauthorized);}
            let cfg=MlsGroupJoinConfig::builder().max_past_epochs(0).build();
            let staged=crypto(StagedWelcome::new_from_welcome(p,&cfg,welcome,None))?;
            let sender=crypto(staged.welcome_sender())?;
            if bind_credential(authority,sender.credential(),sender.signature_key().as_slice(),false)?.device_id!=plan.actor{return Err(Error::Unauthorized);}
            let digest=preview_digest(p.crypto(),staged.group_context(),group,next(base)?)?;
            check_roster(authority,staged.members(),&plan.new_roster,&BTreeSet::new())?;
            let state=crypto(staged.into_group(p))?;
            let leaf=state.own_leaf().ok_or(Error::State)?;
            if bind_credential(authority,leaf.credential(),leaf.signature_key().as_slice(),false)?!=*own || state.epoch().as_u64()!=digest.epoch{return Err(Error::Unauthorized);}
            Ok(digest)
        })
    }

    /// Fixed native-only verification of the durably installed exact committed
    /// MLS context. A preview digest/metadata receipt alone cannot pass this
    /// check. The independently authenticated expected scope is supplied by
    /// native; this status is not a remote attestation or transport grant.
    pub fn verify_committed_context(&mut self,authority:&impl Authority,signer:&impl Signer,
        group:&[u8],epoch:u64,roster:&BTreeSet<String>,context_digest:&[u8;32])->Result<()> {
        if roster.is_empty()||roster.len()>20||context_digest.iter().all(|b|*b==0){return Err(Error::Invalid);}
        self.rollback_only(|p,c,own|{
            live(authority,group,epoch)?;
            if expected(authority,group,epoch)?!=*roster{return Err(Error::Unauthorized);}
            Self::check_own(own,authority,roster)?;
            Self::signer_matches(p,own,authority,signer)?;
            let state=load(p,group,epoch)?;
            ensure_no_pending(c,group,&state)?;
            check_roster(authority,state.members(),roster,&BTreeSet::new())?;
            check_installed_digest(p,group,epoch,context_digest)
        })?;
        live(authority,group,epoch)?;
        if expected(authority,group,epoch)?!=*roster{return Err(Error::Unauthorized);}
        Self::check_own(&self.own,authority,roster)
    }

    /// Fixed-purpose native-only exporter. Only current merged, active,
    /// exact roster, independently authenticated voice lease is eligible.
    /// Keys never leave the installer callback or enter any generic buffer.
    pub fn install_voice_epoch(&mut self,authority:&impl VoiceAuthority,signer:&impl Signer,lease:&VoiceLease,installer:&mut impl VoiceInstaller)->Result<()>{
        // A fresh signature or replacement lease is not a new media key if
        // the room generation is reused. Reserve BOTH identifiers durably
        // before any installer callback sees key material. Failed/aborted
        // installs intentionally burn the generation; the native authority
        // must obtain a fresh generation for every reinstallation. This
        // local guard is not a substitute for server-wide antirollback or
        // independently verified current epoch/device custody.
        self.atomic(|p,c,own|{
            let roster=validate_voice_lease(authority,lease,own)?;
            Self::signer_matches(p,own,authority,signer)?;
            let state=load(p,&lease.group,lease.epoch)?;
            ensure_no_pending(c,&lease.group,&state)?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())?;
            check_installed_digest(p,&lease.group,lease.epoch,&lease.context_digest)?;
            if db(c.execute("INSERT OR IGNORE INTO rider_consumed_voice_generations(generation,lease_id) VALUES(?1,?2)",params![&lease.room_generation,&lease.lease_id]))?!=1{
                return Err(Error::Unauthorized);
            }
            Ok(())
        })?;
        let mut guard=VoiceInstallGuard{installer,lease,armed:false};
        self.rollback_only(|p,c,own|{
            let roster=validate_voice_lease(authority,lease,own)?;
            Self::signer_matches(p,own,authority,signer)?;
            let state=load(p,&lease.group,lease.epoch)?;
            ensure_no_pending(c,&lease.group,&state)?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())?;
            check_installed_digest(p,&lease.group,lease.epoch,&lease.context_digest)?;
            guard.armed=true;
            if !guard.installer.begin(lease){return Err(Error::State);}
            for member in &lease.members {
                // Revalidate exact signed lease before each immutable sender
                // derivation. Standard MLS exporter, never staged secret.
                validate_voice_lease(authority,lease,own)?;
                let context=voice_context(lease,member)?;
                // OpenMLS 0.10 ExportedSecret<GroupExport> contains
                // Secret with ZeroizeOnDrop. Borrow directly, no extra raw copy.
                let key=crypto(state.export_secret(p.crypto(),"rider-comms:mls-voice-key:v2",&context,32))?;
                let key:&[u8;32]=key.as_slice().try_into().map_err(|_|Error::Crypto)?;
                if !guard.installer.install(lease,member,key){return Err(Error::State);}
            }
            Ok(())
        })?;
        // Recheck current group and exact lease after successful transaction
        // rollback, before committing only the staged native provider.
        self.rollback_only(|p,c,own|{
            let roster=validate_voice_lease(authority,lease,own)?;
            let state=load(p,&lease.group,lease.epoch)?;
            ensure_no_pending(c,&lease.group,&state)?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())?;
            check_installed_digest(p,&lease.group,lease.epoch,&lease.context_digest)
        })?;
        if !guard.installer.commit(lease){return Err(Error::State);}
        // A successful installation callback is not permission to return a
        // stale provider. Revocation or replacement may arrive during commit.
        // Keep the abort guard armed until the same exact authenticated
        // scope and installed context are checked again. The native media
        // gate must independently remain closed and recheck on every frame.
        self.rollback_only(|p,c,own|{
            let roster=validate_voice_lease(authority,lease,own)?;
            let state=load(p,&lease.group,lease.epoch)?;
            ensure_no_pending(c,&lease.group,&state)?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())?;
            check_installed_digest(p,&lease.group,lease.epoch,&lease.context_digest)
        })?;
        guard.armed=false;
        Ok(())
    }

    fn signer_matches(p: &Provider, own: &Device, authority: &impl Authority, signer: &impl Signer) -> Result<()> {
        if authority.device(&own.device_id).as_ref() != Some(own) || !own.active || signer.signature_scheme() != SignatureScheme::ED25519 { return Err(Error::Unauthorized); }
        let mut challenge = b"rider-comms:native-mls-signer-check:v1".to_vec();
        challenge.extend_from_slice(&crypto(p.rand().random_array::<32>())?);
        let signature = crypto(signer.sign(&challenge))?;
        p.crypto().verify_signature(SignatureScheme::ED25519,&challenge,&own.public_key,&signature).map_err(|_|Error::Unauthorized)
    }
    fn check_own(own: &Device, authority: &impl Authority, roster: &BTreeSet<String>) -> Result<()> {
        if !roster.contains(&own.device_id) || authority.device(&own.device_id).as_ref()!=Some(own) { return Err(Error::Unauthorized); }
        Ok(())
    }

    pub fn create_group(&mut self, authority: &impl Authority, signer: &impl Signer, group: &[u8]) -> Result<()> {
        self.atomic(|p,_,own| {
            live(authority,group,0)?;
            let roster = expected(authority,group,0)?;
            if roster != BTreeSet::from([own.device_id.clone()]) { return Err(Error::Unauthorized); }
            Self::signer_matches(p,own,authority,signer)?;
            if crypto(MlsGroup::load(p.storage(),&GroupId::from_slice(group)))?.is_some() { return Err(Error::State); }
            let cfg = MlsGroupCreateConfig::builder().ciphersuite(SUITE).max_past_epochs(0).use_ratchet_tree_extension(true).build();
            let state=crypto(MlsGroup::new_with_group_id(p,signer,&cfg,GroupId::from_slice(group),own.credential()?))?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())
        })
    }
    /// Generates a genuine one-use MLS KeyPackage. OpenMLS persists its private
    /// HPKE material to the encrypted store; only the public package is returned.
    pub fn key_package(&mut self, authority: &impl Authority, signer: &impl Signer) -> Result<Vec<u8>> {
        self.atomic(|p,_,own|{
            Self::signer_matches(p,own,authority,signer)?;
            let now=unix_seconds()?;
            let lifetime=Lifetime::init(now.checked_sub(KEY_PACKAGE_CLOCK_SKEW_SECONDS).ok_or(Error::Invalid)?,
                now.checked_add(KEY_PACKAGE_LIFETIME_SECONDS).ok_or(Error::Invalid)?);
            let package=crypto(KeyPackage::builder().key_package_lifetime(lifetime).build(SUITE,p,signer,own.credential()?))?;
            let wire=crypto(package.key_package().tls_serialize_detached())?;
            bounded_wire(&wire)?;
            Ok(wire)
        })
    }
    pub fn pending(&mut self, authority: &impl Authority, group: &[u8], epoch: u64) -> Result<Option<PendingCommit>> {
        self.atomic(|p,c,own|{
            live(authority,group,epoch)?;
            let roster=expected(authority,group,epoch)?;
            Self::check_own(own,authority,&roster)?;
            let _=load(p,group,epoch)?;
            db(c.query_row("SELECT base_epoch,commit_wire,welcome_wire FROM rider_pending WHERE group_id=?1 AND base_epoch=?2",
                params![group,epoch as i64],|r|Ok(PendingCommit{base_epoch:r.get::<_,i64>(0)? as u64,commit:r.get(1)?,welcome:r.get(2)?})).optional())
        })
    }
    /// Stage exactly one admission; the public KeyPackage must match a distinct,
    /// active, authenticated device in the authority's proposed next roster.
    pub fn stage_add(&mut self, authority: &impl Authority, signer: &impl Signer, group: &[u8], epoch: u64, package: &[u8]) -> Result<PendingCommit> {
        bounded_wire(package)?;
        self.atomic(|p,c,own|{
            let (mut state,old,new)=prepare(p,c,own,authority,signer,group,epoch)?;
            let kp=parse_public_key_package(p.crypto(),package)?;
            let member=bind_credential(authority,kp.leaf_node().credential(),kp.leaf_node().signature_key().as_slice(),false)?;
            let mut planned=old.clone();
            let lifetime=kp.life_time();
            let now=unix_seconds()?;
            if !authority.key_package_authorized(group,epoch,&own.device_id,&member.device_id,package)
                || !planned.insert(member.device_id) || planned!=new {return Err(Error::Unauthorized);}
            let package_ref=crypto(kp.hash_ref(p.crypto()))?;
            db(c.execute("DELETE FROM rider_used_key_packages WHERE expires_at<=?1",params![now as i64]))?;
            if db(c.execute("INSERT OR IGNORE INTO rider_used_key_packages VALUES(?1,?2)",
                params![package_ref.as_slice(),lifetime.not_after() as i64]))? != 1 {return Err(Error::State);}
            let (commit,welcome,_)=crypto(state.add_members(p,signer,&[kp]))?;
            store_pending(c,group,epoch,commit,Some(welcome))
        })
    }
    /// Stage a normal MLS removal, including a tombstoned registry device.
    pub fn stage_remove(&mut self, authority: &impl Authority, signer: &impl Signer, group: &[u8], epoch: u64, target: &str) -> Result<PendingCommit> {
        self.atomic(|p,c,own|{
            let (mut state,old,new)=prepare(p,c,own,authority,signer,group,epoch)?;
            let mut planned=old.clone();
            if target==own.device_id || !planned.remove(target) || planned!=new {return Err(Error::Unauthorized);}
            let index=state.members().find_map(|m| {
                let d=bind_credential(authority,&m.credential,&m.signature_key,true).ok()?;
                (d.device_id==target).then_some(m.index)
            }).ok_or(Error::Unauthorized)?;
            let (commit,welcome,_)=crypto(state.remove_members(p,signer,&[index]))?;
            if welcome.is_some() {return Err(Error::State);}
            store_pending(c,group,epoch,commit,None)
        })
    }
    pub fn stage_rekey(&mut self, authority: &impl Authority, signer: &impl Signer, group: &[u8], epoch: u64) -> Result<PendingCommit> {
        self.atomic(|p,c,own|{
            let (mut state,old,new)=prepare(p,c,own,authority,signer,group,epoch)?;
            if old!=new {return Err(Error::Unauthorized);}
            let bundle=crypto(state.self_update(p,signer,LeafNodeParameters::default()))?;
            let (commit,welcome,_)=bundle.into_contents();
            if welcome.is_some(){return Err(Error::State);}
            store_pending(c,group,epoch,commit,None)
        })
    }
    /// Merge only after exact authenticated relay receipt; pending bytes survive
    /// reopen. Invalid/missing receipt rolls back and does not advance epoch.
    pub fn accept_pending(&mut self, authority: &impl Authority, group: &[u8], epoch: u64) -> Result<()> {
        self.atomic(|p,c,own|{
            let new_epoch=next(epoch)?;
            live(authority,group,new_epoch)?;
            let new=expected(authority,group,new_epoch)?;
            Self::check_own(own,authority,&new)?;
            let mut state=load(p,group,epoch)?;
            let wire: Vec<u8>=db(c.query_row("SELECT commit_wire FROM rider_pending WHERE group_id=?1 AND base_epoch=?2",params![group,epoch as i64],|r|r.get(0)))?;
            if !authority.commit_accepted(group,epoch,&own.device_id,&wire) {return Err(Error::Unauthorized);}
            crypto(state.merge_pending_commit(p))?;
            if state.epoch().as_u64()!=new_epoch {return Err(Error::State);}
            check_roster(authority,state.members(),&new,&BTreeSet::new())?;
            db(c.execute("DELETE FROM rider_pending WHERE group_id=?1",params![group]))?;
            Ok(())
        })
    }
    pub fn join(&mut self, authority: &impl Authority, group: &[u8], epoch: u64, wire: &[u8]) -> Result<()> {
        bounded_wire(wire)?;
        self.atomic(|p,_,own|{
            live(authority,group,epoch)?;
            let roster=expected(authority,group,epoch)?;
            Self::check_own(own,authority,&roster)?;
            if !authority.welcome_accepted(group,epoch,&own.device_id,wire) {return Err(Error::Unauthorized);}
            if crypto(MlsGroup::load(p.storage(),&GroupId::from_slice(group)))?.is_some() {return Err(Error::State);}
            let MlsMessageBodyIn::Welcome(welcome)=crypto(MlsMessageIn::tls_deserialize_exact(wire))?.extract() else {return Err(Error::Invalid);};
            let cfg=MlsGroupJoinConfig::builder().max_past_epochs(0).build();
            let staged=crypto(StagedWelcome::new_from_welcome(p,&cfg,welcome,None))?;
            if staged.group_context().group_id().as_slice()!=group || staged.group_context().epoch().as_u64()!=epoch
                || staged.group_context().ciphersuite()!=SUITE {return Err(Error::Invalid);}
            check_roster(authority,staged.members(),&roster,&BTreeSet::new())?;
            let state=crypto(staged.into_group(p))?;
            let leaf=state.own_leaf().ok_or(Error::State)?;
            if bind_credential(authority,leaf.credential(),leaf.signature_key().as_slice(),false)?!=*own {return Err(Error::Unauthorized);}
            Ok(())
        })
    }
    pub fn apply_commit(&mut self, authority: &impl Authority, group: &[u8], epoch: u64, actor: &str, wire: &[u8]) -> Result<()> {
        self.atomic(|p,c,own|{
            let new_epoch=next(epoch)?;
            live(authority,group,new_epoch)?;
            let old=expected(authority,group,epoch)?;
            let new=expected(authority,group,new_epoch)?;
            Self::check_own(own,authority,&new)?;
            if !authority.commit_accepted(group,epoch,actor,wire) || !new.contains(actor) || !old.contains(actor) {return Err(Error::Unauthorized);}
            let mut state=load(p,group,epoch)?;
            ensure_no_pending(c,group,&state)?;
            check_roster(authority,state.members(),&old,&old.difference(&new).cloned().collect())?;
            let message=crypto(state.process_message(p,protocol(wire,group,epoch)?))?;
            if sender_id(authority,&state,&message)?!=actor {return Err(Error::Unauthorized);}
            let ProcessedMessageContent::StagedCommitMessage(commit)=message.into_content() else {return Err(Error::Invalid);};
            crypto(state.merge_staged_commit(p,*commit))?;
            if state.epoch().as_u64()!=new_epoch || !state.is_active() {return Err(Error::State);}
            check_roster(authority,state.members(),&new,&BTreeSet::new())
        })
    }
    pub fn encrypt(&mut self,authority:&impl Authority,signer:&impl Signer,group:&[u8],epoch:u64,plaintext:&[u8])->Result<Vec<u8>>{
        if plaintext.is_empty() || plaintext.len()>MAX_MESSAGE {return Err(Error::Invalid);}
        self.atomic(|p,c,own|{
            live(authority,group,epoch)?;
            let roster=expected(authority,group,epoch)?;
            Self::check_own(own,authority,&roster)?;
            Self::signer_matches(p,own,authority,signer)?;
            let mut state=load(p,group,epoch)?;
            ensure_no_pending(c,group,&state)?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())?;
            let wire=crypto(crypto(state.create_message(p,signer,plaintext))?.tls_serialize_detached())?;
            bounded_wire(&wire)?;
            Ok(wire)
        })
    }
    pub fn decrypt(&mut self,authority:&impl Authority,group:&[u8],epoch:u64,wire:&[u8])->Result<Decrypted>{
        self.atomic(|p,c,own|{
            live(authority,group,epoch)?;
            let roster=expected(authority,group,epoch)?;
            Self::check_own(own,authority,&roster)?;
            let mut state=load(p,group,epoch)?;
            ensure_no_pending(c,group,&state)?;
            check_roster(authority,state.members(),&roster,&BTreeSet::new())?;
            let m=crypto(state.process_message(p,protocol(wire,group,epoch)?))?;
            let sender_device_id=sender_id(authority,&state,&m)?;
            let ProcessedMessageContent::ApplicationMessage(message)=m.into_content() else {return Err(Error::Invalid);};
            let plaintext=message.into_bytes();
            if plaintext.is_empty() || plaintext.len()>MAX_MESSAGE {return Err(Error::Invalid);}
            Ok(Decrypted{sender_device_id,plaintext})
        })
    }
}
fn validate_preview_proposals(staged:&StagedCommit,plan:&CandidatePlan,state:&MlsGroup,authority:&impl Authority)->Result<()>{
    match &plan.operation {
        PreviewOperation::Add(target)=>{
            if staged.queued_proposals().count()!=1{return Err(Error::Unauthorized);}
            let add=staged.add_proposals().next().ok_or(Error::Unauthorized)?;
            let package=add.add_proposal().key_package();
            if crypto(package.tls_serialize_detached())?.as_slice()!=plan.key_package.as_deref().ok_or(Error::Unauthorized)? {return Err(Error::Unauthorized);}
            let leaf=package.leaf_node();
            if bind_credential(authority,leaf.credential(),leaf.signature_key().as_slice(),false)?.device_id!=*target{return Err(Error::Unauthorized);}
        },
        PreviewOperation::Remove(target)=>{
            if staged.queued_proposals().count()!=1{return Err(Error::Unauthorized);}
            let remove=staged.remove_proposals().next().ok_or(Error::Unauthorized)?;
            let member=state.member_at(remove.remove_proposal().removed()).ok_or(Error::Unauthorized)?;
            if bind_credential(authority,&member.credential,&member.signature_key,true)?.device_id!=*target{return Err(Error::Unauthorized);}
        },
        PreviewOperation::Rekey=>{if staged.queued_proposals().count()!=0{return Err(Error::Unauthorized);}},
    }
    Ok(())
}
fn ensure_no_pending(c:&Connection,group:&[u8],state:&MlsGroup)->Result<()> {
    if state.pending_commit().is_some() || db(c.query_row("SELECT 1 FROM rider_pending WHERE group_id=?1",params![group],|r|r.get::<_,i64>(0)).optional())?.is_some(){return Err(Error::State);}
    Ok(())
}
fn prepare(p:&Provider,c:&Connection,own:&Device,authority:&impl Authority,signer:&impl Signer,group:&[u8],epoch:u64)->Result<(MlsGroup,BTreeSet<String>,BTreeSet<String>)>{
    live(authority,group,epoch)?;
    if !authority.can_stage(group,epoch,&own.device_id) {return Err(Error::Unauthorized);}
    let old=expected(authority,group,epoch)?;
    let new=expected(authority,group,next(epoch)?)?;
    Core::check_own(own,authority,&old)?;
    Core::check_own(own,authority,&new)?;
    Core::signer_matches(p,own,authority,signer)?;
    let state=load(p,group,epoch)?;
    ensure_no_pending(c,group,&state)?;
    check_roster(authority,state.members(),&old,&old.difference(&new).cloned().collect())?;
    for id in &new {if !authority.device(id).is_some_and(|d|d.valid() && d.active && d.device_id==*id){return Err(Error::Unauthorized);}}
    Ok((state,old,new))
}
fn store_pending(c:&Connection,group:&[u8],epoch:u64,commit:MlsMessageOut,welcome:Option<MlsMessageOut>)->Result<PendingCommit>{
    let commit=crypto(commit.tls_serialize_detached())?;
    let welcome=welcome.map(|w|crypto(w.tls_serialize_detached())).transpose()?;
    bounded_wire(&commit)?;
    if let Some(w)=&welcome{bounded_wire(w)?;}
    db(c.execute("INSERT INTO rider_pending(group_id,base_epoch,commit_wire,welcome_wire) VALUES(?1,?2,?3,?4)",params![group,epoch as i64,&commit,&welcome]))?;
    Ok(PendingCommit{base_epoch:epoch,commit,welcome})
}
