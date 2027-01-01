use std::{cell::{Cell,RefCell},collections::BTreeMap,ffi::c_void,rc::Rc};
use openmls_basic_credential::SignatureKeyPair;
use openmls_traits::{signatures::Signer,types::SignatureScheme};
use rider_private_mls_ffi::*;
use serde_json::{Value,json};
use tempfile::tempdir;

const GROUP:&[u8]=b"fixture-abi-ride-group";
#[derive(Default)]
struct Fixture {
    devices:BTreeMap<String,Value>, rosters:BTreeMap<u64,Vec<String>>, epoch:u64,
    lease:Option<(String,String,Vec<u8>)>, receipt:Option<(u64,String,Vec<u8>)>,
    welcome:Option<(String,Vec<u8>)>,
    preview:Option<(Vec<u8>,Vec<u8>)>,
    voice:Option<Vec<u8>>,committed_scope:Option<Vec<u8>>,
}
struct Context{
    key:[u8;32],signer:SignatureKeyPair,device:Value,authority:Rc<RefCell<Fixture>>,
    reentrant:Cell<u64>,reentrant_status:Cell<i32>,key_calls:Cell<usize>,
    voice_events:RefCell<Vec<u32>>,voice_keys:RefCell<BTreeMap<u32,zeroize::Zeroizing<[u8;32]>>>,voice_fail:Cell<u32>,voice_abort_fail:Cell<bool>,revoke_on_commit:Cell<bool>,

}
fn context(n:u8,fixture:Rc<RefCell<Fixture>>)->Box<Context>{
    let signer=SignatureKeyPair::new(SignatureScheme::ED25519).unwrap();
    let id=format!("00000000-0000-4000-8000-{n:012}");
    let device=json!({"device_id":id,"rider_id":format!("abi-rider-{n}"),"active":true,"public_key":signer.public()});
    fixture.borrow_mut().devices.insert(id,device.clone());
    Box::new(Context{key:[n;32],signer,device,authority:fixture,reentrant:Cell::new(0),reentrant_status:Cell::new(-1),key_calls:Cell::new(0),
        voice_events:RefCell::new(vec![]),voice_keys:RefCell::new(BTreeMap::new()),voice_fail:Cell::new(0),voice_abort_fail:Cell::new(false),revoke_on_commit:Cell::new(false)})
}
unsafe fn span<'a>(ptr:*const u8,len:usize)->&'a[u8]{
    if len==0{return &[];}
    // SAFETY: host callback receives valid allocation from exact ABI.
    unsafe{std::slice::from_raw_parts(ptr,len)}
}
unsafe fn write_reply(value:&[u8],out:*mut u8,cap:usize,len:*mut usize)->i32{
    if value.len()>cap{return 1;}
    // SAFETY: host test callback obeys ABI allocated output/lifetime.
    unsafe{std::ptr::copy_nonoverlapping(value.as_ptr(),out,value.len());*len=value.len();}
    0
}
unsafe extern "C" fn key(ctx:*mut c_void,req:*const u8,req_len:usize,_wire:*const u8,_wire_len:usize,out:*mut u8,cap:usize,len:*mut usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    let Ok(v)=serde_json::from_slice::<Value>(unsafe{span(req,req_len)}) else{return 1;};
    if v["rider_id"]!=c.device["rider_id"]||v["device_id"]!=c.device["device_id"]||!v["create"].is_boolean(){return 1;}
    c.key_calls.set(c.key_calls.get()+1);
    unsafe{write_reply(&c.key,out,cap,len)}
}
unsafe extern "C" fn sign_payload(ctx:*mut c_void,req:*const u8,req_len:usize,wire:*const u8,wire_len:usize,out:*mut u8,cap:usize,len:*mut usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    if unsafe{span(req,req_len)}!=b"rider-native-mls-sign-v1"{return 1;}
    let Ok(signature)=c.signer.sign(unsafe{span(wire,wire_len)})else{return 1;};
    unsafe{write_reply(&signature,out,cap,len)}
}
unsafe extern "C" fn authority(ctx:*mut c_void,req:*const u8,req_len:usize,wire:*const u8,wire_len:usize,out:*mut u8,cap:usize,len:*mut usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    if c.reentrant.get()!=0{c.reentrant_status.set(rc_mls_destroy(c.reentrant.get()).status);}
    let Ok(v)=serde_json::from_slice::<Value>(unsafe{span(req,req_len)}) else{return 1;};
    let bytes=unsafe{span(wire,wire_len)};
    let f=c.authority.borrow();
    let result=match v["op"].as_str().unwrap_or_default(){
      "device"=>f.devices.get(v["device_id"].as_str().unwrap_or_default()).cloned().unwrap_or(Value::Null),
      "live_epoch" if v["group"]==json!(GROUP)=>json!(f.epoch),
      "roster" if v["group"]==json!(GROUP)=>f.rosters.get(&v["epoch"].as_u64().unwrap_or(u64::MAX)).map(|r|json!(r)).unwrap_or(Value::Null),
      "can_stage" if v["group"]==json!(GROUP)=>json!(v["epoch"]==json!(f.epoch)),
      "key_package_authorized" if v["group"]==json!(GROUP)=>json!(f.lease.as_ref().is_some_and(|(a,t,w)|v["actor"]==json!(a)&&v["target"]==json!(t)&&bytes==w)),
      "commit_accepted" if v["group"]==json!(GROUP)=>json!(f.receipt.as_ref().is_some_and(|(e,a,w)|v["base_epoch"]==json!(e)&&v["actor"]==json!(a)&&bytes==w)),
      "welcome_accepted" if v["group"]==json!(GROUP)=>json!(f.welcome.as_ref().is_some_and(|(d,w)|v["recipient"]==json!(d)&&bytes==w)),
      _=>Value::Null,
    };
    let Ok(reply)=serde_json::to_vec(&result)else{return 1;};
    unsafe{write_reply(&reply,out,cap,len)}
}
fn callbacks(c:&mut Context)->Callbacks{Callbacks{context:(c as *mut Context).cast(),storage_key:Some(key),signer:Some(sign_payload),authority:Some(authority)}}
fn open(path:&std::path::Path,c:&mut Context,create:u8)->MlsResult{
    let bytes=path.to_str().unwrap().as_bytes();
    let identity=serde_json::to_vec(&c.device).unwrap();
    // SAFETY: all allocations are retained during call; boxed callback context stays alive.
    unsafe{rc_mls_open(bytes.as_ptr(),bytes.len(),identity.as_ptr(),identity.len(),create,callbacks(c))}
}
fn call(h:u64,req:Value,payload:&[u8])->MlsResult{
    let bytes=serde_json::to_vec(&req).unwrap();
    unsafe{rc_mls_call(h,bytes.as_ptr(),bytes.len(),payload.as_ptr(),payload.len())}
}
fn take(r:MlsResult)->Vec<u8>{
    assert_eq!(r.status,0);assert!(r.handle!=0&&r.length>0);
    let mut bytes=vec![0;r.length];
    assert_ne!(unsafe{rc_mls_buffer_copy(r.handle,bytes.as_mut_ptr(),r.length-1)}.status,0);
    assert_eq!(unsafe{rc_mls_buffer_copy(r.handle,bytes.as_mut_ptr(),r.length)}.status,0);
    assert_eq!(rc_mls_buffer_destroy(r.handle).status,0);
    assert_ne!(unsafe{rc_mls_buffer_copy(r.handle,bytes.as_mut_ptr(),r.length)}.status,0);
    bytes
}
fn staged(bytes:&[u8])->(u64,Vec<u8>,Vec<u8>){
    let epoch=u64::from_be_bytes(bytes[0..8].try_into().unwrap());
    let c=u32::from_be_bytes(bytes[8..12].try_into().unwrap()) as usize;
    let w=u32::from_be_bytes(bytes[12..16].try_into().unwrap()) as usize;
    assert_eq!(bytes.len(),16+c+w);(epoch,bytes[16..16+c].to_vec(),bytes[16+c..].to_vec())
}
#[test]
fn real_abi_bootstrap_commit_ciphertext_reopen_and_owned_buffer_lifecycle(){
    let dir=tempdir().unwrap();let a_path=dir.path().join("a.db");let b_path=dir.path().join("b.db");
    let shared=Rc::new(RefCell::new(Fixture::default()));
    let mut alice=context(21,shared.clone());let mut bob=context(22,shared.clone());
    let a_id=alice.device["device_id"].as_str().unwrap().to_string();let b_id=bob.device["device_id"].as_str().unwrap().to_string();
    shared.borrow_mut().rosters.insert(0,vec![a_id.clone()]);
    shared.borrow_mut().rosters.insert(1,vec![a_id.clone(),b_id.clone()]);
    let a=open(&a_path,&mut alice,1);let b=open(&b_path,&mut bob,1);
    assert_eq!(a.status,0);assert_eq!(b.status,0);assert_ne!(a.handle,b.handle);
    let ah=a.handle;let bh=b.handle;
    assert_ne!(std::thread::spawn(move||rc_mls_destroy(ah).status).join().unwrap(),0);
    // Reentrant call in native callback cannot destroy the active core.
    alice.reentrant.set(a.handle);
    assert_eq!(call(a.handle,json!({"op":"create_group","group":GROUP}),&[]).status,0);
    assert_eq!(alice.reentrant_status.get(),6);
    alice.reentrant.set(0);
    let package=take(call(bh,json!({"op":"key_package"}),&[]));
    assert_ne!(call(a.handle,json!({"op":"stage_add","group":GROUP,"epoch":0}),&package).status,0);
    shared.borrow_mut().lease=Some((a_id.clone(),b_id.clone(),package.clone()));
    let pending=take(call(a.handle,json!({"op":"stage_add","group":GROUP,"epoch":0}),&package));
    let (epoch,commit,welcome)=staged(&pending);
    assert_eq!(epoch,0);assert!(!welcome.is_empty());
    assert_ne!(call(a.handle,json!({"op":"accept_pending","group":GROUP,"epoch":0}),&[]).status,0);
    assert_eq!(rc_mls_destroy(a.handle).status,0);
    let reopened=open(&a_path,&mut alice,0);assert_eq!(reopened.status,0);assert_ne!(a.handle,reopened.handle);
    assert_eq!(take(call(reopened.handle,json!({"op":"pending","group":GROUP,"epoch":0}),&[])),pending);
    {let mut f=shared.borrow_mut();f.epoch=1;f.receipt=Some((0,a_id.clone(),commit));f.welcome=Some((b_id.clone(),welcome.clone()));}
    assert_eq!(call(reopened.handle,json!({"op":"accept_pending","group":GROUP,"epoch":0}),&[]).status,0);
    assert_eq!(call(bh,json!({"op":"join","group":GROUP,"epoch":1}),&welcome).status,0);
    let ciphertext=take(call(reopened.handle,json!({"op":"encrypt","group":GROUP,"epoch":1}),b"native ABI test"));
    assert!(!ciphertext.windows(15).any(|w|w==b"native ABI test"));
    let result=call(bh,json!({"op":"decrypt","group":GROUP,"epoch":1}),&ciphertext);
    assert_eq!(result.status,0);
    let mut plaintext=vec![0;result.length];
    assert_eq!(unsafe{rc_mls_buffer_copy(result.handle,plaintext.as_mut_ptr(),plaintext.len())}.status,0);
    assert_eq!(&plaintext[..36],a_id.as_bytes());assert_eq!(&plaintext[36..],b"native ABI test");
    // An authenticated frame decrypted before a membership transition must
    // not be released after the current epoch has advanced or the recipient
    // has been removed. The device itself remains registered and active.
    let another_ciphertext=take(call(reopened.handle,json!({"op":"encrypt","group":GROUP,"epoch":1}),b"second withheld frame"));
    let another=call(bh,json!({"op":"decrypt","group":GROUP,"epoch":1}),&another_ciphertext);
    assert_eq!(another.status,0);
    shared.borrow_mut().epoch=2;
    shared.borrow_mut().rosters.insert(2,vec![a_id.clone()]);
    let mut stale=vec![0xA5;result.length];
    assert_eq!(unsafe{rc_mls_buffer_copy(result.handle,stale.as_mut_ptr(),stale.len())}.status,2);
    assert!(stale.iter().all(|v|*v==0xA5));
    // Even a later rolled-back authority reply must not resurrect this handle.
    shared.borrow_mut().epoch=1;
    assert_ne!(unsafe{rc_mls_buffer_copy(result.handle,stale.as_mut_ptr(),stale.len())}.status,0);
    let mut another_stale=vec![0xA5;another.length];
    assert_ne!(unsafe{rc_mls_buffer_copy(another.handle,another_stale.as_mut_ptr(),another_stale.len())}.status,0);
    assert!(another_stale.iter().all(|v|*v==0xA5));
    assert_ne!(call(bh,json!({"op":"key_package"}),&[]).status,0);
    assert_eq!(rc_mls_destroy(bh).status,0);
    // Explicit destruction on a fresh native handle clears an outstanding
    // unscoped output as well.
    let fresh_bob=open(&b_path,&mut bob,0);assert_eq!(fresh_bob.status,0);
    let outstanding=call(fresh_bob.handle,json!({"op":"key_package"}),&[]);
    assert_eq!(outstanding.status,0);
    assert_eq!(rc_mls_destroy(fresh_bob.handle).status,0);
    assert_ne!(rc_mls_buffer_destroy(outstanding.handle).status,0);
    assert_ne!(unsafe{rc_mls_buffer_copy(result.handle,plaintext.as_mut_ptr(),plaintext.len())}.status,0);
    plaintext.fill(0);
    assert_ne!(rc_mls_buffer_destroy(result.handle).status,0);
    // Bounds rejected without dereferencing null/oversized spans.
    assert_ne!(unsafe{rc_mls_call(reopened.handle,std::ptr::null(),4097,std::ptr::null(),0)}.status,0);
    assert_ne!(unsafe{rc_mls_call(reopened.handle,std::ptr::null(),1,std::ptr::null(),0)}.status,0);
    assert_ne!(call(reopened.handle,json!({"op":"key_package","surplus":true}),&[]).status,0);
    assert_ne!(call(reopened.handle,json!({"op":"key_package"}),b"extra").status,0);
    assert_eq!(rc_mls_destroy(reopened.handle).status,0);
    assert_eq!(alice.key_calls.get(),2);
}


