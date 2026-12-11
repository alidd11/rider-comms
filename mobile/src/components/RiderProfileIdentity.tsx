import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, type } from '../theme';
import { menuChrome } from './menuChrome';
import { RiderAvatar } from './RiderAvatar';

type Props = {
  avatarId: string;
  displayName: string;
  handle: string;
  bio?: string;
  action?: React.ReactNode;
  testID?: string;
  nameIsHeading?: boolean;
  avatarSize?: number;
};

/** Keep the rider's identity aligned in Profile and its local edit preview. */
export function RiderProfileIdentity({ avatarId, displayName, handle, bio, action, testID, nameIsHeading = true, avatarSize = 60 }: Props): React.JSX.Element {
  return (
    <View style={styles.profile}>
      <View style={styles.row} testID={testID}>
        <RiderAvatar avatarId={avatarId} size={avatarSize} />
        <View style={styles.copy}>
          <Text accessibilityRole={nameIsHeading ? 'header' : undefined} style={styles.name}>{displayName}</Text>
          <Text style={menuChrome.profileHandle}>{handle}</Text>
        </View>
        {action}
      </View>
      {bio ? <Text style={styles.bio}>{bio}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  profile: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  copy: { flex: 1, minWidth: 0, gap: 3 },
  name: { ...type.heading, color: colors.textPrimary },
  bio: { ...type.body, color: colors.textSecondary },
});
