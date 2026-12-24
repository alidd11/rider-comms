import { render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { NearbyRidersIcon } from '../../src/components/NearbyRidersIcon';

test.each(['ios', 'android'] as const)('uses the same decorative waveform on %s', async (os) => {
  const previous = Platform.OS;
  Platform.OS = os;
  try {
    await render(<NearbyRidersIcon size={20} color="#24b8d4" />);
    const glyph = screen.getByTestId('nearby-voice-glyph', { includeHiddenElements: true });
    expect(glyph.props).toMatchObject({
      width: 20, height: 20, stroke: '#24b8d4', fill: 'none',
      accessible: false, accessibilityElementsHidden: true,
    });
    expect(screen.getAllByTestId('nearby-voice-waveform', { includeHiddenElements: true })).toHaveLength(1);
    expect(screen.getByTestId('nearby-voice-waveform', { includeHiddenElements: true }).props.d)
      .toBe('M4 11v2M8 8v8M12 5v14M16 8v8M20 11v2');
  } finally {
    Platform.OS = previous;
  }
});
