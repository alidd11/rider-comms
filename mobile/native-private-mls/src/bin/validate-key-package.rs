//! Public-only stdin verifier; never touches private keys or database.
//! Input: u32 big-endian metadata length, target JSON, remaining raw TLS bytes.
//! Output: one JSON object {package_ref:[32],not_before,not_after}; failure exit 1.
use std::io::{Read,Write};
use rider_private_mls::{Device,validate_public_key_package};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Target{rider_id:String,device_id:String,public_key:[u8;32],active:bool}
fn run()->Option<()>{
    const MAX_METADATA:usize=4096;const MAX_WIRE:usize=1048576;
    let mut input=Vec::new();
    std::io::stdin().lock().take((4+MAX_METADATA+MAX_WIRE+1) as u64).read_to_end(&mut input).ok()?;
    let len=u32::from_be_bytes(input.get(..4)?.try_into().ok()?) as usize;
    if len==0||len>MAX_METADATA||input.len()<=4+len||input.len()-4-len>MAX_WIRE{return None;}
    let target:Target=serde_json::from_slice(input.get(4..4+len)?).ok()?;
    let result=validate_public_key_package(input.get(4+len..)?,&Device{
        rider_id:target.rider_id,device_id:target.device_id,public_key:target.public_key,active:target.active
    }).ok()?;
    let output=serde_json::to_vec(&result).ok()?;
    let mut out=std::io::stdout().lock();out.write_all(&output).ok()?;out.write_all(b"\n").ok()?;
    Some(())
}
fn main(){if run().is_none(){std::process::exit(1);}}
