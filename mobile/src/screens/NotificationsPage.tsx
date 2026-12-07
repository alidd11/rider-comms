import * as React from 'react';
import { Alert, Linking } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSettings } from '../settings/SettingsContext';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { SettingsGroup, SwitchRow } from './SettingsListUi';
import { disablePush, enablePush, pushPermission, watchPushDeviceStatus, PushNotConfiguredError, type PushPermission } from '../notifications/pushNotifications';

/** Notifications: this phone on or off, then which kinds (PWA: the same
 * page, with Web Push). */
export function NotificationsPage(): React.JSX.Element {
  const { notifyInvites, notifyChat, notifyUpdates, setNotifyInvites, setNotifyChat, setNotifyUpdates } = useSettings();
  const { client, riderId } = useAuth();
  const [deviceOn, setDeviceOn] = React.useState(false);
  const [permission, setPermission] = React.useState<PushPermission>('undetermined');
  const changingDevice = React.useRef(false);
  const [deviceChange, setDeviceChange] = React.useState<boolean | null>(null);
  const deviceStatus = React.useRef<ReturnType<typeof watchPushDeviceStatus> | null>(null);
  useFocusEffect(React.useCallback(() => {
    const watcher = watchPushDeviceStatus(riderId, ({ on, permission: status }) => {
      if (changingDevice.current) return;
      setDeviceOn(on);
      setPermission(status);
    });
    deviceStatus.current = watcher;
    return () => {
      watcher.stop();
      if (deviceStatus.current === watcher) deviceStatus.current = null;
    };
  }, [riderId]));

  async function changeDevice(next: boolean) {
    if (changingDevice.current) return;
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
            { text: 'Open Settings', onPress: () => void Linking.openSettings() },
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

  const note = deviceChange !== null
    ? (deviceChange ? 'Turning on notifications…' : 'Turning off notifications…')
    : permission === 'denied'
    ? 'Notifications are blocked for Rider Comms. Allow them in your phone’s Settings, then try again.'
    : 'Get told about friend requests and messages, even when Rider Comms is closed.';
  return (
    <>
      <SettingsGroup note={note}>
        <SwitchRow first title="Notifications on this device" value={deviceOn} disabled={deviceChange !== null} busy={deviceChange !== null} onValueChange={(next) => { void changeDevice(next); }} />
      </SettingsGroup>
      <SettingsGroup title="Notify me about" note="These apply on every device where notifications are on. Updates are occasional news from the Rider Comms team.">
        <SwitchRow first title="Friend requests" value={notifyInvites} onValueChange={setNotifyInvites} />
        <SwitchRow title="Messages" value={notifyChat} onValueChange={setNotifyChat} />
        <SwitchRow title="Rider Comms updates" value={notifyUpdates} onValueChange={setNotifyUpdates} />
      </SettingsGroup>
    </>
  );
}
