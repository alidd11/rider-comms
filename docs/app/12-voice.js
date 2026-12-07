// Part of docs/app.js. 12 of 20: Voice: microphone, LiveKit rooms, VOX and speakers. Edit here, then run `npm run build:pwa-app`.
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

