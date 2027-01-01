// Host storage fixture for the encrypted cache, never native Keychain evidence.
const keys = new Map();
module.exports = {
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only',
  getItemAsync: async (key) => keys.get(key) ?? null,
  setItemAsync: async (key, value) => { keys.set(key, value); },
  deleteItemAsync: async (key) => { keys.delete(key); },
  __resetPrivateCacheFixture: () => keys.clear(),
};
