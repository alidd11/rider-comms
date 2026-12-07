import { expect, test } from '@playwright/test';
import { RIDER_ID, mockAuthenticatedApi, openTab } from './helpers.js';

for (const initiallyGranted of [false, true]) {
  test(`private ride join leaves voice off with microphone initially ${initiallyGranted ? 'granted' : 'unset'}`, async ({ page }) => {
    const host = 'rider_qa_host';
    const ride = { rideId: 'qa-private-ride', code: 'ABC234', createdBy: host, memberIds: [host, RIDER_ID], shareRideLocation: false };
    let joined = false;
    let voiceCalls = 0;
    let joinCalls = 0;
    await mockAuthenticatedApi(page, 'stationary', ({ request, url }) => {
      if (url.pathname === '/rides/current') return { body: { ride: joined ? ride : null } };
      if (url.pathname === '/rides/join' && request.method() === 'POST') {
        expect(request.postDataJSON()).toEqual({ code: ride.code });
        joined = true;
        joinCalls += 1;
        return { body: { rideId: ride.rideId } };
      }
      if (url.pathname === `/rides/${ride.rideId}`) return { body: ride };
      if (url.pathname === '/voice/token') {
        expect(request.postDataJSON()).toEqual({ target: 'ride', rideId: ride.rideId });
        voiceCalls += 1;
        return { status: 403, body: { error: 'fixture_room_not_provisioned' } };
      }
      return null;
    });
    await page.addInitScript((granted) => {
      window.LivekitClient = {};
      window.ridePermissionFixture = { requests: 0, denied: !granted, stopped: 0 };
      const fixture = window.ridePermissionFixture;
      const query = navigator.permissions.query;
      navigator.permissions.query = function (descriptor) {
        if (descriptor.name === 'microphone') return Promise.resolve({ state: granted ? 'granted' : 'prompt' });
        return query.call(this, descriptor);
      };
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: { getUserMedia: async () => {
          fixture.requests += 1;
          if (fixture.denied) throw new DOMException('Denied synthetic access', 'NotAllowedError');
          return { getTracks: () => [{ stop() { fixture.stopped += 1; } }] };
        } },
      });
    }, initiallyGranted);
    const sample = () => page.evaluate(() => ({ ...window.ridePermissionFixture }));
    await page.goto('/');
    await openTab(page, 'ride');
    await page.locator('#rideCode').fill(ride.code);
    await page.locator('#joinRideForm button[type="submit"]').click();
    await expect(page.locator('#activeRideCode')).toHaveText(ride.code);
    await expect(page.locator('#activeRideLocationConsent')).not.toBeChecked();
    const enable = page.getByRole('button', { name: 'Enable ride voice' });
    await expect(enable).toBeVisible();
    expect(joinCalls).toBe(1);
    expect((await sample()).requests).toBe(0);
    expect(voiceCalls).toBe(0);

    // A denied tap does not leave the ride, opt in or request a room token.
    if (!initiallyGranted) {
      await enable.click();
      await expect(page.getByText(/Microphone access is blocked/)).toBeVisible();
      expect((await sample()).requests).toBe(1);
      expect(voiceCalls).toBe(0);
      await expect(page.locator('#activeRideCode')).toHaveText(ride.code);
      await page.evaluate(() => { window.ridePermissionFixture.denied = false; });
    }
    await enable.click();
    await expect.poll(() => voiceCalls).toBe(1);
    expect((await sample()).stopped).toBe(1);

    // No voice consent carries over to a restored ride on a new page, even
    // when the OS permission is already granted.
    await page.reload();
    await expect(enable).toBeVisible();
    expect((await sample()).requests).toBe(0);
    expect(voiceCalls).toBe(1);
    expect(joinCalls).toBe(1);
  });
}
