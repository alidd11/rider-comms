// Part of docs/app.js. 18 of 20: Google Map setup, service worker and UI event wiring. Edit here, then run `npm run build:pwa-app`.
  // Maps JS reads colorScheme only when a map is created, and a home-screen
  // app can stay open from the afternoon into the night. So the map records
  // which way it was built, and when sunset or sunrise passes it is rebuilt
  // in place: same camera, same markers and route, new colours.
  let mapBuiltDarkOutside = false;
  let mapSchemeTimer;
  // Weak references: a marker the app has let go of drops out by itself,
  // while a route line kept for reuse is still found when it's re-attached.
  const mapOverlays = new Set();
  /** Remembers a marker, line or layer so a rebuilt map can take it over. */
  function trackMapOverlay(overlay) {
    if (overlay) mapOverlays.add(typeof WeakRef === 'function' ? new WeakRef(overlay) : { deref: () => overlay });
    return overlay;
  }

  /** Navigation cards match the map: white by day, dark at night. */
  function syncMapDayClass() {
    document.documentElement.classList.toggle('map-day', !prefersDarkMode() && !mapBuiltDarkOutside);
  }

  function createGoogleMap(element, camera, darkOutside) {
    mapBuiltDarkOutside = darkOutside;
    syncMapDayClass();
    const created = new google.maps.Map(element, {
      ...camera,
      disableDefaultUI: true,
      // The web map does not need hardware-keyboard navigation. Disabling it
      // also removes Google's optional "Keyboard shortcuts" footer control
      // while leaving Google's required map attribution untouched.
      keyboardShortcuts: false,
      gestureHandling: 'greedy',
      clickableIcons: false,
      // A div-backed Maps JavaScript map otherwise defaults to the raster
      // renderer, which ignores the pitched/heading camera used by navigation.
      // Force Google's vector/WebGL renderer so navigation can use genuine
      // provider-native perspective and close-zoom 3D building geometry.
      renderingType: google.maps.RenderingType.VECTOR,
      tiltInteractionEnabled: true,
      headingInteractionEnabled: true,
      isFractionalZoomEnabled: true,
      mapTypeId: 'roadmap',
      // Dark basemap from sunset to sunrise, whatever the phone's theme.
      colorScheme: darkOutside ? 'DARK' : 'FOLLOW_SYSTEM',
      backgroundColor: prefersDarkMode() || darkOutside ? '#080d10' : '#f2f5f6',
    });
    created.addListener?.('dragstart', () => {
      if (!navSteps.length) return;
      navFollowing = false;
      stopNavigationCameraAnimation();
      updateNavigationPositionIcon();
      updateNavigationControls();
    });
    wireDropPin(created, element);
    return created;
  }

  function refreshMapColorScheme() {
    if (!map || usingFallbackMap || !window.google?.maps?.Map) return;
    const here = latestDevicePosition?.coords;
    const darkOutside = isDarkOutside(
      Number.isFinite(here?.latitude) ? here.latitude : 51.564,
      Number.isFinite(here?.longitude) ? here.longitude : -new Date().getTimezoneOffset() / 4,
    );
    if (darkOutside === mapBuiltDarkOutside) return;
    // A phone in dark mode already has a dark map either way.
    if (prefersDarkMode()) { mapBuiltDarkOutside = darkOutside; syncMapDayClass(); return; }
    const previous = map;
    const centre = previous.getCenter?.();
    const camera = {
      center: centre ? { lat: centre.lat(), lng: centre.lng() } : { lat: 51.564, lng: -0.106 },
      zoom: previous.getZoom?.() ?? previous.zoom ?? 15,
      heading: previous.getHeading?.() ?? 0,
      tilt: previous.getTilt?.() ?? 0,
    };
    const element = $('#googleMap');
    const fresh = element.cloneNode(false);
    element.replaceWith(fresh);
    map = createGoogleMap(fresh, camera, darkOutside);
    for (const ref of mapOverlays) {
      const overlay = ref.deref();
      if (!overlay) mapOverlays.delete(ref);
      else if (overlay.getMap?.() === previous) overlay.setMap(map);
    }
    window.google.maps.event?.clearInstanceListeners?.(previous);
  }

  function initialiseGoogleMap() {
    // Render immediately even when GPS is unavailable, but never present the
    // London fallback as the rider's own position. If the already-granted
    // location watcher resolved before Maps finished loading, start directly
    // from that real fix instead.
    const fallbackCentre = { lat: 51.564, lng: -0.106 };
    const liveCentre = latestDevicePosition
      ? { lat: latestDevicePosition.coords.latitude, lng: latestDevicePosition.coords.longitude }
      : null;
    const centre = liveCentre || fallbackCentre;
    // Dark basemap from sunset to sunrise. Without a fix yet, the time zone
    // gives the longitude closely enough to place sunset; refreshMapColorScheme
    // rebuilds the map when sunset or sunrise passes while it is open.
    const darkOutside = isDarkOutside(
      liveCentre ? liveCentre.lat : fallbackCentre.lat,
      liveCentre ? liveCentre.lng : -new Date().getTimezoneOffset() / 4,
    );
    map = createGoogleMap($('#googleMap'), { center: centre, zoom: liveCentre ? 15 : 14 }, darkOutside);
    if (!mapSchemeTimer) {
      mapSchemeTimer = setInterval(refreshMapColorScheme, 60_000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshMapColorScheme();
      });
    }
    usingFallbackMap = false;
    // Keep the start-up splash up until the first map tiles have drawn.
    if (google.maps.event?.addListenerOnce) google.maps.event.addListenerOnce(map, 'tilesloaded', hideLaunchSplash);
    else hideLaunchSplash();
    $('#fallbackMap').hidden = true;
    $('#fallbackMarkers').hidden = true;
    $('#hazardMarkers').hidden = true;
    $('#mapError').hidden = true;
    renderMapStatus();
    initPlaceSearch();
    if (liveCentre) {
      userMapMarker = addMapMarker({ ...state.profile, displayName: state.profile.displayName }, liveCentre, true);
      mapCentredOnLiveLocation = true;
    }
    renderMapRiders();
    renderMapHazards();

  }

  function addMapMarker(person, position, current, status) {
    const marker = trackMapOverlay(new google.maps.Marker({
      map,
      position,
      title: current ? 'Your location' : person.displayName,
      icon: riderAvatarMapIcon(person, current, status),
      label: current ? null : riderMarkerLabel(person.displayName, null),
      zIndex: current ? 10 : 5,
    }));
    marker.addListener('click', () => selectRider(person.riderId, visibleMapRiders()));
    return marker;
  }

  // Riders lose signal on the road. Say so, instead of leaving the map and
  // chat looking frozen. navigator.onLine is only a hint, so this shows just
  // while the browser itself reports no connection.
  function watchConnection() {
    const sync = () => { $('#offlineBanner').hidden = navigator.onLine !== false; };
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    sync();
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      location.reload();
    });
    // Tapping a notification while the app is open (docs/sw.js).
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'open-route') void openAppRoute(event.data.route);
    });
    navigator.serviceWorker.register('./sw.js').then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) $('#updateBanner').hidden = false;
      const watch = (worker) => worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) $('#updateBanner').hidden = false;
      });
      watch(registration.installing);
      registration.addEventListener('updatefound', () => watch(registration.installing));
      // update() rejects when the network drops (common on a bike); the next
      // visit tries again, so a failure needs no handling.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') registration.update().catch(() => {}); });
      $('#reloadApp').addEventListener('click', () => registration.waiting?.postMessage({ type: 'SKIP_WAITING' }));
    }).catch(() => {});
  }

  // The menu behind the rider's avatar on the map: profile, Routes,
  // plan, Settings and help. Routes and Settings aren't tabs any more.
  let appMenuTrigger = null;

  // Rider Social, the photo and Reels app on the same accounts. Shown in the
  // menu only to riders the server lets in (native: MenuScreen).
  const RIDER_SOCIAL_URL = 'https://social-web-preview-preview.up.railway.app';
  let socialAccessCheck = 0;
  // The session the server last let into Social. The entry shows straight
  // away for it, so the menu doesn't flicker on every open while the check
  // runs; a refusal hides it again.
  let socialAllowedToken = null;
  async function showSocialEntryIfAllowed() {
    const check = ++socialAccessCheck;
    const token = session?.token;
    const entry = $('#appMenuSocial');
    entry.hidden = !token || socialAllowedToken !== token;
    if (!token) return;
    try {
      await apiFetch('GET', '/social/bootstrap');
      if (check !== socialAccessCheck || session?.token !== token) return;
      socialAllowedToken = token;
      if (!$('#appMenu').hidden) {
        entry.hidden = false;
        requestAnimationFrame(syncAppMenuScrollability);
      }
    } catch (error) {
      // A refusal hides the shortcut. Timeout, throttling and outages preserve
      // only this session's last answer; Social still enforces access itself.
      if (check === socialAccessCheck && session?.token === token && error instanceof ApiError
          && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
        socialAllowedToken = null;
        entry.hidden = true;
        requestAnimationFrame(syncAppMenuScrollability);
      }
    }
  }

  let screenOpenedFromMenu = null;
  let reopenMenuOnMap = false;
  let sheetOpenedFromMenu = false;

  function setScreenOpenedFromMenu(screen) {
    screenOpenedFromMenu = screen;
    const label = screen ? 'Back to menu' : 'Back to map';
    $$('[data-back-to-map]').forEach((button) => button.setAttribute('aria-label', label));
  }

  /** After going back from a page or sheet opened from the menu, show the menu again. */
  function reopenMenuIfDue() {
    if (!reopenMenuOnMap || state.screen !== 'map') return;
    reopenMenuOnMap = false;
    requestAnimationFrame(() => {
      // Never while riding: the menu would only answer with the safety notice.
      if (window.RiderMovementSafety.isLockedForSafety(movementState)) return;
      if (state.screen === 'map' && $('#appMenu').hidden && $('#sheetBackdrop').hidden) openAppMenu();
    });
  }

  function syncAppMenuScrollability() {
    const menu = $('#appMenu');
    if (menu.hidden) return;
    // Decide from actual content height, never just an assumed device model:
    // short screens and enlarged text must keep every destination reachable.
    menu.classList.remove('app-menu-needs-scroll');
    menu.classList.toggle('app-menu-needs-scroll', menu.scrollHeight > menu.clientHeight + 2);
  }

  function openAppMenu() {
    renderMenuRideStats();
    if (window.RiderMovementSafety.isLockedForSafety(movementState)) {
      showToast('Controls stay locked until Rider Comms confirms you are stationary.');
      return;
    }
    appMenuTrigger = document.activeElement;
    renderProfile();
    void showSocialEntryIfAllowed();
    pushOverlayGuard();
    $('#appMenu').hidden = false;
    $('#appMenu').scrollTop = 0;
    requestAnimationFrame(syncAppMenuScrollability);
    $('#app')?.setAttribute('inert', '');
    document.documentElement.classList.add('app-menu-open');
    $('#closeAppMenu').focus({ preventScroll: true });
  }

  function closeAppMenu({ restoreFocus = true } = {}) {
    if ($('#appMenu').hidden) return;
    $('#appMenu').hidden = true;
    $('#appMenu').classList.remove('app-menu-needs-scroll');
    $('#app')?.removeAttribute('inert');
    document.documentElement.classList.remove('app-menu-open');
    if (restoreFocus) appMenuTrigger?.focus?.();
    appMenuTrigger = null;
  }

  function bindEvents() {
    $('#mapAvatarButton').addEventListener('click', openAppMenu);
    $('#closeAppMenu').addEventListener('click', () => closeAppMenu());
    $('#appMenu').addEventListener('keydown', (event) => { if (event.key === 'Escape') closeAppMenu(); });
    window.addEventListener('resize', () => {
      if (!$('#appMenu').hidden) requestAnimationFrame(syncAppMenuScrollability);
    });
    // Account entitlement and dynamic font/layout changes can alter the
    // number or height of rows without a viewport resize.
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        if (!$('#appMenu').hidden) requestAnimationFrame(syncAppMenuScrollability);
      });
      $$('#appMenu > *').forEach((child) => observer.observe(child));
    }
    $('#appMenuViewProfile').addEventListener('click', () => { closeAppMenu({ restoreFocus: false }); openSheet('myProfile'); });
    $$('[data-menu-nav]').forEach((button) => button.addEventListener('click', () => {
      closeAppMenu({ restoreFocus: false });
      navigate(button.dataset.menuNav);
      // A page opened from the menu goes back to the menu, not the bare map.
      if (state.screen === button.dataset.menuNav) setScreenOpenedFromMenu(state.screen);
    }));
    $('#appMenuSocial').addEventListener('click', () => {
      closeAppMenu({ restoreFocus: false });
      window.open(RIDER_SOCIAL_URL, '_blank', 'noopener');
    });
    $$('[data-menu-sheet]').forEach((button) => button.addEventListener('click', () => {
      closeAppMenu({ restoreFocus: false });
      openSheet(button.dataset.menuSheet);
      sheetOpenedFromMenu = true;
    }));
    $$('[data-back-to-map]').forEach((button) => button.addEventListener('click', () => {
      const backToMenu = screenOpenedFromMenu !== null && screenOpenedFromMenu === state.screen;
      setScreenOpenedFromMenu(null);
      if (!backToMenu) return navigate('map');
      // navigate() may step back through history; the map's render reopens the menu.
      reopenMenuOnMap = true;
      navigate('map');
      reopenMenuIfDue();
    }));
    initMapDrawer();
    $('#navMuteBtn')?.addEventListener('click', () => {
      navMuted = !navMuted;
      if (navMuted) window.speechSynthesis?.cancel?.();
      else if (navSteps.length) renderNavStep();
      updateNavigationControls();
    });
    $('#navRecentreBtn')?.addEventListener('click', () => resumeNavigationFollowing());
    initNavigationVoiceButton();
    $('#navOverviewBtn')?.addEventListener('click', () => {
      if (navFollowing) showNavigationOverview();
      else resumeNavigationFollowing();
    });
    window.addEventListener('popstate', (event) => {
      const leftGuard = onGuardEntry;
      onGuardEntry = Boolean(event.state?.guard);
      // Back closes an open sheet, search, menu or drawer before anything else.
      if (closeTopOverlay()) return;
      // Landed on the spent entry of an overlay that closed itself (a chat
      // opened from a sheet): step past it to the screen below, and stop there.
      if (event.state?.guard) { onGuardEntry = false; history.back(); return; }
      // This press only removed the entry of an overlay already closed with
      // its own button: keep going, so no press is wasted.
      if (leftGuard) { history.back(); return; }
      const screen = location.hash.split('/')[0].slice(1) || 'map';
      if (returningToMap && screen !== 'map') { history.back(); return; }
      returningToMap = false;
      if (activeChat && location.hash !== '#friends/chat') closeChat();
      navigate(screen, false);
    });
    $('#joinRideForm').addEventListener('submit', (event) => {
      event.preventDefault();
      const code = $('#rideCode').value.trim().toUpperCase();
      if (!RIDE_CODE_PATTERN.test(code)) {
        $('#rideError').textContent = 'Enter a valid six-character ride code.';
        $('#rideError').hidden = false;
        $('#rideCode').setAttribute('aria-invalid', 'true');
        return;
      }
      $('#rideCode').setAttribute('aria-invalid', 'false');
      joinRideByCode(code);
    });
    const syncRideCodeSlots = () => {
      const code = $('#rideCode').value;
      $$('#rideCodeSlots span').forEach((slot, index) => {
        slot.textContent = code[index] || '·';
        slot.classList.toggle('filled', Boolean(code[index]));
        slot.classList.toggle('active', index === code.length && code.length < 6);
      });
    };
    $('#rideCode').addEventListener('input', (event) => {
      // No maxlength: a pasted "ABC 234", share message or invite link is
      // cleaned up here instead of being cut short first.
      event.target.value = normalizeRideCodeInput(event.target.value);
      event.target.setAttribute('aria-invalid', 'false');
      $('#rideError').hidden = true;
      syncRideCodeSlots();
      syncRideJoinButton();
    });
    $('#rideCode').addEventListener('focus', syncRideCodeSlots);
    $('#rideCode').addEventListener('blur', syncRideCodeSlots);
    syncRideCodeSlots();
    syncRideJoinButton();
    // An invite link (…#ride/join/ABC234) opens the Ride page with the code
    // filled in; the rider still taps Join.
    const openRideInvite = () => {
      const code = rideCodeFromInviteText(location.hash);
      if (!code || state.activeRide) return;
      $('#rideCode').value = code;
      syncRideCodeSlots();
      syncRideJoinButton();
      history.replaceState({ screen: 'ride' }, '', '#ride');
      navigate('ride', false);
    };
    openRideInvite();
    window.addEventListener('hashchange', openRideInvite);
    $('#createRideBtn').addEventListener('click', createRide);
    $('#rideHostAllowanceRetry').addEventListener('click', refreshRideHostAllowance);
    $('#leaveRideBtn').addEventListener('click', endRide);
    $('#activeRideLocationConsent').addEventListener('change', (event) => {
      void setRideLocationSharing(event.target.checked);
    });
    $('#rideRoster').addEventListener('click', (event) => {
      const safety = event.target.closest?.('[data-rider-safety]');
      if (safety) {
        const riderId = safety.dataset.riderSafety;
        const person = state.activeRide?.members?.find((member) => member.riderId === riderId) || { riderId, displayName: 'Rider', handle: '' };
        openRiderSafetyMenu(person, 'the ride roster');
        return;
      }
      const button = event.target.closest?.('[data-remove-ride-member]');
      if (!button) return;
      void removeRideMemberFromActiveRide(button.dataset.removeRideMember);
    });
    $('#shareRideBtn').addEventListener('click', shareRide);
    $('#rideShareTop').addEventListener('click', shareRide);
    $('#copyRideCode').addEventListener('click', async () => { try { await navigator.clipboard.writeText(state.activeRide.code); haptic('success'); showToast('Ride code copied.'); } catch { shareRide(); } });
    $('#openRideMap').addEventListener('click', () => navigate('map'));
    $('#ridePill').addEventListener('click', () => navigate('ride'));
    $('#regroupChip')?.addEventListener('click', showRegroupPoint);
    $('#friendSearch').addEventListener('input', renderFriends);
    $('#chatBack').addEventListener('click', () => {
      if (location.hash === '#friends/chat') history.back();
      else closeChat();
    });
    $('#chatHideoutPlan').addEventListener('click', openPlanHideoutSheet);
    $('#chatSafety').addEventListener('click', () => { if (activeChat) openFriendSafetyActions(activeChat); });
    $('#chatRetry').addEventListener('click', () => void loadChatMessages({ showLoading: true }));
    $('#friendsRetry').addEventListener('click', () => {
      friendsLoadState = 'loading';
      friendsLoadError = '';
      renderFriends();
      void loadFriendsData();
    });
    $('#chatLoadOlder').addEventListener('click', () => void loadChatMessages({ older: true }));
    $('#chatComposer').addEventListener('submit', (event) => { event.preventDefault(); submitChatMessage(); });
    // Installed iOS can leave the document panned after the keyboard closes,
    // shifting the chat; return to the top once focus leaves the composer.
    $('#chatInput').addEventListener('blur', () => {
      requestAnimationFrame(() => {
        if (window.scrollY > 0) window.scrollTo(0, 0);
      });
    });
    $('#chatInput').addEventListener('input', noteChatTyping);
    let bubblePressTimer = null;
    $('#chatMessages').addEventListener('contextmenu', (event) => {
      const row = event.target.closest?.('[data-message-id]');
      if (!row) return;
      event.preventDefault();
      openBubbleMenu(row, event.clientX, event.clientY);
    });
    $('#chatMessages').addEventListener('pointerdown', (event) => {
      const row = event.target.closest?.('[data-message-id]');
      if (!row || event.pointerType === 'mouse') return;
      clearTimeout(bubblePressTimer);
      bubblePressTimer = setTimeout(() => openBubbleMenu(row, event.clientX, event.clientY), 450);
    });
    ['pointerup', 'pointercancel', 'pointermove'].forEach((type) => $('#chatMessages').addEventListener(type, (event) => {
      if (type === 'pointermove' && Math.abs(event.movementY) < 4) return;
      clearTimeout(bubblePressTimer);
    }));
    $('#chatBubbleMenu').addEventListener('click', (event) => {
      const action = event.target.closest?.('[data-bubble-action]')?.dataset.bubbleAction;
      if (action) void runBubbleAction(action);
    });
    document.addEventListener('pointerdown', (event) => {
      if (!$('#chatBubbleMenu').hidden && !event.target.closest?.('#chatBubbleMenu')) closeBubbleMenu();
    });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('#chatBubbleMenu').hidden) closeBubbleMenu(); });
    $('#chatInput').addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitChatMessage(); }
    });
    $('#addFriendToggle').addEventListener('click', () => { $('#addFriendForm').hidden = !$('#addFriendForm').hidden; if (!$('#addFriendForm').hidden) $('#friendId').focus(); });
    $('#friendInviteAdd')?.addEventListener('click', () => {
      $('#addFriendForm').hidden = false;
      $('#friendId').focus();
    });
    $('#friendInviteShare')?.addEventListener('click', async () => {
      const text = `Add me on Rider Comms: ${state.profile.handle}`;
      try {
        if (navigator.share) await navigator.share({ text });
        else { await navigator.clipboard.writeText(state.profile.handle); haptic('success'); showToast('Handle copied.'); }
      } catch { /* Share sheet dismissed. */ }
    });
    $('#friendEmptyAdd')?.addEventListener('click', () => {
      $('#addFriendForm').hidden = false;
      $('#friendId').focus();
    });
    $('#addFriendForm').addEventListener('submit', (event) => {
      event.preventDefault();
      // The @ is shown as a fixed prefix; preserve raw Rider IDs while
      // normalising a typed or pasted handle to the server format.
      const raw = $('#friendId').value.trim().toLowerCase();
      const entered = raw.replace(/^@+/, '');
      // A typed @ always means a handle (handles may themselves start with
      // "rider_"); otherwise a Rider ID-shaped entry is taken as one.
      const input = !raw.startsWith('@') && /^rider_[a-z0-9_]{4,30}$/.test(entered) ? entered : `@${entered}`;
      const isHandle = /^@[a-z0-9_]{3,24}$/.test(input);
      const isRiderId = /^rider_[a-z0-9_]{4,30}$/.test(input);
      if (!entered || (!isHandle && !isRiderId)) { $('#friendFeedback').textContent = 'Enter their handle or their full Rider ID.'; return; }
      if (input === state.profile.riderId || input === state.profile.handle.toLowerCase()) { $('#friendFeedback').textContent = FRIEND_REQUEST_ERROR_MESSAGES.cannot_friend_yourself; return; }
      $('#friendFeedback').textContent = 'Sending…';
      sendFriendRequest(input);
      $('#friendId').value = '';
    });
    $$('[data-sheet]').forEach((button) => button.addEventListener('click', () => openSheet(button.dataset.sheet)));
    $('#completeProfilePrompt')?.addEventListener('click', () => openSheet('profile'));
    const openHazardReport = () => {
      pendingHazardReportPosition = null;
      captureHazardReportPosition();
      openSheet('reportHazard');
    };
    $('#reportHazardBtn').addEventListener('click', openHazardReport);
    $('#hudHazardBtn').addEventListener('click', openHazardReport);
    $('#navReportBtn').addEventListener('click', openHazardReport);
    $('#navStopsBtn')?.addEventListener('click', () => openSheet('stopsOnTheWay'));
    $('#hudMuteBtn').addEventListener('click', () => void toggleVoiceMute());
    $('#closeSheet').addEventListener('click', sheetBack);
    $('#closeSheetAll').addEventListener('click', () => closeSheet());
    $('#sheetBackdrop').addEventListener('click', (event) => { if (event.target === $('#sheetBackdrop')) closeSheet(); });
    document.addEventListener('keydown', (event) => {
      // A native <dialog> is above the Settings sheet: it owns Escape and
      // Tab focus while open. Never navigate the sheet under the map beta.
      if ($('#riderMapBetaDialog')?.open) return;
      if ($('#sheetBackdrop').hidden) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        sheetBack();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = $$('button:not([disabled]),input:not([disabled]),select:not([disabled]),a[href]', $('.sheet'));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === $('.sheet')) {
        event.preventDefault();
        last.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    $('#locateBtn').addEventListener('click', locate);
    $('#joinNearbyBtn').addEventListener('click', () => { haptic('tap'); toggleNearby(); });
    $('#voiceStatusBtn').addEventListener('click', toggleVoiceMute);
    $('#rideVoiceStatus').addEventListener('click', toggleRideVoice);
    $('#endNavBtn').addEventListener('click', () => { haptic('tap'); finishNavigation(false); });
    $('#navTripToggle').addEventListener('click', () => { haptic('select'); setNavTripDetailsOpen($('#navTripDetails').hidden); });
    $('#navTripEnd').addEventListener('click', () => { haptic('tap'); finishNavigation(false); });
    $('#navTripShare').addEventListener('click', () => void shareNavigationEta());
    $('#navTripAddStop').addEventListener('click', () => { setNavTripDetailsOpen(false); openSheet('stopsOnTheWay'); });
    $('#navTripSkipStop')?.addEventListener('click', () => { setNavTripDetailsOpen(false); haptic('select'); skipNavStop(); });
  }

  // --- Auth screen -----------------------------------------------------
  // Real signup/login against the backend's Postgres-backed accounts
  // (POST /auth/signup, POST /auth/login) — the app has no fixed local
  // identity anymore; every rider signs in for real before seeing the app.

  const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

  let authSplashTimer;
  let launchSplashTimer;
