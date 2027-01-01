//! Fresh test process: exercise actual concurrent SQLCipher initialization
//! and encrypted database creation without relying on test thread scheduling.
use std::sync::{Arc,Barrier};
use rider_private_mls::{Core,Device};
use tempfile::tempdir;

#[test]
fn concurrent_cold_start_uses_authenticated_sqlcipher_on_every_thread(){
    const COUNT:usize=16;
    let dir=tempdir().unwrap();
    let start=Arc::new(Barrier::new(COUNT));
    let handles=(0..COUNT).map(|i|{
        let start=start.clone();
        let path=dir.path().join(format!("cold-{i}.sqlite"));
        std::thread::spawn(move||{
            let device=Device{rider_id:format!("cold-rider-{i}"),
                device_id:format!("00000000-0000-4000-8000-{i:012}"),
                public_key:[(i+1) as u8;32],active:true};
            // Fixed independent synthetic keys; no production material or
            // device authority is needed to exercise database initialization.
            let key=[(i+1) as u8;32];
            start.wait();
            let core=Core::create(&path,&key,device.clone()).expect("concurrent encrypted create");
            drop(core);
            let encrypted=std::fs::read(&path).unwrap();
            assert!(encrypted.len()>=16);
            assert_ne!(&encrypted[..16],b"SQLite format 3\0");
            let core=Core::reopen(&path,&key,device).expect("concurrent encrypted reopen");
            drop(core);
        })
    }).collect::<Vec<_>>();
    for handle in handles{handle.join().unwrap();}
}