unsafe extern "C" fn preview_authority(ctx:*mut c_void,req:*const u8,req_len:usize,wire:*const u8,wire_len:usize,out:*mut u8,cap:usize,len:*mut usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    if c.reentrant.get()!=0 { c.reentrant_status.set(rc_mls_destroy(c.reentrant.get()).status); }
    if cap!=1 || !c.authority.borrow().preview.as_ref().is_some_and(|(r,w)|r==unsafe{span(req,req_len)}&&w==unsafe{span(wire,wire_len)}) {return 1;}
    unsafe{write_reply(&[1],out,cap,len)}
}
unsafe extern "C" fn committed_authority(ctx:*mut c_void,req:*const u8,req_len:usize,_wire:*const u8,wire_len:usize,out:*mut u8,cap:usize,len:*mut usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    if c.reentrant.get()!=0 { c.reentrant_status.set(rc_mls_destroy(c.reentrant.get()).status); }
    if cap!=1||wire_len!=0||!c.authority.borrow().committed_scope.as_ref().is_some_and(|r|r==unsafe{span(req,req_len)}){return 1;}
    unsafe{write_reply(&[1],out,cap,len)}
}
fn committed(h:u64,metadata:&[u8],verify:Option<NativeCallback>)->MlsResult{
    unsafe{rc_mls_verify_committed_context_v1(h,metadata.as_ptr(),metadata.len(),verify)}
}
fn preview(h:u64,metadata:&[u8],frame:&[u8],verify:Option<NativeCallback>)->MlsResult{
    unsafe{rc_mls_preview_v1(h,metadata.as_ptr(),metadata.len(),frame.as_ptr(),frame.len(),verify)}
}
fn authorize(shared:&Rc<RefCell<Fixture>>,metadata:&Value,frame:&[u8])->Vec<u8>{
    let encoded=serde_json::to_vec(metadata).unwrap();
    shared.borrow_mut().preview=Some((encoded.clone(),frame.to_vec()));
    encoded
}
#[test]
fn versioned_abi_preview_requires_independent_exact_authority_and_returns_only_digest(){
    let dir=tempdir().unwrap();let a_path=dir.path().join("a.db");let b_path=dir.path().join("b.db");
    let shared=Rc::new(RefCell::new(Fixture::default()));let mut alice=context(31,shared.clone());let mut bob=context(32,shared.clone());
    let a_id=alice.device["device_id"].as_str().unwrap().to_string();let b_id=bob.device["device_id"].as_str().unwrap().to_string();
    shared.borrow_mut().rosters.insert(0,vec![a_id.clone()]);shared.borrow_mut().rosters.insert(1,vec![a_id.clone(),b_id.clone()]);
    let a=open(&a_path,&mut alice,1);let b=open(&b_path,&mut bob,1);assert_eq!(a.status,0);assert_eq!(b.status,0);
    assert_eq!(call(a.handle,json!({"op":"create_group","group":GROUP}),&[]).status,0);
    let package=take(call(b.handle,json!({"op":"key_package"}),&[]));
    shared.borrow_mut().lease=Some((a_id.clone(),b_id.clone(),package.clone()));
    let pending=take(call(a.handle,json!({"op":"stage_add","group":GROUP,"epoch":0}),&package));
    let (_,commit,welcome)=staged(&pending);
    let mut frame=vec![];
    for n in [commit.len(),welcome.len(),package.len()] {frame.extend_from_slice(&(n as u32).to_be_bytes());}
    frame.extend_from_slice(&commit);frame.extend_from_slice(&welcome);frame.extend_from_slice(&package);
    let mut request=json!({"role":"pending","candidate_id":"00000000-0000-4000-8000-000000000081","plan_id":"00000000-0000-4000-8000-000000000082",
        "group":GROUP,"base_epoch":0,"application_revision":1,"actor":a_id,"operation":"add","target_device_id":b_id,
        "old_roster":[a_id],"new_roster":[a_id,b_id],"claim_receipt_id":"00000000-0000-4000-8000-000000000083","expected_context_digest":null});
    let sponsor=serde_json::to_vec(&request).unwrap();
    assert_ne!(preview(a.handle,&sponsor,&frame,None).status,0);
    assert_ne!(preview(a.handle,&sponsor,&frame,Some(preview_authority)).status,0);
    let mut missing=request.clone();missing.as_object_mut().unwrap().remove("expected_context_digest");
    let omitted=authorize(&shared,&missing,&frame);
    assert_ne!(preview(a.handle,&omitted,&frame,Some(preview_authority)).status,0);
    let sponsor=authorize(&shared,&request,&frame);
    alice.reentrant.set(a.handle);
    let digest=take(preview(a.handle,&sponsor,&frame,Some(preview_authority)));
    assert_eq!(alice.reentrant_status.get(),6);alice.reentrant.set(0);
    assert_eq!(digest.len(),32);
    assert_eq!(take(preview(a.handle,&sponsor,&frame,Some(preview_authority))),digest);
    assert_eq!(take(call(a.handle,json!({"op":"pending","group":GROUP,"epoch":0}),&[])),pending);
    let mut malformed=frame.clone();malformed.push(0);
    assert_ne!(preview(a.handle,&sponsor,&malformed,Some(preview_authority)).status,0);
    assert_ne!(unsafe{rc_mls_preview_v1(a.handle,std::ptr::null(),4097,std::ptr::null(),0,Some(preview_authority))}.status,0);
    assert_ne!(unsafe{rc_mls_preview_v1(a.handle,sponsor.as_ptr(),sponsor.len(),std::ptr::null(),3*1_048_576+13,Some(preview_authority))}.status,0);
    assert_ne!(std::thread::spawn({let metadata=sponsor.clone();let frame=frame.clone();let h=a.handle;move||preview(h,&metadata,&frame,Some(preview_authority)).status}).join().unwrap(),0);
    request["role"]=json!("welcome");request["expected_context_digest"]=json!(digest);
    let correct=authorize(&shared,&request,&frame);
    assert_eq!(take(preview(b.handle,&correct,&frame,Some(preview_authority))),digest);
    let mut wrong=digest.clone();wrong[0]^=1;
    request["expected_context_digest"]=json!(wrong);
    let false_digest=authorize(&shared,&request,&frame);
    assert_ne!(preview(b.handle,&false_digest,&frame,Some(preview_authority)).status,0);
    request["expected_context_digest"]=json!(digest);
    request["new_roster"]=json!([a_id,b_id,b_id]);let duplicates=authorize(&shared,&request,&frame);
    assert_ne!(preview(b.handle,&duplicates,&frame,Some(preview_authority)).status,0);
    request["new_roster"]=json!([a_id,b_id]);let correct=authorize(&shared,&request,&frame);
    assert_eq!(take(preview(b.handle,&correct,&frame,Some(preview_authority))),digest);
    assert_ne!(call(b.handle,json!({"op":"preview_welcome","group":GROUP,"epoch":0}),&[]).status,0);
    assert_ne!(call(b.handle,json!({"op":"join","group":GROUP,"epoch":1}),&welcome).status,0);
    assert_eq!(rc_mls_destroy(b.handle).status,0);
    let b=open(&b_path,&mut bob,0);assert_eq!(b.status,0);
    assert_eq!(take(preview(b.handle,&correct,&frame,Some(preview_authority))),digest);
    {let mut f=shared.borrow_mut();f.epoch=1;f.receipt=Some((0,a_id.clone(),commit));f.welcome=Some((b_id.clone(),welcome.clone()));}
    let mut scope=json!({"group":GROUP,"epoch":1,"application_revision":1,"roster":[a_id,b_id],
        "context_digest":digest,"binding_digest":vec![5u8;32]});
    let encode_scope=|scope:&Value|{let bytes=serde_json::to_vec(scope).unwrap();shared.borrow_mut().committed_scope=Some(bytes.clone());bytes};
    let verified=encode_scope(&scope);
    // Correct authenticated metadata cannot turn a rollback-only preview
    // or a pending local commit into an actual installed epoch.
    assert_ne!(committed(a.handle,&verified,Some(committed_authority)).status,0);
    assert_ne!(committed(b.handle,&verified,Some(committed_authority)).status,0);
    assert_eq!(call(a.handle,json!({"op":"accept_pending","group":GROUP,"epoch":0}),&[]).status,0);
    assert_eq!(call(b.handle,json!({"op":"join","group":GROUP,"epoch":1}),&welcome).status,0);
    assert_ne!(committed(a.handle,&verified,None).status,0);
    alice.reentrant.set(a.handle);
    for h in [a.handle,b.handle]{let ok=committed(h,&verified,Some(committed_authority));assert_eq!(ok,MlsResult{status:0,handle:0,length:0});}
    assert_eq!(alice.reentrant_status.get(),6);alice.reentrant.set(0);
    scope["context_digest"][0]=json!(digest[0]^1);
    let wrong=encode_scope(&scope);assert_ne!(committed(b.handle,&wrong,Some(committed_authority)).status,0);
    scope["context_digest"]=json!(digest);scope["roster"]=json!([b_id,a_id]);
    let wrong=encode_scope(&scope);assert_ne!(committed(b.handle,&wrong,Some(committed_authority)).status,0);
    scope["roster"]=json!([a_id,b_id]);
    let verified=encode_scope(&scope);shared.borrow_mut().devices.remove(&b_id);
    assert_ne!(committed(b.handle,&verified,Some(committed_authority)).status,0);
    assert_ne!(preview(b.handle,&correct,&frame,Some(preview_authority)).status,0);
    assert_eq!(rc_mls_destroy(a.handle).status,0);assert_eq!(rc_mls_destroy(b.handle).status,0);
}


