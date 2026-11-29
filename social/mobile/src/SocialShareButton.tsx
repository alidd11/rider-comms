import React, { useState } from 'react';
import { Platform, Pressable, Share, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { socialLink } from './socialLinks';
import type { SocialDestination } from './socialLinks';
import { C, s } from './styles';

export function SocialShareButton({ destination, label, reel = false, buttonText }: {
  destination: SocialDestination; label: string; reel?: boolean; buttonText?: string;
}) {
  const [fallback, setFallback] = useState('');
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  async function share() {
    if (pending) return;
    setPending(true);
    setFallback('');
    setCopied(false);
    const url = socialLink(destination, Platform.OS === 'web' ? window.location.origin : undefined);
    try {
      if (Platform.OS === 'web' && !navigator.share) {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        } else setFallback(url);
      } else await Share.share({ message: url, url });
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) setFallback(url);
    } finally { setPending(false); }
  }
  return <View style={buttonText ? { flex: 1, alignSelf: 'stretch', justifyContent: 'center' } : { alignItems: reel ? 'center' : 'flex-start' }}>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={pending} onPress={() => void share()}
      style={{ minWidth: 44, minHeight: buttonText ? 45 : 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8,
        ...(buttonText ? { backgroundColor: C.card, borderRadius: 12 } : {}) }}>
      {buttonText ? <Text style={{ fontSize: 13, fontWeight: '800', color: C.ink }}>{buttonText}</Text> :
        <Ionicons name="paper-plane-outline" size={reel ? 28 : 23} color={reel ? '#FFFFFF' : C.ink}/>}
    </Pressable>
    {copied ? <Text accessibilityRole="status" style={{ color: reel ? '#FFFFFF' : C.ink, fontSize: 11 }}>Link copied</Text> : null}
    {fallback ? <Text selectable accessibilityLabel="Share link" style={[s.small, reel && { color: '#FFFFFF', maxWidth: 140 }]}>{fallback}</Text> : null}
  </View>;
}
