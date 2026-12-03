import React, { useEffect, useRef, useState } from 'react';
import { Linking, Pressable, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from './styles';
import { AccountApiError, SOCIAL_TERMS_URL, SOCIAL_GUIDELINES_URL } from './authClient';
import type { RiderAccountClient } from './authClient';

const PRIVACY_URL = 'https://alidd11.github.io/rider-comms/privacy.html';

function PolicyLink({ label, url, onOpenError }: {
  label: string;
  url: string;
  onOpenError: (label: string, url: string) => void;
}) {
  const [opening, setOpening] = useState(false);
  async function openPolicy() {
    if (opening) return;
    setOpening(true);
    try {
      await Linking.openURL(url);
    } catch {
      // External-browser handoffs can fail on iOS Home Screen, blocked popups
      // and offline devices. Never leave an unhandled rejection or a dead CTA.
      onOpenError(label, url);
    } finally {
      setOpening(false);
    }
  }
  return <Pressable accessibilityRole="link" accessibilityLabel={label}
    accessibilityState={{ disabled: opening }} disabled={opening}
    onPress={() => { void openPolicy(); }}
    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      minHeight: 50, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.border }}>
    <Text style={{ color: C.ink, fontSize: 14, fontWeight: '600' }}>{label}</Text>
    <Ionicons name="open-outline" color={C.muted} size={18}/>
  </Pressable>;
}

export function SettingsHeader({ title, backLabel, onBack }: {
  title: string;
  backLabel: string;
  onBack: () => void;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 26 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={backLabel}
        onPress={onBack} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="chevron-back" size={25} color={C.ink}/>
      </Pressable>
      <Text accessibilityRole="header" style={[s.title, { flex: 1 }]}>{title}</Text>
    </View>

  );
}

const sectionStyle = { backgroundColor: C.panel, borderColor: C.border, borderWidth: 1,
  borderRadius: 16, padding: 16, gap: 8 } as const;

function DiscoveryPrivacy({ client }: { client: RiderAccountClient }) {
  const [privacy, setPrivacy] = useState<{ joined: boolean; discoverable: boolean } | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const alive = useRef(false);
  const pending = useRef(true);
  useEffect(() => {
    let live = true;
    alive.current = true;
    pending.current = true;
    setBusy(true); setError(''); setPrivacy(null);
    void client.socialDiscoveryPrivacy().then(value => {
      if (live) setPrivacy(value);
    }).catch(() => {
      if (live) setError('Could not confirm your search visibility.');
    }).finally(() => {
      if (live) { pending.current = false; setBusy(false); }
    });
    return () => { live = false; alive.current = false; };
  }, [client, retry]);
  async function change() {
    if (!privacy?.joined || pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      const saved = await client.setSocialDiscoveryPrivacy(!privacy.discoverable);
      if (alive.current) setPrivacy(saved);
    } catch {
      // An ambiguous response must not present stale visibility as confirmed.
      if (alive.current) { setPrivacy(null); setError('Your change could not be confirmed. Reload visibility to check.'); }
    } finally {
      if (alive.current) { pending.current = false; setBusy(false); }
    }
  }
  return <View style={sectionStyle}>
    <Text style={s.cardHeading}>Search visibility</Text>
    <Text style={s.small}>Hide your profile from rider search. This does not hide existing posts, remove followers or change friends, messages or profile links.</Text>
    {privacy?.joined ? <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={[s.body, { flex: 1 }]}>Hide me from rider search</Text>
      <Switch accessibilityLabel="Hide me from rider search" value={!privacy.discoverable}
        disabled={busy} onValueChange={() => void change()}
        trackColor={{ false: C.muted, true: C.accent }}/>
    </View> : null}
    {busy ? <Text style={s.small}>Checking search visibility…</Text> : null}
    {privacy && !privacy.joined ? <Text style={s.small}>Your account is not listed in rider search. Verify your email and reopen Social to join.</Text> : null}
    {error ? <><Text accessibilityRole="alert" style={s.small}>{error}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Reload search visibility" onPress={() => setRetry(n => n + 1)} style={s.ghost}>
        <Text style={s.ghostText}>Try again</Text>
      </Pressable></> : null}
  </View>;
}

