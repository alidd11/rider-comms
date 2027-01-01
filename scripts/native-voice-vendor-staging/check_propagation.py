from pathlib import Path
import re, subprocess, tempfile
r=Path(__file__).parent
files=[
 ("pc/sdp_offer_answer.cc","pc_->SrtpRequired(), pc_->GetCryptoOptions(), audio_options()"),
 ("pc/rtp_transceiver.cc","env_, call_ptr, media_config, audio_options, crypto_options,"),
 ("media/engine/webrtc_voice_engine.cc","config_.crypto_options = crypto_options;"),
 ("media/engine/webrtc_voice_engine.cc","config.crypto_options = crypto_options;"),
 ("media/engine/webrtc_voice_engine.cc","crypto_options_, unsignaled_frame_transformer_);"),
 ("audio/audio_send_stream.cc","voe::CreateChannelSend(env,"),
 ("audio/audio_send_stream.cc","config.crypto_options,"),
 ("audio/audio_receive_stream.cc","std::move(config.frame_decryptor), config.crypto_options,"),
]
for path,anchor in files:
 assert anchor in (r/'upstream'/path).read_text(),(path,anchor)
s=(r/'propagation-patched/pc/peer_connection.cc').read_text()
m=re.search(r'if \(configuration.crypto_options.strict_audio_quarantine !=\n      configuration_.crypto_options.strict_audio_quarantine\) \{.*?\n  \}',s,re.S)
assert m
assert s.index(m.group())<s.index('ApplyConfiguration(configuration, configuration_);')
oc=(r/'propagation-patched/sdk/objc/api/peerconnection/RTCConfiguration.mm').read_text()
assert 'config.crypto_options.strict_audio_quarantine ? YES : NO;' in oc
assert '_cryptoOptions.strictAudioQuarantine ? true : false;' in oc
assert (r/'propagation-patched/sdk/objc/api/peerconnection/RTCCryptoOptions.mm').read_text().count('_strictAudioQuarantine = NO;')==1
with tempfile.TemporaryDirectory() as t:
 p=Path(t)
 code='''#include <cassert>
enum class RTCErrorType{INVALID_MODIFICATION,OK};
#define LOG_AND_RETURN_ERROR(type,msg) return type
struct Config{struct{bool strict_audio_quarantine=false;} crypto_options;};
RTCErrorType change(Config configuration_,Config configuration){
'''+m.group()+'''
return RTCErrorType::OK;
}
int main(){for(bool previous:{false,true})for(bool next:{false,true}){
Config a,b;a.crypto_options.strict_audio_quarantine=previous;b.crypto_options.strict_audio_quarantine=next;
assert(change(a,b)==(previous==next?RTCErrorType::OK:RTCErrorType::INVALID_MODIFICATION));
}}
'''
 # Needed by braced initializer list in stand-alone compilation; upstream provides it.
 code='#include <initializer_list>\n'+code
 (p/'a.cc').write_text(code)
 subprocess.run(['g++','-std=c++20','-Wall','-Wextra','-Werror',str(p/'a.cc'),'-o',str(p/'a')],check=True)
 subprocess.run([str(p/'a')],check=True)
print('Exact native peer-config guard: 4 combinations passed; 8 source propagation anchors + ObjC roundtrip source checks present. No full Apple/ObjC or media execution.')
