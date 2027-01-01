use std::collections::{BTreeMap, BTreeSet};
use openmls_basic_credential::SignatureKeyPair;
use openmls_traits::types::SignatureScheme;
use rider_private_mls::{Authority, CandidatePlan, Core, Device, Error, PendingCommit, PreviewAuthority, PreviewOperation, VoiceAuthority, VoiceInstaller, VoiceLease, VoiceMember};
use tempfile::tempdir;

const GROUP: &[u8] = b"fixture-ride-group-0001";
const KEY_A: [u8;32] = [11;32];
const KEY_B: [u8;32] = [12;32];
const KEY_C: [u8;32] = [13;32];

#[derive(Default)]
struct FixtureAuthority {
    devices: BTreeMap<String,Device>,
    rosters: BTreeMap<u64,BTreeSet<String>>,
    live: u64,
    stage: bool,
    commit: Option<(u64,String,Vec<u8>)>,
    welcome: Option<(u64,String,Vec<u8>)>,
    lease: Option<(u64,String,String,Vec<u8>)>,
    preview: Option<CandidatePlan>,
    voice: Option<VoiceLease>,
    voice_digest: [u8;32],
}
impl Authority for FixtureAuthority {
    fn device(&self,id:&str)->Option<Device>{self.devices.get(id).cloned()}
    fn live_epoch(&self,group:&[u8])->Option<u64>{(group==GROUP).then_some(self.live)}
    fn roster(&self,group:&[u8],epoch:u64)->Option<BTreeSet<String>>{(group==GROUP).then(||self.rosters.get(&epoch).cloned()).flatten()}
    fn can_stage(&self,group:&[u8],epoch:u64,actor:&str)->bool{
        self.stage&&group==GROUP&&epoch==self.live&&self.rosters.get(&epoch).is_some_and(|x|x.contains(actor))
    }
    fn key_package_authorized(&self,group:&[u8],epoch:u64,actor:&str,target:&str,package:&[u8])->bool{
        group==GROUP&&self.live==epoch&&self.lease.as_ref().is_some_and(|(e,a,t,p)|*e==epoch&&a==actor&&t==target&&p==package)
    }
    fn commit_accepted(&self,group:&[u8],base:u64,actor:&str,wire:&[u8])->bool{
        group==GROUP&&self.live==base+1&&self.commit.as_ref().is_some_and(|(e,a,w)|*e==base&&a==actor&&w==wire)
    }
    fn welcome_accepted(&self,group:&[u8],epoch:u64,recipient:&str,wire:&[u8])->bool{
        group==GROUP&&self.live==epoch&&self.welcome.as_ref().is_some_and(|(e,r,w)|*e==epoch&&r==recipient&&w==wire)
    }
}
impl VoiceAuthority for FixtureAuthority {
    fn voice_lease(&self,id:&str)->Option<VoiceLease>{self.voice.as_ref().filter(|v|v.lease_id==id).cloned()}
}
impl PreviewAuthority for FixtureAuthority {
    fn candidate_plan(&self,group:&[u8],base:u64,plan_id:&str,revision:u64,candidate_id:&str)->Option<CandidatePlan>{
        self.preview.as_ref().filter(|p|p.group==group&&p.base_epoch==base&&p.plan_id==plan_id
            &&p.application_revision==revision&&p.candidate_id==candidate_id).cloned()
    }
}
const PLAN:&str="00000000-0000-4000-8000-000000000071";
const CANDIDATE:&str="00000000-0000-4000-8000-000000000072";
fn preview_plan(auth:&mut FixtureAuthority,pending:&PendingCommit,actor:&Device,op:PreviewOperation,revision:u64){
    auth.preview=Some(CandidatePlan{candidate_id:CANDIDATE.into(),plan_id:PLAN.into(),group:GROUP.into(),
        base_epoch:pending.base_epoch,application_revision:revision,actor:actor.device_id.clone(),
        operation:op,old_roster:auth.rosters[&pending.base_epoch].clone(),new_roster:auth.rosters[&(pending.base_epoch+1)].clone(),
        commit:pending.commit.clone(),welcome:pending.welcome.clone(),
        claim_receipt_id:pending.welcome.as_ref().map(|_|"00000000-0000-4000-8000-000000000073".into()),
        key_package:pending.welcome.as_ref().map(|_|auth.lease.as_ref().unwrap().3.clone())});
}

impl FixtureAuthority {
    fn plan(&mut self,epoch:u64,devices:&[&Device]){
        self.rosters.insert(epoch,devices.iter().map(|d|d.device_id.clone()).collect());
        self.stage=true;
    }
    fn accept(&mut self,actor:&Device,pending:&PendingCommit,recipient:Option<&Device>){
        self.live=pending.base_epoch+1;
        self.commit=Some((pending.base_epoch,actor.device_id.clone(),pending.commit.clone()));
        self.welcome=recipient.zip(pending.welcome.as_ref()).map(|(d,w)|(self.live,d.device_id.clone(),w.clone()));
    }
}
fn fixture_device(n:u8)->(Device,SignatureKeyPair){
    let signer=SignatureKeyPair::new(SignatureScheme::ED25519).unwrap();
    (Device{rider_id:format!("rider-{n}"),device_id:format!("00000000-0000-4000-8000-{n:012}"),public_key:signer.public().try_into().unwrap(),active:true},signer)
}
fn register(authority:&mut FixtureAuthority,devices:&[&Device]){
    for d in devices{authority.devices.insert(d.device_id.clone(),(*d).clone());}
}

