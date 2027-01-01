#![deny(unsafe_op_in_unsafe_fn)]
//! Native-only C ABI for the staged MLS core. No JS or production activation.
//! All C pointers must satisfy the documented memory/lifetime contract.
//! Opaque numeric handles are process-unique and confined to the creating thread.

use std::{cell::RefCell, collections::{BTreeMap,BTreeSet}, ffi::c_void, fs,
    os::unix::fs::MetadataExt, panic::{AssertUnwindSafe,catch_unwind}, path::{Path,PathBuf},
    sync::{Mutex,atomic::{AtomicU64,Ordering}}};
use openmls_traits::{signatures::{Signer,SignerError},types::SignatureScheme};
use rider_private_mls::{Authority,CandidatePlan,Core,Device,Error,PendingCommit,PreviewAuthority,PreviewOperation,VoiceAuthority,VoiceInstaller,VoiceLease,VoiceMember};
use serde::{Deserialize,Serialize};
use zeroize::{Zeroize,Zeroizing};

const MAX_REQUEST: usize=4096;
const MAX_WIRE: usize=1_048_576;
const MAX_REPLY: usize=65_536;
const MAX_OUTPUT: usize=2*MAX_WIRE+16;
const MAX_CORES:usize=8;
const MAX_BUFFERS:usize=16;

const OK:i32=0;
const INVALID:i32=1;
const UNAUTHORIZED:i32=2;
const STATE_ERROR:i32=3;
const STORAGE:i32=4;
const CRYPTO:i32=5;
const BUSY:i32=6;
const PANIC:i32=7;
type Result<T>=std::result::Result<T,i32>;
fn map(e:Error)->i32{match e{Error::Invalid=>INVALID,Error::Unauthorized=>UNAUTHORIZED,Error::State=>STATE_ERROR,Error::Storage=>STORAGE,Error::Crypto=>CRYPTO}}

#[repr(C)]
#[derive(Debug,PartialEq,Eq)]
pub struct MlsResult {pub status:i32,pub handle:u64,pub length:usize}
impl MlsResult{
    fn error(status:i32)->Self{Self{status,handle:0,length:0}}
    fn success(handle:u64,length:usize)->Self{Self{status:OK,handle,length}}
}

/// Callback writes at most cap bytes and sets out_len; 0 means successful.
/// Neither request nor wire/output pointers may be retained. Native callback
/// must not unwind, reenter this ABI, or perform a network call.
pub type NativeCallback=unsafe extern "C" fn(
    ctx:*mut c_void, request:*const u8, request_len:usize,
    wire:*const u8, wire_len:usize, out:*mut u8, cap:usize, out_len:*mut usize,
)->i32;
#[repr(C)]
#[derive(Clone,Copy)]
pub struct Callbacks{
    pub context:*mut c_void,
    pub storage_key:Option<NativeCallback>,
    pub signer:Option<NativeCallback>,
    pub authority:Option<NativeCallback>,
}
fn callback(call:Option<NativeCallback>,ctx:*mut c_void,request:&[u8],wire:&[u8],cap:usize)->Result<Zeroizing<Vec<u8>>>{
    let call=call.ok_or(INVALID)?;
    if request.len()>MAX_REQUEST||wire.len()>MAX_WIRE||cap>MAX_REPLY{return Err(INVALID);}
    let mut output=Zeroizing::new(vec![0;cap]);let mut length=0usize;
    // SAFETY: callback lifetime/ABI and context supplied by native caller;
    // every input/output pointer references live Rust storage for this call.
    let code=unsafe{call(ctx,request.as_ptr(),request.len(),wire.as_ptr(),wire.len(),output.as_mut_ptr(),cap,&mut length)};
    if code!=0||length>cap{return Err(UNAUTHORIZED);}
    // Zero any unreported bytes before truncation.
    output[length..].zeroize();
    output.truncate(length);
    Ok(output)
}

#[derive(Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct DeviceWire{rider_id:String,device_id:String,public_key:[u8;32],active:bool}
impl From<DeviceWire> for Device{
    fn from(d:DeviceWire)->Self{Self{rider_id:d.rider_id,device_id:d.device_id,public_key:d.public_key,active:d.active}}
}

struct NativeSigner(Callbacks);
impl Signer for NativeSigner{
    fn sign(&self,payload:&[u8])->std::result::Result<Vec<u8>,SignerError>{
        let proof=callback(self.0.signer,self.0.context,b"rider-native-mls-sign-v1",payload,64).map_err(|_|SignerError::SigningError)?;
        if proof.len()!=64{return Err(SignerError::InvalidSignature);}
        Ok(proof.to_vec())
    }
    fn signature_scheme(&self)->SignatureScheme{SignatureScheme::ED25519}
}

