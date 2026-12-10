// Part of docs/app.js. 10 of 20: Settings sheets, account, notifications and profile. Edit here, then run `npm run build:pwa-app`.
  // Each Settings option is its own full page with everything for it on the
  // page, not a sheet holding another list of sheets. Every control lives in
  // exactly one place: your public profile (View profile) and editing it are
  // their own pages, the plan is only under "Your plan", and Account is
  // sign-in, devices and data. The older per-topic keys (profile, plans,
  // navigation…) still work: they open the page that now holds them.
  const SETTINGS_PAGES = {
    myProfile: { title: 'Profile', sections: [['', 'profileView']], fullBleed: true },
    editProfile: { title: 'Edit profile', sections: [['', 'profile']], back: 'myProfile' },
    plan: { title: 'Your plan', sections: [['', 'plans']] },
    // The Settings list holds the switches itself; these are the choices
    // and lists it opens.
    // The Settings root lists categories, each its own page.
    general: { title: 'General', sections: [['', 'generalSettings']], fullBleed: true },
    mapNavigation: { title: 'Map & navigation', sections: [['', 'mapNavigationSettings'], ['Saved places', 'savedPlacesSettings']], fullBleed: true },
    tollsExemptions: { title: 'Tolls & exemptions', sections: [['', 'tollsExemptionsSettings']], fullBleed: true, back: 'mapNavigation' },
    voiceSound: { title: 'Voice and sound', sections: [['', 'voiceSoundSettings']], fullBleed: true },
    rideSafe: { title: 'Ride Safe', sections: [['', 'rideSafeSettings']], fullBleed: true },
    vehicle: { title: 'Vehicle details', sections: [['', 'vehicleSettings']], fullBleed: true },
    notifications: { title: 'Notifications', sections: [['', 'notificationDevice'], ['Notify me about', 'notificationKinds']], fullBleed: true },
    account: { title: 'Account and login', sections: [['Login info', 'accountLogin'], ['Advanced', 'accountAdvanced']], fullBleed: true },
    privacy: { title: 'Privacy', sections: [['', 'privacySettings']], fullBleed: true },
    navigationApp: { title: 'Navigation app', sections: [['', 'navigation']], back: 'mapNavigation' },
    distanceUnits: { title: 'Distance units', sections: [['', 'units']], back: 'general' },
    blockedRiders: { title: 'Blocked riders', sections: [['', 'blocked']], back: 'privacy' },
    email: { title: 'Email', sections: [['', 'emailStatus']], back: 'account' },
    devices: { title: 'Signed-in devices', sections: [['', 'sessions']], back: 'account' },
    help: { title: 'Help & Support', sections: [['', 'helpContact'], ['Common questions', 'faq'], ['Riding safely', 'safetyGuidance'], ['Legal', 'legalLinks'], ['App Information', 'aboutCard']] },
  };
  const SETTINGS_PAGE_FOR_SECTION = {
    profile: 'editProfile', profileView: 'myProfile', plans: 'plan',
    navigation: 'navigationApp', units: 'distanceUnits', blocked: 'blockedRiders',
    emailStatus: 'email', sessions: 'devices', legal: 'help', faq: 'help',
  };
  let currentSettingsPage = null;
  // What Ride Safe does while moving, shown on its page (native: the same
  // list on RideSafePage).
  const RIDE_SAFE_SUMMARY = [
    ['Locked while you’re moving', ['Messages and friends', 'Map search and Where to', 'Routes, Settings and the menu', 'Starting a new ride']],
    ['Still works', ['Group ride voice and Nearby Voice', 'Turn-by-turn directions and the map']],
  ];
  // The hazard picker closes itself if nothing is picked (native mirrors).
  const HAZARD_AUTO_CLOSE_SECONDS = 10;
  let hazardAutoCloseTimer;
  // The app version, the same as mobile/app.json (scripts/check-client-parity.mjs checks).
  const APP_VERSION = '1.0.0';
  // What support needs to know about this copy of the app, for the rider to paste.
  async function copyAppDetails() {
    const mode = document.documentElement.classList.contains('pwa-standalone') ? 'Home Screen app' : 'browser';
    const details = `Rider Comms ${APP_VERSION} · Web (${mode})\nRider: ${state.profile.handle}\nDevice: ${navigator.userAgent}`;
    try { await navigator.clipboard.writeText(details); showToast('App details copied.'); } catch { showToast('Couldn’t copy the app details.'); }
  }
  // Help & Support's common questions. The native Help page has the same
  // list (scripts/check-client-parity.mjs keeps them equal).
  const HELP_FAQ = [
    ['Someone is bothering me', 'Report and block them from their profile, a chat, the ride roster, a friend request or the Nearby Voice rider list. Reports are reviewed within 24 hours.'],
  ['I can’t sign in', 'Use Forgot password? on the sign-in screen. We’ll email a reset link to the address on your account.'],
    ['I didn’t get the verification email', 'Check your spam folder, then open Settings → Account and login → Email and send a new one.'],
    ['I’m not getting notifications', 'Open Settings → Notifications and turn on Notifications on this device, then check Rider Comms is allowed to send notifications in your phone’s settings. On iPhone, add the web app to your Home Screen first.'],
    ['Voice isn’t connecting', 'Check that Rider Comms can use your microphone and that you have a data connection. Your map and ride keep working while voice reconnects.'],
    ['I can’t see my location on the map', 'Check that location access is allowed for Rider Comms in your device settings. Then tap Re-centre on the map. If the position is still missing or inaccurate, try again somewhere with a clearer view of the sky.'],
  ['Other riders can’t see my location', 'Location sharing is off until you turn it on. Tap Go live for Nearby, or use the location switch in a group ride. Check that location access is allowed for Rider Comms.'],
      ['How do I delete my account?', 'Settings → Account and login → Delete account. It permanently deletes your account, profile, messages, friendships and rides straight away. Safety reports are kept until closed, then for two years. Moderation decisions are kept for two years. Encrypted backups expire within 30 days.'],
  ];

  // Server-validated admin map beta entry. The standalone map reads no
  // session token, private position, Google route or Place data.
  // A map-only experiment for server-confirmed admins, inside the installed
  // PWA. The live Google map, routing, voice and rider location remain intact
  // behind this dialog and are never copied into the MapLibre document.
  function openEmbeddedMapBeta(trigger) {
    if (document.getElementById('riderMapBetaDialog')) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'riderMapBetaDialog';
    dialog.className = 'rider-map-beta-dialog';
    dialog.setAttribute('aria-label', 'Rider Comms Maps beta preview');
    dialog.innerHTML = `<div class="rider-map-beta-frame-shell">
      <header class="rider-map-beta-header">
        <div><strong>Rider Comms Maps</strong><small>Admin beta · map only · not for navigation</small></div>
        <button type="button" class="rider-map-beta-return">Use classic map</button>
      </header>
      <iframe id="riderMapBetaFrame" title="Rider Comms Maps beta"
        sandbox="allow-scripts" referrerpolicy="no-referrer"
        allow="geolocation 'none'; microphone 'none'; camera 'none'"></iframe>
    </div>`;
    const frame = dialog.querySelector('#riderMapBetaFrame');
    const closeButton = dialog.querySelector('.rider-map-beta-return');
    const close = () => { if (dialog.open) dialog.close(); };
    // This is the topmost native modal. Settings must not treat its Escape
    // as a request to navigate the underlying sheet.
    dialog.addEventListener('keydown', (event) => {
      // In Chromium, reverse-tab from the first button can otherwise move
      // focus to <body> before the frame receives it. Keep it in the dialog.
      if (event.key === 'Tab' && event.shiftKey && document.activeElement === closeButton) {
        event.preventDefault();
        frame.focus();
        return;
      }
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(); // triggers the one-time cleanup + focus restoration
    });
    const onMessage = (event) => {
      if (event.origin === 'null'
          && event.source === frame.contentWindow
          && event.data?.type === 'rider-comms-close-map-beta') close();
    };
    window.addEventListener('message', onMessage);
    closeButton.addEventListener('click', close);
    const tokenAtOpen = session?.token;
    // Across browser tabs the in-memory session may not update promptly.
    // A changed persisted session is sufficient reason to close the beta.
    const onStorage = (event) => {
      if (event.key === SESSION_KEY || event.key === null) close();
    };
    window.addEventListener('storage', onStorage);
    const safetyTimer = window.setInterval(() => {
      if (!tokenAtOpen || session?.token !== tokenAtOpen
          || window.RiderMovementSafety.isLockedForSafety(movementState)) close();
    }, 1000);
    // Reconfirm access during longer test sessions; fail closed if revoked.
    let verifyingRole = false;
    const roleTimer = window.setInterval(() => {
      if (!dialog.open || verifyingRole) return;
      verifyingRole = true;
      void apiFetch('GET', '/admin/me').then((access) => {
        if (access?.role !== 'admin' || session?.token !== tokenAtOpen) close();
      }).catch(close).finally(() => { verifyingRole = false; });
    }, 30000);
    dialog.addEventListener('close', () => {
      window.clearInterval(safetyTimer);
      window.clearInterval(roleTimer);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
      frame.removeAttribute('src'); // stop tile requests on return to classic
      dialog.remove();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    // Fetch nothing from the map preview until the admin explicitly opts in.
    frame.src = './map-beta/';
    closeButton.focus({ preventScroll: true });
  }

  async function revealAdminMapBeta() {
    const entry = $('#mapBetaAdminEntry');
    if (!entry) return;
    entry.hidden = true;
    entry.replaceChildren();
    const tokenAtStart = session?.token;
    if (!tokenAtStart) return;
    try {
      const access = await apiFetch('GET', '/admin/me');
      if (!entry.isConnected || tokenAtStart !== session?.token || access?.role !== 'admin') return;
      // Only construct the privileged settings UI after the server says admin.
      // A hidden section with headings would still enter DOM-based settings
      // tests and could expose a misleading control to assistive technology.
      entry.innerHTML = `<h3 class="settings-page-heading">Admin beta</h3>${settingsRowsMarkup([
        '<button type="button" class="settings-row" id="openMapBetaPreview"><span class="settings-row-label">Rider Comms Maps (beta)</span><span class="settings-row-chevron">' + icon('chevron') + '</span></button>',
      ], 'Experimental map-only preview. Navigation, search and rider locations remain on the classic map.')}`;
      entry.hidden = false;
      entry.querySelector('#openMapBetaPreview')?.addEventListener('click', async (event) => {
        const button = event.currentTarget;
        if (window.RiderMovementSafety.isLockedForSafety(movementState)) {
          showToast('Map beta testing is only available while stationary.');
          return;
        }
        button.disabled = true;
        try {
          const fresh = await apiFetch('GET', '/admin/me');
          if (fresh?.role !== 'admin' || tokenAtStart !== session?.token) {
            entry.hidden = true;
            entry.replaceChildren();
            showToast('Admin access is required to open Rider Comms Maps beta.');
            return;
          }
          openEmbeddedMapBeta(button);
        } catch {
          entry.hidden = true;
          entry.replaceChildren();
          showToast('Couldn’t verify admin access. Try again when connected.');
        } finally {
          if (button.isConnected) button.disabled = false;
        }
      });
    } catch {
      entry.hidden = true;
    }
  }

  function openSheet(type) {
    // A hidden future feature must not be accessible through internal page tokens.
    if (type === 'tollsExemptions' && !TOLLS_EXEMPTIONS_RELEASED) type = 'mapNavigation';
    const templates = {
      blocked: () => ({
        title: 'Blocked riders',
        body: '<div id="blockedRidersList" class="blocked-list" aria-live="polite"><p class="caption">Loading…</p></div>',
        ready: () => void renderBlockedRiders(),
      }),
      safetyGuidance: () => ({
        title: 'Riding safely',
        body: '<div class="safety-guidance"><div><span class="setting-icon"><svg><use href="#i-ride"/></svg></span><span><strong>Set up while stationary</strong><small>Complete profile, route and group controls before moving.</small></span></div><div><span class="setting-icon"><svg><use href="#i-location"/></svg></span><span><strong>Control your location</strong><small>Stop sharing on Nearby or in a group ride at any time.</small></span></div></div>',
      }),
      aboutCard: () => ({
        title: 'About',
        body: `<div class="settings-about-card"><strong>Rider Comms</strong><span>Version ${APP_VERSION} · Web</span><span>Signed in as ${escapeHtml(state.profile.displayName)} (${escapeHtml(state.profile.handle)})</span><button type="button" class="button secondary" id="copyAppDetailsBtn">${icon('copy')}<span>Copy app details</span></button></div><p class="caption">Paste these into your message to support so we can help faster.</p>`,
        ready: () => $('#copyAppDetailsBtn')?.addEventListener('click', () => void copyAppDetails()),
      }),
      helpContact: () => ({
        title: 'Contact support',
        body: `<a class="button primary wide help-contact" href="support.html" target="_blank" rel="noopener">${icon('message')}<span>Contact support</span></a><p class="help-emergency">${icon('info')}<span>In danger or hurt? Call the emergency services first. We can’t send help to you.</span></p><p class="caption help-contact-note">We reply within 2 working days. Safety reports made in the app are reviewed within 24 hours.</p>`,
      }),
      faq: () => ({
        title: 'Common questions',
        body: `<div class="faq-list">${HELP_FAQ.map(([question, answer]) => `<details class="faq-item"><summary><span>${escapeHtml(question)}</span>${icon('chevron')}</summary><p>${escapeHtml(answer)}</p></details>`).join('')}</div>`,
      }),
      legalLinks: () => ({
        title: 'Legal',
        body: `<div class="settings-list help-links"><div class="settings-rows">${[
          ['privacy.html', 'lock', 'Privacy Policy'],
          ['terms.html', 'info', 'Terms of Service'],
          ['guidelines.html', 'friends', 'Community Guidelines'],
        ].map(([href, iconName, label]) => `<a class="settings-row" href="${href}" target="_blank" rel="noopener"><span class="setting-icon">${icon(iconName)}</span><span class="settings-row-label">${label}</span><span class="settings-row-chevron">${icon('chevron')}</span></a>`).join('')}</div></div>`,
      }),
      profileView: () => {
        const plan = PLAN_INFO[planTier(state.profile.zoneTier)];
        const visibilityLabel = { public: 'Everyone', friends: 'Friends only', private: 'Only me' };
        // Connected profiles: who sees each, or Add; tapping opens Edit profile.
        const socialValue = (username, visibility) => username ? `@${username} · ${visibilityLabel[visibility] || 'Friends only'}` : 'Add';
        return {
          title: 'Profile',
          body: `<div class="my-profile-page">
            <section class="my-profile-hero" aria-label="Your rider profile">
              <div class="my-profile-identity">
                <span class="my-profile-avatar">${avatar(state.profile, 'avatar-xl')}</span>
                <div class="my-profile-identity-copy">
                  <strong class="my-profile-name">${escapeHtml(state.profile.displayName)}</strong>
                  <span class="my-profile-handle">${escapeHtml(state.profile.handle)}</span>
                  <span class="my-profile-plan">${escapeHtml(plan.name)} plan</span>
                </div>
              </div>
              ${state.profile.bio ? `<p class="my-profile-bio">${escapeHtml(state.profile.bio)}</p>` : `<p class="my-profile-bio my-profile-bio-empty">Add a bio to introduce yourself to other riders.</p>`}
              <button type="button" class="my-profile-edit-action" data-settings-open="editProfile">${icon('user')}<span>Edit profile</span>${icon('chevron')}</button>
            </section>
            <section class="my-profile-section" aria-label="Connected profiles">
              <h3 class="settings-page-heading">Connected profiles</h3>
              ${settingsRowsMarkup([
                settingsLink('editProfile', 'Instagram', socialValue(state.profile.instagram, state.profile.instagramVisibility)),
                settingsLink('editProfile', 'TikTok', socialValue(state.profile.tiktok, state.profile.tiktokVisibility)),
              ], 'Your connected profiles are shown only to the people you choose.')}
            </section>
          </div>`,
          ready: () => wireSettingsLinks($('#sheetBody')),
        };
      },
      profile: () => ({
        title: 'Edit profile',
        body: `<div class="settings-sheet-section"><span class="settings-sheet-label">Avatar</span><div class="avatar-current-row">${avatar(state.profile, 'avatar-xl')}<button type="button" class="button secondary" id="changeAvatarBtn" aria-expanded="false" aria-controls="avatarPicker">Change avatar</button></div><div id="avatarPicker" hidden>${avatarOptionsMarkup(state.profile.avatarId)}</div></div><div class="settings-sheet-section"><span class="settings-sheet-label">Name</span><div class="form-field"><label for="editName">Display name</label><input id="editName" maxlength="50" value="${escapeHtml(state.profile.displayName)}"></div><div class="form-field"><label for="editHandle">Rider handle</label><input id="editHandle" maxlength="25" value="${escapeHtml(state.profile.handle)}"></div><div class="form-field"><label for="editBio">Bio</label><textarea id="editBio" maxlength="160" rows="3" placeholder="What do you ride?">${escapeHtml(state.profile.bio || '')}</textarea><small class="field-hint">Shown on your profile in Rider Comms and Rider Social.</small></div></div><div class="settings-sheet-section"><span class="settings-sheet-label">Connected profiles</span><div class="form-field"><label for="editInstagram">Instagram</label><input id="editInstagram" maxlength="31" value="${escapeHtml(state.profile.instagram)}" placeholder="Username" autocapitalize="none" autocorrect="off"></div><div class="form-field"><label for="sheetInstagramVisibility">Who can see your Instagram</label><select id="sheetInstagramVisibility"><option value="friends">Friends only</option><option value="public">Everyone</option><option value="private">Only me</option></select></div><div class="form-field"><label for="editTiktok">TikTok</label><input id="editTiktok" maxlength="31" value="${escapeHtml(state.profile.tiktok)}" placeholder="Username" autocapitalize="none" autocorrect="off"></div><div class="form-field"><label for="sheetTiktokVisibility">Who can see your TikTok</label><select id="sheetTiktokVisibility"><option value="friends">Friends only</option><option value="public">Everyone</option><option value="private">Only me</option></select></div></div><p id="profileFormError" class="inline-error" hidden></p><button class="button primary wide" id="saveProfile">Save changes</button>`,
        ready: () => {
          $('#sheetInstagramVisibility').value = state.profile.instagramVisibility;
          $('#sheetTiktokVisibility').value = state.profile.tiktokVisibility;
          $('#saveProfile').addEventListener('click', saveProfile);
          // The avatar grid stays behind a button so Name and Bio are on screen.
          $('#changeAvatarBtn').addEventListener('click', () => setAvatarPickerOpen($('#avatarPicker').hidden));
          document.querySelectorAll('#sheetBody [data-avatar-option]').forEach((button) => {
            button.addEventListener('click', () => void selectProfileAvatar(button.dataset.avatarOption));
          });
          document.querySelectorAll('#sheetBody [data-avatar-family-tab]').forEach((button) => {
            button.addEventListener('click', () => setAvatarPickerFamily(button.dataset.avatarFamilyTab));
          });
        },
      }),
      emailStatus: () => ({
        title: 'Email',
        body: `<div class="settings-note"><strong>${session?.emailVerified ? 'Email verified' : 'Email not verified yet'}</strong><p>${session?.emailVerified ? 'Your email is verified, so Nearby Voice is available.' : 'Nearby Voice needs a verified email. Open the link we emailed you, or send a new one.'}</p></div>${session?.emailVerified ? '' : '<button class="button secondary wide" id="resendVerificationBtn">Resend verification email</button>'}`,
        ready: () => $('#resendVerificationBtn')?.addEventListener('click', () => void resendVerificationEmail()),
      }),
      sessions: () => ({
        title: 'Signed-in devices',
        body: '<div id="sessionList" class="session-list"><p class="caption">Loading signed-in devices…</p></div><button class="button secondary wide" id="refreshSessions">Refresh devices</button><p class="caption">Sign out any device you don’t recognise.</p>',
        ready: () => {
          $('#refreshSessions').addEventListener('click', () => void loadAccountSessions());
          void loadAccountSessions();
        },
      }),
      account: () => ({
        title: 'Account and data',
        body: `<div class="settings-note"><strong>Reset settings</strong><p>Reset your Rider Comms profile and synced preferences to their defaults, and restore Google Maps as the device navigation provider.</p></div><button class="button secondary wide" id="resetSettingsBtn">Reset settings</button><div class="settings-note"><strong>Delete Rider Comms account</strong><p>This permanently deletes your Rider Comms account and associated data, except safety reports and moderation decisions, which are kept for 2 years. This can’t be undone. It doesn’t cancel a Premium subscription bought in the app: cancel that in your App Store or Google Play subscription settings.</p></div><button class="button secondary wide" id="exportAccountBtn">Download my data</button><button class="button danger wide" id="deleteAccountBtn">Delete account</button><p id="deleteAccountError" class="inline-error" hidden></p>`,
        ready: () => {
          $('#resetSettingsBtn').addEventListener('click', () => void resetSettings());
          $('#exportAccountBtn').addEventListener('click', () => void exportCurrentAccount());
          $('#deleteAccountBtn').addEventListener('click', () => void deleteCurrentAccount());
        },
      }),
      plans: () => {
        const currentTier = planTier(state.profile.zoneTier);
        const paid = currentTier !== 'free';
        const expiresAt = state.billing?.expiresAt ? new Date(state.billing.expiresAt) : null;
        const expiryLabel = expiresAt && Number.isFinite(expiresAt.getTime())
          ? `${state.billing?.willRenew ? 'Renews' : 'Ends'} ${expiresAt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
          : '';
        const storeNote = state.billing?.purchasesEnabled
          ? 'Subscriptions are purchased and managed in the native app. Your plan works here when you sign in.'
          : 'Subscriptions are purchased in the native app. This browser shows your current plan and range.';
        return {
          title: 'Your plan',
          body: `<div class="plan-summary"><span>You’re on</span><strong>${escapeHtml(PLAN_INFO[currentTier].name)}</strong><small>${PLAN_INFO[currentTier].radiusMiles} mi Nearby range${expiryLabel ? ` · ${escapeHtml(expiryLabel)}` : ''}</small></div>
            <p class="billing-intro">Plans change how far Nearby reaches and how many rides you can host each month. Every plan includes joining group rides, voice chat, navigation and road alerts.</p>
            <div class="plan-list">${Object.entries(PLAN_INFO).map(([tier, plan]) => `<article class="plan-card${tier === currentTier ? ' current' : ''}" data-plan-tier="${tier}">
              <div class="plan-top"><span><strong>${escapeHtml(plan.name)}</strong>${tier === 'free' ? '' : `<small class="plan-price">${escapeHtml(plan.price)}</small>`}</span>${tier === currentTier ? '<span class="plan-pill">Current</span>' : ''}</div>
              <p>${escapeHtml(plan.blurb)}</p>
              <ul class="plan-features">${plan.features.map((feature) => `<li>${icon('plus')}<span>${escapeHtml(feature)}</span></li>`).join('')}</ul>
            </article>`).join('')}</div>
            <div class="settings-note"><strong>${paid ? 'Manage your subscription' : 'Subscribe in the app'}</strong><p>${paid
              ? `${storeNote} To change or cancel it, use the App Store or Google Play subscription settings on the device you subscribed with.`
              : storeNote}</p></div>`,
        };
      },
      navigation: () => ({
        title: 'Navigation',
        body: `<div class="choice-list" role="radiogroup" aria-label="Navigation preference">${Object.entries(NAVIGATION_PROVIDERS).map(([id, option]) => `<button data-navigation-option="${id}" role="radio" aria-checked="${navigationProvider(state.navigationProvider) === id}"><span><strong>${escapeHtml(option.label)}</strong><small>${escapeHtml(option.description)}</small></span><i></i></button>`).join('')}</div><p class="caption">Rider Comms navigation stays in the app. Google Maps, Waze and Apple Maps hand the destination to that app.</p>`,
        ready: () => {
          $$('[data-navigation-option]', $('#sheetBody')).forEach((button) => {
            button.addEventListener('click', () => {
              state.navigationProvider = navigationProvider(button.dataset.navigationOption);
              persist();
              renderProfile();
              openSheet('navigation');
              showToast(`Navigation set to ${NAVIGATION_PROVIDERS[state.navigationProvider].label}.`);
            });
          });
        },
      }),
      units: () => ({ title: 'Distance units', body: `<div class="choice-list" role="radiogroup" aria-label="Distance units"><button data-unit-option="mi" role="radio"><span><strong>Miles</strong><small>Use miles and mph</small></span><i></i></button><button data-unit-option="km" role="radio"><span><strong>Kilometres</strong><small>Use kilometres and km/h</small></span><i></i></button></div>`, ready: () => { $$('[data-unit-option]', $('#sheetBody')).forEach((button) => { const active = button.dataset.unitOption === state.profile.unitSystem; button.setAttribute('aria-checked', String(active)); button.addEventListener('click', async () => { button.disabled = true; const next = button.dataset.unitOption; const ok = await patchProfile({ unitSystem: next }); if (ok) { openSheet('units'); showToast('Distance unit updated.'); } else button.disabled = false; }); }); } }),
      generalSettings: () => ({
        title: 'General',
        body: settingsRowsMarkup([
          `<div class="settings-row settings-row-stack"><span class="settings-row-label">${escapeHtml('Distance units')}</span><div class="segmented" role="radiogroup" aria-label="Distance units">${[['mi', 'Miles'], ['km', 'km']].map(([unit, label]) => `<button type="button" role="radio" data-unit-segment="${unit}" aria-checked="${state.profile.unitSystem === unit}">${label}</button>`).join('')}</div></div>`,
        ]),
        ready: () => $$('[data-unit-segment]', $('#sheetBody')).forEach((button) => button.addEventListener('click', async () => {
          const next = button.dataset.unitSegment;
          if (next === state.profile.unitSystem) return;
          const ok = await patchProfile({ unitSystem: next });
          if (ok) openSheet('general');
        })),
      }),
      mapNavigationSettings: () => ({
        title: 'Map & navigation',
        body: `${settingsRowsMarkup([
          settingsLink('navigationApp', 'Navigation app', NAVIGATION_PROVIDERS[navigationProvider(state.navigationProvider)].label),
          ...(TOLLS_EXEMPTIONS_RELEASED ? [settingsLink('tollsExemptions', 'Tolls & exemptions')] : []),
        ], TOLLS_EXEMPTIONS_RELEASED ? 'Choose your navigation provider and configure road charges.' : 'Where a route opens when you tap Go.')}<h3 class="settings-page-heading">Route options</h3>${settingsRowsMarkup([
          settingsToggle('avoidHighways', 'Avoid motorways', state.avoidHighways),
          ...(!TOLLS_EXEMPTIONS_RELEASED ? [settingsToggle('avoidTolls', 'Avoid tolls', state.avoidTolls)] : []),
          settingsToggle('avoidFerries', 'Avoid ferries', state.avoidFerries),
        ], 'Route options apply to routes Rider Comms plans.')}<section id="mapBetaAdminEntry" hidden></section>`,
        ready: () => { wireSettingsLinks($('#sheetBody')); wireToggles(); void revealAdminMapBeta(); },
      }),
      tollsExemptionsSettings: () => (TOLLS_EXEMPTIONS_RELEASED ? ({
        title: 'Tolls & exemptions',
        body: `<h3 class="settings-page-heading">Routing</h3>${settingsRowsMarkup([
          settingsToggle('avoidTolls', 'Avoid tolls', state.avoidTolls),
        ], 'Avoid tolls prefers toll-free roads where available. It may still include toll roads when no suitable alternative exists.')}
        <h3 class="settings-page-heading">My exemptions</h3>${settingsRowsMarkup(
          TOLL_EXEMPTION_OPTIONS.map(([id, label]) => `<div class="settings-row settings-row-toggle"><span class="settings-row-label">${escapeHtml(label)}</span><button type="button" class="toggle" data-toll-exemption="${id}" aria-label="${escapeHtml(label)}" aria-pressed="${(state.tollExemptions || []).includes(id)}"></button></div>`),
          'Only select charges you’ve confirmed you don’t need to pay. Selections are stored on this device, but they don’t yet change routing, prices or legal eligibility.'
        )}
        ${settingsRowsMarkup(['<a class="settings-row" href="https://tfl.gov.uk/modes/driving/check-your-vehicle/" target="_blank" rel="noopener noreferrer"><span class="settings-row-label">Check London charges with TfL</span><span class="settings-row-chevron">' + icon('chevron') + '</span></a>'], 'Confirm your eligibility with the charging authority before travelling.')}`,
        ready: () => {
          wireToggles();
          $$('[data-toll-exemption]', $('#sheetBody')).forEach((button) => button.addEventListener('click', () => {
            const id = button.dataset.tollExemption;
            if (!TOLL_EXEMPTION_OPTIONS.some(([option]) => option === id)) return;
            const previous = (state.tollExemptions || []).includes(id);
            state.tollExemptions = previous ? state.tollExemptions.filter((item) => item !== id) : [...(state.tollExemptions || []), id];
            persist();
            button.setAttribute('aria-pressed', String(!previous));
          }));
        },
      }) : ({ title: 'Map & navigation', body: '', ready: () => {} })),
      savedPlacesSettings: () => {
        const saved = loadSavedPlaces();
        return {
          title: 'Saved places',
          body: settingsRowsMarkup(Object.entries(SAVED_PLACE_LABELS).map(([slot, label]) => `<button type="button" class="settings-row" data-saved-place-setting="${slot}"><span class="settings-row-label">${escapeHtml(label)}</span><span class="settings-row-value">${escapeHtml(saved[slot]?.name || 'Not set')}</span><span class="settings-row-chevron">${icon('chevron')}</span></button>`), 'Tap Home or Work in Where to on the map and the route starts straight away.'),
          ready: () => $$('[data-saved-place-setting]', $('#sheetBody')).forEach((button) => button.addEventListener('click', () => editSavedPlaceFromSettings(button.dataset.savedPlaceSetting))),
        };
      },
      voiceSoundSettings: () => ({
        title: 'Voice and sound',
        body: settingsRowsMarkup([
          settingsToggle('spokenDirections', 'Spoken directions', state.spokenDirections !== false),
        ], 'Each route starts with directions spoken or muted. You can still mute or unmute during a ride.'),
        ready: () => wireToggles(),
      }),
      vehicleSettings: () => ({
        title: 'Vehicle type',
        // Grouped like native's VehiclePage: Motorcycles, then Cars and vans.
        body: [...new Set(RIDER_VEHICLE_OPTIONS.map(([, , group]) => group))].map((group, index, groups) => `<h3 class="settings-page-heading">${escapeHtml(group)}</h3>${settingsRowsMarkup(
          RIDER_VEHICLE_OPTIONS.filter(([, , optionGroup]) => optionGroup === group).map(([vehicle, label]) => `<button type="button" class="settings-row" role="radio" data-vehicle-option="${vehicle}" aria-checked="${state.vehicleCategory === vehicle}"><span class="settings-row-label">${escapeHtml(label)}</span><span class="settings-row-check">${icon('check')}</span></button>`),
          index === groups.length - 1 ? 'Routes only shows roads we’ve checked suit what you drive or ride.' : '',
        )}`).join(''),
        ready: () => $$('[data-vehicle-option]', $('#sheetBody')).forEach((button) => button.addEventListener('click', () => {
          state.vehicleCategory = button.dataset.vehicleOption;
          persist();
          window.RiderCuratedRoutes?.setVehicle?.(state.vehicleCategory);
          $$('[data-vehicle-option]', $('#sheetBody')).forEach((row) => row.setAttribute('aria-checked', String(row === button)));
        })),
      }),
      notificationDevice: () => ({
        title: 'This device',
        body: settingsRowsMarkup([
          `<div class="settings-row settings-row-toggle"><span class="settings-row-label">${escapeHtml('Notifications on this device')}</span><button type="button" class="toggle" id="pushDeviceToggle" aria-label="Notifications on this device" aria-pressed="false"></button></div>`,
        ], pushSupportNote()),
        ready: () => void wirePushDeviceToggle(),
      }),
      notificationKinds: () => ({
        title: 'Notify me about',
        body: settingsRowsMarkup([
          settingsToggle('notifyInvites', 'Friend requests', state.profile.notifyInvites !== false),
          settingsToggle('notifyChat', 'Messages', state.profile.notifyChat !== false),
          settingsToggle('notifyUpdates', 'Rider Comms updates', state.profile.notifyUpdates !== false),
        ], 'These apply on every device where notifications are on. Updates are occasional news from the Rider Comms team.'),
        ready: () => wireToggles(),
      }),
      rideSafeSettings: () => ({
        title: 'Ride Safe',
        body: `${settingsRowsMarkup([
          settingsToggle('rideSafeEnabled', 'Ride Safe auto-lock', state.rideSafeEnabled),
        ], 'Ride Safe locks distracting controls at 8 mph and above. Only change it while safely stopped.')}${RIDE_SAFE_SUMMARY.map(([heading, items]) => `<h3 class="settings-page-heading">${escapeHtml(heading)}</h3><ul class="settings-info-list">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`).join('')}`,
        ready: () => wireToggles(),
      }),
      privacySettings: () => ({
        title: 'Privacy',
        body: settingsRowsMarkup([
          settingsToggle('shareLocation', 'Nearby rider visibility', state.profile.shareLocation),
          settingsLink('blockedRiders', 'Blocked riders'),
        ], 'Nearby riders see you only while you’re live. Group-ride location is chosen inside each ride.'),
        ready: () => { wireSettingsLinks($('#sheetBody')); wireToggles(); void refreshBlockedCount(); },
      }),
      accountLogin: () => ({
        title: 'Login info',
        body: settingsRowsMarkup([
          settingsLink('email', 'Email', session?.emailVerified ? 'Verified' : 'Not verified'),
          settingsLink('devices', 'Signed-in devices'),
        ]),
        ready: () => wireSettingsLinks($('#sheetBody')),
      }),
      accountAdvanced: () => ({
        title: 'Advanced',
        body: settingsRowsMarkup([
          settingsAction('logoutBtn', 'Sign out'),
          settingsAction('resetSettingsBtn', 'Reset settings'),
          settingsAction('exportAccountBtn', 'Download my data'),
          settingsAction('deleteAccountBtn', 'Delete account', true),
        ], 'Your download includes private information. Store it securely. Deleting your account permanently removes it and its data.'),
        ready: () => {
          $('#logoutBtn').addEventListener('click', () => void signOut());
          $('#resetSettingsBtn').addEventListener('click', () => void resetSettings());
          $('#exportAccountBtn').addEventListener('click', () => void exportCurrentAccount());
          $('#deleteAccountBtn').addEventListener('click', () => void deleteCurrentAccount());
        },
      }),
      stopsOnTheWay: () => ({
        title: 'On the way',
        body: `<div class="stop-kinds" role="radiogroup" aria-label="What to find">${STOP_KINDS.map((kind, index) => `<button type="button" role="radio" aria-checked="${index === 0}" data-stop-kind="${kind.key}">${escapeHtml(kind.label)}</button>`).join('')}</div><div id="stopList" class="stop-list" aria-live="polite"></div>`,
        ready: () => {
          $$('[data-stop-kind]').forEach((button) => button.addEventListener('click', () => {
            $$('[data-stop-kind]').forEach((other) => other.setAttribute('aria-checked', String(other === button)));
            void renderStopsOnTheWay(button.dataset.stopKind);
          }));
          void renderStopsOnTheWay(STOP_KINDS[0].key);
        },
      }),
      reportHazard: () => ({
        title: 'Report on the road',
        body: `<p class="caption">Let nearby riders know what’s ahead. Reports fade out over time.</p><div class="hazard-type-grid" id="hazardTypeChips">${HAZARD_TYPE_ORDER.map((t) => `<button type="button" class="hazard-type-tile" data-hazard-type="${t}" style="--hazard:${HAZARD_TYPES[t].color}">${hazardIconMarkup(t)}<span>${escapeHtml(HAZARD_TYPES[t].label)}</span></button>`).join('')}</div><p id="hazardFormError" class="inline-error" hidden></p><p id="hazardAutoClose" class="hazard-autoclose" aria-live="off">Closes in ${HAZARD_AUTO_CLOSE_SECONDS} seconds if you don’t pick one.</p>`,
        ready: () => {
          const chips = $$('[data-hazard-type]', $('#hazardTypeChips'));
          // One tap to report; if nothing is picked the picker closes itself
          // so it never sits over the map on a ride.
          clearInterval(hazardAutoCloseTimer);
          let remaining = HAZARD_AUTO_CLOSE_SECONDS;
          hazardAutoCloseTimer = setInterval(() => {
            if ($('#sheetBackdrop').hidden || !$('#hazardTypeChips')) { clearInterval(hazardAutoCloseTimer); return; }
            remaining -= 1;
            if (remaining <= 0) { clearInterval(hazardAutoCloseTimer); closeSheet(); return; }
            $('#hazardAutoClose').textContent = `Closes in ${remaining} seconds if you don’t pick one.`;
          }, 1000);
          chips.forEach((chip) => chip.addEventListener('click', () => {
            clearInterval(hazardAutoCloseTimer);
            $('#hazardAutoClose').hidden = true;
            haptic('success');
            createHazard(chip.dataset.hazardType, chips);
          }));
        },
      }),
    };
    const pageKey = SETTINGS_PAGES[type] ? type : SETTINGS_PAGE_FOR_SECTION[type];
    if (pageKey) {
      const page = SETTINGS_PAGES[pageKey];
      const sameScrollable = !$('#sheetBackdrop').hidden && currentSettingsPage === pageKey ? $('.sheet') : null;
      const keepScroll = sameScrollable ? sameScrollable.scrollTop : null;
      const parts = page.sections.map(([heading, key]) => ({ heading, key, template: templates[key]() }));
      const body = parts.map(({ heading, key, template }) => `<section class="settings-page-section" data-settings-section="${key}">${heading ? `<h3 class="settings-page-heading">${escapeHtml(heading)}</h3>` : ''}${template.body}</section>`).join('');
      presentSheet(page.title, body, () => parts.forEach(({ template }) => template.ready?.()), { page: pageKey });
      // Re-rendering the same page (after a change) keeps its place; opening
      // it for one section scrolls to that section.
      if (keepScroll !== null) $('.sheet').scrollTop = keepScroll;
      else if (type !== pageKey) $(`[data-settings-section="${type}"]`)?.scrollIntoView({ block: 'start' });
      return;
    }
    const template = templates[type]?.();
    if (!template) return;
    presentSheet(template.title, template.body, template.ready);
  }

  function presentSheet(title, body, ready, options = {}) {
    activeFriendProfileRiderId = null;
    if ($('#sheetBackdrop').hidden) {
      lastSheetTrigger = document.activeElement;
      pushOverlayGuard();
    }
    // Settings pages are full screen with a back chevron; everything else
    // stays a bottom sheet with a close button.
    currentSettingsPage = options.page || null;
    $('#sheetBackdrop').classList.toggle('settings-page-mode', Boolean(currentSettingsPage));
    $('#sheetBackdrop').classList.toggle('settings-full-bleed', Boolean(currentSettingsPage && SETTINGS_PAGES[currentSettingsPage]?.fullBleed));
    const close = $('#closeSheet');
    close.innerHTML = currentSettingsPage ? '<svg class="icon-back" aria-hidden="true"><use href="#i-chevron"/></svg>' : '<svg aria-hidden="true"><use href="#i-close"/></svg>';
    close.dataset.backTo = SETTINGS_PAGES[currentSettingsPage]?.back || '';
    close.setAttribute('aria-label', currentSettingsPage ? 'Back' : 'Close');
    // Settings pages also get an X, which closes every level at once.
    $('#closeSheetAll').hidden = !currentSettingsPage;
    $('#sheetTitle').textContent = title;
    $('#sheetBody').innerHTML = body;
    $('#sheetBackdrop').hidden = false;
    document.documentElement.classList.add('sheet-open');
    $('#app')?.setAttribute('inert', '');
    $('#chatScreen')?.setAttribute('inert', '');
    document.body.style.overflow = 'hidden';
    ready?.();
    $('.sheet').focus({ preventScroll: true });
  }

  function sessionDateLabel(value) {
    const date = new Date(value);
    // A month name, so the date can't be read day-first or month-first.
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Recently active';
  }

  async function resendVerificationEmail() {
    const button = $('#resendVerificationBtn');
    if (button) {
      button.disabled = true;
      button.textContent = 'Sending…';
    }
    try {
      const identity = await apiFetch('GET', '/auth/me');
      const remember = localStorage.getItem(SESSION_KEY) !== null;
      if (identity.emailVerified) {
        saveSession({ ...session, emailVerified: true }, remember);
        showToast('Your email is already verified. Nearby Voice is available.');
        openSheet('email');
        return;
      }
      const result = await apiFetch('POST', '/auth/resend-verification', {});
      showToast(result.sent
        ? 'Verification email sent. Open the new link, then return to Rider Comms.'
        : 'The verification email couldn’t be sent right now. Try again later. Nearby Voice needs a verified email.');
    } catch (error) {
      const code = error instanceof ApiError ? error.body?.error : undefined;
      showToast(code === 'rate_limited'
        ? 'Too many verification requests. Wait a moment and try again.'
        : 'Couldn’t resend verification. Check your connection and try again.');
    } finally {
      if (button?.isConnected) {
        button.disabled = false;
        button.textContent = 'Resend verification email';
      }
    }
  }

  async function loadAccountSessions() {
    const list = $('#sessionList');
    const refresh = $('#refreshSessions');
    if (!list) return;
    if (refresh) refresh.disabled = true;
    list.innerHTML = '<p class="caption">Loading signed-in devices…</p>';
    try {
      const { sessions } = await apiFetch('GET', '/auth/sessions');
      if (!Array.isArray(sessions) || sessions.length === 0) {
        list.innerHTML = '<p class="caption">No signed-in devices to show.</p>';
        return;
      }
      list.innerHTML = sessions.map((accountSession) => {
        const current = accountSession.current === true;
        return `<article class="session-row"><span class="setting-icon">${icon('phone')}</span><span class="session-copy"><strong>${escapeHtml(accountSession.deviceName || 'Rider Comms device')}</strong><small>${current ? 'This device' : `Active ${escapeHtml(sessionDateLabel(accountSession.lastSeenAt))}`}</small></span>${current ? '<span class="plan-pill">Current</span>' : `<button class="button tertiary session-revoke" data-revoke-session="${escapeHtml(accountSession.id)}">Sign out</button>`}</article>`;
      }).join('');
      $$('[data-revoke-session]', list).forEach((button) => button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await apiFetch('DELETE', `/auth/sessions/${encodeURIComponent(button.dataset.revokeSession)}`);
          await loadAccountSessions();
          showToast('That device was signed out.');
        } catch {
          button.disabled = false;
          showToast('Couldn’t sign out that device. Try again.');
        }
      }));
    } catch {
      list.innerHTML = '<p class="inline-error">Couldn’t load signed-in devices. Check your connection and try again.</p>';
    } finally {
      if (refresh) refresh.disabled = false;
    }
  }

  async function resetSettings() {
    if (!window.confirm('Reset Rider Comms settings to their defaults?')) return;
    try {
      if (state.publicLive || state.profile.shareLocation) {
        await stopPublicNearby({ disableLocationSharing: false });
      }
      const profile = await apiFetch('PUT', `/riders/${encodeURIComponent(state.profile.riderId)}/profile`, {
        zoneTier: 'free',
        avatarId: 'ember',
        displayName: 'Rider',
        handle: '@rider',
        unitSystem: 'mi',
        notifyNearby: false,
        notifyInvites: true,
        notifyChat: true,
        notifyUpdates: true,
        shareLocation: false,
        instagramUsername: '',
        instagramVisibility: 'friends',
        tiktokUsername: '',
        tiktokVisibility: 'friends',
      });
      state.navigationProvider = 'google_maps';
      state.avoidHighways = false;
      state.avoidTolls = false;
      state.avoidFerries = false;
      state.tollExemptions = [];
      state.spokenDirections = true;
      state.vehicleCategory = 'motorcycle_large';
      window.RiderCuratedRoutes?.setVehicle?.(state.vehicleCategory);
      applyRemoteProfile(profile);
      persist();
      renderSettingsList();
      showToast('Settings reset.');
    } catch {
      showToast('Couldn’t reset settings. Try again.');
    }
  }

  // Masked password confirmation is never saved in browser storage or app state.
  function confirmAccountPassword(action = 'delete') {
    const tokenAtOpen = session?.token;
    if (!tokenAtOpen || document.getElementById('accountStepupDialog')) return Promise.resolve(false);
    return new Promise((resolve) => {
      const dialog = document.createElement('dialog');
      dialog.id = 'accountStepupDialog';
      dialog.className = 'account-stepup-dialog';
      dialog.setAttribute('aria-labelledby', 'accountStepupTitle');
      dialog.innerHTML = '<form class="account-stepup-form"><h2 id="accountStepupTitle">Confirm your password</h2>'
        + (action === 'export'
          ? '<p>Enter your account password before downloading a copy of your private data.</p>'
          : '<p>Enter your account password before permanently deleting your account.</p>')
        + '<label for="accountStepupPassword">Account password</label>'
        + '<input id="accountStepupPassword" type="password" autocomplete="current-password" maxlength="128" required>'
        + '<p id="accountStepupError" role="alert" hidden></p>'
        + '<div class="account-stepup-actions"><button type="button" data-stepup-cancel>Cancel</button>'
        + '<button type="submit" data-stepup-submit>Confirm password</button></div></form>';
      const input = dialog.querySelector('#accountStepupPassword');
      const errorEl = dialog.querySelector('#accountStepupError');
      const submit = dialog.querySelector('[data-stepup-submit]');
      let busy = false;
      let settled = false;
      const focusReturn = document.activeElement;
      dialog.addEventListener('keydown', (event) => {
        // A topmost password dialog owns Escape and Tab, not Settings behind it.
        if (event.key === 'Tab') {
          event.stopPropagation();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) finish(false);
        }
      });

      const finish = (accepted) => {
        if (settled) return;
        settled = true;
        input.value = '';
        if (dialog.open) dialog.close();
        dialog.remove();
        if (focusReturn?.isConnected) focusReturn.focus({ preventScroll: true });
        resolve(accepted);
      };
      dialog.addEventListener('cancel', (event) => {
        event.preventDefault();
        if (!busy) finish(false);
      });
      dialog.querySelector('[data-stepup-cancel]').addEventListener('click', () => {
        if (!busy) finish(false);
      });
      dialog.querySelector('form').addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const password = input.value;
        input.value = '';
        if (!password || password.length > 128) return;
        busy = true;
        input.disabled = true;
        submit.disabled = true;
        errorEl.hidden = true;
        try {
          await apiFetch('POST', '/auth/reauthenticate', { password });
          finish(session?.token === tokenAtOpen);
        } catch (error) {
          if (!dialog.isConnected) return;
          if (session?.token !== tokenAtOpen) return finish(false);
          errorEl.textContent = error instanceof ApiError && error.body?.error === 'invalid_credentials'
            ? 'Incorrect password. Try again.'
            : 'Couldn’t confirm your password. Check your connection and try again.';
          errorEl.hidden = false;
          input.disabled = false;
          submit.disabled = false;
          busy = false;
          input.focus({ preventScroll: true });
        }
      });
      document.body.append(dialog);
      dialog.showModal();
      input.focus({ preventScroll: true });
    });
  }

  async function exportCurrentAccount() {
    if (!(await confirmAccountPassword('export'))) return;
    const button = $('#exportAccountBtn');
    if (button) button.disabled = true;
    try {
      const tokenAtRequest = session?.token;
      const data = await apiFetch('GET', '/auth/export');
      if (!tokenAtRequest || session?.token !== tokenAtRequest) throw new Error('session_changed');
      const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
      const objectUrl = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = `rider-comms-data-${new Date().toISOString().slice(0, 10)}.json`;
        link.hidden = true;
        document.body.append(link);
        link.click();
        link.remove();
        showToast('Download requested. Keep the account-data file somewhere private.');
      } finally {
        // Delay revocation long enough for WebKit and installed-PWA downloads
        // to consume the temporary URL. Nothing is persisted in app storage.
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
      }
    } catch {
      showToast('Couldn’t download your account data. Try again.');
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function deleteCurrentAccount() {
    if (!window.confirm('Permanently delete your Rider Comms account and associated data? This doesn’t cancel a Premium subscription bought in the app: cancel that in your App Store or Google Play subscription settings.')) return;
    if (!window.confirm('This can’t be undone. Delete the account?')) return;
    if (!(await confirmAccountPassword())) return;
    const button = $('#deleteAccountBtn');
    if (button) button.disabled = true;
    try {
      const localStateKey = stateStorageKey();
      const riderId = session?.riderId;
      await apiFetch('DELETE', '/auth/me');
      localStorage.removeItem(localStateKey);
      // Nothing of the deleted rider stays on this device: saved places,
      // recent rides, reports waiting for signal (native: forgetRiderOnDevice).
      if (riderId) {
        for (const key of Object.keys(localStorage)) {
          if ([`.${riderId}`, `:${riderId}`, `/${riderId}`].some((end) => key.endsWith(end))) localStorage.removeItem(key);
        }
      }
      clearSession();
      location.reload();
    } catch {
      showToast('Couldn’t delete your account. Check your connection and try again.');
      if (button) button.disabled = false;
    }
  }

  // The Settings screen is a real settings list: switches act in place,
  // choices show their current value and open a page to change it, and
  // only lists (devices, blocked riders) and account actions go further.
  // Settings rows: grouped full-width rows, a coloured round
  // icon on category rows, values in grey before the chevron.
  function settingsRowsMarkup(rows, note = '') {
    return `<div class="settings-rows">${rows.join('')}</div>${note ? `<p class="settings-section-note">${escapeHtml(note)}</p>` : ''}`;
  }
  function settingsLink(page, label, value = '', detail = '') {
    return `<button type="button" class="settings-row" data-settings-open="${page}"><span class="settings-row-label">${escapeHtml(label)}${detail ? `<small>${escapeHtml(detail)}</small>` : ''}</span>${value ? `<span class="settings-row-value">${escapeHtml(value)}</span>` : ''}<span class="settings-row-chevron">${icon('chevron')}</span></button>`;
  }
  function settingsToggle(key, label, active) {
    return `<div class="settings-row settings-row-toggle"><span class="settings-row-label">${escapeHtml(label)}</span><button type="button" class="toggle" data-toggle="${key}" aria-label="${escapeHtml(label)}" aria-pressed="${active}"></button></div>`;
  }
  function settingsAction(id, label, danger = false) {
    return `<button type="button" class="settings-row${danger ? ' settings-row-danger' : ''}" id="${id}"><span class="settings-row-label">${escapeHtml(label)}</span></button>`;
  }
  // Push notifications on this device (Web Push). The server's VAPID key
  // comes from GET /push/web-key; backend/src/routes/push.ts stores the
  // subscription. On iPhone, Safari only allows push in the installed app.
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const iosNeedsInstall = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
    && !navigator.standalone && !window.matchMedia?.('(display-mode: standalone)').matches;

  function pushSupportNote() {
    if (iosNeedsInstall()) return 'On iPhone, add Rider Comms to your Home Screen first, then turn notifications on here.';
    if (!pushSupported()) return 'This browser can’t show notifications.';
    if (Notification.permission === 'denied') return 'Notifications are blocked for Rider Comms. Allow them in your browser or phone settings, then try again.';
    return 'Get told about friend requests and messages, even when Rider Comms is closed.';
  }

  function base64UrlToBytes(value) {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
    return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  }

  async function currentPushSubscription() {
    if (!pushSupported()) return null;
    const registration = await navigator.serviceWorker.ready;
    return registration.pushManager.getSubscription();
  }

  async function savePushSubscription(subscription) {
    const json = subscription.toJSON();
    await apiFetch('PUT', '/push/subscriptions', { kind: 'web', endpoint: json.endpoint, keys: json.keys });
  }

  async function enablePushOnThisDevice() {
    if (!pushSupported() || iosNeedsInstall()) return false;
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return false;
    const { publicKey } = await apiFetch('GET', '/push/web-key');
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription()
      ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(publicKey) });
    await savePushSubscription(subscription);
    return true;
  }

  async function disablePushOnThisDevice() {
    const subscription = await currentPushSubscription().catch(() => null);
    if (!subscription) return;
    await apiFetch('DELETE', '/push/subscriptions', { address: subscription.endpoint }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  }

  /** At startup: keep the server's record of this device current (a browser
   * can rotate its subscription, or another account may have used it). */
  async function syncPushSubscription() {
    if (!session?.token || !pushSupported() || Notification.permission !== 'granted') return;
    const subscription = await currentPushSubscription().catch(() => null);
    if (subscription) await savePushSubscription(subscription).catch(() => undefined);
  }

  async function wirePushDeviceToggle() {
    const toggle = $('#pushDeviceToggle');
    if (!toggle) return;
    const unavailable = !pushSupported() || iosNeedsInstall() || Notification.permission === 'denied';
    toggle.disabled = unavailable;
    toggle.setAttribute('aria-pressed', String(!unavailable && Notification.permission === 'granted' && Boolean(await currentPushSubscription().catch(() => null))));
    toggle.addEventListener('click', async () => {
      const turningOn = toggle.getAttribute('aria-pressed') !== 'true';
      toggle.disabled = true;
      try {
        if (turningOn) {
          const ok = await enablePushOnThisDevice();
          toggle.setAttribute('aria-pressed', String(ok));
          if (!ok) showToast(Notification.permission === 'denied' ? 'Notifications are blocked. Allow them in settings, then try again.' : 'Notifications weren’t turned on.');
        } else {
          await disablePushOnThisDevice();
          toggle.setAttribute('aria-pressed', 'false');
        }
      } catch (error) {
        // 409: the server keeps a device with the rider still signed in on it (native: NotificationsPage).
        showToast(error?.status === 409
          ? 'These notifications are linked to another Rider Comms account that’s still signed in on this device. Sign out of it, then try again.'
          : 'Couldn’t change notifications. Check your connection and try again.');
      } finally {
        toggle.disabled = !pushSupported();
      }
    });
  }

  async function signOut() {
    if (!window.confirm('Sign out of Rider Comms on this device?')) return;
    // This device stops getting the account's notifications.
    await disablePushOnThisDevice();
    try {
      await apiFetch('POST', '/auth/logout');
    } catch {
      // Local sign-out must still complete when the API is unavailable.
    } finally {
      clearSession();
      location.reload();
    }
  }
  function wireSettingsLinks(root) {
    $$('[data-settings-open]', root).forEach((button) => button.addEventListener('click', () => openSheet(button.dataset.settingsOpen)));
  }

  // The Settings root: categories, each opening its own page, with the
  // current choice in grey where there is one (native: SettingsScreen()).
  const SETTINGS_CATEGORIES = [
    // Ten rows in four groups, so the list fits a phone screen without
    // scrolling. About sits at the bottom of Help & Support.
    ['', [['general', 'settings', 'General', '#1fb6d9'], ['mapNavigation', 'map', 'Map & navigation', '#2fb35f'], ['voiceSound', 'volume', 'Voice and sound', '#3478f6'], ['notifications', 'bell', 'Notifications', '#ef4444']]],
    ['Riding', [['rideSafe', 'shield', 'Ride Safe', '#f2802a'], ['vehicle', 'bike', 'Vehicle details', '#8e5cf6']]],
    ['Account', [['account', 'user', 'Account and login', '#2a8196'], ['privacy', 'lock', 'Privacy', '#1e95e8'], ['plan', 'card', 'Your plan', '#e0a100']]],
    ['', [['help', 'help', 'Help & Support', '#5e6ad2']]],
  ];
  function settingsCategoryValue(page) {
    if (page === 'general') return state.profile.unitSystem === 'km' ? 'Kilometres' : 'Miles';
    if (page === 'mapNavigation') return NAVIGATION_PROVIDERS[navigationProvider(state.navigationProvider)].label;
    if (page === 'voiceSound') return state.spokenDirections !== false ? 'Spoken' : 'Muted';
    if (page === 'rideSafe') return state.rideSafeEnabled ? 'On' : 'Off';
    if (page === 'vehicle') return RIDER_VEHICLE_OPTIONS.find(([vehicle]) => vehicle === state.vehicleCategory)?.[1] || '';
    if (page === 'plan') return PLAN_INFO[planTier(state.profile.zoneTier)].name;
    return '';
  }
  function renderSettingsList() {
    const list = $('#settingsList');
    if (!list) return;
    list.innerHTML = SETTINGS_CATEGORIES.map(([title, rows]) => `<section class="settings-section"${title ? ` aria-label="${escapeHtml(title)}"` : ''}>${title ? `<h2 class="settings-section-title">${escapeHtml(title)}</h2>` : ''}<div class="settings-rows">${rows.map(([page, iconName, label, tint]) => {
      const value = settingsCategoryValue(page);
      return `<button type="button" class="settings-row settings-row-category" data-settings-open="${page}"><span class="settings-category-icon" style="--tint:${tint}">${icon(iconName)}</span><span class="settings-row-label">${escapeHtml(label)}</span>${value ? `<span class="settings-row-value">${escapeHtml(value)}</span>` : ''}<span class="settings-row-chevron">${icon('chevron')}</span></button>`;
    }).join('')}</div></section>`).join('');
    wireSettingsLinks(list);
  }

  // Blocked riders shows how many, fetched after the list draws so it never
  // waits on the network.
  let blockedCount = null;
  async function refreshBlockedCount() {
    const show = () => {
      const row = $('[data-settings-open="blockedRiders"]');
      if (!row) return;
      if (!blockedCount) { row.querySelector('.settings-row-value')?.remove(); return; }
      if (!row.querySelector('.settings-row-value')) {
        const value = document.createElement('span');
        value.className = 'settings-row-value';
        row.querySelector('.settings-row-chevron').before(value);
      }
      row.querySelector('.settings-row-value').textContent = String(blockedCount);
    };
    show();
    try {
      const { blocked } = await apiFetch('GET', '/blocks');
      blockedCount = Array.isArray(blocked) ? blocked.length : null;
      show();
    } catch {
      // The row still opens the list; the count is a nicety.
    }
  }

  /** Persists one profile field via PUT /riders/:id/profile immediately —
   * used by toggles/selects that should save as soon as the rider flips
   * them, rather than waiting for a separate "Save" button. */
  async function patchProfile(update) {
    try {
      const profile = await apiFetch('PUT', `/riders/${encodeURIComponent(state.profile.riderId)}/profile`, update);
      applyRemoteProfile(profile);
      return true;
    } catch {
      showToast('Couldn’t save that change. Try again.');
      return false;
    }
  }

  function wireToggles(root = $('#sheetBody')) {
    // A settings page can hold several sections that each wire toggles;
    // wire each button once so a tap doesn't flip it twice.
    const unwired = $$('[data-toggle]:not([data-toggle-wired])', root);
    unwired.forEach((button) => button.setAttribute('data-toggle-wired', ''));
    unwired.forEach((button) => button.addEventListener('click', async () => {
      const key = button.dataset.toggle;
      const active = button.getAttribute('aria-pressed') !== 'true';
      if (key === 'rideSafeEnabled') {
        if (!active && !window.confirm('Turn off Automatic Ride Safe? Distracting controls will no longer lock automatically while this device is moving. Only change this while safely stopped.')) return;
        state.rideSafeEnabled = active;
        persist();
        button.setAttribute('aria-pressed', String(active));
        if (active) {
          await initialiseMovementSafety();
          showToast('Automatic Ride Safe is on.');
        } else {
          stopMovementSafetyTracking();
          showToast('Automatic Ride Safe is off on this device.');
        }
        return;
      }
      if (key === 'notifyInvites' || key === 'notifyChat' || key === 'notifyUpdates') {
        button.disabled = true;
        const ok = await patchProfile({ [key]: active });
        button.disabled = false;
        if (ok) button.setAttribute('aria-pressed', String(active));
        return;
      }
      if (key === 'spokenDirections') {
        state.spokenDirections = active;
        persist();
        button.setAttribute('aria-pressed', String(active));
        showToast(active ? 'Directions will be spoken.' : 'Routes will start with directions muted.');
        return;
      }
      if (key === 'avoidHighways' || key === 'avoidTolls' || key === 'avoidFerries') {
        state[key] = active;
        persist();
        button.setAttribute('aria-pressed', String(active));
        const label = { avoidHighways: 'motorways', avoidTolls: 'tolls', avoidFerries: 'ferries' }[key];
        showToast(active ? `New routes avoid ${label}.` : `New routes can use ${label}.`);
        return;
      }
      if (key === 'shareLocation') {
        button.disabled = true;
        if (!active) {
          const ok = await stopPublicNearby({ disableLocationSharing: true });
          button.disabled = false;
          button.setAttribute('aria-pressed', String(state.profile.shareLocation));
          if (ok) showToast('Nearby visibility and Nearby Voice are off.', 'info');
          return;
        }
        try {
          await currentPosition();
        } catch (error) {
          button.disabled = false;
          showToast(locationAccessMessage(error, 'share your location'), 'error');
          return;
        }
        const ok = await patchProfile({ shareLocation: true });
        button.disabled = false;
        if (ok) {
          button.setAttribute('aria-pressed', 'true');
          syncRideLocationSharing();
        }
      }
    }));
  }

  async function saveProfile() {
    const errorEl = $('#profileFormError');
    const button = $('#saveProfile');
    errorEl.hidden = true;
    const displayName = $('#editName').value.trim();
    let handle = $('#editHandle').value.trim();
    if (!displayName) { errorEl.textContent = 'Add a display name.'; errorEl.hidden = false; return; }
    if (!handle.startsWith('@')) handle = `@${handle}`;
    if (!/^@[a-z0-9_]{3,24}$/i.test(handle)) { errorEl.textContent = 'Use 3–24 letters, numbers or underscores for your handle.'; errorEl.hidden = false; return; }
    button.disabled = true;
    button.textContent = 'Saving…';
    try {
      const profile = await apiFetch('PUT', `/riders/${encodeURIComponent(state.profile.riderId)}/profile`, {
        displayName,
        handle,
        bio: $('#editBio').value.trim(),
        instagramUsername: $('#editInstagram').value.trim().replace(/^@/, ''),
        tiktokUsername: $('#editTiktok').value.trim().replace(/^@/, ''),
        instagramVisibility: $('#sheetInstagramVisibility')?.value || state.profile.instagramVisibility,
        tiktokVisibility: $('#sheetTiktokVisibility')?.value || state.profile.tiktokVisibility,
      });
      applyRemoteProfile(profile);
      renderFallbackMarkers();
      openSheet('myProfile');
      showToast('Profile updated.');
    } catch (error) {
      const code = error instanceof ApiError ? error.body?.error : undefined;
      errorEl.textContent = typeof code === 'string' && code ? code.replace(/_/g, ' ') : 'Couldn’t save your profile. Try again.';
      errorEl.hidden = false;
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = 'Save changes';
      }
    }
  }

  /** Settings → Communication → Blocked riders: list blocks and undo them. */
  async function renderBlockedRiders() {
    const list = $('#blockedRidersList');
    if (!list) return;
    let blocked;
    try {
      ({ blocked } = await apiFetch('GET', '/blocks'));
    } catch {
      list.innerHTML = '<p class="inline-error" role="alert">Couldn’t load blocked riders. Check your connection and try again.</p>';
      return;
    }
    if (!$('#blockedRidersList')) return;
    if (!blocked?.length) {
      list.innerHTML = '<p class="caption">You haven’t blocked anyone. Block a rider from their profile, a chat or the ride roster.</p>';
      return;
    }
    list.innerHTML = blocked.map((rider) => `<article class="blocked-row"><span class="identity"><strong>${escapeHtml(rider.displayName)}</strong><small>${escapeHtml(rider.handle || '')}</small></span><button type="button" class="button secondary" data-unblock="${escapeHtml(rider.riderId)}">Unblock</button></article>`).join('');
    $$('[data-unblock]', list).forEach((button) => button.addEventListener('click', async () => {
      const rider = blocked.find((entry) => entry.riderId === button.dataset.unblock);
      if (!rider || !window.confirm(`Unblock ${rider.displayName}? They’ll be able to find you in Nearby and send you a friend request again. Your previous friendship isn’t restored.`)) return;
      button.disabled = true;
      try {
        await apiFetch('DELETE', `/blocks/${encodeURIComponent(rider.riderId)}`);
        showToast(`${rider.displayName} unblocked.`, 'info');
        void renderBlockedRiders();
      } catch {
        button.disabled = false;
        showToast('Couldn’t unblock. Try again.');
      }
    }));
  }

  // A settings page opened from another page (Edit profile from Profile)
  // goes back to it; everything else closes.
  function sheetBack() {
    const backTo = $('#closeSheet').dataset.backTo;
    if (currentSettingsPage && backTo) openSheet(backTo);
    else closeSheet();
  }

  function closeSheet() {
    activeFriendProfileRiderId = null;
    if (sheetOpenedFromMenu) {
      sheetOpenedFromMenu = false;
      // Back on the map, the menu the sheet came from reappears, unless
      // closing it opened something else.
      if (state.screen === 'map') {
        reopenMenuOnMap = true;
        queueMicrotask(reopenMenuIfDue);
      }
    }
    const trigger = lastSheetTrigger;
    $('#sheetBackdrop').hidden = true;
    $('#sheetBackdrop').classList.remove('settings-page-mode', 'settings-full-bleed');
    currentSettingsPage = null;
    document.documentElement.classList.remove('sheet-open');
    $('#app')?.removeAttribute('inert');
    $('#chatScreen')?.removeAttribute('inert');
    document.body.style.overflow = '';
    lastSheetTrigger = null;
    if (state.screen === 'settings') {
      // The list re-renders with any changed value; keep focus on the row
      // that opened the page.
      const openedFrom = trigger?.dataset?.settingsOpen;
      renderSettingsList();
      if (openedFrom) { $(`[data-settings-open="${openedFrom}"]`)?.focus(); return; }
    }
    trigger?.focus?.();
  }

  let nearbyTogglePending = false;