unsafe extern "C" fn voice_authority(ctx:*mut c_void,req:*const u8,req_len:usize,_wire:*const u8,wire_len:usize,out:*mut u8,cap:usize,len:*mut usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    if wire_len!=0||cap!=1||!c.authority.borrow().voice.as_ref().is_some_and(|r|r==unsafe{span(req,req_len)}){return 1;}
    unsafe{write_reply(&[1],out,cap,len)}
}
unsafe extern "C" fn voice_install(ctx:*mut c_void,op:u32,req:*const u8,req_len:usize,index:u32,key:*const u8,key_len:usize)->i32{
    let c=unsafe{&*(ctx as *const Context)};
    if c.reentrant.get()!=0{c.reentrant_status.set(rc_mls_destroy(c.reentrant.get()).status);}
    // Cleanup must remain possible when authority revokes the staged lease.
    if op!=4&&!c.authority.borrow().voice.as_ref().is_some_and(|r|r==unsafe{span(req,req_len)}){return 1;}
    c.voice_events.borrow_mut().push(op);
    match op{
        1|3|4=>{if index!=u32::MAX||!key.is_null()||key_len!=0{return 1;}},
        2=>{if key.is_null()||key_len!=32||index>=20{return 1;}
            let Ok(copied)=<[u8;32]>::try_from(unsafe{span(key,key_len)})else{return 1;};
            c.voice_keys.borrow_mut().insert(index,zeroize::Zeroizing::new(copied));},
        _=>return 1,
    }
    if op==3&&c.revoke_on_commit.get(){c.authority.borrow_mut().voice=None;}
    if op==4{c.voice_keys.borrow_mut().clear();if c.voice_abort_fail.get(){return 1;}}
    i32::from(c.voice_fail.get()==op)
}
fn voice(h:u64,metadata:&[u8],verify:Option<NativeCallback>,install:Option<NativeVoiceInstall>)->MlsResult{
    unsafe{rc_mls_install_voice_epoch_v2(h,metadata.as_ptr(),metadata.len(),verify,install)}
}
#[test]
fn native_voice_install_abi_status_only_exact_verifier_and_abort(){
    let dir=tempdir().unwrap();let shared=Rc::new(RefCell::new(Fixture::default()));
    let mut alice=context(41,shared.clone());let mut bob=context(42,shared.clone());
    let a_id=alice.device["device_id"].as_str().unwrap().to_string();let b_id=bob.device["device_id"].as_str().unwrap().to_string();
    shared.borrow_mut().rosters.insert(0,vec![a_id.clone()]);shared.borrow_mut().rosters.insert(1,vec![a_id.clone(),b_id.clone()]);
    let a=open(&dir.path().join("a.db"),&mut alice,1);let b=open(&dir.path().join("b.db"),&mut bob,1);
    assert_eq!(a.status,0);assert_eq!(b.status,0);
    assert_eq!(call(a.handle,json!({"op":"create_group","group":GROUP}),&[]).status,0);
    let package=take(call(b.handle,json!({"op":"key_package"}),&[]));shared.borrow_mut().lease=Some((a_id.clone(),b_id.clone(),package.clone()));
    let pending=take(call(a.handle,json!({"op":"stage_add","group":GROUP,"epoch":0}),&package));
    let (_,commit,welcome)=staged(&pending);
    let mut frame=vec![];
    for n in [commit.len(),welcome.len(),package.len()] {frame.extend_from_slice(&(n as u32).to_be_bytes());}
    frame.extend_from_slice(&commit);frame.extend_from_slice(&welcome);frame.extend_from_slice(&package);
    let request=json!({"role":"pending","candidate_id":"00000000-0000-4000-8000-000000000081","plan_id":"00000000-0000-4000-8000-000000000082",
        "group":GROUP,"base_epoch":0,"application_revision":1,"actor":a_id,"operation":"add","target_device_id":b_id,
        "old_roster":[a_id],"new_roster":[a_id,b_id],"claim_receipt_id":"00000000-0000-4000-8000-000000000083","expected_context_digest":null});
    let sponsor=authorize(&shared,&request,&frame);
    let digest=take(preview(a.handle,&sponsor,&frame,Some(preview_authority)));
    {let mut f=shared.borrow_mut();f.epoch=1;f.receipt=Some((0,a_id.clone(),commit));f.welcome=Some((b_id.clone(),welcome.clone()));}
    assert_eq!(call(a.handle,json!({"op":"accept_pending","group":GROUP,"epoch":0}),&[]).status,0);
    assert_eq!(call(b.handle,json!({"op":"join","group":GROUP,"epoch":1}),&welcome).status,0);
    let mut lease=json!({"lease_id":"00000000-0000-4000-8000-000000000101","session_id":"synthetic-session",
      "actor_rider_id":alice.device["rider_id"],"actor_device_id":a_id,"group":GROUP,"epoch":1,
      "application_revision":1,"context_digest":digest,"binding_digest":vec![5u8;32],
      "room_generation":"00000000-0000-4000-8000-000000000102","room_id":"synthetic-room",
      "expires_at":std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs()+30,
      "members":[{"rider_id":alice.device["rider_id"],"device_id":a_id,"participant_id":"synthetic-a"},
        {"rider_id":bob.device["rider_id"],"device_id":b_id,"participant_id":"synthetic-b"}]});
    let metadata=serde_json::to_vec(&lease).unwrap();
    assert_ne!(voice(a.handle,&metadata,None,Some(voice_install)).status,0);
    assert_ne!(voice(a.handle,&metadata,Some(voice_authority),Some(voice_install)).status,0);
    assert!(alice.voice_events.borrow().is_empty());
    let mut wrong=lease.clone();wrong["context_digest"][0]=json!(digest[0]^1);
    let wrong=serde_json::to_vec(&wrong).unwrap();shared.borrow_mut().voice=Some(wrong.clone());
    assert_ne!(voice(a.handle,&wrong,Some(voice_authority),Some(voice_install)).status,0);
    assert!(alice.voice_events.borrow().is_empty());
    let mut legacy=lease.clone();legacy.as_object_mut().unwrap().remove("context_digest");
    let legacy=serde_json::to_vec(&legacy).unwrap();shared.borrow_mut().voice=Some(legacy.clone());
    assert_ne!(voice(a.handle,&legacy,Some(voice_authority),Some(voice_install)).status,0);
    assert!(alice.voice_events.borrow().is_empty());
    shared.borrow_mut().voice=Some(metadata.clone());alice.reentrant.set(a.handle);
    let result=voice(a.handle,&metadata,Some(voice_authority),Some(voice_install));
    assert_eq!(result.status,0);assert_eq!(result.handle,0);assert_eq!(result.length,0);
    assert_eq!(alice.reentrant_status.get(),6);alice.reentrant.set(0);
    assert_eq!(*alice.voice_events.borrow(),vec![1,2,2,3]);assert!(alice.voice_keys.borrow().len()==2);
    assert!(alice.voice_keys.borrow()[&0]!=alice.voice_keys.borrow()[&1]);
    lease["actor_rider_id"]=bob.device["rider_id"].clone();lease["actor_device_id"]=json!(b_id);lease["binding_digest"]=json!(vec![6u8;32]);
    let metadata=serde_json::to_vec(&lease).unwrap();shared.borrow_mut().voice=Some(metadata.clone());
    let result=voice(b.handle,&metadata,Some(voice_authority),Some(voice_install));assert_eq!(result.status,0);
    assert!(*alice.voice_keys.borrow()==*bob.voice_keys.borrow());
    assert_eq!(result.handle,0);assert_eq!(result.length,0);
    assert_ne!(call(b.handle,json!({"op":"install_voice_epoch"}),&[]).status,0);
    // Current signed lease cannot re-install the same material.
    bob.voice_events.borrow_mut().clear();
    assert_ne!(voice(b.handle,&metadata,Some(voice_authority),Some(voice_install)).status,0);
    assert!(bob.voice_events.borrow().is_empty());
    for stage in [1,2,3]{
        lease["lease_id"]=json!(format!("00000000-0000-4000-8000-{:012}",200+stage));
        lease["room_generation"]=json!(format!("00000000-0000-4000-8000-{:012}",300+stage));
        let metadata=serde_json::to_vec(&lease).unwrap();shared.borrow_mut().voice=Some(metadata.clone());
        bob.voice_events.borrow_mut().clear();bob.voice_keys.borrow_mut().clear();bob.voice_fail.set(stage);
        let result=voice(b.handle,&metadata,Some(voice_authority),Some(voice_install));
        assert_eq!(result.status,8);assert_eq!(result.handle,0);assert_eq!(result.length,0);
        assert!(bob.voice_keys.borrow().is_empty());assert_eq!(bob.voice_events.borrow().last(),Some(&4));
    }
    // A native installer may report success just as the current lease is
    // revoked. No successful receipt or surviving provider may escape.
    lease["lease_id"]=json!("00000000-0000-4000-8000-000000000298");
    lease["room_generation"]=json!("00000000-0000-4000-8000-000000000398");
    let revoked_metadata=serde_json::to_vec(&lease).unwrap();shared.borrow_mut().voice=Some(revoked_metadata.clone());
    bob.voice_fail.set(0);bob.revoke_on_commit.set(true);bob.voice_events.borrow_mut().clear();
    let revoked=voice(b.handle,&revoked_metadata,Some(voice_authority),Some(voice_install));
    assert_ne!(revoked.status,0);assert_eq!(revoked.handle,0);assert_eq!(revoked.length,0);
    assert_eq!(*bob.voice_events.borrow(),vec![1,2,2,3,4]);assert!(bob.voice_keys.borrow().is_empty());
    bob.revoke_on_commit.set(false);
    shared.borrow_mut().voice=Some(revoked_metadata.clone());bob.voice_events.borrow_mut().clear();
    assert_ne!(voice(b.handle,&revoked_metadata,Some(voice_authority),Some(voice_install)).status,0);
    assert!(bob.voice_events.borrow().is_empty());
    lease["lease_id"]=json!("00000000-0000-4000-8000-000000000299");
    lease["room_generation"]=json!("00000000-0000-4000-8000-000000000399");
    let metadata=serde_json::to_vec(&lease).unwrap();shared.borrow_mut().voice=Some(metadata.clone());
    bob.voice_fail.set(2);bob.voice_abort_fail.set(true);
    let result=voice(b.handle,&metadata,Some(voice_authority),Some(voice_install));
    assert_eq!(result.status,9);assert_eq!(result.handle,0);assert_eq!(result.length,0);
    bob.voice_abort_fail.set(false);bob.voice_fail.set(0);
    assert_ne!(std::thread::spawn({let metadata=metadata.clone();move||voice(b.handle,&metadata,Some(voice_authority),Some(voice_install)).status}).join().unwrap(),0);
    assert_eq!(rc_mls_destroy(a.handle).status,0);assert_eq!(rc_mls_destroy(b.handle).status,0);
}

