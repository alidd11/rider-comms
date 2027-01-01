import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const notificationSource = await readFile(new URL('../src/screens/NotificationsPage.tsx', import.meta.url), 'utf8');
const settingsScreenSource = await readFile(new URL('../src/screens/SettingsScreen.tsx', import.meta.url), 'utf8')
  + await readFile(new URL('../src/screens/SettingsScreen.styles.ts', import.meta.url), 'utf8')
  + await readFile(new URL('../src/screens/SettingsListUi.tsx', import.meta.url), 'utf8');

const settingsSource = settingsScreenSource.replace('/** Privacy: Nearby visibility', () => notificationSource + '\n/** Privacy: Nearby visibility');
assert.match(settingsScreenSource, /page === 'notifications' \? <><NotificationsPage \/><MemberInboxOffersSettings \/><\/> : null/);

describe('Settings mockup contract', () => {
  it('has a root of categories, each opening its own page', () => {
    const root = settingsSource.slice(settingsSource.indexOf('export function SettingsScreen()'), settingsSource.indexOf('function GeneralPage('));
    const categories = ['title="General"', 'title="Map & navigation"', 'title="Voice and sound"', 'title="Notifications"', 'title="Riding"', 'title="Vehicle details"', 'title="Account"', 'title="Account and login"', 'title="Privacy"', 'title="Store"', 'title="Help & Support"'];
    let cursor = -1;
    for (const label of categories) {
      const next = root.indexOf(label, cursor + 1);
      assert.ok(next > cursor, `Expected ${label} after the previous Settings category`);
      cursor = next;
    }
    assert.equal((root.match(/<CategoryRow /g) ?? []).length, 9);
    // The root shows the current choice where there is one.
    assert.match(root, /title="Vehicle details" value=\{riderVehicleSummary\(riderVehicle, Platform\.OS\)\} spokenValue=\{riderVehicleLabel\(riderVehicle, Platform\.OS\)\}/);
    assert.match(root, /title="Store" value=\{PLAN_INFO\[zoneTier\]\.name\} onPress=\{\(\) => navigation\.push\('Billing'\)\}/);
    // The version is on the About page, not under the list.
    assert.doesNotMatch(root, /Version \{appVersion\}/);
    // The approved native Settings page order.
    const pages = settingsSource.slice(settingsSource.indexOf('function GeneralPage('), settingsSource.indexOf('const VISIBILITY_LABELS'));
    const rows = ['title="Distance units"', 'title="Navigation app"', 'title="Route options"', 'title="Avoid motorways"', 'title="Avoid tolls"', 'title="Avoid ferries"', 'title="Spoken directions"', 'title={group}', 'title="Notifications on this device"', 'title="Friend requests"', 'title="Messages"', 'title="Rider Comms updates"',
      'title="Nearby rider visibility"', 'title="Blocked riders"', 'title="Login info"', 'title="Email"', 'title="Signed-in devices"',
      'title="Account data"', 'title="Download my data"', 'title="This device"', "title={signingOut ? 'Signing out…' : 'Sign out'}", 'title="Advanced"', 'title="Reset settings"', 'title="Delete account"'];
    cursor = -1;
    for (const label of rows) {
      const next = pages.indexOf(label, cursor + 1);
      assert.ok(next > cursor, `Expected ${label} after the previous Settings row`);
      cursor = next;
    }
    // Native Settings keeps the current Avoid tolls toggle visible while the
    // future tolls page is feature-gated. The draft also has a hidden copy.
    assert.equal((pages.match(/<SwitchRow /g) ?? []).length, 11);
    assert.ok(pages.includes('disabled={!tollExemptionsLoaded}'),
      'Toll exemption controls must remain disabled until saved preferences finish loading');
    assert.ok(pages.includes('!TOLLS_EXEMPTIONS_RELEASED ? <SwitchRow title="Avoid tolls"'),
      'The original toll avoidance switch must remain available while the new page is gated');
    assert.match(pages, /RIDER_VEHICLE_GROUPS\.map[\s\S]*RIDER_VEHICLE_OPTIONS\.filter[\s\S]*<CheckRow /);
    assert.match(pages, /<SegmentedRow first title="Distance units"/);
    assert.match(pages, /title="Navigation app" value=\{navigationAppLabel\}/);
    assert.match(pages, /title="Email" value=\{emailVerified \? 'Verified' : 'Not verified'\}/);
    // Removing the old lock must not remove account deletion confirmation.
    assert.doesNotMatch(settingsSource, /Ride Safe|RideSafePage/);
    assert.match(pages, /function confirmDeleteAccount[\s\S]*Delete account\?/);
    assert.match(pages, /title="Delete account" danger chevron=\{false\}/);
  assert.match(pages, /Account deletion is permanent\. See the Privacy Policy for details on what may be retained\./);
  assert.doesNotMatch(pages, /permanently removes it and its data straight away/);
    // Back follows the stack; the iPhone only offers Close for a distinct
    // Settings shortcut (the stack permutations are covered in Jest).
    assert.match(settingsSource, /const fromMenu = MENU_PAGES\.has\(page\)/);
    assert.match(settingsSource, /navigation\.popTo\('Settings'\)/);
    assert.match(settingsSource, /onBack=\{\(\) => navigation\.goBack\(\)\} onClose=\{close\}/);
    for (const old of ['Communication', 'Units & Preferences', 'accountHub', 'unitsPreferences']) {
      assert.ok(!settingsSource.includes(old), `Old Settings category still present: ${old}`);
    }
  });

  it('documents the complete account deletion path in Help & Support', () => {
    assert.match(settingsScreenSource, /\['How do I delete my account\?', 'Menu → Settings → Account and login → Advanced → Delete account\./);
  });

  it('keeps settings rows compact and consistent', () => {
    // The profile lives behind View profile in the menu, not on the root.
    assert.ok(!settingsSource.includes('profileCard'));
    // Help & Support opens from the root as well as the menu.
    assert.ok(settingsSource.includes("openPage('help')"));
    assert.match(settingsSource, /paddingBottom: insets\.bottom \+ spacing\.md/);
    assert.match(settingsSource, /scroll: \{[^\n]*paddingHorizontal: spacing\.md/);
    assert.match(settingsSource, /settingsGroup: \{[^\n]*backgroundColor: colors\.surfaceRaised/);
    // View Profile is read-only; editing has a separate Account settings row.
    const view = settingsSource.slice(settingsSource.indexOf('function MyProfilePage()'), settingsSource.indexOf('function EditProfilePage()'));
    const account = settingsSource.slice(settingsSource.indexOf('function AccountPage()'), settingsSource.indexOf('const VISIBILITY_LABELS'));
    assert.match(view, /<RiderAvatar avatarId=\{avatarId\} size=\{88\} \/>/);
    assert.doesNotMatch(view, /edit-profile-action|>Edit profile<|onPress=/i);
    assert.match(account, /<PlainRow first title="Edit profile" onPress=\{\(\) => navigation\.push\('SettingsPage', \{ page: 'editProfile' \}\)\}/);
    assert.match(settingsSource, /const MENU_PAGES = new Set<SettingsPageKey>\(\['myProfile', 'help'\]\)/);
    assert.match(settingsSource, /<Ionicons name="chevron-forward" size=\{14\} color=\{colors\.textMuted\} \/>/);
    assert.match(settingsSource, /settingsGroup:\s*\{[^\n]*borderRadius:\s*8/);
    assert.match(settingsSource, /settingRow:\s*\{[^\n]*minHeight:\s*48/);
  });

  it('uses shared iPhone card and header styles without changing screen destinations', async () => {
    const menu = await readFile(new URL('../src/screens/MenuScreen.tsx', import.meta.url), 'utf8');
    assert.match(menu, /menuChrome\.headerControl/);
    assert.match(menu, /menuChrome\.card, styles\.profile/);
    assert.match(settingsSource, /usesInsetSettings && menuChrome\.headerControl/);
    assert.match(settingsSource, /usesInsetSettings && menuChrome\.insetContent/);
    assert.match(settingsSource, /styles\.settingsGroup, usesInsetSettings && menuChrome\.card/);
  });

  it('opens a page only for choices and lists', () => {
    for (const key of ['general', 'mapNavigation', 'voiceSound', 'vehicle', 'notifications', 'account', 'privacy']) {
      assert.ok(settingsSource.includes(`page === '${key}'`), `Missing Settings page: ${key}`);
      assert.ok(settingsSource.includes(`openPage('${key}')`), `Settings root doesn’t open page: ${key}`);
    }
    // App Information closes Help & Support rather than taking a row on the root.
    assert.ok(settingsSource.includes('<AboutPage title="App Information" />'), 'Help & Support must end with App Information');
    for (const key of ['navigationApp', 'blockedRiders', 'email', 'devices']) {
      assert.ok(settingsSource.includes(`page === '${key}'`), `Missing Settings page: ${key}`);
      assert.ok(settingsSource.includes(`navigation.push('SettingsPage', { page: '${key}' })`), `No row opens page: ${key}`);
    }
    // Every page is the same SettingsPage route, so opening one must push a
    // new screen (navigate() would replace the current page and break Back).
    assert.ok(settingsSource.includes("navigation.push('SettingsPage', { page: 'editProfile' })"));
    assert.ok(!settingsSource.includes("navigation.navigate('SettingsPage'"));
    // View Profile and Help open from the avatar menu; Edit Profile is in Account settings.
    for (const key of ['myProfile', 'editProfile', 'help']) {
      assert.ok(settingsSource.includes(`page === '${key}'`), `Missing menu page: ${key}`);
    }
    assert.ok(!settingsSource.includes('<SettingsSheet'));
    assert.ok(!settingsSource.includes('setActiveSheet('));
    assert.match(settingsSource, /function MyProfilePage\(\)[\s\S]*title="Connected profiles"/);
    const edit = settingsSource.slice(settingsSource.indexOf('function EditProfilePage()'), settingsSource.indexOf('function EmailPage()'));
    assert.match(edit, /title="Profile preview"[\s\S]*<RiderProfileIdentity[\s\S]*accessibilityLabel="Change profile avatar"/);
    assert.match(edit, /title="Profile details"[\s\S]*accessibilityLabel="Rider name"[\s\S]*accessibilityLabel="Rider handle"[\s\S]*title="Connected profiles"/);
    assert.match(settingsSource, /function DevicesPage\(\)[\s\S]*Refresh devices/);
    assert.match(settingsSource, /function EmailPage\(\)[\s\S]*Resend verification email/);
    // No settings for features that don't work yet (App Review 2.1):
    // offline map downloads. Notifications are real now: the page registers
    // this phone and the switches are the server-side preferences.
    assert.ok(!settingsSource.includes('offlineMaps'));
    assert.match(settingsSource, /function NotificationsPage\(\)[\s\S]*enablePush\(client, riderId\)[\s\S]*setNotifyInvites[\s\S]*setNotifyChat/);
    // Help & Support: contact first, then common questions, riding safely,
    // and the legal pages as rows.
    assert.match(settingsSource, /function HelpPage\(\)[\s\S]*Contact support[\s\S]*title="Common questions"[\s\S]*title="Riding safely"[\s\S]*title="Legal"[\s\S]*title="Privacy Policy"[\s\S]*title="Terms of Service"[\s\S]*title="Community Guidelines"/);
    assert.match(settingsSource, /accessibilityState=\{\{ expanded: open \}\}/);
    // Off switches keep a visible track.
    assert.match(settingsSource, /trackColor=\{\{ false: colors\.switchTrackOff/);
  });

  it('gives native notification setup steps without advertising the web app or invite-only social features', () => {
    const answer = settingsSource.split('\n').find((line) => line.includes('I’m not getting notifications'));
    assert.match(answer ?? '', /Notifications on this device.*phone’s settings/);
    assert.doesNotMatch(answer ?? '', /web app|Home Screen/);
    const edit = settingsSource.slice(settingsSource.indexOf('function EditProfilePage()'), settingsSource.indexOf('function EmailPage()'));
    assert.match(edit, /Shown on your Rider Comms profile/);
    assert.doesNotMatch(edit, /Rider Social/);
  });

  it('enforces the agreed profile field limits', () => {
    assert.match(settingsSource, /value=\{nameDraft\}[\s\S]*?maxLength=\{50\}/);
    assert.match(settingsSource, /editable=\{!handleLocked && !formBusy\}[^\n]+value=\{handleLocked \? handle : handleDraft\}[^\n]+maxLength=\{25\}/);
  });

  it('only shows Instagram and TikTok controls for already-linked profiles', () => {
    const view = settingsSource.slice(settingsSource.indexOf('function MyProfilePage()'), settingsSource.indexOf('function EditProfilePage()'));
    const edit = settingsSource.slice(settingsSource.indexOf('function EditProfilePage()'), settingsSource.indexOf('function EmailPage()'));
    for (const page of [view, edit]) {
      assert.match(page, /\{\(instagramUsername \|\| tiktokUsername\) \? \(/);
      assert.doesNotMatch(page, /['"]Add['"]/);
    }
    assert.match(view, /\{instagramUsername \? <InfoRow[^>]*title=\{\x60Instagram/);
    assert.match(view, /\{tiktokUsername \? <InfoRow[^>]*title=\{\x60TikTok/);
    assert.match(edit, /\{instagramUsername \? <SocialField label="Instagram"/);
    assert.match(edit, /\{tiktokUsername \? <SocialField label="TikTok"/);
    assert.match(edit, /instagramUsername && instagramDraft !== null \? normalizeSocialUsername/);
    assert.match(edit, /tiktokUsername && tiktokDraft !== null \? normalizeSocialUsername/);
  });

  it('validates and normalizes profile fields before syncing', () => {
    assert.ok(settingsSource.includes("rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`"));
    // Edit profile saves on Save, not field by field on blur.
    assert.match(settingsSource, /function EditProfilePage\(\)[\s\S]*testID="save-profile"[\s\S]*Save changes/);
    assert.doesNotMatch(settingsSource.slice(settingsSource.indexOf('function EditProfilePage()'), settingsSource.indexOf('function AccountPage()')), /onBlur=/);
    assert.match(settingsSource, /Use 3–24 letters, numbers or underscores for your handle\./);
    assert.ok(settingsSource.includes("draft.trim().replace(/^@/, '')"));
    assert.match(settingsSource, /Use up to 30 letters, numbers, dots or underscores\./);
    assert.match(settingsSource, /accessibilityRole="alert"/);
  });

  it('keeps the root visually quiet like the approved mockup', () => {
    assert.match(settingsSource, /<Ionicons name=\{icon\} size=\{20\} color=\{danger \? colors\.danger : colors\.textPrimary\}/);
    assert.match(settingsSource, /<Ionicons name="chevron-forward" size=\{14\} color=\{colors\.textMuted\}/);
    assert.doesNotMatch(settingsSource, /\{\(saving \|\| profileError\) \? \(/);
    assert.match(settingsSource, /accessibilityLabel="Dismiss settings error"/);
  });

  it('keeps Settings controls accessible', () => {
    assert.match(settingsSource, /accessibilityRole="radio"/);
    assert.match(settingsSource, /accessibilityState=\{\{ selected \}\}/);
    assert.match(settingsSource, /<Switch\s+accessibilityLabel=\{title\}/);
    assert.match(settingsSource, /accessibilityRole="radiogroup"/);
  });

  it('keeps native distance-unit wording consistent', () => {
    assert.ok(settingsSource.includes("name: 'Kilometres'"));
    assert.ok(settingsSource.includes("blurb: 'Use miles and mph.'"));
    assert.ok(settingsSource.includes("blurb: 'Use kilometres and km/h.'"));
  });

  it('doesn’t advertise offline map downloads that don’t exist', () => {
    assert.ok(!settingsSource.includes('Offline Maps'));
  });
});