#[derive(Serialize)]
#[serde(tag="op",rename_all="snake_case")]
enum AuthorityRequest<'a>{
    Device{device_id:&'a str},
    LiveEpoch{group:&'a[u8]},
    Roster{group:&'a[u8],epoch:u64},
    CanStage{group:&'a[u8],epoch:u64,actor:&'a str},
    KeyPackageAuthorized{group:&'a[u8],epoch:u64,actor:&'a str,target:&'a str},
    CommitAccepted{group:&'a[u8],base_epoch:u64,actor:&'a str},
    WelcomeAccepted{group:&'a[u8],epoch:u64,recipient:&'a str},
}
struct NativeAuthority(Callbacks);
impl NativeAuthority{
    fn request<T:serde::de::DeserializeOwned>(&self,req:AuthorityRequest,wire:&[u8])->Option<T>{
        let metadata=serde_json::to_vec(&req).ok()?;
        let result=callback(self.0.authority,self.0.context,&metadata,wire,MAX_REPLY).ok()?;
        serde_json::from_slice(&result).ok()
    }
}
impl Authority for NativeAuthority{
    fn device(&self,device_id:&str)->Option<Device>{self.request::<DeviceWire>(AuthorityRequest::Device{device_id},&[]).map(Into::into)}
    fn live_epoch(&self,group:&[u8])->Option<u64>{self.request(AuthorityRequest::LiveEpoch{group},&[])}
    fn roster(&self,group:&[u8],epoch:u64)->Option<BTreeSet<String>>{
        let list:Vec<String>=self.request(AuthorityRequest::Roster{group,epoch},&[])?;
        if list.len()>128{return None;}
        let set:BTreeSet<_>=list.iter().cloned().collect();
        (set.len()==list.len()).then_some(set)
    }
    fn can_stage(&self,group:&[u8],epoch:u64,actor:&str)->bool{self.request(AuthorityRequest::CanStage{group,epoch,actor},&[]).unwrap_or(false)}
    fn key_package_authorized(&self,group:&[u8],epoch:u64,actor:&str,target:&str,package:&[u8])->bool{
        self.request(AuthorityRequest::KeyPackageAuthorized{group,epoch,actor,target},package).unwrap_or(false)
    }
    fn commit_accepted(&self,group:&[u8],base_epoch:u64,actor:&str,commit:&[u8])->bool{
        self.request(AuthorityRequest::CommitAccepted{group,base_epoch,actor},commit).unwrap_or(false)
    }
    fn welcome_accepted(&self,group:&[u8],epoch:u64,recipient:&str,welcome:&[u8])->bool{
        self.request(AuthorityRequest::WelcomeAccepted{group,epoch,recipient},welcome).unwrap_or(false)
    }
}
// Keep the handle only for explicit destruction after revocation. A failed
// current-device check closes the database and irreversibly invalidates it.
struct Session{core:Option<Core>,own:Device,callbacks:Callbacks,_lease:CoreLease}
// Thread-local handles alone do not prevent competing valid native sessions
// reopening the same encrypted DB or creating a second DB for one device.
// This process-wide reservation is held until explicit destruction (including
// revoked handles) or thread teardown. Never hold the mutex during callbacks.
struct Reservations{devices:BTreeSet<String>,paths:BTreeSet<PathBuf>}
static RESERVATIONS:Mutex<Reservations>=Mutex::new(Reservations{devices:BTreeSet::new(),paths:BTreeSet::new()});
struct CoreLease{device:String,path:PathBuf}
impl CoreLease{
    fn acquire(device:&str,path:PathBuf)->Result<Self>{
        let mut active=RESERVATIONS.lock().map_err(|_|STATE_ERROR)?;
        if active.devices.contains(device)||active.paths.contains(&path)||active.devices.len()>=64{return Err(BUSY);}
        active.devices.insert(device.to_owned());active.paths.insert(path.clone());
        Ok(Self{device:device.to_owned(),path})
    }
}
impl Drop for CoreLease{
    fn drop(&mut self){
        if let Ok(mut active)=RESERVATIONS.lock(){
            active.devices.remove(&self.device);active.paths.remove(&self.path);
        }
        // A poisoned reservation mutex stays unavailable, not silently reset.
    }
}
fn canonical_database_path(path:&Path,create:bool)->Result<PathBuf>{
    if !path.is_absolute(){return Err(INVALID);}
    let name=path.file_name().ok_or(INVALID)?;
    let parent=fs::canonicalize(path.parent().ok_or(INVALID)?).map_err(|_|STORAGE)?;
    let path=parent.join(name);
    // Native owns the trusted container; do not follow a final-component
    // symlink, hard-link alias, or special file into the encrypted store.
    match fs::symlink_metadata(&path){
        Ok(meta) if !create&&meta.is_file()&&meta.nlink()==1=>{},
        Err(err) if create&&err.kind()==std::io::ErrorKind::NotFound=>{},
        _=>return Err(STORAGE),
    }
    Ok(path)
}
#[derive(Clone)]
struct OutputScope{group:Vec<u8>,epoch:u64,roster:BTreeSet<String>,next_roster:Option<BTreeSet<String>>}
impl OutputScope {
    fn current(&self, authority:&NativeAuthority)->bool{
        authority.live_epoch(&self.group)==Some(self.epoch)
            && authority.roster(&self.group,self.epoch).as_ref()==Some(&self.roster)
            && self.next_roster.as_ref().is_none_or(|next|self.epoch.checked_add(1)
                .is_some_and(|epoch|authority.roster(&self.group,epoch).as_ref()==Some(next)))
    }
}
struct OwnedBuffer{core:u64,bytes:Zeroizing<Vec<u8>>,scope:Option<OutputScope>}
#[derive(Default)]
struct State{cores:BTreeMap<u64,Session>,buffers:BTreeMap<u64,OwnedBuffer>}
impl State {
    fn current_session(&mut self, id:u64)->Result<&mut Session>{
        let session=self.cores.get_mut(&id).ok_or(STATE_ERROR)?;
        let current=session.core.is_some() && NativeAuthority(session.callbacks).device(&session.own.device_id).as_ref()==Some(&session.own);
        if !current {
            // Fail closed on missing, inactive, changed, or unverified device.
            // Never reopen an old handle if the device appears current later.
            session.core.take();
            self.buffers.retain(|_,buffer|buffer.core!=id);
            return Err(UNAUTHORIZED);
        }
        Ok(session)
    }
}
thread_local!{static OWNER:RefCell<State>=RefCell::new(State::default());}
static NEXT:AtomicU64=AtomicU64::new(1);
fn handle()->Result<u64>{NEXT.try_update(Ordering::Relaxed,Ordering::Relaxed,|v|v.checked_add(1)).map_err(|_|STATE_ERROR)}
fn guard(work:impl FnOnce()->Result<MlsResult>)->MlsResult{
    match catch_unwind(AssertUnwindSafe(work)){
        Ok(Ok(result))=>result,
        Ok(Err(status))=>MlsResult::error(status),
        Err(_)=>{
            // Drop all thread-owned state after an unexpected unwind; native
            // owner must discard every handle on this thread and recover.
            OWNER.with(|owner|{if let Ok(mut state)=owner.try_borrow_mut(){*state=State::default();}});
            MlsResult::error(PANIC)
        }
    }
}
unsafe fn input<'a>(ptr:*const u8,len:usize,max:usize)->Result<&'a[u8]>{
    if len>max||len>isize::MAX as usize|| (len!=0&&ptr.is_null()){return Err(INVALID);}
    if len==0{return Ok(&[]);}
    // SAFETY: per C header, ptr references a readable allocation of len bytes
    // throughout this synchronous call; lifetime does not escape call scope.
    Ok(unsafe{std::slice::from_raw_parts(ptr,len)})
}

#[derive(Serialize)]
struct KeyRequest<'a>{create:bool,rider_id:&'a str,device_id:&'a str}
/// # Safety
/// Path/identity are readable UTF-8/JSON allocations until return. Callback
/// context and function pointers remain valid until destroy on this thread.
/// Native caller owns path, platform file protection and secure Keychain custody.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc_mls_open(path:*const u8,path_len:usize,identity:*const u8,identity_len:usize,create:u8,callbacks:Callbacks)->MlsResult{
    guard(||{
        if create>1||callbacks.storage_key.is_none()||callbacks.signer.is_none()||callbacks.authority.is_none(){return Err(INVALID);}
        let path=std::str::from_utf8(unsafe{input(path,path_len,MAX_REQUEST)}?).map_err(|_|INVALID)?;
        if path.is_empty()||path.as_bytes().contains(&0){return Err(INVALID);}
        let own:Device=serde_json::from_slice::<DeviceWire>(unsafe{input(identity,identity_len,MAX_REQUEST)}?).map_err(|_|INVALID)?.into();
        OWNER.with(|owner|{
            let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
            if state.cores.len()>=MAX_CORES{return Err(BUSY);}
            // Refuse before touching keychain if caller cannot attest this exact device.
            if NativeAuthority(callbacks).device(&own.device_id).as_ref()!=Some(&own)||!own.active{return Err(UNAUTHORIZED);}
            let canonical=canonical_database_path(Path::new(path),create==1)?;
            let lease=CoreLease::acquire(&own.device_id,canonical.clone())?;
            let req=serde_json::to_vec(&KeyRequest{create:create==1,rider_id:&own.rider_id,device_id:&own.device_id}).map_err(|_|INVALID)?;
            let bytes=callback(callbacks.storage_key,callbacks.context,&req,&[],32)?;
            let key:&[u8;32]=bytes.as_slice().try_into().map_err(|_|STORAGE)?;
            let core=if create==1{Core::create(&canonical,key,own.clone())}else{Core::reopen(&canonical,key,own.clone())}.map_err(map)?;
            let id=handle()?;
            state.cores.insert(id,Session{core:Some(core),own,callbacks,_lease:lease});
            Ok(MlsResult::success(id,0))
        })
    })
}

#[derive(Deserialize)]
#[serde(tag="op",rename_all="snake_case",deny_unknown_fields)]
enum Request{
    CreateGroup{group:Vec<u8>},KeyPackage{},
    Pending{group:Vec<u8>,epoch:u64},
    StageAdd{group:Vec<u8>,epoch:u64},StageRemove{group:Vec<u8>,epoch:u64,target:String},
    StageRekey{group:Vec<u8>,epoch:u64},AcceptPending{group:Vec<u8>,epoch:u64},
    Join{group:Vec<u8>,epoch:u64},ApplyCommit{group:Vec<u8>,epoch:u64,actor:String},
    Encrypt{group:Vec<u8>,epoch:u64},Decrypt{group:Vec<u8>,epoch:u64},
}
impl Request {
    fn output_scope(&self, session:&Session)->Result<Option<OutputScope>>{
        let (group,epoch)=match self {
            Self::Pending{group,epoch}|Self::StageAdd{group,epoch}|Self::StageRemove{group,epoch,..}
            |Self::StageRekey{group,epoch}|Self::Encrypt{group,epoch}|Self::Decrypt{group,epoch}=>(group,*epoch),
            _=>return Ok(None),
        };
        let authority=NativeAuthority(session.callbacks);
        let roster=authority.roster(group,epoch).ok_or(UNAUTHORIZED)?;
        if !roster.contains(&session.own.device_id)||authority.live_epoch(group)!=Some(epoch){return Err(UNAUTHORIZED);}
        Ok(Some(OutputScope{group:group.clone(),epoch,roster,next_roster:None}))
    }
}
fn pending_wire(p:PendingCommit)->Result<Vec<u8>>{
    let welcome=p.welcome.unwrap_or_default();
    if p.commit.is_empty()||p.commit.len()>MAX_WIRE||welcome.len()>MAX_WIRE{return Err(STATE_ERROR);}
    let mut out=Vec::with_capacity(16+p.commit.len()+welcome.len());
    out.extend_from_slice(&p.base_epoch.to_be_bytes());
    out.extend_from_slice(&(p.commit.len() as u32).to_be_bytes());
    out.extend_from_slice(&(welcome.len() as u32).to_be_bytes());
    out.extend_from_slice(&p.commit);out.extend_from_slice(&welcome);Ok(out)
}
fn empty_payload(payload:&[u8])->Result<()>{if payload.is_empty(){Ok(())}else{Err(INVALID)}}
fn call(session:&mut Session,request:Request,payload:&[u8])->Result<Vec<u8>>{
    let a=NativeAuthority(session.callbacks);let s=NativeSigner(session.callbacks);let c=session.core.as_mut().ok_or(UNAUTHORIZED)?;
    match request{
        Request::CreateGroup{group}=>{empty_payload(payload)?;c.create_group(&a,&s,&group).map_err(map)?;Ok(vec![])},
        Request::KeyPackage{}=>{empty_payload(payload)?;c.key_package(&a,&s).map_err(map)},
        Request::Pending{group,epoch}=>{empty_payload(payload)?;c.pending(&a,&group,epoch).map_err(map)?.map(pending_wire).transpose().map(Option::unwrap_or_default)},
        Request::StageAdd{group,epoch}=>pending_wire(c.stage_add(&a,&s,&group,epoch,payload).map_err(map)?),
        Request::StageRemove{group,epoch,target}=>{empty_payload(payload)?;pending_wire(c.stage_remove(&a,&s,&group,epoch,&target).map_err(map)?)},
        Request::StageRekey{group,epoch}=>{empty_payload(payload)?;pending_wire(c.stage_rekey(&a,&s,&group,epoch).map_err(map)?)},
        Request::AcceptPending{group,epoch}=>{empty_payload(payload)?;c.accept_pending(&a,&group,epoch).map_err(map)?;Ok(vec![])},
        Request::Join{group,epoch}=>{c.join(&a,&group,epoch,payload).map_err(map)?;Ok(vec![])},
        Request::ApplyCommit{group,epoch,actor}=>{c.apply_commit(&a,&group,epoch,&actor,payload).map_err(map)?;Ok(vec![])},
        Request::Encrypt{group,epoch}=>c.encrypt(&a,&s,&group,epoch,payload).map_err(map),
        Request::Decrypt{group,epoch}=>{
            let mut message=c.decrypt(&a,&group,epoch,payload).map_err(map)?;
            let mut out=Vec::with_capacity(36+message.plaintext.len());
            out.extend_from_slice(message.sender_device_id.as_bytes());
            out.extend_from_slice(&message.plaintext);
            message.plaintext.zeroize();Ok(out)
        }
    }
}
/// # Safety
/// Request/payload must be readable until return; handle owned by this thread.
/// Native callback context must remain valid. No pointers are retained.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc_mls_call(core:u64,request:*const u8,request_len:usize,payload:*const u8,payload_len:usize)->MlsResult{
    guard(||{
        let request:Request=serde_json::from_slice(unsafe{input(request,request_len,MAX_REQUEST)}?).map_err(|_|INVALID)?;
        let payload=unsafe{input(payload,payload_len,MAX_WIRE)}?;
        OWNER.with(|owner|{
            let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
            // Reserve buffer slot/handle before any ratchet or database mutation.
            if state.buffers.len()>=MAX_BUFFERS{return Err(BUSY);}
            let output_handle=handle()?;
            let session=state.current_session(core)?;
            let scope=request.output_scope(session)?;
            let output=Zeroizing::new(call(session,request,payload)?);
            if scope.as_ref().is_some_and(|scope|!scope.current(&NativeAuthority(session.callbacks))){return Err(UNAUTHORIZED);}
            if output.len()>MAX_OUTPUT{return Err(STATE_ERROR);}
            if output.is_empty(){return Ok(MlsResult::success(0,0));}
            let length=output.len();
            state.buffers.insert(output_handle,OwnedBuffer{core,bytes:output,scope});
            Ok(MlsResult::success(output_handle,length))
        })
    })
}

// A new versioned entry point; no change to the existing C callback structure
// or general rc_mls_call opcode schema. Every exact candidate is attested
// independently by a native callback, separate from ordinary live authority.
const MAX_PREVIEW_WIRE:usize=3*MAX_WIRE+12;
#[derive(Deserialize)]
#[serde(rename_all="snake_case")]
enum PreviewRole { Pending, Commit, Welcome }
#[derive(Deserialize)]
#[serde(rename_all="snake_case")]
enum Operation { Add, Remove, Rekey }
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PreviewRequest {
    role:PreviewRole, candidate_id:String,plan_id:String,group:Vec<u8>,base_epoch:u64,
    application_revision:u64, actor:String,operation:Operation,
    #[serde(deserialize_with="required_option")]
    target_device_id:Option<String>,
    old_roster:Vec<String>,new_roster:Vec<String>,
    #[serde(deserialize_with="required_option")]
    claim_receipt_id:Option<String>,
    #[serde(deserialize_with="required_option")]
    expected_context_digest:Option<[u8;32]>,

}
fn required_option<'de,D:serde::Deserializer<'de>,T:Deserialize<'de>>(deserializer:D)->std::result::Result<Option<T>,D::Error>{
    Option::<T>::deserialize(deserializer)
}
fn roster_set(list:Vec<String>)->Result<BTreeSet<String>>{
    if list.is_empty()||list.len()>20{return Err(INVALID);}
    let len=list.len();let set:BTreeSet<_>=list.into_iter().collect();
    if set.len()!=len{return Err(INVALID);}
    Ok(set)
}
fn frame(wire:&[u8])->Result<(&[u8],&[u8],&[u8])>{
    if wire.len()<12||wire.len()>MAX_PREVIEW_WIRE{return Err(INVALID);}
    let c=u32::from_be_bytes(wire[..4].try_into().map_err(|_|INVALID)?) as usize;
    let w=u32::from_be_bytes(wire[4..8].try_into().map_err(|_|INVALID)?) as usize;
    let k=u32::from_be_bytes(wire[8..12].try_into().map_err(|_|INVALID)?) as usize;
    if c==0||[c,w,k].iter().any(|n|*n>MAX_WIRE)||12+c+w+k!=wire.len(){return Err(INVALID);}
    Ok((&wire[12..12+c],&wire[12+c..12+c+w],&wire[12+c+w..]))
}
fn verify_preview(call:Option<NativeCallback>,ctx:*mut c_void,request:&[u8],wire:&[u8])->Result<()>{
    let call=call.ok_or(INVALID)?;
    if request.len()>MAX_REQUEST||wire.len()>MAX_PREVIEW_WIRE{return Err(INVALID);}
    // Dedicated callback receives exact original bounded metadata + frame and
    // must verify the immutable authenticated candidate/plan/claim snapshot.
    // It may return exactly one affirmative byte; no key material or arbitrary JSON.
    let mut response=[0u8;1];let mut length=0usize;
    let code=unsafe{call(ctx,request.as_ptr(),request.len(),wire.as_ptr(),wire.len(),response.as_mut_ptr(),1,&mut length)};
    if code!=0||length!=1||response!=[1]{return Err(UNAUTHORIZED);}
    Ok(())
}
struct NativePreviewAuthority{ordinary:NativeAuthority,plan:CandidatePlan}
impl Authority for NativePreviewAuthority{
    fn device(&self,id:&str)->Option<Device>{self.ordinary.device(id)}
    fn live_epoch(&self,group:&[u8])->Option<u64>{self.ordinary.live_epoch(group)}
    fn roster(&self,group:&[u8],epoch:u64)->Option<BTreeSet<String>>{self.ordinary.roster(group,epoch)}
    fn can_stage(&self,group:&[u8],epoch:u64,actor:&str)->bool{self.ordinary.can_stage(group,epoch,actor)}
    fn key_package_authorized(&self,group:&[u8],epoch:u64,actor:&str,target:&str,package:&[u8])->bool{self.ordinary.key_package_authorized(group,epoch,actor,target,package)}
    fn commit_accepted(&self,group:&[u8],base:u64,actor:&str,commit:&[u8])->bool{self.ordinary.commit_accepted(group,base,actor,commit)}
    fn welcome_accepted(&self,group:&[u8],epoch:u64,recipient:&str,welcome:&[u8])->bool{self.ordinary.welcome_accepted(group,epoch,recipient,welcome)}
}
impl PreviewAuthority for NativePreviewAuthority{
    fn candidate_plan(&self,group:&[u8],base:u64,plan_id:&str,revision:u64,candidate_id:&str)->Option<CandidatePlan>{
        let p=&self.plan;
        (p.group==group&&p.base_epoch==base&&p.plan_id==plan_id&&p.application_revision==revision&&p.candidate_id==candidate_id).then(||p.clone())
    }
}
/// # Safety
/// Metadata/frame pointers and synchronous preview authority callback are
/// valid for this call. Same thread/current retained session callback context.
/// Neither callback nor pointers are retained. No JS generic invocation.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc_mls_preview_v1(core:u64,request:*const u8,request_len:usize,
    wire:*const u8,wire_len:usize,preview_authority:Option<NativeCallback>)->MlsResult{
    guard(||{
        let metadata=unsafe{input(request,request_len,MAX_REQUEST)}?;
        let req:PreviewRequest=serde_json::from_slice(metadata).map_err(|_|INVALID)?;
        let wire=unsafe{input(wire,wire_len,MAX_PREVIEW_WIRE)}?;
        let (commit,welcome,package)=frame(wire)?;
        match (&req.role,req.expected_context_digest) {
            (PreviewRole::Pending,None)|(PreviewRole::Commit,Some(_))|(PreviewRole::Welcome,Some(_))=>{},
            _=>return Err(INVALID),
        }
        let operation=match (req.operation,req.target_device_id){
            (Operation::Add,Some(target)) if !welcome.is_empty()&&!package.is_empty()&&req.claim_receipt_id.is_some()=>PreviewOperation::Add(target),
            (Operation::Remove,Some(target)) if welcome.is_empty()&&package.is_empty()&&req.claim_receipt_id.is_none()=>PreviewOperation::Remove(target),
            (Operation::Rekey,None) if welcome.is_empty()&&package.is_empty()&&req.claim_receipt_id.is_none()=>PreviewOperation::Rekey,
            _=>return Err(INVALID),
        };
        let plan=CandidatePlan{candidate_id:req.candidate_id,plan_id:req.plan_id,group:req.group,base_epoch:req.base_epoch,
            application_revision:req.application_revision,actor:req.actor,operation,
            old_roster:roster_set(req.old_roster)?,new_roster:roster_set(req.new_roster)?,
            commit:commit.to_vec(),welcome:(!welcome.is_empty()).then(||welcome.to_vec()),claim_receipt_id:req.claim_receipt_id,
            key_package:(!package.is_empty()).then(||package.to_vec())};
        OWNER.with(|owner|{
            let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
            if state.buffers.len()>=MAX_BUFFERS{return Err(BUSY);}
            let output_handle=handle()?;
            let session=state.current_session(core)?;
            // Verify while the existing thread owner is borrowed: callback
            // reentry fails BUSY and the callback cannot swap the live core.
            verify_preview(preview_authority,session.callbacks.context,metadata,wire)?;
            let authority=NativePreviewAuthority{ordinary:NativeAuthority(session.callbacks),plan};
            let plan=&authority.plan;
            let result=match req.role{
                PreviewRole::Pending=>session.core.as_mut().ok_or(UNAUTHORIZED)?.preview_pending(&authority,&plan.group,plan.base_epoch,&plan.plan_id,plan.application_revision,&plan.candidate_id),
                PreviewRole::Commit=>session.core.as_mut().ok_or(UNAUTHORIZED)?.preview_commit(&authority,&plan.group,plan.base_epoch,&plan.plan_id,plan.application_revision,&plan.candidate_id,commit),
                PreviewRole::Welcome=>session.core.as_mut().ok_or(UNAUTHORIZED)?.preview_welcome(&authority,&plan.group,plan.base_epoch,&plan.plan_id,plan.application_revision,&plan.candidate_id,welcome),
            }.map_err(map)?;
            if req.expected_context_digest.is_some_and(|d|d!=result.digest){return Err(UNAUTHORIZED);}
            let scope=OutputScope{group:plan.group.clone(),epoch:plan.base_epoch,roster:plan.old_roster.clone(),next_roster:Some(plan.new_roster.clone())};
            if !scope.current(&NativeAuthority(session.callbacks)){return Err(UNAUTHORIZED);}
            let bytes=Zeroizing::new(result.digest.to_vec());
            state.buffers.insert(output_handle,OwnedBuffer{core,bytes,scope:Some(scope)});
            Ok(MlsResult::success(output_handle,32))
        })
    })
}


