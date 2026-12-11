// GENERATED FILE: do not edit. Edit docs/app/*.js, then run `npm run build:pwa-app`.
(() => {
  'use strict';

  // Installed iOS PWAs can cold-start with WebKit's dynamic viewport sized
  // as though browser chrome still exists, then suddenly correct after a
  // portrait/landscape round-trip. In standalone mode use the stable 100vh
  // canvas (WebKit bug 254868's documented workaround) and reserve the real
  // safe area *inside* app chrome. VisualViewport remains separate for the
  // keyboard-sensitive chat surface.
  const standaloneMedia = window.matchMedia?.('(display-mode: standalone)');
  const visualViewport = window.visualViewport;
  const syncViewportEnvironment = () => {
    const isStandalone = standaloneMedia?.matches || window.navigator.standalone === true;
    const layoutViewportHeight = window.innerHeight;
    const visualViewportHeight = visualViewport?.height ?? layoutViewportHeight;
    const visualViewportTop = Math.max(0, visualViewport?.offsetTop ?? 0);
    const keyboardInset = Math.max(0, layoutViewportHeight - visualViewportHeight - visualViewportTop);
    const keyboardOpen = keyboardInset > 80;
    const root = document.documentElement;
    const rootScrollY = Math.max(0, window.scrollY || root.scrollTop || 0);
    const chatRootPan = root.classList.contains('chat-open') && keyboardOpen ? rootScrollY : 0;

    root.classList.toggle('pwa-standalone', Boolean(isStandalone));
    root.classList.toggle('keyboard-open', keyboardOpen);
    // Do not use 100dvh for the standalone app shell. On affected iOS builds
    // its cold-start value can be roughly one browser-toolbar shorter than the
    // Home Screen window until rotation forces WebKit to recompute it.
    const appHeight = isStandalone ? '100vh' : `${layoutViewportHeight}px`;
    root.style.setProperty('--app-vh', appHeight);
    root.style.setProperty('--visual-vh', `${visualViewportHeight}px`);
    root.style.setProperty('--visual-viewport-top', `${visualViewportTop}px`);
    // Installed iOS can pan the document itself when a textarea receives
    // focus while reporting visualViewport.offsetTop as zero. Compensate that
    // root pan only for keyboard-open chat; every other screen keeps the
    // stable app-shell viewport model.
    root.style.setProperty('--chat-root-pan', `${chatRootPan}px`);
    root.style.setProperty('--bottom-safe-area', isStandalone ? 'env(safe-area-inset-bottom, 0px)' : '0px');
  };
  const settleViewportEnvironment = () => {
    syncViewportEnvironment();
    requestAnimationFrame(() => {
      syncViewportEnvironment();
      requestAnimationFrame(syncViewportEnvironment);
    });
  };
  // Rider Comms is a portrait app. The manifest asks for portrait-primary,
  // which installed Android apps honour; installed apps on browsers with the
  // Screen Orientation API also lock it here, again after coming back from the
  // background. Ordinary tabs and iOS can't be locked, so there the existing
  // landscape layout stays as the fallback: nothing is clipped and navigation
  // and voice carry on (see ACCESSIBILITY.md, Orientation).
  function lockPortraitWhereSupported() {
    const installed = standaloneMedia?.matches || window.navigator.standalone === true;
    const lock = window.screen?.orientation?.lock;
    if (!installed || typeof lock !== 'function') return;
    lock.call(window.screen.orientation, 'portrait-primary').catch(() => {
      // Not allowed here (iOS, multitasking, some tablets): keep the fallback.
    });
  }
  // Installed iOS slides the whole app up when a text box gets focus, even
  // when the box would sit above the keyboard anyway, and sometimes leaves it
  // there after the keyboard closes. Outside chat (which follows the visual
  // viewport itself), put the app back at the top: scroll the box's own list
  // just far enough to keep it above the keyboard, and only keep the slide
  // when nothing else can show the box.
  const TEXT_FIELD = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]):not([type="file"]):not([type="color"]), textarea, [contenteditable="true"], [contenteditable=""]';
  let keyboardPanned = false;
  let rootPanFrame = 0;
  function scrollableAncestor(element) {
    for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
      const { overflowY } = getComputedStyle(node);
      if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
    }
    return null;
  }
  function settleRootPan() {
    rootPanFrame = 0;
    const root = document.documentElement;
    if (root.classList.contains('chat-open')) return;
    const panned = Math.max(0, window.scrollY || root.scrollTop || 0);
    const field = document.activeElement;
    const focusedField = field?.matches?.(TEXT_FIELD) ? field : null;
    if (focusedField && panned > 0) keyboardPanned = true;
    if (panned <= 0 || !keyboardPanned) return;
    if (!focusedField) {
      keyboardPanned = false;
      window.scrollTo(0, 0);
      return;
    }
    const visibleBottom = (visualViewport?.height ?? window.innerHeight) - 12;
    const overflow = focusedField.getBoundingClientRect().bottom + panned - visibleBottom;
    if (overflow > 0) {
      const scroller = scrollableAncestor(focusedField);
      if (!scroller || scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < overflow) return;
      scroller.scrollTop += overflow;
    }
    window.scrollTo(0, 0);
  }
  const queueRootPanCheck = () => {
    if (!rootPanFrame) rootPanFrame = requestAnimationFrame(settleRootPan);
  };
  document.addEventListener('focusin', queueRootPanCheck);
  document.addEventListener('focusout', () => setTimeout(queueRootPanCheck, 60));
  window.addEventListener('scroll', queueRootPanCheck, { passive: true });
  visualViewport?.addEventListener?.('resize', queueRootPanCheck);

  lockPortraitWhereSupported();
  settleViewportEnvironment();
  window.addEventListener('resize', syncViewportEnvironment);
  window.addEventListener('orientationchange', settleViewportEnvironment);
  window.addEventListener('pageshow', settleViewportEnvironment);
  window.addEventListener('scroll', syncViewportEnvironment, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      settleViewportEnvironment();
      lockPortraitWhereSupported();
    }
  });
  visualViewport?.addEventListener?.('resize', syncViewportEnvironment);
  visualViewport?.addEventListener?.('scroll', syncViewportEnvironment);
  standaloneMedia?.addEventListener?.('change', settleViewportEnvironment);

  const STORAGE_KEY = 'rider-comms-pwa-v4';
  // Real, persistent client session (Rider ID + bearer token issued by the
  // backend at signup/login) — this is legitimate client-side storage every
  // real app keeps, not mock data. It lives in its own key, separate from
  // STORAGE_KEY's per-device UI preferences, so logging out never has to
  // touch (or accidentally nuke) unrelated local settings.
  const SESSION_KEY = 'rider-comms-session-v1';
  // What the rider rides; Routes shows roads that suit it.
  // Each choice with its Settings group (native: riderPreferences.ts).
  const RIDER_VEHICLE_OPTIONS = [
    ['motorcycle_large', 'Motorcycle', 'Motorcycles'],
    ['motorcycle_small', 'Small motorcycle (up to 125cc)', 'Motorcycles'],
    ['scooter', 'Scooter or moped', 'Motorcycles'],
    ['car', 'Car', 'Cars and vans'],
    ['van', 'Van or motorhome', 'Cars and vans'],
  ];

  const DEFAULT_STATE = {
    screen: 'map',
    publicLive: false,
    selectedRiderId: null,
    activeRide: null,
    unit: 'mi',
    navigationProvider: 'google_maps',
    avoidHighways: false,
    avoidTolls: false,
    avoidFerries: false,
    rideSafeEnabled: true,
    // Settings → Voice and sound / Vehicle details (native: riderPreferences.ts).
    spokenDirections: true,
    vehicleCategory: 'motorcycle_large',
    profile: {
      riderId: '',
      displayName: '',
      handle: '',
      avatarId: 'ember',
      zoneTier: 'free',
      unitSystem: 'mi',
      notifyNearby: false,
      notifyInvites: true,
      notifyChat: true,
      notifyUpdates: true,
      instagram: '',
      tiktok: '',
      bio: '',
      instagramVisibility: 'friends',
      tiktokVisibility: 'friends',
      shareLocation: false,
    },
    // Billing is authoritative on the server. Keep a small cached snapshot
    // so the PWA can render the same current-plan/availability state as the
    // native client while a fresh request is in flight.
    billing: {
      tier: 'free',
      expiresAt: null,
      willRenew: false,
      purchasesEnabled: false,
    },
    friends: [],
    requests: [],
  };

  // Crowdsourced road reports, backed for real by POST /hazards
  // and GET /hazards/nearby (see backend/src/hazardStore.ts for the TTL and
  // confirm/deny hide-threshold rules). This map is just UI metadata (icon,
  // label, colour) for the real HazardType values the backend returns —
  // never mock report data.
  const HAZARD_TYPES = {
    police: { label: 'Police', color: '#2fa8d3' },
    hidden_police: { label: 'Hidden police', color: '#2fa8d3' },
    police_checkpoint: { label: 'Police checkpoint', color: '#2fa8d3' },
    camera: { label: 'Mobile speed camera', color: '#2fa8d3' },
    accident: { label: 'Accident', color: '#f0646b' },
    road_closure: { label: 'Road closure', color: '#f0646b' },
  };
  const HAZARD_TYPE_ORDER = ['police', 'hidden_police', 'police_checkpoint', 'camera', 'accident', 'road_closure'];

  // Brand-specific road report artwork from the approved Rider Comms icon
  // sheet. These are deliberately inline vectors rather than font glyphs so
  // the report sheet, selected cards, navigation alerts and map markers all
  // share the exact same visual language.
  function hazardIconInnerSvg(type) {
    switch (type) {
      case 'police':
        return '<path d="M6 20C10 13 16 9 24 9C32 9 38 13 42 20L36 24H12Z" fill="#2FB7EB"/><path d="M10 22H38L37 27H11Z" fill="#0E5F80"/><path d="M10 27C14 29 19 30 24 30C29 30 34 29 38 27L40 30C36 35 12 35 8 30Z" fill="#159CCF"/><path d="M24 11L27.5 12.6V16.5C27.5 19.3 26.2 21.3 24 22.6C21.8 21.3 20.5 19.3 20.5 16.5V12.6Z" fill="#F4F7F8" stroke="#63727A" stroke-width="0.7"/><path d="M24 13.3L26 14.2V16.2C26 17.9 25.3 19.2 24 20.1C22.7 19.2 22 17.9 22 16.2V14.2Z" fill="#159CCF"/>';
      case 'hidden_police':
        return '<path d="M8 19C11 13 17 10 24 10C31 10 37 13 40 19L35 23H13Z" fill="#2FB7EB"/><path d="M12 21H36L35 26H13Z" fill="#0E5F80"/><path d="M24 11L27.5 12.6V16.5C27.5 19.3 26.2 21.3 24 22.6C21.8 21.3 20.5 19.3 20.5 16.5V12.6Z" fill="#F4F7F8" stroke="#63727A" stroke-width="0.7"/><path d="M24 13.3L26 14.2V16.2C26 17.9 25.3 19.2 24 20.1C22.7 19.2 22 17.9 22 16.2V14.2Z" fill="#159CCF"/><path d="M4 27H44V39H4Z" fill="#63727A"/><path d="M4 27H44V30H4Z" fill="#AAB5BB"/><circle cx="11" cy="34" r="1.5" fill="#10191F"/><circle cx="37" cy="34" r="1.5" fill="#10191F"/>';
      case 'police_checkpoint':
        return '<path d="M14 13c1.5-6 5-9 10-9s8.5 3 10 9l-4 4H18Z" fill="#2FB7EB"/><path d="M24 7l3.5 1.7v3.2c0 2.3-1.4 4.1-3.5 5.1-2.1-1-3.5-2.8-3.5-5.1V8.7Z" fill="#10191F"/><rect x="4" y="22" width="40" height="11" rx="2" fill="#F4F7F8"/><polygon points="4,22 11,22 18,33 11,33" fill="#F0646B"/><polygon points="20,22 27,22 34,33 27,33" fill="#F0646B"/><polygon points="36,22 43,22 44,24 44,33 43,33" fill="#F0646B"/><rect x="8" y="33" width="5" height="11" rx="1" fill="#63727A"/><rect x="35" y="33" width="5" height="11" rx="1" fill="#63727A"/>';
      case 'camera':
        return '<rect x="13" y="9" width="14" height="10" rx="2" fill="#2FB7EB"/><circle cx="20" cy="14" r="3" fill="#071015"/><path d="M8 22h25l8 8v10H6a3 3 0 0 1-3-3V27a5 5 0 0 1 5-5Z" fill="#F4F7F8"/><path d="M28 23h5l6 7H28Z" fill="#9EC6D7"/><rect x="9" y="26" width="12" height="7" rx="1.5" fill="#73848D"/><circle cx="12" cy="40" r="4" fill="#10191F"/><circle cx="34" cy="40" r="4" fill="#10191F"/><path d="M30 10c4 1 7 4 8 8" fill="none" stroke="#2FB7EB" stroke-width="3" stroke-linecap="round"/><path d="M32 5c7 2 11 6 13 13" fill="none" stroke="#2FB7EB" stroke-width="3" stroke-linecap="round"/>';
      case 'accident':
        return '<polygon points="24,4 28,12 35,7 34,15 43,14 37,21 45,24 36,28 39,35 30,31 24,40 18,31 9,35 12,28 3,24 11,21 5,14 14,15 13,7 20,12" fill="#F0646B"/><path d="M1 31l4-9h12l5 9v9H3a2 2 0 0 1-2-2Z" fill="#F4F7F8"/><path d="M26 31l5-9h12l4 9v7a2 2 0 0 1-2 2H26Z" fill="#F4F7F8"/><rect x="6" y="25" width="9" height="5" rx="1" fill="#87979E"/><rect x="33" y="25" width="9" height="5" rx="1" fill="#87979E"/><circle cx="7" cy="40" r="3" fill="#10191F"/><circle cx="18" cy="40" r="3" fill="#10191F"/><circle cx="31" cy="40" r="3" fill="#10191F"/><circle cx="43" cy="40" r="3" fill="#10191F"/>';
      case 'road_closure':
        return '<circle cx="24" cy="16" r="14" fill="#F0646B"/><circle cx="24" cy="16" r="10.5" fill="#F4F7F8"/><rect x="13" y="14" width="22" height="4" rx="2" fill="#F0646B"/><rect x="4" y="29" width="40" height="9" rx="2" fill="#F4F7F8"/><polygon points="4,29 12,29 19,38 11,38" fill="#F0646B"/><polygon points="21,29 29,29 36,38 28,38" fill="#F0646B"/><polygon points="38,29 44,29 44,36 43,38" fill="#F0646B"/><rect x="8" y="38" width="5" height="7" rx="1" fill="#63727A"/><rect x="35" y="38" width="5" height="7" rx="1" fill="#63727A"/>';
      default:
        return '';
    }
  }

  function hazardMapGlyphInnerSvg(type) {
    switch (type) {
      case 'police':
        return '<path d="M7 22C11 14 17 11 24 11C31 11 37 14 41 22L35 27H13Z" fill="#2FB7EB"/><rect x="10" y="25" width="28" height="5" rx="2.5" fill="#159CCF"/><path d="M24 13L28 15V19C28 22 26.4 24.4 24 25.8C21.6 24.4 20 22 20 19V15Z" fill="#F4F7F8"/>';
      case 'hidden_police':
        return '<path d="M8 20C12 14 18 11 24 11C30 11 36 14 40 20L35 25H13Z" fill="#2FB7EB"/><path d="M24 13L27.5 14.6V18.2C27.5 21 26.1 23 24 24.3C21.9 23 20.5 21 20.5 18.2V14.6Z" fill="#F4F7F8"/><rect x="6" y="26" width="36" height="11" rx="2.5" fill="#63727A"/><rect x="6" y="26" width="36" height="3" rx="1.5" fill="#AAB5BB"/>';
      case 'police_checkpoint':
        return '<path d="M19 11C20 7 22 5 24 5C26 5 28 7 29 11L27 14H21Z" fill="#2FB7EB"/><rect x="5" y="20" width="38" height="10" rx="2" fill="#F4F7F8"/><polygon points="5,20 12,20 18,30 11,30" fill="#F0646B"/><polygon points="21,20 28,20 34,30 27,30" fill="#F0646B"/><polygon points="37,20 43,20 43,29 42,30" fill="#F0646B"/><rect x="9" y="30" width="4" height="10" rx="1" fill="#63727A"/><rect x="35" y="30" width="4" height="10" rx="1" fill="#63727A"/>';
      case 'camera':
        return '<rect x="9" y="18" width="27" height="19" rx="4" fill="#F4F7F8"/><rect x="13" y="13" width="13" height="10" rx="2.5" fill="#2FB7EB"/><circle cx="19.5" cy="18" r="3" fill="#071015"/><rect x="13" y="23" width="12" height="7" rx="1.5" fill="#73848D"/><circle cx="15" cy="37" r="3.5" fill="#10191F"/><circle cx="31" cy="37" r="3.5" fill="#10191F"/><path d="M30 12C34 13 37 16 38 20" fill="none" stroke="#2FB7EB" stroke-width="3.2" stroke-linecap="round"/><path d="M32 7C39 9 43 13 45 20" fill="none" stroke="#2FB7EB" stroke-width="3.2" stroke-linecap="round"/>';
      case 'accident':
        return '<polygon points="24,5 28,13 35,8 34,16 43,15 37,22 44,25 35,29 38,37 29,32 24,41 19,32 10,37 13,29 4,25 11,22 5,15 14,16 13,8 20,13" fill="#F0646B"/><rect x="5" y="29" width="16" height="10" rx="3" fill="#F4F7F8"/><rect x="27" y="29" width="16" height="10" rx="3" fill="#F4F7F8"/><circle cx="9" cy="40" r="2.5" fill="#10191F"/><circle cx="18" cy="40" r="2.5" fill="#10191F"/><circle cx="30" cy="40" r="2.5" fill="#10191F"/><circle cx="39" cy="40" r="2.5" fill="#10191F"/>';
      case 'road_closure':
        return '<circle cx="24" cy="21" r="15" fill="#F0646B"/><circle cx="24" cy="21" r="10.5" fill="#F4F7F8"/><rect x="13" y="18.5" width="22" height="5" rx="2.5" fill="#F0646B"/>';
      default:
        return '';
    }
  }

  function hazardNavigationIconMarkup(type) {
    return '<svg class="nav-road-ahead-icon" viewBox="0 0 48 48" aria-hidden="true">' + hazardMapGlyphInnerSvg(type) + '</svg>';
  }

  function hazardIconMarkup(type, className = 'hazard-art-icon') {
    return '<svg class="' + className + '" viewBox="0 0 48 48" aria-hidden="true">' + hazardIconInnerSvg(type) + '</svg>';
  }

  function hazardPinIcon(type, selected = false) {
    const size = selected ? 44 : 36;
    const border = selected ? '#35D6FF' : '#3C4E58';
    const borderWidth = selected ? 2.8 : 1.8;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">'
      + '<path d="M32 2C17 2 7 12.5 7 26c0 16.5 25 36 25 36s25-19.5 25-36C57 12.5 47 2 32 2Z" fill="#0D171C" stroke="' + border + '" stroke-width="' + borderWidth + '"/>'
      + '<g transform="translate(10 8) scale(0.92)">' + hazardMapGlyphInnerSvg(type) + '</g></svg>';
    return {
      url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg),
      scaledSize: new google.maps.Size(size, size),
      anchor: new google.maps.Point(size / 2, size),
    };
  }
  const {
    navigationHazardLabel,
    navigationHazardsAhead,
    routeHazards,
    routeHazardsSummary,
    routeHazardStrip,
    simplifyRoutePath,
  } = window.RiderNavigationRoadEvents;

  const { PositionAnimator } = window.RiderPositionInterpolation;

  const {
    AVATAR_FAMILIES,
    AVATAR_PRESETS,
    AVATAR_PRESET_BY_ID,
    avatarPreset,
    getAvatarFamily,
    riderAvatarSvg,
  } = window.RiderAvatarSystem;

  // The name under a ride member's map marker: first name, kept short so
  // labels don't pile up (native: riderMapLabel in mapMarkers.tsx).
  function riderMapLabel(displayName) {
    const first = String(displayName || '').trim().split(/\s+/)[0] || 'Rider';
    return first.length > 12 ? `${first.slice(0, 11)}…` : first;
  }

  function riderAvatarMapIcon(person, current = false, statusOverride) {
    const status = statusOverride || (current
      ? (state.profile.shareLocation || state.activeRide?.shareRideLocation ? 'online' : 'none')
      : 'online');
    // Other markers on the map are always group-ride members (Nearby riders
    // never get exact locations), so they wear the group ring.
    const groupRing = !current;
    const svg = riderAvatarSvg(person.avatarId, { selected: current, mapMarker: true, status, standalone: true, groupRing });
    const width = current ? 44 : 40;
    const height = width * (72 / 64);
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      scaledSize: new google.maps.Size(width, height),
      labelOrigin: new google.maps.Point(width / 2, height + 11),
      anchor: new google.maps.Point(width / 2, height - 1),
    };
  }

  // Plans set the Nearby range (keep in step with mobile/src/settings/plans.ts).
  // Paid plans are App Store / Google Play subscriptions bought in the
  // mobile app; the web app shows them but sells nothing.
  const PLAN_INFO = {
    free: {
      name: 'Free',
      price: 'Free',
      blurb: 'Good for riding around town with friends close by.',
      radiusMiles: 1,
      features: ['1 mi Nearby range', 'Host 2 group rides per month', 'Up to 20 riders per ride, including the host', 'Join friends’ rides by code', 'Navigation, road alerts and group voice'],
    },
    premium: {
      name: 'Premium',
      price: 'See price in app',
      blurb: 'A wider range for group rides that spread out on the motorway.',
      radiusMiles: 6,
      features: ['6 mi Nearby range', 'Unlimited group ride hosting', 'Up to 20 riders per ride, including the host', 'Join friends’ rides by code', 'Navigation, road alerts and group voice'],
    },
    premium_plus: {
      name: 'Premium+',
      price: 'See price in app',
      blurb: 'The widest range, for a long convoy spread over miles.',
      radiusMiles: 20,
      features: ['20 mi Nearby range', 'Unlimited group ride hosting', 'Up to 20 riders per ride, including the host', 'Join friends’ rides by code', 'Navigation, road alerts and group voice'],
    },
  };
  function planTier(value) {
    return Object.hasOwn(PLAN_INFO, value) ? value : 'free';
  }

  const NAVIGATION_PROVIDERS = {
    in_app: { label: 'Rider Comms', description: 'Keep turn-by-turn guidance inside Rider Comms.' },
    google_maps: { label: 'Google Maps', description: 'Hand the destination to Google Maps.' },
    waze: { label: 'Waze', description: 'Hand the destination to Waze.' },
    apple_maps: { label: 'Apple Maps', description: 'Hand the destination to Apple Maps.' },
  };
  function navigationProvider(value) {
    return Object.hasOwn(NAVIGATION_PROVIDERS, value) ? value : 'google_maps';
  }

  // Dark map from sunset to sunrise, even with the phone in light mode.
  // Same NOAA solar position as shared/src/daylight.ts (keep in step).
  function solarElevationDegrees(lat, lon, date) {
    const DEG = Math.PI / 180;
    const start = Date.UTC(date.getUTCFullYear(), 0, 1);
    const dayOfYear = Math.floor((date.getTime() - start) / 86400000) + 1;
    const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (hours - 12) / 24);
    const equationOfTime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
      - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
    const declination = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
      - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
      - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
    const trueSolarMinutes = hours * 60 + equationOfTime + 4 * lon;
    const hourAngle = (trueSolarMinutes / 4 - 180) * DEG;
    const cosZenith = Math.sin(lat * DEG) * Math.sin(declination)
      + Math.cos(lat * DEG) * Math.cos(declination) * Math.cos(hourAngle);
    return 90 - Math.acos(Math.min(1, Math.max(-1, cosZenith))) / DEG;
  }
  function isDarkOutside(lat, lon, date = new Date()) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    return solarElevationDegrees(lat, lon, date) < -0.833;
  }

  // Keep Google's current Roadmap visual language as the basemap rather than
  // recreating Google Maps with embedded JSON styles. Rider Comms owns only
  // the rider/hazard/route layers and controls above it.
  const darkModeQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  function prefersDarkMode() {
    return darkModeQuery ? darkModeQuery.matches : true;
  }
  function applyColorScheme() {
    // Always black-translucent, in both themes. 'default' (which this used
    // to switch to for light mode) makes iOS reserve a solid, opaque status
    // bar bar instead of overlaying content — the exact "band" at the top
    // this is here to avoid. black-translucent is the only value that's
    // truly edge-to-edge; the cost is the status bar's own text/icons stay
    // light-on-transparent even over a light background, which iOS gives no
    // way around for a home-screen web app.
    const meta = $('#statusBarStyleMeta');
    if (meta) meta.setAttribute('content', 'black-translucent');
    // Maps JS colorScheme is initialization-only. FOLLOW_SYSTEM owns the
    // basemap theme; this only keeps the empty/loading canvas in sync if the
    // OS appearance changes while Rider Comms is already open.
    map?.setOptions({
      backgroundColor: prefersDarkMode() ? '#080d10' : '#e9eef0',
    });
    if (map) syncMapDayClass();
  }
  darkModeQuery?.addEventListener('change', applyColorScheme);


  // Real nearby riders (from POST /presence's inZoneWith, resolved to
  // display info via GET /profiles/:id — same lookup-per-id pattern
  // loadFriendsData() already uses for incoming friend requests) and the
  // current private ride's roster (from GET/POST /rides, resolved the same
  // way). Both are runtime-only: presence is inherently transient (it goes
  // stale server-side after ~30s of no ping) and a ride's membership can
  // change at any moment from another rider's device, so neither belongs in
  // persisted state the way profile/friends data does — they are always
  // re-fetched from the backend rather than trusted from localStorage.
  let nearbyRiders = [];
  // Track the backend-authorised public voice roster separately from display
  // profiles so faster presence polling does not churn LiveKit tokens.
  let nearbyVoicePeerKey = '';

  // Real per-rider coordinates for the active ride's members (GET
  // /rides/:id/locations) — same runtime-only convention as nearbyRiders
  // above. Separate mechanism from nearbyRiders/public presence entirely:
  // see the 0016_private_ride_location_consent migration in backend/src/db.ts.
  // Upload is opt-in for each ride and the backend excludes stale or former
  // members. Keyed by riderId for easy lookup when placing markers.
  let rideMemberLocations = new Map();

  // Social online/last-seen is deliberately separate from location presence.
  // It is loaded only for current friends and never persisted to localStorage.
  let friendActivity = new Map();
  let outgoingFriendRequests = [];
  let conversationSummaries = new Map();
  let unreadMessageCount = 0;
  let socialEventCursor;
  let socialEventGeneration = 0;
  let friendActivityTimer;
  let activeFriendProfileRiderId = null;

  // Real crowdsourced hazard reports for the current area (GET
  // /hazards/nearby), refreshed whenever the map screen is (re)opened or a
  // new report is created — same runtime-only convention as nearbyRiders
  // above, since a report can expire or be voted away server-side at any
  // moment.
  let nearbyHazards = [];
  let pendingHazardReportPosition = null;

  function hazardReportPosition(position) {
    const lat = Number(position?.coords?.latitude);
    const lon = Number(position?.coords?.longitude);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  }

  function captureHazardReportPosition() {
    // The report flow snapshots the location when reporting starts,
    // not after the rider has spent time choosing a category. Reuse the
    // authoritative device fix; never infer or road-snap the incident.
    pendingHazardReportPosition = hazardReportPosition(latestDevicePosition);
    if (pendingHazardReportPosition) return;
    void currentPosition()
      .then((position) => {
        if (!pendingHazardReportPosition && !$('#sheetBackdrop')?.hidden && $('#sheetTitle')?.textContent === 'Report on the road') {
          pendingHazardReportPosition = hazardReportPosition(position);
        }
      })
      .catch(() => {});
  }

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  // Real backend base URL — the same one loadGoogleMaps() already fetches
  // /config from. Every real API call in this file (auth, profile, friends,
  // rides, presence, hazards, scenic routes) goes through this one origin.
  const API_BASE_URL = 'https://backend-production-7fa0.up.railway.app';

  // Vendor-free crash reporting: uncaught errors and unhandled promise
  // rejections go to the backend's POST /client-errors, which logs them as
  // structured events (see backend/src/clientErrors.ts). Best-effort only:
  // duplicates within a minute are dropped and each page load sends at most
  // 20 reports.
  const clientErrorReporter = (() => {
    const maxReports = 20;
    const duplicateWindowMs = 60_000;
    const lastSentAt = new Map();
    let sent = 0;
    return function reportClientError(error, context, fatal) {
      const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? 'Unknown error');
      const key = `${context}|${message}`;
      const now = Date.now();
      if (sent >= maxReports || now - (lastSentAt.get(key) ?? -Infinity) < duplicateWindowMs) return;
      sent += 1;
      lastSentAt.set(key, now);
      try {
        void fetch(`${API_BASE_URL}/client-errors`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: 'web',
            message: message.slice(0, 500),
            stack: error instanceof Error && error.stack ? error.stack.slice(0, 4000) : '',
            fatal: fatal === true,
            context,
          }),
          keepalive: true,
        }).catch(() => undefined);
      } catch {
        // Reporting must never cause a second error.
      }
    };
  })();
  window.addEventListener('error', (event) => {
    // A script from another origin (Google Maps, a browser extension) that
    // throws reaches us as a bare "Script error." with no stack: the browser
    // hides the details, so it's logged as non-fatal and doesn't page staff.
    if (!event.error && event.message === 'Script error.' && !event.filename) {
      clientErrorReporter(event.message, 'window.error.cross_origin', false);
      return;
    }
    clientErrorReporter(event.error ?? event.message, 'window.error', true);
  });
  window.addEventListener('unhandledrejection', (event) => clientErrorReporter(event.reason, 'unhandledrejection', false));

  class ApiError extends Error {
    constructor(status, body) {
      super(`API error ${status}: ${JSON.stringify(body)}`);
      this.status = status;
      this.body = body;
    }
  }

  // Touch feedback (native: mobile/src/haptics.ts). Android browsers vibrate;
  // Safari has no vibration API, so on iPhone this does nothing.
  const HAPTIC_MS = { tap: 10, select: 6, success: [12, 40, 12], warning: [20, 60, 20] };
  function haptic(kind = 'tap') {
    try { navigator.vibrate?.(HAPTIC_MS[kind] ?? 10); } catch { /* never needed */ }
  }
  function loadSession() {
    for (const storage of [localStorage, sessionStorage]) {
      try {
        const stored = JSON.parse(storage.getItem(SESSION_KEY) || 'null');
        if (stored && typeof stored.riderId === 'string' && typeof stored.token === 'string') return stored;
      } catch { /* fall through to the next storage */ }
    }
    return null;
  }

  function saveSession(nextSession, remember = true) {
    session = nextSession;
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(nextSession));
  }

  function clearSession() {
    stopSocialEvents();
    clearInterval(friendActivityTimer);
    friendActivityTimer = undefined;
    socialEventCursor = undefined;
    outgoingFriendRequests = [];
    conversationSummaries = new Map();
    unreadMessageCount = 0;
    session = null;
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  }

  let session = loadSession();
  const movementTracker = new window.RiderMovementSafety.MovementStateTracker();
  let movementState = 'unknown';
  let movementWatchId;
  let movementFreshnessTimer;
  let movementPermissionStatus;
  let rideRefreshVersion = 0;
  let latestDevicePosition;
  let mapCentredOnLiveLocation = false;
  let activeChat = null;
  let chatMessages = [];
  let chatNextCursor = null;
  let chatHasLoadedOlder = false;
  let chatPeerReadThroughMessageId = null;
  let chatLoading = false;
  // Whether this load shows "Loading conversation…" (a first open or Retry,
  // not a background refresh).
  let chatShowingLoading = false;
  let chatLoadPromise = null;
  let chatReturnFocus = null;
  let chatHideouts = [];
  let chatHideoutsLoading = false;
  let chatHideoutError = '';
  const stateStorageKey = () => session?.riderId ? `${STORAGE_KEY}:${session.riderId}` : STORAGE_KEY;
  // v4 stored profile data in one device-global record. Account-scoped
  // storage prevents one rider's cached identity appearing for another.
  localStorage.removeItem(STORAGE_KEY);

  /**
   * Shared fetch helper for every real backend call in this file. Adds the
   * bearer token automatically when a session is present, applies a 10s
   * timeout the same way mobile's RiderCommsClient does, and throws
   * ApiError on any non-2xx response so callers can branch on real error
   * codes (username_taken, invalid_credentials, rate_limited, …) instead of
   * failing silently the way mock-data code never had to consider.
   */
  async function apiFetch(method, path, body, timeoutMs = 10_000) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (session?.token) headers.Authorization = `Bearer ${session.token}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        // Reject authenticated API redirects and avoid ambient browser credentials.
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch (error) {
      clearTimeout(timeout);
      throw new ApiError(0, { error: error?.name === 'AbortError' ? 'timed_out' : 'network_error' });
    }
    clearTimeout(timeout);
    const contentType = response.headers.get('content-type') || '';
    const json = contentType.includes('application/json') ? await response.json().catch(() => ({})) : {};
    if (!response.ok) {
      // A 401 means the expiring server-side session was revoked, deleted,
      // or has reached its lifetime. Clear local credentials immediately.
      if (response.status === 401 && !(path === '/auth/reauthenticate' && json?.error === 'invalid_credentials')) {
        const hadSession = Boolean(session);
        clearSession();
        if (hadSession) location.reload();
      }
      throw new ApiError(response.status, json);
    }
    return json;
  }

  const state = loadState();
  // docs/routes.js filters curated routes to suit the rider's vehicle.
  window.riderVehicleCategory = state.vehicleCategory;
  window.RiderCuratedRoutes?.setVehicle?.(state.vehicleCategory);
  let notificationTimer;
  let lastSheetTrigger = null;
  let map;
  let usingFallbackMap = true;
  let userMapMarker;
  let lastSelfDeviceFixAtMs;
  const mapMarkers = new Map(); // riderId -> { marker, status }
  let mapHazardMarkers = [];
  let mapHazardMarkerSignature = '';
  // Riders' real positions only ever change in discrete jumps -- a poll
  // every RIDE_LOCATION_REFRESH_MS/PRESENCE_REFRESH_MS, or a GPS fix every
  // couple of seconds -- so every marker glides toward each new fix over an
  // animation loop instead of snapping straight to it, the same way
  // map apps read as continuous motion despite an
  // equally infrequent underlying position source. Keyed by an arbitrary
  // string ('self' for userMapMarker, riderId for everyone else) so one
  // loop drives every animated marker on the map.
  const animatedMarkers = new Map();
  let animatedMarkersFrame;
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
  function renderFallbackMarkers() {
    const layer = $('#fallbackMarkers');
    layer.innerHTML = '';
  }

  function pinIcon(color) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="40" viewBox="0 0 30 40"><path d="M15 1C7.3 1 1 7.1 1 14.6 1 23.6 15 39 15 39s14-15.4 14-24.4C29 7.1 22.7 1 15 1Z" fill="${color}" stroke="#0a0f14" stroke-width="2"/></svg>`;
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      scaledSize: new google.maps.Size(30, 40),
      anchor: new google.maps.Point(15, 38),
    };
  }

  function routeFinishIcon() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="48" viewBox="0 0 44 48">
      <circle cx="22" cy="21" r="18" fill="#2fa8d3" stroke="#071015" stroke-width="3"/>
      <path d="M15 34V10m0 2h16l-4 5 4 5H15" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M17 12h4v4h-4zm8 0h4v4h-4zm-4 4h4v4h-4zm8 0h2l-2 4h-4v-4z" fill="#fff"/>
    </svg>`;
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      scaledSize: new google.maps.Size(44, 48),
      anchor: new google.maps.Point(22, 43),
    };
  }

  function addHazardMapMarker(hazard) {
    const meta = HAZARD_TYPES[hazard.type];
    const marker = trackMapOverlay(new google.maps.Marker({
      map,
      position: { lat: hazard.lat, lng: hazard.lon },
      title: meta.label,
      icon: hazardPinIcon(hazard.type),
      zIndex: 6,
    }));
    marker.addListener('click', () => selectHazard(hazard.id));
    return { id: hazard.id, type: hazard.type, marker };
  }

  function setHazardMarkerSelection(hazardId = null) {
    mapHazardMarkers.forEach((entry) => {
      entry.marker.setIcon(hazardPinIcon(entry.type, entry.id === hazardId));
      // The rider's own marker is z-index 10. A selected/newly-reported
      // hazard may share that exact GPS coordinate, so keep it visible above
      // the avatar without changing or inventing its authoritative location.
      entry.marker.setZIndex(entry.id === hazardId ? 12 : 6);
    });
  }

  function visibleHazardsForMap() {
    if (!navSteps.length) return nearbyHazards;
    if (!navCurrentPosition || navGpsIssue) return [];
    const visibleIds = new Set(navigationHazardsAhead(
      navCurrentPosition,
      navigationRemainingRoutePath(),
      nearbyHazards,
      { currentAccuracyMeters: navCurrentAccuracyMeters },
    ).map((alert) => alert.hazard.id));
    return nearbyHazards.filter((hazard) => visibleIds.has(hazard.id));
  }

  function renderMapHazards(force = false) {
    if (!map || usingFallbackMap) return;
    const visibleHazards = visibleHazardsForMap();
    const signature = visibleHazards.map((hazard) => hazard.id).join('|');
    if (!force && signature === mapHazardMarkerSignature) return;
    mapHazardMarkers.forEach((entry) => entry.marker.setMap(null));
    mapHazardMarkers = visibleHazards.map((hazard) => addHazardMapMarker(hazard));
    mapHazardMarkerSignature = signature;
  }

  function renderHazardMarkers() {
    const layer = $('#hazardMarkers');
    // The static fallback cannot project coordinates accurately. Showing
    // decorative offsets would misrepresent a report's real direction, so
    // only the real Google map renders hazards and rider positions.
    layer.innerHTML = '';
    renderMapHazards();
  }

  /** "5m ago" / "2h ago" — Waze shows a report's age so riders can judge
   * for themselves whether it's likely still current, on top of the real
   * TTL/crowd-hiding that removes it server-side regardless (see
   * ttlMsForType/shouldHide in shared/src/hazards.ts). */
  function timeAgo(timestampMs) {
    const minutes = Math.max(0, Math.round((Date.now() - timestampMs) / 60_000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes}m ago`;
    return `${Math.round(minutes / 60)}h ago`;
  }

  function selectHazard(hazardId) {
    const hazard = nearbyHazards.find((h) => h.id === hazardId);
    const card = $('#hazardCard');
    if (!hazard) { card.hidden = true; setHazardMarkerSelection(); return; }
    const meta = HAZARD_TYPES[hazard.type];
    hideDestinationCard();
    setHazardMarkerSelection(hazard.id);
    card.innerHTML = `
      <div class="hazard-card-head">
        <span class="hazard-card-art" aria-hidden="true">${hazardIconMarkup(hazard.type)}</span>
        <div class="hazard-card-copy">
          <strong>${escapeHtml(meta.label)}</strong>
          <span>Reported ${timeAgo(hazard.createdAt)}</span>
        </div>
        <button class="hazard-card-dismiss" aria-label="Dismiss road report" data-dismiss-hazard>×</button>
      </div>
      <div class="hazard-vote-row" aria-label="Road report status">
        <button class="hazard-vote-button hazard-vote-confirm" data-vote="confirm" aria-label="Still there, ${hazard.confirmations} confirmations">
          <span class="hazard-vote-label">Still there</span>
          <span class="hazard-vote-count">${hazard.confirmations}</span>
        </button>
        <button class="hazard-vote-button hazard-vote-deny" data-vote="deny" aria-label="Gone, ${hazard.denials} reports">
          <span class="hazard-vote-label">Gone</span>
          <span class="hazard-vote-count">${hazard.denials}</span>
        </button>
      </div>`;
    card.hidden = false;
    $('[data-vote="confirm"]', card).addEventListener('click', () => voteHazard(hazardId, 'confirm'));
    $('[data-vote="deny"]', card).addEventListener('click', () => voteHazard(hazardId, 'deny'));
    $('[data-dismiss-hazard]', card).addEventListener('click', () => { card.hidden = true; setHazardMarkerSelection(); });
  }

  /** Real confirm/deny voting (POST /hazards/:id/confirm or /deny) — the
   * backend only returns {} on success, so the local count is bumped
   * optimistically rather than re-fetching the whole nearby list. A 404
   * means the report already expired or was hidden by other riders'
   * denials since this card was opened, so it's dropped locally too. */
  async function voteHazard(hazardId, direction) {
    try {
      await apiFetch('POST', `/hazards/${encodeURIComponent(hazardId)}/${direction}`, {});
      const hazard = nearbyHazards.find((h) => h.id === hazardId);
      if (hazard) { if (direction === 'confirm') hazard.confirmations += 1; else hazard.denials += 1; }
      $('#hazardCard').hidden = true;
      renderHazardMarkers();
      showToast(direction === 'confirm' ? 'Thanks. Marked as still there.' : 'Thanks. It clears once a few riders agree.');
    } catch (error) {
      const code = error instanceof ApiError ? error.body?.error : undefined;
      if (code === 'not_found') {
        nearbyHazards = nearbyHazards.filter((h) => h.id !== hazardId);
        $('#hazardCard').hidden = true;
        renderHazardMarkers();
        showToast('That report is no longer active.');
      } else if (code === 'email_verification_required') {
        showToast(HAZARD_EMAIL_VERIFICATION_MESSAGE);
      } else {
        showToast('Couldn’t record your vote. Try again.');
      }
    }
  }

  /** Fetches real nearby hazard reports (GET /hazards/nearby) for the given
   * position. A transient failure leaves the previously-loaded list showing
   * rather than clearing it. */
  async function loadNearbyHazards(lat, lon) {
    try {
      const result = await apiFetch('GET', `/hazards/nearby?lat=${lat}&lon=${lon}`);
      // A reply without a list (an outage page, a proxy) keeps the last one;
      // an undefined list would break every later map redraw.
      if (Array.isArray(result?.hazards)) nearbyHazards = result.hazards;
    } catch {
      // keep whatever was last loaded
    }
    renderHazardMarkers();
    if (navSteps.length) renderNavigationRoadAhead();
    if (routePreview) renderRoutePreview();
  }

  /** Refreshes nearbyHazards for the rider's real current position, falling
   * back to the map's centre (or a default London-ish coordinate on the
   * fallback map) when location access isn't available — same fallback
   * convention the rest of the map screen already uses. */
  async function refreshNearbyHazards() {
    let lat, lon;
    try {
      const position = await currentPosition();
      lat = position.coords.latitude;
      lon = position.coords.longitude;
    } catch {
      const centre = map ? map.getCenter()?.toJSON() : null;
      lat = centre?.lat ?? 51.564;
      lon = centre?.lng ?? -0.106;
    }
    await loadNearbyHazards(lat, lon);
  }

  const HAZARD_REFRESH_MS = 60_000; // hazards live 1-8h (ttlMsForType) or get crowd-hidden — no need for presence's 8-10s cadence, just a periodic notice that one's gone
  let hazardRefreshTimer;

  /**
   * Without this, a hazard that expired or got crowd-denied server-side
   * kept showing on the map indefinitely — nearbyHazards was only ever
   * (re)fetched on first opening the Map tab, never again while parked on
   * it, so a report could never visibly "disappear" no matter what
   * happened server-side. Started/stopped alongside the Map screen the
   * same way syncRideLocationSharing tracks state.activeRide.
   */
  function syncHazardRefresh(active) {
    if (active) {
      if (hazardRefreshTimer) return;
      hazardRefreshTimer = setInterval(refreshNearbyHazards, HAZARD_REFRESH_MS);
    } else if (hazardRefreshTimer) {
      clearInterval(hazardRefreshTimer);
      hazardRefreshTimer = undefined;
    }
  }

  const HAZARD_EMAIL_VERIFICATION_MESSAGE = 'Verify your email to report road hazards: Settings → Account and login → Email.';
  const HAZARD_ERROR_MESSAGES = {
    email_verification_required: HAZARD_EMAIL_VERIFICATION_MESSAGE,
    rate_limited: 'Too many reports. Wait a few minutes and try again.',
  };

  // Reports made with no signal are kept and retried, because riders lose
  // signal on exactly the roads worth reporting. After half an hour the
  // hazard may be gone, so an unsent report is dropped. Native:
  // useHazardReports (QUEUED_REPORT_RETRY_MS, QUEUED_REPORT_MAX_AGE_MS).
  const QUEUED_REPORT_RETRY_MS = 15_000;
  const QUEUED_REPORT_MAX_AGE_MS = 30 * 60_000;
  let queuedHazardReports = [];
  let queuedHazardTimer = null;
  let sendingQueuedHazards = false;

  function sayHazardReport(message) {
    showToast(message, 'info');
    if (state.spokenDirections !== false) speak(message);
  }

  // Waiting reports are kept per rider (native: queuedReportsStorageKey),
  // so closing the app doesn't lose them and a report is never sent from a
  // different account after a sign-out.
  function queuedHazardStorageKey() {
    return session?.riderId ? `riderComms.queuedHazardReports.${session.riderId}` : null;
  }
  function saveQueuedHazardReports() {
    const key = queuedHazardStorageKey();
    if (!key) return;
    try {
      if (queuedHazardReports.length) {
        localStorage.setItem(key, JSON.stringify(queuedHazardReports.map(({ type, lat, lon, queuedAt }) => ({ hazardType: type, lat, lon, queuedAt }))));
      } else {
        localStorage.removeItem(key);
      }
    } catch { /* Private browsing: the queue just lasts while the app is open. */ }
  }
  /** Picks up reports still waiting when the app was last closed. */
  function restoreQueuedHazardReports() {
    const key = queuedHazardStorageKey();
    if (!key) return;
    let saved = [];
    try { saved = JSON.parse(localStorage.getItem(key) || '[]'); } catch { saved = []; }
    if (!Array.isArray(saved)) return;
    queuedHazardReports = saved.filter((entry) => entry
      && Object.hasOwn(HAZARD_TYPES, entry.hazardType)
      && Number.isFinite(entry.lat) && Math.abs(entry.lat) <= 90
      && Number.isFinite(entry.lon) && Math.abs(entry.lon) <= 180
      && Number.isFinite(entry.queuedAt))
      .slice(0, 20)
      .map((entry) => ({ type: entry.hazardType, lat: entry.lat, lon: entry.lon, queuedAt: entry.queuedAt }));
    if (queuedHazardReports.length && !queuedHazardTimer) queuedHazardTimer = setInterval(sendQueuedHazardReports, QUEUED_REPORT_RETRY_MS);
  }

  function queueHazardReport(type, position) {
    queuedHazardReports.push({ type, lat: position.lat, lon: position.lon, queuedAt: Date.now() });
    saveQueuedHazardReports();
    sayHazardReport(`No signal. Your ${HAZARD_TYPES[type].label.toLowerCase()} report will send when you’re back in signal.`);
    if (!queuedHazardTimer) queuedHazardTimer = setInterval(sendQueuedHazardReports, QUEUED_REPORT_RETRY_MS);
  }

  /** Sends each waiting report once; one the server turns down, or that
   * has waited too long, is dropped. Stops at the first with no answer. */
  async function sendQueuedHazardReports() {
    if (sendingQueuedHazards) return;
    sendingQueuedHazards = true;
    try {
      while (queuedHazardReports.length) {
        const report = queuedHazardReports[0];
        const label = HAZARD_TYPES[report.type].label;
        if (Date.now() - report.queuedAt > QUEUED_REPORT_MAX_AGE_MS) {
          sayHazardReport(`Couldn’t send your earlier ${label.toLowerCase()} report. There was no signal for too long.`);
        } else {
          try {
            const hazard = await apiFetch('POST', '/hazards', { type: report.type, lat: report.lat, lon: report.lon });
            nearbyHazards = [hazard, ...nearbyHazards.filter((entry) => entry.id !== hazard.id)];
            renderHazardMarkers();
            sayHazardReport(`${label} report sent.`);
          } catch (error) {
            if (!(error instanceof ApiError) || error.status === 0) return;
          }
        }
        queuedHazardReports.shift();
        saveQueuedHazardReports();
      }
      clearInterval(queuedHazardTimer);
      queuedHazardTimer = null;
    } finally {
      sendingQueuedHazards = false;
    }
  }
  window.addEventListener('online', () => { if (queuedHazardReports.length) void sendQueuedHazardReports(); });

  /** Reports a real hazard (POST /hazards) at the rider's live GPS
   * position — reuses currentPosition(), the same geolocation helper the
   * locate/go-live buttons use. The backend requires a real coordinate, so
   * a report is never sent (or shown as if it landed) without one. */
  async function createHazard(type, chips) {
    const errorEl = $('#hazardFormError');
    if (errorEl) errorEl.hidden = true;
    let reportPosition = pendingHazardReportPosition;
    if (!reportPosition) {
      try {
        reportPosition = hazardReportPosition(await currentPosition());
      } catch (error) {
        if (errorEl) { errorEl.textContent = locationAccessMessage(error, 'report a hazard'); errorEl.hidden = false; }
        return;
      }
    }
    if (!reportPosition) {
      if (errorEl) { errorEl.textContent = 'Couldn’t get your location for that report.'; errorEl.hidden = false; }
      return;
    }
    chips?.forEach((chip) => { chip.disabled = true; });
    try {
      const hazard = await apiFetch('POST', '/hazards', { type, lat: reportPosition.lat, lon: reportPosition.lon });
      // The server merges a report of the same hazard close by into the
      // existing one, counting this rider's sighting as a confirmation.
      const alreadyReported = nearbyHazards.some((entry) => entry.id === hazard.id);
      pendingHazardReportPosition = null;
      nearbyHazards = [hazard, ...nearbyHazards.filter((entry) => entry.id !== hazard.id)];
      renderHazardMarkers();
      closeSheet();
      selectHazard(hazard.id);
      sayHazardReport(alreadyReported ? `${HAZARD_TYPES[type].label} already reported here. Thanks for confirming it.` : `${HAZARD_TYPES[type].label} reported.`);
      await loadNearbyHazards(hazard.lat, hazard.lon);
      if (nearbyHazards.some((entry) => entry.id === hazard.id)) selectHazard(hazard.id);
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) {
        // No answer from the server: keep the report and send it once
        // there's signal, rather than holding the rider at the sheet.
        pendingHazardReportPosition = null;
        closeSheet();
        queueHazardReport(type, reportPosition);
        return;
      }
      const code = error instanceof ApiError ? error.body?.error : undefined;
      if (errorEl) { errorEl.textContent = HAZARD_ERROR_MESSAGES[code] || 'Couldn’t report that hazard. Try again.'; errorEl.hidden = false; }
    } finally {
      chips?.forEach((chip) => { chip.disabled = false; });
    }
  }

  function visibleMapRiders() {
    if (!state.activeRide) return [];
    return (state.activeRide.members || [])
      .filter((member) => member.riderId !== state.profile.riderId && rideMemberLocations.has(member.riderId));
  }

  // Mirrors shared rideMemberLastSeenAgo (shared/src/rideCode.ts);
  // scripts/check-client-parity.mjs runs both on the same ages.
  const RIDE_LOCATION_FRESH_MS = 20_000;
  function rideMemberLastSeenAgo(updatedAt, now) {
    const age = now - updatedAt;
    if (!Number.isFinite(age) || age <= RIDE_LOCATION_FRESH_MS) return null;
    if (age < 60_000) return `${Math.floor(age / 10_000) * 10} s ago`;
    return `${Math.floor(age / 60_000)} min ago`;
  }

  function riderMarkerLabel(displayName, lastSeen, batteryLow = false) {
    return { text: `${riderMapLabel(displayName)}${lastSeen ? ` · ${lastSeen}` : ''}${batteryLow ? ' · low battery' : ''}`, className: 'rider-map-label', color: '#ffffff', fontSize: '12px', fontWeight: '800' };
  }

  function renderMapRiders() {
    renderHazardMarkers();
    renderRegroupPoint();
    const riders = visibleMapRiders();
    if (!map || usingFallbackMap) return renderFallbackMarkers([]);
    if (userMapMarker) {
      if (navSteps.length) updateNavigationPositionIcon();
      else userMapMarker.setIcon?.(riderAvatarMapIcon(state.profile, true));
    }
    // Update existing markers in place (position glides, icon swaps only
    // when status actually changes) instead of tearing every marker down
    // and rebuilding it on every call -- this used to run on every ride
    // poll tick *and* on unrelated UI actions (selecting a rider, voting on
    // a hazard, ...), so riders' avatars would visibly flicker even when
    // nothing about their position had changed.
    const now = Date.now();
    const seenRiderIds = new Set();
    for (const person of riders) {
      seenRiderIds.add(person.riderId);
      const real = rideMemberLocations.get(person.riderId);
      // Stopped updating (lost signal, phone locked): grey, with how long
      // ago, for up to the 10 minutes the server keeps a last-seen position.
      const lastSeen = rideMemberLastSeenAgo(real.updatedAt, now);
      const status = lastSeen ? 'stale' : 'online';
      const latLng = { lat: real.lat, lng: real.lon };
      const existing = mapMarkers.get(person.riderId);
      if (!existing) {
        const marker = addMapMarker(person, latLng, false, status);
        mapMarkers.set(person.riderId, { marker, status, lastSeen: null, batteryLow: false });
        snapMarkerTo(person.riderId, marker, latLng);
      } else {
        if (existing.status !== status) {
          existing.status = status;
          existing.marker.setIcon(riderAvatarMapIcon(person, false, status));
        }
        glideMarkerTo(person.riderId, existing.marker, latLng, RIDE_LOCATION_REFRESH_MS, now);
      }
      const entry = mapMarkers.get(person.riderId);
      // A rider whose phone says its battery is nearly flat says so too.
      const batteryLow = real.batteryLow === true;
      if (entry.lastSeen !== lastSeen || entry.batteryLow !== batteryLow) {
        entry.lastSeen = lastSeen;
        entry.batteryLow = batteryLow;
        entry.marker.setLabel?.(riderMarkerLabel(person.displayName, lastSeen, batteryLow));
        entry.marker.setTitle?.(`${lastSeen ? `${person.displayName} · last seen ${lastSeen}` : person.displayName}${batteryLow ? ' · low battery' : ''}`);
      }
    }
    for (const [riderId, existing] of mapMarkers) {
      if (seenRiderIds.has(riderId)) continue;
      existing.marker.setMap(null);
      mapMarkers.delete(riderId);
      removeAnimatedMarker(riderId);
    }
  }

  function selectRider(riderId, people = nearbyRiders) {
    if (riderId === state.profile.riderId) {
      state.selectedRiderId = null;
      $('#riderCard').hidden = true;
      renderMapRiders();
      return;
    }
    const person = people.find((item) => item.riderId === riderId) || nearbyRiders.find((item) => item.riderId === riderId);
    if (!person) return;
    state.selectedRiderId = person.riderId;
    hideDestinationCard();
    const card = $('#riderCard');
    card.innerHTML = `${avatar(person)}<div class="rider-card-copy"><strong>${escapeHtml(person.displayName)}</strong><span>${escapeHtml(person.handle)} · ${escapeHtml(person.status || 'Connected')}</span></div><button class="compact-button" data-view-friend>View</button>`;
    card.hidden = false;
    $('[data-view-friend]', card).addEventListener('click', () => { navigate('friends'); card.hidden = true; });
    renderFallbackMarkers();
  }

  function friendActivityLabel(activity) {
    if (!activity) return 'Offline';
    if (activity.online) return 'Online now';
    if (!Number.isFinite(activity.lastSeenAt)) return 'Offline';
    const elapsed = Math.max(0, Date.now() - activity.lastSeenAt);
    const minutes = Math.floor(elapsed / 60000);
    if (minutes < 60) return `Last seen ${Math.max(1, minutes)}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `Last seen ${hours}h ago`;
    return `Last seen ${Math.floor(hours / 24)}d ago`;
  }

  async function loadAllFriendPages() {
    const friends = [];
    let before;
    do {
      const query = new URLSearchParams({ limit: '100' });
      if (before) query.set('before', before);
      const page = await apiFetch('GET', `/riders/${encodeURIComponent(state.profile.riderId)}/friends?${query.toString()}`);
      friends.push(...(Array.isArray(page.friends) ? page.friends : []));
      before = page.nextCursor || undefined;
    } while (before);
    return friends;
  }

  async function loadAllFriendRequestPages() {
    const incoming = [];
    const outgoing = [];
    const profiles = {};
    let before;
    do {
      const query = new URLSearchParams({ limit: '100' });
      if (before) query.set('before', before);
      const page = await apiFetch('GET', `/riders/${encodeURIComponent(state.profile.riderId)}/friend-requests?${query.toString()}`);
      incoming.push(...(Array.isArray(page.incoming) ? page.incoming : []));
      outgoing.push(...(Array.isArray(page.outgoing) ? page.outgoing : []));
      Object.assign(profiles, page.profiles || {});
      before = page.nextCursor || undefined;
    } while (before);
    return { incoming, outgoing, profiles };
  }

  async function loadAllConversationPages() {
    const conversations = [];
    let before;
    do {
      const query = new URLSearchParams({ limit: '100' });
      if (before) query.set('before', before);
      const page = await apiFetch('GET', `/conversations?${query.toString()}`);
      conversations.push(...(Array.isArray(page.conversations) ? page.conversations : []));
      before = page.nextCursor || undefined;
    } while (before);
    return conversations;
  }

  async function refreshFriendActivity() {
    if (!state.profile.riderId) return;
    try {
      const result = await apiFetch('GET', '/friends/activity');
      friendActivity = new Map((Array.isArray(result.activity) ? result.activity : []).map((item) => [item.riderId, item]));
      renderFriends();
    } catch {
      // Preserve the last known activity state on transient network errors.
    }
  }

  async function refreshMessageSummaries() {
    if (!state.profile.riderId) return;
    const [conversations, unread] = await Promise.all([
      loadAllConversationPages(),
      apiFetch('GET', '/messages/unread-count'),
    ]);
    conversationSummaries = new Map(conversations.map((conversation) => [conversation.friend.riderId, conversation]));
    unreadMessageCount = Number.isFinite(unread.unreadCount) ? unread.unreadCount : 0;
    renderFriends();
  }

  function syncFriendActivityPolling() {
    clearInterval(friendActivityTimer);
    friendActivityTimer = undefined;
    if (!session) return;
    friendActivityTimer = setInterval(() => { void refreshFriendActivity(); }, 30_000);
  }

  // 'loading' until the first answer, so the empty prompt never flashes
  // before the list arrives; 'error' keeps the prompt hidden behind Retry.
  let friendsLoadState = 'loading';
  let friendsLoadError = '';

  function renderFriends() {
    const query = $('#friendSearch').value.trim().toLowerCase();
    const friends = state.friends
      .filter((friend) => [friend.displayName, friend.handle, friend.riderId].some((value) => value.toLowerCase().includes(query)))
      .sort((a, b) => {
        const aOnline = friendActivity.get(a.riderId)?.online === true;
        const bOnline = friendActivity.get(b.riderId)?.online === true;
        if (aOnline !== bOnline) return aOnline ? -1 : 1;
        return 0;
      });
    const onlineFriends = friends.filter((friend) => friendActivity.get(friend.riderId)?.online === true);
    const offlineFriends = friends.filter((friend) => friendActivity.get(friend.riderId)?.online !== true);

    const incomingRows = state.requests.map((person) => `<article class="request-row">${avatar(person)}<div class="identity"><strong>${escapeHtml(person.displayName)}</strong><span>${escapeHtml(person.handle)} · ${escapeHtml(person.status)}</span></div><div class="request-actions"><button class="request-safety" data-request-safety="${escapeHtml(person.id)}" aria-label="Report or block ${escapeHtml(person.displayName)}">${icon('shield')}</button><button class="decline" data-decline="${escapeHtml(person.id)}" aria-label="Decline ${escapeHtml(person.displayName)}">×</button><button class="accept" data-accept="${escapeHtml(person.id)}" aria-label="Accept ${escapeHtml(person.displayName)}">✓</button></div></article>`).join('');
    const outgoingRows = outgoingFriendRequests.map((person) => `<article class="request-row">${avatar(person)}<div class="identity"><strong>${escapeHtml(person.displayName)}</strong><span>${escapeHtml(person.handle)} · Pending</span></div><div class="request-actions"><button data-cancel-request="${escapeHtml(person.id)}" aria-label="Cancel request to ${escapeHtml(person.displayName)}">Cancel</button></div></article>`).join('');
    $('#requestList').innerHTML = incomingRows + outgoingRows;

    const friendRowHtml = (person) => {
      const activity = friendActivity.get(person.riderId);
      const online = activity?.online === true;
      const unread = conversationSummaries.get(person.riderId)?.unreadCount || 0;
      const inActiveRide = state.activeRide?.memberIds?.includes(person.riderId) === true;
      const activityCopy = inActiveRide ? 'In your group ride' : friendActivityLabel(activity);
      return `<button class="friend-row${online ? ' is-online' : ''}" data-friend="${escapeHtml(person.riderId)}">
        <span class="friend-avatar-wrap">${avatar(person)}<i class="friend-presence-dot ${online ? 'online' : 'offline'}" aria-hidden="true"></i></span>
        <span class="identity"><strong>${escapeHtml(person.displayName)}</strong><span class="friend-activity">${escapeHtml(activityCopy)}</span></span>
        ${unread > 0 ? `<span class="count-badge friend-unread-badge" aria-label="${unread} unread messages">${unread > 99 ? '99+' : unread}</span>` : ''}
        <span class="friend-more" aria-hidden="true">•••</span>
      </button>`;
    };
    $('#friendList').innerHTML = [
      onlineFriends.length
        ? `<section class="friend-group"><h2 class="friend-group-label">Online (${onlineFriends.length})</h2>${onlineFriends.map(friendRowHtml).join('')}</section>`
        : '',
      offlineFriends.length
        ? `<section class="friend-group"><h2 class="friend-group-label">Offline (${offlineFriends.length})</h2>${offlineFriends.map(friendRowHtml).join('')}</section>`
        : '',
    ].join('');
    const hasFriends = state.friends.length > 0;
    const hasVisibleFriends = friends.length > 0;
    const requestTotal = state.requests.length + outgoingFriendRequests.length;
    const hasRequests = requestTotal > 0;
    const empty = $('#friendEmpty');
    $('#requestSection').hidden = !hasRequests;
    $('#friendSection').hidden = !hasVisibleFriends;
    // A short list leaves the screen bare: offer a way to grow it.
    const invite = $('#friendInvite');
    if (invite) {
      invite.hidden = !hasVisibleFriends || query !== '' || state.friends.length >= 4;
      $('#friendInviteHandle').textContent = state.profile?.handle ?? '';
    }
    // Pending requests already fill the screen; the "build your circle"
    // prompt is for a genuinely empty list.
    empty.hidden = hasVisibleFriends || (hasRequests && !query) || (!hasFriends && friendsLoadState !== 'ready');
    const loading = friendsLoadState === 'loading' && !hasFriends && !hasRequests;
    $('#friendsLoading').hidden = !loading;
    $('#friendList').setAttribute('aria-busy', String(loading));
    const loadError = $('#friendsError');
    loadError.querySelector('span').textContent = friendsLoadError;
    loadError.hidden = !friendsLoadError;
    $('#friendEmptyTitle').textContent = query ? 'No matching friends' : 'No friends yet';
    $('#friendEmptyCopy').textContent = query
      ? 'Try a different name, handle or Rider ID.'
      : 'Use the add button above to connect by handle or Rider ID.';
    const count = $('#friendsCountBadge');
    if (count) {
      count.textContent = String(state.friends.length);
      count.hidden = !hasFriends;
    }
    const requestCount = $('#requestsCountBadge');
    if (requestCount) requestCount.textContent = String(requestTotal);
    $('#networkFriendCount').textContent = String(state.friends.length);
    $('#networkRequestCount').textContent = String(requestTotal);
    const navBadge = $('#friendsNavBadge');
    const attentionCount = state.requests.length + unreadMessageCount;
    if (navBadge) {
      navBadge.textContent = attentionCount > 99 ? '99+' : String(attentionCount);
      navBadge.hidden = attentionCount === 0;
    }
    // The avatar that opens the menu carries the same count.
    const avatarBadge = $('#mapAvatarBadge');
    if (avatarBadge) {
      avatarBadge.textContent = attentionCount > 99 ? '99+' : String(attentionCount);
      avatarBadge.hidden = attentionCount === 0;
      $('#mapAvatarButton')?.setAttribute('aria-label', attentionCount ? `Open menu, ${attentionCount} new from friends` : 'Open menu');
    }
    $$('[data-accept]').forEach((button) => button.addEventListener('click', () => acceptRequest(button.dataset.accept)));
    $$('[data-decline]').forEach((button) => button.addEventListener('click', () => declineRequest(button.dataset.decline)));
    $$('[data-request-safety]').forEach((button) => button.addEventListener('click', () => {
      const request = state.requests.find((candidate) => candidate.id === button.dataset.requestSafety);
      if (request) openRiderSafetyMenu(request, 'an incoming friend request');
    }));
    $$('[data-cancel-request]').forEach((button) => button.addEventListener('click', () => cancelRequest(button.dataset.cancelRequest)));
    $$('[data-friend]').forEach((button) => button.addEventListener('click', () => openFriendProfile(button.dataset.friend)));
  }

  async function openFriendProfile(riderId) {
    const friend = state.friends.find((person) => person.riderId === riderId);
    if (!friend) {
      if (activeFriendProfileRiderId === riderId) closeSheet();
      return;
    }

    const renderProfile = (profile, { loading = false, refreshError = false } = {}) => {
      const currentFriend = state.friends.find((person) => person.riderId === riderId);
      if (!currentFriend) {
        if (activeFriendProfileRiderId === riderId) closeSheet();
        return false;
      }
      const activity = friendActivity.get(riderId);
      const activityCopy = friendActivityLabel(activity);
      const inActiveRide = state.activeRide?.memberIds?.includes(riderId) === true;
      const rideLocation = rideMemberLocations.get(riderId);
      const liveRideLocation = inActiveRide && rideLocation && Date.now() - rideLocation.updatedAt <= RIDE_LOCATION_REFRESH_MS * 2
        ? rideLocation
        : null;
      const socialLinks = [
        profile.instagramUsername ? `<a class="social-link" href="https://www.instagram.com/${encodeURIComponent(profile.instagramUsername)}/" target="_blank" rel="noopener"><span>Instagram</span><strong>@${escapeHtml(profile.instagramUsername)}</strong>${icon('chevron')}</a>` : '',
        profile.tiktokUsername ? `<a class="social-link" href="https://www.tiktok.com/@${encodeURIComponent(profile.tiktokUsername)}" target="_blank" rel="noopener"><span>TikTok</span><strong>@${escapeHtml(profile.tiktokUsername)}</strong>${icon('chevron')}</a>` : '',
      ].filter(Boolean).join('');
      const sharedProfileCount = Number(Boolean(profile.instagramUsername)) + Number(Boolean(profile.tiktokUsername));
      const groupRideCount = state.activeRide?.memberIds?.length ?? 0;
      const profileAvatar = avatar({ ...currentFriend, avatarId: profile.avatarId || currentFriend.avatarId });
      const mapActionState = liveRideLocation
        ? ' aria-label="View rider on map"'
        : ' disabled aria-disabled="true" aria-label="Rider location not shared" title="This rider isn’t sharing a fresh private-ride location."';
      const shareLocationState = inActiveRide
        ? ` aria-pressed="${state.activeRide?.shareRideLocation === true}" aria-label="${state.activeRide?.shareRideLocation === true ? 'Stop sharing your location with this group ride' : 'Share your location with this group ride'}" title="Shares your location with everyone in your current group ride, not just this rider."`
        : ' disabled aria-disabled="true" aria-label="Share location unavailable outside a shared group ride" title="Available when you are in the same group ride."';

      presentSheet(currentFriend.displayName, `<article class="friend-profile-card">
          <div class="friend-profile-identity">
            <span class="friend-profile-avatar">${profileAvatar}<i class="friend-presence-dot ${activity?.online ? 'online' : 'offline'}" aria-hidden="true"></i></span>
            <div class="friend-profile-copy">
              <strong>${escapeHtml(currentFriend.displayName)}</strong>
              <span>${escapeHtml(currentFriend.handle)} · ${escapeHtml(activityCopy)}</span>
            </div>
          </div>
          ${profile.bio ? `<p class="friend-profile-bio">${escapeHtml(profile.bio)}</p>` : ''}
        </article>
        <div class="friend-profile-actions" aria-label="Rider actions">
          <button id="messageFriend"><span class="friend-action-icon">${icon('message')}</span><strong>Message</strong></button>
          <button id="shareFriendLocation"${shareLocationState}><span class="friend-action-icon">${icon('nav-arrow')}</span><strong>${inActiveRide && state.activeRide?.shareRideLocation === true ? 'Sharing location' : 'Share location'}</strong></button>
          <button id="friendMapAction"${mapActionState}><span class="friend-action-icon">${icon('location')}</span><strong>Map</strong></button>
          <button id="friendSafetyActions"><span class="friend-action-icon friend-action-more" aria-hidden="true">•••</span><strong>More</strong></button>
        </div>
        <div class="friend-profile-detail-list">
          <div><span class="setting-icon">${icon('location')}</span><span><strong>Location</strong><small>${liveRideLocation ? 'Shared in your current ride · updated recently' : 'Not shared with you'}</small></span></div>
          <div><span class="setting-icon">${icon('ride')}</span><span><strong>Group ride</strong><small>${inActiveRide ? `${groupRideCount} rider${groupRideCount === 1 ? '' : 's'} · riding together` : 'Not in your current ride'}</small></span></div>
          <div><span class="setting-icon">${icon('friends')}</span><span><strong>Shared profiles</strong><small>${sharedProfileCount ? `${sharedProfileCount} profile${sharedProfileCount === 1 ? '' : 's'} shared with you` : 'None shared'}</small></span></div>
        </div>
        ${loading
          ? '<p class="friend-profile-note friend-profile-note-quiet">Refreshing shared profile…</p>'
          : refreshError
            ? '<p class="friend-profile-note friend-profile-note-quiet">Couldn’t refresh shared profile. Reopen this rider to try again.</p>'
            : socialLinks
              ? `<div class="friend-profile-social"><span class="friend-profile-section-label">Shared profiles</span><div class="social-links">${socialLinks}</div></div>`
              : ''}
        ${liveRideLocation ? '<button id="viewFriendOnMap" class="friend-profile-view-map">View on Map</button>' : ''}`, () => {
        const showFriendOnMap = () => {
          if (!liveRideLocation) return;
          closeSheet();
          navigate('map');
          centreMap(liveRideLocation.lat, liveRideLocation.lon);
          const ridePeople = state.activeRide?.members || [];
          if (ridePeople.some((person) => person.riderId === riderId)) selectRider(riderId, ridePeople);
        };
        $('#shareFriendLocation').addEventListener('click', async () => {
          if (!inActiveRide || !state.activeRide) return;
          const enable = state.activeRide.shareRideLocation !== true;
          const ok = await setRideLocationSharing(enable);
          if (ok && activeFriendProfileRiderId === riderId) renderProfile(profile);
        });
        $('#messageFriend').addEventListener('click', () => openChat(currentFriend));
        $('#friendMapAction').addEventListener('click', showFriendOnMap);
        $('#viewFriendOnMap')?.addEventListener('click', showFriendOnMap);
        $('#friendSafetyActions').addEventListener('click', () => openFriendSafetyActions(currentFriend));
      });
      activeFriendProfileRiderId = riderId;
      return true;
    };

    // Scrub any previously-visible social links immediately. The authoritative
    // public profile response is the only thing allowed to reveal them again.
    if (!renderProfile(friend, { loading: true })) return;

    let profile;
    try {
      profile = await apiFetch('GET', `/profiles/${encodeURIComponent(riderId)}`);
    } catch {
      // The scrubbed friendship identity stays visible, but no stale social
      // links survive a failed privacy refresh.
      if (activeFriendProfileRiderId === riderId) renderProfile(friend, { refreshError: true });
      return;
    }
    if (activeFriendProfileRiderId !== riderId) return;
    renderProfile(profile);
  }

  function formatMessageTime(value) {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
  }

  /** "Today", "Yesterday", "Mon 30 Sep", or with the year when it isn't this year. */
  function formatMessageDay(value, now = new Date()) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
    if (days === 0) return 'Today';
    if (days === 1) return 'Yesterday';
    return date.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
  }

  function renderChatHideouts() {
    const section = $('#chatHideouts');
    const list = $('#chatHideoutList');
    const status = $('#chatHideoutStatus');
    if (!section || !list || !status || !activeChat) {
      if (section) section.hidden = true;
      return;
    }

    const provider = navigationProvider(state.navigationProvider);
    const providerLabel = NAVIGATION_PROVIDERS[provider].label;
    status.textContent = chatHideoutsLoading
      ? 'Loading…'
      : chatHideoutError
        ? chatHideoutError
        : chatHideouts.length === 1
          ? '1 saved'
          : `${chatHideouts.length} saved`;

    section.hidden = !chatHideoutsLoading && !chatHideoutError && chatHideouts.length === 0;
    list.innerHTML = chatHideouts.map((hideout) => {
      const mine = hideout.createdBy === state.profile.riderId;
      const coords = `${Number(hideout.lat).toFixed(4)}, ${Number(hideout.lon).toFixed(4)}`;
      return `<article class="chat-hideout-row">
        <span class="chat-hideout-icon" aria-hidden="true">${icon('location')}</span>
        <span class="chat-hideout-copy"><strong>${escapeHtml(hideout.name)}</strong><small>${escapeHtml(coords)}</small></span>
        <span class="chat-hideout-actions">
          <button type="button" data-open-hideout="${escapeHtml(hideout.id)}" aria-label="Open directions to ${escapeHtml(hideout.name)} in ${escapeHtml(providerLabel)}">${escapeHtml(providerLabel)}</button>
          ${mine ? `<button type="button" data-delete-hideout="${escapeHtml(hideout.id)}" aria-label="Delete hideout ${escapeHtml(hideout.name)}">×</button>` : ''}
        </span>
      </article>`;
    }).join('');

    $$('[data-open-hideout]', list).forEach((button) => {
      button.addEventListener('click', () => openChatHideout(button.dataset.openHideout));
    });
    $$('[data-delete-hideout]', list).forEach((button) => {
      button.addEventListener('click', () => void deleteChatHideout(button.dataset.deleteHideout));
    });
  }

  async function loadChatHideouts() {
    if (!activeChat || chatHideoutsLoading) return;
    const riderId = activeChat.riderId;
    chatHideoutsLoading = true;
    chatHideoutError = '';
    renderChatHideouts();
    try {
      const result = await apiFetch('GET', `/riders/${encodeURIComponent(state.profile.riderId)}/hideouts`);
      if (!activeChat || activeChat.riderId !== riderId) return;
      const hideouts = Array.isArray(result.hideouts) ? result.hideouts : [];
      chatHideouts = hideouts.filter((hideout) =>
        hideout
        && typeof hideout.id === 'string'
        && typeof hideout.name === 'string'
        && Number.isFinite(hideout.lat)
        && Number.isFinite(hideout.lon)
        && Array.isArray(hideout.participantIds)
        && hideout.participantIds.includes(riderId)
      );
    } catch {
      if (activeChat?.riderId === riderId) chatHideoutError = 'Couldn’t load hideouts';
    } finally {
      chatHideoutsLoading = false;
      renderChatHideouts();
    }
  }

  function openChatHideout(hideoutId) {
    const hideout = chatHideouts.find((item) => item.id === hideoutId);
    if (!hideout) return;
    const provider = navigationProvider(state.navigationProvider);
    if (provider !== 'in_app') {
      const href = navigationHref(provider, hideout.lat, hideout.lon, hideout.name);
      if (!href) {
        showToast('Couldn’t open directions.');
        return;
      }
      const opened = window.open(href, '_blank');
      if (opened) opened.opener = null;
      else window.location.href = href;
      return;
    }

    closeChat({ restoreFocus: false });
    navigate('map');
    requestAnimationFrame(() => {
      if (typeof google === 'undefined' || !map || usingFallbackMap) {
        showToast('Rider Comms navigation needs the live map.', 'error');
        return;
      }
      const location = new google.maps.LatLng(hideout.lat, hideout.lon);
      setDestinationMarker(location, hideout.name, `${hideout.lat.toFixed(5)}, ${hideout.lon.toFixed(5)}`);
    });
  }

  async function deleteChatHideout(hideoutId) {
    const hideout = chatHideouts.find((item) => item.id === hideoutId);
    if (!hideout || hideout.createdBy !== state.profile.riderId) return;
    try {
      await apiFetch('DELETE', `/hideouts/${encodeURIComponent(hideoutId)}`);
      chatHideouts = chatHideouts.filter((item) => item.id !== hideoutId);
      renderChatHideouts();
      showToast('Hideout deleted.');
    } catch {
      chatHideoutError = 'Couldn’t delete hideout';
      renderChatHideouts();
    }
  }

  function openPlanHideoutSheet() {
    if (!activeChat) return;
    const friend = activeChat;
    presentSheet('Plan a hideout', `
      <form id="planHideoutForm" class="form-field">
        <label for="hideoutName">Name</label>
        <input id="hideoutName" maxlength="100" autocomplete="off" placeholder="Name, like Petrol station on the A40">
        <div class="hideout-coordinate-grid">
          <label>Latitude<input id="hideoutLat" inputmode="decimal" autocomplete="off" placeholder="51.5074"></label>
          <label>Longitude<input id="hideoutLon" inputmode="decimal" autocomplete="off" placeholder="-0.1278"></label>
        </div>
        <button id="hideoutUseLocation" class="button secondary wide" type="button">Use my current location</button>
        <p class="caption">Save a meeting point shared with ${escapeHtml(friend.displayName)}. Use your location, or paste coordinates from a map.</p>
        <p id="planHideoutError" class="inline-error" role="alert" hidden></p>
        <button id="saveHideoutBtn" class="button primary wide" type="submit">Save hideout</button>
      </form>`, () => {
      $('#hideoutUseLocation').addEventListener('click', async () => {
        const button = $('#hideoutUseLocation');
        button.disabled = true;
        try {
          const position = await currentPosition();
          $('#hideoutLat').value = position.coords.latitude.toFixed(5);
          $('#hideoutLon').value = position.coords.longitude.toFixed(5);
        } catch (error) {
          showToast(locationAccessMessage(error, 'use your location for a hideout'), 'error');
        } finally {
          button.disabled = false;
        }
      });
      $('#planHideoutForm').addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = $('#hideoutName').value.trim();
        const latInput = $('#hideoutLat').value.trim();
        const lonInput = $('#hideoutLon').value.trim();
        const lat = Number(latInput);
        const lon = Number(lonInput);
        const errorEl = $('#planHideoutError');
        const save = $('#saveHideoutBtn');
        errorEl.hidden = true;

        if (!name || !latInput || !lonInput || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
          errorEl.textContent = 'Enter a name plus valid latitude and longitude coordinates.';
          errorEl.hidden = false;
          return;
        }

        save.disabled = true;
        save.textContent = 'Saving…';
        try {
          await apiFetch('POST', '/hideouts', { name, lat, lon, participantIds: [friend.riderId] });
          closeSheet();
          await loadChatHideouts();
          showToast('Hideout saved.');
        } catch (error) {
          const code = error instanceof ApiError ? error.body?.error : '';
          errorEl.textContent = code === 'participants_must_be_friends'
            ? 'Hideouts can only be shared with current friends.'
            : 'Couldn’t save that hideout. Try again.';
          errorEl.hidden = false;
          save.disabled = false;
          save.textContent = 'Save hideout';
        }
      });
    });
  }

  function renderChat() {
    if (!activeChat) return;
    const messages = $('#chatMessages');
    if (chatMessages.at(-1)?.fromRiderId === activeChat?.riderId) hideFriendTyping();
    let previousDay = '';
    let previous = null;
    messages.innerHTML = chatMessages.map((message) => {
      // A day label before the first message of each day, so times from
      // different days never read as one out-of-order conversation.
      const day = formatMessageDay(message.createdAt);
      const dayLabel = day && day !== previousDay ? `<p class="chat-day" role="separator">${escapeHtml(day)}</p>` : '';
      previousDay = day || previousDay;
      const mine = message.fromRiderId === state.profile.riderId;
      // A message straight after another from the same rider (same day,
      // within five minutes) sits tight under it, as in Messages.
      const follows = Boolean(previous && !dayLabel && previous.fromRiderId === message.fromRiderId
        && Math.abs(message.createdAt - previous.createdAt) < 5 * 60_000);
      previous = message;
      const failed = mine && message.status === 'failed';
      const status = message.status === 'pending'
        ? '<small>Sending…</small>'
        : failed
          ? '<small>Not sent. Tap to retry.</small>'
          : mine && message.id === chatPeerReadThroughMessageId
            ? '<small>Read</small>'
            : '';
      const body = `<span>${escapeHtml(message.text)}</span><time>${escapeHtml(formatMessageTime(message.createdAt))}</time>${status}`;
      return dayLabel + (failed
        ? `<button class="chat-bubble-row mine" data-retry-message="${escapeHtml(message.id)}" aria-label="Message failed. Retry sending."><span class="chat-bubble failed">${body}</span></button>`
        : `<div class="chat-bubble-row${mine ? ' mine' : ''}${follows ? ' follows' : ''}" data-message-id="${escapeHtml(message.id)}"${mine && message.status !== 'pending' ? ' data-mine' : ''}><div class="chat-bubble">${body}</div></div>`);
    }).join('');
    $('#chatEmpty').hidden = chatLoading || chatMessages.length > 0;
    $('#chatLoading').hidden = !(chatLoading && chatShowingLoading && chatMessages.length === 0);
    $('#chatLoadOlder').hidden = !chatNextCursor;
    $$('[data-retry-message]', messages).forEach((button) => button.addEventListener('click', () => void retryChatMessage(button.dataset.retryMessage)));
    renderChatHideouts();
  }

  function setChatError(message, unavailable = false) {
    const error = $('#chatError');
    error.querySelector('span').textContent = message || '';
    error.hidden = !message;
    $('#chatRetry').hidden = unavailable;
    $('#chatInput').disabled = unavailable;
    $('#chatSend').disabled = unavailable;
  }

  async function loadChatMessages({ older = false, showLoading = false, throwOnError = false } = {}) {
    if (!activeChat || (older && !chatNextCursor)) return;

    // Latest-thread refreshes are authoritative and must never be discarded
    // just because another chat fetch is already in flight. Older-page loads
    // remain user-driven and simply wait for a quiet thread.
    if (older && chatLoadPromise) return;
    while (!older && chatLoadPromise) {
      try { await chatLoadPromise; } catch { /* The queued latest fetch retries below. */ }
      if (!activeChat) return;
    }

    const riderId = activeChat.riderId;
    const run = (async () => {
      chatLoading = true;
      if (showLoading) {
        chatShowingLoading = true;
        setChatError('');
        renderChat();
      }
      try {
        const query = new URLSearchParams({ withRiderId: riderId, limit: '100' });
        if (older) query.set('before', chatNextCursor);
        const page = await apiFetch('GET', `/messages?${query.toString()}`);
        if (!activeChat || activeChat.riderId !== riderId) return;
        chatMessages = older || chatHasLoadedOlder
          ? window.RiderMessageState.dedupe([...page.messages, ...chatMessages])
          : window.RiderMessageState.reconcile(chatMessages, page.messages);
        if (older) chatHasLoadedOlder = true;
        if (!chatHasLoadedOlder || older) chatNextCursor = page.nextCursor;
        chatPeerReadThroughMessageId = page.peerReadThroughMessageId || null;
        setChatError('');
        if (!older) {
          try {
            await apiFetch('POST', '/messages/read', { withRiderId: riderId });
            await refreshMessageSummaries();
          } catch {
            // The conversation loaded successfully. Read-state reconciliation
            // can recover independently without turning the thread into an error.
          }
        }
        renderChat();
        if (!older) requestAnimationFrame(() => { $('#chatThread').scrollTop = $('#chatThread').scrollHeight; });
      } catch (error) {
        const unavailable = error instanceof ApiError && error.status === 403;
        setChatError(unavailable ? 'This conversation is no longer available.' : 'Couldn’t refresh messages. Check your connection and try again.', unavailable);
        // A 403 is authoritative relationship state, not a transport failure.
        // Transient failures must escape realtime callers so they rebaseline
        // instead of advancing the durable cursor with a stale open thread.
        if (throwOnError && !unavailable) throw error;
      } finally {
        chatLoading = false;
        chatShowingLoading = false;
        renderChat();
      }
    })();

    chatLoadPromise = run;
    try {
      await run;
    } finally {
      if (chatLoadPromise === run) chatLoadPromise = null;
    }
  }

  function openChat(friend) {
    if (window.RiderMovementSafety.isLockedForSafety(movementState)) {
      showToast('Messages stay locked until Rider Comms confirms you are stationary.');
      return;
    }
    chatReturnFocus = lastSheetTrigger || document.activeElement;
    closeSheet();
    activeChat = friend;
    chatMessages = [];
    chatNextCursor = null;
    chatHasLoadedOlder = false;
    chatPeerReadThroughMessageId = null;
    chatHideouts = [];
    chatHideoutsLoading = false;
    chatHideoutError = '';
    $('#chatTitle').textContent = friend.displayName;
    $('#chatEmptyCopy').textContent = `Messages in this thread are only available to you and ${friend.displayName}.`;
    $('#chatHandle').textContent = friend.handle;
    $('#chatAvatar').outerHTML = avatar(friend, 'avatar-sm').replace('<span ', '<span id="chatAvatar" ');
    $('#chatScreen').hidden = false;
    $('#app').setAttribute('inert', '');
    document.documentElement.classList.add('chat-open');
    // Friends screens scroll internally, so the document itself should always
    // be at zero here. Explicitly reset any stale iOS focus pan before the
    // composer can receive focus, then let the chat-open body lock prevent a
    // second document-level shift.
    window.scrollTo(0, 0);
    syncViewportEnvironment();
    setChatError('');
    renderChat();
    history.pushState({ screen: 'friends', chat: friend.riderId }, '', '#friends/chat');
    onGuardEntry = false;
    document.title = `${friend.displayName} · Rider Comms`;
    void loadChatMessages({ showLoading: true });
    void loadChatHideouts();
  }

  // "Typing…": sent at most every few seconds while the rider types, shown
  // for a few seconds when the friend's signal arrives (native:
  // FriendChatScreen, the same timings).
  const TYPING_SEND_INTERVAL_MS = 3_000;
  const TYPING_SHOW_MS = 6_000;
  let lastTypingSentAt = 0;
  let typingHideTimer = null;
  function noteChatTyping() {
    if (!activeChat || Date.now() - lastTypingSentAt < TYPING_SEND_INTERVAL_MS) return;
    lastTypingSentAt = Date.now();
    void apiFetch('POST', '/messages/typing', { toRiderId: activeChat.riderId }).catch(() => {});
  }
  function showFriendTyping(riderId) {
    if (!activeChat || activeChat.riderId !== riderId) return;
    $('#chatTypingText').textContent = `${activeChat.displayName || 'Your friend'} is typing…`;
    $('#chatTyping').hidden = false;
    clearTimeout(typingHideTimer);
    typingHideTimer = setTimeout(hideFriendTyping, TYPING_SHOW_MS);
  }
  function hideFriendTyping() {
    clearTimeout(typingHideTimer);
    const typing = $('#chatTyping');
    if (typing) typing.hidden = true;
  }

  // Long-press (or right-click) a bubble for Copy, and Delete on your own.
  let bubbleMenuMessageId = null;
  function openBubbleMenu(row, x, y) {
    const menu = $('#chatBubbleMenu');
    bubbleMenuMessageId = row.dataset.messageId;
    $('[data-bubble-action="delete"]', menu).hidden = !row.hasAttribute('data-mine');
    menu.hidden = false;
    const width = menu.offsetWidth || 160;
    menu.style.left = `${Math.max(12, Math.min(window.innerWidth - width - 12, x - width / 2))}px`;
    menu.style.top = `${Math.max(12, y - 64)}px`;
    haptic('select');
    $('button:not([hidden])', menu)?.focus();
  }
  function closeBubbleMenu() {
    $('#chatBubbleMenu').hidden = true;
    bubbleMenuMessageId = null;
  }
  async function runBubbleAction(action) {
    const id = bubbleMenuMessageId;
    closeBubbleMenu();
    const message = chatMessages.find((entry) => entry.id === id);
    if (!message) return;
    if (action === 'copy') {
      try { await navigator.clipboard.writeText(message.text); haptic('success'); showToast('Message copied.'); } catch { showToast('Couldn’t copy the message.'); }
      return;
    }
    if (action === 'delete') {
      try {
        await apiFetch('DELETE', `/messages/${encodeURIComponent(id)}`);
        chatMessages = chatMessages.filter((entry) => entry.id !== id);
        renderChat();
        showToast('Message deleted.');
      } catch {
        showToast('Couldn’t delete the message. Try again.');
      }
    }
  }

  function closeChat({ restoreFocus = true } = {}) {
    if (!activeChat) return;
    hideFriendTyping();
    closeBubbleMenu();
    activeChat = null;
    chatMessages = [];
    chatNextCursor = null;
    chatHasLoadedOlder = false;
    chatPeerReadThroughMessageId = null;
    chatHideouts = [];
    chatHideoutsLoading = false;
    chatHideoutError = '';
    $('#chatScreen').hidden = true;
    $('#app').removeAttribute('inert');
    document.documentElement.classList.remove('chat-open');
    syncViewportEnvironment();
    document.title = 'Friends · Rider Comms';
    if (restoreFocus) chatReturnFocus?.focus?.();
    chatReturnFocus = null;
  }

  async function sendChatText(text, localId) {
    if (!activeChat) return;
    const riderId = activeChat.riderId;
    try {
      // localId doubles as the client id, so Retry after a lost reply
      // returns the saved copy instead of posting the message twice.
      const sent = await apiFetch('POST', '/messages', { toRiderId: riderId, text, clientMessageId: localId });
      if (activeChat?.riderId !== riderId) return;
      chatMessages = window.RiderMessageState.acknowledge(chatMessages, localId, sent);
      renderChat();
      haptic('tap');
    } catch {
      haptic('warning');
      if (activeChat?.riderId !== riderId) return;
      chatMessages = chatMessages.map((message) => message.id === localId ? { ...message, status: 'failed' } : message);
      renderChat();
    }
  }

  function submitChatMessage() {
    const input = $('#chatInput');
    const text = input.value.trim();
    if (!activeChat || !text) return;
    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    chatMessages.push({ id: localId, fromRiderId: state.profile.riderId, toRiderId: activeChat.riderId, text, createdAt: Date.now(), status: 'pending' });
    input.value = '';
    renderChat();
    requestAnimationFrame(() => { $('#chatThread').scrollTop = $('#chatThread').scrollHeight; });
    void sendChatText(text, localId);
  }

  async function retryChatMessage(localId) {
    const target = chatMessages.find((message) => message.id === localId && message.status === 'failed');
    if (!target) return;
    chatMessages = chatMessages.map((message) => message.id === localId ? { ...message, status: 'pending' } : message);
    renderChat();
    await sendChatText(target.text, localId);
  }

  const REPORT_REASONS = [
    ['harassment', 'Harassment or threats', 'Abuse, threats or repeated unwanted contact', 'message'],
    ['sexual', 'Sexual or explicit content', 'Explicit messages, names or behaviour', 'shield'],
    ['unsafe', 'Unsafe behaviour', 'Dangerous conduct affecting rider safety', 'shield'],
    ['spam', 'Spam or scam', 'Advertising, scams or repeated unwanted messages', 'info'],
    ['other', 'Something else', 'Anything else that breaks the Community Guidelines', 'info'],
  ];

  /** Report flow shared by every place another rider appears (friend
   * profile, chat, ride roster, friend requests, Nearby Voice). */
  function openRiderReportSheet(person, source) {
    presentSheet('Report rider', `<article class="friend-more-card">
        <span class="friend-more-avatar">${avatar(person)}</span>
        <span><strong>${escapeHtml(person.displayName)}</strong><small>${escapeHtml(person.handle || '')}</small></span>
      </article>
      <p class="friend-more-intro">Choose the reason that best describes the issue. Our team reviews reports within 24 hours.</p>
      <div class="friend-more-menu" aria-label="Report reason">
        ${REPORT_REASONS.map(([reason, title, detail, glyph]) => `<button data-report-rider="${reason}"><span class="friend-more-icon">${icon(glyph)}</span><span><strong>${title}</strong><small>${detail}</small></span>${icon('chevron')}</button>`).join('')}
      </div>
      <p id="friendSafetyError" class="inline-error" role="alert" hidden></p>`, () => {
      $$('[data-report-rider]', $('#sheetBody')).forEach((button) => {
        button.addEventListener('click', () => void reportRider(person, button.dataset.reportRider, source));
      });
    });
  }

  /** Report and block for a rider who isn't (necessarily) a friend. */
  function openRiderSafetyMenu(person, source, onBlocked) {
    presentSheet(person.displayName || 'Rider', `<div class="friend-more-menu" aria-label="Safety actions">
        <button id="riderReportBtn"><span class="friend-more-icon">${icon('shield')}</span><span><strong>Report rider</strong><small>Harassment, explicit content, unsafe behaviour or spam</small></span>${icon('chevron')}</button>
        <button class="danger" id="riderBlockBtn"><span class="friend-more-icon">${icon('close')}</span><span><strong>Block rider</strong><small>You won’t see or hear each other in Nearby, and they can’t contact you</small></span>${icon('chevron')}</button>
      </div>
      <p id="friendSafetyError" class="inline-error" role="alert" hidden></p>`, () => {
      $('#riderReportBtn').addEventListener('click', () => openRiderReportSheet(person, source));
      $('#riderBlockBtn').addEventListener('click', () => void blockRider(person, onBlocked, '#riderBlockBtn'));
    });
  }

  function openFriendReportActions(friend) {
    openRiderReportSheet(friend, 'the PWA friend profile');
  }

  function openFriendSafetyActions(friend) {
    presentSheet('More actions', `<article class="friend-more-card">
        <span class="friend-more-avatar">${avatar(friend)}</span>
        <span><strong>${escapeHtml(friend.displayName)}</strong><small>${escapeHtml(friend.handle)}</small></span>
      </article>
      <div class="friend-more-menu" aria-label="Connection actions">
        <button id="shareFriendIdMore"><span class="friend-more-icon">${icon('share')}</span><span><strong>Share Rider ID</strong><small>Send or copy this rider’s ID</small></span>${icon('chevron')}</button>
        <button id="removeFriendBtn"><span class="friend-more-icon">${icon('friends')}</span><span><strong>Remove friend</strong><small>End this Rider Comms connection</small></span>${icon('chevron')}</button>
      </div>
      <span class="friend-more-section-label">Safety</span>
      <div class="friend-more-menu" aria-label="Safety actions">
        <button id="reportFriendBtn"><span class="friend-more-icon">${icon('shield')}</span><span><strong>Report rider</strong><small>Harassment, unsafe behaviour or spam</small></span>${icon('chevron')}</button>
        <button class="danger" id="blockFriendBtn"><span class="friend-more-icon">${icon('close')}</span><span><strong>Block rider</strong><small>Remove this connection and prevent further contact</small></span>${icon('chevron')}</button>
      </div>
      <p id="friendSafetyError" class="inline-error" role="alert" hidden></p>`, () => {
      $('#shareFriendIdMore').addEventListener('click', async () => {
        const message = `${friend.displayName} on Rider Comms: ${friend.riderId}`;
        if (navigator.share) {
          try { await navigator.share({ text: message }); return; }
          catch (error) { if (error?.name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(friend.riderId); showToast('Rider ID copied.'); }
        catch { showToast(friend.riderId); }
      });
      $('#removeFriendBtn').addEventListener('click', () => void removeFriend(friend));
      $('#reportFriendBtn').addEventListener('click', () => openFriendReportActions(friend));
      $('#blockFriendBtn').addEventListener('click', () => void blockFriend(friend));
    });
  }

  async function removeFriend(friend) {
    if (!window.confirm(`Remove ${friend.displayName} from your friends list?`)) return;
    const button = $('#removeFriendBtn');
    const error = $('#friendSafetyError');
    button.disabled = true;
    error.hidden = true;
    try {
      await apiFetch(
        'DELETE',
        `/riders/${encodeURIComponent(state.profile.riderId)}/friends/${encodeURIComponent(friend.riderId)}`,
      );
      state.friends = state.friends.filter((candidate) => candidate.riderId !== friend.riderId);
      state.requests = state.requests.filter((request) => request.riderId !== friend.riderId);
      outgoingFriendRequests = outgoingFriendRequests.filter((request) => request.riderId !== friend.riderId);
      conversationSummaries.delete(friend.riderId);
      persist();
      renderFriends();
      if (activeChat?.riderId === friend.riderId) closeChat({ restoreFocus: false });
      closeSheet();
      showToast(`${friend.displayName} removed from friends.`);
      void Promise.all([refreshFriendNetwork(), refreshMessageSummaries()]).catch(() => {});
    } catch {
      button.disabled = false;
      error.textContent = 'Couldn’t remove that friend. Check your connection and try again.';
      error.hidden = false;
    }
  }

  async function reportRider(person, reason, source) {
    const error = $('#friendSafetyError');
    error.hidden = true;
    $$('[data-report-rider]', $('#sheetBody')).forEach((button) => { button.disabled = true; });
    try {
      await apiFetch('POST', '/reports', {
        riderId: person.riderId,
        reason,
        details: `Reported from ${source}`,
      });
      closeSheet();
      showToast('Report received. We review reports within 24 hours.');
    } catch {
      error.textContent = 'Couldn’t send that report. Check your connection and try again.';
      error.hidden = false;
      $$('[data-report-rider]', $('#sheetBody')).forEach((button) => { button.disabled = false; });
    }
  }

  /** Blocks anyone (friend or not) and drops them from every local list. */
  async function blockRider(person, onBlocked, buttonSelector = '#blockFriendBtn') {
    if (!window.confirm(`Block ${person.displayName}? You won’t see or hear each other in Nearby, and they can’t message you or send friend requests. You can unblock them in Settings.`)) return;
    const button = $(buttonSelector);
    const error = $('#friendSafetyError');
    if (button) button.disabled = true;
    if (error) error.hidden = true;
    try {
      await apiFetch('POST', '/blocks', { riderId: person.riderId });
      state.friends = state.friends.filter((candidate) => candidate.riderId !== person.riderId);
      state.requests = state.requests.filter((request) => request.riderId !== person.riderId);
      nearbyRiders = nearbyRiders.filter((candidate) => candidate.riderId !== person.riderId);
      if (state.selectedRiderId === person.riderId) state.selectedRiderId = null;
      persist();
      renderFriends();
      renderMapRiders();
      if (activeChat?.riderId === person.riderId) closeChat({ restoreFocus: false });
      closeSheet();
      onBlocked?.();
      showToast(`${person.displayName} blocked.`, 'info');
    } catch {
      if (button) button.disabled = false;
      if (error) {
        error.textContent = 'Couldn’t block that rider. Check your connection and try again.';
        error.hidden = false;
      }
    }
  }

  function blockFriend(friend) {
    return blockRider(friend);
  }

  // Live social updates retry 1–2 s after a first failure, then wait longer
  // each time, up to 30 s, so a long dead zone doesn't drain the battery and
  // riders coming back into signal don't all retry at the same moment. The
  // native app uses the same rule (mobile/src/friends/socialRetry.ts).
  function socialRetryDelayMs(failures, random = Math.random) {
    const ceiling = Math.min(2000 * 2 ** Math.min(Math.max(0, failures), 4), 30_000);
    return Math.round(ceiling / 2 + random() * (ceiling / 2));
  }

  function waitForSocialRetry(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function runSocialEventLoop(generation) {
    let failures = 0;
    while (session && generation === socialEventGeneration) {
      try {
        if (!socialEventCursor) {
          const baseline = await apiFetch('GET', '/social/events?limit=100&waitMs=0');
          if (generation !== socialEventGeneration) return;
          socialEventCursor = baseline.cursor;

          // Cursor establishment is only valid once every authoritative social
          // snapshot succeeds. If any fetch fails, the catch below clears the
          // cursor so recovery starts from a new tail instead of keeping stale
          // local state behind an already-advanced cursor.
          await Promise.all([
            refreshFriendNetwork(),
            refreshMessageSummaries(),
            refreshProfileAuthoritative(),
          ]);
          if (activeChat) await loadChatMessages({ throwOnError: true });
          if (activeFriendProfileRiderId) await openFriendProfile(activeFriendProfileRiderId);
        }

        let page = await apiFetch(
          'GET',
          `/social/events?after=${encodeURIComponent(socialEventCursor)}&limit=100&waitMs=25000`,
          undefined,
          30_000,
        );
        if (generation !== socialEventGeneration) return;

        let networkDirty = false;
        let messageDirty = false;
        let chatDirty = false;
        let selfProfileDirty = false;
        const friendProfileDirtyRiderIds = new Set();

        while (true) {
          for (const event of Array.isArray(page.events) ? page.events : []) {
            const peerProfileDirty = event.type === 'social_refresh'
              && event.entityId === 'profile'
              && event.actorRiderId !== state.profile.riderId;
            if (event.type === 'friend_request' || event.type === 'friend_request_resolved' || event.type === 'friend_removed' || peerProfileDirty) {
              networkDirty = true;
            }
            if (event.type === 'message' || event.type === 'message_read' || event.type === 'friend_removed') {
              messageDirty = true;
            }
            if (event.type === 'message' || event.type === 'message_read' || event.type === 'friend_removed') chatDirty = true;
            if (peerProfileDirty) friendProfileDirtyRiderIds.add(event.actorRiderId);
            if (event.type === 'typing') showFriendTyping(event.actorRiderId);
            if (event.type === 'social_refresh' && event.entityId === 'profile' && event.actorRiderId === state.profile.riderId) {
              selfProfileDirty = true;
            }
          }
          socialEventCursor = page.cursor || socialEventCursor;
          if (!page.hasMore || generation !== socialEventGeneration) break;
          page = await apiFetch(
            'GET',
            `/social/events?after=${encodeURIComponent(socialEventCursor)}&limit=100&waitMs=0`,
          );
        }

        if (generation !== socialEventGeneration) return;
        if (selfProfileDirty) await refreshProfileAuthoritative();
        if (networkDirty) await refreshFriendNetwork();
        if (messageDirty) await refreshMessageSummaries();
        if (chatDirty && activeChat) await loadChatMessages({ throwOnError: true });

        const openProfileRiderId = activeFriendProfileRiderId;
        if (openProfileRiderId && !state.friends.some((friend) => friend.riderId === openProfileRiderId)) {
          closeSheet();
        } else if (openProfileRiderId && friendProfileDirtyRiderIds.has(openProfileRiderId)) {
          await openFriendProfile(openProfileRiderId);
        }
        failures = 0;
      } catch {
        if (generation !== socialEventGeneration || !session) return;
        socialEventCursor = undefined;
        await waitForSocialRetry(socialRetryDelayMs(failures));
        failures += 1;
      }
    }
  }

  function startSocialEvents() {
    socialEventGeneration += 1;
    socialEventCursor = undefined;
    void runSocialEventLoop(socialEventGeneration);
  }

  function stopSocialEvents() {
    socialEventGeneration += 1;
    socialEventCursor = undefined;
  }

  /**
   * Resolves a list of bare rider IDs (all a ride roster or a presence
   * "in zone with" response carries) into display-ready {riderId,
   * displayName, handle} via GET /profiles/:id — one lookup per ID, same
   * as loadFriendsData() below does for incoming friend requests. Ride
   * rosters and nearby-rider lists are always small, so N lookups here is
   * fine. Falls back to showing the bare ID for a lookup that fails
   * (blocked, or the rider vanished) rather than dropping that rider
   * entirely.
   */
  async function resolveRiderProfiles(riderIds) {
    return Promise.all(riderIds.map(async (riderId) => {
      try {
        const profile = await apiFetch('GET', `/profiles/${encodeURIComponent(riderId)}`);
        return { riderId, displayName: profile.displayName || riderId, handle: profile.handle || '', avatarId: profile.avatarId || 'ember' };
      } catch {
        return { riderId, displayName: riderId, handle: riderId, avatarId: 'ember' };
      }
    }));
  }

  /**
   * Loads the rider's real friends + incoming/outgoing requests from the
   * backend (GET /riders/:id/friends, GET /riders/:id/friend-requests).
   * Request responses include joined profile summaries, so this remains two
   * bounded SQL-backed requests regardless of how many riders are listed.
   */
  async function refreshFriendNetwork() {
    if (!state.profile.riderId) return;
    const [friendsResult, requestsResult, activityResult] = await Promise.all([
      loadAllFriendPages(),
      loadAllFriendRequestPages(),
      apiFetch('GET', '/friends/activity').catch(() => null),
    ]);
    state.friends = friendsResult.map((friend) => ({
      riderId: friend.riderId,
      displayName: friend.displayName,
      handle: friend.handle,
      avatarId: friend.avatarId || 'ember',
      status: 'Connected',
    }));
    if (activityResult) {
      friendActivity = new Map((Array.isArray(activityResult.activity) ? activityResult.activity : []).map((item) => [item.riderId, item]));
    }

    const incoming = requestsResult.incoming.filter((request) => request.status === 'pending');
    state.requests = incoming.map((request) => {
      const profile = requestsResult.profiles?.[request.fromRiderId];
      return {
        id: request.id,
        riderId: request.fromRiderId,
        displayName: profile?.displayName ?? request.fromRiderId,
        handle: profile?.handle ?? request.fromRiderId,
        avatarId: profile?.avatarId || 'ember',
        status: 'Wants to connect',
      };
    });
    const outgoing = requestsResult.outgoing.filter((request) => request.status === 'pending');
    outgoingFriendRequests = outgoing.map((request) => {
      const profile = requestsResult.profiles?.[request.toRiderId];
      return {
        id: request.id,
        riderId: request.toRiderId,
        displayName: profile?.displayName ?? request.toRiderId,
        handle: profile?.handle ?? request.toRiderId,
        avatarId: profile?.avatarId || 'ember',
      };
    });
    persist();
    renderFriends();
  }

  async function loadFriendsData() {
    if (!state.profile.riderId) return;
    // Network and message summaries are independent authoritative resources:
    // apply either successful snapshot even when the other one fails, and say
    // which one didn't load. Realtime callers use the throwing functions directly.
    const [network, messages] = await Promise.allSettled([refreshFriendNetwork(), refreshMessageSummaries()]);
    const failed = network.status === 'rejected' ? network : messages.status === 'rejected' ? messages : null;
    friendsLoadState = failed ? 'error' : 'ready';
    friendsLoadError = failed ? friendsLoadErrorMessage(failed === network ? 'friends' : 'messages', failed.reason) : '';
    renderFriends();
  }

  /** One sentence: what didn't load, then what to do (native:
   * socialRefreshErrorMessage). No answer at all, or a server error, points
   * at the connection. */
  function friendsLoadErrorMessage(part, error) {
    const status = typeof error?.status === 'number' ? error.status : 0;
    const what = part === 'messages' ? 'Couldn’t load your messages.' : 'Couldn’t load friends.';
    return status === 0 || status >= 500 ? `${what} Check your connection and try again.` : `${what} Try again.`;
  }

  async function acceptRequest(requestId) {
    try {
      const result = await apiFetch('POST', `/friends/requests/${encodeURIComponent(requestId)}/accept`, {});
      state.requests = state.requests.filter((request) => request.id !== requestId);
      if (!state.friends.some((friend) => friend.riderId === result.friend.riderId)) {
        state.friends.push({ riderId: result.friend.riderId, displayName: result.friend.displayName, handle: result.friend.handle, avatarId: result.friend.avatarId || 'ember', status: 'Connected now' });
      }
      persist();
      renderFriends();
      showToast(`${result.friend.displayName} added to friends.`);
    } catch {
      showToast('Couldn’t accept that request. Try again.');
    }
  }

  async function declineRequest(requestId) {
    try {
      await apiFetch('POST', `/friends/requests/${encodeURIComponent(requestId)}/decline`, {});
      state.requests = state.requests.filter((request) => request.id !== requestId);
      persist();
      renderFriends();
      showToast('Request declined.');
    } catch {
      showToast('Couldn’t decline that request. Try again.');
    }
  }

  async function cancelRequest(requestId) {
    try {
      await apiFetch('DELETE', `/friends/requests/${encodeURIComponent(requestId)}`);
      outgoingFriendRequests = outgoingFriendRequests.filter((request) => request.id !== requestId);
      renderFriends();
      showToast('Request cancelled.');
    } catch {
      showToast('Couldn’t cancel that request. Try again.');
    }
  }

  const FRIEND_REQUEST_ERROR_MESSAGES = {
    cannot_friend_yourself: 'You can’t send a friend request to yourself.',
    rider_not_found: 'No rider with that handle or Rider ID was found.',
    blocked: 'This connection is unavailable.',
    request_exists: 'A friend request is already pending between you.',
    already_friends: 'You are already friends with this rider.',
    rate_limited: 'Too many requests. Wait a moment and try again.',
    unauthorized: 'Your session has expired. Sign in again.',
  };

  async function sendFriendRequest(riderId) {
    try {
      await apiFetch('POST', '/friends/requests', { toRiderId: riderId });
      $('#friendFeedback').textContent = 'Request sent. We’ll show it here when they respond.';
      loadFriendsData();
    } catch (error) {
      const code = error instanceof ApiError ? error.body?.error : undefined;
      $('#friendFeedback').textContent = FRIEND_REQUEST_ERROR_MESSAGES[code] || 'Couldn’t send that request. Try again.';
    }
  }

  // Opens an in-app route from a notification (see docs/sw.js):
  // '#friends', or '#chat:<riderId>' for that friend's chat.
  async function openAppRoute(route) {
    const chat = /^#chat:([A-Za-z0-9_-]+)$/.exec(String(route || ''));
    if (!chat) {
      navigate(String(route || '#map').replace(/^#/, ''));
      return;
    }
    navigate('friends');
    let friend = state.friends.find((person) => person.riderId === chat[1]);
    if (!friend) {
      await loadFriendsData();
      friend = state.friends.find((person) => person.riderId === chat[1]);
    }
    if (friend) openChat(friend);
  }
  function renderRide() {
    const active = Boolean(state.activeRide);
    $('#rideJoinState').hidden = active;
    if (!active) {
      clearPrivateRideVoiceOptIn();
      renderRecentRides();
    }
    $('#rideActiveState').hidden = !active;
    $('#rideShareTop').hidden = !active;
    $('#ridePill').hidden = !active;
    const menuLive = $('#appMenuRide');
    if (menuLive) menuLive.hidden = !active;
    // The floating ride pill covers the last ~50px of every screen; give
    // scrollable screens room to clear it.
    document.documentElement.classList.toggle('ride-pill-visible', active);
    syncRideLocationSharing();
    syncVoiceConnection({ automatic: true });
    if (privateRideVoiceNeedsOptIn()) renderVoiceStatus();
    syncRideRosterPolling();
    if (!active) {
      renderRegroupPoint();
      return;
    }
    const ride = state.activeRide;
    const locationToggle = $('#activeRideLocationConsent');
    locationToggle.checked = ride.shareRideLocation === true;
    $('#activeRideLocationStatus').textContent = ride.shareRideLocation
      ? 'On. Riders in this ride can see where you are. It stops when you switch it off, leave the ride or the ride ends.'
      : 'Off. Riders in this ride can’t see where you are.';
    const members = (ride.members || ride.memberIds.map((riderId) => ({ riderId, displayName: riderId, handle: riderId })))
      // Show this rider from their own profile, never from a lookup fallback.
      .map((person) => (person.riderId === state.profile.riderId
        ? { ...person, displayName: state.profile.displayName || person.displayName, handle: state.profile.handle || person.handle, avatarId: state.profile.avatarId || person.avatarId }
        : person));
    $('#activeRideCode').textContent = ride.code || 'Invite expired';
    $('#ridePillCode').textContent = ride.code || 'Invite expired';
    $('#copyRideCode').disabled = !ride.code;
    $('#rideShareTop').disabled = !ride.code;
    $('#rideRole').textContent = ride.isHost ? 'host' : 'member';
    const riderCount = `${members.length} ${members.length === 1 ? 'rider' : 'riders'}`;
    $('#memberCount').textContent = riderCount;
    $('#rideRosterCount').textContent = String(members.length);
    $('#rideRosterCount').setAttribute('aria-label', riderCount);
    const pillCount = $('#ridePill .pill-count');
    if (pillCount) pillCount.textContent = String(members.length);
    $('#leaveRideBtn').textContent = ride.isHost ? 'End ride' : 'Leave ride';
    $('#rideRoster').innerHTML = members.map((person) => {
      const canRemove = ride.isHost && person.riderId !== state.profile.riderId;
      const removeButton = canRemove
        ? `<button type="button" class="roster-remove" data-remove-ride-member="${escapeHtml(person.riderId)}" aria-label="Remove ${escapeHtml(person.displayName)} from this ride">${icon('close')}</button>`
        : '';
      const safetyButton = person.riderId !== state.profile.riderId
        ? `<button type="button" class="roster-safety" data-rider-safety="${escapeHtml(person.riderId)}" aria-label="Report or block ${escapeHtml(person.displayName)}">${icon('shield')}</button>`
        : '';
      return `<article class="roster-row">${avatar(person, 'small')}<div class="identity"><strong>${escapeHtml(person.displayName)}${person.riderId === state.profile.riderId ? ' · You' : ''}</strong><span>${escapeHtml(person.handle)}${person.riderId === ride.createdBy ? '<b class="roster-host-inline" aria-hidden="true"> · Host</b>' : ''}${rideMemberLocations.get(person.riderId)?.batteryLow === true ? '<b class="roster-battery-low"> · Low battery</b>' : ''}</span></div><span class="roster-status">${person.riderId === ride.createdBy ? 'Host' : 'Member'}</span>${safetyButton}${removeButton}</article>`;
    }).join('');
    renderMapRiders();
  }

  /**
   * Fetches display info for the active ride's current member IDs (GET
   * /profiles/:id, same lookup-per-id pattern as loadFriendsData) and
   * re-renders. Called after every real ride action below, since the
   * roster comes straight from the backend rather than being invented
   * client-side.
   */
  async function loadRideRoster() {
    if (!state.activeRide) return;
    const rideId = state.activeRide.rideId;
    const members = await resolveRiderProfiles(state.activeRide.memberIds);
    if (state.activeRide?.rideId !== rideId) return;
    state.activeRide.members = members;
    persist();
    renderRide();
  }

  // While the app is open in a ride, keep the ride current on every screen,
  // as the native app does (RIDE_ROSTER_REFRESH_MS in RideContext): riders
  // join with the invite code at any time, the host can remove someone or
  // set a regroup point, and nothing else tells a rider on the map. Profiles
  // are only fetched again when the member list changes.
  const RIDE_ROSTER_REFRESH_MS = 10_000;
  let rideRosterTimer;
  function syncRideRosterPolling() {
    const wanted = Boolean(state.activeRide) && document.visibilityState === 'visible';
    if (wanted && !rideRosterTimer) {
      rideRosterTimer = setInterval(() => {
        if (!state.activeRide || document.visibilityState !== 'visible') {
          clearInterval(rideRosterTimer);
          rideRosterTimer = undefined;
          return;
        }
        void refreshActiveRide({ poll: true });
      }, RIDE_ROSTER_REFRESH_MS);
    } else if (!wanted && rideRosterTimer) {
      clearInterval(rideRosterTimer);
      rideRosterTimer = undefined;
    }
  }

  const sameMembers = (a = [], b = []) => a.length === b.length && a.every((riderId) => b.includes(riderId));

  // Reconcile membership, invite validity and private location consent from
  // the server. Cached ride details are never enough to resume sharing.
  async function refreshActiveRide({ poll = false } = {}) {
    const version = rideRefreshVersion;
    try {
      const previous = state.activeRide;
      const { ride } = await apiFetch('GET', '/rides/current');
      if (version !== rideRefreshVersion) return;
      state.activeRide = ride ? {
        rideId: ride.rideId, code: ride.code, isHost: ride.createdBy === state.profile.riderId,
        createdBy: ride.createdBy, memberIds: ride.memberIds,
        shareRideLocation: ride.shareRideLocation === true,
        regroup: ride.regroup ?? null,
        members: previous?.rideId === ride.rideId ? previous.members : undefined,
        createdAt: ride.createdAt,
      } : null;
      noteRideStats(state.activeRide);
      announceRegroup(previous?.rideId === ride?.rideId ? previous?.regroup : undefined, ride?.regroup ?? null, ride?.createdBy === state.profile.riderId);
      if (ride) await stopPublicPresenceForRide();
      if (!ride) {
        state.selectedRiderId = null;
        rideMemberLocations = new Map();
      }
      persist();
      renderRide();
      const membersChanged = !previous?.members || previous.rideId !== ride?.rideId || !sameMembers(previous.memberIds, ride?.memberIds);
      if (ride && (!poll || membersChanged)) await loadRideRoster();
      else if (!ride && previous) {
        void refreshRideHostAllowance();
        showToast(`That ride has ended. ${rideEndSummary(previous.rideId)}`.trim());
      }
    } catch {
      // Transient failures leave the last verified state intact. A fresh
      // login starts with no verified ride and can retry from the Ride tab.
    }
  }

  let rideHostAllowance = null;
  let hostAllowanceRequest = 0;
  const hostResetDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

  function parseRideHostAllowance(value) {
    if (!value || typeof value !== 'object') return null;
    if (value.mode === 'unlimited') return { mode: 'unlimited' };
    const { mode, remaining, limit, resetsOn } = value;
    if (mode !== 'limited' || !Number.isSafeInteger(limit) || limit < 1
      || !Number.isSafeInteger(remaining) || remaining < 0 || remaining > limit
      || typeof resetsOn !== 'string' || !/^\d{4}-\d{2}-01$/.test(resetsOn) || !Number.isFinite(Date.parse(resetsOn))) return null;
    return { mode, remaining, limit, resetsOn };
  }

  function hostAllowanceExhausted() {
    return rideHostAllowance?.mode === 'limited' && rideHostAllowance.remaining === 0;
  }

  function renderRideHostAllowance() {
    const summary = $('#rideHostAllowance');
    const button = $('#createRideBtn');
    if (rideHostAllowance === 'checking') summary.textContent = 'Checking hosting allowance…';
    else if (rideHostAllowance === null) summary.textContent = 'Couldn’t check hosting allowance. You can still try to start a ride or join with a code.';
    else if (rideHostAllowance.mode === 'unlimited') summary.textContent = 'Your plan has no monthly hosting cap.';
    else {
      const reset = hostResetDate.format(new Date(rideHostAllowance.resetsOn));
      summary.textContent = `${rideHostAllowance.remaining} of ${rideHostAllowance.limit} Free rides left to host. Resets ${reset} (UK time). You can still join with a code.`;
    }
    $('#rideHostAllowanceRetry').hidden = rideHostAllowance !== null;
    if (!button.disabled) button.querySelector('span').textContent = hostAllowanceExhausted() ? 'Check allowance' : 'Start a ride';
  }

  async function refreshRideHostAllowance() {
    if (state.screen !== 'ride' || state.activeRide || !session?.token) return;
    const token = session.token;
    const request = ++hostAllowanceRequest;
    rideHostAllowance = 'checking';
    renderRideHostAllowance();
    const snapshot = await apiFetch('GET', '/rides/hosting-allowance', undefined, 6000).catch(() => null);
    if (request !== hostAllowanceRequest || session?.token !== token || state.screen !== 'ride' || state.activeRide) return;
    rideHostAllowance = parseRideHostAllowance(snapshot);
    renderRideHostAllowance();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void refreshRideHostAllowance();
  });

  const RIDE_ERROR_MESSAGES = {
    invalid_or_expired: 'That code doesn’t match an active ride. Check it with your host.',
    ride_full: 'This ride is full (20 riders max). Ask the host to start another.',
    free_ride_host_limit_reached: 'You’ve hosted 2 group rides this month. You can still join a friend’s ride. Hosting resets on the 1st (UK time).',
    rate_limited: 'Too many attempts. Wait a moment and try again.',
    email_verification_required: 'Verify your email first: open the link we sent you (Settings → Account and login → Email).',
    terms_acceptance_required: 'Accept the latest Terms in Settings before riding with others.',
    // No signal is a different problem from a bad code (start and join share these).
    network_error: 'Couldn’t reach Rider Comms. Check your connection and try again.',
    timed_out: 'Couldn’t reach Rider Comms. Check your connection and try again.',
  };

  /** Creates a real private ride (POST /rides) — the backend returns the
   * real ride ID and a fresh six-character share code. */
  async function createRide() {
    if (hostAllowanceExhausted()) {
      void refreshRideHostAllowance();
      return;
    }
    const button = $('#createRideBtn');
    button.disabled = true;
    button.textContent = 'Starting…';
    try {
      if (!(await preflightMicrophoneAccess())) return;
      // Live location is chosen inside the ride, once it exists.
      const result = await apiFetch('POST', '/rides', {});
      rideRefreshVersion += 1;
      state.activeRide = { rideId: result.rideId, code: result.code, isHost: true, createdBy: result.createdBy, memberIds: result.memberIds, shareRideLocation: false };
      await stopPublicPresenceForRide();
      state.selectedRiderId = null;
      persist();
      renderRide();
      navigate('ride');
      showToast('Your private ride is ready.');
      await loadRideRoster();
    } catch (error) {
      const reason = error instanceof ApiError ? error.body?.error : undefined;
      showToast(RIDE_ERROR_MESSAGES[reason]
        || (error instanceof ApiError && error.status >= 500 ? 'Couldn’t start the ride. Check your connection and try again.' : 'Couldn’t start the ride.'), 'error');
      if (reason === 'free_ride_host_limit_reached') void refreshRideHostAllowance();
    } finally {
      button.disabled = false;
      button.innerHTML = `${icon('plus')}<span>Start a ride</span>`;
      renderRideHostAllowance();
    }
  }

  /** Joins a real ride by its share code (POST /rides/join), then fetches
   * the ride's full membership (GET /rides/:id) — the join response only
   * carries the new rideId. Surfaces the backend's real ride_full (409) and
   * invalid/expired-code errors inline instead of guessing at them. */
  async function joinRideByCode(code) {
    const errorEl = $('#rideError');
    const button = $('#joinRideForm button[type="submit"]');
    errorEl.hidden = true;
    button.disabled = true;
    button.textContent = 'Joining…';
    try {
      const joined = await apiFetch('POST', '/rides/join', { code });
      const ride = await apiFetch('GET', `/rides/${encodeURIComponent(joined.rideId)}`);
      rideRefreshVersion += 1;
      clearPrivateRideVoiceOptIn();
      state.activeRide = { rideId: ride.rideId, code, isHost: ride.createdBy === state.profile.riderId, createdBy: ride.createdBy, memberIds: ride.memberIds, shareRideLocation: false };
      await stopPublicPresenceForRide();
      state.selectedRiderId = null;
      persist();
      renderRide();
      navigate('ride');
      showToast('You joined the ride.');
      await loadRideRoster();
    } catch (error) {
      const code2 = error instanceof ApiError ? error.body?.error : undefined;
      errorEl.textContent = RIDE_ERROR_MESSAGES[code2] || 'Couldn’t join that ride. Try again.';
      errorEl.hidden = false;
    } finally {
      // The code stays in the field so the rider can fix one character.
      button.textContent = 'Join ride';
      syncRideJoinButton();
    }
  }

  /** Ends (host, DELETE /rides/:id) or leaves (member, POST
   * /rides/:id/leave) the active ride for real. The backend rejects a
   * host's own leaveRide call (a ride's host can only end it, not leave
   * it) — see rideStore.ts — so which call to make is picked from the
   * ride's real createdBy, not from client-side role bookkeeping. */
  async function endRide() {
    if (!state.activeRide) return;
    const ride = state.activeRide;
    const message = ride.isHost ? 'End this ride for everyone?' : 'Leave this ride?';
    if (!window.confirm(message)) return;
    try {
      if (ride.isHost) await apiFetch('DELETE', `/rides/${encodeURIComponent(ride.rideId)}`);
      else await apiFetch('POST', `/rides/${encodeURIComponent(ride.rideId)}/leave`, {});
      rideRefreshVersion += 1;
      state.activeRide = null;
      state.selectedRiderId = null;
      persist();
      renderRide();
      renderMapRiders();
      void refreshRideHostAllowance();
      showToast(`${ride.isHost ? 'Ride ended.' : 'You left the ride.'} ${rideEndSummary(ride.rideId)}`.trim());
    } catch {
      showToast(ride.isHost ? 'Couldn’t end the ride. Try again.' : 'Couldn’t leave the ride. Try again.');
    }
  }

  async function removeRideMemberFromActiveRide(riderId) {
    const ride = state.activeRide;
    if (!ride?.isHost || riderId === state.profile.riderId) return;
    const person = ride.members?.find((member) => member.riderId === riderId);
    const label = person?.displayName || riderId;
    if (!window.confirm(`Remove ${label} from this ride?`)) return;
    try {
      const updated = await apiFetch('DELETE', `/rides/${encodeURIComponent(ride.rideId)}/members/${encodeURIComponent(riderId)}`);
      if (!state.activeRide || state.activeRide.rideId !== ride.rideId) return;
      state.activeRide.memberIds = updated.memberIds;
      state.activeRide.members = (state.activeRide.members || []).filter((member) => member.riderId !== riderId);
      rideMemberLocations.delete(riderId);
      persist();
      renderRide();
      renderMapRiders();
      showToast(`${label} was removed from the ride.`);
    } catch {
      showToast('Couldn’t remove that rider. Try again.');
    }
  }

  async function shareRide() {
    if (!state.activeRide) return;
    if (!state.activeRide.code) return showToast('This invite has expired. Your ride remains active.');
    const text = `Join my Rider Comms group ride with code ${state.activeRide.code}\n${rideInviteLink(state.activeRide.code)}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Rider Comms invite', text });
      else {
        await navigator.clipboard.writeText(state.activeRide.code);
        showToast('Ride code copied.');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('Couldn’t open sharing.');
    }
  }

  // Ride invite codes as riders enter them: typed, pasted as "ABC 234" or
  // "abc-234", pasted as the host's whole share message, or opened from an
  // invite link (…/#ride/join/ABC234). Same rules as the native app's
  // mobile/src/ride/rideInvite.ts.
  const RIDE_CODE_PATTERN = /^[A-Z2-9]{6}$/;

  function rideInviteLink(code) {
    return `${location.origin}${location.pathname}#ride/join/${encodeURIComponent(code)}`;
  }

  function rideCodeFromInviteText(text) {
    const linked = String(text).match(/#ride\/join\/([A-Za-z2-9]{6})\b/) || String(text).match(/ridercomms:\/\/join\?code=([A-Za-z2-9]{6})\b/i);
    return linked ? linked[1].toUpperCase() : null;
  }

  function normalizeRideCodeInput(text) {
    const fromLink = rideCodeFromInviteText(text);
    if (fromLink) return fromLink;
    const compact = String(text).toUpperCase().replace(/[\s-]/g, '');
    if (compact.length <= 6) return compact.replace(/[^A-Z2-9]/g, '');
    const candidates = [...String(text).matchAll(/(?:^|[^A-Za-z0-9])([A-Za-z2-9]{3})[\s-]?([A-Za-z2-9]{3})(?=$|[^A-Za-z0-9])/g)];
    const last = candidates[candidates.length - 1];
    if (last) return `${last[1]}${last[2]}`.toUpperCase();
    return compact.replace(/[^A-Z2-9]/g, '').slice(0, 6);
  }

  /** Join is only offered once all six characters are in. */
  function syncRideJoinButton() {
    const button = $('#joinRideForm button[type="submit"]');
    if (!button || button.textContent === 'Joining…') return;
    button.disabled = !RIDE_CODE_PATTERN.test($('#rideCode').value);
  }

  // The group's regroup point (set by the host; GET /rides/current carries
  // it): a flag on the map and a chip saying where and how far, one tap from
  // the route there. The native MapScreen mirrors this (RegroupPoint.tsx).
  let regroupMarker;
  const REGROUP_FALLBACK_LABEL = 'Regroup point';

  function regroupTitle(point) {
    return point.label || REGROUP_FALLBACK_LABEL;
  }

  function isRegroupSpot(point, place) {
    if (!point || !place) return false;
    return metersBetween({ lat: point.lat, lng: point.lon }, place) < 10;
  }

  function regroupIcon() {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="#d39a42" stroke="#fff" stroke-width="3"/><path d="M14 29V12m0 0h12l-2.5 4.5L26 21H14" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      scaledSize: new google.maps.Size(40, 40),
      anchor: new google.maps.Point(20, 20),
    };
  }

  function renderRegroupPoint() {
    const point = state.activeRide?.regroup || null;
    const chip = $('#regroupChip');
    if (chip) {
      chip.hidden = !point;
      if (point) {
        const here = userMapMarker?.getPosition?.();
        const distance = here ? formatNavDistance(metersBetween({ lat: here.lat(), lng: here.lng() }, { lat: point.lat, lng: point.lon })) : '';
        $('#regroupChipText').textContent = ` · ${regroupTitle(point)}${distance ? ` · ${distance}` : ''}`;
        chip.setAttribute('aria-label', `Regroup at ${regroupTitle(point)}${distance ? `, ${distance} away` : ''}`);
      }
    }
    if (!map || usingFallbackMap || typeof google?.maps?.Marker !== 'function') return;
    if (!point) {
      regroupMarker?.setMap(null);
      regroupMarker = undefined;
      return;
    }
    if (!regroupMarker) {
      regroupMarker = trackMapOverlay(new google.maps.Marker({ map, icon: regroupIcon(), zIndex: 11 }));
      regroupMarker.addListener('click', showRegroupPoint);
    }
    regroupMarker.setPosition({ lat: point.lat, lng: point.lon });
    regroupMarker.setTitle?.(`Regroup: ${regroupTitle(point)}`);
  }

  /** Shows the regroup point in the destination card (one tap to route). */
  function showRegroupPoint() {
    const point = state.activeRide?.regroup;
    if (!point || typeof google?.maps?.LatLng !== 'function') return;
    const location = new google.maps.LatLng(point.lat, point.lon);
    map?.panTo?.(location);
    showDestinationCard(location, regroupTitle(point), 'Regroup point · set by the host');
  }

  /** Host only: sets the regroup point at a place, or clears it. */
  async function setRegroupPoint(point) {
    const ride = state.activeRide;
    if (!ride?.isHost) return false;
    try {
      const { regroup } = point
        ? await apiFetch('PUT', `/rides/${encodeURIComponent(ride.rideId)}/regroup`, point)
        : await apiFetch('DELETE', `/rides/${encodeURIComponent(ride.rideId)}/regroup`);
      if (state.activeRide?.rideId === ride.rideId) state.activeRide.regroup = regroup;
      persist();
      renderRegroupPoint();
      return true;
    } catch {
      return false;
    }
  }

  // Mirrors shared regroupAnnouncement (shared/src/rideCode.ts);
  // scripts/check-client-parity.mjs runs both on the same cases.
  function regroupAnnouncement(previous, next, isHost) {
    if (isHost || !next || previous === undefined) return null;
    if (previous && previous.setAt === next.setAt) return null;
    return next.label ? `Regroup at ${next.label}.` : 'Regroup point set. It’s on your map.';
  }

  // Mirrors shared rideSummary (shared/src/rideCode.ts);
  // scripts/check-client-parity.mjs runs both on the same cases.
  function rideSummary(durationMs, riders, distanceMeters, unit) {
    const minutes = Math.max(0, Math.round((Number.isFinite(durationMs) ? durationMs : 0) / 60_000));
    const duration = minutes < 1
      ? 'Under a minute'
      : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
    const parts = [duration, riders > 1 ? `${riders} riders` : 'Just you'];
    const distance = distanceMeters != null && Number.isFinite(distanceMeters)
      ? distanceMeters / (unit === 'km' ? 1000 : 1609.344)
      : 0;
    if (distance >= 0.1) parts.push(`${distance.toFixed(1)} ${unit}`);
    return parts.join(' · ');
  }

  // What the end-of-ride summary needs: when it started, the most riders at
  // once, and how far this rider went while sharing their position.
  let rideStats = { rideId: null, startedAt: 0, riders: 1, trip: null };
  function noteRideStats(ride) {
    if (!ride) return;
    if (rideStats.rideId !== ride.rideId) rideStats = { rideId: ride.rideId, startedAt: Date.now(), riders: 1, trip: null };
    if (Number.isFinite(ride.createdAt) && ride.createdAt > 0) rideStats.startedAt = ride.createdAt;
    rideStats.riders = Math.max(rideStats.riders, (ride.memberIds || []).length);
  }
  function noteRideDistance(rideId, position) {
    if (rideStats.rideId !== rideId || !navigationPuck) return;
    rideStats.trip = navigationPuck.recordNavigationTripFix(rideStats.trip || navigationPuck.startNavigationTrip(Date.now()), {
      lat: position.coords.latitude, lon: position.coords.longitude, accuracyMeters: position.coords.accuracy,
    });
  }
  function rideEndSummary(rideId) {
    if (rideStats.rideId !== rideId) return '';
    const durationMs = Date.now() - rideStats.startedAt;
    const distanceMeters = rideStats.trip ? rideStats.trip.distanceMeters : null;
    const summary = rideSummary(durationMs, rideStats.riders, distanceMeters, state.unit === 'km' ? 'km' : 'mi');
    recordRideHistory({ endedAt: Date.now(), durationMs, riders: rideStats.riders, distanceMeters });
    renderRecentRides();
    rideStats = { rideId: null, startedAt: 0, riders: 1, trip: null };
    return summary;
  }

  // Mirrors shared parseRideHistory, withRideHistoryEntry and
  // rideHistoryLine (shared/src/rideCode.ts); scripts/check-client-parity.mjs
  // runs both. Finished rides are kept on this device per rider (native:
  // rideHistory.ts, same key) for "Recent rides" on the Ride screen.
  const RIDE_HISTORY_MAX = 10;
  const RIDE_HISTORY_MIN_MS = 60_000;
  function parseRideHistory(raw) {
    let value;
    try { value = JSON.parse(raw ?? '[]'); } catch { return []; }
    if (!Array.isArray(value)) return [];
    return value
      .filter((entry) => Boolean(entry) && typeof entry === 'object'
        && Number.isFinite(entry.endedAt)
        && Number.isFinite(entry.durationMs) && entry.durationMs >= 0
        && Number.isInteger(entry.riders) && entry.riders >= 1
        && (entry.distanceMeters === null || (Number.isFinite(entry.distanceMeters) && entry.distanceMeters >= 0)))
      .map(({ endedAt, durationMs, riders, distanceMeters }) => ({ endedAt, durationMs, riders, distanceMeters }))
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, RIDE_HISTORY_MAX);
  }
  function withRideHistoryEntry(history, entry) {
    if (!(entry.durationMs >= RIDE_HISTORY_MIN_MS)) return [...history];
    return [entry, ...history].slice(0, RIDE_HISTORY_MAX);
  }
  const RIDE_HISTORY_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const RIDE_HISTORY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function rideHistoryLine(entry, unit, now) {
    const ended = new Date(entry.endedAt);
    const dayStart = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const daysAgo = Math.round((dayStart(new Date(now)) - dayStart(ended)) / 86_400_000);
    const day = daysAgo === 0 ? 'Today'
      : daysAgo === 1 ? 'Yesterday'
        : `${RIDE_HISTORY_WEEKDAYS[ended.getDay()]} ${ended.getDate()} ${RIDE_HISTORY_MONTHS[ended.getMonth()]}`;
    return `${day} · ${rideSummary(entry.durationMs, entry.riders, entry.distanceMeters, unit)}`;
  }

  function rideHistoryKey() {
    return session?.riderId ? `riderComms.rideHistory.${session.riderId}` : null;
  }
  function loadRideHistory() {
    const key = rideHistoryKey();
    if (!key) return [];
    try { return parseRideHistory(localStorage.getItem(key)); } catch { return []; }
  }
  function recordRideHistory(entry) {
    const key = rideHistoryKey();
    if (!key) return;
    try { localStorage.setItem(key, JSON.stringify(withRideHistoryEntry(loadRideHistory(), entry))); } catch { /* Private browsing. */ }
  }
  /** The menu's ride stats: totals over the rides kept on this device
   * (native: menuRideStats in MenuScreen). */
  function renderMenuRideStats() {
    if (!$('#appMenuStats')) return;
    const history = loadRideHistory();
    // A new rider sees what the totals will be, not a row of zeros.
    $('#appMenuStats').hidden = history.length === 0;
    $('#appMenuStatsEmpty').hidden = history.length > 0;
    const unit = state.unit === 'km' ? 'km' : 'mi';
    const minutes = Math.round(history.reduce((sum, entry) => sum + entry.durationMs, 0) / 60_000);
    const metres = history.reduce((sum, entry) => sum + (entry.distanceMeters ?? 0), 0);
    $('#appMenuStatRides').textContent = String(history.length);
    $('#appMenuStatTime').textContent = minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    $('#appMenuStatDistance').textContent = (metres / (unit === 'km' ? 1000 : 1609.344)).toFixed(metres > 0 ? 1 : 0);
    $('#appMenuStatDistanceUnit').textContent = unit === 'km' ? 'Kilometres' : 'Miles';
  }
  function renderRecentRides() {
    const card = $('#recentRides');
    const list = $('#recentRidesList');
    if (!card || !list) return;
    const history = loadRideHistory();
    card.hidden = history.length === 0;
    const now = Date.now();
    list.innerHTML = history.map((entry) => `<li>${escapeHtml(rideHistoryLine(entry, state.unit === 'km' ? 'km' : 'mi', now))}</li>`).join('');
  }

  // Mirrors shared rideDropAnnouncements (shared/src/rideCode.ts);
  // scripts/check-client-parity.mjs runs both on the same cases.
  const RIDE_DROPPED_ALERT_MS = 120_000;
  function rideDropAnnouncements(previous, locations, names, now) {
    const state = {};
    const announcements = [];
    for (const { riderId, updatedAt } of locations) {
      const age = now - updatedAt;
      const was = previous[riderId];
      const name = names[riderId] || 'A rider';
      if (Number.isFinite(age) && age <= RIDE_LOCATION_FRESH_MS) {
        if (was === 'dropped') announcements.push(`${name}’s position is updating again.`);
        state[riderId] = 'fresh';
      } else if (was === 'fresh' && Number.isFinite(age) && age >= RIDE_DROPPED_ALERT_MS) {
        announcements.push(`${name}’s position hasn’t updated for 2 minutes.`);
        state[riderId] = 'dropped';
      } else if (was) {
        state[riderId] = was;
      }
    }
    return { state, announcements };
  }

  // Mirrors shared isRideBatteryLow and rideBatteryAnnouncements
  // (shared/src/rideCode.ts); scripts/check-client-parity.mjs runs both.
  const RIDE_BATTERY_LOW_LEVEL = 0.15;
  function isRideBatteryLow(level, charging) {
    return !charging && typeof level === 'number' && level >= 0 && level <= RIDE_BATTERY_LOW_LEVEL;
  }
  function rideBatteryAnnouncements(previous, locations, names) {
    const state = {};
    const announcements = [];
    for (const { riderId, batteryLow } of locations) {
      if (!batteryLow) continue;
      if (!previous[riderId]) announcements.push(`${names[riderId] || 'A rider'}’s phone battery is low.`);
      state[riderId] = true;
    }
    return { state, announcements };
  }

  /** Sent with each ride position so the group hears when this phone is
   * about to die. Browsers without the Battery API (Safari) never say so. */
  async function rideBatteryLow() {
    try {
      const battery = await navigator.getBattery?.();
      return battery ? isRideBatteryLow(battery.level, battery.charging) : false;
    } catch {
      return false;
    }
  }

  // A rider whose position stops updating mid-ride (no signal, flat battery,
  // a fall) is called out to the group once, and again when they're back:
  // a toast, and spoken unless spoken directions are off or navigation is
  // muted. Only checked after a successful refresh, so this rider's own lost
  // signal never reads as everyone else dropping.
  let rideDropState = {};
  let rideDropRideId = null;
  // Names are remembered once loaded: a refresh can land while the roster
  // is being reloaded, and before profiles load a member's name is their ID
  // (said as "A rider" rather than read out).
  let rideDropNames = {};
  let rideBatteryState = {};
  function announceDroppedRiders(locations) {
    const ride = state.activeRide;
    if (!ride) return;
    if (rideDropRideId !== ride.rideId) {
      rideDropRideId = ride.rideId;
      rideDropState = {};
      rideDropNames = {};
      rideBatteryState = {};
    }
    for (const member of ride.members || []) {
      if (member.displayName && member.displayName !== member.riderId) rideDropNames[member.riderId] = member.displayName;
    }
    const names = rideDropNames;
    const others = locations.filter((entry) => entry.riderId !== state.profile.riderId);
    const step = rideDropAnnouncements(rideDropState, others, names, Date.now());
    rideDropState = step.state;
    // A rider whose phone is nearly flat is called out once too, so the
    // group knows why they may go quiet.
    const battery = rideBatteryAnnouncements(rideBatteryState, others, names);
    const batteryChanged = Object.keys(battery.state).sort().join() !== Object.keys(rideBatteryState).sort().join();
    rideBatteryState = battery.state;
    // The roster says who is on a low battery, so redraw it when that changes.
    if (batteryChanged) renderRide();
    const said = [...step.announcements, ...battery.announcements];
    if (!said.length) return;
    const message = said.join(' ');
    showToast(message, 'info');
    if (state.spokenDirections !== false) speak(message);
  }

  /** A new regroup point from the host: a toast, and spoken unless spoken
   * directions are off or navigation is muted (speak() checks navMuted). */
  function announceRegroup(previous, next, isHost) {
    const announcement = regroupAnnouncement(previous, next, isHost);
    if (!announcement) return;
    showToast(announcement);
    if (state.spokenDirections !== false) speak(announcement);
  }
  // Each Settings option is its own full page with everything for it on the
  // page, not a sheet holding another list of sheets. Every control lives in
  // exactly one place: your public profile (View profile) and editing it are
  // their own pages, the plan is only under "Store", and Account is
  // sign-in, devices and data. The older per-topic keys (profile, plans,
  // navigation…) still work: they open the page that now holds them.
  const SETTINGS_PAGES = {
    myProfile: { title: 'Profile', sections: [['', 'profileView']], fullBleed: true },
    editProfile: { title: 'Edit profile', sections: [['', 'profile']], back: 'myProfile' },
    plan: { title: 'Store', sections: [['', 'plans']] },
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
          ? 'Subscriptions are purchased and managed in the native app. Your subscription works here when you sign in.'
          : 'Subscriptions are purchased in the native app. This browser shows your current plan and range.';
        return {
          title: 'Store',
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
    ['Account', [['account', 'user', 'Account and login', '#2a8196'], ['privacy', 'lock', 'Privacy', '#1e95e8'], ['plan', 'card', 'Store', '#e0a100']]],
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
  function renderMapStatus() {
    const active = state.publicLive && state.profile.shareLocation;
    const privateRide = Boolean(state.activeRide);
    const joinBtn = $('#joinNearbyBtn');
    joinBtn.hidden = privateRide;
    joinBtn.dataset.active = String(active);
    joinBtn.setAttribute('aria-label', active ? 'Leave nearby' : 'Go live nearby');
    joinBtn.setAttribute('aria-pressed', String(active));
    const joiningLocked = window.RiderMovementSafety.isLockedForSafety(movementState) && !state.publicLive;
    const unavailable = joiningLocked || nearbyTogglePending;
    joinBtn.toggleAttribute('inert', unavailable);
    joinBtn.toggleAttribute('disabled', nearbyTogglePending);
    joinBtn.setAttribute('aria-disabled', String(unavailable));
    joinBtn.setAttribute('aria-busy', String(nearbyTogglePending));
    renderVoiceStatus();
    renderMapChrome();
  }

  function voiceIsConnected() {
    return Boolean(voiceRoom || proximityVoiceRooms.size);
  }

  // Latest GPS speed (m/s) for the riding HUD; null when the fix has none.
  let hudSpeedMps = null;

  /**
   * The map's own chrome. Parked: a bottom bar with Report and a labelled
   * Go live button that also counts riders nearby. Moving with
   * Ride Safe on (and not navigating, which has its own HUD): the riding
   * HUD replaces both, with speed, a group chip and two glove-sized buttons,
   * Mute and Hazard. The native MapScreen mirrors this.
   */
  function renderMapChrome() {
    const live = state.publicLive && state.profile.shareLocation;
    // Go live is an icon only; its colour says whether you're live, and its
    // label tells screen readers how many riders are near. (A group ride has
    // its own ride bar.)
    const button = $('#joinNearbyBtn');
    if (button) {
      const nearby = nearbyRiders.length;
      button.setAttribute('aria-label', live ? `Leave nearby${nearby ? `, ${nearby} ${nearby === 1 ? 'rider' : 'riders'} nearby` : ''}` : 'Go live nearby');
    }
    const hud = $('#ridingHud');
    if (!hud) return;
    const locked = window.RiderMovementSafety.isLockedForSafety(movementState);
    const navigating = $('#app')?.classList.contains('nav-mode');
    const showHud = locked && !navigating;
    hud.hidden = !showHud;
    document.documentElement.classList.toggle('riding-hud-active', showHud);
    if (!showHud) return;
    const members = state.activeRide?.members?.length || 0;
    const group = $('#hudGroupChip');
    group.hidden = !state.activeRide;
    group.textContent = members ? `${members} in ride` : 'Group ride';
    const connected = voiceIsConnected();
    const mute = $('#hudMuteBtn');
    mute.hidden = !connected;
    mute.setAttribute('aria-pressed', String(voiceManuallyMuted));
    mute.setAttribute('aria-label', voiceManuallyMuted ? 'Unmute your microphone' : 'Mute your microphone');
    $('#hudMuteLabel').textContent = voiceManuallyMuted ? 'Unmute' : 'Mute';
    const km = state.profile.unitSystem === 'km';
    const speed = hudSpeedMps == null ? null : Math.round(hudSpeedMps * (km ? 3.6 : 2.23694));
    $('#hudSpeedValue').textContent = speed == null ? '—' : String(speed);
    $('#hudSpeedUnit').textContent = km ? 'km/h' : 'mph';
    $('#hudSpeed').setAttribute('aria-label', speed == null ? 'Current speed unavailable' : `Current speed ${speed} ${km ? 'kilometres per hour' : 'miles per hour'}`);
  }

  // Presence has to be refreshed periodically while live — the backend
  // (presenceStore.ts) drops a rider after ~30s with no ping, so a single
  // POST /presence on "Go live" would only ever produce a mutual match for
  // the ~30s window right after pressing the button. This mirrors what a
  // real always-on client does: keep sending its current fix on an
  // interval for as long as the rider stays live, well inside that
  // staleness window.
  // Keep public presence on the product's 5–10s cadence. Twenty seconds left
  // too little margin inside the backend's ~30s stale lease and delayed peer
  // discovery enough to make two-device testing look disconnected.
  const PRESENCE_REFRESH_MS = 8_000;
  let presenceRefreshTimer;
  let presenceRefreshInFlight = false;

  function stopPresenceRefresh() {
    clearInterval(presenceRefreshTimer);
    presenceRefreshTimer = undefined;
  }

  // Last refresh problem shown to the rider, so a repeated rejection (every
  // 8 s) produces one toast rather than a stream of them.
  let presenceRefreshIssue = '';

  /** Same handling as the native app's usePresence: the server turning
   * Nearby off ends the session, anything it can recover from keeps the
   * rider live and says why, and network blips retry quietly. */
  async function handlePresenceRefreshError(error) {
    const code = error instanceof ApiError ? error.body?.error : undefined;
    if (code === 'location_sharing_disabled' || code === 'email_verification_required') {
      presenceRefreshIssue = '';
      if (code === 'location_sharing_disabled') state.profile.shareLocation = false;
      await stopPublicNearby();
      showToast(code === 'location_sharing_disabled'
        ? 'Nearby location sharing is off. Tap Go live to enable it again.'
        : 'Verify your email before joining Nearby Voice.', 'error');
      return;
    }
    const message = code === 'implausible_location_jump'
      ? 'Your location jumped unexpectedly. Waiting for a steadier GPS fix.'
      : code === 'rate_limited'
        ? 'Nearby is updating too often. It will catch up in a moment.'
        : '';
    if (message && message !== presenceRefreshIssue) showToast(message);
    presenceRefreshIssue = message;
  }

  function startPresenceRefresh() {
    stopPresenceRefresh();
    presenceRefreshIssue = '';
    presenceRefreshTimer = setInterval(async () => {
      if (!state.publicLive || state.activeRide || document.visibilityState !== 'visible' || presenceRefreshInFlight) return;
      presenceRefreshInFlight = true;
      try {
        const position = await currentPublicPresencePosition();
        if (state.publicLive && !state.activeRide) {
          await sendPresence(position);
          presenceRefreshIssue = '';
        }
      } catch (error) {
        // A transient miss (no fix, offline, timeout) is retried on the next tick.
        await handlePresenceRefreshError(error);
      } finally { presenceRefreshInFlight = false; }
    }, PRESENCE_REFRESH_MS);
  }

  async function stopPublicNearby({ disableLocationSharing = false } = {}) {
    stopPresenceRefresh();
    state.publicLive = false;
    nearbyRiders = [];
    nearbyVoicePeerKey = '';
    // Only tear down the public proximity transport. This helper is also
    // called from Settings, which remains reachable during a private ride;
    // changing public visibility must never drop that ride's private voice.
    disconnectPublicVoice();
    persist();
    renderMapStatus();
    renderMapRiders();

    // Remove the current public presence lease immediately. The backend also
    // expires stale leases, but a deliberate "off" action should not wait for
    // that timeout before disappearing from Nearby.
    try { await apiFetch('DELETE', '/presence'); } catch { /* Presence also expires server-side. */ }

    if (!disableLocationSharing || !state.profile.shareLocation) return true;
    return patchProfile({ shareLocation: false });
  }

  async function stopPublicPresenceForRide() {
    if (!state.publicLive) return;
    // Entering a private ride ends the public session but does not rewrite the
    // rider's standing public-location preference. The map button itself does
    // revoke that preference, matching native's one-switch behaviour.
    await stopPublicNearby();
  }

  // Stored public-live intent is not proof of current server consent or an
  // active presence lease. Check both consent and existing OS permission before
  // rejoining after a restart; never trigger an unsolicited location prompt.
  async function resumePublicPresence() {
    if (!state.publicLive || state.activeRide) return;
    if (!state.profile.shareLocation) {
      state.publicLive = false;
      persist();
      renderMapStatus();
      return;
    }
    try {
      const permission = await navigator.permissions?.query({ name: 'geolocation' });
      if (permission?.state !== 'granted') throw new Error('location_permission_needed');
      const position = await currentPosition();
      if (!state.publicLive || state.activeRide || !session) return;
      await sendPresence(position);
      startPresenceRefresh();
      await resumePreviouslyAllowedVoice();
    } catch {
      state.publicLive = false;
      nearbyRiders = [];
      try { await apiFetch('DELETE', '/presence'); } catch { /* Lease expires even if offline. */ }
      persist();
      renderMapStatus();
      renderMapRiders();
      showToast('Nearby paused. Tap Go live to resume when location is available.');
    }
  }

  /** Sends one real presence ping (POST /presence) with the given
   * position and resolves the backend's real inZoneWith rider IDs to
   * display info (same GET /profiles/:id lookup as the ride roster). */
  async function sendPresence(position) {
    const result = await apiFetch('POST', '/presence', {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      accuracyMeters: position.coords.accuracy,
      recordedAt: position.timestamp,
      // Measured on this device's clock from when the fix reached the page
      // (see devicePositionAgeMs), so neither clock skew nor iOS's reused
      // timestamps make a current position look stale.
      fixAgeMs: Math.max(0, Math.round(devicePositionAgeMs(position))),
    });
    const nextVoicePeerKey = [...result.inZoneWith].sort().join('\u0000');
    const voicePeersChanged = nextVoicePeerKey !== nearbyVoicePeerKey;
    nearbyVoicePeerKey = nextVoicePeerKey;
    // Voice authorization should react to the backend roster immediately;
    // resolving display profiles is secondary UI work and can take several
    // extra network round trips on a crowded channel.
    if (state.publicLive && !state.activeRide && microphonePermissionReady && voicePeersChanged) syncVoiceConnection();
    nearbyRiders = await resolveRiderProfiles(result.inZoneWith);
    if (!state.activeRide) renderMapRiders();
    return result;
  }

  // Real hands-free proximity voice chat — the same mechanism the mobile
  // app's useVoiceActivity.ts uses (stay muted, keep measuring real mic
  // volume, unmute on real speech, re-mute after a short hangtime), ported
  // to the browser: livekit-client's browser build ships the same
  // stopMicTrackOnMute:false default the mobile app's research confirmed
  // (muting only stops sending, never stops hardware capture), so the same
  // loop works here. The one genuine difference from mobile: there's no
  // native on-device volume analyzer in a browser, so the level comes from
  // a real Web Audio AnalyserNode reading the actual mic MediaStreamTrack
  // instead — same real signal, different (also real) source. Covers both
  // voice contexts the mobile app has: the public presence channel
  // ("Go live") and a private ride's own room (RideBar.tsx's equivalent),
  // via connectVoice(kind, rideId) below — see syncVoiceConnection for how
  // the two are picked between.
  let voiceRoom;
  const proximityVoiceRooms = new Map(); // peerId -> pair-isolated LiveKit room
  // Nearby Voice riders heard this session (peerId -> profile), kept so they
  // can be muted, reported or blocked even after leaving range; and riders
  // this rider chose not to hear (their pair room isn't joined).
  const MAX_RECENT_VOICE_PEERS = 20;
  const recentVoicePeers = new Map();
  const mutedVoicePeers = new Set();
  const voiceRemoteSpeakersByRoom = new Map(); // LiveKit Room -> Set<riderId>
  const voiceSpeakerProfiles = new Map(); // riderId -> resolved public profile
  const voiceSpeakerProfileLoads = new Set();
  let voiceTargetKey; // 'channel' or `ride:${rideId}`
  let voiceMeterStream;
  let voiceAudioContext;
  let voiceAnalyser;
  let voiceLevelFrame;
  // Shared VOX gate (voice-activity.js); a fresh one per voice session so it
  // learns the current background noise.
  let voiceActivityGate = null;
  let voiceLastLevelAt = 0;
  let voiceGateWatchdog;
  // Playback graph for other riders' voices (see boostRemoteVoice).
  let voicePlaybackContext;
  const remoteVoiceBoosts = new WeakMap();
  let voiceManuallyMuted = false;
  let voiceIsSpeaking = false;
  let liveKitLoadPromise;
  let microphonePermissionReady = false;
  let voiceFailureNotified = false;
  let voiceReconnectTimer;
  let publicVoiceRefreshTimer;
  let publicVoiceAuthorizationLeaseTimer;
  let publicVoiceAuthorizationExpired = false;
  let publicVoiceConnectInFlight = false;
  let nearbyVoicePausedNoticeShown = false;
  let publicVoiceRefreshPending = false;
  const DEFAULT_PUBLIC_VOICE_AUTHORIZATION_LEASE_MS = 60_000;
  const intentionalVoiceDisconnects = new WeakSet();
  const remoteVoiceElements = new WeakMap();

  // If the level meter stops (the page went to the background), never leave
  // the mic transmitting: close it after this long without a sample.
  const VOICE_LEVEL_STALE_MS = 1000;

  function microphoneAccessMessage(error) {
    if (!navigator.mediaDevices?.getUserMedia) return 'Microphone access isn’t supported by this browser.';
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
      return 'Microphone access is blocked. Allow it in this site’s device settings.';
    }
    if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
      return 'No microphone is available on this device.';
    }
    return 'Microphone access is unavailable right now.';
  }

  function shouldRetryVoiceConnection(error) {
    // Permission/security/no-device failures need rider or device intervention.
    // Retrying them from a timer can also lose the browser user gesture needed
    // to prompt again, so keep the automatic loop for genuinely transient work.
    if (['NotAllowedError', 'SecurityError', 'NotFoundError', 'DevicesNotFoundError'].includes(error?.name)) {
      return false;
    }
    if (!(error instanceof ApiError)) return true;
    return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
  }

  /** Ask during the original Start a ride, Enable ride voice or Go live
   * tap. Waiting for API calls first can suppress a browser permission prompt. */
  async function preflightMicrophoneAccess({ checkNow = false } = {}) {
    if (!checkNow && microphonePermissionReady) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast(microphoneAccessMessage(), 'error');
      return false;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      microphonePermissionReady = true;
      return true;
    } catch (error) {
      showToast(microphoneAccessMessage(error), 'error');
      return false;
    } finally {
      stream?.getTracks().forEach((track) => track.stop());
    }
  }

  function voiceMeterContextNeedsResume() {
    const state = voiceAudioContext?.state;
    // Real Web Audio implementations expose a string AudioContextState.
    // Treat a missing state as "not observable" rather than "suspended" so
    // older/minimal webviews and deterministic test doubles are not falsely
    // pushed into the recovery UI.
    return typeof state === 'string' && state !== 'running';
  }

  async function resumeVoiceMeterContext() {
    const context = voiceAudioContext;
    if (!context || !voiceMeterContextNeedsResume()) return true;
    if (context.state === 'closed' || typeof context.resume !== 'function') return false;
    try {
      await context.resume();
    } catch {
      return false;
    }
    return context === voiceAudioContext && context.state === 'running';
  }

  async function resumePreviouslyAllowedVoice() {
    if ((!state.activeRide && !state.publicLive) || privateRideVoiceNeedsOptIn()) return;

    // Safari can preserve the LiveKit room while suspending the Web Audio
    // context that drives VOX after an app switch, lock-screen interruption
    // or other media takeover. A connected room with a suspended analyser is
    // not healthy voice: fail closed and try to resume the existing context
    // before treating the session as ready again.
    if (voiceMeterContextNeedsResume()) {
      const resumed = await resumeVoiceMeterContext();
      if (!resumed) {
        voiceFailureNotified = true;
        renderVoiceStatus();
        return;
      }
      voiceFailureNotified = false;
    }

    if (voicePlaybackContext && voicePlaybackContext.state === 'suspended') {
      void voicePlaybackContext.resume?.().catch(() => {});
    }

    try {
      const permission = await navigator.permissions?.query({ name: 'microphone' });
      if (permission?.state === 'granted') {
        microphonePermissionReady = true;
        syncVoiceConnection();
      }
    } catch { /* Unsupported Permissions API: wait for a direct rider tap. */ }
    renderVoiceStatus();
  }

  function loadLiveKitClient() {
    if (window.LivekitClient) return Promise.resolve();
    if (liveKitLoadPromise) return liveKitLoadPromise;
    liveKitLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      // Pinned to the exact version this app's backend token-minting was
      // built and tested against (see backend/src/liveKitToken.ts) — lazy
      // loaded, like Google Maps above, so riders who never go live don't
      // pay for it.
      script.src = 'https://cdn.jsdelivr.net/npm/livekit-client@2.22.3/dist/livekit-client.umd.js';
      // Subresource integrity: the browser refuses the file if the CDN ever
      // serves anything but this exact build (hash of the npm 2.22.3 bundle).
      script.integrity = 'sha384-G/xxtkVytOx/ia9Q8MXxM+V0ohsaY1fZAgVP3iSGTPz4wJ0s3+ulJNKXh/gnzEDZ';
      script.crossOrigin = 'anonymous';
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => { liveKitLoadPromise = undefined; reject(new Error('voice_library_unavailable')); };
      document.head.appendChild(script);
    });
    return liveKitLoadPromise;
  }

  // A target string alone cannot distinguish leave/rejoin of the same
  // channel. Invalidate outstanding work on teardown and lease expiry.
  let publicVoiceGeneration = 0;
  let privateVoiceGeneration = 0;
  let privateRideVoiceGrant;
  let privateRideVoicePrompt;

  function clearPrivateRideVoiceOptIn() {
    privateRideVoiceGrant = undefined;
    privateRideVoicePrompt = undefined;
  }

  function privateRideVoiceNeedsOptIn() {
    const ride = state.activeRide;
    return Boolean(ride && !ride.isHost
      && (privateRideVoiceGrant?.rideId !== ride.rideId || privateRideVoiceGrant?.session !== session));
  }
  let voiceMeterGeneration = 0;
  const voiceTransmitControllers = new WeakMap();
  const reconnectingVoiceRooms = new WeakSet();
  const blockedVoicePlayback = new WeakSet();

  function publicPeerPresent(peerId, room) {
    return Boolean(room && !intentionalVoiceDisconnects.has(room)
      && !reconnectingVoiceRooms.has(room)
      && room.remoteParticipants?.has(peerId));
  }

  function voicePlaybackNeedsResume() {
    return [voiceRoom, ...proximityVoiceRooms.values()].some((room) => room
      && (blockedVoicePlayback.has(room) || room.canPlaybackAudio === false));
  }

  async function startManagedVoiceAudio(room) {
    if (intentionalVoiceDisconnects.has(room)) return;
    try {
      await room.startAudio?.();
      if (room.canPlaybackAudio === false) blockedVoicePlayback.add(room);
      else blockedVoicePlayback.delete(room);
    } catch {
      blockedVoicePlayback.add(room);
    }
  }

  function currentVoiceTarget() {
    if (state.activeRide) return privateRideVoiceNeedsOptIn() ? undefined : `ride:${state.activeRide.rideId}`;
    return state.publicLive ? 'channel' : undefined;
  }

  function cleanupRemoteVoiceAudio(room) {
    const elements = remoteVoiceElements.get(room);
    if (elements) {
      for (const element of elements) releaseRemoteVoiceElement(element);
      elements.clear();
      remoteVoiceElements.delete(room);
    }
    voiceRemoteSpeakersByRoom.delete(room);
    renderVoiceStatus();
  }

  function disconnectManagedVoiceRoom(room) {
    if (!room) return;
    intentionalVoiceDisconnects.add(room);
    const controller = voiceTransmitControllers.get(room);
    if (controller) {
      controller.closed = true;
      controller.desired = false;
      void drainVoiceTransmission(room, controller);
    }
    cleanupRemoteVoiceAudio(room);
    void room.disconnect().catch(() => {});
  }

  // Retries back off (2 s, 4 s, 8 s … up to a minute) so a voice outage
  // doesn't have every rider asking for a token every two seconds. A
  // successful connection starts the sequence again.
  let voiceReconnectAttempts = 0;
  function scheduleVoiceReconnect(targetKey) {
    if (!targetKey || voiceReconnectTimer || !microphonePermissionReady) return;
    const delayMs = Math.min(2000 * 2 ** voiceReconnectAttempts, 60_000);
    voiceReconnectAttempts += 1;
    voiceReconnectTimer = setTimeout(() => {
      voiceReconnectTimer = undefined;
      if (currentVoiceTarget() !== targetKey) return;
      syncVoiceConnection();
    }, delayMs);
  }

  // When the phone gets signal back, reconnect now instead of waiting out a
  // backoff that may have grown to a minute. Only a pending retry is cut
  // short: a connected room is left alone, and a hidden page waits for the
  // rider to come back to it (presence resumes first).
  window.addEventListener('online', () => {
    if (!voiceReconnectTimer || document.visibilityState !== 'visible') return;
    syncVoiceConnection();
  });

  function clearPublicVoiceRefresh() {
    if (publicVoiceRefreshTimer) {
      clearTimeout(publicVoiceRefreshTimer);
      publicVoiceRefreshTimer = undefined;
    }
  }

  function schedulePublicVoiceRefresh(refreshAfterMs) {
    clearPublicVoiceRefresh();
    const delayMs = typeof refreshAfterMs === 'number' && Number.isFinite(refreshAfterMs) && refreshAfterMs > 0
      ? Math.max(1_000, refreshAfterMs)
      : 20_000;
    publicVoiceRefreshTimer = setTimeout(() => {
      publicVoiceRefreshTimer = undefined;
      // Background public voice must not renew without fresh visible-session
      // presence; foregrounding resumes presence before voice authorization.
      if (currentVoiceTarget() !== 'channel' || document.visibilityState !== 'visible') return;
      syncVoiceConnection();
    }, delayMs);
  }

  /** Re-fetch the public pair roster now, so a mute, unmute or block takes
   * effect without waiting for the next scheduled refresh. */
  function requestPublicVoiceRefresh() {
    if (currentVoiceTarget() !== 'channel' || document.visibilityState !== 'visible') return;
    syncVoiceConnection();
  }

  function clearPublicVoiceAuthorizationLease() {
    if (publicVoiceAuthorizationLeaseTimer) {
      clearTimeout(publicVoiceAuthorizationLeaseTimer);
      publicVoiceAuthorizationLeaseTimer = undefined;
    }
  }

  function expirePublicVoiceAuthorizationLease() {
    publicVoiceAuthorizationLeaseTimer = undefined;
    clearPublicVoiceRefresh();
    if (currentVoiceTarget() !== 'channel') return;
    publicVoiceGeneration += 1;

    // A LiveKit participant is not ejected merely because its join token has
    // expired. If the app can no longer re-confirm mutual proximity/block
    // authorization within the server-provided lease, stop transmitting first
    // and tear every public pair room down. Nearby stays armed and retries.
    setVoiceSpeaking(false);
    for (const room of proximityVoiceRooms.values()) disconnectManagedVoiceRoom(room);
    proximityVoiceRooms.clear();
    if (!voiceRoom) stopVoiceLevelLoop();
    publicVoiceAuthorizationExpired = true;
    voiceFailureNotified = false;
    renderVoiceStatus();
    scheduleVoiceReconnect('channel');
  }

  function renewPublicVoiceAuthorizationLease(leaseMs) {
    clearPublicVoiceAuthorizationLease();
    publicVoiceAuthorizationExpired = false;
    const duration = typeof leaseMs === 'number' && Number.isFinite(leaseMs) && leaseMs > 0
      ? leaseMs
      : DEFAULT_PUBLIC_VOICE_AUTHORIZATION_LEASE_MS;
    publicVoiceAuthorizationLeaseTimer = setTimeout(expirePublicVoiceAuthorizationLease, duration);
  }

  function activeRemoteVoiceSpeakerIds() {
    const ids = new Set();
    for (const speakers of voiceRemoteSpeakersByRoom.values()) {
      for (const riderId of speakers) {
        if (riderId && riderId !== state.profile?.riderId) ids.add(riderId);
      }
    }
    return [...ids];
  }

  function voiceSpeakerProfile(riderId) {
    return voiceSpeakerProfiles.get(riderId)
      || nearbyRiders.find((person) => person.riderId === riderId)
      || state.activeRide?.members?.find((person) => person.riderId === riderId)
      || state.friends.find((person) => person.riderId === riderId);
  }

  function voiceSpeakerSummary() {
    const ids = activeRemoteVoiceSpeakerIds();
    if (!ids.length) return '';
    const names = ids.map((riderId) => voiceSpeakerProfile(riderId)?.displayName || 'Nearby rider');
    return names.length === 1 ? `${names[0]} speaking` : `${names[0]} + ${names.length - 1} speaking`;
  }

  function ensureVoiceSpeakerProfiles(riderIds) {
    for (const riderId of riderIds) {
      if (!riderId || voiceSpeakerProfiles.has(riderId) || voiceSpeakerProfileLoads.has(riderId)) continue;
      voiceSpeakerProfileLoads.add(riderId);
      void apiFetch('GET', `/profiles/${encodeURIComponent(riderId)}`)
        .then((profile) => { voiceSpeakerProfiles.set(riderId, profile); })
        .catch(() => {})
        .finally(() => {
          voiceSpeakerProfileLoads.delete(riderId);
          renderVoiceStatus();
        });
    }
  }

  function renderMapVoiceSpeakerChip(summary) {
    let chip = $('#voiceSpeakerChip');
    if (!chip) {
      chip = document.createElement('div');
      chip.id = 'voiceSpeakerChip';
      chip.className = 'status-chip';
      chip.setAttribute('role', 'status');
      chip.setAttribute('aria-live', 'polite');
      Object.assign(chip.style, {
        position: 'absolute',
        zIndex: '9',
        top: 'calc(var(--safe-top) + 104px + var(--edge-blur-clearance, 0px))',
        right: 'max(16px,var(--safe-right))',
        maxWidth: 'min(70vw,260px)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
      });
      $('#mapCanvas')?.appendChild(chip);
    }
    const visible = Boolean(summary && state.publicLive && !state.activeRide);
    chip.hidden = !visible;
    if (visible) {
      chip.textContent = summary;
      chip.setAttribute('aria-label', summary);
    }
  }

  async function rememberVoicePeers(peerIds) {
    const unknown = peerIds.filter((peerId) => !recentVoicePeers.has(peerId));
    const generation = publicVoiceGeneration;
    if (unknown.length) {
      const profiles = await resolveRiderProfiles(unknown);
      if (generation !== publicVoiceGeneration || currentVoiceTarget() !== 'channel') return;
      for (const person of profiles) recentVoicePeers.set(person.riderId, person);
    }
    for (const peerId of peerIds) {
      const person = recentVoicePeers.get(peerId);
      if (!person) continue;
      recentVoicePeers.delete(peerId);
      recentVoicePeers.set(peerId, person);
    }
    while (recentVoicePeers.size > MAX_RECENT_VOICE_PEERS) recentVoicePeers.delete(recentVoicePeers.keys().next().value);
    renderVoicePeopleButton();
  }

  /** "Riders on voice" button: opens mute / report / block for each rider
   * heard on Nearby Voice this session (App Store guideline 1.2 parity). */
  function renderVoicePeopleButton() {
    let button = $('#voicePeopleBtn');
    if (!button) {
      button = document.createElement('button');
      button.id = 'voicePeopleBtn';
      button.type = 'button';
      button.className = 'voice-people-btn glass';
      button.addEventListener('click', openVoicePeopleSheet);
      $('#mapCanvas')?.appendChild(button);
    }
    const locked = window.RiderMovementSafety?.isLockedForSafety?.(movementState);
    const visible = state.publicLive && !state.activeRide && recentVoicePeers.size > 0 && !locked;
    button.hidden = !visible;
    if (visible) {
      button.innerHTML = `${icon('nearby')}<span>${recentVoicePeers.size}</span>`;
      button.setAttribute('aria-label', `Riders on Nearby Voice: ${recentVoicePeers.size}. Mute, report or block.`);
    }
  }

  function openVoicePeopleSheet() {
    const rows = [...recentVoicePeers.values()].reverse().map((person) => {
      const muted = mutedVoicePeers.has(person.riderId);
      const room = proximityVoiceRooms.get(person.riderId);
      const status = muted ? 'Muted'
        : room && reconnectingVoiceRooms.has(room) ? 'Reconnecting'
          : publicPeerPresent(person.riderId, room) ? 'On voice'
            : room ? 'Waiting for rider' : 'Out of range';
      const id = escapeHtml(person.riderId);
      return `<article class="voice-peer-row"><span class="identity"><strong>${escapeHtml(person.displayName)}</strong><small>${status}</small></span>
        <button type="button" data-voice-mute="${id}" aria-label="${muted ? 'Unmute' : 'Mute'} ${escapeHtml(person.displayName)}">${muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" data-voice-report="${id}" aria-label="Report ${escapeHtml(person.displayName)}">Report</button>
        <button type="button" class="danger" data-voice-block="${id}" aria-label="Block ${escapeHtml(person.displayName)}">Block</button></article>`;
    }).join('');
    presentSheet('Riders on Nearby Voice', `<p class="caption">Muting stops you hearing each other for this session. Blocking also hides you from each other in Nearby.</p><div class="voice-peer-list">${rows}</div>`, () => {
      const body = $('#sheetBody');
      $$('[data-voice-mute]', body).forEach((button) => button.addEventListener('click', () => {
        const peerId = button.dataset.voiceMute;
        if (mutedVoicePeers.has(peerId)) mutedVoicePeers.delete(peerId);
        else {
          mutedVoicePeers.add(peerId);
          const room = proximityVoiceRooms.get(peerId);
          if (room) { disconnectManagedVoiceRoom(room); proximityVoiceRooms.delete(peerId); }
        }
        requestPublicVoiceRefresh();
        openVoicePeopleSheet();
      }));
      $$('[data-voice-report]', body).forEach((button) => button.addEventListener('click', () => {
        const person = recentVoicePeers.get(button.dataset.voiceReport);
        if (person) openRiderReportSheet(person, 'Nearby Voice');
      }));
      $$('[data-voice-block]', body).forEach((button) => button.addEventListener('click', () => {
        const person = recentVoicePeers.get(button.dataset.voiceBlock);
        if (!person) return;
        void blockRider(person, () => {
          mutedVoicePeers.add(person.riderId);
          const room = proximityVoiceRooms.get(person.riderId);
          if (room) { disconnectManagedVoiceRoom(room); proximityVoiceRooms.delete(person.riderId); }
          requestPublicVoiceRefresh();
        }, `[data-voice-block="${CSS.escape(person.riderId)}"]`);
      }));
    });
  }

  /** iPhones and iPads fix web audio elements at full volume, so other
   * riders' voices can only be made louder through Web Audio. iOS applies
   * echo cancellation to all output, so routing voice this way is safe
   * there; other browsers keep plain audio elements. */
  function voicePlaybackBoostSupported() {
    const ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  /** Plays a remote voice track about twice as loud, with a limiter so it
   * never clips. Whenever the audio context isn't running (iOS suspends it
   * on interruptions) the plain audio element plays instead, so a voice is
   * never silent, just not boosted. */
  function boostRemoteVoice(track, element) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass || !track?.mediaStreamTrack || !voicePlaybackBoostSupported()) return;
    try {
      if (!voicePlaybackContext || voicePlaybackContext.state === 'closed') voicePlaybackContext = new AudioContextClass();
      const context = voicePlaybackContext;
      const source = context.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
      const gain = context.createGain();
      gain.gain.value = globalThis.RiderVoiceActivity.VOICE_PLAYBACK_BOOST;
      const limiter = context.createDynamicsCompressor();
      limiter.threshold.value = -6;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.25;
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(context.destination);
      // Exactly one copy may play: the boosted one while the context runs,
      // otherwise the element. LiveKit's room.startAudio() and re-attach
      // unmute attached elements, which would play every voice twice (once
      // plain, once boosted), so re-assert on every element mute change.
      const sync = () => {
        const muted = context.state === 'running';
        if (element.muted !== muted) element.muted = muted;
      };
      // If LiveKit swaps the underlying track (reconnect, resume), this
      // source keeps reading the old, ended one: drop the boost and let the
      // element play the new track at normal volume rather than go silent.
      const sourceTrack = track.mediaStreamTrack;
      const onEnded = () => {
        remoteVoiceBoosts.get(element)?.();
        remoteVoiceBoosts.delete(element);
        element.muted = false;
      };
      sourceTrack.addEventListener?.('ended', onEnded);
      context.addEventListener('statechange', sync);
      element.addEventListener('volumechange', sync);
      sync();
      void context.resume?.().catch(() => {});
      remoteVoiceBoosts.set(element, () => {
        sourceTrack.removeEventListener?.('ended', onEnded);
        context.removeEventListener('statechange', sync);
        element.removeEventListener('volumechange', sync);
        source.disconnect();
        gain.disconnect();
        limiter.disconnect();
      });
    } catch {
      element.muted = false;
    }
  }

  function releaseRemoteVoiceElement(element) {
    remoteVoiceBoosts.get(element)?.();
    remoteVoiceBoosts.delete(element);
    element.remove();
  }

  function wireVoiceRoomLifecycle(room, targetKey, peerId) {
    const events = window.LivekitClient?.RoomEvent;
    const Track = window.LivekitClient?.Track;
    if (!events?.Disconnected) return;

    const audioElements = new Set();
    remoteVoiceElements.set(room, audioElements);

    // The raw LiveKit JS Room API auto-subscribes, but it does NOT render
    // browser audio for us. Attach every subscribed remote audio track to an
    // actual <audio> element or a perfectly healthy room is still silent.
    if (events.TrackSubscribed) {
      room.on(events.TrackSubscribed, (track) => {
        if (intentionalVoiceDisconnects.has(room)) return;
        if (Track?.Kind?.Audio && track.kind !== Track.Kind.Audio) return;
        const element = track.attach();
        element.autoplay = true;
        element.style.display = 'none';
        element.dataset.riderCommsVoice = 'true';
        document.body.appendChild(element);
        audioElements.add(element);
        boostRemoteVoice(track, element);
        // Safari can deny playback despite a successful room connection.
        // Keep the recovery state visible instead of swallowing the failure.
        void startManagedVoiceAudio(room).then(renderVoiceStatus);
      });
    }

    if (events.TrackUnsubscribed) {
      room.on(events.TrackUnsubscribed, (track) => {
        for (const element of track.detach()) {
          audioElements.delete(element);
          releaseRemoteVoiceElement(element);
        }
      });
    }

    if (events.ActiveSpeakersChanged) {
      room.on(events.ActiveSpeakersChanged, (speakers) => {
        if (intentionalVoiceDisconnects.has(room) || reconnectingVoiceRooms.has(room)) return;
        const remoteIds = speakers
          .map((participant) => participant.identity)
          .filter((identity) => identity && identity !== state.profile?.riderId);
        voiceRemoteSpeakersByRoom.set(room, new Set(remoteIds));
        ensureVoiceSpeakerProfiles(remoteIds);
        renderVoiceStatus();
      });
    }

    if (events.ParticipantConnected) room.on(events.ParticipantConnected, () => {
      if (!intentionalVoiceDisconnects.has(room)) renderVoiceStatus();
    });
    if (events.ParticipantDisconnected) room.on(events.ParticipantDisconnected, (participant) => {
      if (intentionalVoiceDisconnects.has(room)) return;
      voiceRemoteSpeakersByRoom.get(room)?.delete(participant.identity);
      renderVoiceStatus();
    });
    if (events.AudioPlaybackStatusChanged) room.on(events.AudioPlaybackStatusChanged, () => {
      if (intentionalVoiceDisconnects.has(room)) return;
      if (room.canPlaybackAudio === false) blockedVoicePlayback.add(room);
      else if (room.canPlaybackAudio === true) blockedVoicePlayback.delete(room);
      renderVoiceStatus();
    });
    if (events.Reconnecting) room.on(events.Reconnecting, () => {
      if (intentionalVoiceDisconnects.has(room)) return;
      reconnectingVoiceRooms.add(room);
      voiceRemoteSpeakersByRoom.delete(room);
      renderVoiceStatus();
    });
    room.on(events.Reconnected, () => {
      if (intentionalVoiceDisconnects.has(room)) return;
      reconnectingVoiceRooms.delete(room);
      voiceFailureNotified = false;
      void startManagedVoiceAudio(room).then(renderVoiceStatus);
      renderVoiceStatus();
    });
    room.on(events.Disconnected, () => {
      cleanupRemoteVoiceAudio(room);
      if (intentionalVoiceDisconnects.has(room)) return;

      if (peerId) {
        if (proximityVoiceRooms.get(peerId) === room) proximityVoiceRooms.delete(peerId);
      } else if (voiceRoom === room) {
        voiceRoom = undefined;
        if (voiceTargetKey === targetKey) voiceTargetKey = undefined;
      }

      if (!voiceRoom && !proximityVoiceRooms.size) stopVoiceLevelLoop();
      renderVoiceStatus();
      scheduleVoiceReconnect(targetKey);
    });
  }

  /**
   * The rider's own avatar in the map header glows while they're actually
   * transmitting — same idea as a Discord/FaceTime speaking ring, and a
   * more legible "who's live" signal than a separate icon button off to
   * the side. A small badge on the avatar's corner (not the avatar itself,
   * so tapping the avatar still opens the profile sheet) is the only
   * manual override control, shown only once actually connected.
   */
  function renderVoiceStatus() {
    const avatar = $('#mapAvatarButton');
    const badge = $('#voiceStatusBtn');
    const connected = Boolean(voiceRoom || proximityVoiceRooms.size);
    const needsRideOptIn = privateRideVoiceNeedsOptIn();
    const wantsVoice = !needsRideOptIn && Boolean(state.activeRide || state.publicLive);
    const meterNeedsResume = connected && voiceMeterContextNeedsResume();
    const playbackNeedsResume = connected && voicePlaybackNeedsResume();
    const publicRooms = [...proximityVoiceRooms.entries()];
    const waitingForRemote = !state.activeRide && publicRooms.length > 0
      && !publicRooms.some(([peerId, room]) => publicPeerPresent(peerId, room));
    const publicReconnecting = waitingForRemote
      && publicRooms.some(([, room]) => reconnectingVoiceRooms.has(room));
    const needsResume = wantsVoice && (
      (!connected && (!microphonePermissionReady || voiceFailureNotified))
      || meterNeedsResume || playbackNeedsResume
    );
    // Public Nearby intentionally releases microphone capture when there are
    // no authorised proximity peers. Keep the feature visibly "armed" instead
    // of making that privacy/battery optimisation look like voice crashed.
    const publicAuthorizationExpired = state.publicLive
      && !state.activeRide
      && publicVoiceAuthorizationExpired;
    const waitingForPublicPeer = state.publicLive
      && !state.activeRide
      && !connected
      && microphonePermissionReady
      && !voiceFailureNotified
      && !publicAuthorizationExpired;
    const resumeLocked = needsResume && window.RiderMovementSafety.isLockedForSafety(movementState);
    const remoteSpeakerSummary = connected ? voiceSpeakerSummary() : '';
    renderMapVoiceSpeakerChip(remoteSpeakerSummary);
    renderVoicePeopleButton();
    renderMapChrome();
    avatar.classList.toggle('voice-talking', connected && voiceIsSpeaking);
    avatar.classList.toggle('voice-muted', connected && voiceManuallyMuted);
    badge.hidden = !connected && !needsResume && !waitingForPublicPeer && !publicAuthorizationExpired;
    badge.toggleAttribute('inert', resumeLocked);
    badge.setAttribute('aria-disabled', String(resumeLocked));
    badge.classList.toggle('talking', voiceIsSpeaking);
    badge.classList.toggle('muted', voiceManuallyMuted);
    badge.classList.toggle('waiting', waitingForPublicPeer);
    const label = voiceManuallyMuted ? 'Muted. Tap to unmute.' : voiceIsSpeaking ? 'Talking' : 'Listening hands-free';
    badge.setAttribute(
      'aria-label',
      publicAuthorizationExpired
        ? 'Nearby Voice · reconnecting'
        : needsResume
          ? 'Resume voice'
          : waitingForPublicPeer
            ? 'Nearby Voice · waiting for riders'
            : voiceManuallyMuted
            ? 'Nearby Voice muted. Tap to unmute.'
            : publicReconnecting
              ? 'Nearby Voice · reconnecting'
              : waitingForRemote
                ? 'Nearby Voice · waiting for rider'
                : voiceIsSpeaking
                  ? 'Talking'
                  : 'Listening hands-free',
    );
    // While navigating the map header is hidden: the navigation buttons
    // carry the same mute, and a hold offers Leave Nearby Voice (native:
    // NavigationControls' voice button).
    const navVoice = $('#navVoiceBtn');
    if (navVoice) {
      navVoice.hidden = !wantsVoice && !connected;
      navVoice.classList.toggle('muted', voiceManuallyMuted);
      navVoice.setAttribute('aria-pressed', String(voiceManuallyMuted));
      navVoice.setAttribute('aria-label', voiceManuallyMuted ? 'Unmute your microphone' : 'Mute your microphone');
      if (navVoice.hidden) setNavVoiceMenuOpen(false);
    }
    // The Ride tab has no map header of its own (the glowing avatar above
    // only exists on the Map screen), so a rider parked on Ride while
    // talking needs this same status somewhere too — same real state,
    // same toggleVoiceMute control, just a text chip instead of a glow.
    const rideChip = $('#rideVoiceStatus');
    if (rideChip) {
      rideChip.hidden = !connected && !needsResume && !needsRideOptIn;
      const optInLocked = needsRideOptIn && (privateRideVoicePrompt || window.RiderMovementSafety.isLockedForSafety(movementState));
      rideChip.toggleAttribute('inert', resumeLocked || Boolean(optInLocked));
      rideChip.setAttribute('aria-disabled', String(resumeLocked || Boolean(optInLocked)));
      rideChip.classList.toggle('talking', voiceIsSpeaking);
      rideChip.classList.toggle('muted', voiceManuallyMuted);
      const rideChipText = $('#rideVoiceStatusText', rideChip);
      const rideLabel = needsRideOptIn ? 'Enable ride voice' : needsResume ? 'Resume voice' : remoteSpeakerSummary || label;
      if (rideChipText) rideChipText.textContent = rideLabel;
      rideChip.setAttribute('aria-label', rideLabel);
    }

    // The global ride pill remains visible across Map/Friends/Settings, so it
    // must carry the same speaker identity as native's persistent RideBar.
    const ridePill = $('#ridePill');
    const ridePillLabel = ridePill ? $('small', ridePill) : null;
    const ridePillVoiceLabel = state.activeRide
      ? remoteSpeakerSummary || (voiceIsSpeaking ? 'You speaking' : 'Active ride')
      : 'Active ride';
    if (ridePillLabel) {
      ridePillLabel.textContent = ridePillVoiceLabel;
      ridePillLabel.style.color = ridePillVoiceLabel === 'Active ride' ? '' : 'var(--accent)';
    }
    if (ridePill) {
      ridePill.setAttribute(
        'aria-label',
        state.activeRide && ridePillVoiceLabel !== 'Active ride'
          ? `Active ride · ${ridePillVoiceLabel}`
          : 'Open active ride',
      );
    }
  }

  // Order microphone transitions per room. An asynchronous unmute must not
  // overtake a later manual mute, disconnect or lease expiry.
  async function drainVoiceTransmission(room, controller) {
    if (controller.running || controller.failed) return;
    controller.running = true;
    try {
      while (controller.applied !== controller.desired) {
        const next = controller.desired;
        await room.localParticipant.setMicrophoneEnabled(next);
        controller.applied = next;
      }
    } catch (error) {
      controller.failed = true;
      if (controller.closed || intentionalVoiceDisconnects.has(room)) return;
      // An uncertain microphone state is unsafe. Remove just this room,
      // preserving healthy pair rooms, and obtain fresh credentials.
      let target;
      if (voiceRoom === room) {
        target = voiceTargetKey;
        voiceRoom = undefined;
        voiceTargetKey = undefined;
      }
      for (const [peerId, candidate] of proximityVoiceRooms) {
        if (candidate === room) {
          target = 'channel';
          proximityVoiceRooms.delete(peerId);
          break;
        }
      }
      disconnectManagedVoiceRoom(room);
      if (!voiceRoom && !proximityVoiceRooms.size) {
        stopVoiceLevelLoop();
        voiceFailureNotified = true;
      }
      renderVoiceStatus();
      if (target === currentVoiceTarget()) scheduleVoiceReconnect(target);
      console.warn('[rider-comms] Voice microphone transition failed', error?.name || 'Error');
    } finally {
      controller.running = false;
    }
  }

  function requestVoiceTransmission(room, speaking) {
    if (!room || intentionalVoiceDisconnects.has(room)) return;
    let controller = voiceTransmitControllers.get(room);
    if (!controller) {
      controller = { desired: false, applied: false, running: false, closed: false, failed: false };
      voiceTransmitControllers.set(room, controller);
    }
    if (controller.closed || controller.failed) return;
    controller.desired = Boolean(speaking && !voiceManuallyMuted);
    void drainVoiceTransmission(room, controller);
  }

  function setVoiceSpeaking(speaking) {
    const next = Boolean(speaking && !voiceManuallyMuted);
    if (voiceIsSpeaking === next) return;
    voiceIsSpeaking = next;
    requestVoiceTransmission(voiceRoom, next);
    for (const room of proximityVoiceRooms.values()) {
      requestVoiceTransmission(room, next);
    }
    renderVoiceStatus();
  }

  /** One mic level sample from the analyser. The shared gate learns the
   * background noise (wind, engine) and decides when to transmit. */
  function handleVoiceVolume(rms) {
    voiceLastLevelAt = performance.now();
    if (voiceManuallyMuted || !Number.isFinite(rms) || voiceAudioContext?.state !== 'running') {
      voiceActivityGate?.reset();
      setVoiceSpeaking(false);
      return;
    }
    if (!voiceActivityGate) voiceActivityGate = new globalThis.RiderVoiceActivity.VoiceActivityGate();
    setVoiceSpeaking(voiceActivityGate.update(rms, voiceLastLevelAt));
  }

  /**
   * Opens a SECOND, independent getUserMedia stream purely to measure
   * real speech volume — deliberately not the same MediaStreamTrack
   * LiveKit publishes and mutes. livekit-client's LocalTrack.mute() sets
   * `this._mediaStreamTrack.enabled = !muted` on the track it owns (see
   * node_modules/livekit-client's LocalTrack class) — and a browser zeros
   * out a MediaStreamTrack's samples for every consumer, Web Audio
   * included, the instant `.enabled` goes false. Analysing that published
   * track directly meant the very first time VOX muted it after an
   * utterance, the meter went silent forever and could never detect
   * speech again to unmute — exactly the "doesn't pick up my speech"
   * failure this replaces. A second stream from the same physical mic is
   * a completely separate MediaStreamTrack with its own `enabled` flag,
   * so muting LiveKit's copy never touches this one — same independence
   * mobile's native volume analyzer has from the RTC mute flag, just a
   * second real capture instead of a native module bypassing it.
   */
  async function startVoiceLevelLoop() {
    const generation = ++voiceMeterGeneration;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (generation !== voiceMeterGeneration || (!voiceRoom && !proximityVoiceRooms.size)) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    voiceMeterStream = stream;
    const context = new (window.AudioContext || window.webkitAudioContext)();
    voiceAudioContext = context;
    // WebKit may suspend Web Audio independently of the underlying microphone
    // capture/LiveKit room. Never leave a previously-open transmitter latched
    // on when that happens: close VOX immediately, then the foreground/tap
    // recovery paths below can resume the analyser safely.
    context.onstatechange = () => {
      if (voiceAudioContext !== context) return;
      if (context.state !== 'running') setVoiceSpeaking(false);
      renderVoiceStatus();
    };
    const source = context.createMediaStreamSource(voiceMeterStream);
    voiceAnalyser = context.createAnalyser();
    voiceAnalyser.fftSize = 512;
    // Measure the speech band only: wind buffeting and engine rumble sit
    // mostly below 150 Hz, and hiss above 4 kHz carries little speech.
    if (typeof context.createBiquadFilter === 'function') {
      const highPass = context.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 150;
      const lowPass = context.createBiquadFilter();
      lowPass.type = 'lowpass';
      lowPass.frequency.value = 4000;
      source.connect(highPass);
      highPass.connect(lowPass);
      lowPass.connect(voiceAnalyser);
    } else {
      source.connect(voiceAnalyser);
    }
    voiceActivityGate = null;
    voiceLastLevelAt = performance.now();
    clearInterval(voiceGateWatchdog);
    voiceGateWatchdog = setInterval(() => {
      if (voiceIsSpeaking && performance.now() - voiceLastLevelAt > VOICE_LEVEL_STALE_MS) {
        voiceActivityGate?.reset();
        setVoiceSpeaking(false);
      }
    }, 250);
    if (context.state !== 'running' && context.state !== 'closed') {
      void context.resume().catch(() => {});
    }
    const data = new Uint8Array(voiceAnalyser.frequencyBinCount);
    const tick = () => {
      if (generation !== voiceMeterGeneration || !voiceAnalyser) return;
      voiceAnalyser.getByteTimeDomainData(data);
      let sumSquares = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sumSquares += v * v; }
      handleVoiceVolume(Math.sqrt(sumSquares / data.length));
      voiceLevelFrame = requestAnimationFrame(tick);
    };
    tick();
  }

  /**
   * Mints a real voice token for either the public presence channel
   * (POST /voice/token {target:'channel'} — the room is derived from the
   * rider's own last-known presence, see server.ts, never a client-
   * supplied one) or a private ride ({target:'ride', rideId} — the same
   * ride-voice endpoint the mobile app's RideBar.tsx already uses, see
   * backend/src/liveKitToken.ts) and connects for real. Best-effort in
   * both cases: a rider should still be visible nearby / still be in the
   * ride even if voice fails to connect (no LiveKit configured, mic
   * permission denied, etc.), so failures here are logged, not surfaced
   * as a blocking error over the action that triggered this. */
  async function connectVoice(kind, rideId) {
    if (kind === 'ride' && voiceRoom) return;
    if (kind === 'channel' && publicVoiceConnectInFlight) {
      publicVoiceRefreshPending = true;
      return;
    }
    if (kind === 'channel') publicVoiceConnectInFlight = true;
    const requestedTarget = kind === 'ride' ? `ride:${rideId}` : 'channel';
    const generation = kind === 'channel' ? publicVoiceGeneration : privateVoiceGeneration;
    const isCurrent = () => currentVoiceTarget() === requestedTarget
      && generation === (kind === 'channel' ? publicVoiceGeneration : privateVoiceGeneration);
    let room;
    try {
      await loadLiveKitClient();
      if (!isCurrent()) return;

      const body = kind === 'ride' ? { target: 'ride', rideId } : { target: 'channel' };
      const response = await apiFetch('POST', '/voice/token', body);
      // Token minting and room connection are asynchronous. Nearby may be
      // switched off (or a private ride may replace it) while either request
      // is in flight. Never let stale work resurrect an audio room afterward.
      if (!isCurrent()) return;

      if (kind === 'channel') {
        // Staff can pause Nearby Voice for everyone; say so once rather than
        // leave the rider thinking nobody is in range.
        if (response.paused === true && !nearbyVoicePausedNoticeShown) showToast('Nearby Voice is paused right now. Riders nearby still show on the map.');
        nearbyVoicePausedNoticeShown = response.paused === true;
        renewPublicVoiceAuthorizationLease(response.authorizationLeaseMs);
        schedulePublicVoiceRefresh(response.refreshAfterMs);
        const enteringChannel = voiceTargetKey !== 'channel';
        if (enteringChannel) voiceManuallyMuted = false;
        const desiredPeers = new Set(response.connections.map((connection) => connection.peerId).filter((peerId) => !mutedVoicePeers.has(peerId)));
        void rememberVoicePeers(response.connections.map((connection) => connection.peerId));
        for (const [peerId, existingRoom] of proximityVoiceRooms) {
          if (desiredPeers.has(peerId)) continue;
          disconnectManagedVoiceRoom(existingRoom);
          proximityVoiceRooms.delete(peerId);
        }
        let lastPairError;
        for (const connection of response.connections) {
          if (!isCurrent()) return;
          if (proximityVoiceRooms.has(connection.peerId) || mutedVoicePeers.has(connection.peerId)) continue;
          const pairRoom = new window.LivekitClient.Room();
          wireVoiceRoomLifecycle(pairRoom, requestedTarget, connection.peerId);
          try {
            await pairRoom.connect(connection.url, connection.token);
            if (!isCurrent()) {
              disconnectManagedVoiceRoom(pairRoom);
              return;
            }
            await startManagedVoiceAudio(pairRoom);
            if (!isCurrent()) {
              disconnectManagedVoiceRoom(pairRoom);
              return;
            }
            if (mutedVoicePeers.has(connection.peerId)) {
              disconnectManagedVoiceRoom(pairRoom);
              continue;
            }
            // Never publish an open microphone while joining. Re-evaluate
            // mute and session state after the async initialization.
            await pairRoom.localParticipant.setMicrophoneEnabled(false);
            if (!isCurrent()) {
              disconnectManagedVoiceRoom(pairRoom);
              return;
            }
            if (mutedVoicePeers.has(connection.peerId)) {
              disconnectManagedVoiceRoom(pairRoom);
              continue;
            }
            proximityVoiceRooms.set(connection.peerId, pairRoom);
            requestVoiceTransmission(pairRoom, voiceIsSpeaking);
          } catch (error) {
            lastPairError = error;
            disconnectManagedVoiceRoom(pairRoom);
            console.warn('[rider-comms] Couldn’t connect proximity peer', connection.peerId, error);
          }
        }
        if (!isCurrent()) return;
        if (response.connections.length > 0 && proximityVoiceRooms.size === 0 && lastPairError) throw lastPairError;
        voiceTargetKey = requestedTarget;
      } else {
        room = new window.LivekitClient.Room();
        wireVoiceRoomLifecycle(room, requestedTarget);
        await room.connect(response.url, response.token);
        if (!isCurrent()) {
          disconnectManagedVoiceRoom(room);
          return;
        }
        await startManagedVoiceAudio(room);
        if (!isCurrent()) {
          disconnectManagedVoiceRoom(room);
          return;
        }
        await room.localParticipant.setMicrophoneEnabled(false);
        if (!isCurrent()) {
          disconnectManagedVoiceRoom(room);
          return;
        }
        voiceRoom = room;
        voiceTargetKey = requestedTarget;
        voiceManuallyMuted = false;
      }

      microphonePermissionReady = true;
      if ((voiceRoom || proximityVoiceRooms.size) && !voiceMeterStream) await startVoiceLevelLoop();
      if (!isCurrent()) {
        // The generation that stopped this work already owns teardown.
        // Never tear down a replacement session from an old continuation.
        if (room) disconnectManagedVoiceRoom(room);
        return;
      }
      if (!voiceRoom && !proximityVoiceRooms.size && voiceMeterStream) stopVoiceLevelLoop();
      voiceFailureNotified = false;
      voiceReconnectAttempts = 0;
      renderVoiceStatus();
    } catch (error) {
      // A state change while connecting is an intentional cancellation rather
      // than a voice error; do not flash an unavailable warning after "off".
      if (!isCurrent()) {
        if (room) disconnectManagedVoiceRoom(room);
        return;
      }
      console.warn('[rider-comms] Couldn’t connect voice chat', error);
      const leasedPublicConnection = kind === 'channel'
        && proximityVoiceRooms.size > 0
        && !publicVoiceAuthorizationExpired;
      if (!leasedPublicConnection && !voiceFailureNotified) {
        const code = error instanceof ApiError ? error.body?.error : undefined;
        showToast(code === 'email_verification_required'
          ? 'Verify your email before using voice chat.'
          : error?.name === 'NotAllowedError' || error?.name === 'SecurityError'
            ? microphoneAccessMessage(error)
            : 'Voice chat is unavailable right now. Your ride and map still work.', 'error');
        voiceFailureNotified = true;
      }
      if (room) disconnectManagedVoiceRoom(room);
      if (kind === 'ride') {
        voiceRoom = undefined;
        voiceTargetKey = undefined;
      }
      if (shouldRetryVoiceConnection(error)) scheduleVoiceReconnect(requestedTarget);
      renderVoiceStatus();
    } finally {
      if (kind === 'channel') {
        publicVoiceConnectInFlight = false;
        if (publicVoiceRefreshPending) {
          publicVoiceRefreshPending = false;
          if (currentVoiceTarget() === 'channel') queueMicrotask(() => syncVoiceConnection());
        }
      }
    }
  }

  function stopVoiceLevelLoop() {
    voiceMeterGeneration += 1;
    setVoiceSpeaking(false);
    if (voiceLevelFrame) { cancelAnimationFrame(voiceLevelFrame); voiceLevelFrame = undefined; }
    clearInterval(voiceGateWatchdog);
    voiceGateWatchdog = undefined;
    voiceActivityGate = null;
    voiceAnalyser = undefined;
    const context = voiceAudioContext;
    voiceAudioContext = undefined;
    if (context) {
      context.onstatechange = null;
      void context.close().catch(() => {});
    }
    if (voiceMeterStream) { voiceMeterStream.getTracks().forEach((track) => track.stop()); voiceMeterStream = undefined; }
    voiceIsSpeaking = false;
  }

  function disconnectVoice() {
    publicVoiceGeneration += 1;
    privateVoiceGeneration += 1;
    // Nothing is playing through it any more: let iOS release the audio
    // session (battery, and the rider's music app) until voice starts again.
    if (voicePlaybackContext?.state === 'running') void voicePlaybackContext.suspend?.().catch(() => {});
    clearPublicVoiceRefresh();
    clearPublicVoiceAuthorizationLease();
    publicVoiceAuthorizationExpired = false;
    publicVoiceRefreshPending = false;
    stopVoiceLevelLoop();
    if (voiceReconnectTimer) { clearTimeout(voiceReconnectTimer); voiceReconnectTimer = undefined; }
    if (voiceRoom) { disconnectManagedVoiceRoom(voiceRoom); voiceRoom = undefined; }
    for (const room of proximityVoiceRooms.values()) disconnectManagedVoiceRoom(room);
    proximityVoiceRooms.clear();
    voiceRemoteSpeakersByRoom.clear();
    voiceTargetKey = undefined;
    renderVoiceStatus();
  }

  function disconnectPublicVoice() {
    publicVoiceGeneration += 1;
    recentVoicePeers.clear();
    mutedVoicePeers.clear();
    clearPublicVoiceRefresh();
    clearPublicVoiceAuthorizationLease();
    publicVoiceAuthorizationExpired = false;
    publicVoiceRefreshPending = false;
    // disconnectManagedVoiceRoom() removes each public room's remote-audio
    // elements and active-speaker entry. Do not clear the process-wide speaker
    // map here: a private ride may be using it at the same time from Settings.
    for (const room of proximityVoiceRooms.values()) disconnectManagedVoiceRoom(room);
    proximityVoiceRooms.clear();
    if (voiceTargetKey === 'channel') {
      voiceTargetKey = undefined;
      if (voiceReconnectTimer) { clearTimeout(voiceReconnectTimer); voiceReconnectTimer = undefined; }
    }
    // The meter is process-wide for PWA voice. Keep it alive when a private
    // ride owns voice; otherwise release microphone/WebAudio resources now.
    if (!voiceRoom && !proximityVoiceRooms.size) stopVoiceLevelLoop();
    renderVoiceStatus();
  }

  /**
   * A private ride's voice takes priority over the public channel — you
   * can't be "live" on the public channel while in a ride anyway (see
   * renderMapStatus hiding #joinNearbyBtn during a ride), so this just
   * picks whichever applies and reconnects only when what should be
   * connected has actually changed (a same-ride/channel re-call is a
   * no-op, not a reconnect-and-drop-audio blip). Call this after any
   * change to state.activeRide or state.publicLive rather than calling
   * connectVoice/disconnectVoice directly at each call site.
   */
  // `automatic` calls come from re-renders: while a retry is backing off they
  // leave the connection to that retry. Any other call (a tap, going live)
  // retries straight away.
  function syncVoiceConnection({ automatic = false } = {}) {
    const desired = currentVoiceTarget();
    // Public proximity is refreshed even while already on `channel`: the
    // server returns the current authorised pair roster, and this call
    // disconnects rooms immediately when riders leave range or block one
    // another. Private ride membership is stable for this connection.
    if (desired === voiceTargetKey && desired !== 'channel') return;
    if (desired !== voiceTargetKey && (voiceRoom || proximityVoiceRooms.size)) disconnectVoice();
    // A restored session must not make getUserMedia prompt during boot.
    // Start a ride, Enable ride voice and Go live can set it from their direct tap.
    if (desired && !microphonePermissionReady) return;
    if (voiceReconnectTimer) {
      if (automatic) return;
      clearTimeout(voiceReconnectTimer);
      voiceReconnectTimer = undefined;
      voiceReconnectAttempts = 0;
    }
    if (desired && state.activeRide) void connectVoice('ride', state.activeRide.rideId);
    else if (desired === 'channel') void connectVoice('channel');
  }

  function setNavVoiceMenuOpen(open) {
    const menu = $('#navVoiceMenu');
    if (!menu) return;
    menu.hidden = !open;
    if (!open) return;
    $('#navVoiceMuteItem').textContent = voiceManuallyMuted ? 'Unmute microphone' : 'Mute microphone';
    $('#navVoiceLeaveItem').hidden = !state.publicLive;
    $('#navVoiceMenuNote').textContent = `${state.publicLive ? 'Nearby Voice' : 'Group ride voice'} · your route keeps going`;
    $('#navVoiceMuteItem').focus();
  }

  /** The navigation voice button: a tap mutes, a hold (or a right click)
   * opens Mute and Leave Nearby Voice. */
  function initNavigationVoiceButton() {
    const button = $('#navVoiceBtn');
    if (!button) return;
    let holdTimer = null;
    let held = false;
    const cancelHold = () => { clearTimeout(holdTimer); holdTimer = null; };
    button.addEventListener('pointerdown', () => {
      held = false;
      cancelHold();
      holdTimer = setTimeout(() => { held = true; haptic('tap'); setNavVoiceMenuOpen(true); }, 450);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((type) => button.addEventListener(type, cancelHold));
    button.addEventListener('contextmenu', (event) => { event.preventDefault(); cancelHold(); held = true; setNavVoiceMenuOpen(true); });
    button.addEventListener('click', () => {
      if (held) { held = false; return; }
      haptic('select');
      void toggleVoiceMute();
    });
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); setNavVoiceMenuOpen(true); }
    });
    $('#navVoiceMuteItem')?.addEventListener('click', () => { setNavVoiceMenuOpen(false); void toggleVoiceMute(); });
    $('#navVoiceLeaveItem')?.addEventListener('click', () => { setNavVoiceMenuOpen(false); if (state.publicLive) void toggleNearby(); });
    $('#navVoiceCancelItem')?.addEventListener('click', () => { setNavVoiceMenuOpen(false); button.focus(); });
    $('#navVoiceMenu')?.addEventListener('keydown', (event) => { if (event.key === 'Escape') { setNavVoiceMenuOpen(false); button.focus(); } });
  }

  async function toggleRideVoice() {
    if (!privateRideVoiceNeedsOptIn()) return toggleVoiceMute();
    // A new member joins without opening a room or requesting microphone
    // access. Only the in-ride control can opt this session into voice.
    if (privateRideVoicePrompt || !session || window.RiderMovementSafety.isLockedForSafety(movementState)) return;
    const prompt = { rideId: state.activeRide.rideId, session };
    privateRideVoicePrompt = prompt;
    renderVoiceStatus();
    try {
      if (!(await preflightMicrophoneAccess({ checkNow: true }))
          || privateRideVoicePrompt !== prompt || state.activeRide?.rideId !== prompt.rideId
          || session !== prompt.session || window.RiderMovementSafety.isLockedForSafety(movementState)) return;
      privateRideVoiceGrant = prompt;
      syncVoiceConnection();
    } finally {
      if (privateRideVoicePrompt === prompt) privateRideVoicePrompt = undefined;
      renderVoiceStatus();
    }
  }

  async function toggleVoiceMute() {
    if (privateRideVoiceNeedsOptIn()) return;
    if (voicePlaybackNeedsResume()) {
      if (window.RiderMovementSafety.isLockedForSafety(movementState)) return;
      // Invoke playback from the direct rider gesture; retry only blocked
      // rooms without disturbing their microphone mute or healthy peers.
      const rooms = [voiceRoom, ...proximityVoiceRooms.values()].filter((room) => room
        && (blockedVoicePlayback.has(room) || room.canPlaybackAudio === false));
      await Promise.all(rooms.map(startManagedVoiceAudio));
      if (voicePlaybackNeedsResume()) showToast('Voice audio couldn’t resume. Check your browser or headset and try again.');
      renderVoiceStatus();
      return;
    }
    // A suspended VOX analyser is a recovery action, not a mute toggle. This
    // handler runs from a direct rider tap, so it is the best chance Safari
    // has to satisfy any user-activation requirement for AudioContext.resume().
    if (voiceMeterContextNeedsResume()) {
      if (window.RiderMovementSafety.isLockedForSafety(movementState)) return;
      const resumed = await resumeVoiceMeterContext();
      if (!resumed) {
        voiceFailureNotified = true;
        showToast('Voice couldn’t resume. Check microphone access and try again.');
        renderVoiceStatus();
        return;
      }
      voiceFailureNotified = false;
      renderVoiceStatus();
      return;
    }

    if (!voiceRoom && !proximityVoiceRooms.size) {
      if (!state.activeRide && !state.publicLive) return;
      if (window.RiderMovementSafety.isLockedForSafety(movementState)) return;
      if (!(await preflightMicrophoneAccess())) return;
      syncVoiceConnection();
      return;
    }
    voiceManuallyMuted = !voiceManuallyMuted;
    // Freshly learn the noise floor on manual unmute.
    voiceActivityGate = null;
    if (voiceManuallyMuted) {
      setVoiceSpeaking(false);
      requestVoiceTransmission(voiceRoom, false);
      for (const room of proximityVoiceRooms.values()) requestVoiceTransmission(room, false);
    }
    renderVoiceStatus();
  }

  /**
   * "Go live" / "Leave nearby": real presence, backed by POST/DELETE
   * /presence — not a local-only flag flip. The backend requires
   * profile.shareLocation to be true before it will accept a presence
   * ping (see server.ts's /presence handler, which 403s with
   * location_sharing_disabled otherwise), so going live also turns that
   * profile setting on for real via patchProfile/PUT profile — the same
   * request the Settings > Privacy toggle already makes — rather than
   * silently reusing a client-side copy the backend never saw. Going
   * offline from the map also revokes that profile visibility preference,
   * matching native's one-switch behaviour. Entering a private ride is the
   * exception: it pauses public Nearby without silently rewriting the rider's
   * standing privacy choice. Real hands-free proximity voice chat (see
   * connectVoice above) is tied to the same on/off action — going live for
   * presence and being reachable by voice are the same moment, not two
   * separate steps.
   */
  async function toggleNearby() {
    if (nearbyTogglePending) return;
    nearbyTogglePending = true;
    renderMapStatus();

    try {
      if (state.publicLive) {
        const saved = await stopPublicNearby({ disableLocationSharing: true });
        showToast(saved
          ? 'Nearby visibility and Nearby Voice are off.'
          : 'Nearby is off, but the location-sharing preference couldn’t be saved.', saved ? 'info' : 'error');
        return;
      }

      // Email verification is an intentional public-channel anti-abuse gate.
      // Init refreshes this value from /auth/me, so fail before asking for
      // microphone/location when the account is not eligible.
      if (session?.emailVerified === false) {
        showToast('Verify your email before joining Nearby Voice.', 'error');
        return;
      }
      if (!(await preflightMicrophoneAccess())) return;

      let position;
      try {
        position = await currentPublicPresencePosition();
      } catch (error) {
        showToast(locationAccessMessage(error, 'join riders nearby'), 'error');
        return;
      }

      const sharingWasAlreadyEnabled = state.profile.shareLocation;
      let enabledSharingForNearby = false;
      try {
        if (!sharingWasAlreadyEnabled) {
          const ok = await patchProfile({ shareLocation: true });
          if (!ok) throw new Error('could_not_enable_location_sharing');
          enabledSharingForNearby = true;
        }

        try {
          await sendPresence(position);
        } catch (error) {
          // Safari can hand back a cached fix that's already too old. Ask for
          // a brand-new one once before giving up.
          if (!(error instanceof ApiError) || error.body?.error !== 'location fix timestamp is stale or invalid') throw error;
          await sendPresence(await currentPosition({ maximumAge: 0 }));
        }
        state.publicLive = true;
        persist();
        renderMapStatus();
        centreMap(position.coords.latitude, position.coords.longitude);
        showToast(
          nearbyRiders.length
            ? 'Location visible. Connecting Nearby Voice…'
            : 'Location visible. Nearby Voice is waiting for riders in range.',
        );
        syncVoiceConnection();
        startPresenceRefresh();
      } catch (error) {
        state.publicLive = false;
        nearbyRiders = [];
        stopPresenceRefresh();
        syncVoiceConnection();
        persist();
        renderMapStatus();
        renderMapRiders();
        try { await apiFetch('DELETE', '/presence'); } catch { /* Presence also expires server-side. */ }

        // If this tap enabled durable sharing but never established Nearby,
        // undo that change so the inactive map control cannot leave a hidden
        // privacy preference switched on.
        if (enabledSharingForNearby) {
          try {
            const profile = await apiFetch(
              'PUT',
              `/riders/${encodeURIComponent(state.profile.riderId)}/profile`,
              { shareLocation: false },
            );
            applyRemoteProfile(profile);
          } catch { /* The failed Nearby session remains locally off. */ }
        }

        const code = error instanceof ApiError ? error.body?.error : undefined;
        showToast(code === 'email_verification_required'
          ? 'Verify your email before joining Nearby Voice.'
          : code === 'location_sharing_disabled'
            ? 'Enable location sharing in Settings to go live.'
            : code === 'location accuracy must be between 0 and 100 metres'
              ? 'Waiting for a more accurate GPS fix. Try Nearby again in a moment.'
              : code === 'implausible_location_jump'
                ? 'Your location jumped unexpectedly. Waiting for a steadier GPS fix. Try Nearby again in a moment.'
                : code === 'rate_limited'
                  ? 'Nearby is updating too often. Try again in a moment.'
                  : code === 'location fix timestamp is stale or invalid'
                    ? 'Couldn’t get a fresh location. Check location is on for this app and try again.'
                    : 'Couldn’t go live. Try again.', 'error');
        if (!['email_verification_required', 'location_sharing_disabled', 'rate_limited', 'implausible_location_jump', 'location accuracy must be between 0 and 100 metres'].includes(code)) {
          // Report why, without coordinates, so a failure like this is
          // diagnosable from the server logs.
          // The fix's own timestamp age and accuracy (no coordinates) show
          // whether the phone is handing back old fixes.
          const timestampAgeS = Math.round((Date.now() - Number(position?.timestamp)) / 1000);
          const accuracyM = Math.round(Number(position?.coords?.accuracy));
          clientErrorReporter(`Go live failed: ${code ?? (error instanceof Error ? error.message : String(error))} (fix timestamp ${timestampAgeS}s old, accuracy ${accuracyM} m)`, 'nearby.go_live', false);
        }
      }
    } finally {
      nearbyTogglePending = false;
      renderMapStatus();
    }
  }

  const MAX_PUBLIC_PRESENCE_ACCURACY_METERS = 100;
  const MAX_REUSED_PRESENCE_FIX_AGE_MS = 15_000;

  // When each fix reached this page. Asked for a fresh fix, iOS Safari can
  // answer with its last known one, still carrying that fix's original
  // timestamp, so the timestamp made a current position look minutes old and
  // the server refused to go live. Freshness is judged by delivery instead.
  const deviceFixReceivedAt = new WeakMap();

  function devicePositionAgeMs(position, now = Date.now()) {
    return now - (deviceFixReceivedAt.get(position) ?? Number(position.timestamp));
  }

  function usablePublicPresencePosition(position, now = Date.now()) {
    if (!position?.coords) return false;
    const ageMs = devicePositionAgeMs(position, now);
    const accuracyMeters = Number(position.coords.accuracy);
    return Number.isFinite(position.coords.latitude)
      && Number.isFinite(position.coords.longitude)
      && Number.isFinite(ageMs)
      && Number.isFinite(accuracyMeters)
      && accuracyMeters >= 0
      && accuracyMeters <= MAX_PUBLIC_PRESENCE_ACCURACY_METERS
      && ageMs >= 0
      && ageMs <= MAX_REUSED_PRESENCE_FIX_AGE_MS;
  }

  async function currentPublicPresencePosition() {
    // The high-accuracy movement watcher already owns the map's current fix.
    // Reuse it when it still satisfies the backend's public-presence privacy
    // bounds instead of starting a second iOS geolocation request from the tap.
    if (usablePublicPresencePosition(latestDevicePosition)) return latestDevicePosition;
    return currentPosition();
  }

  function currentPosition({ maximumAge = 15000 } = {}) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Geolocation unavailable'));
      navigator.geolocation.getCurrentPosition((position) => {
        locationPermissionReady = true;
        applyDevicePosition(position);
        startMovementSafetyTracking();
        resolve(position);
      }, reject, { enableHighAccuracy: true, timeout: 10000, maximumAge });
    });
  }

  // Safari often reports no speed (null, or -1) even while moving, which
  // left the navigation speed reading "—". Work it out from GPS fixes at
  // least two seconds apart instead: good fixes only, and a fix that stays
  // within its own accuracy counts as standing still.
  const SPEED_MIN_INTERVAL_S = 2;
  const SPEED_MAX_INTERVAL_S = 15;
  const SPEED_MAX_ACCURACY_M = 50;
  let speedAnchor = null;
  let derivedSpeedMps = null;
  const speedByPosition = new WeakMap();
  /** The rider's speed for a fix in m/s: the device's own figure, else one
   * worked out from recent fixes; null when it can't be known. */
  function positionSpeedMps(position) {
    const coords = position?.coords;
    if (!coords) return null;
    if (Number.isFinite(coords.speed) && coords.speed >= 0) return Number(coords.speed);
    if (speedByPosition.has(position)) return speedByPosition.get(position);
    const at = position.timestamp || Date.now();
    const here = { lat: coords.latitude, lng: coords.longitude, accuracy: Number(coords.accuracy) };
    let speed = derivedSpeedMps;
    if (!(here.accuracy <= SPEED_MAX_ACCURACY_M) || !Number.isFinite(here.lat) || !Number.isFinite(here.lng)) {
      speed = null;
    } else if (!speedAnchor || at <= speedAnchor.at) {
      if (!speedAnchor) speedAnchor = { ...here, at };
    } else {
      const seconds = (at - speedAnchor.at) / 1000;
      if (seconds > SPEED_MAX_INTERVAL_S) {
        speedAnchor = { ...here, at };
        speed = null;
      } else if (seconds >= SPEED_MIN_INTERVAL_S) {
        const moved = metersBetween(speedAnchor, here);
        const jitter = Math.min(10, Math.max(3, (here.accuracy + speedAnchor.accuracy) / 4));
        const measured = moved < jitter ? 0 : moved / seconds;
        // Smooth while moving; standing still reads 0 straight away.
        speed = measured === 0 || derivedSpeedMps == null ? measured : derivedSpeedMps * 0.4 + measured * 0.6;
        speedAnchor = { ...here, at };
      }
    }
    derivedSpeedMps = speed;
    speedByPosition.set(position, speed);
    return speed;
  }

  let locationPermissionReady = false;

  function applyDevicePosition(position) {
    const lat = position?.coords?.latitude;
    const lng = position?.coords?.longitude;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    // Every delivery counts: iOS may hand back the same fix object again
    // when that is still its current position.
    deviceFixReceivedAt.set(position, Date.now());
    latestDevicePosition = position;
    locationPermissionReady = true;
    // Home and Work say how far they are: refresh that on the first fix and
    // then every half minute, not on every one.
    if (Date.now() - shortcutDistancesAt > 30_000) {
      shortcutDistancesAt = Date.now();
      renderSavedPlaceShortcuts();
    }
    // A restored ride may have rendered before the first already-authorised
    // GPS fix. Resume its consented sharing as soon as that fix arrives.
    if (state.activeRide?.shareRideLocation && !rideLocationTimer) syncRideLocationSharing();

    if (!map || usingFallbackMap) return;
    const point = { lat, lng };
    const now = Date.now();
    if (!userMapMarker) {
      userMapMarker = addMapMarker({ ...state.profile, displayName: state.profile.displayName }, point, true);
      snapMarkerTo('self', userMapMarker, point);
    } else if (navSteps.length) {
      // Turn-by-turn navigation already owns the marker's position via its
      // own, more frequent watchPosition subscription (handleNavPosition),
      // tightly coupled to the adaptive nav camera -- this movement-safety
      // watcher keeps running in the background regardless of nav mode, so
      // it must not also drive the marker or the two would fight over its
      // position every animation frame.
      removeAnimatedMarker('self');
    } else {
      // watchPosition fires irregularly rather than on a fixed interval, so
      // the glide duration adapts to how long it's actually been since the
      // last fix (clamped so a long gap doesn't produce a slow-motion catch-
      // up, and a burst of fast fixes doesn't produce a near-instant snap).
      const durationMs = Number.isFinite(lastSelfDeviceFixAtMs)
        ? Math.min(3000, Math.max(300, now - lastSelfDeviceFixAtMs))
        : 300;
      glideMarkerTo('self', userMapMarker, point, durationMs, now);
    }
    lastSelfDeviceFixAtMs = now;

    if (!mapCentredOnLiveLocation) {
      map.panTo(point);
      map.setZoom(15);
      mapCentredOnLiveLocation = true;
    }
  }

  function movementFix(position) {
    return {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      timestampMs: position.timestamp || Date.now(),
      accuracyMeters: position.coords.accuracy ?? Number.POSITIVE_INFINITY,
      ...(position.coords.speed == null ? {} : { speedMps: position.coords.speed }),
    };
  }

  // Whether Ride Safe locks the distracting controls right now. There is no
  // banner: the riding HUD's Ride Safe chip shows the lock.
  function syncMovementSafetyBanner() {
    return state.rideSafeEnabled && window.RiderMovementSafety.isLockedForSafety(movementState);
  }

  function applyMovementState(nextState) {
    movementState = nextState;
    const locked = syncMovementSafetyBanner();
    $('#app')?.classList.toggle('safety-locked', locked);
    // Ride stays reachable while moving, as it was from the tab bar.
    $$('[data-menu-nav]:not([data-menu-nav="ride"])').forEach((item) => {
      item.setAttribute('aria-disabled', String(locked));
      item.classList.toggle('safety-unavailable', locked);
    });
    $$('#mapDrawer, #mapSearchSlot, #mapAvatarButton, #poiChipRow, #reportHazardBtn, #navReportBtn, #riderCard, #hazardCard, #rideJoinState, #shareRideBtn, .ride-code-card, #rideRoster, #openRideMap').forEach((item) => {
      item.toggleAttribute('inert', locked);
      item.setAttribute('aria-disabled', String(locked));
    });
    renderMapStatus();
    if (locked && !['map', 'ride'].includes(state.screen)) navigate(state.activeRide ? 'ride' : 'map', false);
    if (locked && activeChat) closeChat({ restoreFocus: false });
    if (locked) {
      closeAppMenu({ restoreFocus: false });
      if (!$('#searchScreen').hidden) closeSearchScreen({ restoreSettings: false });
      if ($('#mapDrawer')?.dataset.state === 'open') setMapDrawerOpen(false);
    }
    if (locked) setNavTripDetailsOpen(false);
    // The stops list is a list to read and choose from: not while moving
    // (native: StopsOnTheWaySheet's visible needs !lockedForSafety).
    if (locked && $('#stopList')) closeSheet();
    // Moving with the route preview open: go, on the route it shows.
    if (locked) startRoutePreview();
  }

  function stopMovementSafetyTracking() {
    if (movementWatchId !== undefined) navigator.geolocation?.clearWatch(movementWatchId);
    movementWatchId = undefined;
    clearInterval(movementFreshnessTimer);
    movementFreshnessTimer = undefined;
    applyMovementState(movementTracker.markUnavailable());
  }

  function startMovementSafetyTracking() {
    if (!state.rideSafeEnabled || !navigator.geolocation || movementWatchId !== undefined || document.visibilityState !== 'visible') return;
    movementWatchId = navigator.geolocation.watchPosition(
      (position) => {
        applyDevicePosition(position);
        hudSpeedMps = positionSpeedMps(position);
        applyMovementState(movementTracker.addFix(movementFix(position)));
      },
      (error) => {
        if (error.code === 1) {
          locationPermissionReady = false;
          stopMovementSafetyTracking();
        } else {
          // TIMEOUT/POSITION_UNAVAILABLE are recoverable watch errors. Keep
          // the subscription so the next valid fix can recover without a tap.
          applyMovementState(movementTracker.stateAt(Date.now()));
        }
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 }
    );
    movementFreshnessTimer = setInterval(() => applyMovementState(movementTracker.stateAt(Date.now())), 2000);
  }

  async function initialiseMovementSafety() {
    if (!state.rideSafeEnabled) {
      stopMovementSafetyTracking();
      return;
    }
    applyMovementState(movementTracker.stateAt(Date.now()));
    try {
      const permission = await navigator.permissions?.query?.({ name: 'geolocation' });
      if (permission?.state === 'granted' || (!permission && locationPermissionReady)) startMovementSafetyTracking();
      if (permission && permission !== movementPermissionStatus) permission.addEventListener('change', () => {
        if (permission.state === 'granted') startMovementSafetyTracking();
        else {
          locationPermissionReady = false;
          stopMovementSafetyTracking();
        }
      });
      movementPermissionStatus = permission;
      applyMovementState(movementState);
    } catch {
      // Some browsers expose geolocation without the Permissions API.
      // Resume only after an actual successful location request in this session.
      if (locationPermissionReady) startMovementSafetyTracking();
    }
  }

  function locationAccessMessage(error, purpose = 'use your location') {
    if (!navigator.geolocation) return 'Location isn’t supported by this browser.';
    if (error?.code === 1 || error?.name === 'NotAllowedError') {
      // An installed iOS PWA holds its OWN location permission, separate
      // from Safari's -- granting it in one never carries over to the
      // other. Pointing a standalone user at "Safari > Location" sends
      // them to a setting that can't fix this, so the two modes need
      // different instructions here.
      const isStandalone = document.documentElement.classList.contains('pwa-standalone');
      return isStandalone
        ? `Location access is blocked for the installed app. To ${purpose}, allow it in Settings → Rider Comms → Location (or Settings → Privacy & Security → Location Services if it’s off entirely).`
        : `Location access is blocked. To ${purpose}, allow it in Settings → Safari → Location, or tap the "AA" icon in the address bar → Website Settings → Location.`;
    }
    if (error?.code === 2) return 'Your location is unavailable right now. Check location services and try again.';
    if (error?.code === 3) return 'Finding your location took too long. Try again in a clearer area.';
    return `Couldn’t access your location to ${purpose}.`;
  }

  async function preflightRideLocationAccess() {
    if (locationPermissionReady) return true;
    try {
      await currentPosition();
      return true;
    } catch (error) {
      showToast(locationAccessMessage(error, 'share your position with your private ride'), 'error');
      return false;
    }
  }

  const RIDE_LOCATION_REFRESH_MS = 10_000; // same 5-10s cadence as public presence (see PRESENCE_REFRESH_MS)
  const RIDE_AVATAR_REFRESH_MS = 30_000;
  let rideLocationTimer;
  let lastRideAvatarRefreshAt = 0;
  // Three missed ticks (~30 s) without reaching the backend means group
  // positions on the map are going out of date; say so once, not per tick.
  const RIDE_UNREACHABLE_TICKS = 3;
  let rideUnreachableTicks = 0;

  async function setRideLocationSharing(enabled) {
    const ride = state.activeRide;
    if (!ride) return false;
    const toggle = $('#activeRideLocationConsent');
    toggle.disabled = true;
    try {
      if (enabled && !(await preflightRideLocationAccess())) {
        renderRide();
        return false;
      }
      await apiFetch('PUT', `/rides/${encodeURIComponent(ride.rideId)}/location-sharing`, { enabled });
      if (!state.activeRide || state.activeRide.rideId !== ride.rideId) return false;
      state.activeRide.shareRideLocation = enabled;
      if (!enabled) rideMemberLocations.delete(state.profile.riderId);
      persist();
      renderRide();
      showToast(enabled ? 'Live location is shared with this ride.' : 'Ride location sharing is off and your saved position was removed.', 'info');
      return true;
    } catch {
      renderRide();
      showToast('Couldn’t update ride location sharing. Try again.');
      return false;
    } finally {
      toggle.disabled = false;
    }
  }

  /**
   * Keeps this rider's own location POST-ed to the active ride
   * (POST /rides/:id/location) and every member's real location fetched
   * (GET /rides/:id/locations) for as long as a ride is active — this is
   * only after explicit per-ride consent, unlike public presence, which is
   * gated on profile.shareLocation. Called
   * from renderRide(), which already runs after every ride-state change
   * (create, join, end, refreshActiveRide, and once on app start), so
   * there's one place that starts/stops this rather than a call at every
   * site that sets or clears state.activeRide.
   */
  function syncRideLocationSharing() {
    if (state.activeRide?.shareRideLocation === true) {
      // Never trigger a permission prompt during app boot or a restored
      // session. Existing Create/Join and map actions establish consent;
      // background refresh only continues an approved location flow.
      if (!locationPermissionReady) return;
      if (rideLocationTimer) return;
      // On a weak signal one update can take longer than the interval. Skip
      // a tick while the last one is still out, so updates don't pile up on
      // a slow link and an older reply can't overwrite a newer one.
      let tickInFlight = false;
      const tick = async () => {
        const ride = state.activeRide;
        if (!ride || tickInFlight) return;
        tickInFlight = true;
        try {
          const position = await currentPosition();
          if (state.activeRide?.rideId !== ride.rideId || !state.activeRide.shareRideLocation || !session) return;
          noteRideStats(state.activeRide);
          noteRideDistance(ride.rideId, position);
          await apiFetch('POST', `/rides/${encodeURIComponent(ride.rideId)}/location`, {
            lat: position.coords.latitude,
            lon: position.coords.longitude,
            batteryLow: await rideBatteryLow(),
          });
          const { locations } = await apiFetch('GET', `/rides/${encodeURIComponent(ride.rideId)}/locations`);
          if (state.activeRide?.rideId !== ride.rideId || !state.activeRide.shareRideLocation || !session) return;
          rideMemberLocations = new Map(locations.map((entry) => [entry.riderId, entry]));
          announceDroppedRiders(locations);
          if (rideUnreachableTicks >= RIDE_UNREACHABLE_TICKS) showToast('Reconnected. Group positions are live again.');
          rideUnreachableTicks = 0;
          if (state.activeRide) {
            renderMapRiders();
            const now = Date.now();
            if (now - lastRideAvatarRefreshAt >= RIDE_AVATAR_REFRESH_MS) {
              lastRideAvatarRefreshAt = now;
              void loadRideRoster();
            }
          }
        } catch (error) {
          // Best-effort, same as the public presence refresh above — a
          // missed tick (denied permission, a transient network blip)
          // just tries again next interval rather than surfacing an error
          // banner over the whole ride. The markers are still re-rendered
          // so riders whose last fix has aged out turn grey instead of
          // looking live while the backend is unreachable.
          if (state.activeRide) renderMapRiders();
          const unreachable = error instanceof ApiError && (error.status === 0 || error.status >= 500);
          if (!unreachable) return;
          rideUnreachableTicks += 1;
          if (rideUnreachableTicks === RIDE_UNREACHABLE_TICKS) {
            showToast("Can’t reach Rider Comms. Group positions may be out of date; voice keeps working if it’s connected.");
          }
        } finally {
          tickInFlight = false;
        }
      };
      rideLocationTimer = setInterval(tick, RIDE_LOCATION_REFRESH_MS);
      void tick();
    } else {
      if (rideLocationTimer) clearInterval(rideLocationTimer);
      rideLocationTimer = undefined;
      lastRideAvatarRefreshAt = 0;
      rideUnreachableTicks = 0;
      if (!state.activeRide) rideMemberLocations = new Map();
    }
  }

  async function locate() {
    try {
      const position = await currentPosition();
      centreMap(position.coords.latitude, position.coords.longitude);
      syncRideLocationSharing();
    } catch (error) {
      showToast(locationAccessMessage(error, 'centre the map'), 'error');
    }
  }

  function centreMap(lat, lng) {
    if (map) {
      if (navSteps.length) {
        navFollowing = true;
        navCurrentPosition = { lat, lng };
        userMapMarker?.setPosition({ lat, lng });
        updateNavigationControls();
        applyNavigationCamera({ lat, lng }, navSteps[navStepIndex]);
        return;
      }
      map.panTo({ lat, lng });
      map.setZoom(15);
      userMapMarker?.setPosition({ lat, lng });
    }
  }

  // Same camera move as centreMap, but for panning to a searched
  // destination rather than the rider's own GPS fix — must not drag the
  // "you are here" marker onto the place being looked up.
  function panToPlace(lat, lng) {
    if (map) {
      map.panTo({ lat, lng });
      map.setZoom(15);
    }
  }

  // Fires for failures the script tag's own onerror can't see: the script
  // loads fine, but the key is rejected at request time (bad referrer
  // restriction, billing disabled, quota exceeded, revoked key). Without
  // this, Google's own full-canvas "Sorry! Something went wrong" error UI
  // silently takes over #googleMap while the rest of the app still thinks
  // the real map is up and running (usingFallbackMap stays false, the
  // fallback layers stay hidden) — this is the officially documented hook
  // for exactly that case (window.gm_authFailure).
  function handleGoogleMapsFailure() {
    hideLaunchSplash();
    usingFallbackMap = true;
    $('#googleMap').hidden = true;
    $('#fallbackMap').hidden = false;
    $('#fallbackMarkers').hidden = false;
    $('#hazardMarkers').hidden = false;
    $('#mapError').hidden = false;
    disablePlaceSearch();
    renderMapStatus();
  }
  window.gm_authFailure = handleGoogleMapsFailure;

  // The Google Maps key used to be baked into docs/config.js at GitHub
  // Pages deploy time from a repo secret — but that path proved unreliable
  // (the secret didn't reliably survive/apply across deploys). The backend
  // now serves it at runtime from a Railway env var instead, which is
  // simpler to keep in sync since it's set directly on the running service
  // rather than baked into a static build. docs/config.js's static value
  // (if ever populated again) is still checked first so this still works
  // offline-first / without a network round trip when it's present.
  // (API_BASE_URL itself is defined once, near the top of this file, and
  // reused by every real backend call, not just this one.)
  async function loadGoogleMaps() {
    let key = window.RIDER_COMMS_CONFIG?.googleMapsApiKey;
    if (!key) {
      try {
        const response = await fetch(`${API_BASE_URL}/config`);
        if (response.ok) key = (await response.json())?.googleMapsApiKey;
      } catch (error) {
        console.warn('[rider-comms] Couldn’t reach the backend for /config', error);
      }
    }
    if (!key) {
      // Skip the network request entirely rather than firing one that's
      // doomed to fail — and log loudly, since this is otherwise silent:
      // the app just quietly sits on the CSS fallback map forever with no
      // trace of why. This fires on every load whose backend GOOGLE_MAPS_API_KEY
      // env var is unset, not just occasional outages, so it needs to be
      // loud and specific.
      console.warn('[rider-comms] Google Maps API key missing (neither RIDER_COMMS_CONFIG nor the backend /config endpoint has one) — falling back to the offline map.');
      hideLaunchSplash();
      $('#mapError').hidden = true;
      renderMapStatus();
      disablePlaceSearch();
      return;
    }
    window.__riderCommsMapReady = initialiseGoogleMap;
    const script = document.createElement('script');
    // Place search goes through the backend's Places API (New) endpoints,
    // like the native app, so the map script needs no Places library.
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&callback=__riderCommsMapReady&v=weekly`;
    script.async = true;
    script.onerror = handleGoogleMapsFailure;
    document.head.appendChild(script);
  }

  function disablePlaceSearch() {
    const input = $('#placeSearchInput');
    input.disabled = true;
    input.placeholder = 'Search unavailable right now';
    $('#mapSearchSlot')?.classList.add('offline');
    // With no Google map there is nothing to show a found place on, so the
    // POI chips would be dead buttons rather than a working offline feature.
    $('#poiChipRow').hidden = true;
  }

  // This full-screen search page renders every row itself. Its data comes
  // from the backend's Places API (New) endpoints, the same ones the native
  // app uses: /places/autocomplete for suggestions as you type,
  // /places/details for the one picked (which ends the billing session)
  // and /places/nearby for the category chips. The key stays on the server
  // and each rider's searches are rate limited there.
  let searchSessionToken;
  let searchDebounceTimer;
  let searchRequestToken = 0;
  let searchSurfaceEpoch = 0;
  let searchScreenPosition;
  let activePoiType;
  let nearbySearchResults = [];

  // Recent-place shortcuts (the usual map-app pattern: the empty search
  // screen shows where you've been, not a blank page) — kept client-side
  // only, newest first, deduped by placeId, capped so the list stays a
  // quick glance rather than a scrollable history.
  const RECENT_SEARCHES_KEY = 'riderComms.recentSearches';
  const RECENT_SEARCHES_MAX = 6;
  const recentSearchesStorageKey = () => session?.riderId ? `${RECENT_SEARCHES_KEY}:${session.riderId}` : null;

  function loadRecentSearches() {
    try {
      localStorage.removeItem(RECENT_SEARCHES_KEY);
      const key = recentSearchesStorageKey();
      if (!key) return [];
      const raw = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function saveRecentSearch(entry) {
    try {
      const key = recentSearchesStorageKey();
      if (!key) return;
      const existing = loadRecentSearches().filter((item) => item.placeId !== entry.placeId);
      localStorage.setItem(key, JSON.stringify([entry, ...existing].slice(0, RECENT_SEARCHES_MAX)));
    } catch {
      // Private-mode/quota storage failures just mean no recent list — not fatal.
    }
  }

  function clearRecentSearches() {
    try {
      const key = recentSearchesStorageKey();
      if (key) localStorage.removeItem(key);
      localStorage.removeItem(RECENT_SEARCHES_KEY);
    } catch { /* ignore */ }
    renderRecentOrHint();
  }

  // Home and Work: one tap away in the drawer, kept on this device for this
  // rider like recent searches (native: @rider-comms/saved-places).
  const SAVED_PLACES_KEY = 'riderComms.savedPlaces';
  const SAVED_PLACE_LABELS = { home: 'Home', work: 'Work' };
  const savedPlacesStorageKey = () => session?.riderId ? `${SAVED_PLACES_KEY}:${session.riderId}` : null;
  // The slot search is choosing a place for, if any.
  let savingPlaceSlot = null;
  // Search opened from Settings saves the place without touching the map,
  // then returns to that Settings page.
  let savingFromSettingsPage = null;

  function validSavedPlace(entry) {
    return entry && typeof entry.placeId === 'string' && typeof entry.name === 'string'
      && Number.isFinite(entry.lat) && Math.abs(entry.lat) <= 90 && Number.isFinite(entry.lng) && Math.abs(entry.lng) <= 180;
  }

  function loadSavedPlaces() {
    try {
      const key = savedPlacesStorageKey();
      const raw = key ? JSON.parse(localStorage.getItem(key) || '{}') : {};
      const saved = {};
      for (const slot of Object.keys(SAVED_PLACE_LABELS)) if (validSavedPlace(raw?.[slot])) saved[slot] = raw[slot];
      return saved;
    } catch {
      return {};
    }
  }

  function setSavedPlace(slot, entry) {
    try {
      const key = savedPlacesStorageKey();
      if (!key) return;
      const saved = loadSavedPlaces();
      if (entry) saved[slot] = { placeId: entry.placeId, name: entry.name, secondary: entry.secondary || '', lat: entry.lat, lng: entry.lng };
      else delete saved[slot];
      localStorage.setItem(key, JSON.stringify(saved));
    } catch { /* A full or blocked store just means the shortcut asks again. */ }
    renderSavedPlaceShortcuts();
    if (currentSettingsPage === 'mapNavigation') openSheet('mapNavigation');
  }

  let shortcutDistancesAt = 0;
  function renderSavedPlaceShortcuts() {
    const saved = loadSavedPlaces();
    $$('[data-saved-place]').forEach((button) => {
      const slot = button.dataset.savedPlace;
      const place = saved[slot];
      const label = SAVED_PLACE_LABELS[slot];
      // Like Google Maps: how far it is, or that it still needs setting.
      const here = latestDevicePosition?.coords;
      const distance = place && here ? formatNavDistance(metersBetween({ lat: here.latitude, lng: here.longitude }, { lat: place.lat, lng: place.lng })) : '';
      const detail = $('[data-shortcut-detail]', button);
      if (detail) detail.textContent = place ? distance || place.secondary || '' : `Set ${label.toLowerCase()}`;
      button.setAttribute('aria-label', place ? `${label}, ${place.name}${distance ? `, ${distance}` : ''}` : `Set ${label}`);
      button.title = place ? `Route to ${place.name}. Press and hold to change ${label}.` : `Choose your ${label.toLowerCase()} address`;
    });
  }

  function showSavedPlace(place) {
    panToPlace(place.lat, place.lng);
    setDestinationMarker(new google.maps.LatLng(place.lat, place.lng), place.name, place.secondary);
  }

  // Home and Work start the route straight away, like other map apps: in
  // Rider Comms, or handed to the rider's chosen navigation app.
  function routeToSavedPlace(place) {
    if (window.google?.maps) showSavedPlace(place);
    const provider = navigationProvider(state.navigationProvider);
    if (provider === 'in_app') {
      if (window.google?.maps) void startInAppNavigation(new google.maps.LatLng(place.lat, place.lng), place.name);
      // Without the map nothing can route in the app: say so rather than
      // leaving the tap without an answer.
      else showToast('The map is still loading. Try again in a moment.');
      return;
    }
    window.open(navigationHref(provider, place.lat, place.lng, place.name), '_blank', 'noopener');
  }

  function openSavedPlace(slot) {
    const place = loadSavedPlaces()[slot];
    if (place) routeToSavedPlace(place);
    else openSearchScreen({ saveAs: slot });
  }

  // Settings, Map & navigation: set, change or remove Home and Work.
  function editSavedPlaceFromSettings(slot) {
    const page = currentSettingsPage;
    closeSheet();
    openSearchScreen({ saveAs: slot, fromSettingsPage: page });
  }

  function editSavedPlace(slot) {
    const place = loadSavedPlaces()[slot];
    if (!place) { openSearchScreen({ saveAs: slot }); return; }
    const label = SAVED_PLACE_LABELS[slot];
    presentSheet(label, `<p class="caption saved-place-address"><strong>${escapeHtml(place.name)}</strong>${place.secondary ? `<br>${escapeHtml(place.secondary)}` : ''}</p>
      <button class="button secondary wide" type="button" id="savedPlaceChange">Change ${label}</button>
      <button class="button danger wide" type="button" id="savedPlaceRemove">Remove ${label}</button>`, () => {
      $('#savedPlaceChange').addEventListener('click', () => { closeSheet(); openSearchScreen({ saveAs: slot }); });
      $('#savedPlaceRemove').addEventListener('click', () => { setSavedPlace(slot, null); closeSheet(); showToast(`${label} removed.`); });
    });
  }

  // A place chosen while search is choosing Home or Work is saved there too.
  // Returns true when that is all it's for (search opened from Settings).
  function rememberChosenPlace(entry) {
    saveRecentSearch(entry);
    if (!savingPlaceSlot) return false;
    const label = SAVED_PLACE_LABELS[savingPlaceSlot];
    setSavedPlace(savingPlaceSlot, entry);
    savingPlaceSlot = null;
    if (savingFromSettingsPage) {
      showToast(`${label} saved.`);
      closeSearchScreen();
      return true;
    }
    showToast(`${label} saved. Tap it in Where to and the route starts.`);
    return false;
  }

  function openSearchScreen(options = {}) {
    if ($('#mapSearchSlot')?.classList.contains('offline') || syncMovementSafetyBanner()) return;
    searchSurfaceEpoch += 1;
    searchRequestToken += 1;
    savingPlaceSlot = SAVED_PLACE_LABELS[options.saveAs] ? options.saveAs : null;
    savingFromSettingsPage = savingPlaceSlot && typeof options.fromSettingsPage === 'string' ? options.fromSettingsPage : null;
    const current = savingPlaceSlot ? loadSavedPlaces()[savingPlaceSlot] : null;
    $('#searchSaveCurrent').hidden = !current;
    $('#searchSaveCurrentName').textContent = current ? `Now: ${current.name}` : '';
    const saveLabel = savingPlaceSlot ? SAVED_PLACE_LABELS[savingPlaceSlot] : '';
    $('#searchSaveBanner').hidden = !savingPlaceSlot;
    $('#searchSaveBanner').textContent = savingPlaceSlot ? `Choose your ${saveLabel}` : '';
    $('#poiChipRow').hidden = Boolean(savingPlaceSlot);
    $('#searchScreenInput').placeholder = savingPlaceSlot ? `Your ${saveLabel.toLowerCase()} address` : 'Where to?';
    $('#searchScreenInput').setAttribute('aria-label', savingPlaceSlot ? `Search for your ${saveLabel.toLowerCase()} address` : 'Where to?');
    clearPoiMarkers();
    pushOverlayGuard();
    $('#searchScreen').hidden = false;
    const input = $('#searchScreenInput');
    input.value = '';
    $('#searchScreenClear').hidden = true;
    activePoiType = undefined;
    nearbySearchResults = [];
    $$('.poi-chip').forEach((button) => {
      button.classList.remove('active');
      button.setAttribute('aria-pressed', 'false');
    });
    renderRecentOrHint();
    if (options.focus === false) $('#searchScreenBack').focus();
    else input.focus();
    searchScreenPosition = undefined;
    if (options.acquirePosition !== false) void acquireSearchPosition();
    $('#searchScreenVoice').hidden = !voiceSearchSupported();
  }

  // Voice search, like the mic in Google Maps and Waze: say where to and the
  // words land in the search box. The browser's own speech recognition; an
  // installed iPhone app has none that works, so the mic only shows where it
  // can listen (native: expo-speech-recognition).
  let voiceRecognition = null;

  function voiceSearchSupported() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    // Hidden while a voice room is connected: the room keeps the microphone
    // (native: voiceConnected).
    const inVoice = Boolean(voiceRoom) || proximityVoiceRooms.size > 0;
    return typeof Recognition === 'function' && window.navigator.standalone !== true && !inVoice;
  }

  function setVoiceListening(listening) {
    const button = $('#searchScreenVoice');
    button.setAttribute('aria-pressed', String(listening));
    button.setAttribute('aria-label', listening ? 'Stop listening' : 'Search by voice');
    $('#searchScreenInput').placeholder = listening ? 'Listening…' : (savingPlaceSlot ? `Your ${SAVED_PLACE_LABELS[savingPlaceSlot].toLowerCase()} address` : 'Where to?');
  }

  function stopVoiceSearch() {
    const recognition = voiceRecognition;
    voiceRecognition = null;
    if (recognition) {
      try { recognition.abort(); } catch { /* already stopped */ }
    }
    setVoiceListening(false);
  }

  function startVoiceSearch() {
    if (voiceRecognition) { stopVoiceSearch(); return; }
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (typeof Recognition !== 'function') return;
    const recognition = new Recognition();
    recognition.lang = navigator.language || 'en-GB';
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      if (voiceRecognition !== recognition) return;
      const words = Array.from(event.results || []).map((result) => result[0]?.transcript || '').join('').trim();
      if (!words) return;
      const input = $('#searchScreenInput');
      input.value = words;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    recognition.onerror = (event) => {
      if (voiceRecognition !== recognition) return;
      stopVoiceSearch();
      if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        showToast('Allow the microphone to search by voice');
      } else if (event?.error !== 'no-speech' && event?.error !== 'aborted') {
        showToast('Couldn’t hear that. Try again or type instead.');
      }
    };
    recognition.onend = () => {
      if (voiceRecognition === recognition) stopVoiceSearch();
    };
    voiceRecognition = recognition;
    setVoiceListening(true);
    try {
      recognition.start();
    } catch {
      stopVoiceSearch();
    }
  }

  function closeSearchScreen({ restoreSettings = true } = {}) {
    searchSurfaceEpoch += 1;
    savingPlaceSlot = null;
    const returnTo = savingFromSettingsPage;
    savingFromSettingsPage = null;
    if (returnTo && restoreSettings) queueMicrotask(() => openSheet(returnTo));
    searchRequestToken += 1;
    clearTimeout(searchDebounceTimer);
    stopVoiceSearch();
    $('#searchScreen').hidden = true;
    $('#searchScreenInput').blur();
  }

  function placeDistanceLabel(lat, lng) {
    if (!searchScreenPosition || typeof lat !== 'number' || typeof lng !== 'number') return '';
    return formatNavDistance(metersBetween(searchScreenPosition, { lat, lng }));
  }

  function renderRecentOrHint() {
    const recent = loadRecentSearches();
    const results = $('#searchScreenResults');
    if (!recent.length) {
      results.innerHTML = `
        <div class="search-empty-state">
          <span class="search-empty-icon"><svg><use href="#i-location"/></svg></span>
          <strong>Where do you want to go?</strong>
          <p>Search by place or address, or choose a nearby category above.</p>
        </div>`;
      return;
    }
    results.innerHTML = `
      <div class="search-results-heading"><div><strong>Recent</strong></div><button class="search-recent-clear" id="searchRecentClearBtn" type="button">Clear</button></div>
      ${recent.map((item, index) => `
        <button class="search-result-row" data-recent-index="${index}">
          <span class="place-badge place-badge-recent" aria-hidden="true"><svg><use href="#i-recent-fill"/></svg></span>
          <span class="search-result-copy">
            <strong>${escapeHtml(item.name)}</strong>
            <span>${escapeHtml(item.secondary || '')}</span>
          </span>
          <span class="search-result-trailing"><small>${escapeHtml(placeDistanceLabel(item.lat, item.lng))}</small><svg><use href="#i-chevron"/></svg></span>
        </button>`).join('')}`;
    $('#searchRecentClearBtn').addEventListener('click', clearRecentSearches);
    $$('.search-result-row[data-recent-index]', results).forEach((row) => {
      row.addEventListener('click', () => selectRecentSearch(recent[Number(row.dataset.recentIndex)]));
    });
  }

  function renderSearchLoading(title = 'Searching places', eyebrow = 'Search') {
    $('#searchScreenResults').innerHTML = `
      <div class="search-results-heading"><div><span>${escapeHtml(eyebrow)}</span><strong>${escapeHtml(title)}</strong></div></div>
      <div class="search-skeleton" aria-label="Searching">
        ${Array.from({ length: 4 }, () => '<div><i></i><span><b></b><small></small></span></div>').join('')}
      </div>`;
  }

  function renderSearchMessage(icon, title, copy, className = '') {
    $('#searchScreenResults').innerHTML = `
      <div class="search-empty-state ${className}">
        <span class="search-empty-icon"><svg><use href="#${icon}"/></svg></span>
        <strong>${escapeHtml(title)}</strong>
        <p>${escapeHtml(copy)}</p>
      </div>`;
  }

  function renderSearchLocationError(error, purpose = 'search nearby') {
    renderSearchMessage(
      'i-location',
      'Location needed',
      locationAccessMessage(error, purpose),
      'search-error-state'
    );
    const state = $('#searchScreenResults .search-empty-state');
    if (!state) return;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'button primary search-location-retry';
    retry.textContent = 'Try location again';
    retry.addEventListener('click', () => {
      if (activePoiType) void searchNearbyPois(activePoiType);
      else void acquireSearchPosition(true);
    });
    state.append(retry);
  }

  async function acquireSearchPosition(showLoading = false) {
    const origin = searchSurfaceEpoch;
    if (showLoading) renderSearchLoading('Finding your location', 'Nearby');
    try {
      const position = await currentPosition();
      if (origin !== searchSurfaceEpoch) return;
      searchScreenPosition = { lat: position.coords.latitude, lng: position.coords.longitude };
      if (!$('#searchScreenInput').value.trim() && !activePoiType) renderRecentOrHint();
    } catch (error) {
      if (origin === searchSurfaceEpoch && !$('#searchScreenInput').value.trim() && !activePoiType) {
        renderSearchLocationError(error, 'search nearby');
      }
    }
  }

  /** One Places billing session: suggestions as you type, then the pick
   * (native: newPlaceSearchSession in api/places.ts). */
  function newPlaceSearchSession() {
    let token = 'rc';
    for (let index = 0; index < 30; index += 1) token += Math.floor(Math.random() * 16).toString(16);
    return token;
  }

  /** Where suggestions are ranked from: the middle of the map. */
  function placeSearchCentre() {
    const centre = map?.getCenter?.();
    if (centre) return { lat: centre.lat(), lon: centre.lng() };
    if (searchScreenPosition) return { lat: searchScreenPosition.lat, lon: searchScreenPosition.lng };
    return null;
  }

  function placeSearchErrorCopy(error) {
    if (error?.status === 429) return 'You’ve searched a lot in a short time. Try again in a minute.';
    if (error?.status === 0) return 'Check your connection and try again.';
    return 'Search couldn’t be completed. Try again in a moment.';
  }

  function renderSearchResults(suggestions) {
    const results = $('#searchScreenResults');
    if (!suggestions.length) {
      renderSearchMessage('i-search', 'No matching places', 'Check the spelling or try a broader place name.', 'search-error-state');
      return;
    }
    results.innerHTML = `
      <div class="search-results-heading"><div><span>Suggestions</span><strong>Places and addresses</strong></div><small>${suggestions.length} results</small></div>
      ${suggestions.map((suggestion, index) => `
      <button class="search-result-row" data-place-id="${escapeHtml(suggestion.id)}" data-result-index="${index}">
        <span class="search-result-icon"><svg><use href="#i-location"/></svg></span>
        <span class="search-result-copy">
          <strong>${escapeHtml(suggestion.name)}</strong>
          <span>${escapeHtml(suggestion.address || '')}</span>
        </span>
        <span class="search-result-trailing">${Number.isFinite(suggestion.distanceMeters) ? `<small>${escapeHtml(formatNavDistance(suggestion.distanceMeters))}</small>` : ''}<svg><use href="#i-chevron"/></svg></span>
      </button>`).join('')}`;
    $$('.search-result-row', results).forEach((row) => row.addEventListener('click', () => void selectSearchResult(row.dataset.placeId)));
  }

  // Nearby discovery and recents share the same drawer. Only choosing a
  // category starts the existing search; expanding the drawer is local.
  function openDrawerCategory(type) {
    const chip = $$('.poi-chip').find((candidate) => candidate.dataset.poiType === type);
    if (!chip || syncMovementSafetyBanner()) return;
    openSearchScreen({ focus: false, acquirePosition: false });
    if (!$('#searchScreen').hidden) chip.click();
  }

  function renderDrawerRecent() {
    const list = $('#mapDrawerRecent');
    if (!list) return;
    if ($('#mapSearchSlot')?.classList.contains('offline')) {
      list.innerHTML = '<p class="map-drawer-empty">Search is unavailable right now.</p>';
      return;
    }
    const recent = loadRecentSearches();
    list.innerHTML = `
      <section class="map-drawer-discovery" aria-labelledby="mapDrawerDiscoveryTitle">
        <h2 id="mapDrawerDiscoveryTitle">Discover nearby</h2>
        <div class="map-discovery-grid">${DRAWER_DISCOVERY.map(([type, badge]) => {
          const category = POI_CATEGORIES[type];
          return `<button class="map-discovery-category" type="button" data-discover-poi="${type}">
            <span class="map-discovery-art" style="--discover-colour:var(--place-${badge},var(--accent-ink))" aria-hidden="true"><svg><use href="#${category.icon}"/></svg></span>
            <span>${category.label}</span>
          </button>`;
        }).join('')}</div>
      </section>
      ${recent.length ? '<div class="search-results-heading"><div><strong>Recent</strong></div></div>' : '<p class="map-drawer-empty">Places you search for show up here.</p>'}
      ${recent.map((item, index) => `
        <button class="search-result-row" type="button" data-drawer-recent="${index}">
          <span class="place-badge place-badge-recent" aria-hidden="true"><svg><use href="#i-recent-fill"/></svg></span>
          <span class="search-result-copy"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.secondary || '')}</span></span>
        </button>`).join('')}`;
    $$('[data-discover-poi]', list).forEach((tile) => tile.addEventListener('click', () => {
      openDrawerCategory(tile.dataset.discoverPoi);
    }));
    $$('[data-drawer-recent]', list).forEach((row) => row.addEventListener('click', () => {
      setMapDrawerOpen(false);
      selectRecentSearch(recent[Number(row.dataset.drawerRecent)]);
    }));
  }

  function setMapDrawerOpen(open) {
    const drawer = $('#mapDrawer');
    if (!drawer || (open && syncMovementSafetyBanner())) return;
    if (open && drawer.dataset.state !== 'open') pushOverlayGuard();
    drawer.dataset.state = open ? 'open' : 'peek';
    $('#mapDrawerRecent').hidden = !open;
    const handle = $('#mapDrawerHandle');
    handle.setAttribute('aria-expanded', String(open));
    handle.setAttribute('aria-label', open ? 'Hide recent places' : 'Show recent places');
    document.documentElement.classList.toggle('map-drawer-open', open);
    if (open) renderDrawerRecent();
  }

  const DRAWER_SETTLE_MS = 220;
  const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

  // The recent list's full height when open (it scrolls past its max-height).
  // Pulled up, the drawer rises to just below the rider's avatar: recent
  // places, then room for more below them (native: OPEN_TOP_CLEARANCE).
  const DRAWER_OPEN_GAP = 24;
  const DRAWER_MIN_OPEN = 240;
  // The drawer's bottom padding, which the open list runs on through (CSS
  // --map-drawer-flush): every list height set here adds it, every height read
  // drops it, so the drawer itself keeps the height these numbers describe.
  function drawerFlush() {
    const drawer = $('#mapDrawer');
    return drawer ? parseFloat(getComputedStyle(drawer).paddingBottom) || 0 : 0;
  }
  function drawerListVisibleHeight() {
    const list = $('#mapDrawerRecent');
    return list && !list.hidden ? Math.max(0, list.getBoundingClientRect().height - drawerFlush()) : 0;
  }
  function drawerListHeight() {
    const drawer = $('#mapDrawer');
    const list = $('#mapDrawerRecent');
    const avatar = $('.map-avatar-wrap')?.getBoundingClientRect();
    const clear = (avatar?.bottom || 0) + DRAWER_OPEN_GAP;
    // The drawer's top when resting: its bottom edge less everything but the list.
    const rest = drawer.getBoundingClientRect().bottom - (drawer.offsetHeight - (list.hidden ? 0 : list.offsetHeight - drawerFlush()));
    return Math.max(DRAWER_MIN_OPEN, Math.round(rest - clear));
  }
  function syncDrawerOpenHeight() {
    const drawer = $('#mapDrawer');
    if (!drawer || drawer.dataset.state !== 'peek') return;
    document.documentElement.style.setProperty('--map-drawer-list-open', `${drawerListHeight()}px`);
  }

  // Grows or shrinks the recent list from `from` px to open or closed, then
  // hands the final state to setMapDrawerOpen.
  let drawerSettleTimer;
  function settleMapDrawer(open, from) {
    const list = $('#mapDrawerRecent');
    if (!list) return;
    clearTimeout(drawerSettleTimer);
    if (syncMovementSafetyBanner()) open = false;
    if (open) setMapDrawerOpen(true);
    const clear = () => {
      list.style.height = '';
      list.style.overflow = '';
      list.style.transition = '';
    };
    if (prefersReducedMotion()) {
      clear();
      if (!open) setMapDrawerOpen(false);
      return;
    }
    list.hidden = false;
    const target = open ? drawerListHeight() : 0;
    const flush = drawerFlush();
    list.style.overflow = 'hidden';
    list.style.transition = 'none';
    list.style.height = `${from + flush}px`;
    void list.offsetHeight;
    list.style.transition = `height ${DRAWER_SETTLE_MS}ms cubic-bezier(.2,.8,.2,1)`;
    list.style.height = `${target + flush}px`;
    drawerSettleTimer = setTimeout(() => {
      clear();
      if (!open) setMapDrawerOpen(false);
    }, DRAWER_SETTLE_MS + 20);
  }

  function toggleMapDrawer(open) {
    settleMapDrawer(open, drawerListVisibleHeight());
  }

  // The drawer follows the finger: the recent list grows or shrinks with the
  // slide, then settles open or closed. A tap on the handle toggles it, and a
  // slide that starts on a button must not also press it.
  function initMapDrawer() {
    const drawer = $('#mapDrawer');
    if (!drawer) return;
    const list = $('#mapDrawerRecent');
    let drag = null;
    let dragged = false;
    // Follow the gesture on the window: a slide quickly leaves the drawer's
    // own edge, and capturing the pointer would steal plain taps from its
    // buttons.
    const onMove = (event) => {
      if (!drag || syncMovementSafetyBanner()) return;
      const dy = event.clientY - drag.startY;
      if (!dragged) {
        if (Math.abs(dy) <= 8) return;
        dragged = true;
        clearTimeout(drawerSettleTimer);
        // Opening: show the list now, at no height, so it can grow.
        if (!drag.wasOpen) setMapDrawerOpen(true);
        drag.full = drawerListHeight();
        list.style.overflow = 'hidden';
        list.style.transition = 'none';
      }
      const height = Math.max(0, Math.min(drag.full, drag.startHeight - dy));
      list.style.height = `${height + drawerFlush()}px`;
      drag.height = height;
    };
    const onEnd = (event) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      const current = drag;
      drag = null;
      // A slide's own click (if any) follows straight after; never let a
      // stale flag swallow a later, real tap.
      setTimeout(() => { dragged = false; }, 0);
      if (!current || !dragged) return;
      const dy = event.type === 'pointerup' ? event.clientY - current.startY : 0;
      // Open past a short pull up, or when mostly open and not pulled down.
      const open = current.wasOpen ? dy < 60 : dy < -30;
      // A light tick when the slide snaps the drawer to its other rest, like
      // the native app (where the browser supports it).
      if (open !== current.wasOpen) navigator.vibrate?.(8);
      settleMapDrawer(open, current.height ?? current.startHeight);
    };
    drawer.addEventListener('pointerdown', (event) => {
      if (event.target.closest('#mapDrawerRecent') || syncMovementSafetyBanner()) return;
      const wasOpen = drawer.dataset.state === 'open';
      drag = { startY: event.clientY, wasOpen, startHeight: wasOpen ? drawerListVisibleHeight() : 0 };
      dragged = false;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    });
    window.addEventListener('click', (event) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    }, true);
    $('#mapDrawerHandle').addEventListener('click', () => toggleMapDrawer(drawer.dataset.state !== 'open'));
    $$('[data-saved-place]', drawer).forEach((button) => {
      const slot = button.dataset.savedPlace;
      let holdTimer;
      let held = false;
      const cancelHold = () => clearTimeout(holdTimer);
      button.addEventListener('pointerdown', () => {
        held = false;
        cancelHold();
        holdTimer = setTimeout(() => { held = true; editSavedPlace(slot); }, 550);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((type) => button.addEventListener(type, cancelHold));
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        cancelHold();
        if (!held) { held = true; editSavedPlace(slot); }
      });
      button.addEventListener('click', () => {
        if (held) { held = false; return; }
        setMapDrawerOpen(false);
        openSavedPlace(slot);
      });
    });
    $('#searchSaveRemove').addEventListener('click', () => {
      const slot = savingPlaceSlot;
      if (!slot) return;
      setSavedPlace(slot, null);
      showToast(`${SAVED_PLACE_LABELS[slot]} removed.`);
      closeSearchScreen();
    });
    $('#drawerGroupRide').addEventListener('click', () => {
      if (syncMovementSafetyBanner()) return;
      setMapDrawerOpen(false);
      navigate('ride');
    });
    $('#drawerPetrol').addEventListener('click', () => {
      setMapDrawerOpen(false);
      openDrawerCategory('gas_station');
    });
    renderSavedPlaceShortcuts();
    drawer.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && drawer.dataset.state === 'open') {
        toggleMapDrawer(false);
        $('#mapDrawerHandle').focus();
      }
    });
    // Keep the floating controls exactly above the drawer's resting height.
    const peek = () => {
      if (drawer.dataset.state !== 'peek' || !drawer.offsetHeight) return;
      syncDrawerOpenHeight();
      const inset = parseFloat(getComputedStyle(drawer).paddingBottom) - 14;
      document.documentElement.style.setProperty('--map-drawer-peek', `${Math.round(drawer.offsetHeight - Math.max(0, inset))}px`);
    };
    if ('ResizeObserver' in window) new ResizeObserver(peek).observe(drawer);
    peek();
  }

  function selectRecentSearch(item) {
    if (!item) return;
    if (rememberChosenPlace(item)) return;
    panToPlace(item.lat, item.lng);
    // showDestinationCard/setDestinationMarker call location.lat()/.lng()
    // as methods (matching the real google.maps.LatLng that
    // selectSearchResult below gets from Places) -- a plain {lat,lng}
    // literal here would throw when a recent result is tapped.
    setDestinationMarker(new google.maps.LatLng(item.lat, item.lng), item.name, item.secondary);
    showToast(`Centred on ${item.name}`);
    closeSearchScreen();
  }

  function openNearbyPlace(place) {
    if (!place) return;
    const location = new google.maps.LatLng(place.location.lat, place.location.lng);
    clearPoiMarkers();
    panToPlace(place.location.lat, place.location.lng);
    setDestinationMarker(location, place.name);
    if (place.placeId && savingFromSettingsPage) {
      rememberChosenPlace({ placeId: place.placeId, name: place.name, secondary: place.address || '', lat: place.location.lat, lng: place.location.lng });
      return;
    }
    if (place.placeId) {
      rememberChosenPlace({
        placeId: place.placeId,
        name: place.name,
        secondary: place.address || '',
        lat: place.location.lat,
        lng: place.location.lng,
      });
    }
    closeSearchScreen();
  }

  async function selectSearchResult(placeId) {
    if ($('#searchScreen').hidden || syncMovementSafetyBanner()) return;
    const request = ++searchRequestToken;
    // The pick ends this billing session; the next search starts a new one.
    const sessionToken = searchSessionToken || newPlaceSearchSession();
    searchSessionToken = null;
    let place;
    try {
      ({ place } = await apiFetch('POST', '/places/details', { placeId, sessionToken }));
    } catch {
      place = null;
    }
    if (request !== searchRequestToken || $('#searchScreen').hidden || syncMovementSafetyBanner()) return;
    if (!place || !Number.isFinite(place.lat) || !Number.isFinite(place.lon)) {
      showToast('Couldn’t open that place. Try again.');
      return;
    }
    const lat = place.lat;
    const lng = place.lon;
    if (savingFromSettingsPage) {
      rememberChosenPlace({ placeId, name: place.name || 'Selected place', secondary: place.address || '', lat, lng });
      return;
    }
    panToPlace(lat, lng);
    setDestinationMarker(new google.maps.LatLng(lat, lng), place.name, place.address);
    showToast(place.name ? `Centred on ${place.name}` : 'Centred on selected place.');
    rememberChosenPlace({ placeId, name: place.name || 'Selected place', secondary: place.address || '', lat, lng });
    closeSearchScreen();
  }

  async function searchPlaces(query) {
    // The backend takes 2 to 200 characters (native: isSearchQueryValid).
    if (query.length < 2) {
      renderRecentOrHint();
      return;
    }
    const near = placeSearchCentre();
    if (!near) {
      renderSearchMessage('i-search', 'Search is unavailable', 'The map is still loading. Try again in a moment.', 'search-error-state');
      return;
    }
    renderSearchLoading();
    const requestToken = ++searchRequestToken;
    if (!searchSessionToken) searchSessionToken = newPlaceSearchSession();
    try {
      const { suggestions } = await apiFetch('POST', '/places/autocomplete', { input: query.slice(0, 200), near, sessionToken: searchSessionToken });
      if (requestToken !== searchRequestToken) return; // a newer keystroke's request already landed
      renderSearchResults(Array.isArray(suggestions) ? suggestions : []);
    } catch (error) {
      if (requestToken !== searchRequestToken) return;
      renderSearchMessage('i-search', 'Search is unavailable', placeSearchErrorCopy(error), 'search-error-state');
    }
  }

  function initPlaceSearch() {
    $('#mapSearchSlot').addEventListener('click', openSearchScreen);
    $('#searchScreenBack').addEventListener('click', closeSearchScreen);
    $('#searchScreenVoice').addEventListener('click', startVoiceSearch);
    $('#searchScreenInput').addEventListener('input', (event) => {
      const query = event.target.value.trim();
      $('#searchScreenClear').hidden = !query;
      searchRequestToken += 1;
      activePoiType = undefined;
      $$('.poi-chip').forEach((button) => {
        button.classList.remove('active');
        button.setAttribute('aria-pressed', 'false');
      });
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => searchPlaces(query), 220);
    });
    $('#searchScreenInput').addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { closeSearchScreen(); return; }
      if (event.key === 'Enter') { event.preventDefault(); $('.search-result-row', $('#searchScreenResults'))?.click(); }
    });
    $('#searchScreenClear').addEventListener('click', () => {
      const input = $('#searchScreenInput');
      input.value = '';
      $('#searchScreenClear').hidden = true;
      clearTimeout(searchDebounceTimer);
      activePoiType = undefined;
      $$('.poi-chip').forEach((button) => {
        button.classList.remove('active');
        button.setAttribute('aria-pressed', 'false');
      });
      renderRecentOrHint();
      input.focus();
    });
    initPoiChips();
  }

  const POI_CATEGORIES = {
    // types: the Places API (New) types each chip asks for (native: CATEGORIES in PlaceSearchBar).
    gas_station: { label: 'Petrol', plural: 'petrol stations', icon: 'i-fuel', types: ['gas_station'] },
    parking: { label: 'Parking', plural: 'parking places', icon: 'i-parking', types: ['parking'] },
    restaurant: { label: 'Restaurants', plural: 'restaurants', icon: 'i-food', types: ['restaurant'] },
    cafe: { label: 'Coffee', plural: 'coffee shops', icon: 'i-coffee', types: ['cafe', 'coffee_shop'] },
    car_repair: { label: 'Repair', plural: 'repair shops', icon: 'i-wrench', types: ['car_repair'] },
    // Google has no place type for these, so they search by name and are
    // sorted by distance here, over a wider area (native: the same CATEGORIES).
    moto_parking: { label: 'Bike parking', plural: 'motorcycle parking places', icon: 'i-motorbike', query: 'motorcycle parking' },
    moto_shop: { label: 'Bike shops', plural: 'motorcycle shops', icon: 'i-motorbike', query: 'motorcycle shop' },
    ev_charging: { label: 'EV charging', plural: 'charging points', icon: 'i-ev', types: ['electric_vehicle_charging_station'] },
  };
  // Match the native Discover order and use the same place badge palette.
  const DRAWER_DISCOVERY = [
    ['gas_station', 'fuel'], ['parking', 'parking'], ['cafe', 'coffee'], ['restaurant', 'food'],
    ['ev_charging', 'ev'], ['car_repair', 'repair'], ['moto_parking', 'moto'], ['moto_shop', 'moto'],
  ];
  const POI_RADIUS_M = 5000;
  const POI_QUERY_RADIUS_M = 15000;
  let poiMarkers = [];

  function clearPoiMarkers() {
    poiMarkers.forEach((marker) => marker.setMap(null));
    poiMarkers = [];
  }

  // Nearby Search is one of the pricier Places SKUs, and a rider commonly
  // re-taps the same chip within a few minutes without having moved far
  // (toggling it off/on, or re-checking after glancing at the map) — none
  // of that needs a fresh billed request. Cache results per category,
  // keyed to a coarse (~110m) position bucket so ordinary GPS jitter
  // still lands on the same entry, and expire them after a few minutes
  // since a rider actually riding toward a new area should get a fresh
  // lookup, not a stale one. Deliberately in-memory/per-session only —
  // never persisted — since Places' terms don't allow caching results
  // beyond the session that fetched them.
  const POI_CACHE_TTL_MS = 3 * 60 * 1000;
  const POI_CACHE_MAX_ENTRIES = 30;
  const poiResultCache = new Map();

  function poiCacheKey(type, lat, lng) {
    return `${type}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
  }

  function renderNearbyResults(type, places) {
    const category = POI_CATEGORIES[type];
    const results = $('#searchScreenResults');
    if (!places.length) {
      renderSearchMessage(category.icon, `No ${category.plural} nearby`, 'Try another category or search by name.');
      return;
    }
    nearbySearchResults = places;
    results.innerHTML = `
      <div class="search-results-heading"><div><span>Nearby</span><strong>${escapeHtml(category.label)}</strong></div><small>${places.length} closest</small></div>
      ${places.map((place, index) => `<button class="search-result-row nearby-result-row" data-nearby-index="${index}">
          <span class="search-result-icon category-icon"><svg><use href="#${category.icon}"/></svg></span>
          <span class="search-result-copy">
            <strong>${escapeHtml(place.name)}</strong>
            <span>${escapeHtml(place.address || 'Address unavailable')}</span>
          </span>
          <span class="search-result-trailing"><small>${escapeHtml(place.distanceLabel)}</small><svg><use href="#i-chevron"/></svg></span>
        </button>`).join('')}`;
    $$('.nearby-result-row', results).forEach((row) => {
      row.addEventListener('click', () => openNearbyPlace(nearbySearchResults[Number(row.dataset.nearbyIndex)]));
    });
  }

  /**
   * "Petrol"/"Bike parking"/"Parking"/"Food"/"Coffee"/"Repair" chips below the search bar
   * — real POI lookup via the backend's /places/nearby (Places API (New)
   * Nearby Search, nearest first within 5 km). Free-text search alone
   * technically could already find e.g. "petrol station near me", but a
   * rider glancing at their phone mid-ride shouldn't have to type — one
   * tap for the categories that actually matter on a ride.
   */
  async function searchNearbyPois(type) {
    if (!map) return;
    const category = POI_CATEGORIES[type];
    const requestToken = ++searchRequestToken;
    renderSearchLoading(`Finding ${category.plural}`, 'Nearby');
    let lat, lng;
    try {
      const position = await currentPosition();
      lat = position.coords.latitude;
      lng = position.coords.longitude;
    } catch (error) {
      if (requestToken !== searchRequestToken || activePoiType !== type) return;
      renderSearchLocationError(error, `find ${category.plural} nearby`);
      return;
    }
    if (requestToken !== searchRequestToken || activePoiType !== type) return;
    searchScreenPosition = { lat, lng };
    const cacheKey = poiCacheKey(type, lat, lng);
    const cached = poiResultCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < POI_CACHE_TTL_MS) {
      renderNearbyResults(type, cached.places);
      return;
    }
    let found;
    try {
      ({ places: found } = category.query
        ? await apiFetch('POST', '/places/search', { query: category.query, near: { lat, lon: lng } })
        : await apiFetch('POST', '/places/nearby', { includedTypes: category.types, near: { lat, lon: lng } }));
    } catch (error) {
      if (requestToken !== searchRequestToken || activePoiType !== type) return;
      renderSearchMessage(category.icon, 'Nearby search is unavailable', placeSearchErrorCopy(error), 'search-error-state');
      return;
    }
    if (requestToken !== searchRequestToken || activePoiType !== type) return;
    const places = (Array.isArray(found) ? found : [])
      .filter((place) => Number.isFinite(place?.lat) && Number.isFinite(place?.lon))
      .map((place) => {
        const point = { lat: place.lat, lng: place.lon };
        const distance = metersBetween({ lat, lng }, point);
        return {
          placeId: place.id,
          location: point,
          name: place.name || category.label,
          address: place.address || '',
          distance,
          distanceLabel: formatNavDistance(distance),
        };
      })
      .filter((place) => place.distance <= (category.query ? POI_QUERY_RADIUS_M : POI_RADIUS_M))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 8);
    if (poiResultCache.size >= POI_CACHE_MAX_ENTRIES) {
      poiResultCache.delete(poiResultCache.keys().next().value);
    }
    poiResultCache.set(cacheKey, { timestamp: Date.now(), places });
    renderNearbyResults(type, places);
  }

  function initPoiChips() {
    $$('.poi-chip').forEach((button) => button.addEventListener('click', () => {
      const type = button.dataset.poiType;
      const wasActive = button.classList.contains('active');
      $$('.poi-chip').forEach((b) => b.classList.remove('active'));
      $$('.poi-chip').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      searchRequestToken += 1;
      if (wasActive) {
        activePoiType = undefined;
        renderRecentOrHint();
        return;
      }
      activePoiType = type;
      button.classList.add('active');
      button.setAttribute('aria-pressed', 'true');
      $('#searchScreenInput').value = '';
      $('#searchScreenClear').hidden = true;
      void searchNearbyPois(type);
    }));
    initPoiChipScrollFade();
  }

  /**
   * The chip row overflows on purpose (five chips don't fit on a phone
   * width) — but a row that just gets clipped at the screen edge with no
   * signal reads as broken, not scrollable. This toggles a CSS mask-image
   * fade on whichever edge still has more chips to reveal (both edges
   * once scrolled partway, right-only at the start, left-only at the end,
   * and no fade at all if the row happens to fit without scrolling, e.g.
   * a wide viewport) so a partially-visible chip reads as "swipe for
   * more" the way map apps' own category rows do.
   */
  function initPoiChipScrollFade() {
    const row = $('#poiChipRow');
    if (!row) return;
    const update = () => {
      const max = row.scrollWidth - row.clientWidth;
      if (max <= 1) {
        row.classList.remove('scrolled', 'at-end');
        row.classList.add('no-scroll');
        return;
      }
      row.classList.remove('no-scroll');
      row.classList.toggle('scrolled', row.scrollLeft > 4);
      row.classList.toggle('at-end', row.scrollLeft >= max - 4);
    };
    row.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
  }

  /**
   * Build the external-navigation URL for the rider's selected provider.
   * Rider Comms itself owns the in-app turn-by-turn path; this helper is
   * only for Google Maps, Waze and Apple Maps handoff when the rider has
   * selected an external provider in Settings.
   */
  function navigationHref(provider, lat, lng, label) {
    const coordinate = `${lat},${lng}`;
    if (provider === 'google_maps') {
      const params = new URLSearchParams({ api: '1', destination: coordinate, travelmode: 'driving' });
      return `https://www.google.com/maps/dir/?${params}`;
    }
    if (provider === 'waze') {
      const params = new URLSearchParams({ ll: coordinate, navigate: 'yes' });
      return `https://www.waze.com/ul?${params}`;
    }
    if (provider === 'apple_maps') {
      const params = new URLSearchParams({ daddr: coordinate, q: label || coordinate, dirflg: 'd' });
      return `https://maps.apple.com/?${params}`;
    }
    return null;
  }

  // The ride host's "Regroup here" / "Clear regroup point" (09-rides.js).
  function regroupAction(lat, lng) {
    if (!state.activeRide?.isHost) return '';
    const atRegroup = isRegroupSpot(state.activeRide.regroup, { lat, lng });
    return atRegroup
      ? '<button type="button" class="destination-secondary-action" data-regroup-action="clear" aria-label="Clear the regroup point"><svg aria-hidden="true"><use href="#i-close"/></svg><span>Clear regroup point</span></button>'
      : '<button type="button" class="destination-secondary-action" data-regroup-action="set"><svg aria-hidden="true"><use href="#i-flag"/></svg><span>Regroup here</span></button>';
  }

  function hideDestinationCard() {
    const card = $('#destinationCard');
    card.hidden = true;
    delete card.dataset.arrival;
    card.removeAttribute('role');
  }

  function showDestinationCard(location, label, address) {
    $('#riderCard').hidden = true;
    $('#hazardCard').hidden = true;
    const lat = location.lat();
    const lng = location.lng();
    const card = $('#destinationCard');
    delete card.dataset.arrival;
    card.removeAttribute('role');
    const secondary = address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const provider = navigationProvider(state.navigationProvider);
    const providerInfo = NAVIGATION_PROVIDERS[provider];
    const providerCaption = provider === 'in_app' ? 'In Rider Comms' : `Open in ${providerInfo.label}`;
    const action = provider === 'in_app'
      ? `<button class="destination-primary-action" data-start-in-app-navigation aria-label="Start route in Rider Comms"><svg><use href="#i-nav-arrow"/></svg><span><strong>Start route</strong><small>In Rider Comms</small></span></button>`
      : `<a class="destination-primary-action" href="${navigationHref(provider, lat, lng, label)}" target="_blank" rel="noopener noreferrer" aria-label="Start route in ${escapeHtml(providerInfo.label)}"><svg><use href="#i-nav-arrow"/></svg><span><strong>Start route</strong><small>${escapeHtml(providerCaption)}</small></span></a>`;
    card.innerHTML = `<div class="destination-card-head"><span class="destination-card-icon" aria-hidden="true"><svg><use href="#${isRegroupSpot(state.activeRide?.regroup, { lat, lng }) ? 'i-flag' : 'i-location'}"/></svg></span><div class="rider-card-copy"><strong>${escapeHtml(label || 'Selected place')}</strong><span>${escapeHtml(secondary)}</span></div><button class="destination-card-dismiss" aria-label="Dismiss destination" data-dismiss-destination>×</button></div><div class="destination-card-eta" data-destination-eta><svg aria-hidden="true"><use href="#i-route"/></svg><span>Calculating route…</span></div><div class="destination-card-actions">${action}${regroupAction(lat, lng)}</div>`;
    card.hidden = false;
    $('[data-regroup-action]', card)?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const clear = button.dataset.regroupAction === 'clear';
      button.disabled = true;
      $('.destination-action-error', card)?.remove();
      const saved = await setRegroupPoint(clear ? null : { lat, lon: lng, label: label || '' });
      if (!saved) {
        button.disabled = false;
        const message = document.createElement('p');
        message.className = 'destination-action-error';
        message.setAttribute('role', 'status');
        message.textContent = 'Couldn’t reach Rider Comms. Check your connection and try again.';
        button.after(message);
        return;
      }
      showDestinationCard(location, label, address);
    });
    $('[data-start-in-app-navigation]', card)?.addEventListener('click', async (event) => {
      // Finding the rider and asking Google takes a moment: say so, and
      // don't ask twice (native: "Starting route to …").
      const button = event.currentTarget;
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.setAttribute('aria-label', `Starting route to ${label || 'selected place'}`);
      const caption = $('small', button);
      const before = caption?.textContent;
      if (caption) caption.textContent = 'Planning route…';
      try {
        await startInAppNavigation(location, label);
      } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        button.setAttribute('aria-label', 'Start route in Rider Comms');
        if (caption) caption.textContent = before;
      }
    });
    $('[data-dismiss-destination]', card).addEventListener('click', () => {
      hideDestinationCard();
      destinationMarker?.setMap(null);
      destinationMarker = undefined;
    });
    void updateDestinationEta(location);
  }

  // A rider picking a destination could not previously tell how far or how
  // long the drive was until after committing to "Start route" -- fetch a
  // quick driving-time estimate for the card itself so that decision can be
  // made up front, same as other map apps' own place cards. Guarded
  // by a token since the card's destination can change (or be dismissed)
  // while this request is still in flight.
  let destinationEtaToken = 0;
  async function updateDestinationEta(location) {
    const token = ++destinationEtaToken;
    let position;
    try {
      position = await currentPosition();
    } catch {
      if (token === destinationEtaToken) $('#destinationCard [data-destination-eta]')?.setAttribute('hidden', '');
      return;
    }
    if (token !== destinationEtaToken) return;
    if (typeof google?.maps?.DirectionsService !== 'function') {
      $('#destinationCard [data-destination-eta]')?.setAttribute('hidden', '');
      return;
    }
    const origin = { lat: position.coords.latitude, lng: position.coords.longitude };
    const destination = { lat: location.lat(), lng: location.lng() };
    getDirectionsService().route(
      navigationRouteRequest(origin, destination),
      (result, status) => {
        if (token !== destinationEtaToken) return;
        const etaEl = $('#destinationCard [data-destination-eta]');
        if (!etaEl) return;
        const leg = status === 'OK' ? result?.routes[0]?.legs[0] : null;
        if (!leg) { etaEl.setAttribute('hidden', ''); return; }
        etaEl.querySelector('span').textContent = `${formatNavDistance(leg.distance.value)} · ${formatNavDuration(leg.duration.value)}`;
        etaEl.removeAttribute('hidden');
      }
    );
  }

  function setDestinationMarker(location, label, address) {
    destinationMarker?.setMap(null);
    destinationMarker = trackMapOverlay(new google.maps.Marker({
      map,
      position: location,
      title: label || 'Selected place',
      icon: pinIcon('#2fa8d3'),
      animation: google.maps.Animation.DROP,
      zIndex: 9,
    }));
    destinationMarker.addListener('click', () => showDestinationCard(location, label, address));
    showDestinationCard(location, label, address);
  }

  // Press and hold the map (or right-click it) to drop a pin there and get
  // directions, like other map apps. It needs no place search, so it works
  // when search is down. Never while riding or navigating (native:
  // MapScreen onLongPress).
  const DROP_PIN_HOLD_MS = 500;
  const DROP_PIN_SLOP_PX = 10;
  let lastPinDropAt = 0;
  function dropPinAllowed() {
    return !navSteps.length
      && !window.RiderMovementSafety?.isLockedForSafety?.(movementState)
      && !$('#app')?.classList.contains('nav-mode');
  }
  function dropPin(latLng) {
    if (!latLng || typeof latLng.lat !== 'function' || !dropPinAllowed()) return;
    // A long press on Android also fires contextmenu: one pin, not two.
    const now = Date.now();
    if (now - lastPinDropAt < 800) return;
    lastPinDropAt = now;
    haptic('select');
    setDestinationMarker(latLng, 'Dropped pin');
  }
  function wireDropPin(createdMap, element) {
    createdMap.addListener?.('contextmenu', (event) => dropPin(event?.latLng));
    let timer = null;
    let start = null;
    const cancel = () => { clearTimeout(timer); timer = null; };
    element.addEventListener('touchstart', (event) => {
      cancel();
      if (event.touches.length !== 1) return;
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      // Borrow the map's projection now, so it is ready when the hold ends.
      navigationCameraProjection();
      timer = setTimeout(() => {
        timer = null;
        const rect = element.getBoundingClientRect();
        const point = new google.maps.Point(start.x - rect.left, start.y - rect.top);
        dropPin(navigationCameraProjection()?.fromContainerPixelToLatLng?.(point));
      }, DROP_PIN_HOLD_MS);
    }, { passive: true });
    element.addEventListener('touchmove', (event) => {
      const touch = event.touches[0];
      if (!start || !touch || event.touches.length > 1
        || Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > DROP_PIN_SLOP_PX) cancel();
    }, { passive: true });
    element.addEventListener('touchend', cancel, { passive: true });
    element.addEventListener('touchcancel', cancel, { passive: true });
  }

  // Rider Comms guidance is opt-in through Settings. It remains a development
  // navigation surface until physical-route, backgrounding and reroute tuning
  // are validated, while riders can always choose an external provider.
  let directionsService;
  let directionsRenderer;
  // DirectionsRenderer draws only a single flat polyline -- against some
  // basemap colours (especially water/park tints near its own blue) that
  // reads as barely-there. Real nav apps give the route line a darker
  // outline so it stays legible over anything underneath; suppress the
  // renderer's own line (see getDirectionsRenderer) and draw that
  // outline+inner pair ourselves instead, same two colours/widths the
  // native app already uses.
  let navRouteOutline;
  let navRouteLine;
  // The white turn arrow at the next maneuver (shared navigationManeuverArrow).
  let navArrowOutline;
  let navArrowLine;
  let navArrowKey = null;
  let navSteps = [];
  let navStepIndex = 0;
  let navWatchId;
  let navDestination = null; // { lat, lng, label }
  let navLastAnnouncedStep = -1;
  let navPromptTargetIndex = -1;
  let navPromptStage = 0;
  let navLastNowPromptStep = -1;
  let navOffRouteSince = null;
  let navRerouting = false;
  let navFollowing = true;
  let navMuted = false;
  let navCurrentPosition = null;
  let navCurrentAccuracyMeters = null;
  let navCurrentSpeedMps = null;
  let navCameraHeading = null;
  // Map-matched, predicted puck (docs/navigation-puck.js): the route as one
  // measured path, and how far along it the last fix matched.
  const navigationPuck = globalThis.RiderNavigationPuck;
  let navPuckPath = null;
  let navPuckAlongMeters = null;
  // How far along the route the drawn line last started (it drops what's ridden).
  let navRouteLineFromMeters = null;
  let navPuckPlaced = false;
  // The rider's direction of travel at the last fix, for the puck's cone.
  let navPuckTravelHeading = null;
  // Time and distance since the route started (reroutes included), for the
  // arrival card (shared startNavigationTrip / recordNavigationTripFix).
  let navTrip = null;
  // The puck and camera glide to where the rider will be when the next fix
  // is due (fixes arrive about once a second), so motion never stops.
  const NAV_PUCK_GLIDE_MS = 1000;
  let navCameraAnimationFrame;
  let navCameraAnimationToken = 0;
  // Learned per device: how far the map's real perspective is from the
  // shared camera model. See measureNavigationCameraFit.
  let navCameraCorrection = 1;
  let navCameraFitTimer;
  let navCameraProjectionOverlay = null;
  let navGpsWatchdog;
  let navLastFixAt = 0;
  let navGpsIssue = null;
  let navStatusNotice = null;

  const NAV_STEP_ARRIVAL_RADIUS_M = 30;
  const NAV_GPS_STALE_MS = 12_000;
  const NAV_GPS_CHECK_MS = 2_000;
  const NAV_GPS_STALE_NOTICE = 'GPS signal lost. Keep following the route with caution.';
  const NAV_GPS_UNAVAILABLE_NOTICE = 'Live GPS tracking is unavailable. Keep following the route with caution.';
  const NAV_GPS_PERMISSION_NOTICE = 'Location access was removed. Navigation is paused until location access is restored.';

  /** Plain equirectangular-projection distance — accurate enough over the
   * short (metres-to-low-kilometres) spans between a rider's real position
   * and a route step's endpoints/segment; no need for full geodesic math
   * at this scale, and no extra Maps `geometry` library to load for it. */
  function bearingDegrees(from, to) {
    const toRad = (value) => (value * Math.PI) / 180;
    const toDeg = (value) => (value * 180) / Math.PI;
    const lat1 = toRad(from.lat);
    const lat2 = toRad(to.lat);
    const deltaLon = toRad(to.lng - from.lng);
    const y = Math.sin(deltaLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLon);
    return (toDeg(Math.atan2(y, x)) + 360) % 360;
  }

  // The camera maths is shared with the native app through
  // navigation-camera.js (a port of shared/src/navigationCamera.ts).
  const navigationCamera = globalThis.RiderNavigationCamera;

  /** How much of the map the navigation banner and the bottom stack cover. */
  function navigationViewportOcclusion() {
    const mapElement = $('#googleMap');
    if (!mapElement) return null;
    const mapRect = mapElement.getBoundingClientRect();
    if (mapRect.height <= 0) return null;
    const visibleRect = (element) => (element && !element.hidden ? element.getBoundingClientRect() : null);
    const bannerRect = visibleRect($('#navBanner'));
    // The mute/overview dock floats above the summary at the right edge.
    // The rider is centred left-to-right, so the dock never covers them and
    // only the summary's top edge bounds the clear map.
    const summaryRect = visibleRect($('#navSummary'));
    return {
      width: mapRect.width,
      height: mapRect.height,
      top: bannerRect ? Math.max(0, bannerRect.bottom - mapRect.top) : 0,
      bottom: summaryRect?.height ? Math.max(0, mapRect.bottom - summaryRect.top) : 0,
    };
  }

  function combineNavigationCameraPaths(...paths) {
    const combined = [];
    paths.forEach((path) => {
      if (!Array.isArray(path)) return;
      path.forEach((coordinate) => {
        const previous = combined[combined.length - 1];
        if (
          previous
          && Math.abs(previous.lat - coordinate.lat) < 1e-7
          && Math.abs(previous.lng - coordinate.lng) < 1e-7
        ) return;
        combined.push(coordinate);
      });
    });
    return combined;
  }

  function metersBetween(a, b) {
    const R = 6_371_000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLng = toRad(b.lng - a.lng);
    const sinDLat = Math.sin(dLat / 2);
    const sinDLng = Math.sin(dLng / 2);
    const h = sinDLat * sinDLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinDLng * sinDLng;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  /** Local short-span projection used for route matching. Returning the
   * projection ratio as well as the cross-track distance lets navigation
   * calculate remaining distance along a curved step instead of measuring a
   * straight line to the next junction. */
  function projectToSegment(point, segStart, segEnd) {
    const metersPerDegLat = 111_320;
    const metersPerDegLng = 111_320 * Math.cos((point.lat * Math.PI) / 180);
    const toXY = (p) => ({ x: (p.lng - segStart.lng) * metersPerDegLng, y: (p.lat - segStart.lat) * metersPerDegLat });
    const p = toXY(point);
    const b = toXY(segEnd);
    const lengthSq = b.x * b.x + b.y * b.y;
    const ratio = lengthSq > 0 ? Math.max(0, Math.min(1, (p.x * b.x + p.y * b.y) / lengthSq)) : 0;
    const closest = { x: ratio * b.x, y: ratio * b.y };
    return { distanceMeters: Math.hypot(p.x - closest.x, p.y - closest.y), ratio };
  }

  function navigationStepPath(step) {
    const rawPath = Array.isArray(step?.path)
      ? step.path
      : typeof step?.path?.getArray === 'function'
        ? step.path.getArray()
        : [];
    const coordinates = rawPath.map((point) => ({
      lat: typeof point?.lat === 'function' ? point.lat() : point?.lat,
      lng: typeof point?.lng === 'function' ? point.lng() : point?.lng,
    })).filter((point) => Number.isFinite(point.lat) && Number.isFinite(point.lng));
    if (coordinates.length >= 2) return coordinates;
    return [
      { lat: step.start_location.lat(), lng: step.start_location.lng() },
      { lat: step.end_location.lat(), lng: step.end_location.lng() },
    ];
  }

  function distanceToPathMeters(point, path) {
    if (!path.length) return Number.POSITIVE_INFINITY;
    if (path.length === 1) return metersBetween(point, path[0]);
    let nearest = Number.POSITIVE_INFINITY;
    for (let index = 0; index < path.length - 1; index += 1) {
      nearest = Math.min(nearest, projectToSegment(point, path[index], path[index + 1]).distanceMeters);
    }
    return nearest;
  }

  function remainingDistanceOnPathMeters(point, path) {
    if (!path.length) return 0;
    if (path.length === 1) return metersBetween(point, path[0]);

    let nearestIndex = 0;
    let nearestProjection = projectToSegment(point, path[0], path[1]);
    for (let index = 1; index < path.length - 1; index += 1) {
      const projection = projectToSegment(point, path[index], path[index + 1]);
      if (projection.distanceMeters < nearestProjection.distanceMeters) {
        nearestIndex = index;
        nearestProjection = projection;
      }
    }

    let remaining = metersBetween(path[nearestIndex], path[nearestIndex + 1]) * (1 - nearestProjection.ratio);
    for (let index = nearestIndex + 1; index < path.length - 1; index += 1) {
      remaining += metersBetween(path[index], path[index + 1]);
    }
    return remaining;
  }


  function lookAheadCoordinateOnPath(point, path, lookAheadMeters = 120) {
    if (!path.length) return point;
    if (path.length === 1) return path[0];

    let nearestIndex = 0;
    let nearestProjection = projectToSegment(point, path[0], path[1]);
    for (let index = 1; index < path.length - 1; index += 1) {
      const projection = projectToSegment(point, path[index], path[index + 1]);
      if (projection.distanceMeters < nearestProjection.distanceMeters) {
        nearestIndex = index;
        nearestProjection = projection;
      }
    }

    let remainingLookAhead = Math.max(0, lookAheadMeters);
    let segmentIndex = nearestIndex;
    let startRatio = nearestProjection.ratio;

    while (segmentIndex < path.length - 1) {
      const start = path[segmentIndex];
      const end = path[segmentIndex + 1];
      const segmentLength = metersBetween(start, end);
      const available = segmentLength * (1 - startRatio);
      if (segmentLength <= 0) {
        segmentIndex += 1;
        startRatio = 0;
        continue;
      }
      if (remainingLookAhead <= available) {
        const ratio = Math.max(0, Math.min(1, startRatio + remainingLookAhead / segmentLength));
        return {
          lat: start.lat + (end.lat - start.lat) * ratio,
          lng: start.lng + (end.lng - start.lng) * ratio,
        };
      }
      remainingLookAhead -= available;
      segmentIndex += 1;
      startRatio = 0;
    }

    return path[path.length - 1];
  }

  const NAVIGATION_HTML_ENTITIES = Object.freeze({
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&nbsp;': ' ',
  });

  // Google's Directions instruction can put secondary guidance in a child
  // div. Convert that markup boundary to punctuation, strip all remaining
  // tags as text and decode only the small entity set the provider uses.
  // Do not hand provider HTML to the browser's HTML parser: the route string
  // is external data and navigation only needs its text content.
  function stripHtml(html) {
    return navigationGuidance.normalizeNavigationInstructionText(
      String(html || '')
        .replace(/<div[^>]*>/gi, '. ')
        .replace(/<\/div>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => NAVIGATION_HTML_ENTITIES[entity] ?? entity)
        .replace(/\s+([,.])/g, '$1')
    );
  }

  const navigationGuidance = globalThis.RiderNavigationGuidance;
  if (!navigationGuidance) throw new Error('Navigation guidance runtime is unavailable');

  // Keep the app-level adapters tiny: the shared browser runtime owns all
  // user-facing formatting and prompt-stage decisions, while state.unit
  // remains the account-scoped preference already used throughout the PWA.
  function navGlanceAction(maneuver) {
    return navigationGuidance.navigationManeuverAction(maneuver);
  }

  /** Best-effort voice guidance — SpeechSynthesis isn't universally
   * available/enabled (older browsers, some in-app webviews), so a
   * missing/failing voice never blocks the real navigation logic, only
   * the audio announcement of it. */
  function speak(text) {
    try {
      if (navMuted || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    } catch { /* voice guidance is a nice-to-have, never blocks navigation */ }
  }

  function formatNavDistance(meters) {
    return navigationGuidance.formatNavigationDistance(meters, state.unit);
  }


  function navigationPromptStageForDistance(meters) {
    // Earlier at speed (shared): about a mile ahead at 70 mph.
    return navigationGuidance.navigationPromptStageForDistance(meters, navCurrentSpeedMps);
  }

  function navigationPromptText(instruction, meters, stage) {
    return navigationGuidance.navigationPromptText(instruction, meters, state.unit, stage);
  }

  function formatNavDuration(seconds) {
    return navigationGuidance.formatNavigationDuration(seconds);
  }

  function formatNavSpeed(speedMps) {
    return navigationGuidance.formatNavigationSpeed(speedMps, state.unit);
  }

  function navSpeedUnit() {
    return navigationGuidance.navigationSpeedUnit(state.unit);
  }

  function renderNavSpeed() {
    const speedValue = formatNavSpeed(navCurrentSpeedMps);
    const speedUnit = navSpeedUnit();
    const speed = $('#navSpeed');
    const unit = $('#navSpeedUnit');
    if (speed) speed.textContent = speedValue;
    if (unit) unit.textContent = speedUnit;
    $('.nav-speed-badge')?.setAttribute(
      'aria-label',
      navCurrentSpeedMps == null ? 'Current speed unavailable' : `Current speed ${speedValue} ${speedUnit}`,
    );
  }

  let navBannerResizeObserver = null;

  function syncNavigationOverlayGeometry() {
    const banner = $('#navBanner');
    const app = $('#app');
    if (!banner || !app || banner.hidden) return;
    const height = Math.ceil(banner.getBoundingClientRect().height);
    if (height > 0) app.style.setProperty('--nav-banner-height', `${height}px`);
  }

  function watchNavigationOverlayGeometry() {
    if (navBannerResizeObserver || !('ResizeObserver' in window)) return;
    const banner = $('#navBanner');
    if (!banner) return;
    navBannerResizeObserver = new ResizeObserver(syncNavigationOverlayGeometry);
    navBannerResizeObserver.observe(banner);
  }

  let navRemainingSeconds = null;
  let navRemainingMeters = null;
  function formatArrivalTime(remainingSeconds) {
    return new Date(Date.now() + remainingSeconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // Preserve the maneuver geometry Google already gives us. A slight turn,
  // ordinary turn, sharp turn, fork, ramp and merge are materially different
  // decisions for a rider; rotating one generic triangle made those distinctions
  // too hard to read at a glance.
  const MANEUVER_PRESENTATIONS = {
    'turn-slight-left': 'i-nav-slight-left',
    'turn-left': 'i-nav-left',
    'turn-sharp-left': 'i-nav-sharp-left',
    'uturn-left': 'i-nav-uturn-left',
    'turn-slight-right': 'i-nav-slight-right',
    'turn-right': 'i-nav-right',
    'turn-sharp-right': 'i-nav-sharp-right',
    'uturn-right': 'i-nav-uturn-right',
    'roundabout-left': 'i-nav-roundabout-left',
    'roundabout-right': 'i-nav-roundabout-right',
    ferry: 'i-nav-ferry',
    'ferry-train': 'i-nav-ferry',
    'fork-left': 'i-nav-fork-left',
    'fork-right': 'i-nav-fork-right',
    'ramp-left': 'i-nav-ramp-left',
    'ramp-right': 'i-nav-ramp-right',
    merge: 'i-nav-merge',
    arrive: 'i-nav-arrive',
  };

  function applyManeuverSvg(svg, maneuver) {
    if (!svg) return;
    const maneuverKey = maneuver || 'straight';
    const icon = MANEUVER_PRESENTATIONS[maneuverKey] || 'i-nav-straight';
    $('use', svg)?.setAttribute('href', `#${icon}`);
    svg.dataset.maneuver = maneuverKey;
    svg.style.transform = 'none';
  }

  function applyManeuverIcon(maneuver) {
    applyManeuverSvg($('#navManeuverSvg'), maneuver);
  }

  /** Curated itineraries preserve all unfinished checkpoints through reroutes.
   * An ad-hoc fuel stop is inserted first, rather than replacing the route. */
  let navCuratedStops = [];
  let navCuratedFinishReplanAt = null;
  const CURATED_FINISH_REPLAN_COOLDOWN_MS = 30000;
  const CURATED_STOP_REACHED_RADIUS_M = 140;
  const CURATED_STOP_MAX_GPS_ACCURACY_M = 80;

  /** A Google Directions request with the rider's route options applied. */
  function navigationRouteRequest(origin, destination, plannedStops = navCuratedStops, preserveFuelStop = true) {
    const stops = [...(preserveFuelStop && navStop ? [navStop] : []), ...plannedStops];
    return {
      origin,
      destination,
      travelMode: google.maps.TravelMode.DRIVING,
      avoidHighways: state.avoidHighways === true,
      avoidTolls: state.avoidTolls === true,
      avoidFerries: state.avoidFerries === true,
      // Live traffic and the other ways there, as in Google Maps and Waze
      // (native: the backend's Routes API request).
      // Google offers no alternatives for a trip with a stop.
      provideRouteAlternatives: stops.length === 0,
      drivingOptions: { departureTime: new Date(), trafficModel: google.maps.TrafficModel?.BEST_GUESS ?? 'bestguess' },
      ...(stops.length ? { waypoints: stops.map(({ lat, lng }) => ({ location: { lat, lng }, stopover: true })) } : {}),
    };
  }

  // A stop on the way (petrol found along the route): every route asked for
  // goes through it until the rider gets there (native: navigationStop).
  let navStop = null;
  const NAV_STOP_REACHED_RADIUS_M = 80;
  // When the rider stopped close to the destination (shared navigationArrival).
  let navArrivalStoppedSince = null;

  /** A trip with a stop comes back in legs: ride them as one. */
  function routeTrip(route) {
    const legs = route?.legs || [];
    if (legs.length <= 1) return legs[0];
    const sum = (field) => legs.reduce((total, leg) => total + (leg[field]?.value ?? leg.duration?.value ?? 0), 0);
    return {
      ...legs[0],
      steps: legs.flatMap((leg) => leg.steps || []),
      distance: { value: legs.reduce((total, leg) => total + (leg.distance?.value || 0), 0) },
      duration: { value: sum('duration') },
      duration_in_traffic: { value: sum('duration_in_traffic') },
      end_location: legs.at(-1).end_location,
    };
  }

  // Google times each step in normal traffic: stretch them by today's delay
  // so the arrival time matches the route's live-traffic duration.
  let navTrafficScale = 1;

  function routeLegSeconds(leg) {
    return (leg?.duration_in_traffic?.value ?? leg?.duration?.value) || 0;
  }

  // --- Route preview: the ways there before Start (Google Maps, Waze) ---
  // Map first: every route drawn with its time on the line (the chosen one
  // blue, the rest grey; tap a line or a time to choose it), a bar at the
  // top saying where from and to, riding-style chips (Fastest, Twisty, No
  // motorways, Avoid), and a small card for the chosen way with Start,
  // Steps and Share; it opens up to list every way and the turns. Parked
  // only: with Ride Safe on, Start happens at once on the way shown
  // (native: RoutePreviewSheet).
  /** The route line, as Google Maps draws it: the chosen way wide blue on a
   * darker edge, other ways grey (native: ROUTE_LINE in MapScreen). */
  const ROUTE_LINE = {
    chosen: { fill: '#1a73e8', casing: '#0b4fb3', width: 9, casingWidth: 13 },
    other: { fill: '#a9b4ba', casing: '#7f8c93', width: 7, casingWidth: 10 },
  };

  let routePreview = null;
  let routePreviewLines = [];
  let routePreviewBubbles = [];
  const ROUTE_AVOID_KEYS = ['avoidTolls', 'avoidFerries'];
  const ROUTE_STYLES = ['fastest', 'twisty', 'no_motorways'];

  function routeChoiceInput(route) {
    return {
      durationSeconds: routeLegSeconds(routeTrip(route)),
      coordinates: routePathOf(route).map((point) => ({ lat: point.lat, lon: point.lng })),
    };
  }

  function routeChoiceSummaries(result) {
    const routes = result?.routes || [];
    const choices = navigationGuidance.routeChoices(routes.map(routeChoiceInput));
    return choices.map((choice) => {
      const leg = routeTrip(routes[choice.index]);
      const seconds = routeLegSeconds(leg);
      // What riders have reported on this way: Rider Comms' own feed.
      const path = routePathOf(routes[choice.index]);
      const hazards = routeHazards(path, routePreviewHazardList());
      return {
        hazards: routeHazardsSummary(hazards),
        hazardStrip: routeHazardStrip(hazards, path),
        ...choice,
        seconds,
        meters: leg?.distance?.value || 0,
        arrival: formatArrivalTime(seconds),
        distance: formatNavDistance(leg?.distance?.value || 0),
        via: String(routes[choice.index]?.summary || '').trim(),
        traffic: navigationGuidance.routeTrafficDelayText(seconds, leg?.duration?.value),
        note: navigationGuidance.routeTrafficNote(seconds, leg?.duration?.value, choice.label === 'Fastest'),
      };
    });
  }

  function routePathOf(route) {
    const leg = routeTrip(route);
    const steps = leg?.steps || [];
    if (steps.length) return combineNavigationCameraPaths(...steps.map((step) => navigationStepPath(step)));
    return (route?.overview_path || []).map((point) => ({ lat: point.lat(), lng: point.lng() }));
  }

  function routeIndexForStyle(result, style = 'fastest') {
    return navigationGuidance.routeIndexForStyle((result?.routes || []).map(routeChoiceInput), style);
  }

  function fastestRouteIndex(result) {
    return routeIndexForStyle(result, 'fastest');
  }

  function clearRoutePreviewLines() {
    [...routePreviewLines, ...routePreviewBubbles].forEach((overlay) => overlay.setMap(null));
    routePreviewLines = [];
    routePreviewBubbles = [];
  }

  /** A time tag on the map, as Google Maps puts on each way there: the
   * chosen one blue with its label under the time. */
  function routeBubbleIcon(text, chosen) {
    const width = Math.max(62, 20 + text.length * 8.4);
    const fill = chosen ? '#1a73e8' : '#ffffff';
    const stroke = chosen ? '#ffffff' : '#7f8c93';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="36"><path d="M8 1h${width - 16}a7 7 0 0 1 7 7v14a7 7 0 0 1-7 7H${width / 2 + 6}l-6 6-6-6H8a7 7 0 0 1-7-7V8a7 7 0 0 1 7-7z" fill="${fill}" stroke="${stroke}" stroke-width="2"/></svg>`;
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      scaledSize: new google.maps.Size(width, 36),
      anchor: new google.maps.Point(width / 2, 36),
      labelOrigin: new google.maps.Point(width / 2, 15),
    };
  }

  function drawRoutePreviewLines({ fit = false } = {}) {
    clearRoutePreviewLines();
    if (!routePreview || !map) return;
    const { result, index } = routePreview;
    // The chosen route last, so it draws on top of the others.
    const order = result.routes.map((_route, i) => i).sort((a, b) => (a === index) - (b === index));
    routePreviewLines = order.flatMap((i) => {
      const chosen = i === index;
      const look = chosen ? ROUTE_LINE.chosen : ROUTE_LINE.other;
      const path = routePathOf(result.routes[i]);
      const casing = trackMapOverlay(new google.maps.Polyline({
        map, path, clickable: false, strokeColor: look.casing, strokeOpacity: 1, strokeWeight: look.casingWidth, zIndex: chosen ? 12 : 10,
      }));
      const line = trackMapOverlay(new google.maps.Polyline({
        map, path, clickable: !chosen, strokeColor: look.fill, strokeOpacity: 1, strokeWeight: look.width, zIndex: chosen ? 12 : 11,
      }));
      line.addListener?.('click', () => chooseRoutePreview(i));
      return [casing, line];
    });
    // Each way's time on its line, spread along the routes so they don't sit
    // on top of one another where the ways share a road.
    routePreviewBubbles = routeChoiceSummaries(result).map((choice) => {
      const path = routePathOf(result.routes[choice.index]);
      if (!path.length) return null;
      const chosen = choice.index === index;
      const along = [0.5, 0.35, 0.65][choice.index] ?? 0.5;
      const bubble = trackMapOverlay(new google.maps.Marker({
        map,
        position: path[Math.min(path.length - 1, Math.floor(path.length * along))],
        icon: routeBubbleIcon(choice.time, chosen),
        label: { text: choice.time, color: chosen ? '#ffffff' : '#0b1216', fontSize: '13px', fontWeight: '800' },
        title: `${choice.text}. ${chosen ? 'Chosen' : 'Tap to choose'}`,
        zIndex: chosen ? 14 : 13,
        clickable: !chosen,
      }));
      bubble.addListener?.('click', () => chooseRoutePreview(choice.index));
      return bubble;
    }).filter(Boolean);
    if (fit) fitRoutePreview();
  }

  /** The whole trip in view between the top bar and the card. */
  function fitRoutePreview() {
    if (!routePreview || !map?.fitBounds || !window.google?.maps?.LatLngBounds) return;
    const bounds = new google.maps.LatLngBounds();
    routePreview.result.routes.forEach((route) => routePathOf(route).forEach((point) => bounds.extend(point)));
    const top = ($('#routePreviewStyles')?.getBoundingClientRect().bottom || 200) + 16;
    const sheet = $('#routePreview')?.getBoundingClientRect().height || 300;
    map.fitBounds(bounds, { top, right: 44, left: 44, bottom: sheet + 24 });
  }

  function renderRoutePreview() {
    const panel = $('#routePreview');
    if (!panel || !routePreview) return;
    const { result, index, label, style } = routePreview;
    const choices = routeChoiceSummaries(result);
    const chosen = choices.find((choice) => choice.index === index) || choices[0];
    $('#routePreviewTo').textContent = label || 'Destination';
    $('#routePreviewTitle').textContent = chosen ? `${chosen.time} to ${label || 'your destination'}` : '';
    document.querySelectorAll('#routePreviewStyles [data-preview-style]').forEach((chip) => {
      chip.setAttribute('aria-checked', String(chip.dataset.previewStyle === style));
    });
    document.querySelectorAll('#routePreviewOptions [data-preview-avoid]').forEach((chip) => {
      chip.setAttribute('aria-checked', String(state[chip.dataset.previewAvoid] === true));
    });
    // The options button counts what's changed from the plain fastest way.
    const changed = ROUTE_AVOID_KEYS.filter((key) => state[key] === true).length + (style === 'fastest' ? 0 : 1);
    const count = $('#routePreviewAvoidCount');
    count.textContent = String(changed);
    count.hidden = !changed;
    const styleName = { fastest: 'Fastest', twisty: 'Twisty', no_motorways: 'No motorways' }[style] || 'Fastest';
    $('#routePreviewAvoidBtn').setAttribute('aria-label', `Route options, ${styleName}${changed > (style === 'fastest' ? 0 : 1) ? ', avoiding tolls or ferries' : ''}`);
    if (chosen) {
      const time = $('#routePreviewTime');
      time.textContent = chosen.time;
      time.dataset.traffic = String(Boolean(chosen.traffic));
      $('#routePreviewDistance').textContent = chosen.distance;
      $('#routePreviewTag').textContent = chosen.label;
      $('#routePreviewTag').hidden = chosen.label === 'Alternative';
      $('#routePreviewMeta').textContent = [`Arrive ${chosen.arrival}`, chosen.via ? `via ${chosen.via}` : ''].filter(Boolean).join(' · ');
      // Twisty asked for, but the bendiest way Google had is also the
      // quickest (often so in town): say so, rather than seem to ignore it.
      const twistyIsFastest = style === 'twisty' && chosen.label === 'Fastest';
      const noteText = twistyIsFastest ? 'Also the twistiest way Google found' : chosen.note;
      const note = $('#routePreviewNote');
      note.hidden = !noteText;
      note.dataset.traffic = String(!twistyIsFastest && Boolean(chosen.traffic));
      $('#routePreviewNoteText').textContent = noteText;
      const hazards = $('#routePreviewHazards');
      hazards.hidden = !chosen.hazards;
      hazards.setAttribute('aria-label', chosen.hazards?.label || '');
      hazards.innerHTML = routeHazardStripMarkup(chosen.hazardStrip);
    }
    // A stop added before Start, which Start keeps (navStop).
    const stop = routePreview.stop;
    $('#routePreviewStop').hidden = !stop;
    $('#routePreviewStopText').textContent = stop ? `Stop: ${stop.label}` : '';
    $('#routePreviewStopRemove').setAttribute('aria-label', stop ? `Remove the stop at ${stop.label}` : 'Remove the stop');
    $('#routePreviewAddStop').hidden = Boolean(stop);
    // In a group ride: who's in it, and Share sends them the route.
    const ride = state.activeRide;
    const strip = $('#routePreviewRide');
    strip.hidden = !ride;
    if (ride) {
      const members = ride.members || [];
      $('#routePreviewRideAvatars').innerHTML = members.slice(0, 3).map((person) => avatar(person, 'small')).join('');
      const count = members.length || ride.memberIds?.length || 1;
      $('#routePreviewRideText').textContent = `Group ride · ${count} ${count === 1 ? 'rider' : 'riders'}`;
    }
    const others = choices.length - 1;
    const size = routePreview.size;
    $('#routePreviewMore').hidden = others < 1 || size === 'min';
    $('#routePreviewMoreText').textContent = size === 'list' ? 'Hide other routes' : others === 1 ? '1 other route' : `${others} other routes`;
    $('#routePreviewMore').setAttribute('aria-expanded', String(size === 'list'));
    panel.classList.toggle('expanded', size === 'list');
    panel.classList.toggle('minimised', size === 'min');
    $('#routePreviewHandle').setAttribute('aria-label', size === 'min' ? 'Show the route details' : size === 'list' ? 'Hide the other routes' : (others ? 'Show the other routes' : 'Make the card smaller'));
    $('#routePreviewList').innerHTML = choices.map((choice) => {
      const meta = [`Arrive ${choice.arrival}`, choice.distance, choice.via ? `via ${choice.via}` : '', choice.traffic].filter(Boolean).join(' · ');
      const name = [choice.text, `arrive ${choice.arrival}`, choice.distance, choice.via ? `via ${choice.via}` : '', choice.traffic, choice.hazards?.label.toLowerCase()].filter(Boolean).join(', ');
      const icons = choice.hazards ? `<span class="route-hazard-chips small" aria-hidden="true">${routeHazardChipsMarkup(choice.hazards)}</span>` : '';
      return `<button type="button" class="route-preview-row" role="radio" aria-checked="${choice.index === index}" aria-label="${escapeHtml(name)}" data-preview-route="${choice.index}"><strong data-traffic="${Boolean(choice.traffic)}">${escapeHtml(choice.time)}</strong><span class="route-preview-tag">${escapeHtml(choice.tag)}</span><span class="route-preview-meta">${escapeHtml(meta)}</span>${icons}</button>`;
    }).join('');
  }

  /** What riders reported on a way as icons, as in Waze and TomTom: the
   * map pins' glyphs, one per kind with how many, most serious first and
   * ringed red; four at most, then +N (native: RouteHazardChips). */
  const ROUTE_HAZARD_CHIPS_SHOWN = 4;
  function routeHazardChipsMarkup(summary) {
    if (!summary) return '';
    const shown = summary.groups.slice(0, ROUTE_HAZARD_CHIPS_SHOWN).map(({ type, count, serious }) => (
      `<span class="route-hazard-chip" data-type="${escapeHtml(type)}" data-serious="${serious}">${hazardNavigationIconMarkup(type)}${count > 1 ? `<b>${count}</b>` : ''}</span>`
    ));
    const more = summary.groups.length - ROUTE_HAZARD_CHIPS_SHOWN;
    if (more > 0) shown.push(`<span class="route-hazard-chip more">+${more}</span>`);
    return shown.join('');
  }

  /** The reports on the chosen way along a straight line from you to the
   * destination, as in Waze's trip overview: each icon where it is on the
   * way, close ones merged with a count (native: RouteHazardStrip). */
  function routeHazardStripMarkup(markers) {
    const points = (markers || []).map(({ at, type, count, serious }) => (
      `<span class="route-hazard-marker" data-type="${escapeHtml(type)}" data-serious="${serious}" style="--at:${Math.round(at * 1000) / 1000}">${hazardNavigationIconMarkup(type)}${count > 1 ? `<b>${count}</b>` : ''}</span>`
    ));
    return `<span class="route-hazard-strip-line"></span><span class="route-hazard-strip-start"></span><span class="route-hazard-strip-end"></span>${points.join('')}`;
  }

  function chooseRoutePreview(index) {
    if (!routePreview || !routePreview.result.routes[index] || index === routePreview.index) return;
    routePreview.index = index;
    haptic('select');
    renderRoutePreview();
    drawRoutePreviewLines();
  }

  /** The card's three sizes, as Google Maps' sheet: 'min' (time and Start),
   * 'peek' (the chosen way) and 'list' (every way). A swipe or the handle
   * moves between them; the map refits to the room left. */
  const ROUTE_PREVIEW_SIZES = ['min', 'peek', 'list'];
  function setRoutePreviewSize(size) {
    if (!routePreview || !ROUTE_PREVIEW_SIZES.includes(size) || size === routePreview.size) return;
    const others = routePreview.result.routes.length > 1;
    routePreview.size = size === 'list' && !others ? 'peek' : size;
    renderRoutePreview();
    requestAnimationFrame(() => fitRoutePreview());
  }

  function stepRoutePreviewSize(direction) {
    if (!routePreview) return;
    const sizes = routePreview.result.routes.length > 1 ? ROUTE_PREVIEW_SIZES : ['min', 'peek'];
    const at = Math.max(0, sizes.indexOf(routePreview.size));
    const next = sizes[Math.min(sizes.length - 1, Math.max(0, at + direction))];
    if (next !== routePreview.size) { haptic('select'); setRoutePreviewSize(next); }
  }

  /** Swipe the card down to shrink it and up to grow it. A drag that starts
   * on a button stays a tap; the list only gives way once scrolled to its top. */
  function initRoutePreviewSwipe() {
    const panel = $('#routePreview');
    if (!panel) return;
    let start = null;
    panel.addEventListener('pointerdown', (event) => {
      const onButton = event.target.closest?.('button:not(#routePreviewHandle)');
      start = onButton ? null : { y: event.clientY, scrolled: panel.scrollTop > 0 };
    });
    panel.addEventListener('pointerup', (event) => {
      if (!start) return;
      const moved = event.clientY - start.y;
      const begun = start;
      start = null;
      if (Math.abs(moved) < 40) return;
      if (moved > 0 && begun.scrolled) return;
      stepRoutePreviewSize(moved > 0 ? -1 : 1);
    });
    panel.addEventListener('pointercancel', () => { start = null; });
  }

  /** The reports for the preview: those round the rider (nearbyHazards,
   * 40 miles) and those along the whole of each way shown. */
  function routePreviewHazardList() {
    const byId = new Map();
    [...nearbyHazards, ...(routePreview?.alongHazards || [])].forEach((report) => byId.set(report.id, report));
    return [...byId.values()];
  }

  /** Asks for the reports along each way shown, however long (native:
   * MapScreen's getHazardsAlongRoute). Until they come, or if they don't,
   * the reports round the rider show. */
  async function loadRoutePreviewHazards() {
    const planning = routePreview;
    if (!planning) return;
    const paths = planning.result.routes.map((route) => simplifyRoutePath(routePathOf(route)).map((point) => ({ lat: point.lat, lon: point.lng })));
    try {
      const answers = await Promise.all(paths.filter((path) => path.length >= 2).map((path) => apiFetch('POST', '/hazards/along-route', { path })));
      if (!routePreview || routePreview.result !== planning.result) return;
      routePreview.alongHazards = answers.flatMap((answer) => answer?.hazards || []);
      renderRoutePreview();
    } catch {
      // The reports round the rider still show.
    }
  }

  // The arrival time moves on while the preview is open, as in Google Maps.
  let routePreviewClock = null;
  function tickRoutePreview() {
    clearInterval(routePreviewClock);
    routePreviewClock = setInterval(() => {
      if (routePreview) renderRoutePreview();
      else { clearInterval(routePreviewClock); routePreviewClock = null; }
    }, 30_000);
  }

  function showRoutePreview(result, destination, label, origin) {
    routePreview = { result, destination, label, origin, style: 'fastest', size: 'peek', index: fastestRouteIndex(result), stop: null };
    void loadRoutePreviewHazards();
    tickRoutePreview();
    hideDestinationCard();
    setRoutePreviewAvoidMenu(false);
    $('#app').classList.add('route-preview-mode');
    $('#routePreview').hidden = false;
    $('#routePreviewTop').hidden = false;
    renderRoutePreview();
    drawRoutePreviewLines({ fit: true });
    $('#routePreviewStart')?.focus();
  }

  function setRoutePreviewBusy(busy) {
    $('#routePreview')?.setAttribute('aria-busy', String(busy));
    $('#routePreview')?.classList.toggle('loading', busy);
    $('#routePreviewOptions')?.classList.toggle('loading', busy);
    const start = $('#routePreviewStart');
    if (start) start.disabled = busy;
  }

  function routePreviewBusy() {
    return $('#routePreview')?.classList.contains('loading') === true;
  }

  /** Asks Google again for the ways there with the preview's riding style
   * and the rider's avoid settings. `revert` undoes the change if none
   * comes back. */
  function replanRoutePreview(style, revert, stop = routePreview?.stop || null) {
    const planning = routePreview;
    if (!planning) return;
    setRoutePreviewBusy(true);
    const request = {
      // A stop added before Start: every way goes through it (Google then
      // offers no others).
      ...navigationRouteRequest(planning.origin, planning.destination, stop ? [stop] : [], false),
      avoidHighways: navigationGuidance.routeStyleAvoidsMotorways(style, state.avoidHighways === true),
    };
    getDirectionsService().route(request, (result, status) => {
      if (routePreview !== planning) return;
      setRoutePreviewBusy(false);
      if (status !== 'OK' || !result?.routes?.length) {
        revert?.();
        renderRoutePreview();
        showToast('No route found that way. The routes shown are unchanged.');
        return;
      }
      routePreview = { ...planning, result, style, stop, alongHazards: [], index: routeIndexForStyle(result, style) };
      void loadRoutePreviewHazards();
      renderRoutePreview();
      drawRoutePreviewLines({ fit: true });
    });
  }

  /** Fastest, Twisty or No motorways, as in Calimoto and Scenic: for this
   * trip only (Settings keeps the everyday choice). */
  function chooseRoutePreviewStyle(style) {
    if (!routePreview || !ROUTE_STYLES.includes(style) || style === routePreview.style || routePreviewBusy()) return;
    haptic('select');
    const previous = routePreview.style;
    routePreview.style = style;
    renderRoutePreview();
    replanRoutePreview(style, () => { if (routePreview) routePreview.style = previous; });
  }

  function setRoutePreviewAvoidMenu(open) {
    const menu = $('#routePreviewOptions');
    if (!menu) return;
    menu.hidden = !open;
    $('#routePreviewAvoidBtn')?.setAttribute('aria-expanded', String(open));
  }

  /** Avoid tolls or ferries from the preview, as in Waze and Apple Maps:
   * the same setting as Settings, and the ways asked for again. */
  function toggleRoutePreviewAvoid(key) {
    if (!routePreview || !ROUTE_AVOID_KEYS.includes(key) || routePreviewBusy()) return;
    const previous = state[key] === true;
    state[key] = !previous;
    persist();
    haptic('select');
    renderRoutePreview();
    replanRoutePreview(routePreview.style, () => { state[key] = previous; persist(); });
  }

  async function shareRoutePreview() {
    if (!routePreview) return;
    const chosen = routeChoiceSummaries(routePreview.result).find((choice) => choice.index === routePreview.index);
    if (!chosen) return;
    const text = navigationGuidance.routeShareText(routePreview.label || '', chosen.arrival, chosen.meters, state.unit, chosen.via);
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); showToast('Route copied. Paste it to share.'); }
      haptic('success');
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('Couldn’t share the route. Try again.');
    }
  }

  function closeRoutePreview({ keepDestination = true } = {}) {
    if (!routePreview) return;
    const { destination, label } = routePreview;
    routePreview = null;
    clearRoutePreviewLines();
    setRoutePreviewAvoidMenu(false);
    $('#routePreview').hidden = true;
    $('#routePreviewTop').hidden = true;
    $('#routePreview').classList.remove('expanded');
    $('#app').classList.remove('route-preview-mode');
    if (keepDestination && window.google?.maps) showDestinationCard(new google.maps.LatLng(destination.lat, destination.lng), label);
  }

  function startRoutePreview() {
    if (!routePreview) return;
    const { result, destination, label, index, stop } = routePreview;
    closeRoutePreview({ keepDestination: false });
    haptic('success');
    // Reroutes keep going through the stop until the rider gets there.
    navStop = stop || null;
    applyRoute(result, destination, label, { routeIndex: index });
  }

  $('#routePreviewList')?.addEventListener('click', (event) => {
    const row = event.target.closest?.('[data-preview-route]');
    if (row) chooseRoutePreview(Number(row.dataset.previewRoute));
  });
  $('#routePreviewStart')?.addEventListener('click', startRoutePreview);
  $('#routePreviewShare')?.addEventListener('click', () => void shareRoutePreview());
  $('#routePreviewAddStop')?.addEventListener('click', () => { if (routePreview && !routePreviewBusy()) openSheet('stopsOnTheWay'); });
  $('#routePreviewStopRemove')?.addEventListener('click', () => {
    if (!routePreview?.stop || routePreviewBusy()) return;
    haptic('select');
    replanRoutePreview(routePreview.style, null, null);
  });
  $('#routePreviewRideShare')?.addEventListener('click', () => void shareRoutePreview());
  $('#routePreviewMore')?.addEventListener('click', () => setRoutePreviewSize(routePreview?.size === 'list' ? 'peek' : 'list'));
  $('#routePreviewHandle')?.addEventListener('click', () => {
    if (!routePreview) return;
    const others = routePreview.result.routes.length > 1;
    setRoutePreviewSize(routePreview.size === 'min' ? 'peek' : routePreview.size === 'list' ? 'peek' : others ? 'list' : 'min');
  });
  initRoutePreviewSwipe();
  $('#routePreviewTop')?.addEventListener('click', (event) => {
    const chip = event.target.closest?.('[data-preview-style]');
    if (chip) { chooseRoutePreviewStyle(chip.dataset.previewStyle); setRoutePreviewAvoidMenu(false); }
    if (event.target.closest?.('#routePreviewAvoidBtn')) setRoutePreviewAvoidMenu($('#routePreviewOptions').hidden);
    const avoid = event.target.closest?.('[data-preview-avoid]');
    if (avoid) toggleRoutePreviewAvoid(avoid.dataset.previewAvoid);
  });
  $('#routePreviewClose')?.addEventListener('click', () => closeRoutePreview());
  // Another destination: back to the search box, as in Google Maps.
  $('#routePreviewTo')?.addEventListener('click', () => {
    closeRoutePreview({ keepDestination: false });
    $('#placeSearchInput')?.click();
  });

  function getDirectionsService() {
    if (!directionsService) directionsService = new google.maps.DirectionsService();
    return directionsService;
  }

  function getDirectionsRenderer() {
    if (!directionsRenderer) {
      directionsRenderer = trackMapOverlay(new google.maps.DirectionsRenderer({
        suppressMarkers: true,
        suppressPolylines: true,
        preserveViewport: true,
      }));
    }
    directionsRenderer.setMap(map);
    return directionsRenderer;
  }

  function renderNavigationRouteLine(path) {
    if (!Array.isArray(path) || path.length < 2) return;
    if (!navRouteOutline) {
      navRouteOutline = trackMapOverlay(new google.maps.Polyline({ strokeColor: ROUTE_LINE.chosen.casing, strokeOpacity: 1, strokeWeight: ROUTE_LINE.chosen.casingWidth, zIndex: 6, clickable: false }));
      navRouteLine = trackMapOverlay(new google.maps.Polyline({ strokeColor: ROUTE_LINE.chosen.fill, strokeOpacity: 1, strokeWeight: ROUTE_LINE.chosen.width, zIndex: 7, clickable: false }));
    }
    navRouteOutline.setPath(path);
    navRouteLine.setPath(path);
    navRouteOutline.setMap(map);
    navRouteLine.setMap(map);
  }

  /** Drops the ridden part of the route line, as Google and Apple Maps do.
   * Redrawn only every few metres, so a fix a second stays cheap. */
  function trimNavigationRouteLine(distanceAlongMeters) {
    if (!navRouteLine || !navPuckPath || !Number.isFinite(distanceAlongMeters)) return;
    if (navRouteLineFromMeters !== null && Math.abs(distanceAlongMeters - navRouteLineFromMeters) < 5) return;
    const ahead = navigationPuck.navigationPathAhead(navPuckPath, distanceAlongMeters);
    if (ahead.length < 2) return;
    navRouteLineFromMeters = distanceAlongMeters;
    const path = ahead.map((point) => ({ lat: point.lat, lng: point.lon }));
    navRouteOutline.setPath(path);
    navRouteLine.setPath(path);
  }

  function clearNavigationRouteLine() {
    navRouteOutline?.setMap(null);
    navRouteLine?.setMap(null);
    clearNavigationManeuverArrow();
  }

  /** Draws the white turn arrow on the road at the upcoming maneuver, as
   * Google and Apple Maps do; redrawn only when the step changes. */
  function renderNavigationManeuverArrow() {
    if (!map || typeof google?.maps?.Polyline !== 'function' || !navigationPuck) return;
    const step = navSteps[navStepIndex];
    const next = navSteps[navStepIndex + 1];
    const key = step && next ? `${navStepIndex}:${navSteps.length}` : null;
    if (key === navArrowKey) return;
    navArrowKey = key;
    const toPuck = (path) => path.map((point) => ({ lat: point.lat, lon: point.lng }));
    const arrow = key ? navigationPuck.navigationManeuverArrow(toPuck(navigationStepPath(step)), toPuck(navigationStepPath(next))) : null;
    if (!arrow) {
      navArrowOutline?.setMap(null);
      navArrowLine?.setMap(null);
      return;
    }
    if (!navArrowOutline) {
      navArrowOutline = trackMapOverlay(new google.maps.Polyline({ strokeColor: '#0b1216', strokeOpacity: 1, strokeWeight: 13, zIndex: 8, clickable: false }));
      navArrowLine = trackMapOverlay(new google.maps.Polyline({ strokeColor: '#ffffff', strokeOpacity: 1, strokeWeight: 8, zIndex: 9, clickable: false }));
    }
    const path = arrow.path.map((point) => ({ lat: point.lat, lng: point.lon }));
    navArrowOutline.setPath(path);
    navArrowLine.setPath(path);
    navArrowOutline.setMap(map);
    navArrowLine.setMap(map);
  }

  function clearNavigationManeuverArrow() {
    navArrowOutline?.setMap(null);
    navArrowLine?.setMap(null);
    navArrowKey = null;
  }

  function setNavigationTrafficVisible(visible) {
    if (!map || typeof google?.maps?.TrafficLayer !== 'function') return;
    if (!navigationTrafficLayer) navigationTrafficLayer = trackMapOverlay(new google.maps.TrafficLayer());
    navigationTrafficLayer.setMap(visible ? map : null);
  }

  function navigationRemainingRoutePath() {
    return combineNavigationCameraPaths(
      ...navSteps.slice(navStepIndex).map((step) => navigationStepPath(step)),
    );
  }

  function renderNavigationRoadAhead() {
    const container = $('#navRoadAhead');
    if (!container) return;
    if (!navSteps.length || !navCurrentPosition || navGpsIssue) {
      container.hidden = true;
      container.replaceChildren();
      return;
    }

    const alerts = navigationHazardsAhead(
      navCurrentPosition,
      navigationRemainingRoutePath(),
      nearbyHazards,
      { currentAccuracyMeters: navCurrentAccuracyMeters },
    );
    renderMapHazards();
    container.hidden = alerts.length === 0;
    if (!alerts.length) {
      container.replaceChildren();
      return;
    }

    container.innerHTML = `<span class="nav-road-ahead-label">Reports ahead</span><span class="nav-road-ahead-events">${alerts.map((alert) => {
      const label = navigationHazardLabel(alert.hazard.type);
      const distance = formatNavDistance(alert.distanceAheadMeters);
      return `<span class="nav-road-ahead-event" aria-label="${escapeHtml(label)}, ${escapeHtml(distance)} ahead">${hazardNavigationIconMarkup(alert.hazard.type)}<strong>${escapeHtml(distance)}</strong></span>`;
    }).join('')}</span>`;
  }

  function renderNavStep() {
    const step = navSteps[navStepIndex];
    if (!step) return;
    renderNavigationManeuverArrow();
    const upcomingStep = navSteps[navStepIndex + 1];
    applyManeuverIcon(upcomingStep?.maneuver || 'arrive');
    const stepPath = navigationStepPath(step);
    const turnDistance = navCurrentPosition ? remainingDistanceOnPathMeters(navCurrentPosition, stepPath) : step.distance.value;
    $('#navDistanceNext').textContent = formatNavDistance(turnDistance);
    const fullInstruction = upcomingStep
      ? stripHtml(upcomingStep.instructions)
      : `Arrive at ${navDestination?.label || 'destination'}`;
    // As in Google and Apple Maps: the distance, then the road the turn
    // leads onto in large type (the arrow shows the turn). Without a named
    // road, the action and the full instruction show.
    const roadName = upcomingStep ? navigationGuidance.navigationInstructionRoad(fullInstruction) : null;
    const instruction = $('#navInstruction');
    instruction.textContent = roadName || navGlanceAction(upcomingStep?.maneuver || 'arrive');
    instruction.classList.toggle('nav-instruction-road', Boolean(roadName));
    instruction.setAttribute('aria-label', fullInstruction);
    const providerInstruction = $('#navProviderInstruction');
    if (providerInstruction) {
      providerInstruction.textContent = fullInstruction;
      providerInstruction.hidden = Boolean(roadName);
    }
    // Keep the provider-authored next instruction intact. The maneuver glyph
    // supplies the glanceable geometry without reconstructing road metadata.
    const followingStep = navSteps[navStepIndex + 2];
    $('#navNextPreview').hidden = !followingStep;
    if (followingStep) {
      applyManeuverSvg($('#navNextManeuverSvg'), followingStep.maneuver);
      const nextFull = stripHtml(followingStep.instructions);
      const nextInstruction = $('#navNextInstruction');
      nextInstruction.textContent = navigationGuidance.navigationInstructionRoad(nextFull) || nextFull;
      nextInstruction.setAttribute('aria-label', nextFull);
    }
    let remainingMeters = turnDistance;
    const currentStepDistance = Math.max(1, step.distance.value);
    const currentStepRatio = Math.max(0, Math.min(1, turnDistance / currentStepDistance));
    let remainingSeconds = step.duration.value * currentStepRatio;
    for (let i = navStepIndex + 1; i < navSteps.length; i++) {
      remainingMeters += navSteps[i].distance.value;
      remainingSeconds += navSteps[i].duration.value;
    }
    remainingSeconds *= navTrafficScale;
    $('#navDistance').textContent = formatNavDistance(remainingMeters);
    $('#navEta').textContent = formatNavDuration(remainingSeconds);
    navRemainingSeconds = remainingSeconds;
    navRemainingMeters = remainingMeters;
    if (!$('#navTripDetails').hidden) renderNavTripTurns();
    $('#navArrival').textContent = formatArrivalTime(remainingSeconds);
    renderNavSpeed();
    renderNavigationRoadAhead();
    requestAnimationFrame(syncNavigationOverlayGeometry);
    if (!navMuted && navLastAnnouncedStep !== navStepIndex) {
      navLastAnnouncedStep = navStepIndex;
      // The instruction (unless said at the turn), then "Continue for 12 mi."
      // on a long road (shared navigationStepStartPrompt).
      const prompt = navigationGuidance.navigationStepStartPrompt(stripHtml(step.instructions), step.distance?.value, state.unit, navLastNowPromptStep === navStepIndex);
      if (prompt) speak(prompt);
    }
  }

  function maybeSpeakUpcomingNavigationPrompt(here, step) {
    const upcomingIndex = navStepIndex + 1;
    const upcomingStep = navSteps[upcomingIndex];
    if (!upcomingStep) return;

    if (navPromptTargetIndex !== upcomingIndex) {
      navPromptTargetIndex = upcomingIndex;
      navPromptStage = 0;
    }

    const maneuverDistance = remainingDistanceOnPathMeters(here, navigationStepPath(step));
    const stage = navigationPromptStageForDistance(maneuverDistance);
    if (navMuted || stage <= navPromptStage) return;

    navPromptStage = stage;
    if (stage === 3) navLastNowPromptStep = upcomingIndex;
    const prompt = navigationPromptText(stripHtml(upcomingStep.instructions), maneuverDistance, stage);
    if (prompt) speak(prompt);
  }

  function updateNavigationControls() {
    const locate = $('#locateBtn');
    locate?.classList.toggle('active', navFollowing);
    const mute = $('#navMuteBtn');
    if (mute) {
      mute.setAttribute('aria-label', navMuted ? 'Unmute navigation guidance' : 'Mute navigation guidance');
      const use = $('use', mute);
      if (use) use.setAttribute('href', navMuted ? '#i-volume-off' : '#i-volume');
      mute.classList.toggle('active', navMuted);
    }
    const overview = $('#navOverviewBtn');
    if (overview) {
      overview.setAttribute('aria-label', navFollowing ? 'Show route overview' : 'Resume navigation follow mode');
      const use = $('use', overview);
      if (use) use.setAttribute('href', navFollowing ? '#i-route' : '#i-locate');
      overview.classList.toggle('active', !navFollowing);
    }
    // Google Maps' Re-centre: offered once the rider has moved the map.
    const recentre = $('#navRecentreBtn');
    if (recentre) recentre.hidden = navFollowing || !navSteps.length;
  }

  function updateNavigationPositionIcon() {
    if (!userMapMarker || !navSteps.length) return;
    // Navigation keeps the rider's chosen avatar, upright on screen, and adds
    // a cone pointing the way they are travelling (shared
    // navigationPuckConeDegrees): up while the map follows heading-up, turned
    // when the rider has panned or opened the overview.
    const mapHeading = navFollowing && Number.isFinite(navCameraHeading) ? navCameraHeading : map?.getHeading?.();
    const cone = navigationPuck?.navigationPuckConeDegrees(navPuckTravelHeading, mapHeading) ?? null;
    const key = `${state.profile.avatarId}:${cone}`;
    if (userMapMarker.getIcon?.()?.navPuckKey === key) return;
    userMapMarker.setIcon?.(navigationPuckIcon(cone, key));
  }

  function navigationPuckIcon(cone, key) {
    const puck = navigationPuck;
    const box = puck?.PUCK_BOX_SIZE ?? 64;
    const avatarSize = puck?.PUCK_AVATAR_SIZE ?? 64;
    const inset = (box - avatarSize) / 2;
    const avatar = riderAvatarSvg(state.profile.avatarId, { selected: true, mapMarker: false, status: 'none', standalone: true, groupRing: false })
      .replace('<svg ', `<svg x="${inset}" y="${inset}" width="${avatarSize}" height="${avatarSize}" `);
    const centre = box / 2;
    const coneSvg = cone === null || !puck ? '' : `<defs><linearGradient id="navPuckBeam" x1="0" y1="1" x2="0" y2="0"><stop offset=".3" stop-color="${puck.PUCK_CONE_COLOR}" stop-opacity=".5"/><stop offset="1" stop-color="${puck.PUCK_CONE_COLOR}" stop-opacity="0"/></linearGradient></defs><g transform="rotate(${cone} ${centre} ${centre})"><path d="${puck.PUCK_CONE_BEAM_PATH}" fill="url(#navPuckBeam)"/><path d="${puck.PUCK_CONE_ARROW_PATH}" fill="${puck.PUCK_CONE_COLOR}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></g>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${box}" height="${box}" viewBox="0 0 ${box} ${box}">${coneSvg}${avatar}</svg>`;
    return {
      url: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`,
      scaledSize: new google.maps.Size(box, box),
      anchor: new google.maps.Point(centre, centre),
      navPuckKey: key,
    };
  }

  // The screen stays on while navigating, as in Google Maps, Waze and Apple
  // Maps (native: expo-keep-awake in useInAppNavigation). Browsers drop the
  // lock whenever the app is hidden, so it's taken again on return. Where the
  // browser has no Screen Wake Lock, the screen just sleeps as before.
  let navWakeLock = null;
  async function keepScreenOnForNavigation(on) {
    if (!on) {
      const lock = navWakeLock;
      navWakeLock = null;
      try { await lock?.release(); } catch { /* Already released. */ }
      return;
    }
    if (navWakeLock || document.visibilityState !== 'visible' || !navigator.wakeLock?.request) return;
    try {
      const lock = await navigator.wakeLock.request('screen');
      if (!$('#app').classList.contains('nav-mode')) { await lock.release(); return; }
      navWakeLock = lock;
      lock.addEventListener?.('release', () => { if (navWakeLock === lock) navWakeLock = null; });
    } catch { /* Low battery mode or no permission: the screen sleeps as usual. */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && $('#app').classList.contains('nav-mode')) void keepScreenOnForNavigation(true);
  });

  function stopNavigationCameraAnimation() {
    navCameraAnimationToken += 1;
    if (navCameraAnimationFrame !== undefined) {
      cancelAnimationFrame(navCameraAnimationFrame);
      navCameraAnimationFrame = undefined;
    }
  }

  function animateNavigationCamera(target, durationMs = 500, linear = false) {
    if (!map || typeof map.moveCamera !== 'function') return false;
    stopNavigationCameraAnimation();

    const currentCentre = map.getCenter?.();
    const from = {
      center: currentCentre
        ? { lat: currentCentre.lat(), lng: currentCentre.lng() }
        : target.center,
      zoom: map.getZoom?.(),
      heading: map.getHeading?.(),
      tilt: map.getTilt?.(),
    };
    const hasSnapshot = Number.isFinite(from.center?.lat)
      && Number.isFinite(from.center?.lng)
      && Number.isFinite(from.zoom)
      && Number.isFinite(from.heading)
      && Number.isFinite(from.tilt);
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (!hasSnapshot || reduceMotion || durationMs <= 0) {
      map.moveCamera(target);
      return true;
    }

    const token = navCameraAnimationToken;
    const headingDelta = ((target.heading - from.heading + 540) % 360) - 180;
    let startedAt;
    const frame = (timestamp) => {
      if (token !== navCameraAnimationToken || !navFollowing) return;
      if (startedAt === undefined) startedAt = timestamp;
      const progress = Math.min(1, Math.max(0, (timestamp - startedAt) / durationMs));
      const eased = linear ? progress : 1 - ((1 - progress) ** 3);
      map.moveCamera({
        center: {
          lat: from.center.lat + (target.center.lat - from.center.lat) * eased,
          lng: from.center.lng + (target.center.lng - from.center.lng) * eased,
        },
        zoom: from.zoom + (target.zoom - from.zoom) * eased,
        heading: (from.heading + headingDelta * eased + 360) % 360,
        tilt: from.tilt + (target.tilt - from.tilt) * eased,
      });
      if (progress < 1) navCameraAnimationFrame = requestAnimationFrame(frame);
      else navCameraAnimationFrame = undefined;
    };
    navCameraAnimationFrame = requestAnimationFrame(frame);
    return true;
  }

  function applyNavigationCamera(here, step, gpsHeading, speedMps, glideMs = 0) {
    if (!map || !step) return;
    const currentPath = navigationStepPath(step);
    const upcomingStep = navSteps[navStepIndex + 1];
    const followingStep = navSteps[navStepIndex + 2];
    const cameraPath = combineNavigationCameraPaths(
      currentPath,
      upcomingStep ? navigationStepPath(upcomingStep) : undefined,
      followingStep ? navigationStepPath(followingStep) : undefined,
    );
    if (!cameraPath.length) return;

    const maneuverDistance = remainingDistanceOnPathMeters(here, currentPath);
    const profile = navigationCamera.navigationCameraProfile({
      speedMps,
      maneuverDistanceMeters: maneuverDistance,
      maneuver: upcomingStep?.maneuver,
    });
    const headingTarget = lookAheadCoordinateOnPath(
      here,
      cameraPath,
      Math.min(70, Math.max(35, profile.lookAheadMeters * 0.35)),
    );
    const routeHeading = bearingDegrees(here, headingTarget);
    const movingSpeed = Number.isFinite(speedMps) ? Number(speedMps) : null;
    const candidateHeading = movingSpeed !== null
      && movingSpeed > 2.5
      && Number.isFinite(gpsHeading)
      && gpsHeading >= 0
      ? gpsHeading
      : routeHeading;
    const heading = navigationCamera.stabilizeNavigationHeading(navCameraHeading, candidateHeading, movingSpeed);
    navCameraHeading = heading;

    if (!navFollowing) {
      updateNavigationPositionIcon();
      return;
    }
    // Centre straight ahead along the camera heading, so the rider stays
    // centred left-to-right and lands in the clear band between the banner
    // and the trip summary however tall those are.
    const occlusion = navigationViewportOcclusion();
    const aheadMeters = occlusion
      ? navCameraCorrection * navigationCamera.navigationCentreAheadMeters({
        viewportHeight: occlusion.height,
        topOcclusion: occlusion.top,
        bottomOcclusion: occlusion.bottom,
        zoom: profile.zoom,
        pitch: profile.pitch,
        latitude: here.lat,
      })
      : 0;
    const centre = navigationCamera.offsetAlongHeading(here.lat, here.lng, heading, aheadMeters);
    // While moving, glide at a steady pace with the puck to its next
    // predicted position; otherwise ease in as before.
    const gliding = glideMs > 0 && movingSpeed !== null && movingSpeed > 1.5;
    const transitionDuration = gliding ? glideMs : movingSpeed !== null && movingSpeed <= 1.5 ? 650 : 500;
    if (!animateNavigationCamera(
      { center: centre, zoom: profile.zoom, heading, tilt: profile.pitch },
      transitionDuration,
      gliding,
    )) {
      map.panTo(centre);
      map.setZoom(profile.zoom);
      map.setHeading?.(heading);
      map.setTilt?.(profile.pitch);
    }
    if (occlusion) {
      clearTimeout(navCameraFitTimer);
      const token = navCameraAnimationToken;
      navCameraFitTimer = setTimeout(() => {
        if (token === navCameraAnimationToken && navFollowing) {
          measureNavigationCameraFit(here, occlusion, aheadMeters, profile);
        }
      }, transitionDuration + 80);
    }
    // In heading-up follow mode the map rotates underneath the rider's chosen
    // avatar, keeping their identity screen-upright while exposing more road
    // ahead in the pitched perspective.
    updateNavigationPositionIcon();
  }

  function navigationCameraProjection() {
    if (!map || typeof google?.maps?.OverlayView !== 'function') return null;
    if (!navCameraProjectionOverlay) {
      // An empty overlay is the documented way to borrow the map's
      // projection for converting coordinates to screen pixels.
      navCameraProjectionOverlay = trackMapOverlay(new google.maps.OverlayView());
      navCameraProjectionOverlay.onAdd = () => {};
      navCameraProjectionOverlay.draw = () => {};
      navCameraProjectionOverlay.onRemove = () => {};
      navCameraProjectionOverlay.setMap(map);
    }
    return navCameraProjectionOverlay.getProjection?.() ?? null;
  }

  /** After the camera settles, check where the map really drew the rider and
   * nudge the learned correction so the next move lands on target. */
  function measureNavigationCameraFit(here, occlusion, aheadMeters, profile) {
    // Only learn from a settled camera on a visible page: a backgrounded or
    // locked page pauses the animation frames while this timer still fires.
    if (document.hidden || navCameraAnimationFrame !== undefined) return;
    // The layout (rotation, banner height) may have changed since the move.
    const current = navigationViewportOcclusion();
    if (!current
      || Math.abs(current.width - occlusion.width) > 2
      || Math.abs(current.height - occlusion.height) > 2
      || Math.abs(current.top - occlusion.top) > 2
      || Math.abs(current.bottom - occlusion.bottom) > 2) return;
    const point = navigationCameraProjection()?.fromLatLngToContainerPixel?.(new google.maps.LatLng(here.lat, here.lng));
    if (!point || !Number.isFinite(point.y) || !Number.isFinite(point.x)) return;
    // The camera puts the rider straight ahead of centre, so a real
    // projection reports them centred left-to-right. One that ignores the
    // map's rotation doesn't; learning from it would push the rider off
    // the clear band, so skip the sample.
    const sideways = Math.abs(point.x - occlusion.width / 2);
    if (sideways > 4 + 0.1 * Math.abs(point.y - occlusion.height / 2)) return;
    const metresPerPoint = navigationCamera.navigationMetresPerPoint(profile.zoom, here.lat);
    navCameraCorrection = navigationCamera.nextNavigationCameraCorrection(navCameraCorrection, {
      targetOffset: navigationCamera.navigationRiderScreenOffset(occlusion.height, occlusion.top, occlusion.bottom),
      measuredOffset: point.y - occlusion.height / 2,
      flatOffset: metresPerPoint > 0 ? aheadMeters / metresPerPoint : Number.NaN,
      pitch: profile.pitch,
    });
  }

  function showNavigationOverview() {
    if (!map || !navSteps.length) return;
    navFollowing = false;
    navCameraHeading = null;
    stopNavigationCameraAnimation();
    map.setHeading?.(0);
    map.setTilt?.(0);
    updateNavigationPositionIcon();
    const route = directionsRenderer?.getDirections?.()?.routes?.[0];
    // Pad by what the banner and bottom stack actually cover; the old fixed
    // 170/150 left the route's ends under a tall banner or the controls.
    const occlusion = navigationViewportOcclusion();
    if (route?.bounds) {
      let top = (occlusion?.top ?? 150) + 24;
      let bottom = (occlusion?.bottom ?? 130) + 24;
      // Leave at least 120px of map for the route itself.
      const available = (occlusion?.height ?? Number.POSITIVE_INFINITY) - 120;
      if (top + bottom > available && available > 0) {
        const scale = available / (top + bottom);
        top *= scale;
        bottom *= scale;
      }
      map.fitBounds?.(route.bounds, { top: Math.round(top), right: 70, bottom: Math.round(bottom), left: 70 });
    }
    updateNavigationControls();
  }

  function resumeNavigationFollowing() {
    navFollowing = true;
    updateNavigationControls();
    if (!latestDevicePosition || !navSteps[navStepIndex]) return;
    const here = {
      lat: latestDevicePosition.coords.latitude,
      lng: latestDevicePosition.coords.longitude,
    };
    navCurrentPosition = here;
    applyNavigationCamera(
      here,
      navSteps[navStepIndex],
      latestDevicePosition.coords.heading,
      positionSpeedMps(latestDevicePosition),
    );
  }

  /** Entry point — called from the destination card's real "Start"
   * button (see showDestinationCard above). Fetches the rider's live GPS
   * fix, requests a real route from it to the selected destination, and
   * hands off to applyRoute on success. */
  async function startInAppNavigation(location, label, plannedStops = []) {
    let position;
    try {
      // A curated start cannot be acknowledged from a cached position.
      // Ordinary point-to-point navigation retains its established behaviour.
      position = await currentPosition({ maximumAge: plannedStops.length ? 0 : 15000 });
    } catch {
      showToast('Location access is needed to start navigation.');
      return;
    }
    const origin = { lat: position.coords.latitude, lng: position.coords.longitude };
    const destination = { lat: location.lat(), lng: location.lng() };
    // When already at the start, do not route the rider around it again.
    // Match native's first-checkpoint handling using the current GPS fix.
    const accuracyMeters = Number(position.coords.accuracy);
    const startDistance = plannedStops.length ? metersBetween(origin, plannedStops[0]) : Infinity;
    // Coarse GPS can put someone inside the 140 m arrival circle before they
    // reach the start. Only skip it when the full reported uncertainty fits
    // inside that circle, and no later checkpoint is actually closer.
    const atStart = plannedStops.length > 0
      && position.coords.accuracy != null
      && Number.isFinite(accuracyMeters)
      && accuracyMeters >= 0
      && accuracyMeters <= CURATED_STOP_MAX_GPS_ACCURACY_M
      && startDistance + accuracyMeters <= CURATED_STOP_REACHED_RADIUS_M
      && !plannedStops.slice(1).some((later) => metersBetween(origin, later) < startDistance);
    const remainingStops = atStart ? plannedStops.slice(1) : plannedStops;
    // Resolves once Google has answered, so the place card's Start route
    // stays busy until the preview (or the route) is up.
    await new Promise((resolve) => getDirectionsService().route(
      // A new navigation selection must not inherit a fuel stop left over
      // from a previous journey. Only reroutes preserve existing stops.
      navigationRouteRequest(origin, destination, remainingStops, false),
      (result, status) => {
        resolve();
        if (status !== 'OK' || !result) {
          showToast('Couldn’t calculate the complete route. Try again.');
          return;
        }
        navStop = null;
        navCuratedFinishReplanAt = null;
        navCuratedStops = [...remainingStops];
        // The ways there first, as in Google Maps and Waze; a curated route
        // has its own plan, and a moving rider (Ride Safe) gets the fastest.
        if (!remainingStops.length && !syncMovementSafetyBanner()) showRoutePreview(result, destination, label, origin);
        else applyRoute(result, destination, label, { routeIndex: remainingStops.length ? 0 : fastestRouteIndex(result) });
      }
    ));
  }

  // Curated Routes lives in docs/routes.js, while this is the existing
  // turn-by-turn map engine. A dedicated event preserves every itinerary
  // point without exposing routing credentials or opening an external app.
  window.addEventListener('rider-comms:navigate-curated-route', (event) => {
    const detail = event.detail;
    const safePoint = (value) => {
      const lat = Number(value?.lat);
      const lng = Number(value?.lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) return null;
      return { lat, lng, label: typeof value?.label === 'string' ? value.label.slice(0, 100) : '' };
    };
    const end = safePoint(detail?.end);
    const stops = Array.isArray(detail?.stops) ? detail.stops.map(safePoint) : null;
    if (!end || !stops || stops.length < 1 || stops.length > 20 || stops.some((point) => !point)) {
      showToast('This route has invalid planned stops.');
      return;
    }
    navigate('map');
    if (!map || !window.google?.maps) {
      showToast('Map is still loading. Try starting the route again once it is ready.');
      return;
    }
    const label = typeof detail?.label === 'string' && detail.label.trim()
      ? detail.label.trim().slice(0, 120) : 'Scenic route';
    void startInAppNavigation(new google.maps.LatLng(end.lat, end.lng), label, stops);
  });

  // Navigation now extends the real app surface through the installed-iPhone
  // bottom safe area. Do not recolour browser/system chrome to hide a gap.
  function applyRoute(result, destination, label, { preserveMute = false, routeNotice = null, routeIndex = 0 } = {}) {
    const leg = routeTrip(result.routes[routeIndex]);
    if (!leg) { showToast('Couldn’t calculate a route. Try again.'); return; }
    stopNavigationCameraAnimation();
    getDirectionsRenderer().setDirections(result);
    getDirectionsRenderer().setRouteIndex?.(routeIndex);
    navTrafficScale = leg.duration?.value > 0 && leg.duration_in_traffic?.value > 0 ? leg.duration_in_traffic.value / leg.duration.value : 1;
    const traffic = $('#navTraffic');
    if (traffic) {
      const text = navigationGuidance.routeTrafficDelayText(routeLegSeconds(leg), leg.duration?.value);
      traffic.textContent = text;
      traffic.hidden = !text;
    }
    navSteps = leg.steps;
    const routePath = combineNavigationCameraPaths(...navSteps.map((step) => navigationStepPath(step)));
    renderNavigationRouteLine(routePath);
    navPuckPath = navigationPuck.buildNavigationPathIndex(routePath.map((point) => ({ lat: point.lat, lon: point.lng })));
    navPuckAlongMeters = null;
    navRouteLineFromMeters = null;
    navStepIndex = 0;
    navArrowKey = null;
    navLastAnnouncedStep = -1;
    navPromptTargetIndex = -1;
    navPromptStage = 0;
    navLastNowPromptStep = -1;
    navOffRouteSince = null;
    navFollowing = true;
    // Settings → Voice and sound decides whether a new route starts muted.
    if (!preserveMute) navMuted = state.spokenDirections === false;
    navCurrentPosition = null;
    navCurrentAccuracyMeters = null;
    navCurrentSpeedMps = latestDevicePosition ? positionSpeedMps(latestDevicePosition) : null;
    if (!preserveMute) {
      navCameraHeading = null;
      navTrip = navigationPuck.startNavigationTrip(Date.now());
    }
    navDestination = { ...destination, label };
    hideDestinationCard();
    destinationMarker?.setMap(null);
    destinationMarker = trackMapOverlay(new google.maps.Marker({
      map,
      position: destination,
      title: label ? `Destination: ${label}` : 'Route destination',
      icon: routeFinishIcon(),
      zIndex: 11,
    }));
    // Any POI category the rider had tapped before starting nav (fuel,
    // parking, food…) leaves its markers on the map otherwise — clutter
    // that has nothing to do with the route and makes driving mode look
    // like the ordinary browsing map with a banner stuck on top of it,
    // not a dedicated turn-by-turn view.
    clearPoiMarkers();
    $('#hazardCard').hidden = true;
    $('#riderCard').hidden = true;
    // A dedicated driving mode, not a banner bolted onto the browsing map:
    // the search bar, POI chips, bottom tab bar and "go live" control all
    // disappear (see the .nav-mode rules in app.css) so the only things on
    // screen are the route, the turn card, the ETA bar, and the controls a
    // rider actually needs mid-drive (report hazard, mute guidance, route overview/follow, end nav).
    $('#app').classList.add('nav-mode');
    void keepScreenOnForNavigation(true);
    if (!fasterRouteTimer) fasterRouteTimer = setInterval(checkForFasterRoute, navigationGuidance.FASTER_ROUTE_CHECK_MS);
    renderMapChrome();
    watchNavigationOverlayGeometry();
    setNavigationTrafficVisible(true);
    // Populate the first real maneuver before revealing the live region so
    // assistive technology does not announce the placeholder and then the
    // instruction back-to-back.
    renderNavStep();
    $('#navBanner').hidden = false;
    $('#navSpeedBadge').hidden = false;
    $('#navSummary').hidden = false;
    requestAnimationFrame(syncNavigationOverlayGeometry);
    updateNavigationPositionIcon();
    updateNavigationControls();
    startNavTracking();
    if (routeNotice) setNavStatusNotice(routeNotice, { tone: 'info', clearAfterMs: 4000 });
    if (latestDevicePosition && navSteps[0]) {
      const here = { lat: latestDevicePosition.coords.latitude, lng: latestDevicePosition.coords.longitude };
      navCurrentPosition = here;
      applyNavigationCamera(
        here,
        navSteps[0],
        latestDevicePosition.coords.heading,
        positionSpeedMps(latestDevicePosition),
      );
    }
  }

  let navStatusNoticeTimer;

  // The trip card (Google Maps' swipe-up sheet): the turns left, Add stop,
  // Share ETA and End. Parked only: Ride Safe closes it and hides the handle.
  function renderNavTripTurns() {
    const list = $('#navTripTurns');
    if (!list) return;
    const upcoming = navSteps.slice(navStepIndex + 1);
    const rows = upcoming.map((step) => `<li><span>${escapeHtml(stripHtml(step.instructions))}</span><em>${escapeHtml(formatNavDistance(step.distance.value))}</em></li>`);
    rows.push(`<li class="arrive"><span>Arrive at ${escapeHtml(navDestination?.label || 'your destination')}</span></li>`);
    list.innerHTML = rows.join('');
  }

  function setNavTripDetailsOpen(open) {
    const details = $('#navTripDetails');
    const toggle = $('#navTripToggle');
    if (!details || !toggle) return;
    const show = open && navSteps.length > 0 && !syncMovementSafetyBanner();
    if (show) renderNavTripTurns();
    // With a stop on the way, Add stop becomes Skip it (native: onSkipStop).
    $('#navTripAddStop').hidden = Boolean(navStop);
    const skip = $('#navTripSkipStop');
    if (skip) {
      skip.hidden = !navStop;
      skip.setAttribute('aria-label', navStop ? `Skip the stop at ${navStop.label}` : 'Skip stop');
    }
    details.hidden = !show;
    $('#app').classList.toggle('nav-trip-open', show);
    toggle.setAttribute('aria-expanded', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide trip details' : 'Show trip details');
  }

  async function shareNavigationEta() {
    if (!Number.isFinite(navRemainingSeconds)) return;
    const text = navigationGuidance.navigationEtaShareText(navDestination?.label || '', formatArrivalTime(navRemainingSeconds), navRemainingMeters || 0, state.unit);
    try {
      if (navigator.share) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); showToast('ETA copied. Paste it to share.'); }
      haptic('success');
    } catch (error) {
      if (error?.name !== 'AbortError') showToast('Couldn’t share your ETA. Try again.');
    }
  }

  /** `info` notices (a successful reroute) are styled neutrally and clear
   * themselves; warnings stay until the problem is resolved. */
  function setNavStatusNotice(message, { tone = 'warning', clearAfterMs = 0 } = {}) {
    navStatusNotice = message || null;
    clearTimeout(navStatusNoticeTimer);
    const notice = $('#navGpsNotice');
    if (notice) {
      notice.textContent = navStatusNotice || '';
      notice.hidden = !navStatusNotice;
      notice.dataset.tone = tone;
    }
    if (navStatusNotice && clearAfterMs > 0) {
      const shown = navStatusNotice;
      navStatusNoticeTimer = setTimeout(() => {
        if (navStatusNotice === shown) setNavStatusNotice(null);
      }, clearAfterMs);
    }
    requestAnimationFrame(syncNavigationOverlayGeometry);
  }

  function setNavGpsIssue(message) {
    if (navGpsIssue === message && navStatusNotice === message) return;
    navGpsIssue = message;
    navOffRouteSince = null;
    navCurrentAccuracyMeters = null;
    navCurrentSpeedMps = null;
    renderNavSpeed();
    renderNavigationRoadAhead();
    setNavStatusNotice(message);
  }

  function clearNavGpsIssue() {
    if (!navGpsIssue) return;
    navGpsIssue = null;
    setNavStatusNotice(null);
    if (navSteps.length) showToast('GPS signal restored.');
  }

  function handleNavPositionError(error) {
    if (!navSteps.length) return;
    setNavGpsIssue(error?.code === 1 ? NAV_GPS_PERMISSION_NOTICE : NAV_GPS_UNAVAILABLE_NOTICE);
  }

  function startNavTracking() {
    stopNavTracking();
    navLastFixAt = Date.now();
    setNavStatusNotice(null);
    if (!navigator.geolocation) {
      setNavGpsIssue(NAV_GPS_UNAVAILABLE_NOTICE);
      return;
    }
    navWatchId = navigator.geolocation.watchPosition(handleNavPosition, handleNavPositionError, {
      enableHighAccuracy: true,
      // Never a cached fix: a few seconds' old position puts the puck tens
      // of metres behind a moving rider.
      maximumAge: 0,
      timeout: 15000,
    });
    navGpsWatchdog = setInterval(() => {
      // Waiting at lights brings no new fix, but the arrival time still
      // moves on with the clock.
      if (navSteps.length && Number.isFinite(navRemainingSeconds)) $('#navArrival').textContent = formatArrivalTime(navRemainingSeconds);
      if (!navSteps.length || navGpsIssue || !navLastFixAt) return;
      if (Date.now() - navLastFixAt > NAV_GPS_STALE_MS) setNavGpsIssue(NAV_GPS_STALE_NOTICE);
    }, NAV_GPS_CHECK_MS);
  }

  function stopNavTracking() {
    if (navWatchId !== undefined) {
      navigator.geolocation?.clearWatch(navWatchId);
      navWatchId = undefined;
    }
    clearInterval(navGpsWatchdog);
    navGpsWatchdog = undefined;
    navLastFixAt = 0;
    navGpsIssue = null;
    setNavStatusNotice(null);
  }

  function handleNavPosition(position) {
    navLastFixAt = Date.now();
    clearNavGpsIssue();
    if (!navSteps.length) return;
    navCurrentSpeedMps = positionSpeedMps(position);
    renderNavSpeed();
    if (navRerouting) return;
    const raw = { lat: position.coords.latitude, lng: position.coords.longitude };
    if (navTrip) {
      navTrip = navigationPuck.recordNavigationTripFix(navTrip, { lat: raw.lat, lon: raw.lng, accuracyMeters: position.coords.accuracy });
    }
    navCurrentAccuracyMeters = Number.isFinite(position.coords.accuracy)
      ? Number(position.coords.accuracy)
      : null;
    // Snap the fix onto the route and carry it forward by the rider's speed
    // (see shared/src/navigationPuck.ts). Off-route checks keep the raw fix.
    const placed = placeNavigationPuck(position);
    const here = placed.now;
    checkNavStopReached(here);
    checkCuratedStopReached(raw);
    navCurrentPosition = here;

    let effectiveIndex = navStepIndex;
    while (effectiveIndex < navSteps.length - 1) {
      const step = navSteps[effectiveIndex];
      const next = navSteps[effectiveIndex + 1];
      const stepEnd = { lat: step.end_location.lat(), lng: step.end_location.lng() };
      const reachedStepEnd = metersBetween(here, stepEnd) <= NAV_STEP_ARRIVAL_RADIUS_M;
      const alreadyOnNextStep = distanceToPathMeters(here, navigationStepPath(next)) <= NAV_STEP_ARRIVAL_RADIUS_M * 1.5;
      if (!reachedStepEnd && !alreadyOnNextStep) break;
      effectiveIndex += 1;
    }

    const lastStep = navSteps[navSteps.length - 1];
    const lastEnd = { lat: lastStep.end_location.lat(), lng: lastStep.end_location.lng() };
    // Arrived: at the end point, or parked close to it (shared
    // navigationArrival). Curated routes keep their own checkpoint rules.
    const arrival = effectiveIndex === navSteps.length - 1 && navCuratedStops.length === 0
      ? navigationGuidance.navigationArrival({
        distanceMeters: metersBetween(here, lastEnd),
        rawDistanceMeters: metersBetween(raw, lastEnd),
        accuracyMeters: navCurrentAccuracyMeters,
        speedMps: positionSpeedMps(position),
        nowMs: position.timestamp || Date.now(),
        stoppedSinceMs: navArrivalStoppedSince,
      })
      : null;
    navArrivalStoppedSince = arrival?.stoppedSinceMs ?? null;
    if (arrival?.arrived) {
      finishNavigation(true);
      return;
    }
    if (effectiveIndex === navSteps.length - 1 && metersBetween(here, lastEnd) <= NAV_STEP_ARRIVAL_RADIUS_M) {
      if (navCuratedStops.length === 0) {
        finishNavigation(true);
        return;
      }
      // Curated destinations are not a shortcut around unfinished checkpoints.
      // Only a reliable raw fix near the finish may initiate recovery; the
      // snapped map puck alone is not evidence that the rider has arrived.
      const atFinish = navCurrentAccuracyMeters != null && navCurrentAccuracyMeters >= 0
        && navCurrentAccuracyMeters <= CURATED_STOP_MAX_GPS_ACCURACY_M
        && metersBetween(raw, lastEnd) + navCurrentAccuracyMeters <= CURATED_STOP_REACHED_RADIUS_M;
      const previous = navCuratedFinishReplanAt;
      if (atFinish && !navRerouting
        && (previous === null || Date.now() - previous >= CURATED_FINISH_REPLAN_COOLDOWN_MS)) {
        navCuratedFinishReplanAt = Date.now();
        navOffRouteSince = null;
        const count = navCuratedStops.length;
        rerouteFromCurrentPosition(raw, `${count} planned ${count === 1 ? 'stop' : 'stops'} remaining. Recalculating…`);
      }
      return;
    }

    if (effectiveIndex !== navStepIndex) navStepIndex = effectiveIndex;
    const step = navSteps[navStepIndex];
    renderNavStep();
    maybeSpeakUpcomingNavigationPrompt(here, step);
    applyNavigationCamera(placed.target, step, placed.heading, navCurrentSpeedMps, NAV_PUCK_GLIDE_MS);
    checkOffRoute(raw, step, navSteps[navStepIndex + 1], navCurrentAccuracyMeters);
  }

  /** Places the navigation puck for a new fix and returns where it is now
   * and where it will be when the next fix is due. */
  function placeNavigationPuck(position) {
    const coords = position.coords;
    const speed = positionSpeedMps(position);
    const raw = { lat: coords.latitude, lng: coords.longitude };
    if (!navigationPuck || !navPuckPath) {
      userMapMarker?.setPosition?.(raw);
      navPuckTravelHeading = navigationPuck?.navigationPuckTravelHeading(false, null, coords.heading, speed) ?? null;
      return { now: raw, target: raw, heading: coords.heading };
    }
    const nowMs = Date.now();
    const match = navigationPuck.matchFixToPath(navPuckPath, {
      lat: coords.latitude,
      lon: coords.longitude,
      accuracyMeters: coords.accuracy,
      headingDegrees: coords.heading,
      speedMps: speed,
    }, navPuckAlongMeters);
    navPuckAlongMeters = match.distanceAlongMeters;
    if (match.snapped) trimNavigationRouteLine(match.distanceAlongMeters);
    const age = navigationPuck.navigationFixAgeSeconds(position.timestamp, nowMs);
    const current = navigationPuck.predictNavigationPuck(navPuckPath, match, speed, age);
    const ahead = navigationPuck.predictNavigationPuck(navPuckPath, match, speed, age + NAV_PUCK_GLIDE_MS / 1000);
    const now = { lat: current.lat, lng: current.lon };
    const target = { lat: ahead.lat, lng: ahead.lon };
    if (userMapMarker) {
      if (!navPuckPlaced) {
        snapMarkerTo('self-nav', userMapMarker, now);
        navPuckPlaced = true;
      }
      glideMarkerTo('self-nav', userMapMarker, target, NAV_PUCK_GLIDE_MS, nowMs);
    }
    // On the route, its direction is steadier than the GPS course.
    const heading = match.snapped && Number.isFinite(ahead.bearingDegrees) ? ahead.bearingDegrees : coords.heading;
    navPuckTravelHeading = navigationPuck.navigationPuckTravelHeading(match.snapped, ahead.bearingDegrees, coords.heading, speed);
    return { now, target, heading };
  }

  /** Off the route for longer than the grace period reroutes. A fix too
   * uncertain to judge (shared navigationRouteStatus) leaves the timer as is. */
  function checkOffRoute(here, step, nextStep, accuracyMeters) {
    const status = navigationPuck.navigationRouteStatus(
      distanceToPathMeters(here, navigationStepPath(step)),
      nextStep ? distanceToPathMeters(here, navigationStepPath(nextStep)) : null,
      accuracyMeters,
    );
    if (status === 'unknown') return;
    if (status === 'off') {
      if (!navOffRouteSince) navOffRouteSince = Date.now();
      // Shorter at speed (shared navigationOffRouteGraceMs), as Google Maps
      // and Waze recalculate within seconds of a missed exit.
      else if (Date.now() - navOffRouteSince > navigationPuck.navigationOffRouteGraceMs(navCurrentSpeedMps)) {
        navOffRouteSince = null;
        void rerouteFromCurrentPosition(here);
      }
    } else {
      navOffRouteSince = null;
    }
  }

  /** Real reroute — off-route for more than the grace period triggers a
   * fresh DirectionsService request from the rider's current position,
   * same as Waze recalculating after a missed turn. Best-effort: if the
   * reroute request itself fails, the rider just keeps following the
   * stale route/step they were already on rather than losing navigation
   * entirely. */
  async function rerouteFromCurrentPosition(here, notice = 'Rerouting…') {
    if (!navDestination || navRerouting) return;
    navRerouting = true;
    if (notice === 'Rerouting…') {
      // Preserve ordinary missed-turn guidance and its existing safety audit.
      setNavStatusNotice('Rerouting…');
      if (!navMuted) speak('Rerouting.');
    } else {
      setNavStatusNotice(notice);
      if (!navMuted) speak(notice);
    }
    getDirectionsService().route(
      navigationRouteRequest(here, { lat: navDestination.lat, lng: navDestination.lng }),
      (result, status) => {
        navRerouting = false;
        if (status !== 'OK' || !result) {
          setNavStatusNotice('Couldn’t reroute. Continue with caution.');
          return;
        }
        applyRoute(
          result,
          { lat: navDestination.lat, lng: navDestination.lng },
          navDestination.label,
          { preserveMute: true, routeNotice: 'Route updated.' },
        );
      }
    );
  }

  // Like Waze: every few minutes, ask for the way from here with live
  // traffic, and switch when it saves enough (shared fasterRouteSavingSeconds),
  // saying so rather than asking for a tap (native: useInAppNavigation).
  let fasterRouteTimer = null;
  function checkForFasterRoute() {
    if (navRerouting || !navDestination || !navCurrentPosition || !Number.isFinite(navRemainingSeconds)) return;
    const destination = { lat: navDestination.lat, lng: navDestination.lng };
    const remaining = navRemainingSeconds;
    const label = navDestination.label;
    getDirectionsService().route(navigationRouteRequest(navCurrentPosition, destination), (result, status) => {
      if (status !== 'OK' || !result || navRerouting || !navDestination) return;
      const saving = navigationGuidance.fasterRouteSavingSeconds(remaining, routeLegSeconds(routeTrip(result.routes[0])));
      if (saving <= 0) return;
      const announcement = navigationGuidance.fasterRouteAnnouncement(saving);
      applyRoute(result, destination, label, { preserveMute: true, routeNotice: announcement });
      if (!navMuted) speak(announcement);
    });
  }

  const STOP_KINDS = [
    { key: 'petrol', label: 'Petrol', query: 'petrol station' },
    { key: 'cafes', label: 'Cafés', query: 'cafe' },
    { key: 'food', label: 'Food', query: 'restaurant' },
  ];
  let stopSearch = 0;

  function navHere() {
    if (navCurrentPosition) return navCurrentPosition;
    return latestDevicePosition ? { lat: latestDevicePosition.coords.latitude, lng: latestDevicePosition.coords.longitude } : null;
  }

  /** Petrol, cafés or food along the rest of the route, ordered by what each
   * adds (shared routeAheadPath and stopsOnTheWay). */
  async function renderStopsOnTheWay(kindKey) {
    const list = $('#stopList');
    const kind = STOP_KINDS.find((entry) => entry.key === kindKey) || STOP_KINDS[0];
    const planning = !navSteps.length ? routePreview : null;
    if (!list || (!navSteps.length && !planning)) return;
    const search = ++stopSearch;
    list.innerHTML = '<p class="caption">Searching along the route…</p>';
    let path = [];
    let remainingSeconds = navRemainingSeconds;
    if (planning) {
      // Before Start: along the whole of the way shown.
      const way = planning.result.routes[planning.index];
      path = routePathOf(way).map((point) => ({ lat: point.lat, lon: point.lng }));
      remainingSeconds = routeLegSeconds(routeTrip(way));
    } else {
      const here = navHere();
      const points = navSteps.flatMap((step) => navigationStepPath(step)).map((point) => ({ lat: point.lat, lon: point.lng }));
      path = here ? navigationGuidance.routeAheadPath(points, { lat: here.lat, lon: here.lng }) : [];
    }
    let stops = [];
    try {
      if (path.length >= 2) ({ places: stops } = await apiFetch('POST', '/places/along-route', { query: kind.query, path }));
    } catch {
      if (search === stopSearch) list.innerHTML = '<p class="caption">Couldn’t search along the route. Try again.</p>';
      return;
    }
    if (search !== stopSearch || !$('#stopList')) return;
    const ordered = navigationGuidance.stopsOnTheWay(stops || [], remainingSeconds);
    if (!ordered.length) {
      list.innerHTML = `<p class="caption">No ${escapeHtml(kind.label.toLowerCase())} found along the rest of the route.</p>`;
      return;
    }
    list.innerHTML = ordered.map(({ place, text }, index) => `<button type="button" data-stop-index="${index}" aria-label="${escapeHtml([place.name, place.address, text].filter(Boolean).join(', '))}"><span><strong>${escapeHtml(place.name)}</strong>${place.address ? `<small>${escapeHtml(place.address)}</small>` : ''}</span>${text ? `<em>${escapeHtml(text)}</em>` : ''}</button>`).join('');
    $$('[data-stop-index]', list).forEach((button) => button.addEventListener('click', () => {
      closeSheet();
      const { place } = ordered[Number(button.dataset.stopIndex)];
      if (planning && routePreview === planning) addRoutePreviewStop(place);
      else addNavStop(place);
    }));
  }

  /** Not stopping after all: drop the stop and route straight on, so
   * reroutes stop steering back to it (native: skipNavigationStop). */
  function skipNavStop() {
    const here = navHere();
    const stop = navStop;
    if (!stop || !navDestination || !here) return;
    navStop = null;
    const destination = { lat: navDestination.lat, lng: navDestination.lng };
    const label = navDestination.label;
    navRerouting = true;
    getDirectionsService().route(navigationRouteRequest(here, destination), (result, status) => {
      navRerouting = false;
      if (status !== 'OK' || !result) {
        navStop = stop;
        setNavStatusNotice('Couldn’t skip that stop. Try again.');
        return;
      }
      const skipped = `Skipped ${stop.label}.`;
      applyRoute(result, destination, label, { preserveMute: true, routeNotice: skipped });
      if (!navMuted) speak(skipped);
    });
  }

  /** Before Start: the ways there again, through the stop. */
  function addRoutePreviewStop(place) {
    if (!routePreview) return;
    haptic('select');
    replanRoutePreview(routePreview.style, null, { lat: place.lat, lng: place.lon, label: place.name });
  }

  /** Routes through a stop on the way, keeping the destination. */
  function addNavStop(place) {
    const here = navHere();
    if (!navDestination || !here) return;
    const previous = navStop;
    navStop = { lat: place.lat, lng: place.lon, label: place.name };
    const destination = { lat: navDestination.lat, lng: navDestination.lng };
    const label = navDestination.label;
    navRerouting = true;
    getDirectionsService().route(navigationRouteRequest(here, destination), (result, status) => {
      navRerouting = false;
      if (status !== 'OK' || !result) {
        navStop = previous;
        setNavStatusNotice('Couldn’t add that stop. Try again.');
        return;
      }
      const added = `Stop added: ${place.name}.`;
      applyRoute(result, destination, label, { preserveMute: true, routeNotice: added });
      if (!navMuted) speak(added);
    });
  }

  /** Only advance the next planned checkpoint on a reliable raw GPS fix.
   * Missed turns never silently remove remaining scenic-route waypoints. */
  function checkCuratedStopReached(here) {
    const next = navCuratedStops[0];
    if (!next || navCurrentAccuracyMeters == null
      || navCurrentAccuracyMeters < 0 || navCurrentAccuracyMeters > CURATED_STOP_MAX_GPS_ACCURACY_M
      || metersBetween(here, next) > CURATED_STOP_REACHED_RADIUS_M) return;
    // Do not count an earlier stop as passed if a nearby later stop is
    // actually closer to this GPS fix. Small waypoint gaps can overlap
    // the arrival tolerance; avoid silently skipping the itinerary.
    const nextDistance = metersBetween(here, next);
    if (navCuratedStops.slice(1).some((later) => metersBetween(here, later) < nextDistance)) return;
    navCuratedStops.shift();
    const reached = `Passed ${next.label || 'the planned stop'}.`;
    setNavStatusNotice(reached, { tone: 'info', clearAfterMs: 5000 });
    if (!navMuted) speak(reached);
  }

  /** At the stop: say so, and route straight on from here. */
  function checkNavStopReached(here) {
    if (!navStop || distanceToPathMeters(here, [navStop, navStop]) > NAV_STOP_REACHED_RADIUS_M) return;
    const reached = `You’ve reached ${navStop.label}.`;
    navStop = null;
    setNavStatusNotice(reached, { tone: 'info', clearAfterMs: 6000 });
    if (!navMuted) speak(reached);
  }

  function finishNavigation(arrived) {
    const announceArrival = Boolean(arrived && !navMuted);
    const arrival = arrived && navTrip ? {
      label: navDestination?.label || '',
      seconds: navigationPuck.navigationTripSeconds(navTrip, Date.now()),
      distanceMeters: navTrip.distanceMeters,
    } : null;
    navTrip = null;
    stopNavigationCameraAnimation();
    stopNavTracking();
    directionsRenderer?.setMap(null);
    clearNavigationRouteLine();
    destinationMarker?.setMap(null);
    destinationMarker = undefined;
    navSteps = [];
    navPuckPath = null;
    navPuckAlongMeters = null;
    navRouteLineFromMeters = null;
    navPuckPlaced = false;
    navPuckTravelHeading = null;
    removeAnimatedMarker('self-nav');
    navStepIndex = 0;
    navDestination = null;
    navLastAnnouncedStep = -1;
    navPromptTargetIndex = -1;
    navPromptStage = 0;
    navLastNowPromptStep = -1;
    navOffRouteSince = null;
    navRerouting = false;
    navFollowing = true;
    navMuted = false;
    navCurrentPosition = null;
    navCurrentAccuracyMeters = null;
    navCurrentSpeedMps = null;
    navCameraHeading = null;
    clearTimeout(navCameraFitTimer);
    const roadAhead = $('#navRoadAhead');
    if (roadAhead) {
      roadAhead.hidden = true;
      roadAhead.replaceChildren();
    }
    renderMapHazards(true);
    map?.setHeading?.(0);
    map?.setTilt?.(0);
    setNavigationTrafficVisible(false);
    userMapMarker?.setIcon?.(riderAvatarMapIcon(state.profile, true));
    updateNavigationControls();
    $('#navBanner').hidden = true;
    $('#navSpeedBadge').hidden = true;
    $('#navSummary').hidden = true;
    setNavTripDetailsOpen(false);
    navRemainingMeters = null;
    $('#app').style.removeProperty('--nav-banner-height');
    $('#app').classList.remove('nav-mode');
    void keepScreenOnForNavigation(false);
    clearInterval(fasterRouteTimer);
    fasterRouteTimer = null;
    navTrafficScale = 1;
    navStop = null;
    navArrivalStoppedSince = null;
    navCuratedStops = [];
    navCuratedFinishReplanAt = null;
    const traffic = $('#navTraffic');
    if (traffic) traffic.hidden = true;
    renderMapChrome();
    if (arrived) {
      if (arrival) showArrivalCard(arrival);
      else showToast('You’ve arrived.');
      if (announceArrival) speak('You’ve arrived.');
    }
  }

  /** "You’ve arrived", the place, and the ride's time and distance. */
  function showArrivalCard({ label, seconds, distanceMeters }) {
    const card = $('#destinationCard');
    card.innerHTML = `<div class="destination-card-head"><span class="destination-card-icon" aria-hidden="true"><svg><use href="#i-flag"/></svg></span><div class="rider-card-copy"><strong>You’ve arrived</strong>${label ? `<span>${escapeHtml(label)}</span>` : ''}</div></div><p class="arrival-stats">${escapeHtml(`${formatNavDuration(seconds)} · ${formatNavDistance(distanceMeters)}`)}</p><div class="destination-card-actions"><button type="button" class="destination-primary-action" data-dismiss-arrival><strong>Done</strong></button></div>`;
    card.dataset.arrival = 'true';
    card.setAttribute('role', 'status');
    card.hidden = false;
    $('[data-dismiss-arrival]', card).addEventListener('click', () => {
      hideDestinationCard();
    });
  }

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
  function clearAuthFocus() {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
  }

  /** The start-up splash covers the page from first paint until there is
   * something real to show: the sign-in screen, or the Google map's first
   * tiles, so riders never see the plain fallback map flash past. */
  function hideLaunchSplash() {
    clearTimeout(launchSplashTimer);
    const splash = $('#launchSplash');
    if (!splash || splash.hidden || splash.classList.contains('leaving')) return;
    splash.classList.add('leaving');
    setTimeout(() => { splash.hidden = true; }, 280);
  }

  function showAuthScreen(withSplash = false) {
    clearAuthFocus();
    hideLaunchSplash();
    $('#app').hidden = true;
    $('#authScreen').hidden = false;
    document.documentElement.classList.add('auth-open');
    const splash = $('#authSplash');
    if (!splash) return;
    clearTimeout(authSplashTimer);
    splash.hidden = !withSplash;
    if (withSplash) {
      authSplashTimer = setTimeout(() => {
        splash.hidden = true;
        clearAuthFocus();
      }, 900);
    }
  }

  /** Blocking agreement for accounts created before the current Terms (or
   * after they change). Resolves once the rider agrees; signing out reloads. */
  function requireTermsAgreement(version) {
    return new Promise((resolve) => {
      const gate = document.createElement('div');
      gate.className = 'terms-gate';
      gate.setAttribute('role', 'dialog');
      gate.setAttribute('aria-modal', 'true');
      gate.setAttribute('aria-labelledby', 'termsGateTitle');
      gate.innerHTML = `
        <div class="terms-gate-card">
          <h1 id="termsGateTitle">Updated terms</h1>
          <p>To keep riding with others on Rider Comms, read and agree to our Terms of Service and Community Guidelines. Abusive or objectionable content and behaviour aren’t tolerated, and anyone can report or block another rider.</p>
          <p class="terms-gate-links"><a href="terms.html" target="_blank" rel="noopener">Terms of Service</a><a href="guidelines.html" target="_blank" rel="noopener">Community Guidelines</a><a href="privacy.html" target="_blank" rel="noopener">Privacy Policy</a></p>
          <p class="inline-error" role="alert" hidden></p>
          <button type="button" class="button primary wide" data-terms-agree>I agree</button>
          <button type="button" class="button secondary wide" data-terms-signout>Sign out</button>
        </div>`;
      document.body.append(gate);
      const agree = gate.querySelector('[data-terms-agree]');
      const errorEl = gate.querySelector('.inline-error');
      agree.focus();
      agree.addEventListener('click', async () => {
        agree.disabled = true;
        errorEl.hidden = true;
        try {
          await apiFetch('POST', '/auth/accept-terms', { version });
          gate.remove();
          resolve();
        } catch {
          errorEl.textContent = 'Couldn’t save your agreement. Check your connection and try again.';
          errorEl.hidden = false;
          agree.disabled = false;
        }
      });
      gate.querySelector('[data-terms-signout]').addEventListener('click', async () => {
        try { await apiFetch('POST', '/auth/logout'); } catch { /* Local sign-out still completes. */ }
        clearSession();
        location.reload();
      });
    });
  }

  function hideAuthScreen() {
    clearTimeout(authSplashTimer);
    const splash = $('#authSplash');
    if (splash) splash.hidden = true;
    $('#authScreen').hidden = true;
    $('#app').hidden = false;
    document.documentElement.classList.remove('auth-open');
    // Auth is a fixed full-screen surface; once the real app shell becomes
    // visible, resample after paint so a cold-start standalone launch does not
    // keep the shorter pre-auth WebKit viewport until the user rotates.
    settleViewportEnvironment();
  }

  const AUTH_ERROR_MESSAGES = {
    username_taken: 'That username is already taken.',
    email_taken: 'That email is already registered.',
    invalid_username: 'Use 3–20 letters, numbers, or underscores.',
    invalid_email: 'Enter a valid email address.',
    weak_password: 'Use a password between 8 and 128 characters, including at least one special character (for example, ! or #).',
    invalid_credentials: 'The username or password is incorrect.',
    account_suspended: 'This account has been suspended for breaking the community rules. Contact support if you think this is a mistake.',
    invalid_token: 'That reset code is invalid or has already been used.',
    expired_token: 'That reset code has expired. Request a new one.',
    rate_limited: 'Too many attempts. Wait a moment and try again.',
    network_error: 'Couldn’t reach Rider Comms. Check your connection and try again.',
    timed_out: 'The request timed out. Check your connection and try again.',
    terms_not_accepted: 'Confirm you’re 16 or older and agree to the Terms of Service and Community Guidelines to create an account.',
    objectionable_username: 'That username isn’t allowed. Choose another.',
    signups_paused: 'New accounts are paused for a short while. Try again later.',
  };

  function authErrorMessage(error) {
    const code = error instanceof ApiError ? error.body?.error : undefined;
    if (AUTH_ERROR_MESSAGES[code]) return AUTH_ERROR_MESSAGES[code];
    return error instanceof ApiError && error.status >= 500
      ? 'Rider Comms isn’t responding right now. Try again in a moment.'
      : 'That didn’t work. Try again.';
  }

  function applyAuthenticatedIdentity(riderId, username) {
    state.profile.riderId = riderId;
    if (!state.profile.displayName) state.profile.displayName = username;
    if (!state.profile.handle) state.profile.handle = `@${username}`;
    persist();
  }

  function applyRemoteProfile(profile) {
    state.profile.riderId = profile.riderId;
    state.profile.displayName = profile.displayName;
    state.profile.handle = profile.handle;
    state.profile.avatarId = profile.avatarId || 'ember';
    state.profile.zoneTier = planTier(profile.zoneTier);
    state.profile.unitSystem = profile.unitSystem === 'km' ? 'km' : 'mi';
    state.profile.notifyNearby = Boolean(profile.notifyNearby);
    state.profile.notifyInvites = Boolean(profile.notifyInvites);
    state.profile.notifyChat = Boolean(profile.notifyChat);
    state.profile.notifyUpdates = profile.notifyUpdates !== false;
    state.unit = state.profile.unitSystem;
    state.profile.instagram = profile.instagramUsername;
    state.profile.tiktok = profile.tiktokUsername;
    state.profile.bio = typeof profile.bio === 'string' ? profile.bio : '';
    state.profile.instagramVisibility = profile.instagramVisibility;
    state.profile.tiktokVisibility = profile.tiktokVisibility;
    state.profile.shareLocation = profile.shareLocation;
    persist();
    renderProfile();
    renderMapStatus();
  }

  /** Throwing profile snapshot used by the durable social event loop. */
  async function refreshProfileAuthoritative() {
    const profile = await apiFetch('GET', `/riders/${encodeURIComponent(state.profile.riderId)}/profile`);
    applyRemoteProfile(profile);
  }

  /** UI/startup wrapper keeps the existing non-fatal profile-load behavior. */
  async function loadProfile() {
    try {
      await refreshProfileAuthoritative();
      return true;
    } catch {
      showToast('Couldn’t load your profile. Check your connection.');
      return false;
    }
  }

  /**
   * Replaces the backend's generic default profile ('Rider' / '@rider')
   * with one derived from the username just chosen at signup — the
   * account is brand new, so there is nothing real to overwrite yet.
   */
  async function seedProfileFromUsername(username) {
    try {
      const profile = await apiFetch('PUT', `/riders/${encodeURIComponent(state.profile.riderId)}/profile`, {
        displayName: username,
        handle: `@${username}`,
      });
      applyRemoteProfile(profile);
    } catch (error) {
      // Non-fatal — the account still exists and works with the backend's
      // own default profile; the rider can fix the name later in Settings.
      // Logged loudly (not just swallowed) since a silent failure here is
      // exactly how an account ends up permanently stuck on the generic
      // "Rider"/"@rider" default with no visible trace of why.
      console.warn('[rider-comms] Couldn’t seed a real display name after signup', error);
      showToast('Account created. Add your name in Edit profile.');
    }
  }

  async function doLogin(username, password) {
    const errorEl = $('#loginError');
    const button = $('#loginSubmit');
    errorEl.hidden = true;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Logging in…';
    try {
      const result = await apiFetch('POST', '/auth/login', { username, password, deviceName: 'Rider Comms PWA' });
      saveSession({ riderId: result.riderId, token: result.token, emailVerified: Boolean(result.emailVerified) }, $('#rememberMe')?.checked !== false);
      applyAuthenticatedIdentity(result.riderId, username);
      // A newly authenticated rider may already belong to a ride on another
      // device. Reconcile before enabling ride location or voice in the UI.
      state.activeRide = null;
      await refreshActiveRide();
      hideAuthScreen();
      startApp();
      loadProfile();
    } catch (error) {
      errorEl.textContent = authErrorMessage(error);
      errorEl.hidden = false;
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Sign in';
    }
  }

  // Match shared/src/accountPassword.ts: check new passwords only; preserve old sign-ins.
  function isNewPasswordAllowed(password) {
    return password.length <= 128 && [...password].length >= 8 && /[\p{P}\p{S}]/u.test(password);
  }

  async function doSignup(username, email, password) {
    const errorEl = $('#signupError');
    const button = $('#signupSubmit');
    errorEl.hidden = true;
    if (!USERNAME_PATTERN.test(username)) {
      errorEl.textContent = AUTH_ERROR_MESSAGES.invalid_username;
      errorEl.hidden = false;
      return;
    }
    if (!isNewPasswordAllowed(password)) {
      errorEl.textContent = AUTH_ERROR_MESSAGES.weak_password;
      errorEl.hidden = false;
      return;
    }
    if (!$('#signupTerms').checked) {
      errorEl.textContent = AUTH_ERROR_MESSAGES.terms_not_accepted;
      errorEl.hidden = false;
      return;
    }
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    button.textContent = 'Creating account…';
    try {
      const result = await apiFetch('POST', '/auth/signup', { username, email, password, deviceName: 'Rider Comms PWA', acceptTerms: true });
      saveSession({ riderId: result.riderId, token: result.token, emailVerified: Boolean(result.emailVerified) });
      applyAuthenticatedIdentity(result.riderId, username);
      hideAuthScreen();
      startApp();
      showToast(result.emailVerificationSent
        ? 'Account created. Check your email to verify it.'
        : 'Account created, but the verification email couldn’t be sent. Resend it from Settings → Account and login → Email. Nearby Voice needs a verified email.');
      await seedProfileFromUsername(username);
    } catch (error) {
      errorEl.textContent = authErrorMessage(error);
      errorEl.hidden = false;
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = 'Create account';
    }
  }

  async function requestPasswordReset(email) {
    const errorEl = $('#recoverError');
    const button = $('#recoverSubmit');
    errorEl.hidden = true;
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      await apiFetch('POST', '/auth/password-reset/request', { email });
      $('#resetToken').value = '';
      setAuthMode('reset');
      const notice = $('#authNotice');
      notice.textContent = 'If that address belongs to an account, we’ve sent a password reset link. It expires in one hour.';
      notice.classList.remove('error');
      notice.hidden = false;
    } catch (error) {
      errorEl.textContent = authErrorMessage(error);
      errorEl.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = 'Send reset link';
    }
  }

  async function resetPassword(token, password) {
    const errorEl = $('#resetError');
    const button = $('#resetSubmit');
    errorEl.hidden = true;
    if (!isNewPasswordAllowed(password)) {
      errorEl.textContent = AUTH_ERROR_MESSAGES.weak_password;
      errorEl.hidden = false;
      return;
    }
    button.disabled = true;
    button.textContent = 'Resetting…';
    try {
      await apiFetch('POST', '/auth/password-reset/confirm', { token, password });
      clearSession();
      setAuthMode('login');
      const notice = $('#authNotice');
      notice.textContent = 'Password updated. Sign in again on each device.';
      notice.classList.remove('error');
      notice.hidden = false;
    } catch (error) {
      errorEl.textContent = authErrorMessage(error);
      errorEl.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = 'Reset password';
    }
  }

  let authFormsWired = false;
  let setAuthMode = () => {};
  function wireAuthForms(initialResetToken = '') {
    if (authFormsWired) {
      if (initialResetToken) { $('#resetToken').value = initialResetToken; setAuthMode('reset', false); }
      return;
    }
    authFormsWired = true;
    const authCopy = {
      login: {
        eyebrow: '',
        title: 'Welcome back',
        description: '',
      },
      signup: {
        eyebrow: 'New rider',
        title: 'Create your account',
        description: 'Your friends, rides and settings stay with your account on any phone.',
      },
      recover: {
        eyebrow: 'Account recovery',
        title: 'Get back in',
        description: 'Enter your email and we’ll send you a link to reset your password.',
      },
      reset: {
        eyebrow: 'Secure reset',
        title: 'Choose a new password',
        description: 'Use the link in your email to choose a new password. If your email includes a reset code, you can enter it here instead.',
      },
    };

    setAuthMode = (target, moveFocus = true) => {
      const mode = typeof target === 'string' ? target : target.dataset.authMode;
      $$('.auth-segmented [data-auth-mode]').forEach((item) => {
        const selected = item.dataset.authMode === mode;
        item.classList.toggle('active', selected);
        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;
      });
      const forms = { login: $('#loginForm'), signup: $('#signupForm'), recover: $('#recoverForm'), reset: $('#resetForm') };
      Object.entries(forms).forEach(([name, form]) => { form.hidden = name !== mode; form.setAttribute('aria-hidden', String(name !== mode)); });
      const extras = $('#authLoginExtras');
      if (extras) extras.hidden = mode !== 'login';
      $$('.auth-error').forEach((item) => { item.hidden = true; });
      $('#authNotice').hidden = true;
      const copy = authCopy[mode];
      $('#authEyebrow').textContent = copy.eyebrow;
      $('#authTitle').textContent = copy.title;
      $('#authDescription').textContent = copy.description;
      $('#authDescription').hidden = !copy.description;
      const focusTarget = { login: $('#loginUsername'), signup: $('#signupUsername'), recover: $('#recoverEmail'), reset: $('#resetToken') }[mode];
      if (moveFocus) focusTarget.focus();
    };

    $$('[data-auth-mode]').forEach((button) => {
      button.addEventListener('click', () => setAuthMode(button));
    });
    $$('.auth-segmented [data-auth-mode]').forEach((button) => {
      button.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const target = button.dataset.authMode === 'signup' ? $('#loginTab') : $('#signupTab');
        setAuthMode(target);
        target.focus();
      });
    });
    $$('[data-password-toggle]').forEach((button) => button.addEventListener('click', () => {
      const input = document.getElementById(button.dataset.passwordToggle);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.setAttribute('aria-pressed', String(show));
      button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      const use = button.querySelector('use');
      if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    }));
    $('#loginForm').addEventListener('submit', (event) => {
      event.preventDefault();
      doLogin($('#loginUsername').value.trim(), $('#loginPassword').value);
    });
    $('#signupForm').addEventListener('submit', (event) => {
      event.preventDefault();
      doSignup($('#signupUsername').value.trim(), $('#signupEmail').value.trim(), $('#signupPassword').value);
    });
    $('#forgotPasswordBtn').addEventListener('click', () => setAuthMode('recover'));
    $$('.auth-back-login').forEach((button) => button.addEventListener('click', () => setAuthMode('login')));
    $('#recoverForm').addEventListener('submit', (event) => {
      event.preventDefault();
      void requestPasswordReset($('#recoverEmail').value.trim());
    });
    $('#resetForm').addEventListener('submit', (event) => {
      event.preventDefault();
      void resetPassword($('#resetToken').value.trim(), $('#resetPassword').value);
    });
    if (initialResetToken) { $('#resetToken').value = initialResetToken; setAuthMode('reset', false); }
    else setAuthMode('login', false);
  }

  function consumePasswordResetLink() {
    const params = new URLSearchParams(location.search);
    const token = params.get('resetToken') || '';
    if (!token) return '';
    params.delete('resetToken');
    const remaining = params.toString();
    history.replaceState({}, '', `${location.pathname}${remaining ? `?${remaining}` : ''}${location.hash}`);
    return token;
  }

  async function consumeEmailVerificationLink() {
    const params = new URLSearchParams(location.search);
    const token = params.get('verifyToken');
    if (!token) return null;
    params.delete('verifyToken');
    const remaining = params.toString();
    history.replaceState({}, '', `${location.pathname}${remaining ? `?${remaining}` : ''}${location.hash}`);
    try {
      await apiFetch('POST', '/auth/verify-email', { token });
      return { ok: true, message: 'Email verified. Your Rider Comms account is ready.' };
    } catch (error) {
      const code = error instanceof ApiError ? error.body?.error : undefined;
      return {
        ok: false,
        message: code === 'expired_token'
          ? 'That verification link has expired. Sign in and request a new one.'
          : code === 'invalid_token'
            ? 'That verification link is invalid or has already been used.'
            : 'Email verification couldn’t be completed. Check your connection and try the link again.',
      };
    }
  }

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
  // the native app. This origin's job is now limited to the links that have
  // nowhere else to go — an emailed verify/reset link, a shared ride-invite,
  // a tapped notification — each as its own small screen, never the full
  // app (no map, no friends/chat/rides data, no sign-in, no Google Maps or
  // LiveKit scripts). Everything else, including reopening an old installed
  // PWA, goes to the marketing page instead. Pages outside the app shell
  // (legal, support, Staff Hub, admin, Rider Social, map-beta) are separate
  // documents and are not affected by any of this.
  const RIDER_COMMS_MARKETING_URL = 'https://btslabs.co.uk/apps/rider-comms/';
  // The scheme mobile/app.json registers (mobile/src/ride/rideInvite.ts
  // builds the same join link for the native share action).
  const NATIVE_APP_SCHEME = 'ridercomms://';

  /** This origin's own installed-app artifacts only — never /staff/'s,
   * which keeps its own service worker and cache. Every retained path
   * clears these too, not only the redirect, since the goal is to stop
   * behaving like an installed app however a visitor arrives. */
  async function clearInstalledAppArtifacts() {
    try {
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((registration) => registration.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((key) => key.startsWith('rider-comms-pwa-v')).map((key) => caches.delete(key)));
      }
    } catch {
      // Best effort: never block the screen the visitor actually came for.
    }
  }

  function showEntryScreen(panelId) {
    clearTimeout(launchSplashTimer);
    hideLaunchSplash();
    document.documentElement.classList.add('auth-open');
    $('#entryScreen').hidden = false;
    for (const id of ['entryVerify', 'entryReset', 'entryHandoff']) $(`#${id}`).hidden = id !== panelId;
  }

  /** The verify-email screen: one request, one result, no sign-in. */
  async function runEntryVerify(token) {
    showEntryScreen('entryVerify');
    const message = $('#entryVerifyMessage');
    const heading = $('#entryVerify h1');
    try {
      await apiFetch('POST', '/auth/verify-email', { token });
      heading.textContent = 'Email verified';
      message.textContent = 'Open the Rider Comms app to continue.';
    } catch (error) {
      heading.textContent = 'Couldn’t verify that link';
      // Never echoes the token itself, only a known error code's fixed text.
      message.textContent = authErrorMessage(error);
    }
    message.hidden = false;
  }

  /** The reset-password screen: the token travels only in this one POST
   * body, never in a URL again after the instant it was read. */
  function runEntryReset(token) {
    showEntryScreen('entryReset');
    const form = $('#entryResetForm');
    const message = $('#entryResetMessage');
    const button = $('#entryResetSubmit');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const password = $('#entryResetPassword').value;
      message.hidden = true;
      if (!isNewPasswordAllowed(password)) {
        message.classList.add('error');
        message.textContent = AUTH_ERROR_MESSAGES.weak_password;
        message.hidden = false;
        return;
      }
      button.disabled = true;
      try {
        await apiFetch('POST', '/auth/password-reset/confirm', { token, password });
        form.hidden = true;
        message.classList.remove('error');
        message.textContent = 'Password updated. Open the Rider Comms app and sign in.';
        message.hidden = false;
      } catch (error) {
        message.classList.add('error');
        message.textContent = authErrorMessage(error);
        message.hidden = false;
      } finally {
        button.disabled = false;
      }
    });
  }

  /** A ride-invite or notification tap: try the native app immediately; if
   * it's not installed, the OS never switches away, so after a short wait
   * this shows a "get the app" fallback instead of a silent dead link. */
  function runEntryHandoff(deepLink, { title, codeLabel } = {}) {
    showEntryScreen('entryHandoff');
    $('#entryHandoffTitle').textContent = title;
    const codeEl = $('#entryHandoffCode');
    if (codeLabel) { codeEl.textContent = codeLabel; codeEl.hidden = false; }
    $('#entryHandoffOpen').href = deepLink;
    const revealFallback = setTimeout(() => {
      $('#entryHandoffTitle').textContent = 'Open Rider Comms to continue';
    }, 1500);
    document.addEventListener('visibilitychange', () => {
      // The app took over; don't relabel a screen the visitor has left.
      if (document.visibilityState === 'hidden') clearTimeout(revealFallback);
    }, { once: true });
    location.href = deepLink;
  }

  async function startRetiredEntry() {
    const params = new URLSearchParams(location.search);
    const resetToken = params.get('resetToken');
    const verifyToken = params.get('verifyToken');
    // Strip the token from the visible URL before anything else runs, so a
    // reload, a copied address bar or a crash report never carries it again.
    if (resetToken || verifyToken) {
      params.delete('resetToken');
      params.delete('verifyToken');
      const remaining = params.toString();
      history.replaceState({}, '', `${location.pathname}${remaining ? `?${remaining}` : ''}${location.hash}`);
    }
    await clearInstalledAppArtifacts();
    if (resetToken) { runEntryReset(resetToken); return; }
    if (verifyToken) { await runEntryVerify(verifyToken); return; }
    const rideCode = rideCodeFromInviteText(location.hash);
    if (rideCode) {
      runEntryHandoff(`${NATIVE_APP_SCHEME}join?code=${encodeURIComponent(rideCode)}`, {
        title: 'Opening Rider Comms…',
        codeLabel: `Ride code: ${rideCode}`,
      });
      return;
    }
    if (/^#chat:/.test(location.hash)) {
      runEntryHandoff(NATIVE_APP_SCHEME, { title: 'Opening Rider Comms…' });
      return;
    }
    hideLaunchSplash();
    location.replace(RIDER_COMMS_MARKETING_URL);
  }

  /** The full rider web app, as it ran before retirement. Only the test
   * build turns it on (scripts/build-pwa.mjs --keep-rider-web-app writes
   * riderWebApp: true into config.js), so its tests keep guarding the code
   * until it is deleted. The deployed site's config.js never has the flag. */
  async function startRiderWebApp() {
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

  async function init() {
    if (window.RIDER_COMMS_CONFIG?.riderWebApp === true) return startRiderWebApp();
    return startRetiredEntry();
  }

  void init();
})();
