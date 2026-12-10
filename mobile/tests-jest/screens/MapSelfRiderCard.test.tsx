import * as React from 'react';
import { Button, StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MapSelfRiderCard, useMapSelfRiderCard } from '../../src/screens/MapSelfRiderCard';

test('parked self card opens explicitly, stays up, and offers only profile and dismiss', async () => {
  const onProfile = jest.fn();
  const onHeight = jest.fn();
  function Harness({ available }: { available: boolean }) {
    const card = useMapSelfRiderCard(available);
    return (
      <>
        <Button title="Puck" onPress={card.show ?? jest.fn()} disabled={!card.show} />
        {card.open && <MapSelfRiderCard displayName="Sam" locationLabel="Your live group-ride location"
          top={59} night={false} onHeight={onHeight} onProfile={onProfile} onDismiss={card.dismiss} />}
      </>
    );
  }

  const view = await render(<Harness available />);
  expect(screen.queryByTestId('map-self-rider-card-surface')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: 'Puck' }));
  expect(screen.getByText('Sam')).toBeTruthy();
  expect(StyleSheet.flatten(screen.getByTestId('map-self-rider-card-surface').props.style))
    .toMatchObject({ top: 0, right: 0, left: 0, paddingTop: 59 });
  expect(screen.getByTestId('map-self-rider-card-backdrop', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
  expect(screen.getAllByRole('button')).toHaveLength(3);
  await fireEvent.press(screen.getByRole('button', { name: /View your profile/ }));
  expect(onProfile).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole('button', { name: 'Dismiss rider card' }));
  expect(screen.queryByTestId('map-self-rider-card-surface')).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Puck' }));
  await view.rerender(<Harness available={false} />);
  expect(screen.queryByTestId('map-self-rider-card-surface')).toBeNull();
  await view.rerender(<Harness available />);
  expect(screen.queryByTestId('map-self-rider-card-surface')).toBeNull();
});
