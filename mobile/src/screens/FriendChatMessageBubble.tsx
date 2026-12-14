import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
import { RiderAvatar } from '../components/RiderAvatar';
import type { LocalDirectMessage } from '../friends/messageState';
import { styles } from './FriendChatScreen.styles';

function formatTime(ms: number): string {
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function MessageBubble({
  message,
  currentRiderId,
  onRetry,
  readByPeer,
  follows = false,
  senderName,
  senderAvatarId = null,
  onLongPress,
}: {
  message: LocalDirectMessage;
  currentRiderId: string;
  onRetry: (id: string) => void;
  readByPeer: boolean;
  follows?: boolean;
  senderName?: string;
  senderAvatarId?: string | null;
  onLongPress?: (message: LocalDirectMessage) => void;
}): React.JSX.Element {
  const mine = message.fromRiderId === currentRiderId;
  const failed = mine && message.status === 'failed';

  const name = senderName || (mine ? 'You' : 'Rider');
  const time = formatTime(message.createdAt);
  const status = failed ? 'Not sent.' : mine && message.status === 'pending' ? 'Sending.'
    : mine && !message.status && readByPeer ? 'Read.' : '';
  const label = [name, time, message.text, status].filter(Boolean).join(', ');

  const bubble = (
    <>
      {!follows && <View style={styles.messageHeading}>
        <Text style={styles.messageSender}>{name}</Text>
        <Text numberOfLines={1} style={styles.bubbleTime}>{time}</Text>
      </View>}
      <Text style={styles.bubbleText}>{message.text}</Text>
      {mine && message.status === 'pending' && <Text style={styles.bubbleStatusCaption}>Sending…</Text>}
      {mine && !message.status && readByPeer && <Text style={styles.bubbleStatusCaption}>Read</Text>}
      {failed && <Text style={styles.bubbleStatusCaptionFailed}>Not sent. Tap to retry.</Text>}
    </>
  );

  return (
    <View style={[styles.bubbleRow, follows && styles.bubbleRowFollows]}>
      <View style={styles.messageAvatar} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {!follows && <RiderAvatar avatarId={senderAvatarId} size={34} />}
      </View>
      {failed ? <Pressable style={styles.bubbleColumn} accessibilityRole="button" accessibilityLabel={label} accessibilityHint="Retries sending the message." onPress={() => onRetry(message.id)}>{bubble}</Pressable> : (
        <Pressable
          style={styles.bubbleColumn}
          testID="friend-chat-message"
          accessibilityRole="text"
          accessibilityLabel={label}
          accessibilityHint="Long-press for message options."
          accessibilityActions={[{ name: 'longpress', label: 'Message options' }]}
          onAccessibilityAction={({ nativeEvent }) => { if (nativeEvent.actionName === 'longpress') onLongPress?.(message); }}
          onLongPress={() => onLongPress?.(message)}
          delayLongPress={350}
        >{bubble}</Pressable>
      )}
    </View>
  );
}
