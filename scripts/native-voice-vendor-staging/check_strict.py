from pathlib import Path
import tempfile, subprocess, re
r=Path(__file__).parent
s=(r/'strict-patched/api/crypto/frame_crypto_transformer.cc').read_text()
h=(r/'strict-patched/api/crypto/frame_crypto_transformer.h').read_text()
assert 'const std::optional<uint8_t> strict_audio_key_index_;' in h
keyset=re.search(r'if \(strict_audio_key_index_\) \{\n      return;.*?\n    \}',h,re.S).group()
entry=re.search(r'if \(strict_audio_key_index_ &&\n      \(!frame.*?\n  \}',s,re.S).group()
workers=re.findall(r'if \(strict_audio_key_index_ &&\n      \(!enabled_cryption.*?\n  \}',s,re.S)
assert len(workers)==2
magic=re.search(r'auto uncrypted_magic_bytes =\n      strict_audio_key_index_ \? std::vector<uint8_t>\(\).*?;',s,re.S).group()
epoch=re.search(r'if \(strict_audio_key_index_ && key_index != \*strict_audio_key_index_\) \{.*?\n  \}',s,re.S).group()
ratchet=re.search(r'if \(!strict_audio_key_index_ &&\n        key_provider_->options\(\).ratchet_window_size > 0\) \{',s).group()
assert s.count('!strict_audio_key_index_ && key_provider_->options().shared_key')==2
guards=[]
for d in ['send','receive']:
 p=r/f'strict-patched/audio/channel_{d}_frame_transformer_delegate.cc'
 st=p.read_text()
 assert st.count('if (strict_audio_quarantine_) {')==4
 for method in ['Transform(', 'OnTransformedFrame(', 'StartShortCircuiting(', 'SendFrame(' if d=='send' else 'ReceiveFrame(']:
  b=st.index('::'+method)
  b=st.index('{',b)
  guard=re.match(r'\{\n  if \(strict_audio_quarantine_\) \{\n    return;\n  \}',st[b:])
  assert guard,(d,method)
  guards.append(guard.group()[1:])
code='''#include <cassert>
#include <optional>
#include <string>
#include <vector>
#include <cstdint>
enum class MediaType{kAudioFrame,kVideoFrame}; enum class Algorithm{kAesGcm,kAesCbc};
struct Provider{struct Opt{bool shared_key=false;int ratchet_window_size=4;std::vector<uint8_t> uncrypted_magic_bytes={1,2};} opts;Opt& options(){return opts;}};
Provider provider;Provider* key_provider_=&provider;
bool frame=true;bool enabled_cryption=true;bool enabled(){return enabled_cryption;}
MediaType type_=MediaType::kAudioFrame;Algorithm algorithm_=Algorithm::kAesGcm;
std::string participant_id_="test";std::optional<uint8_t> strict_audio_key_index_=7;
int key_index_=7;std::vector<uint8_t> data_in;
int proceed=0;bool strict_audio_quarantine_=true;
void setidx(int index){'''+keyset+'''key_index_=index;}
void entry(){'''+entry+'''++proceed;}
void sendworker(){'''+workers[0]+'''++proceed;}
void recvworker(){'''+workers[1]+'''++proceed;}
std::vector<uint8_t> magic(){'''+magic+'''return uncrypted_magic_bytes;}
void epoch(int key_index){'''+epoch+'''++proceed;}
void ratchet(){'''+ratchet+'''++proceed;}}
'''+ '\n'.join(f'void delegate{i}(){{{g}++proceed;}}' for i,g in enumerate(guards))+'''
int main(){
setidx(8);assert(key_index_==7);
entry();assert(proceed==1);enabled_cryption=false;entry();assert(proceed==1);
enabled_cryption=true;frame=false;entry();assert(proceed==1);frame=true;
provider.opts.shared_key=true;entry();assert(proceed==1);provider.opts.shared_key=false;
type_=MediaType::kVideoFrame;entry();assert(proceed==1);type_=MediaType::kAudioFrame;
algorithm_=Algorithm::kAesCbc;entry();assert(proceed==1);algorithm_=Algorithm::kAesGcm;
participant_id_="";entry();assert(proceed==1);participant_id_="test";
data_in.resize(0);sendworker();assert(proceed==1);
data_in.resize(1);sendworker();assert(proceed==1);
data_in.resize(2);sendworker();assert(proceed==2);
data_in.resize(65537);sendworker();assert(proceed==2);
data_in.resize(31);recvworker();assert(proceed==2);
data_in.resize(32);recvworker();assert(proceed==3);
data_in.resize(65567);recvworker();assert(proceed==3);
enabled_cryption=false;data_in.resize(40);recvworker();sendworker();assert(proceed==3);
enabled_cryption=true;
assert(magic().empty());epoch(8);assert(proceed==3);epoch(7);assert(proceed==4);
ratchet();assert(proceed==4);
strict_audio_key_index_.reset();setidx(8);assert(key_index_==8);
assert(magic().size()==2);ratchet();assert(proceed==5);
'''+''.join(f'proceed=0;strict_audio_quarantine_=true;delegate{i}();assert(proceed==0);strict_audio_quarantine_=false;delegate{i}();assert(proceed==1);' for i in range(len(guards)))+'}'
with tempfile.TemporaryDirectory() as t:
 p=Path(t);(p/'a.cc').write_text(code)
 subprocess.run(['g++','-std=c++20','-Wall','-Wextra','-Werror',str(p/'a.cc'),'-o',str(p/'a')],check=True)
 subprocess.run([str(p/'a')],check=True)
print('Exact strict cryptor entry, worker, immutable key slot, magic/epoch/ratchet conditions and 8 delegate guards compiled and passed; 39 assertions; no full native product proof')