#[test]
fn revoked_device_cannot_copy_held_output_or_reanimate_native_handle(){
    let dir=tempdir().unwrap();let path=dir.path().join("revocation.db");
    let shared=Rc::new(RefCell::new(Fixture::default()));let mut own=context(51,shared.clone());
    let id=own.device["device_id"].as_str().unwrap().to_string();
    let opened=open(&path,&mut own,1);assert_eq!(opened.status,0);
    let held=call(opened.handle,json!({"op":"key_package"}),&[]);
    assert_eq!(held.status,0);assert!(held.handle!=0&&held.length>0);
    shared.borrow_mut().devices.remove(&id);
    let mut output=vec![0xA5;held.length];
    assert_eq!(unsafe{rc_mls_buffer_copy(held.handle,output.as_mut_ptr(),output.len())}.status,2);
    assert!(output.iter().all(|v|*v==0xA5));
    // A later matching device record must not reanimate an old capability.
    shared.borrow_mut().devices.insert(id,own.device.clone());
    assert_ne!(unsafe{rc_mls_buffer_copy(held.handle,output.as_mut_ptr(),output.len())}.status,0);
    assert_ne!(call(opened.handle,json!({"op":"key_package"}),&[]).status,0);
    assert_eq!(rc_mls_destroy(opened.handle).status,0);
    let fresh=open(&path,&mut own,0);assert_eq!(fresh.status,0);assert_ne!(fresh.handle,opened.handle);
    assert!(!take(call(fresh.handle,json!({"op":"key_package"}),&[])).is_empty());
    assert_eq!(rc_mls_destroy(fresh.handle).status,0);
}