// Fixed-purpose status-only verification of actual local committed epoch.
// This does not activate voice or produce remote installation attestation.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CommittedContextRequest {
    group:Vec<u8>,epoch:u64,application_revision:u64,roster:Vec<String>,
    context_digest:[u8;32],binding_digest:[u8;32],
}
/// # Safety
/// Exact scoped metadata and callback are valid on the owner thread. The
/// verifier must independently authenticate the current signed metadata,
/// receipt, device/session, application revision, epoch and complete roster
/// bound to the exact binding digest. A bare boolean from JS is insufficient.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc_mls_verify_committed_context_v1(core:u64,request:*const u8,request_len:usize,
    scope_authority:Option<NativeCallback>)->MlsResult{
    guard(||{
        let metadata=unsafe{input(request,request_len,MAX_REQUEST)}?;
        let req:CommittedContextRequest=serde_json::from_slice(metadata).map_err(|_|INVALID)?;
        if !(16..=64).contains(&req.group.len())||req.epoch>i64::MAX as u64||req.application_revision>i64::MAX as u64
            ||!req.roster.windows(2).all(|pair|pair[0]<pair[1])||req.binding_digest.iter().all(|b|*b==0)
            ||req.context_digest.iter().all(|b|*b==0){return Err(INVALID);}
        let roster=roster_set(req.roster)?;
        OWNER.with(|owner|{
            let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
            let session=state.current_session(core)?;
            // Same callback shape as preview, but an independent typed
            // committed-scope verifier and no payload. Verify both before
            // and after the read-only local installed-state transaction.
            verify_preview(scope_authority,session.callbacks.context,metadata,&[])?;
            let authority=NativeAuthority(session.callbacks);
            let signer=NativeSigner(session.callbacks);
            session.core.as_mut().ok_or(UNAUTHORIZED)?.verify_committed_context(&authority,&signer,&req.group,req.epoch,&roster,&req.context_digest).map_err(map)?;
            verify_preview(scope_authority,session.callbacks.context,metadata,&[])?;
            Ok(MlsResult::success(0,0))
        })
    })
}

