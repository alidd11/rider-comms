// Part of docs/app.js. 17 of 20: Turn-by-turn navigation. Edit here, then run `npm run build:pwa-app`.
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

  // Every route-changing request owns its response until End, another trip
  // or a newer request supersedes it. Stale callbacks change nothing.
  let navRouteUpdate = 0;
  function beginNavRouteUpdate(blocksProgress = false) {
    if (blocksProgress) navRerouting = true;
    return ++navRouteUpdate;
  }

  function completeNavRouteUpdate(update, blocksProgress = false) {
    if (update !== navRouteUpdate || !navDestination) return false;
    if (blocksProgress) navRerouting = false;
    return true;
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
    if (!preserveMute) {
      ++navRouteUpdate;
      navRerouting = false;
    }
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
    const update = beginNavRouteUpdate(true);
    const { lat, lng, label } = navDestination;
    const destination = { lat, lng };
    if (notice === 'Rerouting…') {
      // Preserve ordinary missed-turn guidance and its existing safety audit.
      setNavStatusNotice('Rerouting…');
      if (!navMuted) speak('Rerouting.');
    } else {
      setNavStatusNotice(notice);
      if (!navMuted) speak(notice);
    }
    getDirectionsService().route(
      navigationRouteRequest(here, destination),
      (result, status) => {
        if (!completeNavRouteUpdate(update, true)) return;
        if (status !== 'OK' || !result) {
          setNavStatusNotice('Couldn’t reroute. Continue with caution.');
          return;
        }
        applyRoute(
          result,
          destination,
          label,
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
    const update = beginNavRouteUpdate();
    getDirectionsService().route(navigationRouteRequest(navCurrentPosition, destination), (result, status) => {
      if (!completeNavRouteUpdate(update) || status !== 'OK' || !result) return;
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
    const update = beginNavRouteUpdate(true);
    getDirectionsService().route(navigationRouteRequest(here, destination), (result, status) => {
      if (!completeNavRouteUpdate(update, true)) return;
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
    const update = beginNavRouteUpdate(true);
    getDirectionsService().route(navigationRouteRequest(here, destination), (result, status) => {
      if (!completeNavRouteUpdate(update, true)) return;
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
    ++navRouteUpdate;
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

