import * as Apple from 'expo-apple-authentication';
import { nativeAppleAuthorization } from '../../src/auth/nativeAppleAuthorization.ios';

jest.mock('expo-apple-authentication', () => ({
  AppleAuthenticationScope: { EMAIL: 1 },
  isAvailableAsync: jest.fn(async () => true),
  signInAsync: jest.fn(async () => ({ state: 'fixture-state', identityToken: 'test-token', authorizationCode: 'test-code', email: 'ignored@example.test' })),
}));

test('native authorization forwards the nonce and state, requests email only for signup and returns only proof', async () => {
  expect(await nativeAppleAuthorization.available()).toBe(true);
  const wire = { state: 'fixture-state', nonce: 'fixture-nonce' };
  expect(await nativeAppleAuthorization.authorize({ ...wire, requestEmail: true })).toEqual({
    state: wire.state, identityToken: 'test-token', authorizationCode: 'test-code',
  });
  expect(Apple.signInAsync).toHaveBeenLastCalledWith({ ...wire, requestedScopes: [Apple.AppleAuthenticationScope.EMAIL] });
  await nativeAppleAuthorization.authorize({ ...wire, requestEmail: false });
  expect(Apple.signInAsync).toHaveBeenLastCalledWith({ ...wire, requestedScopes: [] });
});