#[test]
fn real_mls_transactional_admission_reopen_rekey_revocation_and_replay(){
    let directory=tempdir().unwrap();
    let (alice,sa)=fixture_device(1);
    let (bob,sb)=fixture_device(2);
    let (charlie,sc)=fixture_device(3);
    let (untrusted,su)=fixture_device(4);
    let a_path=directory.path().join("a.db");let b_path=directory.path().join("b.db");let c_path=directory.path().join("c.db");
    let mut auth=FixtureAuthority::default();
    register(&mut auth,&[&alice,&bob,&charlie,&untrusted]);
    auth.plan(0,&[&alice]);auth.plan(1,&[&alice,&bob]);
    let mut a=Core::create(&a_path,&KEY_A,alice.clone()).unwrap();
    let mut b=Core::create(&b_path,&KEY_B,bob.clone()).unwrap();
    let mut c=Core::create(&c_path,&KEY_C,charlie.clone()).unwrap();
    // Registry mismatch cannot use Bob's signing key to create Alice's identity.
    assert!(matches!(a.create_group(&auth,&sb,GROUP),Err(Error::Unauthorized)));
    a.create_group(&auth,&sa,GROUP).unwrap();
    assert!(a.create_group(&auth,&sa,GROUP).is_err());
    let bob_package=b.key_package(&auth,&sb).unwrap();
    let checked=rider_private_mls::validate_public_key_package(&bob_package,&bob).unwrap();
    assert_eq!(checked.not_after-checked.not_before,660);
    assert!(rider_private_mls::validate_public_key_package(&bob_package,&alice).is_err());
    let mut tampered=bob_package.clone();tampered.push(0);
    assert!(rider_private_mls::validate_public_key_package(&tampered,&bob).is_err());
    use std::io::Write;
    let metadata=serde_json::to_vec(&serde_json::json!({"rider_id":bob.rider_id,"device_id":bob.device_id,"public_key":bob.public_key,"active":true})).unwrap();
    let mut child=std::process::Command::new(env!("CARGO_BIN_EXE_validate-key-package"))
        .stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).spawn().unwrap();
    let mut stdin=child.stdin.take().unwrap();stdin.write_all(&(metadata.len() as u32).to_be_bytes()).unwrap();
    stdin.write_all(&metadata).unwrap();stdin.write_all(&bob_package).unwrap();drop(stdin);
    let output=child.wait_with_output().unwrap();assert!(output.status.success());
    assert_eq!(serde_json::from_slice::<serde_json::Value>(&output.stdout).unwrap(),serde_json::to_value(checked).unwrap());
    assert!(matches!(a.stage_add(&auth,&sa,GROUP,0,&bob_package),Err(Error::Unauthorized)));
    auth.lease=Some((0,alice.device_id.clone(),bob.device_id.clone(),bob_package.clone()));
    // Properly signed but not in the approved roster is rejected.
    let mut attacker=Core::create(&directory.path().join("u.db"),&[14;32],untrusted.clone()).unwrap();
    let unapproved=attacker.key_package(&auth,&su).unwrap();
    assert!(matches!(a.stage_add(&auth,&sa,GROUP,0,&unapproved),Err(Error::Unauthorized)));
    let mut invalid=bob_package.clone(); invalid.push(0);
    assert!(a.stage_add(&auth,&sa,GROUP,0,&invalid).is_err());
    let mut mismatch=auth.devices[&bob.device_id].clone();
    mismatch.public_key=su.public().try_into().unwrap();auth.devices.insert(bob.device_id.clone(),mismatch);
    assert!(matches!(a.stage_add(&auth,&sa,GROUP,0,&bob_package),Err(Error::Unauthorized)));
    auth.devices.insert(bob.device_id.clone(),bob.clone());
    let pending=a.stage_add(&auth,&sa,GROUP,0,&bob_package).unwrap();
    assert!(a.stage_add(&auth,&sa,GROUP,0,&bob_package).is_err());
    assert!(a.encrypt(&auth,&sa,GROUP,0,b"must wait").is_err());
    assert!(a.accept_pending(&auth,GROUP,0).is_err());
    assert!(b.join(&auth,GROUP,1,pending.welcome.as_ref().unwrap()).is_err());
    drop(a); drop(b);
    // Disk is actual SQLCipher, not plaintext SQLite; wrong key and wrong account fail.
    let raw=std::fs::read(&a_path).unwrap();
    assert!(!raw.starts_with(b"SQLite format 3\0"));
    assert!(!raw.windows(alice.rider_id.len()).any(|w|w==alice.rider_id.as_bytes()));
    assert!(Core::reopen(&a_path,&KEY_B,alice.clone()).is_err());
    assert!(Core::reopen(&a_path,&KEY_A,bob.clone()).is_err());
    assert!(Core::create(&a_path,&KEY_A,alice.clone()).is_err());
    let mut a=Core::reopen(&a_path,&KEY_A,alice.clone()).unwrap();
    let mut b=Core::reopen(&b_path,&KEY_B,bob.clone()).unwrap();
    let restored=a.pending(&auth,GROUP,0).unwrap().unwrap();
    assert!(restored==pending);
    auth.accept(&alice,&pending,Some(&bob));
    let mut forged=auth.commit.clone().unwrap();forged.2.push(0);auth.commit=Some(forged);
    assert!(matches!(a.accept_pending(&auth,GROUP,0),Err(Error::Unauthorized)));
    auth.accept(&alice,&pending,Some(&bob));
    a.accept_pending(&auth,GROUP,0).unwrap();
    auth.plan(1,&[&alice,&bob,&charlie]);
    assert!(b.join(&auth,GROUP,1,pending.welcome.as_ref().unwrap()).is_err());
    auth.plan(1,&[&alice,&bob]);
    b.join(&auth,GROUP,1,pending.welcome.as_ref().unwrap()).unwrap();
    assert!(b.join(&auth,GROUP,1,pending.welcome.as_ref().unwrap()).is_err());
    let cipher=a.encrypt(&auth,&sa,GROUP,1,b"private message").unwrap();
    assert!(!cipher.windows(b"private message".len()).any(|w|w==b"private message"));
    let mut altered=cipher.clone(); let end=altered.len()-1; altered[end]^=1;
    assert!(b.decrypt(&auth,GROUP,1,&altered).is_err());
    let clear=b.decrypt(&auth,GROUP,1,&cipher).unwrap();
    assert_eq!(clear.sender_device_id,alice.device_id);assert_eq!(clear.plaintext,b"private message");
    drop(b); let mut b=Core::reopen(&b_path,&KEY_B,bob.clone()).unwrap();
    assert!(b.decrypt(&auth,GROUP,1,&cipher).is_err()); // replay state persisted
    let reverse=b.encrypt(&auth,&sb,GROUP,1,b"reply").unwrap();
    assert_eq!(a.decrypt(&auth,GROUP,1,&reverse).unwrap().plaintext,b"reply");
    // Third member receives only post-admission epoch, and recipient checks exact welcome.
    auth.plan(2,&[&alice,&bob,&charlie]);
    let kp=c.key_package(&auth,&sc).unwrap();
    auth.lease=Some((1,alice.device_id.clone(),charlie.device_id.clone(),kp.clone()));
    let add=a.stage_add(&auth,&sa,GROUP,1,&kp).unwrap();
    auth.accept(&alice,&add,Some(&charlie));
    a.accept_pending(&auth,GROUP,1).unwrap();
    auth.plan(2,&[&alice,&bob]);
    assert!(b.apply_commit(&auth,GROUP,1,&alice.device_id,&add.commit).is_err());
    auth.plan(2,&[&alice,&bob,&charlie]);
    b.apply_commit(&auth,GROUP,1,&alice.device_id,&add.commit).unwrap();
    c.join(&auth,GROUP,2,add.welcome.as_ref().unwrap()).unwrap();
    assert!(c.decrypt(&auth,GROUP,2,&cipher).is_err());
    let message=c.encrypt(&auth,&sc,GROUP,2,b"three riders").unwrap();
    assert_eq!(a.decrypt(&auth,GROUP,2,&message).unwrap().plaintext,b"three riders");
    assert_eq!(b.decrypt(&auth,GROUP,2,&message).unwrap().plaintext,b"three riders");
    // Revoke Bob and rotate MLS epoch; ordinary traffic stops until the
    // authenticated membership change is committed. Bob is not eligible.
    auth.devices.get_mut(&bob.device_id).unwrap().active=false;
    assert!(a.encrypt(&auth,&sa,GROUP,2,b"must not send to Bob").is_err());
    auth.plan(3,&[&alice,&charlie]);
    let remove=a.stage_remove(&auth,&sa,GROUP,2,&bob.device_id).unwrap();
    auth.accept(&alice,&remove,None);
    a.accept_pending(&auth,GROUP,2).unwrap();
    c.apply_commit(&auth,GROUP,2,&alice.device_id,&remove.commit).unwrap();
    assert!(b.apply_commit(&auth,GROUP,2,&alice.device_id,&remove.commit).is_err());
    let encrypted=a.encrypt(&auth,&sa,GROUP,3,b"after revocation").unwrap();
    assert_eq!(c.decrypt(&auth,GROUP,3,&encrypted).unwrap().plaintext,b"after revocation");
    assert!(b.decrypt(&auth,GROUP,3,&encrypted).is_err());
    assert!(b.encrypt(&auth,&sb,GROUP,2,b"stale").is_err());
    auth.plan(4,&[&alice,&charlie]);
    let update=c.stage_rekey(&auth,&sc,GROUP,3).unwrap();
    auth.accept(&charlie,&update,None);
    c.accept_pending(&auth,GROUP,3).unwrap();
    a.apply_commit(&auth,GROUP,3,&charlie.device_id,&update.commit).unwrap();
    let final_wire=c.encrypt(&auth,&sc,GROUP,4,b"new epoch").unwrap();
    assert_eq!(a.decrypt(&auth,GROUP,4,&final_wire).unwrap().plaintext,b"new epoch");
    assert!(a.decrypt(&auth,GROUP,4,&encrypted).is_err());
}

