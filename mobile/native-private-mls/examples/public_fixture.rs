//! Synthetic, public-only fixture. Generates a fresh ephemeral MLS test signer;
//! no private key output and no live registry or account.
use openmls::{prelude::*};
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use tls_codec::Serialize as _;
fn main(){
    let provider=OpenMlsRustCrypto::default();
    let signer=SignatureKeyPair::new(SignatureScheme::ED25519).unwrap();
    let rider_id="synthetic-fixture-rider";let device_id="00000000-0000-4000-8000-000000000001";
    let identity=serde_json::to_vec(&["rider-comms:private-device-mls:v1",rider_id,device_id]).unwrap();
    let now=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
    let package=KeyPackage::builder().key_package_lifetime(Lifetime::init(now-60,now+600))
        .build(Ciphersuite::MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519,&provider,&signer,
        CredentialWithKey{credential:BasicCredential::new(identity).into(),signature_key:signer.public().to_vec().into()}).unwrap();
    let wire=package.key_package().tls_serialize_detached().unwrap();
    println!("{}",serde_json::json!({"target":{"rider_id":rider_id,"device_id":device_id,"public_key":signer.public(),"active":true},"package":wire}));
}
