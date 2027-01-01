import { createAppleAuthorizationFlow } from '../../src/auth/appleAuthorizationFlow';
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

test('Apple authorization flow does not redeem unavailable or malformed native responses', async () => {
  const challengeId = 'a'.repeat(43);
  const nonce = 'b'.repeat(43);
  const deps = {
    available: jest.fn(async () => false),
    issue: jest.fn(async () => ({ challengeId, nonce })),
    authorize: jest.fn(async () => ({ state: challengeId, identityToken: 'fixture-token', authorizationCode: 'fixture-code' })),
    redeem: jest.fn(async () => 'fixture-session'),
  };
  const flow = createAppleAuthorizationFlow(deps);
  expect(await flow.run('login')).toEqual({ status: 'unavailable' });
  expect(deps.issue).not.toHaveBeenCalled();
  deps.available.mockResolvedValue(true);
  deps.issue.mockResolvedValueOnce({ challengeId: '', nonce });
  expect(await flow.run('login')).toEqual({ status: 'invalid-response' });
  expect(deps.authorize).not.toHaveBeenCalled();
  deps.authorize.mockResolvedValueOnce({ state: 'incorrect-state', identityToken: 'fixture-token', authorizationCode: 'fixture-code' });
  expect(await flow.run('login')).toEqual({ status: 'invalid-response' });
  expect(deps.redeem).not.toHaveBeenCalled();
});