#[test]
fn refuses_missing_wrong_key_plaintext_and_unknown_identity(){
    let d=tempdir().unwrap();
    let (alice,_)=fixture_device(5);
    let missing=d.path().join("missing.db");
    assert!(Core::reopen(&missing,&KEY_A,alice.clone()).is_err());
    assert!(!missing.exists());
    assert!(Core::create(&missing,&[0;32],alice.clone()).is_err());
    assert!(!missing.exists());
    let plain=d.path().join("plaintext.db");
    let connection=rusqlite::Connection::open(&plain).unwrap();
    connection.execute_batch("CREATE TABLE secret(value TEXT); INSERT INTO secret VALUES('plaintext');").unwrap();
    drop(connection);
    assert!(Core::reopen(&plain,&KEY_A,alice.clone()).is_err());
}


#[test]
fn rollback_only_candidate_context_agrees_for_sponsor_retained_and_welcome_then_live_commit(){
    let dir=tempdir().unwrap();
    let (alice,sa)=fixture_device(11);let (bob,sb)=fixture_device(12);let (charlie,sc)=fixture_device(13);
    let pa=dir.path().join("a.db");let pb=dir.path().join("b.db");let pc=dir.path().join("c.db");
    let mut auth=FixtureAuthority::default();register(&mut auth,&[&alice,&bob,&charlie]);
    auth.plan(0,&[&alice]);auth.plan(1,&[&alice,&bob]);
    let mut a=Core::create(&pa,&KEY_A,alice.clone()).unwrap();
    let mut b=Core::create(&pb,&KEY_B,bob.clone()).unwrap();
    let mut c=Core::create(&pc,&KEY_C,charlie.clone()).unwrap();
    a.create_group(&auth,&sa,GROUP).unwrap();
    let kp=b.key_package(&auth,&sb).unwrap();auth.lease=Some((0,alice.device_id.clone(),bob.device_id.clone(),kp.clone()));
    let add=a.stage_add(&auth,&sa,GROUP,0,&kp).unwrap();
    assert!(a.preview_pending(&auth,GROUP,0,PLAN,1,CANDIDATE).is_err());
    preview_plan(&mut auth,&add,&alice,PreviewOperation::Add(bob.device_id.clone()),1);
    let first=a.preview_pending(&auth,GROUP,0,PLAN,1,CANDIDATE).unwrap();
    assert_eq!(first,b.preview_welcome(&auth,GROUP,0,PLAN,1,CANDIDATE,add.welcome.as_ref().unwrap()).unwrap());
    assert_eq!(first.epoch,1);
    assert!(a.pending(&auth,GROUP,0).unwrap()==Some(add.clone()));
    assert!(a.accept_pending(&auth,GROUP,0).is_err());
    assert!(b.join(&auth,GROUP,1,add.welcome.as_ref().unwrap()).is_err());
    let committed_roster=auth.rosters[&1].clone();
    // Metadata says the epoch exists, but neither a staged sponsor commit
    // nor the recipient's successful rollback-only preview is installed.
    auth.accept(&alice,&add,Some(&bob));
    assert!(a.verify_committed_context(&auth,&sa,GROUP,1,&committed_roster,&first.digest).is_err());
    assert!(b.verify_committed_context(&auth,&sb,GROUP,1,&committed_roster,&first.digest).is_err());
    a.accept_pending(&auth,GROUP,0).unwrap();b.join(&auth,GROUP,1,add.welcome.as_ref().unwrap()).unwrap();
    a.verify_committed_context(&auth,&sa,GROUP,1,&committed_roster,&first.digest).unwrap();
    b.verify_committed_context(&auth,&sb,GROUP,1,&committed_roster,&first.digest).unwrap();
    assert!(c.verify_committed_context(&auth,&sc,GROUP,1,&committed_roster,&first.digest).is_err());
    let mut wrong=first.digest;wrong[0]^=1;
    assert!(b.verify_committed_context(&auth,&sb,GROUP,1,&committed_roster,&wrong).is_err());
    assert!(b.verify_committed_context(&auth,&sa,GROUP,1,&committed_roster,&first.digest).is_err());
    assert!(a.preview_pending(&auth,GROUP,0,PLAN,1,CANDIDATE).is_err());

    auth.plan(2,&[&alice,&bob,&charlie]);
    let kp=c.key_package(&auth,&sc).unwrap();auth.lease=Some((1,alice.device_id.clone(),charlie.device_id.clone(),kp.clone()));
    let add=a.stage_add(&auth,&sa,GROUP,1,&kp).unwrap();
    preview_plan(&mut auth,&add,&alice,PreviewOperation::Add(charlie.device_id.clone()),2);
    let expected=a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).unwrap();
    assert_ne!(first.digest,expected.digest);assert_eq!(expected.epoch,2);
    assert_eq!(expected,b.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&add.commit).unwrap());
    assert_eq!(expected,c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,add.welcome.as_ref().unwrap()).unwrap());
    assert!(b.preview_commit(&auth,GROUP,1,PLAN,3,CANDIDATE,&add.commit).is_err());
    assert!(a.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&add.commit).is_err());
    assert!(b.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,add.welcome.as_ref().unwrap()).is_err());
    let mut tamper=add.commit.clone();tamper.push(1);
    assert!(b.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&tamper).is_err());
    let mut bad=add.welcome.clone().unwrap();bad.push(1);
    assert!(c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,&bad).is_err());
    // Even an authority fixture wrongly signing altered bytes cannot bypass actual MLS parsing/signatures.
    let orig=auth.preview.clone().unwrap();auth.preview.as_mut().unwrap().commit=tamper.clone();
    assert!(a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).is_err());
    assert!(b.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&tamper).is_err());
    auth.preview=Some(orig.clone());auth.preview.as_mut().unwrap().welcome=Some(bad.clone());
    assert!(c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,&bad).is_err());
    auth.preview=Some(orig.clone());auth.preview.as_mut().unwrap().actor=bob.device_id.clone();
    assert!(c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,add.welcome.as_ref().unwrap()).is_err());
    auth.preview=Some(orig.clone());
    let another_kp=c.key_package(&auth,&sc).unwrap();
    auth.preview.as_mut().unwrap().key_package=Some(another_kp);
    assert!(a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).is_err());
    assert!(b.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&add.commit).is_err());
    assert!(c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,add.welcome.as_ref().unwrap()).is_err());
    auth.preview=Some(orig.clone());auth.preview.as_mut().unwrap().new_roster.remove(&bob.device_id);
    assert!(a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).is_err());
    auth.preview=Some(orig);auth.devices.get_mut(&bob.device_id).unwrap().active=false;
    assert!(a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).is_err());
    assert!(b.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&add.commit).is_err());
    auth.devices.get_mut(&bob.device_id).unwrap().active=true;

    // Reopen each encrypted DB after success/failure. Preview remains repeatable
    // until final exact receipt; no persisted group advance/ratchet/Welcome consumption.
    drop(a);drop(b);drop(c);
    let mut a=Core::reopen(&pa,&KEY_A,alice.clone()).unwrap();
    let mut b=Core::reopen(&pb,&KEY_B,bob.clone()).unwrap();
    let mut c=Core::reopen(&pc,&KEY_C,charlie.clone()).unwrap();
    assert!(a.pending(&auth,GROUP,1).unwrap()==Some(add.clone()));
    assert_eq!(expected,a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).unwrap());
    assert_eq!(expected,b.preview_commit(&auth,GROUP,1,PLAN,2,CANDIDATE,&add.commit).unwrap());
    assert_eq!(expected,c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,add.welcome.as_ref().unwrap()).unwrap());
    assert!(b.apply_commit(&auth,GROUP,1,&alice.device_id,&add.commit).is_err());
    assert!(c.join(&auth,GROUP,2,add.welcome.as_ref().unwrap()).is_err());
    auth.accept(&alice,&add,Some(&charlie));
    a.accept_pending(&auth,GROUP,1).unwrap();b.apply_commit(&auth,GROUP,1,&alice.device_id,&add.commit).unwrap();c.join(&auth,GROUP,2,add.welcome.as_ref().unwrap()).unwrap();
    assert!(c.preview_welcome(&auth,GROUP,1,PLAN,2,CANDIDATE,add.welcome.as_ref().unwrap()).is_err());
    let exact_roster=auth.rosters[&2].clone();
    a.verify_committed_context(&auth,&sa,GROUP,2,&exact_roster,&expected.digest).unwrap();
    b.verify_committed_context(&auth,&sb,GROUP,2,&exact_roster,&expected.digest).unwrap();
    c.verify_committed_context(&auth,&sc,GROUP,2,&exact_roster,&expected.digest).unwrap();
    assert!(b.verify_committed_context(&auth,&sb,GROUP,1,&committed_roster,&first.digest).is_err());
    // Same epoch but incomplete roster must not pass even if the authority
    // presents the wrong set and caller mirrors it.
    auth.rosters.get_mut(&2).unwrap().remove(&charlie.device_id);
    let incomplete=auth.rosters[&2].clone();
    assert!(b.verify_committed_context(&auth,&sb,GROUP,2,&incomplete,&expected.digest).is_err());
    auth.rosters.insert(2,exact_roster.clone());
    drop(c);let mut c=Core::reopen(&pc,&KEY_C,charlie.clone()).unwrap();
    c.verify_committed_context(&auth,&sc,GROUP,2,&exact_roster,&expected.digest).unwrap();
    let wire=c.encrypt(&auth,&sc,GROUP,2,b"verified post-accept").unwrap();
    assert_eq!(a.decrypt(&auth,GROUP,2,&wire).unwrap().plaintext,b"verified post-accept");
    assert_eq!(b.decrypt(&auth,GROUP,2,&wire).unwrap().plaintext,b"verified post-accept");

    auth.devices.get_mut(&bob.device_id).unwrap().active=false;auth.plan(3,&[&alice,&charlie]);
    let removal=a.stage_remove(&auth,&sa,GROUP,2,&bob.device_id).unwrap();
    preview_plan(&mut auth,&removal,&alice,PreviewOperation::Remove(bob.device_id.clone()),3);
    let digest=a.preview_pending(&auth,GROUP,2,PLAN,3,CANDIDATE).unwrap();
    assert_eq!(digest,c.preview_commit(&auth,GROUP,2,PLAN,3,CANDIDATE,&removal.commit).unwrap());
    assert!(b.preview_commit(&auth,GROUP,2,PLAN,3,CANDIDATE,&removal.commit).is_err());
    auth.accept(&alice,&removal,None);a.accept_pending(&auth,GROUP,2).unwrap();c.apply_commit(&auth,GROUP,2,&alice.device_id,&removal.commit).unwrap();

    auth.plan(4,&[&alice,&charlie]);let rekey=c.stage_rekey(&auth,&sc,GROUP,3).unwrap();
    preview_plan(&mut auth,&rekey,&charlie,PreviewOperation::Rekey,4);
    let digest=c.preview_pending(&auth,GROUP,3,PLAN,4,CANDIDATE).unwrap();
    assert_eq!(digest,a.preview_commit(&auth,GROUP,3,PLAN,4,CANDIDATE,&rekey.commit).unwrap());
    auth.accept(&charlie,&rekey,None);c.accept_pending(&auth,GROUP,3).unwrap();a.apply_commit(&auth,GROUP,3,&charlie.device_id,&rekey.commit).unwrap();
    let wire=a.encrypt(&auth,&sa,GROUP,4,b"rekeyed").unwrap();
    assert_eq!(c.decrypt(&auth,GROUP,4,&wire).unwrap().plaintext,b"rekeyed");
}


