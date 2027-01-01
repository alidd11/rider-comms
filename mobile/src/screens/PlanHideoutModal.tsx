import { userFacingError } from '../errors/userFacingError';
import * as React from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, Text, TextInput, View, Animated } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import MapView, { Marker } from 'react-native-maps';
import type { MapPressEvent } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, spacing, pressedFeedback } from '../theme';
import { styles } from './FriendChatScreen.styles';
import { sheetChrome } from '../components/menuChrome';
import { SHEET_GRAB_ZONE, useDragToDismiss } from '../components/useDragToDismiss';

/** Share only a point chosen by the rider, after their explicit confirmation. */
export function PlanHideoutModal({
  visible,
  onClose,
  onCreate,
}: {
  visible: boolean;
  onClose: () => void;
  onCreate: (name: string, lat: number, lon: number) => Promise<void>;
}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const [name, setName] = React.useState('');
  const [pin, setPin] = React.useState<{ latitude: number; longitude: number } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [locating, setLocating] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const mapRef = React.useRef<MapView | null>(null);

  const visit = React.useRef<object | null>(null);
  const choice = React.useRef(0);
  const savingVisit = React.useRef<object | null>(null);
  const locatingVisit = React.useRef<object | null>(null);
  const canSubmit = name.trim().length > 0 && pin !== null && !saving;
  const close = React.useCallback(() => {
    visit.current = null;
    onClose();
  }, [onClose]);
  const sheetDrag = useDragToDismiss(close);

  const centre = React.useCallback((point: { latitude: number; longitude: number }) => {
    mapRef.current?.animateToRegion({ ...point, latitudeDelta: 0.02, longitudeDelta: 0.02 }, 250);
  }, []);

  React.useLayoutEffect(() => {
    if (!visible) return undefined;
    const opened = {};
    visit.current = opened;
    setName('');
    setPin(null);
    setSaving(false);
    setLocating(false);
    setError(null);
    const initialChoice = choice.current;
    const canCentre = () => visit.current === opened && choice.current === initialChoice;
    const centreFromCache = async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted || !canCentre()) return;
        const cached = await Location.getLastKnownPositionAsync();
        // Convenient camera centring only. No marker or shareable point.
        if (cached && canCentre()) centre({ latitude: cached.coords.latitude, longitude: cached.coords.longitude });
      } catch {
        // A camera hint must not interrupt manual selection.
      }
    };
    void centreFromCache();
    return () => { visit.current = null; };
  }, [centre, visible]);

  const choosePin = (point: { latitude: number; longitude: number }) => {
    if (!visit.current || savingVisit.current === visit.current) return;
    choice.current += 1;
    locatingVisit.current = null;
    setLocating(false);
    setPin(point);
    setError(null);
  };

  const locateRider = async () => {
    const opened = visit.current;
    if (!opened || locatingVisit.current === opened || savingVisit.current === opened) return;
    locatingVisit.current = opened;
    const thisChoice = ++choice.current;
    const current = () => visit.current === opened && choice.current === thisChoice;
    setLocating(true);
    setError(null);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!current()) return;
      if (!permission.granted) {
        setError('Allow location access in Settings, or tap the map to choose a spot.');
        return;
      }
      const fix = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      if (!current()) return;
      const next = { latitude: fix.coords.latitude, longitude: fix.coords.longitude };
      setPin(next);
      centre(next);
    } catch {
      if (current()) setError('Couldn’t find your location. Tap the map to choose a spot.');
    } finally {
      if (current()) {
        locatingVisit.current = null;
        setLocating(false);
      }
    }
  };

  const handleCreate = async () => {
    const opened = visit.current;
    if (!opened || !pin || !name.trim() || savingVisit.current === opened) return;
    savingVisit.current = opened;
    choice.current += 1;
    locatingVisit.current = null;
    setLocating(false);
    setSaving(true);
    setError(null);
    try {
      await onCreate(name.trim(), pin.latitude, pin.longitude);
      if (visit.current === opened) close();
    } catch (err) {
      if (visit.current === opened) setError(userFacingError(err, 'Couldn’t share that meeting point.'));
    } finally {
      if (savingVisit.current === opened) savingVisit.current = null;
      if (visit.current === opened) setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <Pressable accessible={false} style={[styles.modalBackdrop, Platform.OS === 'ios' && sheetChrome.routineBackdrop]} onPress={close}>
        <Animated.View style={{ transform: [{ translateY: sheetDrag.translateY }] }}>
        <Pressable accessible={false} style={[styles.modalSheet, { paddingBottom: insets.bottom + spacing.md }]} onPress={(e) => e.stopPropagation()}>
          <View {...sheetDrag.panHandlers} style={SHEET_GRAB_ZONE}><View style={styles.modalHandle} /></View>
          <View style={styles.modalHeader}>
            <View style={styles.modalHeaderCopy}>
              <Text style={styles.modalTitle}>Share a meeting point</Text>
              <Text style={styles.modalSubtitle}>Choose a spot to share in this chat. This doesn’t share your live location.</Text>
            </View>
            <Pressable style={({ pressed }) => [styles.modalClose, pressed && pressedFeedback]} onPress={close} accessibilityRole="button" accessibilityLabel="Close meeting point planner">
              <Ionicons name="close" size={20} color={colors.textPrimary} />
            </Pressable>
          </View>

          <TextInput
            style={styles.modalInput}
            accessibilityLabel="Meeting point name"
            placeholder="Name, like Petrol station on the A40"
            placeholderTextColor={colors.textMuted}
            value={name}
            onChangeText={setName}
            editable={!saving}
            maxLength={100}
          />

          <Text style={styles.modalSectionLabel}>Location</Text>
          <View style={styles.pickerMapFrame}>
            <MapView
              ref={mapRef}
              style={styles.pickerMap}
              initialRegion={{ latitude: 54.5, longitude: -3.0, latitudeDelta: 9, longitudeDelta: 9 }}
              onPress={(event: MapPressEvent) => choosePin(event.nativeEvent.coordinate)}
              accessibilityLabel="Map. Tap to choose a meeting point."
            >
              {pin ? <Marker coordinate={pin} draggable={!saving} onDragEnd={(event) => choosePin(event.nativeEvent.coordinate)} /> : null}
            </MapView>
          </View>
          <View style={styles.pickerActions}>
            <Text style={styles.modalCaption}>{pin ? 'Drag the pin or tap the map to move it.' : 'Tap the map to choose a spot.'}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Use my current location"
              onPress={() => void locateRider()}
              accessibilityState={{ busy: locating, disabled: locating || saving }}
              disabled={locating || saving}
              style={({ pressed }) => [styles.pickerLocate, pressed && pressedFeedback]}
            >
              {locating ? <ActivityIndicator color={colors.accentInk} /> : <Ionicons name="locate" size={18} color={colors.accentInk} />}
              <Text style={styles.pickerLocateText}>My location</Text>
            </Pressable>
          </View>

          {error && (
            <View style={styles.modalErrorBox} accessibilityRole="alert" accessibilityLiveRegion="assertive">
              <Ionicons name="alert-circle" size={16} color={colors.danger} />
              <Text style={styles.modalErrorText}>{error}</Text>
            </View>
          )}

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share meeting point"
            accessibilityState={{ busy: saving, disabled: !canSubmit }}
            style={[styles.modalDone, !canSubmit && styles.modalDoneDisabled]}
            onPress={handleCreate}
            disabled={!canSubmit}
          >
            {saving ? (
              <ActivityIndicator color={colors.accentText} />
            ) : (
              <Text style={styles.modalDoneText}>Share meeting point</Text>
            )}
          </Pressable>
        </Pressable>
        </Animated.View>
      </Pressable>
    </Modal>
  );
}