// Fixed native-only install path; never shares generic call/buffer output.
// The callback is not retained, only synchronous native owner may call.
const MAX_VOICE_REQUEST:usize=16_384; // bounded 20-member full identity mapping
const NATIVE_INSTALL_FAILED:i32=8;
const NATIVE_CLEANUP_FAILED:i32=9;
const VOICE_BEGIN:u32=1;
const VOICE_KEY:u32=2;
const VOICE_COMMIT:u32=3;
const VOICE_ABORT:u32=4;
pub type NativeVoiceInstall=unsafe extern "C" fn(
    ctx:*mut c_void,op:u32,request:*const u8,request_len:usize,member_index:u32,
    key:*const u8,key_len:usize)->i32;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VoiceMemberWire{rider_id:String,device_id:String,participant_id:String}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct VoiceLeaseWire{lease_id:String,session_id:String,actor_rider_id:String,actor_device_id:String,
    group:Vec<u8>,epoch:u64,application_revision:u64,context_digest:[u8;32],binding_digest:[u8;32],room_generation:String,room_id:String,expires_at:u64,members:Vec<VoiceMemberWire>}
impl From<VoiceLeaseWire> for VoiceLease{
    fn from(v:VoiceLeaseWire)->Self{Self{lease_id:v.lease_id,session_id:v.session_id,actor_rider_id:v.actor_rider_id,
        actor_device_id:v.actor_device_id,group:v.group,epoch:v.epoch,application_revision:v.application_revision,
        context_digest:v.context_digest,binding_digest:v.binding_digest,room_generation:v.room_generation,room_id:v.room_id,
        expires_at:v.expires_at,members:v.members.into_iter().map(|m|VoiceMember{rider_id:m.rider_id,device_id:m.device_id,participant_id:m.participant_id}).collect()}}
}
struct NativeVoiceAuthority<'a>{ordinary:NativeAuthority,lease:VoiceLease,metadata:&'a[u8],verify:NativeCallback}
impl Authority for NativeVoiceAuthority<'_>{
    fn device(&self,id:&str)->Option<Device>{self.ordinary.device(id)}
    fn live_epoch(&self,g:&[u8])->Option<u64>{self.ordinary.live_epoch(g)}
    fn roster(&self,g:&[u8],e:u64)->Option<BTreeSet<String>>{self.ordinary.roster(g,e)}
    fn can_stage(&self,g:&[u8],e:u64,a:&str)->bool{self.ordinary.can_stage(g,e,a)}
    fn key_package_authorized(&self,g:&[u8],e:u64,a:&str,t:&str,k:&[u8])->bool{self.ordinary.key_package_authorized(g,e,a,t,k)}
    fn commit_accepted(&self,g:&[u8],e:u64,a:&str,c:&[u8])->bool{self.ordinary.commit_accepted(g,e,a,c)}
    fn welcome_accepted(&self,g:&[u8],e:u64,r:&str,w:&[u8])->bool{self.ordinary.welcome_accepted(g,e,r,w)}
}
impl VoiceAuthority for NativeVoiceAuthority<'_>{
    fn voice_lease(&self,id:&str)->Option<VoiceLease>{
        if id!=self.lease.lease_id{return None;}
        // Independent verifier rechecks exact native authenticated current
        // session and signed room/epoch/roster/participant mapping each time.
        if self.metadata.len()>MAX_VOICE_REQUEST{return None;}
        let mut response=[0u8;1];let mut length=0usize;
        let code=unsafe{(self.verify)(self.ordinary.0.context,self.metadata.as_ptr(),self.metadata.len(),std::ptr::null(),0,response.as_mut_ptr(),1,&mut length)};
        (code==0&&length==1&&response==[1]).then(||self.lease.clone())
    }
}
struct NativeVoiceInstaller<'a>{
    context:*mut c_void,metadata:&'a[u8],handler:NativeVoiceInstall,failed:bool,cleanup_failed:bool,
}
impl NativeVoiceInstaller<'_>{
    fn invoke(&mut self,op:u32,index:u32,key:&[u8])->bool{
        debug_assert!(op==VOICE_KEY&&key.len()==32||op!=VOICE_KEY&&key.is_empty());
        // Pointers are borrowed only for this call, no output or secret buffer.
        // Native owner must copy key directly to private staged provider then
        // zero scratch; no logging, JS, pointer retention or network/reentry.
        let code=unsafe{(self.handler)(self.context,op,self.metadata.as_ptr(),self.metadata.len(),index,
            if key.is_empty(){std::ptr::null()}else{key.as_ptr()},key.len())};
        if code!=0{
            if op==VOICE_ABORT{self.cleanup_failed=true;}else{self.failed=true;}
            return false;
        }
        true
    }
}
impl VoiceInstaller for NativeVoiceInstaller<'_>{
    fn begin(&mut self,_:&VoiceLease)->bool{self.invoke(VOICE_BEGIN,u32::MAX,&[])}
    fn install(&mut self,lease:&VoiceLease,member:&VoiceMember,key:&[u8;32])->bool{
        let Some(index)=lease.members.iter().position(|m|m==member)else{self.failed=true;return false;};
        self.invoke(VOICE_KEY,index as u32,key)
    }
    fn commit(&mut self,_:&VoiceLease)->bool{self.invoke(VOICE_COMMIT,u32::MAX,&[])}
    fn abort(&mut self,_:&VoiceLease){let _=self.invoke(VOICE_ABORT,u32::MAX,&[]);}
}
/// # Safety
/// Valid bounded JSON and synchronous native callbacks on the owning thread.
/// Both callbacks use existing retained native context. Only installer KEY
/// operation receives 32 borrowed secret bytes. No callback pointers retained.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc_mls_install_voice_epoch_v2(core:u64,request:*const u8,request_len:usize,
    voice_authority:Option<NativeCallback>,installer:Option<NativeVoiceInstall>)->MlsResult{
    guard(||{
        let metadata=unsafe{input(request,request_len,MAX_VOICE_REQUEST)}?;
        let lease:VoiceLease=serde_json::from_slice::<VoiceLeaseWire>(metadata).map_err(|_|INVALID)?.into();
        let verify=voice_authority.ok_or(INVALID)?;let handler=installer.ok_or(INVALID)?;
        OWNER.with(|owner|{
            let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
            let session=state.current_session(core)?;
            let a=NativeVoiceAuthority{ordinary:NativeAuthority(session.callbacks),lease,metadata,verify};
            let signer=NativeSigner(session.callbacks);
            let mut installer=NativeVoiceInstaller{context:session.callbacks.context,metadata,handler,failed:false,cleanup_failed:false};
            let result=session.core.as_mut().ok_or(UNAUTHORIZED)?.install_voice_epoch(&a,&signer,&a.lease,&mut installer);
            if installer.cleanup_failed{return Err(NATIVE_CLEANUP_FAILED);}
            if installer.failed{return Err(NATIVE_INSTALL_FAILED);}
            result.map_err(map)?;
            Ok(MlsResult::success(0,0))
        })
    })
}

