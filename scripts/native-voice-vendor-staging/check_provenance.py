"""Compile exact new type + entry/completion bodies against lightweight fixtures.

Host test only; does not compile actual WebRTC or invoke its cryptography.
"""
from pathlib import Path
import tempfile, subprocess
r = Path(__file__).parent
h = (r/'provenance-patched/api/crypto/frame_crypto_transformer.h').read_text()
s = (r/'provenance-patched/api/crypto/frame_crypto_transformer.cc').read_text()
types = h[h.index('  class StrictAudioLeaseIdentity final {'):h.index('  explicit FrameCryptorTransformer(')]
def body(signature, next_sig):
    return s[s.index(signature):s.index(next_sig, s.index(signature)+len(signature))]
constructor = body('FrameCryptorTransformer::StrictAudioCryptoCompletion::StrictAudioCryptoCompletion(', 'void FrameCryptorTransformer::Transform(')
generic = body('void FrameCryptorTransformer::Transform(', 'void FrameCryptorTransformer::TransformStrictAudio(')
strict = body('void FrameCryptorTransformer::TransformStrictAudio(', 'void FrameCryptorTransformer::QueueTransform(')
emit = body('void FrameCryptorTransformer::EmitStrictAudioCompletion(', 'void FrameCryptorTransformer::onFrameCryptionStateChanged(')
assert s.count('EmitStrictAudioCompletion(') == 3   # definition + 2 AEAD success sites
assert 'frame.GetData()' not in emit and 'frame->SetData' not in emit
encrypt = body('void FrameCryptorTransformer::encryptFrame(', 'void FrameCryptorTransformer::decryptFrame(')
decrypt = body('void FrameCryptorTransformer::decryptFrame(', 'void FrameCryptorTransformer::EmitStrictAudioCompletion(')
assert encrypt.index('== Success) {') < encrypt.index('EmitStrictAudioCompletion(')
assert decrypt.index('if (!decryption_success) {') < decrypt.index('EmitStrictAudioCompletion(')
assert encrypt.count('if (!strict_audio_key_index_) {\n      frame->SetData(data_out);') == 1
assert decrypt.count('if (!strict_audio_key_index_) {\n    frame->SetData(data_out);') == 1
assert 'to_uint8_list' not in s and 'to_hex(' not in s
assert '<< "secret "' not in s and '<< "raw_key "' not in s
assert h.count('if (strict_audio_key_index_) {\n      return;\n    }') == 4 # generic registration ignored
assert 'switch (strict_audio_key_index_ ? strict_audio_direction_' in s
# Real upstream delegate guards unchanged and no opening API.
for d in ['send','receive']:
    st = (r/f'strict-patched/audio/channel_{d}_frame_transformer_delegate.cc').read_text()
    assert st.count('if (strict_audio_quarantine_) {') == 4
    assert 'StrictAudioCryptoCompletion' not in st
