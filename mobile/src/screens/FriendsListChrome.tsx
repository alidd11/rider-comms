import * as React from 'react';
import { Platform, Pressable, RefreshControl, ScrollView, TextInput, View, type ScrollViewInstance } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { colors } from '../theme';
import { ScreenHeaderAction } from '../components/ScreenHeader';
import { styles } from './FriendsScreen.styles';

export function FriendsSearchTools({ query, onChangeQuery, addOpen, onToggleAdd }: {
  query: string;
  onChangeQuery: (query: string) => void;
  addOpen: boolean;
  onToggleAdd: () => void;
}): React.JSX.Element {
  return (
    <View style={styles.friendSearchGroup} testID="friends-search-tools">
      <View style={styles.friendSearchRow}>
        <Ionicons name="search" size={19} color={colors.textMuted} />
        <TextInput
          style={styles.friendSearchInput}
          accessibilityLabel="Search friends"
          value={query}
          onChangeText={onChangeQuery}
          placeholder="Search friends"
          placeholderTextColor={colors.textMuted}
          autoCapitalize="none"
          autoCorrect={false}
        />
        {query ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChangeQuery('')} hitSlop={8}>
            <Ionicons name="close-circle" size={19} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.friendAddControl}>
        <ScreenHeaderAction open={addOpen} onPress={onToggleAdd}
          label={Platform.OS === 'ios' ? 'Add Rider' : 'Add friend'}
          closeLabel={Platform.OS === 'ios' ? 'Close Add Rider' : 'Close add friend'} icon={Platform.OS === 'ios' ? 'add' : 'person-add-outline'} />
      </View>
    </View>
  );
}

export function FriendsListScroll({ scrollRef, loading, onRefresh, children }: React.PropsWithChildren<{
  scrollRef?: { current: ScrollViewInstance | null };
  loading: boolean;
  onRefresh: () => void;
}>): React.JSX.Element {
  const [viewportHeight, setViewportHeight] = React.useState(0);
  const [contentHeight, setContentHeight] = React.useState(0);
  const needsScroll = viewportHeight > 0 && contentHeight > viewportHeight + 1;
  return (
    <ScrollView
      testID="friends-list-scroll"
      ref={scrollRef}
      style={styles.listViewport}
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      onContentSizeChange={(_width, height) => setContentHeight(height)}
      scrollEnabled={needsScroll}
      alwaysBounceVertical={false}
      alwaysBounceHorizontal={false}
      overScrollMode="auto"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
      refreshControl={<RefreshControl enabled={needsScroll} refreshing={needsScroll && loading} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      {children}
    </ScrollView>
  );
}