/// # Safety
/// dst points to writable nonoverlapping native storage of exactly length bytes.
/// Caller must zero copied plaintext after use. Opaque buffer stays owned until destroy.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn rc_mls_buffer_copy(buffer:u64,dst:*mut u8,length:usize)->MlsResult{
    guard(||OWNER.with(|owner|{
        let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
        let held=state.buffers.get(&buffer).ok_or(STATE_ERROR)?;
        if dst.is_null()||length!=held.bytes.len()||length>MAX_OUTPUT{return Err(INVALID);}
        let core=held.core;
        let scope=held.scope.clone();
        // A previously decrypted buffer is not a lasting capability. Recheck
        // current device on every copy; deny without touching caller memory.
        let session=state.current_session(core)?;
        if scope.as_ref().is_some_and(|scope|!scope.current(&NativeAuthority(session.callbacks))){
            // A stale or unavailable roster invalidates every held result
            // on this native lease, not merely the first detected buffer.
            // Returning to a former roster must not reanimate its handles.
            session.core.take();
            state.buffers.retain(|_,held|held.core!=core);
            return Err(UNAUTHORIZED);
        }
        let data=&state.buffers.get(&buffer).ok_or(STATE_ERROR)?.bytes;
        // SAFETY: destination validity and non-overlap guaranteed by native caller;
        // source is immutable owned buffer; only exact bounded length copied.
        unsafe{std::ptr::copy_nonoverlapping(data.as_ptr(),dst,length);}
        Ok(MlsResult::success(0,length))
    }))
}
/// Destroy owned output; Zeroizing clears Rust storage before release.
#[unsafe(no_mangle)]
pub extern "C" fn rc_mls_buffer_destroy(buffer:u64)->MlsResult{
    guard(||OWNER.with(|owner|{
        let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
        state.buffers.remove(&buffer).ok_or(STATE_ERROR)?;
        Ok(MlsResult::success(0,0))
    }))
}
/// Destroy the Core on its owning thread. Native releases callbacks/context only after this returns successfully.
#[unsafe(no_mangle)]
pub extern "C" fn rc_mls_destroy(core:u64)->MlsResult{
    guard(||OWNER.with(|owner|{
        let mut state=owner.try_borrow_mut().map_err(|_|BUSY)?;
        let session=state.cores.remove(&core).ok_or(STATE_ERROR)?;
        state.buffers.retain(|_,buffer|buffer.core!=core);
        drop(session);
        Ok(MlsResult::success(0,0))
    }))
}
