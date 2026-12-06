// Part of docs/app.js. 20 of 20: App start-up. Edit here, then run `npm run build:pwa-app`.
  // The app's real init, run once a session (existing or freshly created)
  // is available. Safe to call more than once per page load conceptually,
  // but bindEvents() is only ever invoked from here so it only runs once.
  function startApp() {
    const label = $('#logoutRiderId');
    if (label) label.textContent = state.profile.riderId ? `Signed in as ${state.profile.riderId}` : 'Sign out of this account';
    bindEvents();
    applyColorScheme();
    renderProfile();
    renderFriends();
    renderRide();
    renderMapStatus();
    void resumePreviouslyAllowedVoice();
    renderFallbackMarkers();
    renderHazardMarkers();
    // A notification can open the app straight into a chat.
    if (/^#chat:/.test(location.hash)) {
      const route = location.hash;
      history.replaceState(null, '', '#friends');
      void openAppRoute(route);
    } else {
      navigate(location.hash.slice(1) || state.screen || 'map', false);
    }
    // A slow map never holds the rider on the splash for long.
    clearTimeout(launchSplashTimer);
    launchSplashTimer = setTimeout(hideLaunchSplash, 4000);
    loadGoogleMaps();
    registerServiceWorker();
    void syncPushSubscription();
    watchConnection();
    void loadFriendsData();
    startSocialEvents();
    syncFriendActivityPolling();
    void initialiseMovementSafety();
    $('#announcementClose')?.addEventListener('click', closeAnnouncement);
    void refreshAnnouncement();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void initialiseMovementSafety();
      if (document.visibilityState === 'visible') void refreshAnnouncement();
      else stopMovementSafetyTracking();
      if (document.visibilityState === 'visible') {
        void (async () => {
          await refreshActiveRide();
          if (state.publicLive && !presenceRefreshTimer) await resumePublicPresence();
          else await resumePreviouslyAllowedVoice();
        })();
      } else stopPresenceRefresh();
    });
  }

  // The notice staff schedule in the Staff Hub. It sits on the map, never
  // while Ride Safe is locking controls or during navigation (CSS), and once
  // closed that announcement stays closed on this device.
  const ANNOUNCEMENT_CLOSED_KEY = 'riderComms.announcementClosed';
  const ANNOUNCEMENT_REFRESH_MS = 5 * 60 * 1000;
  let announcementTimer;

  function renderAnnouncement(announcement) {
    const banner = $('#announcementBanner');
    if (!banner) return;
    let closed = '';
    try { closed = localStorage.getItem(ANNOUNCEMENT_CLOSED_KEY) || ''; } catch { /* storage blocked */ }
    const show = Boolean(announcement && typeof announcement.id === 'string' && announcement.id !== closed && announcement.endsAt > Date.now());
    banner.hidden = !show;
    if (!show) return;
    banner.dataset.id = announcement.id;
    banner.dataset.tone = announcement.tone === 'warning' ? 'warning' : 'info';
    $('#announcementTitle').textContent = announcement.title;
    $('#announcementText').textContent = announcement.body;
  }

  async function refreshAnnouncement() {
    clearTimeout(announcementTimer);
    announcementTimer = setTimeout(() => void refreshAnnouncement(), ANNOUNCEMENT_REFRESH_MS);
    if (document.visibilityState === 'hidden') return;
    try {
      const data = await apiFetch('GET', '/announcements/current');
      renderAnnouncement(data?.announcement ?? null);
    } catch { /* keep what is showing; the next refresh tries again */ }
  }

  function closeAnnouncement() {
    const banner = $('#announcementBanner');
    if (!banner) return;
    try { localStorage.setItem(ANNOUNCEMENT_CLOSED_KEY, banner.dataset.id || ''); } catch { /* storage blocked */ }
    banner.hidden = true;
  }

  async function loadBillingStatus() {
    try {
      const billing = await apiFetch('GET', '/billing');
      if (!billing || typeof billing !== 'object') return;
      const tier = planTier(billing.tier);
      const subscriptions = Array.isArray(billing.subscriptions) ? billing.subscriptions : [];
      state.billing = {
        ...state.billing,
        tier,
        expiresAt: billing.expiresAt !== null && Number.isFinite(Number(billing.expiresAt)) ? Number(billing.expiresAt) : null,
        // Whether the subscription behind the current plan renews: a cancelled
        // one keeps working until it ends, and must say so.
        willRenew: subscriptions.some((subscription) => subscription?.active === true && subscription.tier === tier && subscription.willRenew === true),
        purchasesEnabled: billing.purchasesEnabled === true,
      };
      state.profile.zoneTier = state.billing.tier;
      persist();
      renderProfile();
    } catch {
      // The cached profile remains usable when billing is temporarily offline.
    }
  }

  /** True when /auth/me failed only for want of signal or a working
   * server, so the saved session still stands. Native: sessionCheckUnreachable. */
  function sessionCheckUnreachable(error) {
    return error.status === 0 || error.status >= 500 || error.status === 408 || error.status === 429;
  }

  /** After an offline launch, asks about the saved session again, backing
   * off like the friends feed, until the server answers. */
  function recheckSavedSession(failures = 0) {
    setTimeout(async () => {
      if (!session) return;
      try {
        const identity = await apiFetch('GET', '/auth/me');
        if (!session) return;
        if (identity.riderId !== session.riderId) {
          clearSession();
          location.reload();
          return;
        }
        const rememberedSession = localStorage.getItem(SESSION_KEY) !== null;
        saveSession({ ...session, emailVerified: Boolean(identity.emailVerified) }, rememberedSession);
        if (identity.termsAccepted === false) await requireTermsAgreement(identity.termsVersion);
      } catch (error) {
        if (error instanceof ApiError && sessionCheckUnreachable(error)) recheckSavedSession(failures + 1);
      }
    }, socialRetryDelayMs(failures));
  }

  // The public Rider Comms web app and PWA install are retired: riders use
  // the native app, and this origin's job is now limited to the links that
  // have nowhere else to go (an emailed verify/reset link, a ride-invite
  // share, a chat-notification tap) and to the pages outside the app shell
  // (legal, support, Staff Hub, admin, Rider Social, map-beta). A visit with
  // none of those carve-outs is sent to the marketing page instead of the
  // app shell, and this origin's own installed-app cache is cleared so an
  // existing PWA install stops behaving like an app too.
  const RIDER_COMMS_MARKETING_URL = 'https://btslabs.co.uk/apps/rider-comms/';

  function hasRequiredWebEntryPoint() {
    const params = new URLSearchParams(location.search);
    if (params.has('resetToken') || params.has('verifyToken')) return true;
    if (/^#chat:/.test(location.hash)) return true;
    if (rideCodeFromInviteText(location.hash)) return true;
    return false;
  }

  async function retireWebApp() {
    clearTimeout(launchSplashTimer);
    hideLaunchSplash();
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        // Only this origin's own app-shell cache; /staff/ keeps its own.
        await Promise.all(keys.filter((key) => key.startsWith('rider-comms-pwa-v')).map((key) => caches.delete(key)));
      }
    } catch {
      // Best effort: an unregister/cache failure must not block the redirect.
    }
    location.replace(RIDER_COMMS_MARKETING_URL);
  }

  async function init() {
    if (!hasRequiredWebEntryPoint()) {
      await retireWebApp();
      return;
    }
    // Last resort if start-up stalls before it reaches a screen.
    launchSplashTimer = setTimeout(hideLaunchSplash, 12000);
    const passwordResetToken = consumePasswordResetLink();
    if (passwordResetToken) {
      wireAuthForms(passwordResetToken);
      showAuthScreen();
      return;
    }
    const verification = await consumeEmailVerificationLink();
    if (!session) {
      wireAuthForms();
      showAuthScreen(true);
      if (verification) {
        const notice = $('#authNotice');
        notice.textContent = verification.message;
        notice.classList.toggle('error', !verification.ok);
        notice.hidden = false;
      }
      return;
    }
    try {
      const identity = await apiFetch('GET', '/auth/me');
      if (identity.riderId !== session.riderId) {
        clearSession();
        location.reload();
        return;
      }
      const rememberedSession = localStorage.getItem(SESSION_KEY) !== null;
      saveSession({ ...session, emailVerified: Boolean(identity.emailVerified) }, rememberedSession);
      // Accounts created before the current Terms agree once before the app
      // opens (App Store guideline 1.2 parity with the iPhone app).
      if (identity.termsAccepted === false) await requireTermsAgreement(identity.termsVersion);
    } catch (error) {
      // A 401 has already signed out and reloaded (apiFetch).
      if (!(error instanceof ApiError) || error.status === 401) return;
      if (!sessionCheckUnreachable(error)) {
        wireAuthForms();
        showAuthScreen();
        const notice = $('#authNotice');
        notice.textContent = 'Your saved session couldn’t be checked. Sign in again.';
        notice.classList.add('error');
        notice.hidden = false;
        return;
      }
      // No signal at launch (a lay-by, a car park), or the server is down:
      // a signed-in rider still gets the map and navigation. The server
      // checks the token on every request, and a revoked one signs out
      // through apiFetch's 401 handling. Native: AuthProvider does the same.
      recheckSavedSession();
    }
    applyAuthenticatedIdentity(session.riderId, state.profile.displayName || session.riderId);
    // Public Nearby is opt-in per running app session. Persisted UI state is
    // never authority to restart location publication or microphone capture
    // after a reload/cold launch; clear any prior presence lease instead.
    const hadPersistedPublicLive = state.publicLive === true;
    state.publicLive = false;
    state.activeRide = null;
    persist();
    await refreshActiveRide();
    if (hadPersistedPublicLive) {
      try { await apiFetch('DELETE', '/presence'); } catch { /* Lease expires server-side. */ }
    }
    hideAuthScreen();
    startApp();
    restoreQueuedHazardReports();
    await loadProfile();
    await loadBillingStatus();
    if (verification) showToast(verification.message);
  }

  void init();
})();