export function SocialSettings({ username, emailVerified, feedSummary, onOpenFeed, onClose, onClearDrafts, onSignOut, onDeleteAccount, accountClient, discoveryClient }: {
  username: string;
  emailVerified: boolean;
  feedSummary?: string;
  accountClient: RiderAccountClient;
  discoveryClient?: RiderAccountClient;
  onOpenFeed?: () => void;
  onClose: () => void;
  onClearDrafts: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteWork, setDeleteWork] = useState<'delete' | 'proof' | null>(null);
  const [askingPassword, setAskingPassword] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const flight = useRef<typeof deleteWork>(null);
  const intent = useRef<(() => boolean) | null>(null);
  const [deletePhrase, setDeletePhrase] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [failedPolicy, setFailedPolicy] = useState<{ label: string; url: string } | null>(null);
  const unconfirmed = 'Account deletion was not confirmed. Check your connection and try again.';
  useEffect(() => () => { intent.current = null; }, []);

  function resetDeletion(open = false) {
    intent.current = null;
    setConfirmDelete(open);
    setAskingPassword(false);
    setDeletePhrase('');
    setDeletePassword('');
    setDeleteError('');
  }
  function stopDeletion() {
    if (flight.current === 'delete') return false;
    resetDeletion();
    return true;
  }

  async function deleteAccount() {
    if (flight.current || deletePhrase !== 'DELETE' || askingPassword) return;
    const sameSession = accountClient.bindAccountSession();
    if (!sameSession()) return;
    intent.current = sameSession;
    flight.current = 'delete';
    setDeleteWork('delete');
    setDeleteError('');
    try {
      await onDeleteAccount();
    } catch (error) {
      if (intent.current !== sameSession || !sameSession()) return;
      if (error instanceof AccountApiError && error.status === 403 && error.code === 'reauth_required') {
        setAskingPassword(true);
      } else {
        setDeleteError(unconfirmed);
      }
    } finally {
      flight.current = null;
      setDeleteWork(null);
    }
  }

  async function confirmPassword() {
    const sameSession = intent.current;
    if (flight.current || !askingPassword || !sameSession?.() ||
      !deletePassword || deletePassword.length > 128) return;
    const password = deletePassword;
    setDeletePassword('');
    flight.current = 'proof';
    setDeleteWork('proof');
    setDeleteError('');
    try {
      await accountClient.reauthenticate(password);
      // Cancel, navigating away, or a session change invalidates this intent.
      if (intent.current !== sameSession || !sameSession()) return;
      flight.current = 'delete';
      setDeleteWork('delete');
      try {
        await onDeleteAccount();
      } catch {
        if (intent.current !== sameSession || !sameSession()) return;
        // A second challenge or ambiguous response needs a new explicit confirmation.
        resetDeletion(true);
        setDeleteError(unconfirmed);
      }
    } catch (error) {
      if (intent.current !== sameSession || !sameSession()) return;
      setDeleteError(error instanceof AccountApiError && error.status === 401 && error.code === 'invalid_credentials'
        ? 'That password is incorrect. Try again.'
        : 'We couldn’t verify your password. Try again.');
    } finally {
      flight.current = null;
      setDeleteWork(null);
    }
  }
  async function clear() {
    if (clearing) return;
    setClearing(true);
    setNotice('');
    try {
      await onClearDrafts();
      setConfirmClear(false);
      setNotice('Drafts cleared.');
    } catch {
      setNotice('Drafts weren’t cleared. Try again.');
    } finally {
      setClearing(false);
    }
  }

  return <View testID="social-settings" style={{ gap: 22, paddingBottom: 30 }}>
    <SettingsHeader title="Settings & privacy" backLabel="Back to profile" onBack={() => { if (stopDeletion()) onClose(); }}/>

    <View style={sectionStyle}>
      <Text style={s.cardHeading}>Rider Comms account</Text>
      <Text style={s.body}>@{username.replace(/^@/, '')}</Text>
      <Text style={s.small}>
        {emailVerified ? 'Email verified' : 'Email verification needed for messaging'}
      </Text>
      <Text style={s.small}>One account for Rider Comms and Social. Signing out here ends this device’s Social session.</Text>
    </View>

    {onOpenFeed ? <View style={sectionStyle}>
      <Text accessibilityRole="header" style={s.cardHeading}>Content</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Feed preferences"
        onPress={onOpenFeed} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52 }}>
        <Ionicons name="options-outline" size={22} color={C.accent}/>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.body}>Feed preferences</Text>
          <Text style={s.small}>{feedSummary}</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={C.muted}/>
      </Pressable>
    </View> : null}

    {discoveryClient ? <DiscoveryPrivacy client={discoveryClient}/> : null}

    <View style={sectionStyle}>
      <Text style={s.cardHeading}>Privacy on this device</Text>
      <Text style={[s.small, { lineHeight: 19 }]}>
        Draft text and media you save stay on this device and aren’t shared.
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Clear local Social drafts"
        onPress={() => { setConfirmClear(true); setNotice(''); }} style={{
          minHeight: 48, flexDirection: 'row', alignItems: 'center',
          justifyContent: 'space-between', borderBottomWidth: 1, borderColor: C.border,
        }}>
        <Text style={{ color: C.ink, fontSize: 14 }}>Clear local drafts</Text>
        <Ionicons name="trash-outline" color={C.muted} size={19}/>
      </Pressable>
      {confirmClear ? <View testID="confirm-clear-social-drafts" style={{
        borderLeftWidth: 2, borderLeftColor: C.danger, paddingLeft: 12, gap: 12 }}>
        <Text style={[s.body, { lineHeight: 21 }]}>
          Delete your saved text and media drafts from this device? Your posts, account, friends and messages
          won’t be changed.
        </Text>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Keep local drafts"
            onPress={() => setConfirmClear(false)} style={[s.ghost, { flex: 1, minHeight: 44 }]}>
            <Text style={s.ghostText}>Keep drafts</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Confirm clear local drafts"
            accessibilityState={{ disabled: clearing }} disabled={clearing} onPress={() => void clear()}
            style={[s.ghost, { flex: 1, minHeight: 44, opacity: clearing ? 0.6 : 1 }]}>
            <Text style={[s.ghostText, { color: C.danger }]}>
              {clearing ? 'Clearing…' : 'Delete drafts'}
            </Text>
          </Pressable>
        </View>
      </View> : null}
      {notice ? <Text accessibilityRole="alert" style={[s.small,
        { color: notice.includes('cleared') ? C.accent : C.danger }]}>{notice}</Text> : null}
    </View>

    <View style={sectionStyle}>
      <Text style={s.cardHeading}>Help & policies</Text>
      <PolicyLink label="Support" url="https://alidd11.github.io/rider-comms/support.html"
        onOpenError={(label, url) => setFailedPolicy({ label, url })}/>
      <PolicyLink label="Privacy policy" url={PRIVACY_URL}
        onOpenError={(label, url) => setFailedPolicy({ label, url })}/>
      <PolicyLink label="Terms of service" url={SOCIAL_TERMS_URL}
        onOpenError={(label, url) => setFailedPolicy({ label, url })}/>
      <PolicyLink label="Community guidelines" url={SOCIAL_GUIDELINES_URL}
        onOpenError={(label, url) => setFailedPolicy({ label, url })}/>
      {failedPolicy ? <View testID="policy-link-fallback" style={{
        padding: 12, borderRadius: 12, backgroundColor: C.panel,
        borderColor: C.border, borderWidth: 1, gap: 8,
      }}>
        <Text accessibilityRole="alert" style={{ color: C.danger, fontSize: 13, lineHeight: 19 }}>
          Couldn't open {failedPolicy.label}. Select and copy the address below
          to open it manually in your browser.
        </Text>
        <Text selectable accessibilityLabel="Policy website address"
          style={{ color: C.ink, fontSize: 12, lineHeight: 19, flexShrink: 1 }}>
          {failedPolicy.url}
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss policy link error"
          onPress={() => setFailedPolicy(null)} style={{ minHeight: 44,
            alignSelf: 'flex-start', justifyContent: 'center', paddingHorizontal: 6 }}>
          <Text style={{ color: C.accent, fontWeight: '800', fontSize: 13 }}>Dismiss</Text>
        </Pressable>
      </View> : null}
      <Text style={[s.small, { paddingTop: 6, lineHeight: 18 }]}>
        These are the current Rider Comms documents. Social-specific publishing and commercial terms
        must be approved before those features launch.
      </Text>
    </View>

    <View style={sectionStyle}>
      <Text style={s.cardHeading}>Delete your account</Text>
      <Text style={[s.small,{lineHeight:20}]}>
        This deletes your entire Rider Comms account across Rider Comms and Social, not just
        your Social profile. Messages, friendships and other associated data will be deleted
        subject to the retention described in the Privacy Policy. This cannot be undone.
      </Text>
      <Text style={s.small}>
        Deleting your account does not cancel an App Store or Google Play subscription.
        Cancel it in your store subscription settings to avoid future charges.
      </Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Delete Rider Comms account"
        disabled={Boolean(deleteWork)} accessibilityState={{ disabled: Boolean(deleteWork) }}
        onPress={() => { if (!flight.current) resetDeletion(true); }}
        style={{minHeight:48,borderWidth:1,borderColor:C.danger,borderRadius:12,
          alignItems:'center',justifyContent:'center'}}>
        <Text style={{fontSize:14,fontWeight:'800',color:C.danger}}>Delete Rider Comms account</Text>
      </Pressable>
      {confirmDelete ? <View testID="confirm-shared-account-deletion"
        style={{borderWidth:1,borderColor:C.danger,borderRadius:14,padding:14,gap:12}}>
        <Text style={[s.body,{fontWeight:'800',color:C.danger}]}>
          Permanently delete your shared account?
        </Text>
        {askingPassword ? <>
          <Text style={s.small}>Re-enter your Rider Comms password to finish deleting your shared account.</Text>
          <TextInput accessibilityLabel="Current password for account deletion"
            value={deletePassword} onChangeText={setDeletePassword} secureTextEntry maxLength={128}
            autoCapitalize="none" autoCorrect={false} autoComplete="current-password"
            editable={!deleteWork} placeholder="Current password" placeholderTextColor={C.muted} style={s.input}/>
          <View style={{flexDirection:'row',gap:10}}>
            <Pressable accessibilityRole="button" accessibilityLabel="Cancel account deletion"
              accessibilityState={{ disabled: deleteWork === 'delete' }} disabled={deleteWork === 'delete'}
              onPress={() => { stopDeletion(); }} style={[s.ghost,{flex:1,minHeight:48}]}>
              <Text style={s.ghostText}>Cancel</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Confirm password and delete account"
              accessibilityState={{ disabled: Boolean(deleteWork) || !deletePassword }}
              disabled={Boolean(deleteWork) || !deletePassword} onPress={() => void confirmPassword()}
              style={[s.ghost,{flex:1,minHeight:48,borderColor:C.danger,opacity:deleteWork || !deletePassword ? 0.45 : 1}]}>
              <Text style={{color:C.danger,fontSize:13,fontWeight:'800'}}>
                {deleteWork === 'proof' ? 'Checking password…' : deleteWork === 'delete' ? 'Deleting…' : 'Delete forever'}
              </Text>
            </Pressable>
          </View>
        </> : <>
        <Text style={s.small}>
          You will lose access to Rider Comms and Social. Enter DELETE to confirm.
        </Text>
        <TextInput accessibilityLabel="Type DELETE to confirm account deletion"
          value={deletePhrase} onChangeText={setDeletePhrase}
          editable={!Boolean(deleteWork)} autoCapitalize="characters" autoCorrect={false}
          placeholder="Type DELETE" placeholderTextColor={C.muted}
          style={s.input}/>
        <View style={{flexDirection:'row',gap:10}}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel account deletion"
            accessibilityState={{ disabled: Boolean(deleteWork) }} disabled={Boolean(deleteWork)} onPress={() => { stopDeletion(); }}
            style={[s.ghost,{flex:1,minHeight:48}]}>
            <Text style={s.ghostText}>Cancel</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Confirm permanent account deletion"
            accessibilityState={{ disabled: Boolean(deleteWork) || deletePhrase !== 'DELETE' }} disabled={Boolean(deleteWork) || deletePhrase !== 'DELETE'} onPress={()=>void deleteAccount()}
            style={[s.ghost,{flex:1,minHeight:48,borderColor:C.danger,
              opacity:Boolean(deleteWork) || deletePhrase !== 'DELETE'?0.45:1}]}>
            <Text style={{color:C.danger,fontSize:13,fontWeight:'800'}}>
              {Boolean(deleteWork)?'Deleting…':'Delete forever'}
            </Text>
          </Pressable>
        </View>
        </>}
        {deleteError?<Text accessibilityRole="alert" style={{color:C.danger,
          fontSize:13,lineHeight:19}}>{deleteError}</Text>:null}
      </View>:null}
    </View>

    <Pressable accessibilityRole="button" accessibilityLabel="Sign out of Social"
      style={{ borderTopWidth: 1, borderColor: C.border, paddingVertical: 14, minHeight: 48 }}
      onPress={() => { if (stopDeletion()) void onSignOut(); }}>
      <Text style={{ color: C.danger, fontWeight: '800', fontSize: 14 }}>Sign out</Text>
    </Pressable>
  </View>;
}