#[derive(Default)]
struct FixtureInstaller{
    keys:BTreeMap<String,zeroize::Zeroizing<[u8;32]>>,
    begun:bool,committed:bool,aborted:bool,fail_begin:bool,fail_install:bool,fail_commit:bool,
}
impl VoiceInstaller for FixtureInstaller{
    fn begin(&mut self,_:&VoiceLease)->bool{self.begun=true;!self.fail_begin}
    fn install(&mut self,_:&VoiceLease,m:&VoiceMember,key:&[u8;32])->bool{
        self.keys.insert(m.device_id.clone(),zeroize::Zeroizing::new(*key));!self.fail_install
    }
    fn commit(&mut self,_:&VoiceLease)->bool{if self.fail_commit{return false;}self.committed=true;true}
    fn abort(&mut self,_:&VoiceLease){self.keys.clear();self.aborted=true;self.committed=false;}
}
fn voice_lease(auth:&mut FixtureAuthority,actor:&Device,generation:&str,room:&str)->VoiceLease{
    let lease=VoiceLease{lease_id:format!("00000000-0000-4001-8000-{}",&generation[24..]),session_id:"synthetic-session".into(),
        actor_rider_id:actor.rider_id.clone(),actor_device_id:actor.device_id.clone(),group:GROUP.into(),epoch:auth.live,
        application_revision:auth.live,context_digest:auth.voice_digest,binding_digest:actor.public_key,
        room_generation:generation.into(),room_id:room.into(),expires_at:std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs()+30,
        members:auth.rosters[&auth.live].iter().map(|id|VoiceMember{rider_id:auth.devices[id].rider_id.clone(),device_id:id.clone(),
            participant_id:format!("participant-{}",id)}).collect()};
    auth.voice=Some(lease.clone());lease
}
const GEN_A:&str="00000000-0000-4000-8000-000000000092";
const GEN_B:&str="00000000-0000-4000-8000-000000000093";
#[test]
fn native_voice_export_installs_only_current_authenticated_sender_keys_and_aborts_failure(){
    let dir=tempdir().unwrap();
    let (alice,sa)=fixture_device(21);let (bob,sb)=fixture_device(22);let (charlie,sc)=fixture_device(23);
    let mut auth=FixtureAuthority::default();register(&mut auth,&[&alice,&bob,&charlie]);
    auth.plan(0,&[&alice]);auth.plan(1,&[&alice,&bob]);
    let mut a=Core::create(&dir.path().join("a.db"),&KEY_A,alice.clone()).unwrap();
    let mut b=Core::create(&dir.path().join("b.db"),&KEY_B,bob.clone()).unwrap();
    let mut c=Core::create(&dir.path().join("c.db"),&KEY_C,charlie.clone()).unwrap();
    a.create_group(&auth,&sa,GROUP).unwrap();
    let kp=b.key_package(&auth,&sb).unwrap();auth.lease=Some((0,alice.device_id.clone(),bob.device_id.clone(),kp.clone()));
    let add=a.stage_add(&auth,&sa,GROUP,0,&kp).unwrap();
    preview_plan(&mut auth,&add,&alice,PreviewOperation::Add(bob.device_id.clone()),1);
    auth.voice_digest=a.preview_pending(&auth,GROUP,0,PLAN,1,CANDIDATE).unwrap().digest;
    auth.accept(&alice,&add,Some(&bob));
    a.accept_pending(&auth,GROUP,0).unwrap();b.join(&auth,GROUP,1,add.welcome.as_ref().unwrap()).unwrap();
    // Actual two participating MLS endpoints independently install same key
    // material for each sender, without transport sharing keys.
    let al=voice_lease(&mut auth,&alice,GEN_A,"synthetic-room");
    let mut ai=FixtureInstaller::default();a.install_voice_epoch(&auth,&sa,&al,&mut ai).unwrap();
    let bl=voice_lease(&mut auth,&bob,GEN_A,"synthetic-room");
    let mut bi=FixtureInstaller::default();b.install_voice_epoch(&auth,&sb,&bl,&mut bi).unwrap();
    assert!(ai.committed&&bi.committed&&ai.keys==bi.keys&&ai.keys.len()==2);
    assert!(ai.keys[&alice.device_id]!=ai.keys[&bob.device_id]);
    // Do not hand the same voice material to a new native provider after
    // close/reopen, even when the previous signed lease is still current.
    drop(b);
    let mut b=Core::reopen(&dir.path().join("b.db"),&KEY_B,bob.clone()).unwrap();
    let mut replay=FixtureInstaller::default();
    assert!(b.install_voice_epoch(&auth,&sb,&bl,&mut replay).is_err());
    assert!(!replay.begun&&replay.keys.is_empty());
    let different=voice_lease(&mut auth,&bob,GEN_B,"synthetic-room");
    let mut di=FixtureInstaller::default();b.install_voice_epoch(&auth,&sb,&different,&mut di).unwrap();
    assert!(bi.keys[&alice.device_id]!=di.keys[&alice.device_id]);
    let mut other_room=voice_lease(&mut auth,&bob,GEN_A,"synthetic-room-other");
    other_room.lease_id="00000000-0000-4001-8000-000000000201".into();
    auth.voice=Some(other_room.clone());
    let mut ri=FixtureInstaller::default();assert!(b.install_voice_epoch(&auth,&sb,&other_room,&mut ri).is_err());
    assert!(!ri.begun&&ri.keys.is_empty());
    let mut reused_lease=voice_lease(&mut auth,&bob,"00000000-0000-4000-8000-000000000094","synthetic-room");
    reused_lease.lease_id=bl.lease_id.clone();auth.voice=Some(reused_lease.clone());
    assert!(b.install_voice_epoch(&auth,&sb,&reused_lease,&mut FixtureInstaller::default()).is_err());
    let other_room=voice_lease(&mut auth,&bob,"00000000-0000-4000-8000-000000000095","synthetic-room-other");
    let mut ri=FixtureInstaller::default();b.install_voice_epoch(&auth,&sb,&other_room,&mut ri).unwrap();
    assert!(bi.keys[&alice.device_id]!=ri.keys[&alice.device_id]);
    let mut denied=FixtureInstaller::default();assert!(b.install_voice_epoch(&auth,&sb,&bl,&mut denied).is_err());
    assert!(!denied.begun&&denied.keys.is_empty());

    // No partially installed provider is committed on failures. No key bytes
    // are printed; fixtures retain only zeroizing synthetic copies.
    for mode in 0..3 {
        let generation=format!("00000000-0000-4000-8000-{:012}",300+mode);
        let failure_lease=voice_lease(&mut auth,&bob,&generation,"synthetic-room");
        let mut failed=FixtureInstaller{fail_begin:mode==0,fail_install:mode==1,fail_commit:mode==2,..Default::default()};
        assert!(b.install_voice_epoch(&auth,&sb,&failure_lease,&mut failed).is_err());
        assert!(failed.begun&&failed.aborted&&!failed.committed&&failed.keys.is_empty());
        let mut replay=FixtureInstaller::default();
        assert!(b.install_voice_epoch(&auth,&sb,&failure_lease,&mut replay).is_err());
        assert!(!replay.begun&&replay.keys.is_empty());
    }
    let bl=voice_lease(&mut auth,&bob,"00000000-0000-4000-8000-000000000399","synthetic-room");
    let mut wrong=bl.clone();wrong.members.pop();auth.voice=Some(wrong.clone());
    assert!(b.install_voice_epoch(&auth,&sb,&wrong,&mut FixtureInstaller::default()).is_err());
    let mut wrong=bl.clone();wrong.members[1].participant_id=wrong.members[0].participant_id.clone();auth.voice=Some(wrong.clone());
    assert!(b.install_voice_epoch(&auth,&sb,&wrong,&mut FixtureInstaller::default()).is_err());
    let mut wrong=bl.clone();wrong.context_digest[0]^=1;auth.voice=Some(wrong.clone());
    let mut rejected=FixtureInstaller::default();assert!(b.install_voice_epoch(&auth,&sb,&wrong,&mut rejected).is_err());
    assert!(!rejected.begun&&rejected.keys.is_empty());
    let mut wrong=bl.clone();wrong.binding_digest=[0;32];auth.voice=Some(wrong.clone());
    assert!(b.install_voice_epoch(&auth,&sb,&wrong,&mut FixtureInstaller::default()).is_err());
    let mut wrong=bl.clone();wrong.expires_at=0;auth.voice=Some(wrong.clone());
    assert!(b.install_voice_epoch(&auth,&sb,&wrong,&mut FixtureInstaller::default()).is_err());
    auth.voice=Some(bl.clone());assert!(b.install_voice_epoch(&auth,&sa,&bl,&mut FixtureInstaller::default()).is_err());

    // Pending sender cannot export old epoch material. Other member cannot
    // receive a lease falsely claiming next roster; true production authority
    // must fence the entire group while any transition is pending.
    auth.plan(2,&[&alice,&bob,&charlie]);
    let kp=c.key_package(&auth,&sc).unwrap();auth.lease=Some((1,alice.device_id.clone(),charlie.device_id.clone(),kp.clone()));
    let add=a.stage_add(&auth,&sa,GROUP,1,&kp).unwrap();
    let al=voice_lease(&mut auth,&alice,GEN_A,"synthetic-room");
    assert!(a.install_voice_epoch(&auth,&sa,&al,&mut FixtureInstaller::default()).is_err());
    preview_plan(&mut auth,&add,&alice,PreviewOperation::Add(charlie.device_id.clone()),2);
    auth.voice_digest=a.preview_pending(&auth,GROUP,1,PLAN,2,CANDIDATE).unwrap().digest;
    auth.accept(&alice,&add,Some(&charlie));a.accept_pending(&auth,GROUP,1).unwrap();b.apply_commit(&auth,GROUP,1,&alice.device_id,&add.commit).unwrap();c.join(&auth,GROUP,2,add.welcome.as_ref().unwrap()).unwrap();
    let mut i2a=FixtureInstaller::default();let mut i2b=FixtureInstaller::default();let mut i2c=FixtureInstaller::default();
    let al=voice_lease(&mut auth,&alice,"00000000-0000-4000-8000-000000000401","synthetic-room");a.install_voice_epoch(&auth,&sa,&al,&mut i2a).unwrap();
    let bl=voice_lease(&mut auth,&bob,"00000000-0000-4000-8000-000000000401","synthetic-room");b.install_voice_epoch(&auth,&sb,&bl,&mut i2b).unwrap();
    let cl=voice_lease(&mut auth,&charlie,"00000000-0000-4000-8000-000000000401","synthetic-room");c.install_voice_epoch(&auth,&sc,&cl,&mut i2c).unwrap();
    assert!(i2a.keys==i2b.keys&&i2b.keys==i2c.keys&&i2c.keys.len()==3);
    assert!(i2a.keys[&alice.device_id]!=ai.keys[&alice.device_id]);
    auth.devices.get_mut(&bob.device_id).unwrap().active=false;
    assert!(c.install_voice_epoch(&auth,&sc,&cl,&mut FixtureInstaller::default()).is_err());
    auth.plan(3,&[&alice,&charlie]);let remove=a.stage_remove(&auth,&sa,GROUP,2,&bob.device_id).unwrap();
    preview_plan(&mut auth,&remove,&alice,PreviewOperation::Remove(bob.device_id.clone()),3);
    auth.voice_digest=a.preview_pending(&auth,GROUP,2,PLAN,3,CANDIDATE).unwrap().digest;
    auth.accept(&alice,&remove,None);a.accept_pending(&auth,GROUP,2).unwrap();c.apply_commit(&auth,GROUP,2,&alice.device_id,&remove.commit).unwrap();
    let cl=voice_lease(&mut auth,&charlie,GEN_B,"synthetic-room");let mut i3c=FixtureInstaller::default();
    c.install_voice_epoch(&auth,&sc,&cl,&mut i3c).unwrap();
    assert!(i3c.keys.len()==2&&!i3c.keys.contains_key(&bob.device_id)&&i3c.keys[&alice.device_id]!=i2c.keys[&alice.device_id]);
    assert!(b.install_voice_epoch(&auth,&sb,&bl,&mut FixtureInstaller::default()).is_err());
}

