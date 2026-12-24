jest.mock('expo-constants', () => ({ expoConfig: { extra: { riderPasskeyRP: 'riders.example.test' } } }));

const challenge = 'a'.repeat(43);

afterEach(() => jest.restoreAllMocks());

test('native passkeys bind the server RP to the signed-config hostname and pass only original proof to the caller', async () => {
  const mockAuthorize = jest.fn();
  // Keep Jest Expo's loader for ExpoFetch and other unrelated modules.
  const expo = jest.requireMock<typeof import('expo-modules-core')>('expo-modules-core');
  const optionalModule = expo.requireOptionalNativeModule;
  jest.spyOn(expo, 'requireOptionalNativeModule').mockImplementation((name) => name === 'RiderPasskeys'
    ? { authorize: mockAuthorize }
    : optionalModule(name));
  const { nativeRiderPasskeys } = jest.requireActual<typeof import('../../src/auth/nativeRiderPasskeys.ios')>(
    '../../src/auth/nativeRiderPasskeys.ios',
  );
  const proof = { id: 'fixture', rawId: 'fixture', response: {} };
  mockAuthorize.mockResolvedValueOnce(proof).mockResolvedValueOnce({ cancelled: true });
  expect(nativeRiderPasskeys.available()).toBe(true);
  expect(await nativeRiderPasskeys.authorize({ rp: { id: 'riders.example.test' }, user: { id: 'user-handle', name: 'rider' }, challenge }, 'register')).toBe(proof);
  expect(mockAuthorize).toHaveBeenLastCalledWith('riders.example.test', challenge, 'user-handle', 'rider');
  expect(await nativeRiderPasskeys.authorize({ rpId: 'riders.example.test', challenge }, 'sign-in')).toBeNull();
  expect(mockAuthorize).toHaveBeenLastCalledWith('riders.example.test', challenge, null, null);
  await expect(nativeRiderPasskeys.authorize({ rpId: 'staff.btslabs.co.uk', challenge }, 'sign-in')).rejects.toThrow();
  await expect(nativeRiderPasskeys.authorize({ rpId: 'riders.example.test', challenge: 'short' }, 'sign-in')).rejects.toThrow();
  await expect(nativeRiderPasskeys.authorize({ rp: { id: 'riders.example.test' }, challenge }, 'register')).rejects.toThrow();
  expect(mockAuthorize).toHaveBeenCalledTimes(2);
});
