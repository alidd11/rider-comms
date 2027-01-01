from pathlib import Path
import tempfile, subprocess, re
root=Path(__file__).parent
before=(root/'upstream/api/crypto/frame_crypto_transformer.cc').read_text()
after=(root/'cryptor-patched/api/crypto/frame_crypto_transformer.cc').read_text()
hdr=(root/'cryptor-patched/api/crypto/frame_crypto_transformer.h').read_text()
opt=hdr[hdr.index('const size_t DEFAULT_KEYRING_SIZE'):hdr.index('class KeyProvider :')]
assert after.count('if (!enabled_cryption) {')==2
guards=re.findall(r'if \(!enabled_cryption\) \{\n    if \(key_provider_->options\(\).discard_frame_when_cryptor_not_ready\) \{\n      return;\n    \}\n    sink_callback->OnTransformedFrame\(std::move\(frame\)\);\n    return;\n  \}',after)
assert len(guards)==2 and guards[0]==guards[1]
bound=re.search(r'if \(type_ == MediaType::kAudioFrame &&\n      \(algorithm_ != Algorithm::kAesGcm \|\|\n       data_in.size\(\) < static_cast<size_t>\(unencrypted_bytes\) \+ 16 \+\n                            getIvSize\(\) \+ 2\)\) \{\n    return;\n  \}',after).group()
# Ensure exact source boundary precedes reads in decryptFrame, and legacy magic exception remains intact.
decrypt=after[after.index('void FrameCryptorTransformer::decryptFrame('):]
assert decrypt.index(bound)<decrypt.index('data_in[data_in.size() - 2]')
assert decrypt.index('uncrypted_magic_bytes == data')<decrypt.index(bound)
code='''#include <cassert>
#include <cstddef>
#include <cstdint>
#include <utility>
#include <vector>
'''+opt+'''
struct Provider{ KeyProviderOptions o; KeyProviderOptions& options(){return o;}};
struct Sink{ int count=0;void OnTransformedFrame(int){++count;}};
int later=0;
void guard(bool enabled_cryption,Provider* key_provider_,Sink* sink_callback){
int frame=1;
'''+guards[0]+'''
++later;
}
enum class MediaType{kAudioFrame,kVideoFrame}; enum class Algorithm{kAesGcm,kAesCbc};
int getIvSize(){return 12;}
int parsed=0;
void bounds(MediaType type_,Algorithm algorithm_,const std::vector<uint8_t>& data_in){
uint8_t unencrypted_bytes=1;
'''+bound+'''
++parsed;
}
int main(){
KeyProviderOptions ordinary; assert(!ordinary.discard_frame_when_cryptor_not_ready);
KeyProviderOptions ordinarycopy(ordinary); assert(!ordinarycopy.discard_frame_when_cryptor_not_ready);
KeyProviderOptions explicit_discard; explicit_discard.discard_frame_when_cryptor_not_ready=true;
KeyProviderOptions discardcopy(explicit_discard); assert(discardcopy.discard_frame_when_cryptor_not_ready);
Provider provider; Sink sink;
guard(false,&provider,&sink); assert(sink.count==1&&later==0);
provider.o.discard_frame_when_cryptor_not_ready=true;
guard(false,&provider,&sink); assert(sink.count==1&&later==0);
guard(true,&provider,&sink); assert(sink.count==1&&later==1);
for(size_t n=1;n<31;++n){bounds(MediaType::kAudioFrame,Algorithm::kAesGcm,std::vector<uint8_t>(n));assert(parsed==0);}
bounds(MediaType::kAudioFrame,Algorithm::kAesGcm,std::vector<uint8_t>(31));assert(parsed==1);
bounds(MediaType::kAudioFrame,Algorithm::kAesCbc,std::vector<uint8_t>(100));assert(parsed==1);
bounds(MediaType::kVideoFrame,Algorithm::kAesGcm,std::vector<uint8_t>(1));assert(parsed==2);
}
'''
with tempfile.TemporaryDirectory() as t:
 p=Path(t);(p/'test.cc').write_text(code)
 subprocess.run(['g++','-std=c++20','-Wall','-Wextra','-Werror',str(p/'test.cc'),'-o',str(p/'check')],check=True)
 subprocess.run([str(p/'check')],check=True)
print('Exact extracted options/disabled-cryptor guards/audio length guard: all 39 assertions passed (not native full build)')
