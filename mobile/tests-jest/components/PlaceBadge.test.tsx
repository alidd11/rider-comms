import * as React from 'react';
import { StyleSheet } from 'react-native';
import { render } from '@testing-library/react-native';
import { PLACE_BADGES, PlaceBadge } from '../../src/components/PlaceBadge';
import { colors, darkColors, lightColors } from '../../src/theme';
import { NavigationNightContext } from '../../src/navigationTone';

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => {
  const { Text } = jest.requireActual('react-native');
  return ({ name, color }: { name: string; color: string }) => (
    <Text testID={`place-badge-icon-${name}`} style={{ color }}>{name}</Text>
  );
});

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const [r, g, b] = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('each kind of place has its own badge colour', async () => {
  const view = await render(<><PlaceBadge kind="home" /><PlaceBadge kind="recent" size={40} /></>);
  const home = StyleSheet.flatten(view.getByTestId('place-badge-home', { includeHiddenElements: true }).props.style);
  expect(home).toMatchObject({ width: 32, height: 32, borderRadius: 16, backgroundColor: PLACE_BADGES.home.color });
  const recent = StyleSheet.flatten(view.getByTestId('place-badge-recent', { includeHiddenElements: true }).props.style);
  expect(recent).toMatchObject({ width: 40, backgroundColor: colors.surfaceRaised });
  expect(new Set(Object.values(PLACE_BADGES).map((badge) => badge.color)).size).toBe(Object.keys(PLACE_BADGES).length);
});

test('recent and generic result badges follow the map night palette', async () => {
  const view = await render(<NavigationNightContext.Provider value={true}>
    <PlaceBadge kind="recent" /><PlaceBadge kind="pin" /><PlaceBadge kind="bikeShop" />
  </NavigationNightContext.Provider>);
  expect(StyleSheet.flatten(view.getByTestId('place-badge-recent', { includeHiddenElements: true }).props.style).backgroundColor).toBe(darkColors.surfaceRaised);
  expect(StyleSheet.flatten(view.getByTestId('place-badge-pin', { includeHiddenElements: true }).props.style).backgroundColor).toBe(darkColors.accent);
  expect(StyleSheet.flatten(view.getByTestId('place-badge-bikeShop', { includeHiddenElements: true }).props.style).backgroundColor).toBe(PLACE_BADGES.bikeShop.color);
});


test('generic pin icon stays distinguishable on the active map accent', async () => {
  const view = await render(<NavigationNightContext.Provider value={true}><PlaceBadge kind="pin" /></NavigationNightContext.Provider>);
  const badge = StyleSheet.flatten(view.getByTestId('place-badge-pin', { includeHiddenElements: true }).props.style);
  const icon = StyleSheet.flatten(view.getByTestId('place-badge-icon-map-marker', { includeHiddenElements: true }).props.style);
  expect(String(icon.color)).toBe(darkColors.accentText);
  expect(contrast(String(icon.color), String(badge.backgroundColor))).toBeGreaterThanOrEqual(3);
  expect(contrast(lightColors.accentText, lightColors.accent)).toBeGreaterThanOrEqual(3);
});
