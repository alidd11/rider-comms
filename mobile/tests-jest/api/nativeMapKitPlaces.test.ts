import { requireOptionalNativeModule } from 'expo';
import { getNativeMapKitPlaces, resolveSavedApplePlace } from '../../src/api/nativeMapKitPlaces';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));

const nativeModule = jest.mocked(requireOptionalNativeModule);
const location = { lat: 51.5, lon: -0.1, name: 'Home', address: 'London' };

afterEach(() => nativeModule.mockReset());

test('requests the RiderMapKit bridge, and fails safely without the native module', async () => {
  nativeModule.mockReturnValue(null);
  await expect(getNativeMapKitPlaces().searchPlaces('fuel', location)).rejects.toThrow('apple_maps_unavailable');
  await expect(resolveSavedApplePlace('missing')).rejects.toThrow('Apple Maps is unavailable');
  expect(nativeModule).toHaveBeenCalledWith('RiderMapKit');
});

test('loads a saved Apple reference back into a usable place', async () => {
  const savedPlace = jest.fn().mockResolvedValue(location);
  nativeModule.mockReturnValue({ savedPlace });
  await expect(resolveSavedApplePlace('official-id')).resolves.toEqual({ ...location, id: 'apple:official-id', distanceMeters: 0 });
  expect(savedPlace).toHaveBeenCalledWith('official-id');
});

test.each([
  { lat: Number.NaN }, { lat: 91 }, { lon: Number.POSITIVE_INFINITY }, { lon: -181 }, { name: '' }, { name: null },
])('rejects unusable coordinates or names from the bridge: %p', async (invalid) => {
  nativeModule.mockReturnValue({ savedPlace: jest.fn().mockResolvedValue({ ...location, ...invalid }) });
  await expect(resolveSavedApplePlace('bad')).rejects.toThrow('Apple Maps place unavailable');
});
