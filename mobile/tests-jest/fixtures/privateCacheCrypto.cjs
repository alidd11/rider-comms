// Jest host-only AES-GCM mock at the exact native module boundary.
module.exports = (() => {
  const native = require('node:crypto');
  const key = (hex) => ({ hex, encoded: async () => hex });
  const sealed = (bytes) => ({ bytes, combined: async () => bytes.toString('base64') });
  return {
    randomUUID: native.randomUUID,
    AESEncryptionKey: { generate: async () => key(native.randomBytes(32).toString('hex')), import: async (hex) => key(hex) },
    AESSealedData: { fromCombined: (encoded) => sealed(Buffer.from(encoded, 'base64')) },
    aesEncryptAsync: async (data, k, options) => {
      const iv = native.randomBytes(12);
      const c = native.createCipheriv('aes-256-gcm', Buffer.from(k.hex, 'hex'), iv);
      c.setAAD(options.additionalData);
      return sealed(Buffer.concat([iv, c.update(data), c.final(), c.getAuthTag()]));
    },
    aesDecryptAsync: async (s, k, options) => {
      const bytes = s.bytes;
      const d = native.createDecipheriv('aes-256-gcm', Buffer.from(k.hex, 'hex'), bytes.subarray(0, 12));
      d.setAAD(options.additionalData); d.setAuthTag(bytes.subarray(-16));
      return Buffer.concat([d.update(bytes.subarray(12, -16)), d.final()]);
    },
  };
})();
