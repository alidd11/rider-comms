"""Source-bound boundary checks; NOT full vendor native build or gtest."""
from pathlib import Path
import tempfile, subprocess, re
roots=Path(__file__).parent
before=roots/'upstream'
after=roots/'patched'
cases=[
('send','SendData','int','-1','1', 'ArrayView<const uint8_t> payload'),
('send','SendRtpAudio','int','-1','1','Buffer encrypted_audio_payload'),
('send','StartSend','void','','','sending_ = true'),
('send','SendTelephoneEventOutband','bool','false','true','rtp_sender_audio_->SendTelephoneEvent'),
('send','ProcessAndEncodeAudio','void','','','encoder_queue_->PostTask'),
('receive','OnReceivedPayloadData','void','','','neteq_->InsertPacket'),
('receive','GetAudioFrameWithInfo','AudioMixer::Source::AudioFrameInfo','AudioMixer::Source::AudioFrameInfo::kError','AudioMixer::Source::AudioFrameInfo::kNormal','neteq_->GetAudio'),
('receive','StartPlayout','void','','','playing_ = true'),
('receive','OnRtpPacket','void','','','Timestamp now'),
('receive','ReceivePacket','void','','','const uint8_t* payload'),
]
def extract(path,name,direction):
 s=path.read_text()
 p=s.index('Channel'+direction.capitalize()+'::'+name+'(')
 start=s.index('{',p)
 # Only the actual condition/return is compiled locally; the rest of the
 # original function needs the upstream GN toolchain and platform libraries.
 m=re.search(r'if \(crypto_options_\.strict_audio_quarantine\) \{.*?\n  \}',s[start:],flags=re.S)
 assert m is not None
 return m.group(),s[start:start+m.start()],s[start+m.end():]
defs=[];checks=[]
for i,(direction,name,typ,closed,opened,consumer) in enumerate(cases):
 p=after/'audio'/f'channel_{direction}.cc'
 body,pre,post=extract(p,name,direction)
 assert consumer not in pre, (name,'consumer before guard')
 assert consumer in post, (name,'actual consumer missing')
 # compile exact C++ conditional and return block, using no reimplementation.
 if typ=='void':
  defs.append(f'void m{i}() {{ {body} ++consumer; }}')
  checks.append(f'consumer=0; crypto_options_.strict_audio_quarantine=true; m{i}(); assert(consumer==0); crypto_options_.strict_audio_quarantine=false; m{i}(); assert(consumer==1);')
 else:
  defs.append(f'{typ} m{i}() {{ {body} ++consumer; return {opened}; }}')
  checks.append(f'consumer=0; crypto_options_.strict_audio_quarantine=true; assert(m{i}()=={closed}); assert(consumer==0); crypto_options_.strict_audio_quarantine=false; assert(m{i}()=={opened}); assert(consumer==1);')
# Default and immutable options are asserted from real production source.
assert 'bool strict_audio_quarantine = false;' in (after/'api/crypto/crypto_options.h').read_text()
assert 'strict_audio_quarantine == other.strict_audio_quarantine' in (after/'api/crypto/crypto_options.cc').read_text()
for d in ['send','receive']:
 assert 'const CryptoOptions crypto_options_;' in (after/'audio'/f'channel_{d}.cc').read_text()
with tempfile.TemporaryDirectory() as t:
 p=Path(t)
 code='''#include <cassert>
#define TRACE_EVENT_END1(...) ((void)0)
struct AudioMixer{struct Source{enum class AudioFrameInfo{kNormal,kError};};};
struct { bool strict_audio_quarantine=false; } crypto_options_;
int consumer=0;
'''+ '\n'.join(defs)+'\nint main(){\n'+'\n'.join(checks)+'\n}'
 (p/'boundaries.cc').write_text(code)
 subprocess.run(['g++','-std=c++20','-Wall','-Wextra','-Werror',str(p/'boundaries.cc'),'-o',str(p/'boundaries')],check=True)
 subprocess.run([str(p/'boundaries')],check=True)
print('10 exact extracted C++ guarded boundary checks / 20 closed+ordinary cases passed')
