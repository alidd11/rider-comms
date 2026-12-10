// Part of docs/app.js. 3 of 20: Marker animation, persisted state, avatars and tab navigation. Edit here, then run `npm run build:pwa-app`.
  function tickAnimatedMarkers() {
    animatedMarkersFrame = undefined;
    if (animatedMarkers.size === 0) return;
    const now = Date.now();
    for (const { marker, animator } of animatedMarkers.values()) {
      const position = animator.positionAt(now);
      marker.setPosition({ lat: position.lat, lng: position.lon });
    }
    animatedMarkersFrame = requestAnimationFrame(tickAnimatedMarkers);
  }

  function ensureMarkerAnimationLoop() {
    if (animatedMarkersFrame === undefined) animatedMarkersFrame = requestAnimationFrame(tickAnimatedMarkers);
  }

  /** Registers/updates `marker` under `key` and glides it to `{lat,lng}` over `durationMs`. */
  function glideMarkerTo(key, marker, latLng, durationMs, nowMs) {
    const target = { lat: latLng.lat, lon: latLng.lng };
    let entry = animatedMarkers.get(key);
    if (!entry) {
      entry = { marker, animator: new PositionAnimator(target) };
      animatedMarkers.set(key, entry);
    } else {
      entry.marker = marker;
      entry.animator.moveTo(target, durationMs, nowMs);
    }
    ensureMarkerAnimationLoop();
  }

  /** Registers/updates `marker` under `key`, jumping immediately with no glide (a marker's first fix). */
  function snapMarkerTo(key, marker, latLng) {
    const target = { lat: latLng.lat, lon: latLng.lng };
    const entry = animatedMarkers.get(key);
    if (entry) {
      entry.marker = marker;
      entry.animator.reset(target);
    } else {
      animatedMarkers.set(key, { marker, animator: new PositionAnimator(target) });
    }
  }

  function removeAnimatedMarker(key) {
    animatedMarkers.delete(key);
  }
  let destinationMarker;
  let navigationTrafficLayer;

  // Both clients must remain disabled until the feature is ready to launch.
  const TOLLS_EXEMPTIONS_RELEASED = false;
  // Keep these IDs aligned with mobile/src/tollExemptionPreference.ts.
  const TOLL_EXEMPTION_OPTIONS = [
    ['london_congestion', 'London Congestion Charge'],
    ['london_ulez', 'London ULEZ'],
    ['blackwall_silvertown', 'Blackwall & Silvertown tunnels'],
    ['dart_charge', 'Dartford Crossing'],
  ];
  function loadState() {
    try {
      const stored = JSON.parse(localStorage.getItem(stateStorageKey()) || 'null');
      if (!stored || typeof stored !== 'object') return structuredClone(DEFAULT_STATE);
      const storedProfile = stored.profile && typeof stored.profile === 'object' ? stored.profile : {};
      const legacySocialVisibility = storedProfile.socialsVisibility || 'friends';
      return {
        ...structuredClone(DEFAULT_STATE),
        ...stored,
        rideSafeEnabled: stored.rideSafeEnabled !== false,
        navigationProvider: navigationProvider(stored.navigationProvider),
        avoidHighways: stored.avoidHighways === true,
        avoidTolls: stored.avoidTolls === true,
        avoidFerries: stored.avoidFerries === true,
        tollExemptions: Array.isArray(stored.tollExemptions)
          ? TOLL_EXEMPTION_OPTIONS.filter(([id]) => stored.tollExemptions.includes(id)).map(([id]) => id)
          : [],
        spokenDirections: stored.spokenDirections !== false,
        vehicleCategory: RIDER_VEHICLE_OPTIONS.some(([option]) => option === stored.vehicleCategory) ? stored.vehicleCategory : 'motorcycle_large',
        unit: storedProfile.unitSystem === 'km' ? 'km' : storedProfile.unitSystem === 'mi' ? 'mi' : stored.unit === 'km' ? 'km' : 'mi',
        profile: {
          ...DEFAULT_STATE.profile,
          ...storedProfile,
          instagramVisibility: storedProfile.instagramVisibility || legacySocialVisibility,
          tiktokVisibility: storedProfile.tiktokVisibility || legacySocialVisibility,
        },
        friends: Array.isArray(stored.friends) ? stored.friends : structuredClone(DEFAULT_STATE.friends),
        requests: Array.isArray(stored.requests) ? stored.requests : structuredClone(DEFAULT_STATE.requests),
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function persist() {
    localStorage.setItem(stateStorageKey(), JSON.stringify(state));
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  }

  function avatar(person, className = '') {
    const preset = avatarPreset(person.avatarId);
    return `<span class="avatar ${className}" style="--avatar:${preset.bg}" aria-hidden="true">${riderAvatarSvg(person.avatarId)}</span>`;
  }

  function avatarOptionsMarkup(selectedId) {
    const selectedFamily = getAvatarFamily(selectedId);
    const familyTabs = AVATAR_FAMILIES.map((family) => {
      const active = family.id === selectedFamily;
      return `<button type="button" class="avatar-family-tab${active ? ' active' : ''}" data-avatar-family-tab="${family.id}" role="tab" aria-selected="${active}">${escapeHtml(family.label)}</button>`;
    }).join('');
    const panels = AVATAR_FAMILIES.map((family) => {
      const active = family.id === selectedFamily;
      const options = AVATAR_PRESETS.filter((preset) => preset.family === family.id).map((preset) => {
        const selected = preset.id === selectedId;
        return `<button type="button" class="avatar-picker-option${selected ? ' selected' : ''}" data-avatar-option="${preset.id}" role="radio" aria-checked="${selected}" aria-label="${escapeHtml(preset.label)} avatar"><span class="avatar avatar-lg" style="--avatar:${preset.bg}">${riderAvatarSvg(preset.id, { selected })}</span><span class="avatar-picker-label">${escapeHtml(preset.label)}</span>${selected ? '<span class="avatar-picker-check">✓</span>' : ''}</button>`;
      }).join('');
      return `<div class="avatar-family-panel" data-avatar-family-panel="${family.id}"${active ? '' : ' hidden'}><div class="avatar-picker-grid" role="radiogroup" aria-label="${escapeHtml(family.label)} avatars">${options}</div></div>`;
    }).join('');
    return `<div class="avatar-family-tabs" role="tablist" aria-label="Avatar type">${familyTabs}</div>${panels}`;
  }

  function setAvatarPickerFamily(familyId) {
    const body = $('#sheetBody');
    if (!body || !AVATAR_FAMILIES.some((family) => family.id === familyId)) return;
    body.querySelectorAll('[data-avatar-family-tab]').forEach((button) => {
      const active = button.dataset.avatarFamilyTab === familyId;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
    body.querySelectorAll('[data-avatar-family-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.avatarFamilyPanel !== familyId;
    });
  }

  function setAvatarPickerOpen(open) {
    const picker = $('#avatarPicker');
    const button = $('#changeAvatarBtn');
    if (!picker || !button) return;
    picker.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Done' : 'Change avatar';
  }

  async function selectProfileAvatar(avatarId) {
    if (!AVATAR_PRESET_BY_ID[avatarId] || avatarId === state.profile.avatarId) return;
    // Re-rendering the page must not drop anything typed but not yet saved.
    const draftIds = ['editName', 'editHandle', 'editBio', 'editInstagram', 'editTiktok', 'sheetInstagramVisibility', 'sheetTiktokVisibility'];
    const drafts = Object.fromEntries(draftIds.map((id) => [id, document.getElementById(id)?.value]));
    const saved = await patchProfile({ avatarId });
    if (!saved) return;
    showToast('Avatar updated.');
    openSheet('profile');
    // Keep the picker open on the family just chosen from.
    setAvatarPickerOpen(true);
    setAvatarPickerFamily(getAvatarFamily(avatarId));
    for (const [id, value] of Object.entries(drafts)) {
      const field = document.getElementById(id);
      if (field && value !== undefined) field.value = value;
    }
  }

  function icon(name) {
    return `<svg aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function hideAppNotification() {
    const notification = $('#appNotification');
    if (!notification) return;
    notification.hidden = true;
    notification.dataset.tone = '';
    clearTimeout(notificationTimer);
  }

  // Compatibility name retained while existing flows migrate. This is now a
  // proper, accessible in-app notification rather than a transient toast.
  /** tone: 'error' or 'info'. Pass it whenever the wording could mislead
   * the guess below ("Maya blocked." is a success, not an error). */
  function showToast(message, tone) {
    const notification = $('#appNotification');
    if (!notification) return;
    const text = notification.querySelector('[data-notification-message]');
    if (!text) return;
    const value = String(message || '').trim();
    // A GPS timeout can happen while browsing unrelated screens. Those
    // screens already expose Ride-safe status at the bottom, so repeating it
    // as a global alert obscures content and makes the app feel broken.
    if (state.screen !== 'map' && /Finding your location took too long/i.test(value)) return;
    const isError = tone ? tone === 'error' : /couldn’t|could not|can’t|can't|cannot|isn’t|failed|unavailable|blocked|expired|needed|try again|off\b/i.test(value);
    text.textContent = value;
    notification.setAttribute('role', isError ? 'alert' : 'status');
    notification.setAttribute('aria-live', isError ? 'assertive' : 'polite');
    notification.dataset.tone = isError ? 'error' : 'info';
    notification.hidden = false;
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(hideAppNotification, isError ? 7000 : 4500);
  }

  $('#closeAppNotification')?.addEventListener('click', hideAppNotification);

  // History model: the map is home, and every other screen sits one step
  // above it. Going back to the map steps back rather than stacking another
  // map entry; moving between Ride, Friends, Routes and Settings replaces the
  // entry. An open overlay (sheet, menu, search, the expanded drawer) adds a
  // guard entry, so the phone's back gesture closes it before leaving.
  let returningToMap = false;
  // Whether the current history entry is an overlay guard. One left behind
  // by an overlay closed with its own button is skipped on the next back.
  let onGuardEntry = false;

  function pushOverlayGuard() {
    if (!history.state?.guard) history.pushState({ ...(history.state || { screen: state.screen }), guard: true }, '', location.href);
    onGuardEntry = true;
  }

  function anyOverlayOpen() {
    return !$('#sheetBackdrop').hidden || !$('#searchScreen').hidden || !$('#appMenu').hidden || $('#mapDrawer')?.dataset.state === 'open';
  }

  // Back closes the topmost overlay (a settings page steps up one level).
  function closeTopOverlay() {
    if (!$('#sheetBackdrop').hidden) sheetBack();
    else if (!$('#searchScreen').hidden) closeSearchScreen();
    else if (!$('#appMenu').hidden) closeAppMenu();
    else if ($('#mapDrawer')?.dataset.state === 'open') toggleMapDrawer(false);
    else return false;
    if (anyOverlayOpen()) pushOverlayGuard();
    return true;
  }

  function navigate(screen, push = true) {
    if (!['map', 'ride', 'routes', 'friends', 'settings'].includes(screen)) screen = 'map';
    if (window.RiderMovementSafety.isLockedForSafety(movementState) && !['map', 'ride'].includes(screen)) {
      screen = state.activeRide ? 'ride' : 'map';
      showToast('Controls stay locked until Rider Comms confirms you are stationary.');
    }
    const previous = state.screen;
    if (push && screen === 'map' && previous !== 'map' && history.state?.overMap) {
      // The map is the entry below: step back to it (popstate renders it).
      returningToMap = true;
      history.back();
      return;
    }
    state.screen = screen;
    // Lets CSS adapt floating controls to the screen (e.g. the ride pill).
    document.documentElement.dataset.activeScreen = screen;
    persist();
    [...document.querySelectorAll('.screen')].forEach((item) => item.classList.toggle('active', item.dataset.screen === screen));
    if (push && location.hash !== `#${screen}`) {
      const entry = { screen, overMap: screen !== 'map' && (previous === 'map' || Boolean(history.state?.overMap)) };
      // Screen to screen above the map, or over a spent overlay entry:
      // replace, so the map stays one step back.
      if (history.state?.guard || (previous !== 'map' && screen !== 'map')) history.replaceState(entry, '', `#${screen}`);
      else history.pushState(entry, '', `#${screen}`);
      onGuardEntry = false;
    }
    document.title = `${screen[0].toUpperCase() + screen.slice(1)} · Rider Comms`;
    window.scrollTo(0, 0);
    syncMovementSafetyBanner();
    if (screen === 'map') { renderMapRiders(); refreshNearbyHazards(); }
    syncHazardRefresh(screen === 'map');
    if (screen === 'friends') loadFriendsData();
    if (screen === 'ride') {
      refreshActiveRide();
      void refreshRideHostAllowance();
    }
    if (screen === 'settings') renderSettingsList();
    // Leaving the page another way forgets that it came from the menu.
    if (screenOpenedFromMenu !== null && screen !== screenOpenedFromMenu) setScreenOpenedFromMenu(null);
    if (screen === 'map') reopenMenuIfDue();
  }

  window.addEventListener('rider-comms:navigate-to', (event) => {
    const detail = event.detail;
    const lat = Number(detail?.lat);
    const lng = Number(detail?.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      showToast('That route start is unavailable.');
      return;
    }
    const label = typeof detail?.label === 'string' && detail.label.trim() ? detail.label.trim().slice(0, 120) : 'Route start';
    navigate('map');

    // Keep the destination actionable even when the Google map is still
    // loading or the app has fallen back to its non-map surface. The card
    // itself only needs the LatLng interface; once Maps becomes available,
    // upgrade the same destination to a real marker without changing intent.
    const fallbackLocation = { lat: () => lat, lng: () => lng };
    showDestinationCard(fallbackLocation, label, 'Curated route start');

    const openOnMap = () => {
      if (!map || !window.google?.maps) return false;
      const location = new google.maps.LatLng(lat, lng);
      setDestinationMarker(location, label, 'Curated route start');
      map.panTo(location);
      map.setZoom(Math.max(map.getZoom() || 14, 14));
      return true;
    };

    if (!openOnMap()) setTimeout(openOnMap, 500);
  });

  function renderProfile() {
    const profileRiderId = $('#profileRiderId');
    if (profileRiderId) profileRiderId.textContent = state.profile.riderId;
    if (state.screen === 'settings' && $('#sheetBackdrop')?.hidden !== false) renderSettingsList();
    // The menu behind the map avatar.
    $('#appMenuName').textContent = state.profile.displayName;
    $('#appMenuHandle').textContent = state.profile.handle;
    $('#appMenuPlan').textContent = PLAN_INFO[planTier(state.profile.zoneTier)].name;
    const genericProfile = state.profile.displayName.trim().toLowerCase() === 'rider'
      || state.profile.handle.trim().toLowerCase() === '@rider';
    const completeProfilePrompt = $('#completeProfilePrompt');
    if (completeProfilePrompt) completeProfilePrompt.hidden = !genericProfile;
    document.querySelectorAll('[data-avatar]').forEach((element) => {
      const preset = avatarPreset(state.profile.avatarId);
      element.innerHTML = riderAvatarSvg(state.profile.avatarId);
      element.style.setProperty('--avatar', preset.bg);
    });
    if (userMapMarker && map && !usingFallbackMap) {
      userMapMarker.setIcon?.(riderAvatarMapIcon(state.profile, true));
    }
  }
