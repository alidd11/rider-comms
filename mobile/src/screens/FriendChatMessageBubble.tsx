import * as React from 'react';
import { Pressable, Text, View } from 'react-native';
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
  onLongPress,
}: {
  message: LocalDirectMessage;
  currentRiderId: string;
  onRetry: (id: string) => void;
  readByPeer: boolean;
  follows?: boolean;
  onLongPress?: (message: LocalDirectMessage) => void;
}): React.JSX.Element {
  const mine = message.fromRiderId === currentRiderId;
  const failed = mine && message.status === 'failed';

  const bubble = (
    <>
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, follows && (mine ? styles.bubbleFollowsMine : styles.bubbleFollowsTheirs), failed && styles.bubbleFailed]}>
        <Text style={[styles.bubbleText, mine && styles.bubbleTextMine]}>{message.text}</Text>
        <Text numberOfLines={1} style={[styles.bubbleTime, mine && styles.bubbleTimeMine]}>{formatTime(message.createdAt)}</Text>
      </View>
      {mine && message.status === 'pending' && <Text style={styles.bubbleStatusCaption}>Sending…</Text>}
      {mine && !message.status && readByPeer && <Text style={styles.bubbleStatusCaption}>Read</Text>}
      {failed && <Text style={styles.bubbleStatusCaptionFailed}>Not sent. Tap to retry.</Text>}
    </>
  );

  return (
    <View style={[styles.bubbleRow, mine ? styles.bubbleRowMine : styles.bubbleRowTheirs, follows && styles.bubbleRowFollows]}>
      {failed ? <Pressable style={styles.bubbleColumn} accessibilityRole="button" accessibilityHint="Retries sending the message." onPress={() => onRetry(message.id)}>{bubble}</Pressable> : (
        <Pressable
          style={styles.bubbleColumn}
          testID="friend-chat-message"
          accessibilityRole="text"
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