#[test]
fn one_live_native_core_per_device_and_database_across_threads(){
    let dir=tempdir().unwrap();let path=dir.path().join("single.db");
    let shared=Rc::new(RefCell::new(Fixture::default()));let mut own=context(61,shared.clone());
    let mut other=context(62,shared.clone());
    let first=open(&path,&mut own,1);assert_eq!(first.status,0);
    // Reject competing owners before requesting any key or opening a new DB.
    assert_eq!(open(&path,&mut own,0).status,6);
    let alternate=dir.path().join("alternate.db");
    assert_eq!(open(&alternate,&mut own,1).status,6);assert!(!alternate.exists());
    assert_eq!(open(&path,&mut other,0).status,6);
    assert_eq!(own.key_calls.get(),1);assert_eq!(other.key_calls.get(),0);
    // The competing thread uses the same synthetic registered identity,
    // signer, and storage key, not a different user that merely fails DB auth.
    let device=own.device.clone();let key=own.key;
    let signer=zeroize::Zeroizing::new(serde_json::to_vec(&own.signer).unwrap());
    let thread_path=path.clone();
    let (status,key_calls)=std::thread::spawn(move||{
        let local=Rc::new(RefCell::new(Fixture::default()));let mut contender=context(61,local.clone());
        contender.signer=serde_json::from_slice(&signer).unwrap();contender.device=device;contender.key=key;
        let id=contender.device["device_id"].as_str().unwrap().to_string();
        local.borrow_mut().devices.insert(id,contender.device.clone());
        let result=open(&thread_path,&mut contender,0);
        if result.status==0 { assert_eq!(rc_mls_destroy(result.handle).status,0); }
        (result.status,contender.key_calls.get())
    }).join().unwrap();
    assert_eq!((status,key_calls),(6,0));
    assert_eq!(rc_mls_destroy(first.handle).status,0);
    // Existing DB creation must never ask native custody to mint/replace a key.
    let prior=own.key_calls.get();
    assert_ne!(open(&path,&mut own,1).status,0);
    let link=dir.path().join("linked.db");
    std::os::unix::fs::symlink(&path,&link).unwrap();
    assert_ne!(open(&link,&mut own,0).status,0);
    std::fs::remove_file(&link).unwrap();
    std::fs::hard_link(&path,&link).unwrap();
    assert_ne!(open(&link,&mut own,0).status,0);
    std::fs::remove_file(&link).unwrap();
    assert_eq!(own.key_calls.get(),prior);
    // A failed decryption releases the reservation without restoring a key.
    own.key=[63;32];assert_ne!(open(&path,&mut own,0).status,0);own.key=[61;32];
    let next=open(&path,&mut own,0);assert_eq!(next.status,0);assert_ne!(first.handle,next.handle);
    assert_eq!(rc_mls_destroy(next.handle).status,0);
}