code = '''
#include <memory>
#include <optional>
#include <vector>
#include <utility>
#include <cassert>
#include <cstdint>
#include <type_traits>
#include <span>
namespace webrtc {
template<class T> using scoped_refptr=std::shared_ptr<T>;
template<class T> using ArrayView=std::span<T>;
class RefCountInterface {public: virtual ~RefCountInterface()=default;};
class TransformableFrameInterface {
 public:
 enum class Direction {kSender,kReceiver,kUnknown};
 explicit TransformableFrameInterface(Direction d):d_(d){}
 Direction GetDirection() const { return d_; }
 private: Direction d_;
};
using Direction=TransformableFrameInterface::Direction;
class FrameCryptorTransformer {
public:
'''+types+'''
 FrameCryptorTransformer(bool strict, scoped_refptr<StrictAudioCompletionSink> sink, Direction direction)
 :strict_audio_sink_(std::move(sink)),strict_audio_direction_(direction) {
   if(strict) strict_audio_key_index_=7;
   if(strict && strict_audio_sink_ && direction!=Direction::kUnknown)
      strict_audio_lease_=StrictAudioLease(new StrictAudioLeaseIdentity());
 }
 StrictAudioLease lease() const { return strict_audio_lease_; }
 void Transform(std::unique_ptr<TransformableFrameInterface> frame);
 void TransformStrictAudio(const StrictAudioLease& lease,
    std::unique_ptr<TransformableFrameInterface> frame);
 bool enabled() const { return enabled_; }
 bool enabled_=true;
 int queued=0;
 // Test-only bridge to the private actual implementation. Production can
 // invoke only after a genuine vendor AEAD success, verified by anchors.
 void TestSuccess(Direction direction, ArrayView<const uint8_t> data) {
   EmitStrictAudioCompletion(direction,data);
 }
private:
 void QueueTransform(std::unique_ptr<TransformableFrameInterface> frame){assert(frame);++queued;}
 void EmitStrictAudioCompletion(Direction direction, ArrayView<const uint8_t> authenticated_output);
 std::optional<uint8_t> strict_audio_key_index_;
 scoped_refptr<StrictAudioCompletionSink> strict_audio_sink_;
 Direction strict_audio_direction_;
 StrictAudioLease strict_audio_lease_;
};
'''+constructor+generic+strict+emit+'''
using C=FrameCryptorTransformer::StrictAudioCryptoCompletion;
using L=FrameCryptorTransformer::StrictAudioLease;
static_assert(!std::is_default_constructible_v<C>);
static_assert(!std::is_copy_constructible_v<C>);
static_assert(!std::is_move_constructible_v<C>);
static_assert(!std::is_default_constructible_v<FrameCryptorTransformer::StrictAudioLeaseIdentity>);
static_assert(!std::is_constructible_v<C,L,Direction,uint8_t,std::vector<uint8_t>>);
struct Sink:FrameCryptorTransformer::StrictAudioCompletionSink {
 std::unique_ptr<const C> last;
 void OnStrictAudioCryptoCompletion(std::unique_ptr<const C> c) override{last=std::move(c);}
};
}
int main(){
 using namespace webrtc;
 auto sink=std::make_shared<Sink>();
 FrameCryptorTransformer a(true,sink,Direction::kSender), b(true,sink,Direction::kReceiver);
 FrameCryptorTransformer no_sink(true,nullptr,Direction::kSender), ordinary(false,sink,Direction::kSender);
 auto frame=[](Direction d){return std::make_unique<TransformableFrameInterface>(d);};
 assert(a.lease() && b.lease()); assert(a.lease()!=b.lease());
 assert(!no_sink.lease() && !ordinary.lease());
 a.Transform(frame(Direction::kSender)); assert(a.queued==0);
 a.TransformStrictAudio(b.lease(), frame(Direction::kSender)); assert(a.queued==0);
 a.TransformStrictAudio(nullptr, frame(Direction::kSender)); assert(a.queued==0);
 a.TransformStrictAudio(a.lease(),nullptr); assert(a.queued==0);
 a.TransformStrictAudio(a.lease(), frame(Direction::kReceiver)); assert(a.queued==0);
 a.TransformStrictAudio(a.lease(), frame(Direction::kSender)); assert(a.queued==1);
 ordinary.Transform(frame(Direction::kSender)); assert(ordinary.queued==1);
 std::vector<uint8_t> bytes={1,2,3};
 a.enabled_=false; a.TestSuccess(Direction::kSender,bytes); assert(!sink->last);
 a.enabled_=true; a.TestSuccess(Direction::kReceiver,bytes); assert(!sink->last);
 no_sink.TestSuccess(Direction::kSender,bytes); assert(!sink->last);
 ordinary.TestSuccess(Direction::kSender,bytes); assert(!sink->last);
 a.TestSuccess(Direction::kSender,bytes); assert(sink->last);
 assert(sink->last->lease()==a.lease()); assert(sink->last->direction()==Direction::kSender);
 assert(sink->last->key_index()==7); assert(sink->last->payload()==bytes);
 bytes[0]=255; assert(sink->last->payload()[0]==1);
}
'''
with tempfile.TemporaryDirectory() as d:
    p=Path(d); (p/'test.cc').write_text(code)
    subprocess.run(['g++','-std=c++20','-Wall','-Wextra','-Werror',str(p/'test.cc'),'-o',str(p/'test')],check=True)
    subprocess.run([str(p/'test')],check=True)
print('Exact opaque types, generic and strict entry, and typed completion compiled against fixtures; 5 compile-time and 19 runtime assertions passed; actual native AEAD and consumer remain unproved.')