#[test]
fn native_voice_generation_reservation_survives_fresh_process_and_interrupted_install(){
    use std::{fs::OpenOptions,os::unix::fs::OpenOptionsExt,process::Command};
    const CHILD_PATH:&str="RIDER_MLS_SYNTHETIC_VOICE_REPLAY_CHILD";
    const CHILD_MODE:&str="RIDER_MLS_SYNTHETIC_VOICE_REPLAY_MODE";
    const CRASH_GEN:&str="00000000-0000-4000-8000-000000000502";
    fn identity(n:u8,signer:&SignatureKeyPair)->Device{
        Device{rider_id:format!("rider-{n}"),device_id:format!("00000000-0000-4000-8000-{n:012}"),public_key:signer.public().try_into().unwrap(),active:true}
    }
    if let Some(path)=std::env::var_os(CHILD_PATH){
        let path=std::path::PathBuf::from(path);
        // Only disposable synthetic signers, never real application keys.
        let (sa,sb,digest):(SignatureKeyPair,SignatureKeyPair,[u8;32])=serde_json::from_reader(std::fs::File::open(path.join("synthetic.json")).unwrap()).unwrap();
        let alice=identity(31,&sa);let bob=identity(32,&sb);
        let mut auth=FixtureAuthority::default();register(&mut auth,&[&alice,&bob]);
        auth.plan(1,&[&alice,&bob]);auth.live=1;auth.voice_digest=digest;
        let mut b=Core::reopen(&path.join("b.db"),&KEY_B,bob.clone()).unwrap();
        let mode=std::env::var(CHILD_MODE).unwrap();
        if mode=="interrupt"{
            struct Interrupted;
            impl VoiceInstaller for Interrupted{
                fn begin(&mut self,_:&VoiceLease)->bool{std::process::exit(77)}
                fn install(&mut self,_:&VoiceLease,_:&VoiceMember,_:&[u8;32])->bool{panic!("unexpected key callback")}
                fn commit(&mut self,_:&VoiceLease)->bool{panic!("unexpected commit")}
                fn abort(&mut self,_:&VoiceLease){panic!("unexpected abort")}
            }
            let lease=voice_lease(&mut auth,&bob,CRASH_GEN,"synthetic-room");
            b.install_voice_epoch(&auth,&sb,&lease,&mut Interrupted).unwrap();
            panic!("expected child to exit after durable reservation");
        }
        assert_eq!(mode,"replay");
        let lease=voice_lease(&mut auth,&bob,GEN_A,"synthetic-room");
        let mut replay=FixtureInstaller::default();
        assert!(b.install_voice_epoch(&auth,&sb,&lease,&mut replay).is_err());
        assert!(!replay.begun&&replay.keys.is_empty());
        return;
    }
    let dir=tempdir().unwrap();let (alice,sa)=fixture_device(31);let (bob,sb)=fixture_device(32);
    let mut auth=FixtureAuthority::default();register(&mut auth,&[&alice,&bob]);
    auth.plan(0,&[&alice]);auth.plan(1,&[&alice,&bob]);
    let mut a=Core::create(&dir.path().join("a.db"),&KEY_A,alice.clone()).unwrap();
    let mut b=Core::create(&dir.path().join("b.db"),&KEY_B,bob.clone()).unwrap();
    a.create_group(&auth,&sa,GROUP).unwrap();
    let kp=b.key_package(&auth,&sb).unwrap();auth.lease=Some((0,alice.device_id.clone(),bob.device_id.clone(),kp.clone()));
    let add=a.stage_add(&auth,&sa,GROUP,0,&kp).unwrap();preview_plan(&mut auth,&add,&alice,PreviewOperation::Add(bob.device_id.clone()),1);
    auth.voice_digest=a.preview_pending(&auth,GROUP,0,PLAN,1,CANDIDATE).unwrap().digest;
    auth.accept(&alice,&add,Some(&bob));a.accept_pending(&auth,GROUP,0).unwrap();b.join(&auth,GROUP,1,add.welcome.as_ref().unwrap()).unwrap();
    let lease=voice_lease(&mut auth,&bob,GEN_A,"synthetic-room");
    b.install_voice_epoch(&auth,&sb,&lease,&mut FixtureInstaller::default()).unwrap();
    drop(b);
    serde_json::to_writer(OpenOptions::new().create_new(true).write(true).mode(0o600).open(dir.path().join("synthetic.json")).unwrap(),&(&sa,&sb,auth.voice_digest)).unwrap();
    let child=|mode:&str|Command::new(std::env::current_exe().unwrap()).args(["--exact","native_voice_generation_reservation_survives_fresh_process_and_interrupted_install"])
        .env(CHILD_PATH,dir.path()).env(CHILD_MODE,mode).status().unwrap();
    assert!(child("replay").success());assert_eq!(child("interrupt").code(),Some(77));
    let mut b=Core::reopen(&dir.path().join("b.db"),&KEY_B,bob.clone()).unwrap();
    let lease=voice_lease(&mut auth,&bob,CRASH_GEN,"synthetic-room");
    let mut replay=FixtureInstaller::default();assert!(b.install_voice_epoch(&auth,&sb,&lease,&mut replay).is_err());
    assert!(!replay.begun&&replay.keys.is_empty());
    let lease=voice_lease(&mut auth,&bob,"00000000-0000-4000-8000-000000000503","synthetic-room");
    b.install_voice_epoch(&auth,&sb,&lease,&mut FixtureInstaller::default()).unwrap();
}
