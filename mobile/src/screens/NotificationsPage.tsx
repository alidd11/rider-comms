import * as React from 'react';
import { Alert, Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { useFocusEffect } from '@react-navigation/native';
import { useSettings } from '../settings/SettingsContext';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { colors, spacing, type } from '../theme';
import { PlainRow, SettingsGroup, SwitchRow } from './SettingsListUi';
import { disablePush, enablePush, pushPermission, watchPushDeviceStatus, PushNotConfiguredError, type PushPermission } from '../notifications/pushNotifications';

/** Notifications: this phone on or off, then which kinds. */
export function NotificationsPage(): React.JSX.Element {
  const { riderId } = useAuth();
  return <NotificationControls key={riderId} />;
}

function NotificationControls(): React.JSX.Element {
  const { notifyInvites, notifyChat, notifyUpdates, setNotifyInvites, setNotifyChat, setNotifyUpdates } = useSettings();
  const { client, riderId } = useAuth();
  const [deviceOn, setDeviceOn] = React.useState<boolean | null>(null);
  const [readFailed, setReadFailed] = React.useState(false);
  const [checking, setChecking] = React.useState(true);
  const [phoneSettingsFailed, setPhoneSettingsFailed] = React.useState(false);
  const [permission, setPermission] = React.useState<PushPermission>('undetermined');
  const changingDevice = React.useRef(false);
  const [deviceChange, setDeviceChange] = React.useState<boolean | null>(null);
  const deviceStatus = React.useRef<ReturnType<typeof watchPushDeviceStatus> | null>(null);
  useFocusEffect(React.useCallback(() => {
    setChecking(true);
    const watcher = watchPushDeviceStatus(riderId, ({ on, permission: status }) => {
      if (changingDevice.current) return;
      setDeviceOn(on);
      setPermission(status);
      setReadFailed(false);
      setChecking(false);
    }, () => {
      if (!changingDevice.current) { setReadFailed(true); setChecking(false); }
    });
    deviceStatus.current = watcher;
    return () => {
      watcher.stop();
      if (deviceStatus.current === watcher) deviceStatus.current = null;
    };
  }, [riderId]));

  function openPhoneSettings() {
    setPhoneSettingsFailed(false);
    void Linking.openSettings().catch(() => {
      if (Platform.OS === 'ios') setPhoneSettingsFailed(true);
      else Alert.alert('Couldn’t open Settings', 'Open your phone’s Settings and find Notifications for Rider Comms.');
    });
  }

  async function changeDevice(next: boolean) {
    if (deviceOn === null || checking || changingDevice.current) return;
    changingDevice.current = true;
    setDeviceChange(next);
    try {
      if (next) {
        const ok = await enablePush(client, riderId);
        setDeviceOn(ok);
        if (ok) setPermission('granted');
        else {
          setPermission(await pushPermission());
          Alert.alert('Notifications are off', 'Allow notifications for Rider Comms in your phone’s Settings, then try again.', [
            { text: 'Not now', style: 'cancel' },
            { text: 'Open Settings', onPress: openPhoneSettings },
          ]);
        }
      } else {
        await disablePush(client, riderId, { requireServerAck: true });
        setDeviceOn(false);
      }
    } catch (error) {
      // 409: the server keeps a device with the rider still signed in on it.
      Alert.alert('Couldn’t change notifications', error instanceof PushNotConfiguredError
        ? error.message
        : error instanceof ApiError && error.status === 409
          ? 'These notifications are linked to another Rider Comms account that’s still signed in on this device. Sign out of it, then try again.'
          : 'Check your connection and try again.');
    } finally {
      changingDevice.current = false;
      setDeviceChange(null);
      void deviceStatus.current?.refresh();
    }
  }

  // Phone permission and saved registration don’t prove push delivery.
  const note = deviceChange !== null
    ? (deviceChange ? 'Turning on notifications…' : 'Turning off notifications…')
    : checking
    ? 'Checking notifications on this device…'
    : readFailed
    ? deviceOn === null ? 'Couldn’t check this phone’s notification setting.' : 'Couldn’t check this phone’s notification setting. Last known setting shown.'
    : deviceOn === null
    ? 'Checking notifications on this device…'
    : permission === 'denied'
    ? 'Notifications are blocked for Rider Comms. Allow them in your phone’s Settings, then try again.'
    : deviceOn
    ? 'A local notification registration was found. Delivery hasn’t been verified.'
    : permission === 'undetermined'
    ? 'Phone permission hasn’t been decided. Turn on notifications to request it.'
    : 'Notifications are off on this phone.';
  const permissionStatus = checking || deviceChange === true ? 'Checking…'
    : readFailed ? 'Unknown'
    : deviceOn === null ? 'Checking…'
    : permission === 'granted' ? 'Allowed' : permission === 'denied' ? 'Blocked' : 'Not decided';
  // The existing local watcher reads the saved token only after permission
  // is granted; an OS denial is not proof of an unregistered server token.
  const registrationStatus = checking || deviceChange !== null ? 'Checking…'
    : readFailed ? 'Unknown'
    : deviceOn === null ? 'Checking…'
    : permission !== 'granted' ? 'Not checked' : deviceOn ? 'Saved on this phone' : 'Not saved on this phone';
  return (
    <>
      <SettingsGroup title="This phone" note={note}>
        <View style={styles.statusList} testID="device-notification-status">
          <StatusLine title="Phone permission" value={permissionStatus} />
          <StatusLine title="Registration" value={registrationStatus} />
          <StatusLine title="Push delivery" value="Not verified" />
        </View>
        {deviceOn !== null || checking || !readFailed ? (
          <SwitchRow title="Notifications on this device" value={deviceOn ?? false} disabled={checking || deviceOn === null || deviceChange !== null} busy={checking || deviceOn === null || deviceChange !== null} onValueChange={(next) => { void changeDevice(next); }} />
        ) : null}
        {deviceChange === null && readFailed && !checking ? (
          <PlainRow title="Retry notification check" onPress={() => {
            setChecking(true);
            void deviceStatus.current?.refresh();
          }} />
        ) : null}
        {deviceChange === null && !readFailed && !checking && permission === 'denied' ? (
          <PlainRow title="Open phone settings" onPress={openPhoneSettings} />
        ) : null}
        {phoneSettingsFailed && (
          <RiderStatusBanner tone="error" message="Couldn’t open Settings. Open your phone’s Settings and find Notifications for Rider Comms."
            action={{ text: 'Dismiss', label: 'Dismiss phone settings message', onPress: () => setPhoneSettingsFailed(false) }} />
        )}
      </SettingsGroup>
      <SettingsGroup title="Account push preferences" note="These apply on every device where notifications are on. Updates are occasional news from the Rider Comms team. Inbox offers are managed separately.">
        <SwitchRow first title="Friend requests" value={notifyInvites} onValueChange={setNotifyInvites} />
        <SwitchRow title="Messages" value={notifyChat} onValueChange={setNotifyChat} />
        <SwitchRow title="Rider Comms updates" value={notifyUpdates} onValueChange={setNotifyUpdates} />
      </SettingsGroup>
    </>
  );
}

function StatusLine({ title, value }: { title: string; value: string }) {
  return (
    <View style={styles.statusLine} accessible accessibilityLabel={`${title}, ${value}`}>
      <Text style={styles.statusTitle}>{title}</Text>
      <Text style={styles.statusValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  statusList: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.sm, backgroundColor: colors.surface },
  statusLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.xs },
  statusTitle: { ...type.caption, color: colors.textSecondary, flexShrink: 1 },
  statusValue: { ...type.caption, color: colors.textPrimary, fontWeight: '700', flexShrink: 1 },
});
