import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SettingsPageScreen } from '../../src/screens/SettingsScreen';

const mockGoBack = jest.fn();
const mockPopToTop = jest.fn();
const mockSetRouteAvoidance = jest.fn();
const mockMapClient = { getStaffAccess: jest.fn(async () => ({ role: 'rider' })) };
let mockFerries = false;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, popToTop: mockPopToTop }),
}));
jest.mock('../../src/settings/SettingsContext', () => ({
  useSettings: () => ({
    avatarId: 'ember', displayName: 'Ali', handle: '@ali', zoneTier: 'free',
    navigationProvider: 'in_app',
    routeAvoidance: { highways: false, tolls: false, ferries: mockFerries },
    setRouteAvoidance: mockSetRouteAvoidance,
  }),
}));
jest.mock('../../src/screens/ContactSupportButton', () => ({ ContactSupportButton: () => null }));
jest.mock('../../src/screens/AboutPage', () => ({ AboutPage: () => null }));
jest.mock('../../src/screens/PlaceSearchBar', () => ({ PlaceSearchBar: () => null }));
jest.mock('../../src/ride/RideBar', () => ({ RideBar: () => null }));
jest.mock('../../src/auth/AuthContext', () => ({ useAuth: () => ({ riderId: 'test-rider', client: mockMapClient }) }));

test.each([['myProfile', 'Profile'], ['help', 'Help & Support']] as const)(
  'iPhone %s has one back control to the menu', async (page, title) => {
    mockGoBack.mockClear();
    mockPopToTop.mockClear();
    const route = { key: 'menu-detail', name: 'SettingsPage' as const, params: { page } };
    await render(
      <SafeAreaProvider initialMetrics={{
        insets: { top: 47, bottom: 34, left: 0, right: 0 },
        frame: { x: 0, y: 0, width: 320, height: 640 },
      }}>
        <SettingsPageScreen route={route} navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} />
      </SafeAreaProvider>,
    );
    expect(screen.getByRole('header', { name: title })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Close settings' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(mockGoBack).toHaveBeenCalledTimes(1);
    expect(mockPopToTop).not.toHaveBeenCalled();
  },
);

test.each([false, true])('iPhone never offers to enable ferry avoidance (%s)', async (stored) => {
  mockFerries = stored;
  mockSetRouteAvoidance.mockClear();
  const route = { key: 'map-settings', name: 'SettingsPage' as const, params: { page: 'mapNavigation' as const } };
  await render(
    <SafeAreaProvider initialMetrics={{
      insets: { top: 47, bottom: 34, left: 0, right: 0 },
      frame: { x: 0, y: 0, width: 320, height: 640 },
    }}>
      <SettingsPageScreen route={route} navigation={{} as React.ComponentProps<typeof SettingsPageScreen>['navigation']} />
    </SafeAreaProvider>,
  );
  expect(screen.getByText(/Ferry avoidance isn’t supported on iPhone/)).toBeTruthy();
  const toggle = screen.queryByRole('switch', { name: 'Avoid ferries' });
  if (!stored) {
    expect(toggle).toBeNull();
  } else {
    expect(toggle).toBeTruthy();
    await fireEvent(toggle!, 'valueChange', false);
    expect(mockSetRouteAvoidance).toHaveBeenCalledWith({ highways: false, tolls: false, ferries: false });
  }
});
