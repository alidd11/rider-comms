import * as React from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { RiderStatusBanner } from '../components/RiderStatusBanner';
import { useFocusEffect } from '@react-navigation/native';
import { useSettings } from '../settings/SettingsContext';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { PlainRow, SettingsGroup, SwitchRow } from './SettingsListUi';
import { disablePush, enablePush, pushPermission, watchPushDeviceStatus, PushNotConfiguredError, type PushPermission } from '../notifications/pushNotifications';

/** Notifications: this phone on or off, then which kinds (PWA: the same
 * page, with Web Push). */
export function NotificationsPage(): React.JSX.Element {
  const { notifyInvites, notifyChat, notifyUpdates, setNotifyInvites, setNotifyChat, setNotifyUpdates } = useSettings();
  const { client, riderId } = useAuth();
  const [deviceOn, setDeviceOn] = React.useState<boolean | null>(null);
  const [readFailed, setReadFailed] = React.useState(false);
  const [phoneSettingsFailed, setPhoneSettingsFailed] = React.useState(false);
  const [permission, setPermission] = React.useState<PushPermission>('undetermined');
  const changingDevice = React.useRef(false);
  const [deviceChange, setDeviceChange] = React.useState<boolean | null>(null);
  const deviceStatus = React.useRef<ReturnType<typeof watchPushDeviceStatus> | null>(null);
  useFocusEffect(React.useCallback(() => {
    const watcher = watchPushDeviceStatus(riderId, ({ on, permission: status }) => {
      if (changingDevice.current) return;
      setDeviceOn(on);
      setPermission(status);
      setReadFailed(false);
    }, () => {
      if (!changingDevice.current) setReadFailed(true);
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
    if (deviceOn === null || changingDevice.current) return;
    changingDevice.current = true;
    setDeviceChange(next);
    try {
      if (next) {
        const ok = await enablePush(client, riderId);
        setDeviceOn(ok);
        if (!ok) {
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
      // 409: the server keeps a device with the rider still signed in on it (PWA: wirePushDeviceToggle).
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
    : readFailed
    ? 'Couldn’t check this phone’s notification setting.'
    : deviceOn === null
    ? 'Checking notifications on this device…'
    : permission === 'denied'
    ? 'Notifications are blocked for Rider Comms. Allow them in your phone’s Settings, then try again.'
    : deviceOn
    ? 'This phone was registered for notifications. Delivery hasn’t been verified.'
    : 'Notifications are off on this phone.';
  return (
    <>
      <SettingsGroup note={note}>
        {deviceOn !== null || !readFailed ? (
          <SwitchRow first title="Notifications on this device" value={deviceOn ?? false} disabled={deviceOn === null || deviceChange !== null} busy={deviceOn === null || deviceChange !== null} onValueChange={(next) => { void changeDevice(next); }} />
        ) : null}
        {deviceChange === null && readFailed ? (
          <PlainRow first={deviceOn === null} title="Retry notification check" onPress={() => {
            setReadFailed(false);
            void deviceStatus.current?.refresh();
          }} />
        ) : null}
        {deviceChange === null && !readFailed && permission === 'denied' ? (
          <PlainRow title="Open phone settings" onPress={openPhoneSettings} />
        ) : null}
        {phoneSettingsFailed && (
          <RiderStatusBanner tone="error" message="Couldn’t open Settings. Open your phone’s Settings and find Notifications for Rider Comms."
            action={{ text: 'Dismiss', label: 'Dismiss phone settings message', onPress: () => setPhoneSettingsFailed(false) }} />
        )}
      </SettingsGroup>
      <SettingsGroup title="Notify me about" note="These apply on every device where notifications are on. Updates are occasional news from the Rider Comms team.">
        <SwitchRow first title="Friend requests" value={notifyInvites} onValueChange={setNotifyInvites} />
        <SwitchRow title="Messages" value={notifyChat} onValueChange={setNotifyChat} />
        <SwitchRow title="Rider Comms updates" value={notifyUpdates} onValueChange={setNotifyUpdates} />
      </SettingsGroup>
    </>
  );
}
