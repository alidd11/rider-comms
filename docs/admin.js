/* global BRANDED_STAFF_ONLY:readonly */
// Rider Comms Operations Hub: separate staff PWA login and web dashboard.
// Staff authenticate using their Rider Comms account through /auth/staff-login.
// The installed /staff/ app has its own session key, manifest and worker.
// Every admin/moderation API still enforces the current server-side staff role.
//
// Rider-supplied text (names, report details, notes) is only ever inserted
// with textContent, never parsed as HTML.
(() => {
  const API_BASE_URL = 'https://backend-production-7fa0.up.railway.app';
  const STAFF_SESSION_KEY = 'rider-comms-staff-session-v1';
  const STAFF_SIGNED_OUT_KEY = 'rider-comms-staff-signed-out-v1';
  const IS_STAFF_PWA = /\/staff\/(?:index\.html)?$/.test(location.pathname);
  const PERIOD_KEY = 'rider-comms-admin-period';
  const MAX_NOTE_LENGTH = 1000;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const FORM_VIEWS = new Set(['notifications', 'announcements', 'switches', 'settings', 'social-brand']);
  const VIEWS = ['overview', 'insights', 'revenue', 'company', 'inbox', 'riders', 'moderation', 'cases', 'case', 'partners', 'partner', 'content', 'social-brand', 'audit', 'quality', 'safety', 'approvals', 'notifications', 'announcements', 'switches', 'settings', 'staff', 'system', 'rider'];
  const VIEW_TITLES = { overview: 'Overview', insights: 'Insights', revenue: 'Revenue', company: 'Company areas', inbox: 'Action inbox', riders: 'Riders', moderation: 'Moderation', cases: 'Case desk', case: 'Case details', partners: 'Partners', partner: 'Application', content: 'Map content', 'social-brand': 'Official Social page', audit: 'Audit log', quality: 'Decision review', safety: 'Safety report', approvals: 'Approvals', notifications: 'Notifications', announcements: 'Announcements', switches: 'App switches', settings: 'App settings', staff: 'Staff and roles', system: 'System', rider: 'Rider' };
  const VIEW_PERMISSIONS = { overview: 'view_overview', insights: 'view_overview', revenue: 'view_finance', company: 'view_overview', inbox: 'moderate', riders: 'view_riders', moderation: 'moderate', cases: 'view_cases', case: 'view_cases', partners: 'review_partners', partner: 'review_partners', content: 'moderate', 'social-brand': 'manage_social_brand', audit: 'view_audit', quality: 'manage_staff', safety: 'view_audit', approvals: 'manage_staff', notifications: 'send_notifications', announcements: 'send_notifications', switches: 'manage_switches', settings: 'manage_switches', staff: 'manage_staff', system: 'view_system', rider: 'view_riders' };
  /** Ready-made reasons staff can start a note from; they can edit before saving. */
  const NOTE_TEMPLATES = {
    dismiss: ['Checked the conversation: no rule broken.', 'Duplicate of an earlier report.', 'Not enough to act on; watching the account.'],
    suspend: ['Harassment of other riders.', 'Spam or scam messages.', 'Sexual content sent without consent.', 'Dangerous riding encouraged or shown.'],
  };
  const SUSPENSION_LENGTHS = [['1', '1 day'], ['7', '7 days'], ['30', '30 days'], ['', 'No end date']];
  const ROLE_LABELS = { admin: 'Admin', moderator: 'Moderator', support: 'Support', analyst: 'Analyst', partnerships: 'Partnerships', social_media: 'Social Media Team' };
  const CASE_KIND_LABELS = { support: 'Customer support', appeal: 'Appeals', privacy: 'Privacy requests', incident: 'Incidents' };
  const CASE_STATUS_LABELS = { open: 'Open', in_progress: 'In progress', waiting: 'Waiting', resolved: 'Resolved', closed: 'Closed' };
  const CASE_PRIORITY_LABELS = { low: 'Low', normal: 'Normal', high: 'High', urgent: 'Urgent' };
  const CASE_STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];
  const CASE_PRIORITIES = ['low', 'normal', 'high', 'urgent'];

  const ROLE_TONES = { admin: 'accent', moderator: 'warning', support: 'success', analyst: null, partnerships: null, social_media: null };
  // What each role can do, in words; mirrors backend/src/staffRoles.ts.
  const ROLE_SUMMARIES = [
    ['admin', 'Everything, including adding and removing staff. Set with ADMIN_RIDER_IDS on the backend.'],
    ['moderator', 'Reports, hidden Social posts and suspensions. Can look riders up and read the audit log.'],
    ['support', 'Account help: looks riders up, verifies email, sends password resets and signs out lost devices. Cannot suspend or see reports.'],
    ['analyst', 'Overview and system status only. No rider details, reports or notes.'],
    ['partnerships', 'Seller and advertiser applications only: review, verification checklist and decisions. No rider details or reports.'],
    ['social_media', 'Official Social page editorial content only. No rider details, moderation or staff administration.'],
  ];
  const PERMISSION_LABELS = [
    ['view_overview', 'Overview'], ['view_riders', 'Rider lookup'], ['moderate', 'Moderation'],
    ['verify_email', 'Verify email'], ['account_help', 'Password resets and devices'], ['view_cases', 'Company case desk'], ['view_audit', 'Audit log'], ['manage_staff', 'Staff'], ['review_partners', 'Seller and advertiser applications'], ['send_notifications', 'Push notifications and announcements'], ['manage_switches', 'App switches and settings'], ['manage_social_brand', 'Official Social page'], ['view_finance', 'Revenue'], ['view_system', 'System'],
  ];
  const ROLE_MATRIX = {
    admin: ['view_overview', 'view_riders', 'view_cases', 'moderate', 'verify_email', 'account_help', 'view_audit', 'manage_staff', 'review_partners', 'send_notifications', 'manage_switches', 'manage_social_brand', 'view_finance', 'view_system'],
    moderator: ['view_overview', 'view_riders', 'view_cases', 'moderate', 'view_audit', 'view_system'],
    support: ['view_overview', 'view_riders', 'view_cases', 'verify_email', 'account_help', 'view_audit', 'view_system'],
    analyst: ['view_overview', 'view_system'],
    partnerships: ['view_overview', 'review_partners', 'view_system'],
    social_media: ['manage_social_brand'],
  };
  const REASON_LABELS = {
    harassment: 'Harassment',
    unsafe: 'Unsafe riding or behaviour',
    spam: 'Spam',
    sexual: 'Sexual content',
    other: 'Other',
  };
  const ACTION_LABELS = { dismiss: 'Dismissed a report', suspend: 'Suspended rider', unsuspend: 'Unsuspended rider', verify_email: 'Verified email', social_post_restore: 'Restored a Social post', social_post_remove: 'Removed a Social post', staff_grant: 'Gave a staff role', staff_revoke: 'Removed a staff role', data_export: 'Exported data', member_inbox_publish: 'Published a member inbox item', member_inbox_end: 'Stopped a member inbox item', account_delete: 'Deleted an account', sign_out_everywhere: 'Signed out everywhere', password_reset_sent: 'Sent a password reset', staff_mfa_reset: 'Reset two-step sign-in', push_broadcast: 'Sent a push notification', hazard_remove: 'Removed a hazard', scenic_route_remove: 'Removed a scenic route', app_switch_on: 'Turned on', app_switch_off: 'Turned off', announcement_publish: 'Published an announcement', announcement_end: 'Ended an announcement', scenic_route_edit: 'Edited a scenic route', hazard_expire: 'Took a hazard off the map', app_setting_change: 'Changed an app setting', social_brand_change: 'Changed official Social content' };
  const ACTION_GROUPS = [
    ['all', 'All actions', null],
    ['reports', 'Reports', ['dismiss', 'suspend', 'unsuspend']],
    ['social', 'Social posts', ['social_post_restore', 'social_post_remove', 'social_brand_change']],
    ['accounts', 'Accounts', ['verify_email', 'data_export', 'account_delete', 'sign_out_everywhere', 'password_reset_sent']],
    ['staff', 'Staff', ['staff_grant', 'staff_revoke', 'staff_mfa_reset']],
    ['app', 'App', ['push_broadcast', 'hazard_remove', 'hazard_expire', 'scenic_route_remove', 'scenic_route_edit', 'app_switch_on', 'app_switch_off', 'announcement_publish', 'announcement_end', 'member_inbox_publish', 'member_inbox_end', 'app_setting_change']],
  ];

  const pageEl = document.getElementById('page');
  const navEl = document.getElementById('nav');
  const footerEl = document.getElementById('sidebarFooter');
  const reportCountEl = document.getElementById('navReportCount');
  const refreshMobile = document.getElementById('refreshMobile');

  // #rider/<id> opens one rider; every other hash is a section.
  function parseHash(hash) {
    const match = /^rider\/([A-Za-z0-9_-]{1,64})$/.exec(hash);
    if (match) return { view: 'rider', riderId: match[1], caseId: null };
    const caseMatch = /^case\/([0-9a-f-]{36})$/i.exec(hash);
    if (caseMatch) return { view: 'case', riderId: null, caseId: caseMatch[1] };
    // A partner application uses the same detail-id slot as a case.
    const partnerMatch = /^partner\/([0-9a-f-]{36})$/i.exec(hash);
    if (partnerMatch) return { view: 'partner', riderId: null, caseId: partnerMatch[1] };
    return { view: VIEWS.includes(hash) && !['rider', 'case', 'partner'].includes(hash) ? hash : 'overview', riderId: null, caseId: null };
  }
  // Opened from a Home Screen icon, the dashboard starts on Overview. iOS
  // keeps the address the icon was saved from (say #inbox) and would reopen
  // there on every launch. A reload (an app update) keeps its place, and a
  // link opened in a browser tab (an alert email's #cases) opens its page.
  const launchedFromHomeScreen = () => navigator.standalone === true
    || Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
  const launchHash = (() => {
    const navigation = performance.getEntriesByType?.('navigation')?.[0];
    if (!launchedFromHomeScreen() || navigation?.type === 'reload' || navigation?.type === 'back_forward') {
      return location.hash.slice(1);
    }
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    return '';
  })();
  let { view, riderId: detailRiderId, caseId: detailCaseId } = parseHash(launchHash);
  let period = readPeriod();
  let moderationView = 'open';
  let inboxFilter = 'all';
  // A local view over the returned 50-item snapshot, never a global ownership count.
  let inboxOwnerFilter = 'all';
  let inboxFocusTarget = null;
  let caseKind = 'all';
  let caseStatus = 'all';
  let caseOwner = 'all';
  let partnerStatus = 'open';
  // Filled from the signed-in staff member's profile for the welcome line.
  let staffDisplayName = '';
  let partnerKind = 'all';
  /** The list a detail page belongs to, for navigation and titles. */
  const parentView = (name) => ({ rider: 'riders', case: 'cases', partner: 'partners' })[name] ?? name;
  const viewHash = () => view === 'rider' ? `rider/${detailRiderId}`
    : view === 'case' || view === 'partner' ? `${view}/${detailCaseId}` : view;
  let riderQuery = '';
  let riderFilter = 'all';
  /** The Riders table's column sort, kept while more riders load. */
  let riderSort = null;
  let staffSort = null;
  let contentKind = 'hazards';
  /** System page: how many days of app crash reports to show (1, 7 or 30). */
  let crashDays = 7;
  let contentIncludeExpired = false;
  let contentQuery = '';
  let auditGroup = 'all';
  let auditRider = '';
  // The safety report's period: a DSA half-year ("2026-H2") or a month ("2026-11").
  let safetyPeriod = (() => { const now = new Date(); return `${now.getUTCFullYear()}-H${now.getUTCMonth() < 6 ? 1 : 2}`; })();
  let me = null;
  const allowed = (permission) => Boolean(me?.permissions?.includes(permission));
  let overviewCache = null;
  let chartSeq = 0;
  // Ignore responses from a section or filter the staff member has already left.
  let renderGeneration = 0;
  let resetPrivateCaseFollowUps = null;
  function clearPrivateCaseFollowUps() {
    resetPrivateCaseFollowUps?.();
    resetPrivateCaseFollowUps = null;
  }
  const isCurrentRender = (generation) => generation === renderGeneration;
  let displayedKey = null;
  /** Inbox items on screen, so a background check can offer the new ones. */
  let shownInboxIds = null;
  let focusHeadingOnNextRender = false;
  let focusReportingWindowAfterNextRender = false;
  const renderKey = () => JSON.stringify([view, detailRiderId, detailCaseId,
    view === 'cases' ? caseKind : null, view === 'cases' ? caseStatus : null,
    view === 'cases' ? caseOwner : null,
    view === 'partners' ? partnerStatus : null, view === 'partners' ? partnerKind : null,
    view === 'riders' ? riderQuery : null, view === 'riders' ? riderFilter : null,
    view === 'content' ? contentKind : null, view === 'content' ? contentIncludeExpired : null, view === 'content' ? contentQuery : null,
    view === 'moderation' ? moderationView : null,
    view === 'moderation' ? inboxFocusTarget?.id ?? null : null,
    view === 'inbox' ? inboxFilter : null,
    view === 'inbox' ? inboxOwnerFilter : null,
    view === 'audit' ? auditGroup : null,
    view === 'audit' ? auditRider : null,
    view === 'safety' ? safetyPeriod : null]);
  const names = new Map();

  // ------------------------------------------------------------ Utilities

  function readPeriod() {
    try { return localStorage.getItem(PERIOD_KEY) === '30' ? 30 : 7; } catch { return 7; }
  }
  function savePeriod(value) {
    try { localStorage.setItem(PERIOD_KEY, String(value)); } catch { /* Per-browser preference only. */ }
  }

  function readSession() {
    try {
      const stored = JSON.parse(localStorage.getItem(STAFF_SESSION_KEY) || 'null');
      if (stored?.token && stored?.riderId) return { ...stored, source: 'staff' };
    } catch { /* Storage is optional; staff may sign in again. */ }
    // Keep legacy /admin.html access for signed-in Rider Comms users, but
    // installed /staff/ must NEVER depend on another app's isolated storage.
    if (typeof BRANDED_STAFF_ONLY !== 'undefined' && BRANDED_STAFF_ONLY) return null;
    if (IS_STAFF_PWA) return null;
    try { if (sessionStorage.getItem(STAFF_SIGNED_OUT_KEY) === '1') return null; } catch { /* no-op */ }
    for (const storage of [localStorage, sessionStorage]) {
      try {
        const stored = JSON.parse(storage.getItem('rider-comms-session-v1') || 'null');
        if (stored?.token && stored?.riderId) return { ...stored, source: 'legacy' };
      } catch { /* Ignore unreadable storage. */ }
    }
    return null;
  }
  let session = readSession();

  class ApiError extends Error {
    constructor(status, code) {
      super(code || `HTTP ${status}`);
      this.status = status;
      this.code = code;
    }
  }

  const MFA_UNAVAILABLE = 'Two-step sign-in is temporarily unavailable. Contact your administrator before trying again.';

  async function request(method, path, body, signal) {
    const headers = { Authorization: `Bearer ${session.token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiError(response.status, json.error);
    return json;
  }

  // Staff changes need the password re-entered every 15 minutes. When the
  // backend asks, confirm it here and send the change again once.
  // Staff with two-step sign-in pass a code once per session; when the
  // backend asks, take it here and send the request again.
  // Identical reads already on their way (the page and the bell often ask
  // for the same summary at once) share one request; each caller gets its
  // own copy of the answer, so neither can change the other's.
  const readsInFlight = new Map();
  function sharedRead(path) {
    let pending = readsInFlight.get(path);
    if (!pending) {
      pending = request('GET', path).finally(() => readsInFlight.delete(path));
      readsInFlight.set(path, pending);
    }
    return pending.then((data) => structuredClone(data));
  }

  async function api(method, path, body, attempt = 0) {
    try {
      return await (method === 'GET' && attempt === 0 ? sharedRead(path) : request(method, path, body));
    } catch (error) {
      if (!(error instanceof ApiError) || attempt > 1) throw error;
      if (error.code === 'mfa_required') {
        if (!(await confirmCode())) throw new ApiError(403, 'mfa_cancelled');
        return api(method, path, body, attempt + 1);
      }
      if (error.code !== 'reauth_required') throw error;
      if (!(await confirmPassword())) throw new ApiError(403, 'reauth_cancelled');
      return api(method, path, body, attempt + 1);
    }
  }

  /** One shared code prompt, so parallel requests ask only once. */
  let pendingCode = null;
  function confirmCode() {
    pendingCode ??= new Promise((resolve) => {
      const input = el('input', { class: 'input', id: 'mfaCode', inputmode: 'numeric', autocomplete: 'one-time-code',
        maxlength: 20, 'aria-label': 'Authenticator or recovery code', required: true });
      const error = el('p', { class: 'error-text', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'button button-primary', text: 'Verify' });
      const cancel = el('button', { type: 'button', class: 'button', text: 'Cancel' });
      const form = el('form', { class: 'dialog-body', novalidate: true }, [
        el('h2', { class: 'card-title', id: 'mfaTitle', text: 'Two-step sign-in' }),
        el('p', { class: 'card-description', text: 'Enter the 6-digit code from your authenticator app, or one of your recovery codes.' }),
        input, error,
        el('div', { class: 'actions' }, [cancel, submit]),
      ]);
      const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': 'mfaTitle' }, [form]);
      let accepted = false;
      cancel.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => { dialog.remove(); pendingCode = null; resolve(accepted); });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!input.value.trim()) { error.textContent = 'Enter a code.'; return; }
        submit.disabled = true;
        error.textContent = '';
        try {
          await request('POST', '/admin/mfa/verify', { code: input.value.trim() });
          accepted = true;
          dialog.close();
        } catch (failure) {
          submit.disabled = false;
          input.value = '';
          input.focus();
          error.textContent = failure instanceof ApiError && failure.code === 'mfa_encryption_unavailable' ? MFA_UNAVAILABLE
            : failure instanceof ApiError && failure.status === 401 ? 'That code isn’t right, or was already used.'
            : failure instanceof ApiError && failure.status === 429 ? 'Too many tries. Wait a few minutes, then try again.'
            : 'Could not reach the server. Try again.';
        }
      });
      document.body.append(dialog);
      dialog.showModal();
      input.focus();
    });
    return pendingCode;
  }

  /** Your own email alerts: a morning summary of waiting work, and new urgent cases. */
  function emailAlertsSection() {
    const digest = el('input', { type: 'checkbox', disabled: true });
    const urgent = el('input', { type: 'checkbox', disabled: true });
    const state = el('p', { class: 'alert-prefs-state', role: 'status' });
    const row = (input, title, detail) => el('label', { class: 'alert-pref' }, [input, el('span', {}, [
      el('span', { class: 'alert-pref-title', text: title }), el('span', { class: 'alert-pref-detail', text: detail }),
    ])]);
    const save = async () => {
      digest.disabled = urgent.disabled = true;
      try {
        await api('POST', '/admin/alerts', { dailyDigest: digest.checked, urgentAlerts: urgent.checked });
        state.textContent = 'Saved.';
      } catch {
        state.textContent = 'Couldn’t save. Try again.';
      } finally {
        digest.disabled = urgent.disabled = false;
      }
    };
    digest.addEventListener('change', save);
    urgent.addEventListener('change', save);
    void api('GET', '/admin/alerts').then((prefs) => {
      digest.checked = prefs.dailyDigest;
      urgent.checked = prefs.urgentAlerts;
      digest.disabled = urgent.disabled = false;
    }, () => { state.textContent = 'Email alerts couldn’t be loaded.'; });
    return el('fieldset', { class: 'alert-prefs' }, [
      el('legend', { text: 'Email alerts' }),
      row(digest, 'Morning summary', 'Work waiting for your role, each day from 08:00 UTC.'),
      allowed('view_cases') ? row(urgent, 'Urgent cases', 'An email when a new urgent case is opened.') : null,
      el('p', { class: 'alert-pref-detail', text: 'Sent to your verified account email. Counts only, never rider details.' }),
      state,
    ]);
  }

  const staffPasskeysSupported = () => location.origin === 'https://staff.btslabs.co.uk'
    && typeof globalThis.PublicKeyCredential?.parseCreationOptionsFromJSON === 'function'
    && typeof globalThis.PublicKeyCredential?.parseRequestOptionsFromJSON === 'function'
    && typeof globalThis.PublicKeyCredential?.prototype?.toJSON === 'function'
    && !!navigator.credentials;

  function passkeySection(dialog) {
    const status = el('p', { class: 'card-description', role: 'status', text: 'Loading your passkeys…' });
    const list = el('div');
    const add = el('button', { type: 'button', class: 'button', text: 'Add a passkey', disabled: true });
    const section = el('fieldset', { class: 'alert-prefs', hidden: true }, [
      el('legend', { text: 'Passkeys' }),
      el('p', { class: 'card-description', text: 'Use a passkey instead of an authenticator code after entering your password. Keep a backup passkey or your existing recovery codes.' }),
      list, status, add,
    ]);
    async function refresh() {
      const result = await api('GET', '/admin/passkeys');
      if (!dialog.open) return;
      section.hidden = false;
      status.textContent = result.passkeys.length ? '' : 'No passkeys added.';
      list.replaceChildren(...result.passkeys.map((key, index) => {
        const label = `Passkey ${index + 1} · ${new Date(key.createdAt).toLocaleDateString()}`;
        const remove = el('button', { type: 'button', class: 'button', text: 'Remove', 'aria-label': `Remove ${label}` });
        remove.addEventListener('click', async () => {
          if (!window.confirm(`Remove ${label}? Your other sign-in methods will still work.`)) return;
          remove.disabled = true;
          try { await api('POST', '/admin/passkeys/remove', { id: key.id }); await refresh(); }
          catch { status.textContent = 'The passkey couldn’t be removed. Try again.'; remove.disabled = false; }
        });
        return el('p', {}, [el('span', { text: label + ' ' }), remove]);
      }));
      add.disabled = result.passkeys.length >= 5;
    }
    add.addEventListener('click', async () => {
      add.disabled = true;
      status.textContent = 'Waiting for your device…';
      try {
        const { options } = await api('POST', '/admin/passkeys/begin', {});
        if (!dialog.open) return;
        const key = await navigator.credentials.create({
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options),
        });
        if (!dialog.open) return;
        if (!key) throw new Error('Passkey was cancelled.');
        await api('POST', '/admin/passkeys/verify', { credential: key.toJSON() });
        await refresh();
        status.textContent = 'Passkey added.';
      } catch {
        status.textContent = 'Passkey setup wasn’t completed. Your authenticator codes still work.';
        add.disabled = false;
      }
    });
    void refresh().catch(() => {}); // Disabled feature is not shown.
    return section;
  }

  /** Account security: turn two-step sign-in on (with recovery codes) or off. */
  async function openSecurityDialog() {
    const body = el('div', { class: 'dialog-body' }, [el('h2', { class: 'card-title', id: 'securityTitle', text: 'Account security' })]);
    const dialog = el('dialog', { class: 'dialog security-dialog', 'aria-labelledby': 'securityTitle' }, [body]);
    const close = el('button', { type: 'button', class: 'button', text: 'Close' });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    const error = el('p', { class: 'error-text', role: 'alert' });
    const alerts = emailAlertsSection();
    const show = (...children) => body.replaceChildren(el('h2', { class: 'card-title', id: 'securityTitle', text: 'Account security' }), ...children, error, alerts, el('div', { class: 'actions' }, [close]));
    const fail = (failure) => {
      error.textContent = failure instanceof ApiError && failure.code === 'mfa_encryption_unavailable' ? MFA_UNAVAILABLE
        : failure instanceof ApiError && failure.status === 401 ? 'That code isn’t right.'
        : failure instanceof ApiError && failure.code === 'reauth_cancelled' ? 'Your password is needed to change this.'
        : 'Something went wrong. Try again.';
    };
    let status;
    try { status = await api('GET', '/admin/mfa'); } catch (failure) { fail(failure); show(); return; }
    if (status.enabled) {
      const code = el('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 20, 'aria-label': 'Code to turn it off' });
      const off = el('button', { type: 'button', class: 'button button-danger', text: 'Turn off two-step sign-in' });
      off.addEventListener('click', async () => {
        error.textContent = '';
        try { await api('POST', '/admin/mfa/disable', { code: code.value.trim() }); flash('Two-step sign-in is off.'); dialog.close(); }
        catch (failure) { fail(failure); }
      });
      show(
        el('p', { class: 'card-description', text: `Two-step sign-in is on. ${status.recoveryCodesLeft} recovery ${status.recoveryCodesLeft === 1 ? 'code' : 'codes'} left.` }),
        el('label', { class: 'case-field' }, [el('span', { text: 'To turn it off, enter a current code' }), code]),
        off,
        staffPasskeysSupported() ? passkeySection(dialog) : null,
      );
      return;
    }
    const start = el('button', { type: 'button', class: 'button button-primary', text: 'Set up two-step sign-in' });
    start.addEventListener('click', async () => {
      error.textContent = '';
      let setup;
      try { setup = await api('POST', '/admin/mfa/setup', {}); } catch (failure) { fail(failure); return; }
      const code = el('input', { class: 'input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, 'aria-label': 'Code from the app' });
      const confirm = el('button', { type: 'button', class: 'button button-primary', text: 'Turn on' });
      confirm.addEventListener('click', async () => {
        error.textContent = '';
        try {
          const { recoveryCodes } = await api('POST', '/admin/mfa/confirm', { code: code.value.trim() });
          show(
            el('p', { class: 'card-description', text: 'Two-step sign-in is on. Save these recovery codes somewhere safe: each works once if you lose your phone. They won’t be shown again.' }),
            el('ol', { class: 'recovery-codes', 'aria-label': 'Recovery codes' }, recoveryCodes.map((value) => el('li', { text: value }))),
          );
        } catch (failure) { fail(failure); }
      });
      show(
        el('p', { class: 'card-description', text: 'Add Rider Comms Staff to an authenticator app (Google Authenticator, 1Password, Authy). On this phone, tap the link; elsewhere, type the setup key.' }),
        el('a', { class: 'button', href: setup.uri, text: 'Open in authenticator app' }),
        el('p', { class: 'setup-key' }, [el('span', { text: 'Setup key ' }), el('code', { text: setup.secret.match(/.{1,4}/g).join(' ') })]),
        el('label', { class: 'case-field' }, [el('span', { text: 'Then enter the 6-digit code it shows' }), code]),
        confirm,
      );
      code.focus();
    });
    show(el('p', { class: 'card-description', text: 'Protect your staff account with a code from an authenticator app as well as your password.' }), start);
  }

  /** A password dialog; resolves true once the backend accepts it, false if closed. */
  function confirmPassword(signal, privateRead = false) {
    return new Promise((resolve) => {
      if (signal?.aborted) { resolve(false); return; }
      const input = el('input', { class: 'input', type: 'password', id: 'reauthPassword', autocomplete: 'current-password', 'aria-label': 'Password', required: true });
      const error = el('p', { class: 'error-text', role: 'alert' });
      const submit = el('button', { type: 'submit', class: 'button button-primary', text: 'Confirm' });
      const cancel = el('button', { type: 'button', class: 'button', value: 'cancel', text: 'Cancel' });
      const form = el('form', { class: 'dialog-body', novalidate: true }, [
        el('h2', { class: 'card-title', id: 'reauthTitle', text: 'Confirm it’s you' }),
        el('p', { class: 'card-description', text: privateRead ? 'Enter your Rider Comms password to read these private messages.'
          : 'Enter your Rider Comms password to make staff changes for the next 15 minutes.' }),
        input,
        error,
        el('div', { class: 'actions' }, [cancel, submit]),
      ]);
      const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': 'reauthTitle' }, [form]);
      let accepted = false;
      cancel.addEventListener('click', () => dialog.close());
      const abort = () => dialog.close();
      signal?.addEventListener('abort', abort, { once: true });
      dialog.addEventListener('close', () => {
        signal?.removeEventListener('abort', abort);
        dialog.remove();
        resolve(accepted && !signal?.aborted);
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!input.value) {
          error.textContent = 'Enter your password.';
          return;
        }
        submit.disabled = true;
        error.textContent = '';
        try {
          await request('POST', '/auth/reauthenticate', { password: input.value }, signal);
          accepted = true;
          dialog.close();
        } catch (failure) {
          if (signal?.aborted) return;
          submit.disabled = false;
          input.value = '';
          input.focus();
          error.textContent = failure instanceof ApiError && failure.status === 401 ? 'That password isn’t right.'
            : failure instanceof ApiError && failure.status === 429 ? 'Too many tries. Wait a minute, then try again.'
            : 'Could not reach the server. Try again.';
        }
      });
      document.body.append(dialog);
      dialog.showModal();
      input.focus();
    });
  }

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'text') node.textContent = value;
      else if (key === 'class') node.className = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children)) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }

  function svg(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined) node.setAttribute(key, String(value));
    return node;
  }

  /** Small stroke icons (16px grid), drawn as SVG nodes. */
  const ICON_PATHS = {
    up: ['M8 12.5v-9', 'M4 7.5l4-4 4 4'],
    down: ['M8 3.5v9', 'M4 8.5l4 4 4-4'],
    flat: ['M3.5 8h9'],
    search: ['M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M14 14l-3.5-3.5'],
    external: ['M9.5 2.5h4v4', 'M13.5 2.5 7.5 8.5', 'M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3'],
    inbox: ['M2 9.5h3.5l1 2h3l1-2H14', 'M3.5 3.5h9L14 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9.5z'],
    lock: ['M4 7.5h8v6H4z', 'M5.5 7.5V5a2.5 2.5 0 0 1 5 0v2.5'],
    users: ['M6 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', 'M1.5 13.5c.6-2.3 2.4-3.5 4.5-3.5s3.9 1.2 4.5 3.5'],
    wifiOff: ['M2 2l12 12', 'M8 12.5v.01', 'M5.5 10a3.5 3.5 0 0 1 5 0'],
    info: ['M8 14.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Z', 'M8 7.25v3.75', 'M8 5v.01'],
    alert: ['M7.13 2.5 1.6 12a1 1 0 0 0 .87 1.5h11.06a1 1 0 0 0 .87-1.5L8.87 2.5a1 1 0 0 0-1.74 0Z', 'M8 6.5v3', 'M8 11.5v.01'],
    signOut: ['M6.5 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h3', 'M10.5 11 13.5 8l-3-3', 'M13.5 8H6.5'],
    device: ['M5 1.5h6a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1z', 'M7 12.5h2'],
    keyboard: ['M2 4.5h12v7H2z', 'M4.5 7h.01M7 7h.01M9 7h.01M11.5 7h.01', 'M5 9.5h6'],
    rows: ['M2.5 4h11', 'M2.5 8h11', 'M2.5 12h11'],
    bell: ['M4 11V7.5a4 4 0 0 1 8 0V11l1 1.5H3z', 'M6.5 14a1.6 1.6 0 0 0 3 0'],
    download: ['M8 2.5v8', 'M4.5 7 8 10.5 11.5 7', 'M2.5 13.5h11'],
    more: ['M3 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0', 'M7 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0', 'M11 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0'],
    chevron: ['M4.5 6.5 8 10l3.5-3.5'],
  };
  function icon(name) {
    const node = svg('svg', { viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
    for (const d of ICON_PATHS[name]) node.append(svg('path', { d }));
    return node;
  }

  const numberFormat = new Intl.NumberFormat();
  const compactFormat = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
  /** A median handling time, e.g. "in 3 h", or a dash when no case has got there yet. */
  function caseDuration(ms) {
    if (ms === null || ms === undefined) return '—';
    const minutes = Math.round(ms / 60_000);
    if (minutes < 60) return `in ${Math.max(1, minutes)} min`;
    const hours = ms / 3_600_000;
    if (hours < 48) return `in ${Math.round(hours)} h`;
    return `in ${Math.round(hours / 24)} days`;
  }

  function formatNumber(value) {
    if (value === null || value === undefined) return '—';
    return Math.abs(value) >= 10_000 ? compactFormat.format(value) : numberFormat.format(value);
  }
  function percent(part, whole) {
    return whole > 0 ? Math.round((part / whole) * 100) : null;
  }
  function formatDay(isoDay, month = 'short') {
    return new Date(`${isoDay}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month, timeZone: 'UTC' });
  }
  function formatRelative(ms) {
    if (!ms) return null;
    const seconds = Math.round((Date.now() - ms) / 1000);
    if (seconds < 90) return 'Just now';
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.round(hours / 24);
    if (days === 1) return 'Yesterday';
    if (days < 30) return `${days}d ago`;
    return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  // "3 of the 12 riders shown joined in the last 7 days." in plain words;
  // nothing at all for an empty list.
  function shownShare(count, total, [one, many], verb) {
    if (!total) return '';
    if (count === 0) return total === 1 ? `No ${many} shown ${verb}.` : `None of the ${total} ${many} shown ${verb}.`;
    if (total === 1) return `The ${one} shown ${verb}.`;
    if (count === total) return `All ${total} ${many} shown ${verb}.`;
    return `${count} of the ${total} ${many} shown ${verb}.`;
  }
  // One way to write a full date and time everywhere, in the staff member's
  // own locale and without seconds.
  function formatDateTime(ms) {
    return new Date(ms).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  }
  function timeEl(ms, fallback = '—') {
    const text = formatRelative(ms);
    if (!text) return document.createTextNode(fallback);
    return el('time', { datetime: new Date(ms).toISOString(), title: formatDateTime(ms), text, dataset: { relative: String(ms) } });
  }
  // "5m ago" stays true while a page is left open: relative times refresh
  // every 30 seconds while the tab is visible.
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    for (const node of document.querySelectorAll('time[data-relative]')) {
      const next = formatRelative(Number(node.dataset.relative));
      if (next && node.textContent !== next) node.textContent = next;
    }
    for (const node of document.querySelectorAll('.due-badge[data-due-created]')) {
      const next = dueBadge({ createdAt: Number(node.dataset.dueCreated), reason: node.dataset.dueReason });
      if (next.textContent !== node.textContent || next.dataset.tone !== node.dataset.tone) node.replaceWith(next);
    }
  }, 30_000);
  function sum(values) {
    return values.reduce((total, value) => total + (value ?? 0), 0);
  }

  function hashHue(text) {
    let hash = 0;
    for (const char of text) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    return String(hash % 6);
  }
  function initials(name) {
    // Letters and digits only: a name like "<b>Rex</b>" or "🏍️ Jo" still
    // gets readable initials, never a stray symbol.
    const parts = String(name || '').replace(/<[^>]*>/g, ' ').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!parts.length) return '?';
    const first = [...parts[0]];
    return ((first[0] ?? '?') + (parts.length > 1 ? [...parts[1]][0] : first[1] ?? '')).toUpperCase();
  }
  function avatar(name, key) {
    return el('span', { class: 'avatar', dataset: { hue: hashHue(key || name) }, 'aria-hidden': 'true', text: initials(name) });
  }
  function person(name, sub, key, { link = true } = {}) {
    const content = [
      avatar(name, key),
      el('div', { class: 'person-text' }, [
        el('div', { class: 'person-name', text: name, title: name }),
        sub ? el('div', { class: 'person-sub', text: sub, title: sub }) : null,
      ]),
    ];
    // Anyone who can look riders up can open the rider's page from here.
    const canOpen = link && typeof key === 'string' && /^rider_[A-Za-z0-9_-]+$/.test(key) && allowed('view_riders');
    return canOpen
      ? el('a', { class: 'person person-link', href: `#rider/${key}`, dataset: { riderLink: key } }, content)
      : el('div', { class: 'person' }, content);
  }
  /** Long rider-written text starts at eight lines with a button to show
   *  the rest, so the decision controls stay close. */
  function longText(node, label) {
    if ((node.textContent || '').length < 600) return [node];
    node.classList.add('is-clamped');
    const more = el('button', { type: 'button', class: 'report-more', 'aria-expanded': 'false', text: label });
    more.addEventListener('click', () => {
      const open = node.classList.toggle('is-clamped') === false;
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Show less' : label;
    });
    return [node, more];
  }
  function badge(text, tone, plain = false) {
    return el('span', { class: plain ? 'badge plain' : 'badge', dataset: tone ? { tone } : {}, text });
  }

  /** Change badge: good/bad colour depends on whether up is good. */
  function deltaBadge(current, previous, { lowerIsBetter = false } = {}) {
    if (previous === null || previous === undefined) return null;
    let tone = 'neutral';
    let label;
    let direction = 'flat';
    if (previous === 0 && current === 0) label = '0%';
    else if (previous === 0) { label = 'New'; direction = 'up'; }
    else {
      const change = ((current - previous) / previous) * 100;
      const rounded = Math.abs(change) >= 10 ? Math.round(change) : Math.round(change * 10) / 10;
      label = `${rounded > 0 ? '+' : ''}${rounded}%`;
      direction = rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'flat';
    }
    if (direction !== 'flat') tone = (direction === 'up') !== lowerIsBetter ? 'good' : 'bad';
    const node = el('span', { class: 'delta', dataset: { tone } }, [icon(direction), label]);
    node.setAttribute('aria-label', `${label} versus the previous period`);
    return node;
  }

  function setBusy(busy) {
    pageEl.setAttribute('aria-busy', String(busy));
    refreshMobile.setAttribute('aria-busy', String(busy));
    for (const button of pageEl.querySelectorAll('[data-refresh]')) button.setAttribute('aria-busy', String(busy));
  }

  // ------------------------------------------------------------ Charts

  /** Splits a series into runs of consecutive non-null points. */
  function runs(points) {
    const out = [];
    let current = [];
    for (const point of points) {
      if (point.value === null) { if (current.length) out.push(current); current = []; } else current.push(point);
    }
    if (current.length) out.push(current);
    return out;
  }
  function linePath(points) {
    return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  }
  function niceMax(max) {
    if (max <= 4) return 4;
    const magnitude = 10 ** Math.floor(Math.log10(max / 4));
    return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * magnitude).find((candidate) => candidate * 4 >= max) * 4;
  }
  function gradient(defs, id, opacityTop) {
    const grad = svg('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 });
    grad.append(
      // Colour comes from CSS (.grad-stop): presentation attributes can't read custom properties.
      svg('stop', { class: 'grad-stop', offset: '0%', 'stop-opacity': opacityTop }),
      svg('stop', { class: 'grad-stop', offset: '100%', 'stop-opacity': 0 }),
    );
    defs.append(grad);
  }

  function sparkline(values) {
    const node = svg('svg', { class: 'kpi-spark', viewBox: '0 0 100 36', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    const tracked = values.filter((v) => v !== null);
    if (tracked.length < 2) return node;
    // Scaled to the series' own range (not from zero) so movement is visible.
    const max = Math.max(...tracked);
    const min = Math.min(...tracked);
    const span = max - min || 1;
    const id = `spark${chartSeq += 1}`;
    const defs = svg('defs');
    gradient(defs, id, 0.18);
    node.append(defs);
    const step = 100 / (values.length - 1);
    const points = values.map((value, i) => ({ x: i * step, y: value === null ? null : 32 - ((value - min) / span) * 24, value }));
    for (const run of runs(points)) {
      if (run.length < 2) continue;
      node.append(svg('path', { class: 'chart-area', fill: `url(#${id})`, d: `${linePath(run)} L${run.at(-1).x},36 L${run[0].x},36 Z` }));
      node.append(svg('path', { class: 'chart-line', d: linePath(run) }));
    }
    return node;
  }

  /**
   * Daily area chart for the selected period, with the previous period as a
   * dashed comparison line, today's incomplete value dashed, gaps (untracked
   * days) left as gaps, a hover/keyboard crosshair and a table view.
   */
  function average(values) {
    const tracked = values.filter((v) => v !== null);
    return tracked.length ? Math.round(sum(tracked) / tracked.length) : null;
  }

  function areaChart({ title, days, values, previous, unit, emptyNote, aggregate = 'sum' }) {
    const card = el('section', { class: 'card chart-card', 'aria-label': title });
    // Daily counts of distinct riders can't be added up across days (the
    // same rider is counted every day), so those charts headline an average.
    const combine = aggregate === 'average' ? average : sum;
    const total = combine(values);
    const tracked = values.some((v) => v !== null);
    const previousTotal = previous && previous.some((v) => v !== null) ? combine(previous) : null;
    card.append(el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h3', { class: 'card-title', text: title }),
        el('div', { class: 'chart-figure' }, [
          el('span', { class: 'chart-total', text: tracked ? formatNumber(total) : '—' }),
          tracked && previousTotal !== null ? deltaBadge(total, previousTotal) : null,
        ]),
        el('p', { class: 'card-description', text: aggregate === 'average' ? `${unit}, daily average over the last ${days.length} days` : `${unit} in the last ${days.length} days` }),
      ]),
    ]));
    const body = el('div', { class: 'chart-body' });
    const plot = svg('svg', { class: 'chart-svg', role: 'img', tabindex: 0, 'aria-label': `${title}. Use the left and right arrow keys to read daily values, or open the table.` });
    const tooltip = el('div', { class: 'tooltip', role: 'status', hidden: true });
    body.append(plot, tooltip);
    if (!tracked && emptyNote) body.append(el('div', { class: 'chart-empty' }, [el('p', { text: emptyNote })]));
    card.append(body);

    const tableWrap = el('div', { class: 'table-scroll', hidden: true, tabindex: '0', role: 'region', 'aria-label': `${title} by day` });
    const toggle = el('button', { type: 'button', class: 'chart-table-toggle', 'aria-expanded': 'false', text: 'View as table' });
    toggle.addEventListener('click', () => {
      tableWrap.hidden = !tableWrap.hidden;
      toggle.setAttribute('aria-expanded', String(!tableWrap.hidden));
      toggle.textContent = tableWrap.hidden ? 'View as table' : 'Hide table';
    });
    card.append(el('div', { class: 'chart-legend' }, [
      el('span', { class: 'legend-key', text: 'This period' }),
      previousTotal !== null ? el('span', { class: 'legend-key compare', text: 'Previous period' }) : null,
      el('span', { class: 'legend-key partial', text: 'Today (so far)' }),
      // The shaded stretch at the start is days before this measure was collected.
      tracked && values[0] === null ? el('span', { class: 'legend-key untracked', text: 'Not tracked yet' }) : null,
      toggle,
    ]));
    tableWrap.append(el('table', { class: 'table' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Day (UTC)' }), el('th', { class: 'num', text: 'This period' }), previous ? el('th', { class: 'num', text: 'Previous period' }) : null])]),
      el('tbody', {}, days.map((day, i) => el('tr', {}, [
        el('td', { text: formatDay(day, 'long') }),
        el('td', { class: 'num', text: values[i] === null ? 'Not tracked' : numberFormat.format(values[i]) }),
        previous ? el('td', { class: 'num', text: previous[i] === null ? '—' : numberFormat.format(previous[i]) }) : null,
      ])).reverse()),
    ]));
    card.append(tableWrap);

    let active = null;
    const draw = () => {
      plot.replaceChildren();
      const width = Math.max(plot.getBoundingClientRect().width || 320, 220);
      const height = Math.max(plot.getBoundingClientRect().height || 190, 150);
      const pad = { top: 8, right: 36, bottom: 22, left: 4 };
      const plotW = width - pad.left - pad.right;
      const plotH = height - pad.top - pad.bottom;
      plot.setAttribute('viewBox', `0 0 ${width} ${height}`);
      const all = [...values, ...(previous ?? [])].filter((v) => v !== null);
      const max = niceMax(Math.max(0, ...all));
      const x = (i) => pad.left + (days.length === 1 ? plotW / 2 : (i / (days.length - 1)) * plotW);
      const y = (v) => pad.top + plotH - (v / max) * plotH;
      const id = `area${chartSeq += 1}`;
      const defs = svg('defs');
      gradient(defs, id, 0.22);
      plot.append(defs);

      for (const tick of [max, max / 2]) {
        plot.append(svg('line', { class: 'chart-grid', x1: pad.left, x2: pad.left + plotW, y1: y(tick), y2: y(tick) }));
        const label = svg('text', { class: 'chart-tick', x: width - 2, y: y(tick) + 4, 'text-anchor': 'end' });
        label.textContent = formatNumber(tick);
        plot.append(label);
      }
      plot.append(svg('line', { class: 'chart-baseline', x1: pad.left, x2: pad.left + plotW, y1: y(0), y2: y(0) }));
      const zero = svg('text', { class: 'chart-tick', x: width - 2, y: y(0) + 4, 'text-anchor': 'end' });
      zero.textContent = '0';
      plot.append(zero);

      // Untracked stretch before collection began.
      const firstTracked = values.findIndex((v) => v !== null);
      if (firstTracked > 0) {
        plot.append(svg('rect', { class: 'chart-untracked', x: pad.left, y: pad.top, width: x(firstTracked) - pad.left, height: plotH, rx: 4 }));
      }

      // Evenly spaced date labels, at least ~72px apart, always ending on the last day.
      const maxLabels = Math.max(2, Math.min(6, Math.floor(plotW / 72)));
      const stride = Math.max(1, Math.ceil((days.length - 1) / (maxLabels - 1)));
      const labelIdx = [];
      for (let i = days.length - 1; i >= 0; i -= stride) labelIdx.unshift(i);
      for (const i of labelIdx) {
        const label = svg('text', { class: 'chart-tick', x: x(i), y: height - 4, 'text-anchor': i === days.length - 1 ? 'end' : i === labelIdx[0] && x(i) - pad.left < 24 ? 'start' : 'middle' });
        label.textContent = formatDay(days[i]);
        plot.append(label);
      }

      if (previous) {
        const prevPoints = previous.map((v, i) => ({ x: x(i), y: v === null ? 0 : y(v), value: v }));
        for (const run of runs(prevPoints)) if (run.length > 1) plot.append(svg('path', { class: 'chart-compare', d: linePath(run) }));
      }
      const points = values.map((v, i) => ({ x: x(i), y: v === null ? 0 : y(v), value: v }));
      const lastIndex = points.length - 1;
      for (const run of runs(points)) {
        const complete = run.at(-1) === points[lastIndex] && run.length > 1 ? run.slice(0, -1) : run;
        if (run.length > 1) plot.append(svg('path', { class: 'chart-area', fill: `url(#${id})`, d: `${linePath(run)} L${run.at(-1).x},${y(0)} L${run[0].x},${y(0)} Z` }));
        if (complete.length > 1) plot.append(svg('path', { class: 'chart-line', d: linePath(complete) }));
        if (complete !== run) plot.append(svg('path', { class: 'chart-line partial', d: linePath(run.slice(-2)) }));
        if (run.length === 1) plot.append(svg('circle', { class: 'chart-dot', cx: run[0].x, cy: run[0].y, r: 3 }));
      }

      const cursor = svg('line', { class: 'chart-cursor', y1: pad.top, y2: pad.top + plotH, visibility: 'hidden' });
      const dot = svg('circle', { class: 'chart-dot', r: 4, visibility: 'hidden' });
      plot.append(cursor, dot);
      const overlay = svg('rect', { x: pad.left, y: 0, width: plotW, height, fill: 'transparent' });
      plot.append(overlay);

      const show = (i) => {
        active = i;
        cursor.setAttribute('x1', x(i));
        cursor.setAttribute('x2', x(i));
        cursor.setAttribute('visibility', 'visible');
        if (values[i] !== null) {
          dot.setAttribute('cx', x(i));
          dot.setAttribute('cy', y(values[i]));
          dot.setAttribute('visibility', 'visible');
        } else dot.setAttribute('visibility', 'hidden');
        const isToday = i === lastIndex;
        tooltip.replaceChildren(
          el('div', { class: 'tooltip-date', text: `${formatDay(days[i], 'long')}${isToday ? ' · so far' : ''}` }),
          el('div', { class: 'tooltip-row' }, [el('span', { class: 'key' }), el('span', { class: 'label', text: 'This period' }), el('span', { class: 'value', text: values[i] === null ? 'Not tracked yet' : numberFormat.format(values[i]) })]),
          previous ? el('div', { class: 'tooltip-row' }, [el('span', { class: 'key compare' }), el('span', { class: 'label', text: 'Previous' }), el('span', { class: 'value', text: previous[i] === null ? '—' : numberFormat.format(previous[i]) })]) : null,
        );
        tooltip.hidden = false;
        const box = plot.getBoundingClientRect();
        const bodyBox = body.getBoundingClientRect();
        const scale = box.width / width;
        const px = box.left - bodyBox.left + x(i) * scale;
        const tw = tooltip.offsetWidth;
        const left = px + 12 + tw > bodyBox.width ? px - 12 - tw : px + 12;
        tooltip.style.left = `${Math.max(0, left)}px`;
        tooltip.style.top = `${box.top - bodyBox.top + 4}px`;
      };
      const hide = () => {
        active = null;
        cursor.setAttribute('visibility', 'hidden');
        dot.setAttribute('visibility', 'hidden');
        tooltip.hidden = true;
      };
      const indexAt = (clientX) => {
        const box = plot.getBoundingClientRect();
        const local = ((clientX - box.left) / box.width) * width;
        return Math.min(days.length - 1, Math.max(0, Math.round(((local - pad.left) / plotW) * (days.length - 1))));
      };
      overlay.addEventListener('pointermove', (event) => show(indexAt(event.clientX)));
      overlay.addEventListener('pointerdown', (event) => show(indexAt(event.clientX)));
      overlay.addEventListener('pointerleave', hide);
      plot.onkeydown = (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const next = active === null ? lastIndex : Math.min(lastIndex, Math.max(0, active + (event.key === 'ArrowRight' ? 1 : -1)));
        show(next);
      };
      plot.onblur = hide;
      // Keyboard reading always starts from the latest day.
      plot.onfocus = () => { active = null; };
    };
    card.redraw = draw;
    return card;
  }

  // ------------------------------------------------------------ Page chrome

  // One consistent, keyboard-operable period control for reports that own
  // a meaningful time axis. Operational queues and record details remain
  // unfiltered, so urgent work cannot vanish behind an analytics preference.
  function reportingWindow(accessibleName = 'Reporting period') {
    const label = el('label', { class: 'reporting-range' }, [
      el('span', { class: 'reporting-range-caption', text: 'Period' }),
    ]);
    const select = el('select', { class: 'reporting-range-select', 'aria-label': accessibleName }, [
      el('option', { value: '7', text: 'Last 7 days' }),
      el('option', { value: '30', text: 'Last 30 days' }),
    ]);
    select.value = String(period);
    select.addEventListener('change', () => {
      const next = Number(select.value);
      if (next !== 7 && next !== 30) return;
      // Never silently wipe staff access form drafts merely to change a chart.
      const staffForm = view === 'staff' ? pageEl.querySelector('#addStaffForm') : null;
      const unsavedStaffInput = staffForm && [...staffForm.querySelectorAll('input')]
        .some((input) => input.value.trim().length > 0);
      const pendingSearch = (view === 'riders' &&
        pageEl.querySelector('input[aria-label="Search riders"]')?.value !== riderQuery) ||
        (view === 'audit' &&
        pageEl.querySelector('input[aria-label="Show actions for one rider"]')?.value !== auditRider);
      if (unsavedStaffInput || pendingSearch) {
        select.value = String(period);
        flash('Apply or clear your form edits before changing the date range.', 'warning');
        return;
      }
      period = next;
      savePeriod(next);
      if (view === 'insights' && overviewCache) {
        renderInsights(overviewCache);
        pageEl.querySelector('.reporting-range-select')?.focus({ preventScroll: true });
      } else {
        focusReportingWindowAfterNextRender = true;
        void render();
      }
    });
    label.append(select);
    return label;
  }

  function periodCutoff(days = period) { return Date.now() - days * 86_400_000; }
  function inReportingWindow(timestamp, days = period) {
    const milliseconds = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
    return Number.isFinite(milliseconds) && milliseconds >= periodCutoff(days);
  }

  /** An ⓘ button with background on a page: shown on hover, keyboard focus
   *  or a tap (touch screens have no hover); Escape or a tap elsewhere closes it. */
  let infoTipCount = 0;
  function infoTip(text, about) {
    const id = `info-tip-${++infoTipCount}`;
    const bubble = el('div', { class: 'info-bubble', id, role: 'note', hidden: true, text });
    const button = el('button', { type: 'button', class: 'info-tip', 'aria-label': `About ${about}`, 'aria-expanded': 'false', 'aria-controls': id }, [icon('info')]);
    const wrap = el('span', { class: 'info-wrap' }, [button, bubble]);
    let pinned = false;
    // Placed against the window, so it never runs off a narrow screen.
    const place = () => {
      if (bubble.hidden) return;
      const rect = button.getBoundingClientRect();
      const width = bubble.offsetWidth;
      bubble.style.top = `${Math.round(rect.bottom + 6)}px`;
      bubble.style.left = `${Math.round(Math.max(16, Math.min(rect.left - 8, window.innerWidth - width - 16)))}px`;
    };
    const show = (open) => {
      bubble.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      place();
    };
    window.addEventListener('scroll', place, { passive: true });
    window.addEventListener('resize', place);
    button.addEventListener('click', () => { pinned = !pinned || bubble.hidden; show(pinned); });
    wrap.addEventListener('mouseenter', () => show(true));
    wrap.addEventListener('mouseleave', () => { if (!pinned) show(false); });
    button.addEventListener('focus', () => show(true));
    wrap.addEventListener('focusout', (event) => { if (!wrap.contains(event.relatedTarget)) { pinned = false; show(false); } });
    wrap.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !bubble.hidden) { event.stopPropagation(); pinned = false; show(false); } });
    document.addEventListener('click', (event) => { if (!bubble.hidden && !wrap.contains(event.target)) { pinned = false; show(false); } });
    return wrap;
  }

  // What each page is for, behind the ⓘ beside its title. Pages that pass
  // their own text (it depends on what's shown) override this.
  const PAGE_ABOUT = {
    overview: 'Your starting point: what needs a decision now, the work queues your role covers and this week’s headline figures.',
    company: 'Each part of the company and where its staff work happens. Open an area to go straight to its queue.',
    inbox: 'Everything waiting for a decision in one list: rider reports and reported Social posts, most urgent first. Open an item to claim it, review the evidence and record a decision in Moderation.',
    riders: 'Find any rider by name, username, email or ID. Open a rider for their account, history and staff notes. Exports leave email addresses out.',
    moderation: 'Review reported riders and Social posts and decide what happens. Every decision is recorded in the audit log with your note.',
    notifications: 'Send a push notification to every rider who has them turned on. Preview it and test it on your own device first. Every send is recorded with a note.',
    announcements: 'A banner on the rider map for a set time. It never shows while a rider is moving, and riders can close it.',
    settings: 'App-wide settings: how long hazard reports stay on the map, the oldest phone app version allowed and the store links. Every change is recorded with a note.',
    switches: 'Pause a feature for every rider at once, for example during an incident. Every change is recorded with a note and shown here.',
    cases: 'Internal work cases: incidents, privacy requests, appeals and customer support. You see the workstreams your role covers.',
    partners: 'Seller and advertiser applications. Check each against the checklist and record the decision with a note.',
    safety: 'What riders reported, what staff decided and how quickly, laid out like the EU Digital Services Act transparency template with its codes. Counts only. “Not recorded” means the Staff Hub doesn’t track that yet.',
    approvals: 'Deleting a rider’s account and sending a push to every rider need a second admin. Requests wait here for a day. When there’s no other admin, the action goes ahead and the audit log says so.',
    staff: 'Who can use the Staff Hub and what each role can do. Only admins add, change or remove staff.',
    system: 'Live health of the service and the outside services it uses, app crash reports, and how long each kind of data is kept.',
  };

  function pageHeader(title, subtitle, actions = [], info = null) {
    info ??= title === VIEW_TITLES[view] ? PAGE_ABOUT[view] ?? null : null;
    const refresh = el('button', { type: 'button', class: 'button desktop-refresh', dataset: { refresh: '' }, text: 'Refresh' });
    refresh.addEventListener('click', () => void confirmLeaveDraft().then((go) => { if (go) void render(); }));
    // The shell already identifies the Operations Hub and current section.
    // Keep that context available, but avoid repeating an eyebrow and several
    // paragraphs above the working area on every screen.
    const context = subtitle ? el('p', { class: 'page-subtitle', text: subtitle }) : null;
    return el('div', { class: 'page-header' }, [
      el('div', { class: 'page-heading' }, [
        info
          ? el('div', { class: 'page-title-row' }, [el('h1', { class: 'page-title', tabindex: '-1', text: title }), infoTip(info, title)])
          : el('h1', { class: 'page-title', tabindex: '-1', text: title }),
        context,
      ]),
      el('div', { class: 'actions page-header-actions' }, [
        ['insights', 'revenue', 'cases', 'audit'].includes(view)
          ? reportingWindow()
          : (({
            moderation: 'Live moderation queue',
            audit: 'Recent audit sample',
            system: 'Live service status',
            rider: 'Account record',
            case: 'Recent case events',
          })[view] ? el('span', { class: 'reporting-scope', text: ({
            moderation: 'Live moderation queue',
            audit: 'Recent audit sample',
            system: 'Live service status',
            rider: 'Account record',
            case: 'Recent case events',
          })[view] }) : null),
        ...actions, refresh,
      ]),
    ]);
  }

  function segmented(options, value, onChange, label) {
    const group = el('div', { class: 'segmented', role: 'group', 'aria-label': label });
    for (const [id, text] of options) {
      const button = el('button', { type: 'button', 'aria-pressed': String(id === value), text });
      button.addEventListener('click', () => { if (id !== value) onChange(id); });
      group.append(button);
    }
    return el('div', { class: 'scroll-row' }, [group]);
  }

  // ------------------------------------------------------------ Filters
  // Every list filters the same way: one bar holding, in this order, view
  // tabs (segmented), a search box with its own button, and compact
  // dropdowns captioned inside the box like the Period picker. A count of
  // what's shown sits at the far end.
  function filterSelect(caption, options, value, onChange, ariaLabel = caption) {
    const select = el('select', { class: 'reporting-range-select filter-select', 'aria-label': ariaLabel },
      options.map(([optionValue, text]) => el('option', { value: optionValue, text })));
    select.value = value;
    select.addEventListener('change', () => onChange(select.value));
    return el('label', { class: 'reporting-range filter-field' }, [el('span', { class: 'reporting-range-caption', text: caption }), select]);
  }
  function searchBox({ label, placeholder, value = '', onSubmit, button = 'Search', maxlength = 100 }) {
    const input = el('input', { class: 'input', type: 'search', placeholder, 'aria-label': label, maxlength,
      autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
    input.value = value;
    const form = el('form', { class: 'search-form', role: 'search' }, [
      el('div', { class: 'search' }, [icon('search'), input]),
      el('button', { type: 'submit', class: 'button', text: button }),
    ]);
    form.addEventListener('submit', (event) => { event.preventDefault(); onSubmit(input.value.trim()); });
    form.input = input;
    return form;
  }
  function filterBar(items, { label = null, count = null, className = '', countClass = '' } = {}) {
    return el('div', { class: `toolbar filter-bar ${className}`.trim(), role: label ? 'group' : null, 'aria-label': label }, [
      ...items,
      count === null ? null : el('span', { class: `filter-count ${countClass}`.trim(), role: 'status', text: count }),
    ]);
  }

  function emptyState(iconName, title, text) {
    return el('div', { class: 'empty' }, [icon(iconName), el('p', { class: 'empty-title', text: title }), text ? el('p', { class: 'empty-text', text }) : null]);
  }

  /**
   * The note every staff change is recorded with, the same on every page: a
   * visible label, a "Required" marker and a hint that stays visible while
   * typing (a placeholder would vanish). `context` names the item for screen
   * readers when several notes share a page; the hint is read as the field's
   * description. Returns the field to place and the input to read.
   */
  let auditNoteCount = 0;
  function auditNote({ label = 'Note for the audit log', hint = null, context = null, required = true,
    requiredText = 'Required', multiline = true, rows = 3, maxlength = MAX_NOTE_LENGTH, className = 'note', id = null } = {}) {
    const inputId = id || `audit-note-${++auditNoteCount}`;
    const hintId = `${inputId}-hint`;
    const input = el(multiline ? 'textarea' : 'input', {
      class: className, id: inputId, maxlength, rows: multiline ? rows : null, autocomplete: 'off',
      'aria-describedby': hint ? hintId : null, required: required || null,
    });
    const field = el('div', { class: 'field audit-note' }, [
      el('div', { class: 'field-label-row' }, [
        el('label', { class: 'field-name', for: inputId }, [label, context ? el('span', { class: 'visually-hidden', text: ` (${context})` }) : null]),
        requiredText ? el('span', { class: 'field-required', 'aria-hidden': 'true', text: requiredText }) : null,
      ]),
      hint ? el('p', { class: 'field-hint', id: hintId, text: hint }) : null,
      input,
    ]);
    return { field, input };
  }

  // Figure pages load into a placeholder of their own shape, so the page
  // doesn't jump from a list outline to tiles and charts.
  const FIGURE_SKELETONS = {
    insights: { kpis: 8, charts: 'Trends' },
    revenue: { kpis: 4, charts: 'Trend' },
    overview: { kpis: 4, charts: null },
  };
  function skeletonOverview(view = 'insights') {
    const shape = FIGURE_SKELETONS[view];
    const kpi = () => el('div', { class: 'card kpi' }, [el('div', { class: 'skeleton sk-label' }), el('div', { class: 'skeleton sk-value' }), el('div', { class: 'skeleton sk-foot' })]);
    return [
      pageHeader(VIEW_TITLES[view], null),
      el('div', { class: 'kpis' }, Array.from({ length: shape.kpis }, kpi)),
      ...(shape.charts ? [
        el('h2', { class: 'section-title', text: shape.charts }),
        el('div', { class: 'charts' }, Array.from({ length: 2 }, () => el('div', { class: 'card' }, [el('div', { class: 'skeleton sk-chart' })]))),
      ] : skeletonList()),
    ];
  }

  function skeletonList() {
    return [el('div', { class: 'card' }, Array.from({ length: 5 }, () => el('div', { class: 'list-row' }, [
      el('div', { class: 'skeleton avatar' }), el('div', {}, [el('div', { class: 'skeleton sk-label' }), el('div', { class: 'skeleton sk-foot' })]),
    ])))];
  }

  // ------------------------------------------------------------ Overview

  function kpiCard({ label, value, delta, foot, spark }) {
    return el('div', { class: 'card kpi' }, [
      el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: label })]),
      el('div', { class: 'kpi-value-row' }, [el('div', { class: 'kpi-value', text: value }), delta]),
      el('div', { class: 'kpi-foot' }, [].concat(foot ?? '')),
      spark ?? el('div', { class: 'kpi-spacer' }),
    ]);
  }

  /** Signed up → verified → first ride → came back, for one sign-up cohort. */
  function funnelCard(funnel) {
    const steps = [
      ['Signed up', funnel.signedUp],
      ['Verified email', funnel.verified],
      ['First ride or Nearby', funnel.firstRide],
      ['Came back after a week', funnel.returned],
    ];
    const cohort = `Riders who signed up ${formatDay(new Date(funnel.cohortStart).toISOString().slice(0, 10))} – ${formatDay(new Date(funnel.cohortEnd).toISOString().slice(0, 10))}`;
    const header = el('div', { class: 'card-header' }, [el('div', {}, [
      el('h3', { class: 'card-title', text: 'Activation' }),
      el('p', { class: 'card-description', text: cohort }),
    ])]);
    if (funnel.signedUp === 0) {
      return el('section', { class: 'card funnel' }, [header, el('p', { class: 'funnel-empty', text: 'No sign-ups in this window yet.' })]);
    }
    const rows = steps.map(([name, value], i) => {
      const share = percent(value, funnel.signedUp) ?? 0;
      const fill = el('span', { class: 'funnel-fill' });
      // CSSOM rather than a style attribute: the page's CSP forbids inline styles.
      fill.style.width = `${Math.max(share, value > 0 ? 1 : 0)}%`;
      const step = i === 0 ? null : percent(value, steps[i - 1][1]);
      return el('li', { class: 'funnel-step' }, [
        el('div', { class: 'funnel-label' }, [
          el('span', { class: 'stat-name', text: name }),
          el('span', { class: 'stat-value', text: `${formatNumber(value)} · ${share}%` }),
        ]),
        el('div', { class: 'funnel-track', role: 'presentation' }, [fill]),
        step === null ? null : el('span', { class: 'funnel-step-rate', text: `${step}% of the step before` }),
      ]);
    });
    const undercount = funnel.rideTrackingSince && funnel.rideTrackingSince > funnel.cohortStart
      ? el('p', { class: 'funnel-note', text: `First rides are counted from ${formatDay(new Date(funnel.rideTrackingSince).toISOString().slice(0, 10))}, so earlier sign-ups may show too few.` })
      : null;
    return el('section', { class: 'card funnel' }, [header, el('ol', { class: 'funnel-steps' }, rows), undercount]);
  }


  /** One work card: a live count, what it means and where to act on it.
   *  Every figure comes from the backend; nothing here is analytics. */
  /** One queue figure: label, number, an optional short qualifier and a
   *  quiet link to the page where the work is done. */
  function workCard({ label, value, detail = '', destination, action, attention = false, onOpen }) {
    const children = [
      el('div', { class: 'operation-label', text: label }),
      el('strong', { class: 'operation-value', text: String(value) }),
      detail ? el('p', { class: 'operation-description', text: detail }) : null,
    ];
    if (destination && allowed(VIEW_PERMISSIONS[destination])) {
      const button = el('button', { type: 'button', class: 'operation-action', text: action });
      button.addEventListener('click', () => { onOpen?.(); selectView(destination); });
      children.push(button);
    }
    return el('div', { class: 'operation-card', dataset: { attention: String(attention), zero: String(String(value) === '0') } }, children);
  }

  /** The Overview's queue: reports and cases waiting on staff, then what is
   *  happening on the road right now. Trends live in Insights only. */
  function operationsSummary({ activity, safety, generatedAt }, workload, partners) {
    const generated = new Date(generatedAt);
    const updatedAt = Number.isNaN(generated.getTime()) ? ''
      : 'Updated ' + generated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const totals = workload?.totals;
    const cards = [];
    // Each card appears only for staff whose role can act on it.
    if (allowed('moderate')) {
      const social = safety.openSocialPosts ?? 0;
      const waiting = safety.openReports + social;
      cards.push(workCard({ label: 'Reports awaiting review', value: formatNumber(waiting),
        detail: social ? `${formatNumber(safety.openReports)} rider · ${formatNumber(social)} Social post${social === 1 ? '' : 's'}` : '',
        destination: social && !safety.openReports ? 'inbox' : 'moderation', action: 'Review reports', attention: waiting > 0 }));
    }
    if (totals) {
      cards.push(
        workCard({ label: 'Cases without an owner', value: formatNumber(totals.unassigned),
          destination: 'cases', action: 'Assign cases',
          attention: totals.unassigned > 0, onOpen: () => { caseOwner = 'unassigned'; } }),
        workCard({ label: 'Urgent cases', value: formatNumber(totals.urgent),
          destination: 'cases', action: 'Open case desk', attention: totals.urgent > 0 }),
        workCard({ label: 'Assigned to you', value: formatNumber(totals.mine),
          destination: 'cases', action: 'My cases', onOpen: () => { caseOwner = 'mine'; } }),
      );
    }
    if (partners) {
      cards.push(workCard({ label: 'Partner applications', value: formatNumber(partners.awaitingReview),
        detail: partners.infoRequested ? `${formatNumber(partners.infoRequested)} waiting on the business` : '',
        destination: 'partners', action: 'Review applications', attention: partners.awaitingReview > 0, onOpen: () => { partnerStatus = 'open'; } }));
    }
    cards.push(workCard({ label: 'Rides in progress', value: formatNumber(activity.activeRides),
      detail: `${formatNumber(activity.liveNearbyNow)} riders live on Nearby` }));
    return el('section', { class: 'operations-summary', 'aria-label': 'Operations at a glance' }, [
      el('div', { class: 'operations-head' }, [
        el('h2', { class: 'section-title', text: 'Work queues' }),
        updatedAt ? el('span', { class: 'operations-updated', text: updatedAt }) : null,
      ]),
      el('div', { class: 'operations-grid', dataset: { count: String(cards.length) } }, cards),
    ]);
  }

  // Portfolio figures come only from the authorised backend snapshot. A
  // disconnected domain explicitly says so instead of displaying fake KPIs.
  function companyCommandCentre() {
    const unit = ({ title, status, description, fact, destination, action, permittedRoles, startKind, unavailable = false }) => {
      const canOpen = destination && allowed(VIEW_PERMISSIONS[destination])
        && (!permittedRoles || permittedRoles.includes(me?.role));
      const button = canOpen ? el('button', { type: 'button', class: 'button button-small', text: action }) : null;
      if (button) button.addEventListener('click', () => { if (startKind) caseKind = startKind; selectView(destination); });
      return el('article', { class: 'company-unit', dataset: { unavailable: String(unavailable) } }, [
        el('div', { class: 'company-unit-header' }, [
          el('h3', { class: 'company-unit-title', text: title }),
          el('span', { class: 'company-unit-status', dataset: { status: unavailable ? 'unavailable' : 'available' }, text: status }),
        ]),
        el('p', { class: 'company-unit-description', text: description }),
        el('div', { class: 'company-unit-fact', text: fact }),
        button,
      ]);
    };
    return (
      el('section', { class: 'company-portfolio', 'aria-label': 'Company operations' }, [
        el('div', { class: 'company-section-heading' }, [
          el('h2', { class: 'section-title', text: 'Company operations' }),
          el('p', { class: 'company-section-description', text: 'Connected areas open existing staff workflows. Reporting gaps are explicitly identified.' }),
        ]),
        el('div', { class: 'company-grid' }, [
          unit({ title: 'Rider Comms', status: 'Connected',
            description: 'Rider accounts, group journeys, community activity and live road reporting.',
            fact: 'Rider search, account help and live road reports',
            destination: 'riders', action: 'Explore riders' }),
          unit({ title: 'Rider Social', status: 'Moderation',
            description: 'Photo posts and Reels are reviewed through the shared trust and safety workflow. No fabricated Social audience figures.',
            fact: 'Post and Reel reports share the moderation queue',
            destination: 'inbox', action: 'Review Social queue' }),
          unit({ title: 'Trust & safety', status: 'Connected',
            description: 'Triage rider reports, act on reported content and preserve case history and audit evidence.',
            fact: 'Reports, decisions and the audit log',
            destination: 'inbox', action: 'Open action inbox' }),
          unit({ title: 'Customer support', status: 'Account tools',
            description: 'Create and track internal rider support cases, investigate accounts and record handovers. Customer messages and SLA automation are not yet connected.',
            fact: 'Staff case desk connected · customer messaging pending',
            destination: 'cases', action: 'Open support cases', startKind: 'support', permittedRoles: ['admin', 'support'] }),
          unit({ title: 'People & access', status: 'Role-gated',
            description: 'Manage operational staff roles, recent authentication events and privileged access.',
            fact: 'Roles: Admin · Moderator · Support · Analyst',
            destination: 'staff', action: 'Manage staff roles' }),
          unit({ title: 'Platform reliability', status: 'Connected',
            description: 'Backend readiness, provider configuration, request performance and recovery runbooks.',
            fact: 'Health, traffic and database diagnostics',
            destination: 'system', action: 'Inspect platform' }),
          unit({ title: 'Privacy & compliance', status: 'Connected',
            description: 'Privacy requests as cases with the one-month legal deadline, reviewed data access copies, account deletion and the audit trail. Identity checks are done by staff.',
            fact: 'Privacy cases · access requests · erasure',
            destination: 'cases', action: 'Open privacy cases', startKind: 'privacy', permittedRoles: ['admin'] }),
          unit({ title: 'Commercial & billing', status: 'Partial',
            description: 'Subscriptions by plan and store, new and ended, with estimated revenue at list price. Store payouts, refunds and tax need the App Store and Google Play finance reports.',
            fact: 'Subscriptions · estimated revenue',
            destination: 'revenue', action: 'Open revenue', permittedRoles: ['admin'] }),
        ]),
        el('p', { class: 'company-methodology', text:
          'Scope: Rider Comms accounts and activity share a backend with Rider Social. Social audience, customer messaging and response SLAs, finance reconciliation and company-wide revenue require dedicated, permission-scoped datasets before they can be reported here.' }),
      ])
    );
  }

  // Use the source timestamp, not the viewer's current clock, when describing
  // freshness. Explicit UTC avoids ambiguous date cutoffs across staff devices.
  function snapshotTimestamp(value) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) return 'Snapshot time unavailable';
    return 'Snapshot as of ' + instant.toLocaleString('en-GB', {
      day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short',
    });
  }

  // The landing workspace is today's work only; figures and trends are in
  // Insights, and service health is in System.
  /** Greeting with the staff member's own local time, updated each minute
   *  while the Overview is on screen. Times are the device's, not UTC. */
  function welcomeBanner(waiting = 0) {
    const greetingFor = (date) => {
      const hour = date.getHours();
      return hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    };
    const greeting = el('span', {});
    const time = el('time', { class: 'welcome-time' });
    const date = el('span', { class: 'welcome-date' });
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const update = () => {
      const now = new Date();
      greeting.textContent = greetingFor(now) + ', ';
      time.setAttribute('datetime', now.toISOString());
      time.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      date.textContent = now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' }) + (zone ? ' · ' + zone.replace(/_/g, ' ') : '');
    };
    update();
    const due = allowed('moderate') && waiting > 0
      ? el('span', { class: 'welcome-due', text: ` · ${formatNumber(waiting)} ${waiting === 1 ? 'item needs' : 'items need'} a decision` }) : null;
    const banner = el('section', { class: 'welcome-banner', 'aria-label': 'Welcome' }, [
      el('p', { class: 'welcome-greeting' }, [greeting, el('span', { dataset: { welcomeName: '' }, text: staffDisplayName || 'there' })]),
      el('p', { class: 'welcome-clock' }, [time, el('span', { 'aria-hidden': 'true', text: ' · ' }), date, due]),
    ]);
    const timer = setInterval(() => {
      if (!banner.isConnected) { clearInterval(timer); return; }
      update();
    }, 30_000);
    return banner;
  }

  /** This week at a glance, each figure with its last fortnight as a trend line. */
  function overviewKpis({ riders, activity, safety, series, previous }, decisions) {
    const recent = (values) => (values ?? []).slice(-14);
    const rides = (series.ridesStarted ?? []).slice(-7);
    const ridesBefore = (series.ridesStarted ?? []).slice(-14, -7);
    const ridesTracked = rides.some((value) => value !== null);
    const waiting = safety.openReports + (safety.openSocialPosts ?? 0);
    const oldest = decisions?.length ? Math.min(...decisions.map((item) => Number(item.eventAt)).filter(Number.isFinite)) : null;
    const tiles = [
      kpiCard({ label: 'Active riders · 7 days', value: formatNumber(activity.active7d),
        foot: `${formatNumber(activity.active24h)} in the last 24 hours`, spark: sparkline(recent(series.activeRiders)) }),
      kpiCard({ label: 'New sign-ups · 7 days', value: formatNumber(riders.new7d),
        delta: deltaBadge(riders.new7d, previous.new7d), foot: 'vs previous 7 days', spark: sparkline(recent(series.signups)) }),
      kpiCard({ label: 'Rides started · 7 days', value: ridesTracked ? formatNumber(sum(rides)) : '—',
        delta: ridesTracked && ridesBefore.some((value) => value !== null) ? deltaBadge(sum(rides), sum(ridesBefore)) : null,
        foot: ridesTracked ? 'vs previous 7 days' : 'Counting starts with the next ride', spark: sparkline(recent(series.ridesStarted)) }),
      kpiCard({ label: 'Open reports', value: formatNumber(waiting),
        foot: Number.isFinite(oldest) && waiting > 0
          ? `Oldest waiting ${waitingBadge(oldest).textContent.replace(/^Waiting /, '')}` : 'Rider reports and Social posts' }),
    ];
    return el('section', { class: 'kpis overview-kpis', 'aria-label': 'This week' }, tiles);
  }

  /** The first few items in the action inbox, as a table, with a way in. */
  function decisionPanel(items) {
    const open = el('button', { type: 'button', class: 'button button-small', text: 'Open action inbox' });
    open.addEventListener('click', () => { inboxFilter = 'all'; inboxOwnerFilter = 'all'; selectView('inbox'); });
    // The five most pressing, by the same priority order as the queues.
    const shown = [...items].sort(byDue).slice(0, 5);
    return el('section', { class: 'card decision-panel', 'aria-labelledby': 'decisionTitle' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title', id: 'decisionTitle', text: 'Needs a decision' }),
        open,
      ]),
      shown.length
        ? el('div', { class: 'inbox-items' }, [inboxHead(), ...shown.map(inboxRow)])
        : emptyState('inbox', 'Nothing waiting', 'No open reports or reported Social posts right now.'),
    ]);
  }

  function renderOverview(data, workload = null, partners = null, decisions = null) {
    const waiting = data.safety.openReports + (data.safety.openSocialPosts ?? 0);
    pageEl.replaceChildren(...[
      pageHeader('Overview', null),
      welcomeBanner(waiting),
      data.series ? overviewKpis(data, decisions) : null,
      decisions ? decisionPanel(decisions) : null,
      operationsSummary(data, workload, partners),
    ].filter(Boolean));
  }

  function renderCompany(data) {
    pageEl.replaceChildren(
      pageHeader('Company areas', null),
      companyCommandCentre(data),
    );
  }

  /** One month's safety record as a CSV, for the Online Safety Act record
   *  keeping duty: what was reported, decided and how quickly (counts only). */
  function safetyRecordsControl() {
    const now = new Date();
    const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)));
    const select = el('select', { class: 'input select records-month', 'aria-label': 'Month for the safety record' },
      months.map((date) => el('option', { value: date.toISOString().slice(0, 7),
        text: date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) })));
    const download = csvExportButton('Monthly record', async () => {
      download.disabled = true;
      try {
        const { month, rows } = await api('GET', `/admin/safety/records?month=${select.value}`);
        downloadCsv(`safety-record-${month}`, [['Month (UTC)', 'Section', 'Item', 'Value'], ...rows.map((row) => [month, row.section, row.item, row.value])]);
        flash(`Safety record for ${select.selectedOptions[0].textContent} downloaded.`);
      } catch (error) {
        flash(actionErrorMessage(error), 'danger');
      } finally { download.disabled = false; }
    });
    return el('div', { class: 'records-control' }, [select, download]);
  }

  /** Second review: admins agree or disagree with a random sample of other
   *  staff's recent decisions, so the team sees how consistently rules apply. */
  // ------------------------------------------------------------ Revenue
  const PLAN_LABELS = { premium: 'Premium', premium_plus: 'Premium+' };
  const STORE_LABELS = { apple: 'App Store', google: 'Google Play' };
  const gbp = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
  const productLabel = (row) => `${PLAN_LABELS[row.tier] || row.tier} ${/annual/.test(row.productId) ? 'annual' : 'monthly'}`;

  /** Subscriptions and estimated revenue (admins only), from purchases the
   *  server verified with Apple and Google. */
  async function renderRevenue(generation) {
    const data = await api('GET', `/admin/revenue?days=${period}`);
    if (!isCurrentRender(generation)) return;
    const about = 'Counted from purchases the server verified with Apple and Google; store test purchases are left out. Revenue is an estimate at UK list price including VAT, before Apple’s and Google’s commission. Actual payouts, refunds and tax come from the stores’ finance reports.';
    const churn = `${(data.churnRate * 100).toFixed(1)}% churn`;
    // Keep the previous estimate readable during a staggered backend/dashboard roll-out.
    const estimateForPlan = (row) => row.estimatedMonthlyPence !== undefined ? row.estimatedMonthlyPence
      : (row.monthlyPence === null ? null : row.monthlyPence * row.active);
    const estimateText = (row, display) => {
      const pence = estimateForPlan(row);
      return pence === null ? (display ? '—' : '') : (display ? gbp.format(pence / 100) : (pence / 100).toFixed(2));
    };
    const kpis = el('section', { class: 'kpis', 'aria-label': 'Subscriptions' }, [
      kpiCard({ label: 'Active subscriptions', value: formatNumber(data.active),
        foot: data.cancelling ? `${formatNumber(data.cancelling)} set to end at renewal` : 'None set to end' }),
      kpiCard({ label: 'Estimated revenue', value: gbp.format(data.estimatedMonthlyPence / 100), foot: 'Per month at list price, before store fees' }),
      kpiCard({ label: `New · ${data.days} days`, value: formatNumber(data.started), foot: 'Subscriptions started' }),
      kpiCard({ label: `Ended · ${data.days} days`, value: formatNumber(data.lapsed), foot: data.lapsed ? churn : 'No subscriptions ended' }),
    ]);
    const days = data.daily.map((day) => day.day);
    const charts = el('div', { class: 'charts' }, [
      areaChart({ title: 'New subscriptions', days, values: data.daily.map((day) => day.started), previous: null, unit: 'Started each day' }),
      areaChart({ title: 'Ended subscriptions', days, values: data.daily.map((day) => day.lapsed), previous: null, unit: 'Ended or refunded each day' }),
    ]);
    const exportPlans = csvExportButton('Export CSV', () => downloadCsv('revenue-by-plan', [
      ['Plan', 'Store', 'Active', 'Set to end', 'Monthly value (GBP, list price)', 'Estimated monthly revenue (GBP)'],
      ...data.byProduct.map((row) => [productLabel(row), STORE_LABELS[row.platform] || row.platform, row.active, row.cancelling,
        row.monthlyPence === null ? '' : (row.monthlyPence / 100).toFixed(2), estimateText(row, false)]),
    ]), data.byProduct.length === 0);
    const plans = data.byProduct.length
      ? el('div', { class: 'card table-card' }, [el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'Subscriptions by plan and store' }, [el('table', { class: 'table revenue-plans' }, [
        el('thead', {}, [el('tr', {}, ['Plan', 'Store', 'Active', 'Set to end', 'List price per month', 'Estimated per month'].map((label, index) =>
          el('th', { scope: 'col', class: index > 1 ? 'num' : null, text: label })))]),
        el('tbody', {}, data.byProduct.map((row) => el('tr', {}, [
          el('td', { text: productLabel(row) }),
          el('td', { class: 'muted', text: STORE_LABELS[row.platform] || row.platform }),
          el('td', { class: 'num', text: formatNumber(row.active) }),
          el('td', { class: 'num', text: formatNumber(row.cancelling) }),
          el('td', { class: 'num', text: row.monthlyPence === null ? '—' : gbp.format(row.monthlyPence / 100) }),
          el('td', { class: 'num', text: estimateText(row, true) }),
        ]))),
      ])])])
      : el('div', { class: 'card' }, [emptyState('inbox', 'No paid subscriptions yet', 'Subscriptions appear here once riders buy Premium or Premium+ in the app.')]);
    pageEl.replaceChildren(
      pageHeader('Revenue', snapshotTimestamp(data.generatedAt), [], about),
      kpis,
      el('p', { class: 'muted', text: 'Store finance reports are not connected. This page does not show payouts, refunds or tax.' }),
      el('h2', { class: 'section-title', text: 'Trend' }),
      charts,
      el('div', { class: 'section-head' }, [el('h2', { class: 'section-title', text: 'By plan and store' }), exportPlans]),
      plans,
    );
    // Charts measure their width once they are on the page.
    requestAnimationFrame(() => { for (const chart of charts.querySelectorAll('.chart-card')) chart.redraw?.(); });
  }

  async function renderDecisionReview(generation) {
    const data = await api('GET', '/admin/decision-reviews');
    if (!isCurrentRender(generation)) return;
    await loadNames([...data.sample, ...data.recent].flatMap((item) => [item.moderatorId, item.targetRiderId, item.reviewerId]).filter(Boolean));
    if (!isCurrentRender(generation)) return;
    const rate = data.reviewed ? Math.round((data.agreed / data.reviewed) * 100) : null;
    const decisionSummary = (item) => [
      el('div', { class: 'review-top' }, [
        badge(ACTION_LABELS[item.action] || item.action, item.action === 'suspend' || item.action === 'social_post_remove' ? 'danger' : null),
        item.reason ? badge(REASON_LABELS[item.reason] || item.reason, null, true) : null,
        el('span', { class: 'review-time' }, [timeEl(item.createdAt)]),
      ]),
      el('div', { class: 'report-people' }, [personBlock('Decided by', item.moderatorId), personBlock('About', item.targetRiderId)]),
      item.details ? el('p', { class: 'report-details', text: splitReportSource(item.details).details || 'No details given.' }) : null,
      el('p', { class: 'review-note' }, [el('strong', { text: 'Their note: ' }), item.note]),
    ];
    const reviewCard = (item) => {
      const card = el('article', { class: 'card report review-card', dataset: { actionId: item.actionId } }, decisionSummary(item));
      const { field: noteField, input: note } = auditNote({ label: 'Your review note', context: `decision ${item.actionId}`,
        required: false, requiredText: 'Required if you disagree', maxlength: 1000,
        hint: 'If you disagree, say what should have happened, so the person who decided can learn from it.' });
      const agree = el('button', { type: 'button', class: 'button', text: 'Agree' });
      const disagree = el('button', { type: 'button', class: 'button button-danger', text: 'Disagree' });
      const error = el('p', { class: 'error-text', role: 'alert' });
      const send = async (verdict) => {
        if (verdict === 'disagree' && !note.value.trim()) { error.textContent = 'Say why you disagree, so the decider can learn from it.'; note.focus(); return; }
        agree.disabled = true; disagree.disabled = true; error.textContent = '';
        try {
          await api('POST', '/admin/decision-reviews', { actionId: item.actionId, verdict, note: note.value.trim() });
          await render();
          flash(verdict === 'agree' ? 'Marked as agreed.' : 'Disagreement recorded with your note.');
        } catch (failure) {
          error.textContent = actionErrorMessage(failure);
          agree.disabled = false; disagree.disabled = false;
        }
      };
      agree.addEventListener('click', () => void send('agree'));
      disagree.addEventListener('click', () => void send('disagree'));
      card.append(noteField, el('div', { class: 'actions' }, [error, agree, disagree]));
      return card;
    };
    pageEl.replaceChildren(
      pageHeader('Decision review', null, [], 'A second look at a random sample of recent decisions by other staff. Nothing changes for the rider; it shows how consistently the rules are applied.'),
      el('div', { class: 'kpis review-kpis' }, [
        kpiCard({ label: 'Reviewed · 30 days', value: formatNumber(data.reviewed), foot: 'Second reviews by admins' }),
        kpiCard({ label: 'Agreement rate', value: rate === null ? '—' : `${rate}%`, foot: rate === null ? 'No reviews yet' : `${formatNumber(data.agreed)} agreed` }),
        kpiCard({ label: 'Disagreements', value: formatNumber(data.disagreed), foot: 'Worth discussing with the team' }),
      ]),
      el('h2', { class: 'section-title', text: 'To review' }),
      data.sample.length
        ? el('div', { class: 'reports' }, data.sample.map(reviewCard))
        : el('div', { class: 'card' }, [emptyState('inbox', 'Nothing to review', 'No unreviewed decisions by other staff in the last 30 days.')]),
      el('h2', { class: 'section-title', text: 'Recent reviews' }),
      data.recent.length
        ? el('div', { class: 'card' }, [el('ul', { class: 'list' }, data.recent.map((item) => el('li', { class: 'list-row review-row' }, [
          el('div', { class: 'review-row-main' }, [
            el('strong', { text: `${ACTION_LABELS[item.action] || item.action} by ${riderLabel(item.moderatorId).name}` }),
            item.reviewNote ? el('span', { class: 'muted', text: item.reviewNote }) : null,
          ]),
          el('div', { class: 'trail' }, [badge(item.verdict === 'agree' ? 'Agreed' : 'Disagreed', item.verdict === 'agree' ? 'success' : 'danger'),
            el('span', { class: 'muted' }, [` ${riderLabel(item.reviewerId).name} · `, timeEl(item.reviewedAt)])]),
        ])))])
        : el('div', { class: 'card' }, [emptyState('inbox', 'No reviews yet', 'Reviews you and other admins make appear here.')]),
    );
  }

  /** How quickly reports are decided, how many arrive and how the queue moves. */
  function safetyPerformancePanel(stats) {
    const hours = (value) => value === null ? '—' : value < 1 ? `${Math.max(1, Math.round(value * 60))} min` : value < 48 ? `${value.toFixed(value < 10 ? 1 : 0)} h` : `${Math.round(value / 24)} days`;
    const kpis = el('div', { class: 'kpis safety-kpis' }, [
      kpiCard({ label: 'Reports received', value: formatNumber(stats.received), foot: `Last ${stats.days} days` }),
      kpiCard({ label: 'Decisions made', value: formatNumber(stats.decisions), foot: 'Dismissals, suspensions and post decisions' }),
      kpiCard({ label: 'Median time to decision', value: hours(stats.medianHoursToDecision), foot: `${formatNumber(stats.resolved)} reports closed` }),
      kpiCard({ label: '90% decided within', value: hours(stats.p90HoursToDecision), foot: `Open now: ${formatNumber(stats.openNow)}` }),
    ]);
    const backlog = areaChart({ title: 'Open reports', days: stats.backlog.days, values: stats.backlog.open,
      previous: null, unit: 'Reports waiting at the end of each day', aggregate: 'average' });
    const byStaff = Array.isArray(stats.byStaff) ? el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [el('div', {}, [
        el('h3', { class: 'card-title', text: 'Decisions by staff member' }),
        el('p', { class: 'card-description', text: `Last ${stats.days} days · from the audit log` }),
      ])]),
      stats.byStaff.length
        ? el('ul', { class: 'stat-list' }, stats.byStaff.map((row) => el('li', {}, [
          el('span', { class: 'stat-name' }, [el('a', { href: `#rider/${encodeURIComponent(row.riderId)}`, dataset: { riderLink: row.riderId }, text: row.riderId === session.riderId ? 'You' : riderLabel(row.riderId).name })]),
          el('span', { class: 'stat-value', text: formatNumber(row.decisions) }),
        ])))
        : el('p', { class: 'funnel-empty', text: 'No decisions in this period.' }),
    ]) : null;
    const records = allowed('view_audit') ? safetyRecordsControl() : null;
    return { nodes: [
      el('div', { class: 'section-head' }, [el('h2', { class: 'section-title', text: 'Trust & safety performance' }), records]),
      kpis,
      el('div', { class: 'panels safety-panels' }, [backlog, byStaff].filter(Boolean)),
    ], charts: [backlog] };
  }

  function renderInsights(data, safetyStats = null) {
    const days = period;
    const { riders, activity, social, content, safety, series, previous } = data;
    const slice = (values) => values.slice(-days);
    const prior = (values) => values.slice(-2 * days, -days);
    const newRiders = days === 7 ? riders.new7d : riders.new30d;
    const newPrev = days === 7 ? previous.new7d : previous.new30d;
    const messages = days === 7 ? social.messages7d : social.messages30d;
    const messagesPrev = days === 7 ? previous.messages7d : previous.messages30d;
    const active = days === 7 ? activity.active7d : activity.active30d;
    const ridesSeries = slice(series.ridesStarted);
    const ridesTracked = ridesSeries.some((v) => v !== null);
    const verifiedPct = percent(riders.verified, riders.total);
    const stickiness = percent(activity.active24h, activity.active30d);
    const periodText = `vs previous ${days} days`;

    const reportsLink = safety.openReports > 0 && allowed('moderate') ? el('a', { href: '#moderation', text: 'Review queue' }) : null;
    const kpis = el('div', { class: 'kpis' }, [
      kpiCard({ label: 'New riders', value: formatNumber(newRiders), delta: deltaBadge(newRiders, newPrev), foot: periodText, spark: sparkline(slice(series.signups)) }),
      kpiCard({ label: 'Active riders', value: formatNumber(active), foot: `${percent(active, riders.total) ?? 0}% of all riders`, spark: sparkline(slice(series.activeRiders)) }),
      kpiCard({ label: 'Messages sent', value: formatNumber(messages), delta: deltaBadge(messages, messagesPrev), foot: periodText, spark: sparkline(slice(series.messages)) }),
      kpiCard({ label: 'Rides started', value: ridesTracked ? formatNumber(sum(ridesSeries)) : '—', foot: ridesTracked ? `Last ${days} days` : 'Tracking starts with the next ride', spark: sparkline(ridesSeries) }),
      kpiCard({ label: 'Total riders', value: formatNumber(riders.total), foot: `${verifiedPct ?? 0}% verified · ${formatNumber(riders.suspended)} suspended` }),
      kpiCard({ label: 'Stickiness', value: stickiness === null ? '—' : `${stickiness}%`, foot: 'Daily ÷ monthly active riders' }),
      kpiCard({ label: 'Moderation decisions', value: formatNumber(safety.moderationActions7d), foot: 'Last 7 days · see the audit log' }),
      kpiCard({
        label: 'Reports filed',
        value: formatNumber(safety.reports7d),
        delta: deltaBadge(safety.reports7d, previous.reports7d, { lowerIsBetter: true }),
        foot: reportsLink ? [reportsLink, ' · last 7 days'] : 'Last 7 days',
      }),
    ]);

    const charts = [
      areaChart({ title: 'New riders', days: slice(series.days), values: slice(series.signups), previous: prior(series.signups), unit: 'Sign-ups' }),
      areaChart({ title: 'Active riders', days: slice(series.days), values: slice(series.activeRiders), previous: prior(series.activeRiders), unit: 'Riders active', aggregate: 'average', emptyNote: 'Not tracked yet. Daily counts start from the next snapshot.' }),
      areaChart({ title: 'Messages', days: slice(series.days), values: slice(series.messages), previous: prior(series.messages), unit: 'Direct messages' }),
      areaChart({ title: 'Rides started', days: slice(series.days), values: ridesSeries, previous: prior(series.ridesStarted), unit: 'Group rides', emptyNote: 'Not tracked yet. Counting starts with the next ride.' }),
    ];

    const statList = (title, description, rows) => el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [el('div', {}, [el('h3', { class: 'card-title', text: title }), el('p', { class: 'card-description', text: description })])]),
      el('ul', { class: 'stat-list' }, rows.map(([name, value]) => el('li', {}, [el('span', { class: 'stat-name', text: name }), el('span', { class: 'stat-value', text: value })]))),
    ]);

    const safetySection = safetyStats ? safetyPerformancePanel(safetyStats) : null;
    pageEl.replaceChildren(
      pageHeader('Insights', snapshotTimestamp(data.generatedAt), [], 'Reporting dates use UTC. Each metric says which period it covers.'),
      kpis,
      el('h2', { class: 'section-title', text: 'Trends' }),
      el('div', { class: 'charts' }, charts),
      el('h2', { class: 'section-title', text: 'Growth' }),
      funnelCard(data.funnel),
      el('h2', { class: 'section-title', text: 'Community and safety' }),
      el('div', { class: 'panels' }, [
        statList('Community', 'Totals across all riders', [
          ['Friendships', formatNumber(social.friendships)],
          ['Pending friend requests', formatNumber(social.pendingFriendRequests)],
          ['Messages today', formatNumber(social.messages24h)],
          ['Location sharing on', formatNumber(activity.sharingLocation)],
        ]),
        statList('Safety and content', 'Moderation workload and shared places', [
          ['Blocked by the content filter this week', formatNumber(safety.filterRejections7d ?? 0)],
          ['Active hazard reports', formatNumber(content.activeHazards)],
          ['Scenic routes', formatNumber(content.scenicRoutes)],
          ['Hideouts', formatNumber(content.hideouts)],
        ]),
      ]),
      ...(safetySection ? safetySection.nodes : []),
    );
    requestAnimationFrame(() => { for (const chart of [...charts, ...(safetySection?.charts ?? [])]) chart.redraw(); });
  }

  // ------------------------------------------------------------ Riders

  function riderBadges(rider) {
    return el('div', { class: 'badges' }, [
      rider.suspended ? badge('Suspended', 'danger') : null,
      rider.staffRole ? badge(ROLE_LABELS[rider.staffRole] || rider.staffRole, ROLE_TONES[rider.staffRole]) : rider.isAdmin ? badge('Admin', 'accent') : null,
      rider.emailVerified ? null : badge('Unverified', 'warning'),
      !rider.suspended && rider.emailVerified ? badge('Active', 'success') : null,
    ]);
  }

  // Until account emails can be delivered (Resend needs a verified domain),
  // staff can verify riders they know. The note goes in the audit log.
  function verifyEmailButton(rider) {
    if (rider.emailVerified || !allowed('verify_email')) return null;
    const button = el('button', { type: 'button', class: 'button button-small', dataset: { action: 'verify-email' }, text: 'Verify email', 'aria-label': `Mark ${rider.username}'s email verified` });
    button.addEventListener('click', async () => {
      const choice = await actionDialog({
        title: `Mark ${rider.username}’s email verified?`,
        description: 'Only verify an email address after confirming the rider’s identity.',
        confirmLabel: 'Mark verified',
        templates: ['Known rider; verification email not delivered.'],
      });
      if (!choice) return;
      button.disabled = true;
      try {
        await api('POST', `/moderation/riders/${encodeURIComponent(rider.riderId)}/verify-email`, { note: choice.note });
        await render();
        flash('Email verified.');
      } catch (error) {
        button.disabled = false;
        flash(error instanceof ApiError && error.code === 'already_verified' ? 'This rider is already verified.' : actionErrorMessage(error), 'danger');
      }
    });
    return button;
  }

  // Answering a data access request: admins download everything held about
  // a rider. Needs a reason, which goes in the audit log.
  function exportButton(rider) {
    if (!allowed('manage_staff')) return null;
    const button = el('button', { type: 'button', class: 'button button-small', dataset: { action: 'export-data' }, text: 'Export data', 'aria-label': `Export ${rider.username}'s data` });
    button.addEventListener('click', () => void answerAccessRequest(rider, rider.username, button));
    return button;
  }

  /** Keep keyboard focus with the control that triggered a rerender, unless superseded. */
  function renderAndFocus(selector) {
    const completion = render();
    const generation = renderGeneration;
    void completion.then(() => {
      if (isCurrentRender(generation)) pageEl.querySelector(selector)?.focus({ preventScroll: true });
    });
  }

  /** Quick account actions sit apart from the status badges, so a narrow
   *  row never squeezes the rider's name. Empty when none are permitted. */
  function riderRowActions(rider) {
    const menu = dropdownMenu({ iconOnly: true, ariaLabel: `Actions for ${rider.username}`, items: [verifyEmailButton(rider), exportButton(rider)] });
    return menu ? el('div', { class: 'row-actions' }, [menu]) : null;
  }

  const RIDER_FILTER_LABELS = {
    all: 'All riders', suspended: 'Suspended', unverified: 'Email not verified',
    staff: 'Staff', reported: 'Open reports', new: 'Joined in the last 7 days',
  };
  const riderListPath = (offset = 0) => '/admin/riders?' + new URLSearchParams({
    limit: '50', q: riderQuery, filter: riderFilter, ...(offset ? { offset: String(offset) } : {}),
  });

  function renderRiders(riders, nextOffset = null) {
    const search = searchBox({ label: 'Search riders', placeholder: 'Name, username, email or ID…', value: riderQuery,
      onSubmit: (text) => { riderQuery = text; renderAndFocus('input[aria-label="Search riders"]'); } });
    search.input.name = 'q';
    const form = filterBar([
      search,
      filterSelect('Show', Object.entries(RIDER_FILTER_LABELS), riderFilter, (next) => {
        riderFilter = next;
        riderQuery = search.input.value.trim();
        renderAndFocus('select[aria-label="Show riders"]');
      }, 'Show riders'),
    ]);

    const displayName = (rider) => rider.displayName || rider.username;
    const content = riders.length === 0
      ? el('div', { class: 'card' }, [emptyState('users', 'No riders found', riderQuery ? `Nothing matches “${riderQuery}”. Try a username, email or rider ID.`
        : riderFilter !== 'all' ? `No riders in “${RIDER_FILTER_LABELS[riderFilter]}”.` : 'Riders appear here once they sign up.')])
      : [
        el('div', { class: 'card only-mobile' }, [el('ul', { class: 'list' }, riders.map((rider) => el('li', { class: 'list-row', dataset: { riderId: rider.riderId } }, [
          person(displayName(rider), [rider.handle, rider.email].filter(Boolean).join(' · '), rider.riderId),
          el('div', { class: 'trail' }, [riderBadges(rider), el('div', {}, [timeEl(rider.lastSeenAt, 'Inactive')])]),
          riderRowActions(rider),
        ])))]),
        el('div', { class: 'card table-card only-desktop' }, [el('div', { class: 'table-scroll' }, [sortableTable([
          { label: 'Rider', sort: (rider) => displayName(rider).toLowerCase() },
          { label: 'Status', sort: (rider) => (rider.suspended ? 0 : rider.emailVerified ? 2 : 1) },
          { label: 'Joined', sort: (rider) => rider.createdAt, descendingFirst: true },
          { label: 'Last active', sort: (rider) => rider.lastSeenAt, descendingFirst: true },
          { label: 'Friends', className: 'num', sort: (rider) => rider.friends, descendingFirst: true },
          { label: 'Reports', className: 'num', sort: (rider) => rider.reportsAgainst, descendingFirst: true },
          { className: 'actions-col', hiddenLabel: 'Actions' },
        ], riders, (rider) => el('tr', { dataset: { riderId: rider.riderId } }, [
            // Email sits under the name, as on phones, leaving room for the actions column.
            el('td', {}, [person(displayName(rider), [rider.handle, rider.email].filter(Boolean).join(' · '), rider.riderId)]),
            el('td', {}, [riderBadges(rider)]),
            el('td', { class: 'muted' }, [timeEl(rider.createdAt)]),
            el('td', { class: 'muted' }, [timeEl(rider.lastSeenAt, 'Over 30 days')]),
            el('td', { class: 'num', text: numberFormat.format(rider.friends) }),
            el('td', { class: 'num', text: numberFormat.format(rider.reportsAgainst) }),
            el('td', { class: 'actions-col' }, [riderRowActions(rider)]),
          ]), { initial: riderSort, onSort: (next) => { riderSort = next; } })]),
        ]),
      ];
    const recentlyJoined = riders.filter((rider) => inReportingWindow(rider.createdAt, 7)).length;
    const shown = `${riders.length}${nextOffset !== null ? '+' : ''}`;
    const subtitle = riderQuery ? `${shown} ${riders.length === 1 ? 'match' : 'matches'} for “${riderQuery}”`
      : riderFilter !== 'all' ? `${shown} ${RIDER_FILTER_LABELS[riderFilter].toLowerCase()}` : `Newest ${shown} riders`;
    const generation = renderGeneration;
    const loadMore = nextOffset === null ? null : el('button', { type: 'button', class: 'button load-more', text: 'Load more riders' });
    loadMore?.addEventListener('click', async () => {
      loadMore.disabled = true;
      loadMore.textContent = 'Loading…';
      try {
        const page = await api('GET', riderListPath(nextOffset));
        if (!isCurrentRender(generation)) return;
        const firstNew = page.riders[0]?.riderId;
        renderRiders(riders.concat(page.riders), page.nextOffset ?? null);
        const target = firstNew && [...pageEl.querySelectorAll('[data-rider-id]')]
          .find((row) => row.dataset.riderId === firstNew && row.offsetParent !== null);
        (target?.querySelector('a, button') ?? target)?.focus({ preventScroll: false });
      } catch (error) {
        if (!isCurrentRender(generation)) return;
        loadMore.disabled = false;
        loadMore.textContent = 'Load more riders';
        flash(error.message || 'Could not load more riders.', 'danger');
      }
    });
    pageEl.replaceChildren(
      pageHeader('Riders', subtitle, riders.length ? [csvExportButton('Export CSV', () => downloadCsv('riders', [
        ['Rider ID', 'Name', 'Username', 'Status', 'Joined (UTC)', 'Last active (UTC)', 'Friends', 'Reports about them'],
        // Email addresses stay out of exports; open the rider to see them.
        ...riders.map((rider) => [rider.riderId, displayName(rider), (rider.handle ?? rider.username ?? '').replace(/^@/, ''),
          rider.suspended ? 'Suspended' : rider.emailVerified ? 'Active' : 'Unverified',
          iso(rider.createdAt), iso(rider.lastSeenAt), rider.friends ?? '', rider.reportsAgainst ?? '']),
      ]))] : []),
      form,
      ...[].concat(content),
      ...(loadMore ? [el('div', { class: 'load-more-row' }, [loadMore])] : []),
      riders.length ? el('p', { class: 'period-context workspace-notes', text: shownShare(recentlyJoined, riders.length, ['rider', 'riders'], 'joined in the last 7 days') }) : null,
    );
  }

  // ------------------------------------------------------------ Moderation

  function riderLabel(riderId) {
    if (riderId && riderId === session.riderId) return { name: 'You', sub: riderId };
    const profile = names.get(riderId);
    return profile ? { name: profile.displayName || 'Rider', sub: `${profile.handle ?? ''} · ${riderId}` } : { name: riderId, sub: null };
  }

  async function loadNames(riderIds) {
    const missing = [...new Set(riderIds)].filter((id) => id && id !== session.riderId && !names.has(id));
    for (let i = 0; i < missing.length; i += 50) {
      try {
        const { profiles } = await api('POST', '/profiles/batch', { riderIds: missing.slice(i, i + 50) });
        for (const [id, profile] of Object.entries(profiles || {})) names.set(id, profile);
      } catch { /* Fall back to showing rider IDs. */ }
    }
  }

  function actionErrorMessage(error) {
    if (!(error instanceof ApiError)) return 'Could not reach the server. Try again.';
    if (error.code === 'already_resolved') return 'Someone already resolved this report. Refresh to see the latest queue.';
    if (error.code === 'assigned_to_other') return 'This case has another owner. Ask an administrator to transfer it.';
    if (error.code === 'invalid_assignee') return 'Only active moderators or administrators can own a case.';
    if (error.code === 'unchanged') return 'Ownership is already up to date. Refresh to see the current case.';
    if (error.code === 'forbidden_target') return 'You cannot suspend yourself or another admin.';
    if (error.code === 'not_suspended') return 'This rider is not suspended.';
    if (error.code === 'already_suspended') return 'This rider is already suspended.';
    if (error.code === 'already_reviewed') return 'Another admin has just reviewed this decision.';
    if (error.code === 'original_reviewer') return 'Another moderator or administrator must review this appeal.';
    if (error.code === 'invalid_outcome') return 'Check the appeal outcome and make sure any new end is earlier than the current one.';
    if (error.code === 'rider_decision_required') return 'Add a guideline and message for the rider before saving.';
    if (error.code === 'own_decision') return 'You can’t review your own decision.';
    if (error.code === 'not_found') return 'That rider no longer exists.';
    if (error.code === 'reauth_cancelled') return 'Not changed: your password is needed for staff changes.';
    if (error.code === 'is_staff') return 'Staff accounts can’t be deleted here. Remove their staff role first.';
    if (error.code === 'confirm_username') return 'Not deleted: the username didn’t match.';
    if (error.code === 'review_changed' || error.code === 'review_incomplete') return 'Records about this rider changed while you were reviewing. Nothing was exported; start again.';
    if (error.status === 403) return 'Your account is no longer staff.';
    return `Failed: ${error.code || error.message}`;
  }

  /** Accessible confirmation for destructive actions without a browser prompt. */
  function confirmAction({ title, description, confirmLabel, danger = false }) {
    return new Promise((resolve) => {
      const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': 'confirmActionTitle' });
      const cancel = el('button', { type: 'button', class: 'button', text: 'Cancel' });
      const accept = el('button', { type: 'button', class: danger ? 'button button-danger' : 'button button-primary', text: confirmLabel });
      dialog.append(el('div', { class: 'dialog-body' }, [
        el('h2', { id: 'confirmActionTitle', class: 'card-title', text: title }),
        el('p', { class: 'card-description', text: description }),
        el('div', { class: 'actions' }, [cancel, accept]),
      ]));
      let confirmed = false;
      cancel.addEventListener('click', () => dialog.close());
      accept.addEventListener('click', () => { confirmed = true; dialog.close(); });
      dialog.addEventListener('close', () => { dialog.remove(); resolve(confirmed); });
      document.body.append(dialog);
      dialog.showModal();
      cancel.focus();
    });
  }

  function wireAction(card, button, note, run) {
    button.addEventListener('click', async () => {
      const text = note.value.trim();
      const errorEl = card.querySelector('.error-text');
      if (!text) {
        errorEl.textContent = 'Write a note first. Every decision is recorded with its reason.';
        note.focus();
        return;
      }
      const suspension = button.dataset.action === 'suspend';
      const removal = button.dataset.action === 'remove';
      let riderDecision;
      if (suspension || removal) {
        const settings = {
          title: suspension ? 'Suspend this rider?' : 'Remove this Social post?',
          description: suspension
            ? 'They are signed out everywhere and cannot sign in until the suspension ends or staff unsuspend them.'
            : 'The post and its media will be removed for everyone. This cannot be undone.',
          confirmLabel: suspension ? 'Suspend rider' : 'Remove post',
          danger: true,
        };
        const guidelineOptions = me?.decisionForm?.guidelines;
        if (guidelineOptions) {
          const decision = await actionDialog({ ...settings, decisionGuidelines: guidelineOptions, initialNote: text });
          if (!decision) return;
          riderDecision = decision.riderDecision;
          note.value = decision.note;
        } else if (!(await confirmAction(settings))) return;
      }
      for (const other of card.querySelectorAll('button')) other.disabled = true;
      errorEl.textContent = '';
      try {
        await run(note.value.trim(), riderDecision);
        await render();
        const done = { dismiss: 'Report dismissed', suspend: 'Rider suspended', unsuspend: 'Suspension lifted',
          remove: 'Post removed', restore: 'Post restored' }[button.dataset.action];
        if (done) flash(`${done}. The decision and your note are in the audit log.`);
      } catch (error) {
        errorEl.textContent = actionErrorMessage(error);
        for (const other of card.querySelectorAll('button')) other.disabled = false;
      }
    });
  }

  function personBlock(role, riderId) {
    const { name, sub } = riderLabel(riderId);
    return el('div', {}, [el('div', { class: 'role', text: role }), person(name, sub, riderId)]);
  }

  /** Apps prefix report details with "Reported from <where>"; show that as a badge. */
  function splitReportSource(details) {
    const match = /^Reported from ([^.\n]{1,80})\.?\s*/.exec(details || '');
    if (!match) return { source: null, details: details || '' };
    return { source: match[1], details: details.slice(match[0].length) };
  }

  /** How long an open report has waited; amber after 4 hours, red after a day. */
  function waitingBadge(createdAt) {
    const hours = (Date.now() - createdAt) / 3_600_000;
    const text = hours < 1 ? 'Waiting under an hour' : hours < 48 ? `Waiting ${Math.floor(hours)}h` : `Waiting ${Math.floor(hours / 24)} days`;
    return badge(text, hours >= 24 ? 'danger' : hours >= 4 ? 'warning' : null, hours < 4);
  }

  /** Take a report so other moderators see it's being handled, or let it go. */
  function claimControl(report) {
    const mine = report.claimedBy === session.riderId;
    if (report.claimedBy && !mine) return badge(`Being handled by ${riderLabel(report.claimedBy).name}`, 'accent');
    const button = el('button', { type: 'button', class: 'button button-small claim', dataset: { action: mine ? 'release' : 'claim' }, text: mine ? 'You’re handling this · Let go' : 'Take this report' });
    button.addEventListener('click', async () => {
      button.disabled = true;
      let failure = null;
      try {
        await api('POST', `/moderation/reports/${encodeURIComponent(report.id)}/claim`, mine ? { release: true } : {});
      } catch (error) {
        failure = error;
      }
      await render();
      if (failure) flash(failure instanceof ApiError && failure.code === 'claimed_by_other'
        ? 'Another moderator is handling this report. The queue has been refreshed.'
        : actionErrorMessage(failure), 'warning');
    });
    return button;
  }

  // How quickly each kind of report should get a decision. Sexual content
  // and harassment can put someone at risk now; spam can wait.
  const REPORT_PRIORITY = {
    sexual: { label: 'Urgent', hours: 4, rank: 0 },
    harassment: { label: 'High', hours: 24, rank: 1 },
    unsafe: { label: 'High', hours: 24, rank: 1 },
    other: { label: 'Normal', hours: 48, rank: 2 },
    spam: { label: 'Low', hours: 72, rank: 3 },
  };
  const priorityOf = (reason) => REPORT_PRIORITY[reason] ?? REPORT_PRIORITY.other;
  const dueAt = (report) => report.createdAt + priorityOf(report.reason).hours * 3_600_000;
  /** Inbox items as the queue sees them: when it arrived and its most serious reason. */
  const inboxDue = (item) => {
    const reasons = item.type === 'rider_report' ? [item.reason] : (item.reasons?.length ? item.reasons : ['other']);
    const reason = reasons.reduce((best, next) => (priorityOf(next).rank < priorityOf(best).rank ? next : best));
    return { createdAt: Number(item.eventAt), reason };
  };
  const byDue = (a, b) => dueAt(inboxDue(a)) - dueAt(inboxDue(b)) || Number(a.eventAt) - Number(b.eventAt);
  /** "High · due in 5 h" or "Urgent · 2 days overdue", toned by how close it is. */
  function dueBadge(report) {
    const priority = priorityOf(report.reason);
    const left = dueAt(report) - Date.now();
    const span = (ms) => (ms >= 48 * 3_600_000 ? `${Math.floor(ms / 86_400_000)} days` : ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h` : `${Math.max(1, Math.floor(ms / 60_000))} min`);
    const text = left < 0 ? `${priority.label} · ${span(-left)} overdue` : `${priority.label} · due in ${span(left)}`;
    const tone = left < 0 ? 'danger' : left < priority.hours * 3_600_000 / 4 ? 'warning' : null;
    const node = badge(text, tone, !tone);
    node.classList.add('due-badge');
    node.title = `${priority.label} priority: decide within ${priority.hours} hours of the report.`;
    // Kept current while the page stays open (see the 30-second refresh).
    Object.assign(node.dataset, { dueCreated: String(report.createdAt), dueReason: String(report.reason) });
    return node;
  }
  /** Who the reported rider is and how often this reporter's reports hold up. */
  function reportContext(report) {
    const context = report.context;
    if (!context) return null;
    const joined = context.reportedRiderJoinedAt;
    const ageDays = joined ? Math.floor((Date.now() - joined) / 86_400_000) : null;
    const item = (label, value, tone) => el('div', { class: 'context-item', dataset: tone ? { tone } : {} }, [
      el('dt', { text: label }), el('dd', { text: value }),
    ]);
    const plural = (n, word) => `${formatNumber(n)} ${word}${n === 1 ? '' : 's'}`;
    return el('section', { class: 'report-context', 'aria-label': 'Context for this report' }, [
      el('dl', {}, [
        item('Account age', ageDays === null ? 'Unknown' : ageDays < 1 ? 'Joined today' : ageDays < 60 ? `${plural(ageDays, 'day')}` : `${plural(Math.floor(ageDays / 30), 'month')}`, ageDays !== null && ageDays < 7 ? 'warning' : null),
        item('Email', context.reportedRiderVerified ? 'Verified' : 'Not verified', context.reportedRiderVerified ? null : 'warning'),
        item('Earlier suspensions', formatNumber(context.priorSuspensions), context.priorSuspensions ? 'danger' : null),
        item('Staff notes', formatNumber(context.staffNotes)),
        item('Reporter’s record', context.reporterReports <= 1 ? 'First report'
          : `${plural(context.reporterReports, 'report')}, ${formatNumber(context.reporterDismissed)} dismissed`,
        context.reporterReports >= 3 && context.reporterDismissed / context.reporterReports >= 0.75 ? 'warning' : null),
      ]),
    ]);
  }

  function reportCard(report) {
    const { source, details } = splitReportSource(report.details);
    const card = el('article', { class: 'card report', dataset: { reportId: report.id } }, [
      el('div', { class: 'report-head' }, [
        el('div', { class: 'badges' }, [
          badge(REASON_LABELS[report.reason] || report.reason, report.status === 'open' ? 'warning' : null),
          source ? badge(`From ${source}`, null, true) : null,
          report.reportsAgainstRider > 1 ? badge(`${report.reportsAgainstRider} reports against this rider`, null, true) : null,
          report.reportedRiderSuspended ? badge(report.reportedRiderSuspendedUntil ? `Suspended until ${formatUntil(report.reportedRiderSuspendedUntil)}` : 'Suspended', 'danger') : null,
          // One badge for time: how close to (or past) its response target.
          report.status === 'open' ? dueBadge(report) : null,
          report.assignedTo
            ? badge(`Case owner: ${riderLabel(report.assignedTo).name}`, 'accent')
            : (report.status === 'open' ? badge('No permanent owner', null, true) : null),
        ]),
        el('span', { class: 'report-time' }, [timeEl(report.createdAt)]),
      ]),
      el('div', { class: 'report-people' }, [personBlock('Reported rider', report.reportedRiderId), personBlock('Reported by', report.reporterId)]),
      ...longText(el('p', { class: details ? 'report-details' : 'report-details empty', text: details || 'No details given.' }), 'Show the full report'),
      report.status === 'open' ? reportContext(report) : null,
      report.status !== 'open'
        ? el('p', { class: 'report-meta' }, [`${report.status === 'dismissed' ? 'Dismissed' : 'Actioned'} `, timeEl(report.resolvedAt), ` by ${riderLabel(report.resolvedBy).name}`])
        : null,
    ]);
    if (report.status === 'open') card.querySelector('.report-head .badges').append(claimControl(report));
    // Ownership tools share one menu beside the decision buttons.
    const ownershipItems = [];
    let actionsRow = null;
    if (report.status === 'open' || report.reportedRiderSuspended) {
      const { field: noteField, input: note } = auditNote({ context: `report ${report.id}`,
        hint: 'Why you made this decision. Keep to facts: the rider can ask for a copy.' });
      const actions = el('div', { class: 'actions' });
      actionsRow = actions;
      if (report.status === 'open') {
        const dismiss = el('button', { type: 'button', class: 'button', dataset: { action: 'dismiss' }, text: 'Dismiss' });
        const suspend = el('button', { type: 'button', class: 'button button-danger', dataset: { action: 'suspend' }, text: 'Suspend rider' });
        const length = el('select', { class: 'input select', 'aria-label': `Suspension length for report ${report.id}` }, SUSPENSION_LENGTHS.map(([value, label]) => el('option', { value, text: label, selected: value === '7' })));
        actions.append(dismiss, length, suspend);
        wireAction(card, dismiss, note, (text) => api('POST', `/moderation/reports/${encodeURIComponent(report.id)}/resolve`, { resolution: 'dismiss', note: text }));
        wireAction(card, suspend, note, (text, riderDecision) => api('POST', `/moderation/reports/${encodeURIComponent(report.id)}/resolve`, { resolution: 'suspend', note: text, riderDecision, ...(length.value ? { days: Number(length.value) } : {}) }));
        // Ready-made reasons as one compact picker instead of a wall of chips.
        const reasons = el('select', { class: 'input select note-reason', 'aria-label': `Start the note from a reason for report ${report.id}` }, [
          el('option', { value: '', text: 'Start from a reason…' }),
          el('optgroup', { label: 'Dismiss' }, NOTE_TEMPLATES.dismiss.map((text) => el('option', { value: text, text }))),
          el('optgroup', { label: 'Suspend' }, NOTE_TEMPLATES.suspend.map((text) => el('option', { value: text, text }))),
        ]);
        reasons.addEventListener('change', () => {
          if (!reasons.value) return;
          note.value = reasons.value;
          reasons.value = '';
          note.focus();
        });
        card.append(reasons);
      }

      if (report.status === 'open') {
        // A persistent owner is different from the expiring 30-minute claim.
        // Transfers performed by admins use the same audited assignment API.
        const mine = report.assignedTo === session.riderId;
        const assignable = !report.assignedTo || mine || allowed('manage_staff');
        if (assignable) {
          const assign = el('button', {
            type: 'button', class: 'button button-small',
            dataset: { action: mine ? 'release-owner' : 'assign-owner' },
            text: mine ? 'Release permanent ownership'
              : report.assignedTo ? 'Take ownership (admin)' : 'Assign permanently to me',
          });
          ownershipItems.push(assign);
          wireAction(card, assign, note, (text) => api('POST',
            `/moderation/reports/${encodeURIComponent(report.id)}/assign`,
            { assigneeId: mine ? null : session.riderId, note: text }));
        }
      }
      if (report.status === 'open' && allowed('manage_staff')) {
        // Only admins can list staff and transfer cases to a different owner.
        // The backend rechecks both permissions and eligibility at submission.
        const transfer = el('button', { type: 'button', class: 'button button-small',
          'aria-expanded': 'false', dataset: { action: 'handover-owner' }, text: 'Assign to team member' });
        ownershipItems.push(transfer);
        // The button lives in the closed Ownership menu: focus returns to the menu's trigger.
        const focusOwnership = () => {
          const trigger = transfer.closest('.dropdown')?.querySelector('.menu-trigger');
          (transfer.getClientRects().length || !trigger ? transfer : trigger).focus();
        };
        transfer.addEventListener('click', async () => {
          const existing = card.querySelector('[data-handover-panel]');
          if (existing) {
            existing.remove();
            transfer.setAttribute('aria-expanded', 'false');
            focusOwnership();
            return;
          }
          transfer.disabled = true;
          const errorEl = card.querySelector('.error-text');
          try {
            const response = await api('GET', '/admin/staff');
            // A delayed staff response must never resurrect a panel after navigation.
            if (!card.isConnected) return;
            const eligible = (Array.isArray(response.staff) ? response.staff : [])
              .filter((member) => (member.role === 'admin' || member.role === 'moderator')
                && typeof member.riderId === 'string' && member.riderId !== report.assignedTo);
            const selector = el('select', { class: 'input select',
              'aria-label': `Team member for report ${report.id}` }, [
              el('option', { value: '', text: 'Choose a team member', selected: true }),
              ...eligible.map((member) => el('option', { value: member.riderId,
                text: `${member.displayName || member.handle || member.riderId} · ${ROLE_LABELS[member.role]}` })),
            ]);
            const assign = el('button', { type: 'button', class: 'button button-primary',
              dataset: { action: 'assign-selected-owner' }, text: 'Assign selected member', disabled: true });
            selector.addEventListener('change', () => { assign.disabled = !selector.value; });
            wireAction(card, assign, note, (text) => api('POST',
              `/moderation/reports/${encodeURIComponent(report.id)}/assign`,
              { assigneeId: selector.value, note: text }));
            const cancel = el('button', { type: 'button', class: 'button', text: 'Cancel handover' });
            const panel = el('div', { class: 'case-handover-panel', role: 'group',
              'aria-label': `Staff handover for report ${report.id}`, dataset: { handoverPanel: '' } }, [
              el('strong', { class: 'case-handover-title', text: 'Assign this report to a team member' }),
              el('p', { class: 'case-handover-help',
                text: 'Only moderators and administrators can own reports. Add an audit reason in the note field above. Eligibility is checked again when you save.' }),
              ...(eligible.length
                ? [el('div', { class: 'case-handover-controls' }, [selector, assign, cancel])]
                : [el('p', { class: 'case-handover-help', text: 'No other eligible staff members were returned.' }), cancel]),
            ]);
            actions.before(panel);
            transfer.setAttribute('aria-expanded', 'true');
            cancel.addEventListener('click', () => {
              panel.remove();
              transfer.setAttribute('aria-expanded', 'false');
              focusOwnership();
            });
            if (eligible.length) selector.focus();
            else cancel.focus();
            errorEl.textContent = '';
          } catch (error) {
            if (card.isConnected) errorEl.textContent = `Could not load the team. ${actionErrorMessage(error)}`;
          } finally {
            if (card.isConnected) transfer.disabled = false;
          }
        });
      }
      if (report.reportedRiderSuspended) {
        const unsuspend = el('button', { type: 'button', class: 'button', dataset: { action: 'unsuspend' }, text: 'Unsuspend rider' });
        actions.append(unsuspend);
        wireAction(card, unsuspend, note, (text) => api('POST', `/moderation/riders/${encodeURIComponent(report.reportedRiderId)}/unsuspend`, { note: text }));
      }
      card.append(noteField, actions);
    }

    // History belongs to a specific report, not the bounded queue sample.
    const historyButton = el('button', { type: 'button', class: 'button button-small case-history-toggle',
      'aria-expanded': 'false', text: 'View ownership history' });
    historyButton.addEventListener('click', async () => {
      historyButton.disabled = true;
      let region = card.querySelector('[data-assignment-history]');
      if (region) {
        region.remove();
        historyButton.disabled = false;
        historyButton.textContent = 'View ownership history';
        historyButton.setAttribute('aria-expanded', 'false');
        return;
      }
      try {
        const { events } = await api('GET',
          `/moderation/reports/${encodeURIComponent(report.id)}/assignment-history?limit=50`);
        await loadNames(events.flatMap((event) => [event.actorId, event.previousAssignee, event.assigneeId]));
        region = el('div', { class: 'case-history-panel', role: 'region',
          'aria-label': `Ownership history for report ${report.id}`, dataset: { assignmentHistory: '' } },
        events.length ? [
          el('strong', { class: 'case-history-heading', text: 'Ownership activity · latest 50 changes' }),
          el('ol', { class: 'case-history-list' }, events.map((event) => el('li', { class: 'case-history-row' }, [
            el('div', { class: 'case-history-body' }, [
              el('span', { class: 'case-history-line',
                text: `${riderLabel(event.actorId).name} · ${event.event}: ${event.previousAssignee ? riderLabel(event.previousAssignee).name : 'unassigned'} → ${event.assigneeId ? riderLabel(event.assigneeId).name : 'unassigned'}` }),
              el('span', { class: 'case-history-note', text: event.note }),
            ]),
            el('span', { class: 'case-history-time' }, [timeEl(event.createdAt)]),
          ]))),
        ] : [el('p', { class: 'case-history-empty', text: 'No ownership changes recorded for this report.' })]);
        card.append(region);
        historyButton.textContent = 'Hide ownership history';
        historyButton.setAttribute('aria-expanded', 'true');
      } catch (error) {
        flash(actionErrorMessage(error), 'warning');
      } finally {
        historyButton.disabled = false;
      }
    });
    ownershipItems.push(historyButton);
    if (actionsRow && ownershipItems.length > 1) {
      actionsRow.prepend(dropdownMenu({ label: 'Ownership', ariaLabel: `Ownership of report ${report.id}`, items: ownershipItems, className: 'ownership-menu' }));
    } else {
      card.append(historyButton);
    }
    card.append(el('p', { class: 'error-text', role: 'alert' }));
    return card;
  }

  function actionCard(action) {
    const { name } = action.action.startsWith('app_switch_') ? { name: SWITCH_NAMES[action.detail] || action.detail } : riderLabel(action.targetRiderId);
    return el('li', { class: 'list-row' }, [
      person(`${ACTION_LABELS[action.action] || action.action}: ${name}`, `By ${riderLabel(action.moderatorId).name} · “${action.note}”`, action.targetRiderId),
      el('span', { class: 'trail' }, [timeEl(action.createdAt)]),
    ]);
  }

  /**
   * A Rider Social post hidden after reports. The photos and video come
   * through the same short-lived signed links the app uses; restoring or
   * removing it needs a note and is written to the audit log.
   */
  function socialPostCard(entry) {
    const { post } = entry;
    const { name, sub } = riderLabel(post.authorId);
    const media = el('div', { class: 'social-media is-shielded' }, post.media.map((item, index) => item.kind === 'video'
      ? el('video', { src: `${API_BASE_URL}${item.url}`, poster: item.posterUrl ? `${API_BASE_URL}${item.posterUrl}` : null, controls: true, preload: 'metadata', 'aria-label': 'Reel' })
      : el('img', { src: `${API_BASE_URL}${item.url}`, alt: `Photo ${index + 1} of ${post.media.length}`, loading: 'lazy' })));
    // Reviewer wellbeing: reported photos and Reels stay blurred until asked for.
    if (post.media.length) {
      const reveal = el('button', { type: 'button', class: 'button button-small media-reveal', text: post.media.length === 1 ? 'Show reported media' : `Show ${post.media.length} reported items` });
      reveal.addEventListener('click', () => { media.classList.remove('is-shielded'); reveal.remove(); });
      media.append(reveal);
    }
    const card = el('article', { class: 'card report', dataset: { postId: post.id } }, [
      el('div', { class: 'report-head' }, [
        el('div', { class: 'badges' }, [
          badge(`${entry.reports} reports`, 'warning'),
          ...entry.reasons.map((reason) => badge(REASON_LABELS[reason] || reason, null, true)),
          badge(post.kind === 'reel' ? 'Reel' : 'Photo post', null, true),
        ]),
        el('span', { class: 'report-time' }, [timeEl(post.createdAt)]),
      ]),
      el('div', { class: 'report-people' }, [el('div', {}, [el('div', { class: 'role', text: 'Posted by' }), person(name, sub, post.authorId)])]),
      media,
      el('p', { class: post.caption ? 'report-details' : 'report-details empty', text: post.caption || 'No caption.' }),
    ]);
    const { field: noteField, input: note } = auditNote({ context: `post ${post.id}`,
      hint: 'Why you made this decision. Keep to facts: the rider can ask for a copy.' });
    const restore = el('button', { type: 'button', class: 'button', dataset: { action: 'restore' }, text: 'Restore post' });
    const remove = el('button', { type: 'button', class: 'button button-danger', dataset: { action: 'remove' }, text: 'Remove post' });
    wireAction(card, restore, note, (text) => api('POST', `/moderation/social-posts/${encodeURIComponent(post.id)}/restore`, { note: text }));
    wireAction(card, remove, note, (text, riderDecision) => api('POST', `/moderation/social-posts/${encodeURIComponent(post.id)}/remove`, { note: text, riderDecision }));
    card.append(noteField, el('div', { class: 'actions' }, [restore, remove]), el('p', { class: 'error-text', role: 'alert' }));
    return card;
  }

  /** One row of the action inbox, used by the inbox and the Overview. */
  function inboxRow(item) {
    const isReport = item.type === 'rider_report';
    const title = isReport ? `Rider report · ${REASON_LABELS[item.reason] || item.reason}`
      : `Rider Social · ${item.kind === 'reel' ? 'Reel' : 'Photo post'}`;
    const status = isReport
      ? (item.assignedTo ? `Case owner: ${item.assignedTo === session.riderId ? 'you' : riderLabel(item.assignedTo).name}` : 'No permanent owner')
      : `${formatNumber(item.reportCount)} reports`;
    const description = isReport
      ? `${formatNumber(item.reportsAgainstRider)} reports against this rider`
      : (item.reasons?.length ? item.reasons.map((reason) => REASON_LABELS[reason] || reason).join(', ') : 'Reported content');
    const quickClaim = isReport && item.claimedBy
      ? `Quick claim: ${riderLabel(item.claimedBy).name}` : null;
    const button = el('button', { type: 'button', class: 'button', text: isReport ? 'Review rider report' : 'Review Social post' });
    button.addEventListener('click', () => {
      inboxFocusTarget = {
        type: item.type,
        id: isReport ? item.reportId : item.postId,
      };
      moderationView = isReport ? 'open' : 'social';
      selectView('moderation');
    });
    return el('article', { class: 'card inbox-item', dataset: { inboxId: item.id } }, [
      el('div', { class: 'inbox-item-main' }, [
        el('div', { class: 'inbox-item-top' }, [
          el('h2', { class: 'inbox-item-title', text: title }),
          dueBadge(inboxDue(item)),
        ]),
        person(riderLabel(item.riderId).name, riderLabel(item.riderId).sub, item.riderId),
        el('div', { class: 'inbox-item-meta' }, [
          // Permanent assignment is a neutral coordination state, never an urgency signal.
          badge(status, isReport && item.assignedTo ? 'accent' : null,
            isReport && !item.assignedTo),
          el('span', { class: 'inbox-item-detail', text: description }),
          quickClaim ? el('span', { class: 'inbox-quick-claim', text: quickClaim }) : null,
          el('span', { class: 'inbox-item-time' }, [timeEl(item.eventAt)]),
        ]),
      ]),
      el('div', { class: 'inbox-item-actions' }, [button]),
    ]);
  }

  /** Column labels for inbox rows; wide screens lay the rows out as a table. */
  function inboxHead() {
    return el('div', { class: 'inbox-head', 'aria-hidden': 'true' }, [
      el('span', { text: 'Report' }), el('span', { text: 'Rider' }), el('span', { text: 'Owner' }),
      el('span', { text: 'Due' }), el('span', {}),
    ]);
  }

  // An operational reading view: decisions still happen on the existing
  // moderation screens, so their notes, claims and reauthentication remain.
  async function renderInbox(generation) {
    const filter = inboxFilter;
    const response = await api('GET', `/admin/action-inbox?type=${filter}&limit=50`);
    if (!isCurrentRender(generation)) return;
    const items = Array.isArray(response.items) ? response.items : [];
    await loadNames(items.flatMap((item) => [item.riderId, item.claimedBy, item.assignedTo]));
    if (!isCurrentRender(generation)) return;

    const tabs = segmented([
      ['all', 'All work'], ['rider_report', 'Rider reports'], ['social_post', 'Social posts'],
    ], filter, (next) => {
      inboxFilter = next;
      if (next === 'social_post') inboxOwnerFilter = 'all';
      renderAndFocus('[aria-label="Action inbox sources"] [aria-pressed="true"]');
    }, 'Action inbox sources');

    // Source filtering is server-side; owner filtering is explicitly local to
    // this bounded response. Social posts have no durable owner model yet.
    const validItems = items.filter((item) =>
      (item.type === 'rider_report' && typeof item.reportId === 'string') ||
      (item.type === 'social_post' && typeof item.postId === 'string'));
    // Same order as the report queue: whichever is due soonest (or most overdue) first.
    validItems.sort(byDue);
    const visibleItems = validItems.filter((item) => inboxOwnerFilter === 'all' ||
      (item.type === 'rider_report' && (inboxOwnerFilter === 'mine'
        ? item.assignedTo === session.riderId : item.assignedTo == null)));
    const selectOwner = (next) => {
      inboxOwnerFilter = next;
      renderAndFocus('[aria-label="Action inbox ownership"] [aria-pressed="true"]');
    };
    const ownershipTabs = filter === 'social_post' ? null : segmented([
      ['all', 'All owners'], ['mine', 'Assigned to me'], ['unassigned', 'Unassigned'],
    ], inboxOwnerFilter, selectOwner, 'Action inbox ownership');
    const ownerFilteredOut = ownershipTabs && inboxOwnerFilter !== 'all' && validItems.length > 0 && !visibleItems.length;
    const clearOwnerFilter = ownerFilteredOut
      ? el('button', { type: 'button', class: 'button', text: 'Clear owner filter' }) : null;
    clearOwnerFilter?.addEventListener('click', () => selectOwner('all'));

    shownInboxIds = new Set(validItems.map((item) => item.id));
    const content = visibleItems.length
      ? el('div', { class: 'inbox-items' }, [inboxHead(), ...visibleItems.map(inboxRow)])
      : el('div', { class: 'card' }, [emptyState('inbox', validItems.length
        ? 'No matching work in this sample' : 'Nothing waiting in this view',
        validItems.length
          ? 'None of the items returned for this source match the selected owner.'
          : 'No open reports or reported Social posts were returned for this source. Refresh to check again.'),
        clearOwnerFilter ? el('div', { class: 'retry-action' }, [clearOwnerFilter]) : null,
      ]);

    const recentItems = validItems.filter((item) => inReportingWindow(item.eventAt, 7)).length;
    const sampleText = validItems.length
      ? `${shownShare(recentItems, validItems.length, ['item', 'items'], 'arrived in the last 7 days')} Older open work stays listed until it is handled.`
      : '';
    const note = response.mayHaveMore
      ? el('p', { class: 'inbox-limit-note', role: 'status',
        text: `${sampleText} This shows the first 50 items; there may be more waiting in Moderation.`.trim() })
      : el('p', { class: 'inbox-limit-note', hidden: !validItems.length,
        text: sampleText + ' Sorted by response target: overdue and most serious first.' });

    pageEl.replaceChildren(
      pageHeader('Action inbox', null),
      filterBar([tabs, ownershipTabs].filter(Boolean), { className: 'inbox-triage-toolbar', countClass: 'inbox-sample-count',
        count: `Showing ${visibleItems.length} of ${validItems.length} returned items` }),
      content,
      note,
    );
  }

  async function renderModeration(generation) {
    const tabs = segmented([['open', 'Open'], ['social', 'Social posts'], ['dismissed', 'Dismissed'], ['actioned', 'Actioned']], moderationView, (next) => {
      moderationView = next;
      inboxFocusTarget = null;
      renderAndFocus('[aria-label="Moderation queues"] [aria-pressed="true"]');
    }, 'Moderation queues');
    const header = pageHeader('Moderation', null);
    // Exact-ID lookups bypass list sampling and sorting. A case could have
    // been claimed, resolved or removed since the Action Inbox snapshot.
    const selected = inboxFocusTarget &&
      ((inboxFocusTarget.type === 'rider_report' && moderationView === 'open') ||
       (inboxFocusTarget.type === 'social_post' && moderationView === 'social'))
      ? inboxFocusTarget : null;
    if (selected) {
      const back = el('button', { type: 'button', class: 'button', text: 'Back to queue' });
      back.addEventListener('click', () => {
        inboxFocusTarget = null;
        renderAndFocus('[aria-label="Moderation queues"] [aria-pressed="true"]');
      });
      let item;
      try {
        const url = selected.type === 'rider_report'
          ? `/moderation/reports/${encodeURIComponent(selected.id)}`
          : `/moderation/social-posts/${encodeURIComponent(selected.id)}`;
        const response = await api('GET', url);
        item = selected.type === 'rider_report' ? response.report : response.entry;
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
        if (!isCurrentRender(generation)) return;
        const unavailable = el('div', { class: 'card', dataset: { selectedUnavailable: '' }, tabindex: '-1' }, [
          emptyState('inbox', 'Selected item is no longer available',
            'It may have been removed or changed since your inbox snapshot. No resolution is assumed.'),
          back,
        ]);
        pageEl.replaceChildren(header, filterBar([tabs]), unavailable);
        return;
      }
      if (!isCurrentRender(generation)) return;
      const riderIds = selected.type === 'rider_report'
        ? [item.reporterId, item.reportedRiderId, item.resolvedBy, item.claimedBy, item.assignedTo]
        : [item.post.authorId];
      await loadNames(riderIds);
      if (!isCurrentRender(generation)) return;
      const changed = selected.type === 'rider_report' && item.status !== 'open';
      pageEl.replaceChildren(
        header,
        tabs,
        el('div', { class: 'inbox-intro', role: 'note' }, [
          el('strong', { text: changed ? `Report currently ${item.status}` : 'Showing the selected case' }),
          el('span', { text: changed
            ? 'This report changed after the Action Inbox snapshot. Its current status is displayed; no new decision can be made on this closed report.'
            : 'Loaded directly by its identifier, independent of queue size and order.' }),
          back,
        ]),
        el('div', { class: 'reports' }, [
          selected.type === 'rider_report' ? reportCard(item) : socialPostCard(item),
        ]),
      );
      return;
    }
    if (moderationView === 'social') {
      let posts = [];
      try {
        ({ posts } = await api('GET', '/moderation/social-posts?limit=100'));
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 404) throw error;
      }
      // Read-only safety reporting cannot stop the moderation queue if
      // analytics is unavailable. A revoked role/session still fails closed.
      const socialReport = await api('GET', '/admin/social/activity?days=7').catch((error) => {
        if (error instanceof ApiError && [401, 403].includes(error.status)) throw error;
        return null;
      });
      if (!isCurrentRender(generation)) return;
      await loadNames(posts.map((entry) => entry.post.authorId));
      if (!isCurrentRender(generation)) return;
      const summary = el('details', { class: 'workspace-disclosure social-activity-report' }, [
        el('summary', { text: socialReport
          ? `Social safety · last 7 days · ${formatNumber(socialReport.metrics.reports)} reports`
          : 'Social safety activity unavailable' }),
        socialReport ? el('div', { class: 'case-activity-body' }, [
          el('p', { class: 'case-help', text:
            'Counts across retained Social records. Hidden posts is a live total, not a 7-day metric. ' +
            'This is moderation activity, not a Social audience or engagement report.' }),
          el('div', { class: 'case-activity-stats' }, [
            el('span', { text: 'Posts ' + formatNumber(socialReport.metrics.posts) }),
            el('span', { text: 'Photos ' + formatNumber(socialReport.metrics.photos) }),
            el('span', { text: 'Reels ' + formatNumber(socialReport.metrics.reels) }),
            el('span', { text: 'Reported posts ' + formatNumber(socialReport.metrics.reportedPosts) }),
            el('span', { text: 'Staff content decisions ' + formatNumber(socialReport.metrics.moderationDecisions) }),
            el('span', { text: 'Hidden now ' + formatNumber(socialReport.metrics.hiddenNow) }),
          ]),
        ]) : el('p', { class: 'case-help', text:
          'Historical Social reporting could not be loaded. You can still review hidden content.' }),
      ]);
      pageEl.replaceChildren(header, filterBar([tabs]), summary, el('div', { class: 'reports' }, posts.length
        ? posts.map(socialPostCard)
        : [el('div', { class: 'card' }, [emptyState('inbox', 'No hidden posts', 'Posts reported by three riders are hidden here until you restore or remove them.')])]));
      return;
    }
    const { reports } = await api('GET', `/moderation/reports?status=${moderationView}&limit=100`);
    if (!isCurrentRender(generation)) return;
    await loadNames(reports.flatMap((report) => [report.reporterId, report.reportedRiderId, report.resolvedBy, report.claimedBy, report.assignedTo]));
    if (!isCurrentRender(generation)) return;
    // The badge counts Social posts waiting too: from the last stats load, or
    // (opened straight here) from the action inbox the bell also reads.
    if (moderationView === 'open') {
      let social = overviewCache?.safety?.openSocialPosts;
      if (social === undefined) {
        const inbox = await api('GET', '/admin/action-inbox?type=all&limit=50').catch(() => null);
        if (!isCurrentRender(generation)) return;
        social = (inbox?.items ?? []).filter((item) => item.type === 'social_post').length;
      }
      updateReportCount(reports.length + social);
    }
    // Open reports come in priority order: whichever is due soonest (or most
    // overdue) first, so a fresh sexual-content report beats old spam.
    if (moderationView === 'open') reports.sort((a, b) => dueAt(a) - dueAt(b) || a.createdAt - b.createdAt);
    const cards = reports.map(reportCard);
    pageEl.replaceChildren(header, filterBar([tabs]), ...(moderationView === 'open' && reports.length > 1 ? [bulkReportBar(cards)] : []), el('div', { class: 'reports' }, reports.length
      ? cards
      : [el('div', { class: 'card' }, [emptyState('inbox', moderationView === 'open' ? 'No open reports' : 'Nothing here yet', moderationView === 'open' ? 'You’re all caught up.' : null)])]));
  }

  const MAX_BULK_REPORTS = 50;

  /** Select open reports and dismiss them together with one note: for a run of
   *  duplicates or spam. Each report is still resolved and audited on its own. */
  function bulkReportBar(cards) {
    const count = el('span', { class: 'bulk-count', 'aria-live': 'polite' });
    const selectAll = el('input', { type: 'checkbox', 'aria-label': 'Select all open reports' });
    const dismiss = el('button', { type: 'button', class: 'button', text: 'Dismiss selected' });
    const boxes = cards.map((card) => {
      const box = el('input', { type: 'checkbox', class: 'bulk-select', 'aria-label': `Select report ${card.dataset.reportId}` });
      card.querySelector('.report-head').prepend(el('label', { class: 'bulk-select-label' }, [box]));
      return box;
    });
    const chosen = () => boxes.filter((box) => box.checked).map((box) => box.closest('[data-report-id]').dataset.reportId);
    const sync = () => {
      const picked = chosen().length;
      count.textContent = picked ? `${picked} selected` : 'Select reports to dismiss together';
      dismiss.disabled = picked === 0 || picked > MAX_BULK_REPORTS;
      selectAll.checked = picked === boxes.length;
      selectAll.indeterminate = picked > 0 && picked < boxes.length;
    };
    boxes.forEach((box) => box.addEventListener('change', sync));
    selectAll.addEventListener('change', () => { boxes.forEach((box) => { box.checked = selectAll.checked; }); sync(); });
    dismiss.addEventListener('click', async () => {
      const reportIds = chosen();
      const choice = await actionDialog({
        title: `Dismiss ${reportIds.length} ${reportIds.length === 1 ? 'report' : 'reports'}?`,
        description: 'Each report is closed with this note and recorded in the audit log. Riders are not told.',
        confirmLabel: 'Dismiss reports',
        templates: ['Duplicate reports of the same incident.', 'Spam reports; no rule broken.'],
      });
      if (!choice) return;
      dismiss.disabled = true;
      try {
        const result = await api('POST', '/moderation/reports/dismiss-many', { reportIds, note: choice.note });
        const skipped = result.skipped?.length ?? 0;
        await render();
        flash(`${result.dismissed.length} dismissed${skipped ? `; ${skipped} already handled by someone else` : ''}.`, skipped ? 'warning' : 'success');
      } catch (error) {
        dismiss.disabled = false;
        flash(error.message || 'Could not dismiss these reports.', 'danger');
      }
    });
    sync();
    return el('div', { class: 'bulk-bar', role: 'group', 'aria-label': 'Bulk actions' }, [
      el('label', { class: 'bulk-all' }, [selectAll, el('span', { text: 'All' })]), count, dismiss,
    ]);
  }

  function updateReportCount(count) {
    for (const node of [reportCountEl, document.getElementById('tabReportCount')]) {
      node.hidden = !count;
      node.textContent = count > 99 ? '99+' : String(count);
    }
  }

  // ------------------------------------------------------------ Map content

  const HAZARD_LABELS = { police: 'Police', accident: 'Accident', road_closure: 'Road closed', camera: 'Speed camera', hidden_police: 'Hidden police', police_checkpoint: 'Police checkpoint' };
  const contentPath = (offset = 0) => '/admin/content?' + new URLSearchParams({
    kind: contentKind,
    ...(contentKind === 'hazards' && contentIncludeExpired ? { include: 'expired' } : {}),
    ...(contentKind === 'routes' && contentQuery ? { q: contentQuery } : {}),
    ...(offset ? { offset: String(offset) } : {}),
  });

  /** Hazards and rider-made scenic routes every rider can see. Moderators
   *  remove an item with a note; the audit log keeps what it was. */
  async function renderContent(generation) {
    const page = await api('GET', contentPath());
    if (!isCurrentRender(generation)) return;
    await loadNames(page.items.map((item) => item.reportedBy || item.createdBy));
    if (!isCurrentRender(generation)) return;
    drawContent(page.items, page.nextOffset ?? null, generation);
  }

  function drawContent(items, nextOffset, generation) {
    const tabs = segmented([['hazards', 'Hazards'], ['routes', 'Scenic routes']], contentKind, (next) => {
      contentKind = next;
      renderAndFocus('[aria-label="Content type"] [aria-pressed="true"]');
    }, 'Content type');
    const toolbar = filterBar([tabs]);
    if (contentKind === 'hazards') {
      const expired = el('input', { type: 'checkbox', checked: contentIncludeExpired });
      expired.addEventListener('change', () => { contentIncludeExpired = expired.checked; void render(); });
      toolbar.append(el('label', { class: 'inline-check' }, [expired, el('span', { text: 'Include expired' })]));
    } else {
      toolbar.append(searchBox({ label: 'Search scenic routes', placeholder: 'Route name…', value: contentQuery,
        onSubmit: (text) => { contentQuery = text; renderAndFocus('input[aria-label="Search scenic routes"]'); } }));
    }
    const mapLink = (lat, lon) => el('a', { class: 'content-map-link', href: `https://www.google.com/maps?q=${lat.toFixed(5)},${lon.toFixed(5)}`, target: '_blank', rel: 'noopener noreferrer', text: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });
    const removeButton = (item) => {
      const kindLabel = contentKind === 'hazards' ? 'hazard' : 'scenic route';
      const name = contentKind === 'hazards' ? (HAZARD_LABELS[item.type] || item.type) : item.name;
      const button = el('button', { type: 'button', class: 'button button-small', text: 'Remove', 'aria-label': `Remove ${kindLabel} ${name}` });
      button.addEventListener('click', async () => {
        const choice = await actionDialog({
          title: `Remove this ${kindLabel}?`,
          description: `“${name}” disappears for every rider. The poster isn’t told. This can’t be undone.`,
          confirmLabel: 'Remove', danger: true,
          templates: contentKind === 'hazards'
            ? ['No longer there.', 'False or joke report.', 'Duplicate of another report.']
            : ['Private land or unsafe road.', 'Spam or advertising.', 'Duplicate route.'],
        });
        if (!choice) return;
        button.disabled = true;
        try {
          await api('POST', `/admin/content/${contentKind}/${encodeURIComponent(item.id)}/remove`, { note: choice.note });
          await render();
          flash(`${kindLabel[0].toUpperCase() + kindLabel.slice(1)} removed.`);
        } catch (error) {
          button.disabled = false;
          flash(error.message || 'Couldn’t remove it.', 'danger');
        }
      });
      return button;
    };
    const editButton = (item) => {
      const button = el('button', { type: 'button', class: 'button button-small', text: 'Edit', 'aria-label': `Edit scenic route ${item.name}` });
      button.addEventListener('click', async () => {
        const choice = await actionDialog({
          title: 'Edit this scenic route',
          description: 'Riders see the new name and description straight away. The rider who made it isn’t told.',
          confirmLabel: 'Save',
          fields: [
            { name: 'name', label: 'Name', value: item.name, maxlength: 80 },
            { name: 'description', label: 'Description', value: item.description, maxlength: 500, multiline: true },
          ],
          templates: ['Fixed a typo.', 'Removed unsafe advice.', 'Removed personal details.'],
        });
        if (!choice) return;
        button.disabled = true;
        try {
          await api('POST', `/admin/content/routes/${encodeURIComponent(item.id)}/edit`, { ...choice.fields, note: choice.note });
          await render();
          flash('Scenic route saved.');
        } catch (error) {
          button.disabled = false;
          flash(error.message || 'Couldn’t save it.', 'danger');
        }
      });
      return button;
    };
    const row = (item) => contentKind === 'hazards'
      ? el('li', { class: 'list-row content-row', dataset: { contentId: item.id } }, [
        el('div', { class: 'content-copy' }, [
          el('div', { class: 'content-title' }, [el('strong', { text: HAZARD_LABELS[item.type] || item.type }),
            item.active ? null : badge('Expired', null, true),
            item.denials > 0 ? badge(`${item.denials} said it’s gone`, 'warning') : null]),
          el('span', { class: 'content-meta' }, [mapLink(item.lat, item.lon), ' · ', timeEl(item.createdAt), ` · ${item.confirmations} confirmed`]),
          person(riderLabel(item.reportedBy).name, riderLabel(item.reportedBy).sub, item.reportedBy),
        ]),
        el('div', { class: 'trail' }, [removeButton(item)]),
      ])
      : el('li', { class: 'list-row content-row', dataset: { contentId: item.id } }, [
        el('div', { class: 'content-copy' }, [
          el('strong', { class: 'content-title', text: item.name }),
          el('span', { class: 'muted content-description', text: item.description }),
          el('span', { class: 'content-meta' }, [`${Math.round(item.distanceMiles)} mi · ${item.difficulty} · starts at `, mapLink(item.startLat, item.startLon), ' · ', timeEl(item.createdAt)]),
          person(riderLabel(item.createdBy).name, riderLabel(item.createdBy).sub, item.createdBy),
        ]),
        el('div', { class: 'trail' }, [editButton(item), removeButton(item)]),
      ]);
    const loadMore = nextOffset === null ? null : el('button', { type: 'button', class: 'button load-more', text: 'Load more' });
    loadMore?.addEventListener('click', async () => {
      loadMore.disabled = true;
      try {
        const next = await api('GET', contentPath(nextOffset));
        if (!isCurrentRender(generation)) return;
        await loadNames(next.items.map((item) => item.reportedBy || item.createdBy));
        drawContent(items.concat(next.items), next.nextOffset ?? null, generation);
      } catch (error) {
        loadMore.disabled = false;
        flash(error.message || 'Couldn’t load more.', 'danger');
      }
    });
    const empty = contentKind === 'hazards'
      ? emptyState('inbox', 'No hazards on the map', contentIncludeExpired ? null : 'Expired hazards are hidden; tick “Include expired” to see them.')
      : emptyState('inbox', 'No scenic routes', contentQuery ? `Nothing matches “${contentQuery}”.` : null);
    pageEl.replaceChildren(
      pageHeader('Map content', null, undefined, contentKind === 'hazards' ? 'Hazards riders reported, most disputed first.' : 'Scenic routes riders made, newest first.'),
      toolbar,
      el('div', { class: 'card' }, [items.length ? el('ul', { class: 'list' }, items.map(row)) : empty]),
      ...(loadMore ? [el('div', { class: 'load-more-row' }, [loadMore])] : []),
    );
  }

  // ------------------------------------------------------------ Notifications

  const BROADCAST_ROUTES = [['#map', 'Map'], ['#friends', 'Friends'], ['#settings', 'Settings']];
  const BROADCAST_TITLE_MAX = 60;
  const BROADCAST_BODY_MAX = 180;
  // The draft survives a refresh of the page (a test send reloads the list).
  const broadcastDraft = { title: '', body: '', route: '#map' };

  /** Push notifications to riders who allow Rider Comms updates (admins only).
   *  Write it, see how it looks, send a test to your own devices, then send. */
  async function renderNotifications(generation) {
    const data = await api('GET', '/admin/broadcasts');
    if (!isCurrentRender(generation)) return;
    await loadNames(data.items.map((item) => item.sentBy));
    if (!isCurrentRender(generation)) return;
    const { riders, devices } = data.audience;
    const title = el('input', { class: 'input', id: 'broadcastTitle', maxlength: BROADCAST_TITLE_MAX, autocomplete: 'off', placeholder: 'Winter riding' });
    const body = el('textarea', { class: 'note', id: 'broadcastBody', maxlength: BROADCAST_BODY_MAX, rows: 3, placeholder: 'Roads are icy this week. Take it steady and check hazards before you set off.' });
    const route = el('select', { class: 'input select', id: 'broadcastRoute' }, BROADCAST_ROUTES.map(([value, label]) => el('option', { value, text: label })));
    const counter = (input, max) => {
      const node = el('span', { class: 'field-count', 'aria-hidden': 'true' });
      const update = () => { node.textContent = `${input.value.length}/${max}`; };
      input.addEventListener('input', update);
      update();
      return node;
    };
    const previewTitle = el('strong', { class: 'push-preview-title' });
    const previewBody = el('span', { class: 'push-preview-body' });
    const syncPreview = () => {
      previewTitle.textContent = title.value.trim() || 'Title';
      previewBody.textContent = body.value.trim() || 'Your message';
    };
    title.value = broadcastDraft.title;
    body.value = broadcastDraft.body;
    route.value = broadcastDraft.route;
    const keepDraft = () => Object.assign(broadcastDraft, { title: title.value, body: body.value, route: route.value });
    for (const control of [title, body, route]) {
      control.addEventListener(control === route ? 'change' : 'input', () => { keepDraft(); syncPreview(); });
    }
    syncPreview();
    const error = el('p', { class: 'error-text', role: 'alert' });
    const testButton = el('button', { type: 'button', class: 'button', text: 'Send test to my devices' });
    const sendButton = el('button', { type: 'button', class: 'button button-primary', text: `Send to ${formatNumber(riders)} ${riders === 1 ? 'rider' : 'riders'}`, disabled: riders === 0 });
    const message = () => ({ title: title.value.trim(), body: body.value.trim(), route: route.value });
    const valid = () => {
      const { title: t, body: b } = message();
      error.textContent = !t ? 'Add a title.' : !b ? 'Add a message.' : '';
      return Boolean(t && b);
    };
    const send = async (extra) => {
      testButton.disabled = sendButton.disabled = true;
      try {
        const result = await api('POST', '/admin/broadcasts', { ...message(), ...extra });
        if (!extra.test) Object.assign(broadcastDraft, { title: '', body: '', route: '#map' });
        await render();
        // With another admin on the team, a send to everyone waits for them.
        flash(extra.test ? 'Test queued. Check Send history for the result.'
          : result.approval ? 'Sent to another admin to approve. It goes out once they do.'
          : `Sending to ${formatNumber(riders)} ${riders === 1 ? 'rider' : 'riders'}.`);
      } catch (failure) {
        error.textContent = failure instanceof ApiError && failure.code === 'broadcast_cooldown'
          ? 'A notification went to everyone in the last 10 minutes. Wait a few minutes before sending another.'
          : failure.message || 'Couldn’t send. Try again.';
      } finally {
        testButton.disabled = false;
        sendButton.disabled = riders === 0;
      }
    };
    testButton.addEventListener('click', () => { if (valid()) void send({ test: true }); });
    sendButton.addEventListener('click', async () => {
      if (!valid()) return;
      const choice = await actionDialog({
        title: `Send to ${formatNumber(riders)} ${riders === 1 ? 'rider' : 'riders'}?`,
        description: `“${message().title}” goes to ${formatNumber(devices)} ${devices === 1 ? 'device' : 'devices'} now. Riders who turned off Rider Comms updates, and suspended riders, won’t get it. If there’s another admin, they approve it first. It can’t be unsent.`,
        confirmLabel: 'Send',
        templates: ['Service update for all riders.', 'Safety notice.'],
      });
      if (choice) void send({ note: choice.note });
    });
    const field = (label, control, extra = null) => el('label', { class: 'case-field' }, [
      el('span', { class: 'field-label-row' }, [el('span', { text: label }), extra]), control,
    ]);
    const compose = el('section', { class: 'card broadcast-compose', 'aria-label': 'New notification' }, [
      el('div', { class: 'broadcast-form' }, [
        field('Title', title, counter(title, BROADCAST_TITLE_MAX)),
        field('Message', body, counter(body, BROADCAST_BODY_MAX)),
        field('Opens', route),
        error,
        el('div', { class: 'actions' }, [testButton, sendButton]),
      ]),
      el('div', { class: 'push-preview', 'aria-label': 'Preview' }, [
        el('div', { class: 'push-preview-card' }, [
          el('div', { class: 'push-preview-head' }, [el('span', { class: 'push-preview-app', text: 'Rider Comms' }), el('span', { text: 'now' })]),
          previewTitle, previewBody,
        ]),
      ]),
    ]);
    const testReference = (item) => {
      if (!item.test || item.sentBy !== session.riderId || !item.delivered ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id)) return null;
      const button = el('button', { type: 'button', class: 'button button-small', text: 'Copy test reference' });
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.id);
          flash('Test reference copied.');
        } catch {
          flash(`Test reference: ${item.id}`, 'info');
        }
      });
      return button;
    };
    const row = (item) => el('li', { class: 'list-row broadcast-row' }, [
      el('div', { class: 'broadcast-copy' }, [
        el('strong', { text: item.title }),
        el('span', { class: 'muted', text: item.body }),
        el('span', { class: 'broadcast-meta' }, [timeEl(item.createdAt), ` · ${riderLabel(item.sentBy).name}`, item.test ? '' : ` · ${item.note}`]),
      ]),
      el('div', { class: 'trail' }, [
        item.test ? badge('Test', null, true) : null,
        item.status === 'sending' ? badge('Queued', 'accent') : item.status === 'failed' ? badge('Failed', 'danger')
          : item.devices === 0 ? badge(item.test ? 'No devices registered for this account' : 'No eligible devices', 'warning')
          : item.delivered === 0 ? badge('No devices accepted by the push service', 'warning')
          : el('span', { class: 'broadcast-count', text: `Push service accepted ${formatNumber(item.delivered)} of ${formatNumber(item.devices)} devices` }),
        testReference(item),
      ]),
    ]);
    pageEl.replaceChildren(
      pageHeader('Notifications', `Reaches ${formatNumber(riders)} ${riders === 1 ? 'rider' : 'riders'} on ${formatNumber(devices)} ${devices === 1 ? 'device' : 'devices'}`),
      compose,
      el('h2', { class: 'section-title', text: 'Send history' }),
      el('p', { class: 'muted', text: 'Accepted means the push service took the request. It does not confirm the notification appeared on the device.' }),
      el('p', { class: 'muted', text: 'If your test finds no registered devices, open Rider Comms on your phone using this account and check Settings → Notifications.' }),
      el('div', { class: 'card' }, [data.items.length
        ? el('ul', { class: 'list' }, data.items.map(row))
        : emptyState('inbox', 'Nothing sent yet', null)]),
    );
  }

  // ------------------------------------------------------------ Announcements

  const ANNOUNCEMENT_TITLE_MAX = 60;
  const ANNOUNCEMENT_BODY_MAX = 240;
  const ANNOUNCEMENT_DURATIONS = [['21600000', '6 hours'], ['86400000', '1 day'], ['259200000', '3 days'], ['604800000', '1 week'], ['1209600000', '2 weeks'], ['2592000000', '30 days']];
  const announcementDraft = { title: '', body: '', tone: 'info', start: '', duration: '86400000' };
  let messageChannel = 'map';
  function messageChannels() {
    return filterBar([segmented([['map', 'Map announcements'], ['member', 'Member inbox']], messageChannel, (next) => {
      messageChannel = next;
      void render();
    }, 'Publishing surface')]);
  }

  /** In-app notices riders see on the map when they are not moving (admins only). */
  async function renderAnnouncements(generation) {
    if (messageChannel === 'member') return renderMemberInbox(generation);
    const { items } = await api('GET', '/admin/announcements');
    if (!isCurrentRender(generation)) return;
    await loadNames(items.flatMap((item) => [item.createdBy, item.endedBy]).filter(Boolean));
    if (!isCurrentRender(generation)) return;
    const now = Date.now();
    const stateOf = (item) => item.endedAt !== null || item.endsAt <= now ? 'ended' : item.startsAt > now ? 'scheduled' : 'live';
    const title = el('input', { class: 'input', id: 'announcementTitle', maxlength: ANNOUNCEMENT_TITLE_MAX, autocomplete: 'off', placeholder: 'Winter riding' });
    const body = el('textarea', { class: 'note', id: 'announcementBody', maxlength: ANNOUNCEMENT_BODY_MAX, rows: 3, placeholder: 'Roads are icy this week. Take it steady and check hazards before you set off.' });
    const tone = el('select', { class: 'input select', id: 'announcementTone' }, [el('option', { value: 'info', text: 'Information' }), el('option', { value: 'warning', text: 'Warning' })]);
    const start = el('input', { class: 'input', id: 'announcementStart', type: 'datetime-local' });
    const duration = el('select', { class: 'input select', id: 'announcementDuration' }, ANNOUNCEMENT_DURATIONS.map(([value, label]) => el('option', { value, text: label })));
    title.value = announcementDraft.title;
    body.value = announcementDraft.body;
    tone.value = announcementDraft.tone;
    start.value = announcementDraft.start;
    duration.value = announcementDraft.duration;
    const counter = (input, max) => {
      const node = el('span', { class: 'field-count', 'aria-hidden': 'true' });
      const update = () => { node.textContent = `${input.value.length}/${max}`; };
      input.addEventListener('input', update);
      update();
      return node;
    };
    const previewTitle = el('strong', { class: 'announcement-preview-title' });
    const previewBody = el('span', { class: 'announcement-preview-body' });
    const preview = el('div', { class: 'announcement-preview', 'aria-label': 'Preview' }, [
      el('div', { class: 'announcement-preview-banner' }, [previewTitle, previewBody]),
      el('p', { class: 'muted announcement-preview-note', text: 'Shown on the map, never while a rider is moving. Riders can close it.' }),
    ]);
    const sync = () => {
      Object.assign(announcementDraft, { title: title.value, body: body.value, tone: tone.value, start: start.value, duration: duration.value });
      previewTitle.textContent = title.value.trim() || 'Title';
      previewBody.textContent = body.value.trim() || 'Your message';
      preview.dataset.tone = tone.value;
    };
    for (const control of [title, body, tone, start, duration]) control.addEventListener(control.tagName === 'SELECT' ? 'change' : 'input', sync);
    sync();
    const error = el('p', { class: 'error-text', role: 'alert' });
    const publish = el('button', { type: 'button', class: 'button button-primary', text: 'Publish' });
    publish.addEventListener('click', async () => {
      const startsAt = start.value ? new Date(start.value).getTime() : Date.now();
      const endsAt = startsAt + Number(duration.value);
      error.textContent = !title.value.trim() ? 'Add a title.' : !body.value.trim() ? 'Add a message.'
        : Number.isNaN(startsAt) ? 'Choose a valid start time.' : endsAt <= Date.now() ? 'That would already be over. Choose a later start.' : '';
      if (error.textContent) return;
      const when = start.value && startsAt > Date.now() ? `from ${formatDateTime(startsAt)}` : 'now';
      const choice = await actionDialog({
        title: 'Publish this announcement?',
        description: `“${title.value.trim()}” shows to every rider ${when} until ${formatDateTime(endsAt)}. You can end it early.`,
        confirmLabel: 'Publish',
        templates: ['Service update for all riders.', 'Safety notice.', 'Planned maintenance.'],
      });
      if (!choice) return;
      publish.disabled = true;
      try {
        await api('POST', '/admin/announcements', {
          title: title.value.trim(), body: body.value.trim(), tone: tone.value,
          startsAt, endsAt, note: choice.note,
        });
        Object.assign(announcementDraft, { title: '', body: '', tone: 'info', start: '', duration: '86400000' });
        await render();
        flash('Announcement published.');
      } catch (failure) {
        publish.disabled = false;
        error.textContent = failure.message || 'Couldn’t publish. Try again.';
      }
    });
    const field = (label, control, extra = null) => el('label', { class: 'case-field' }, [
      el('span', { class: 'field-label-row' }, [el('span', { text: label }), extra]), control,
    ]);
    const compose = el('section', { class: 'card broadcast-compose', 'aria-label': 'New announcement' }, [
      el('div', { class: 'broadcast-form' }, [
        field('Title', title, counter(title, ANNOUNCEMENT_TITLE_MAX)),
        field('Message', body, counter(body, ANNOUNCEMENT_BODY_MAX)),
        el('div', { class: 'announcement-fields' }, [field('Style', tone), field('Starts (empty for now)', start), field('Runs for', duration)]),
        error,
        el('div', { class: 'actions' }, [publish]),
      ]),
      preview,
    ]);
    const STATE_BADGES = { live: ['Live', 'success'], scheduled: ['Scheduled', 'accent'], ended: ['Ended', null] };
    const row = (item) => {
      const state = stateOf(item);
      const end = state === 'ended' ? null : el('button', { type: 'button', class: 'button button-small', text: state === 'live' ? 'End now' : 'Cancel', 'aria-label': `${state === 'live' ? 'End' : 'Cancel'} ${item.title}` });
      end?.addEventListener('click', async () => {
        const choice = await actionDialog({
          title: state === 'live' ? 'End this announcement?' : 'Cancel this announcement?',
          description: `“${item.title}” ${state === 'live' ? 'disappears for riders within a few minutes' : 'won’t be shown'}.`,
          confirmLabel: state === 'live' ? 'End now' : 'Cancel it', danger: true,
          templates: ['No longer needed.', 'Published by mistake.'],
        });
        if (!choice) return;
        end.disabled = true;
        try {
          await api('POST', `/admin/announcements/${encodeURIComponent(item.id)}/end`, { note: choice.note });
          await render();
          flash(state === 'live' ? 'Announcement ended.' : 'Announcement cancelled.');
        } catch (failure) {
          end.disabled = false;
          flash(failure.message || 'Couldn’t end it. Try again.', 'danger');
        }
      });
      const [label, kind] = STATE_BADGES[state];
      const span = `${formatDateTime(item.startsAt)} – ${formatDateTime(item.endedAt ?? item.endsAt)}`;
      return el('li', { class: 'list-row broadcast-row announcement-row', dataset: { announcementId: item.id, state } }, [
        el('div', { class: 'broadcast-copy' }, [
          el('span', { class: 'switch-title' }, [el('strong', { text: item.title }), badge(label, kind), item.tone === 'warning' ? badge('Warning', 'warning') : null]),
          el('span', { class: 'muted', text: item.body }),
          el('span', { class: 'broadcast-meta', text: `${span} · ${riderLabel(item.createdBy).name} · ${item.note}${item.endedBy ? ` · ended by ${riderLabel(item.endedBy).name}` : ''}` }),
        ]),
        el('div', { class: 'trail' }, [end]),
      ]);
    };
    const live = items.filter((item) => stateOf(item) === 'live').length;
    pageEl.replaceChildren(
      pageHeader('Announcements', live ? `${live} showing to riders now` : 'Nothing showing to riders now'),
      messageChannels(),
      compose,
      el('h2', { class: 'section-title', text: 'Recent' }),
      el('div', { class: 'card' }, [items.length
        ? el('ul', { class: 'list' }, items.map(row))
        : emptyState('inbox', 'No announcements yet', null)]),
    );
  }

  const memberInboxDraft = { title: '', body: '', kind: 'update', start: '', duration: '86400000' };

  function inboxAudience(kind) {
    return kind === 'offer' ? 'Riders who opted in to offers' : 'All riders';
  }

  async function renderMemberInbox(generation) {
    let items;
    try {
      ({ items } = await api('GET', '/admin/member-inbox'));
    } catch (failure) {
      // Keep the sibling channel accessible during backend rollout or rollback.
      // Authentication and permission errors still use the shared route guard.
      if (!(failure instanceof ApiError) || failure.status !== 404) throw failure;
      if (!isCurrentRender(generation)) return;
      const retry = el('button', { type: 'button', class: 'button button-primary', text: 'Retry' });
      retry.addEventListener('click', () => void render());
      pageEl.replaceChildren(
        pageHeader('Member inbox', null),
        messageChannels(),
        el('div', { class: 'card' }, [
          emptyState('inbox', 'Member inbox isn’t available on this version of the service yet.', 'You can still use Map announcements.'),
          el('div', { class: 'retry-action' }, [retry]),
        ]),
      );
      return;
    }
    if (!isCurrentRender(generation)) return;
    const title = el('input', { class: 'input', maxlength: 60, autocomplete: 'off' });
    const body = el('textarea', { class: 'note', maxlength: 240, rows: 3 });
    const kind = el('select', { class: 'input select' }, [['update', 'Update'], ['offer', 'Offer']].map(([value, text]) => el('option', { value, text })));
    const start = el('input', { class: 'input', type: 'datetime-local' });
    const duration = el('select', { class: 'input select' }, ANNOUNCEMENT_DURATIONS.map(([value, text]) => el('option', { value, text })));
    for (const [key, node] of Object.entries({ title, body, kind, start, duration })) node.value = memberInboxDraft[key];
    const previewTitle = el('strong', { class: 'switch-title' });
    const previewBody = el('p', { class: 'broadcast-meta' });
    const previewAudience = el('p', { class: 'muted' });
    const sync = () => {
      Object.assign(memberInboxDraft, { title: title.value, body: body.value, kind: kind.value, start: start.value, duration: duration.value });
      previewTitle.textContent = title.value.trim() || 'Title';
      previewBody.textContent = body.value.trim() || 'Message';
      previewAudience.textContent = inboxAudience(kind.value);
    };
    for (const node of [title, body, start]) node.addEventListener('input', sync);
    for (const node of [kind, duration]) node.addEventListener('change', sync);
    sync();
    const error = el('p', { class: 'error-text', role: 'alert' });
    const review = el('button', { class: 'button button-primary', type: 'button', text: 'Review inbox item' });
    review.addEventListener('click', async () => {
      const now = Date.now();
      const startsAt = start.value ? new Date(start.value).getTime() : now;
      const endsAt = startsAt + Number(duration.value);
      const input = { title: title.value.trim(), body: body.value.trim(), kind: kind.value, startsAt, endsAt };
      error.textContent = !input.title ? 'Add a title.' : !input.body ? 'Add a message.'
        : !Number.isFinite(endsAt) || endsAt <= now ? 'Choose a start and duration that end in the future.' : '';
      if (error.textContent) return;
      const scheduled = startsAt > now;
      review.disabled = true;
      try {
        const choice = await actionDialog({
          title: scheduled ? 'Schedule this inbox item?' : 'Publish this inbox item?',
          description: `“${input.title}”\n${input.body}\nAudience: ${inboxAudience(input.kind)}. ${scheduled ? `Starts ${formatDateTime(startsAt)}.` : 'Starts now.'} Ends ${formatDateTime(endsAt)}. No push or map banner.`,
          confirmLabel: scheduled ? 'Schedule inbox item' : 'Publish to inbox',
        });
        if (!choice) return;
        await api('POST', '/admin/member-inbox', { ...input, note: choice.note });
        Object.assign(memberInboxDraft, { title: '', body: '', kind: 'update', start: '', duration: '86400000' });
        if (!isCurrentRender(generation)) return;
        await render();
        flash(scheduled ? 'Inbox item scheduled.' : 'Inbox item published.');
      } catch (failure) {
        error.textContent = failure.message || 'Couldn’t save the inbox item. Try again.';
      } finally {
        review.disabled = false;
      }
    });
    const field = (text, control) => el('label', { class: 'case-field' }, [el('span', { text }), control]);
    const compose = el('section', { class: 'card broadcast-compose', 'aria-label': 'New inbox item' }, [
      el('div', { class: 'broadcast-form' }, [
        field('Title', title), field('Message', body),
        el('div', { class: 'announcement-fields' }, [field('Type', kind), field('Starts (empty for now)', start), field('Runs for', duration)]),
        error, el('div', { class: 'actions' }, [review]),
      ]),
      el('section', { class: 'announcement-preview', 'aria-label': 'Rider inbox preview' }, [
        el('h2', { class: 'section-title', text: 'Rider inbox preview' }),
        previewTitle, previewBody, previewAudience,
        el('p', { class: 'muted', text: 'Inbox only. No push notification or map banner.' }),
      ]),
    ]);
    const now = Date.now();
    const stateOf = (item) => item.endedAt != null ? (item.endedAt < item.startsAt ? 'Cancelled' : 'Withdrawn')
      : item.endsAt <= now ? 'Expired' : item.startsAt > now ? 'Scheduled' : 'Live';
    const row = (item) => {
      const status = stateOf(item);
      const scheduled = status === 'Scheduled';
      const available = scheduled || status === 'Live';
      const verb = scheduled ? 'Cancel' : 'Withdraw';
      const stop = available ? el('button', { class: 'button button-small', type: 'button', text: verb, 'aria-label': `${verb} ${item.title}` }) : null;
      stop?.addEventListener('click', async () => {
        stop.disabled = true;
        try {
          const choice = await actionDialog({
            title: `${verb} this inbox item?`,
            description: scheduled ? `“${item.title}” will not appear in riders’ inboxes.` : `“${item.title}” will stop appearing in riders’ inboxes.`,
            confirmLabel: `${verb} inbox item`, danger: true,
          });
          if (!choice) return;
          await api('POST', `/admin/member-inbox/${encodeURIComponent(item.id)}/end`, { note: choice.note });
          if (!isCurrentRender(generation)) return;
          await render();
          flash(scheduled ? 'Inbox item cancelled.' : 'Inbox item withdrawn.');
        } catch (failure) {
          flash(failure.message || 'Couldn’t stop this item. Try again.', 'danger');
        } finally {
          stop.disabled = false;
        }
      });
      return el('li', { class: 'list-row broadcast-row', dataset: { inboxItem: item.id } }, [
        el('div', { class: 'broadcast-copy' }, [
          el('span', { class: 'switch-title' }, [el('strong', { text: item.title }), badge(status, scheduled ? 'accent' : available ? 'success' : null)]),
          el('span', { class: 'muted', text: item.body }),
          el('span', { class: 'broadcast-meta', text: `${inboxAudience(item.kind)} · ${formatDateTime(item.startsAt)} – ${formatDateTime(item.endedAt ?? item.endsAt)}` }),
        ]),
        el('div', { class: 'trail' }, [stop]),
      ]);
    };
    pageEl.replaceChildren(
      pageHeader('Member inbox', `${items.filter((item) => stateOf(item) === 'Live').length} live`,
        [], 'Send an update to all riders or an offer to riders who opted in. Items stay in the inbox and never interrupt the map.'),
      messageChannels(), compose,
      el('h2', { class: 'section-title', text: 'Recent inbox items' }),
      el('div', { class: 'card' }, [items.length ? el('ul', { class: 'list' }, items.map(row))
        : emptyState('inbox', 'No inbox items yet', 'Publish or schedule the first item above.')]),
    );
  }

  // ------------------------------------------------------------ App settings

  const SETTING_HAZARD_TYPES = ['police', 'hidden_police', 'police_checkpoint', 'camera', 'accident', 'road_closure'];
  const SETTING_NAMES = { hazardMinutes: 'Hazard lifetimes', minAppVersion: 'Oldest phone-app version allowed', updateUrl: 'Store links for updating' };
  const PLATFORM_NAMES = { ios: 'iPhone', android: 'Android' };

  /** Settings an admin changes without a deploy: how long hazards last, and
   *  the oldest phone-app version riders may use. */
  async function renderSettings(generation) {
    const { settings, changes } = await api('GET', '/admin/settings');
    if (!isCurrentRender(generation)) return;
    await loadNames(Object.values(changes).map((change) => change.changedBy));
    if (!isCurrentRender(generation)) return;
    const lastChange = (key) => {
      const change = changes[key];
      return change
        ? el('p', { class: 'muted switch-meta setting-meta' }, ['Changed ', timeEl(change.changedAt), ` by ${riderLabel(change.changedBy).name} · “${change.note}”`])
        : el('p', { class: 'muted switch-meta setting-meta', text: 'Built-in default' });
    };
    const save = async (key, value, button, error, description) => {
      const choice = await actionDialog({
        title: `Change ${SETTING_NAMES[key].toLowerCase()}?`,
        description,
        confirmLabel: 'Save',
        templates: key === 'hazardMinutes' ? ['Riders said pins stay too long.', 'Riders said pins vanish too soon.'] : ['Serious bug in older versions.', 'Store listing is live.'],
      });
      if (!choice) return;
      button.disabled = true;
      try {
        await api('POST', `/admin/settings/${key}`, { value, note: choice.note });
        await render();
        flash(`${SETTING_NAMES[key]} saved.`);
      } catch (failure) {
        button.disabled = false;
        error.textContent = failure.message || 'Couldn’t save. Try again.';
      }
    };

    // Hazard lifetimes, in minutes, one per type.
    const hazardInputs = SETTING_HAZARD_TYPES.map((type) => {
      const input = el('input', { class: 'input', type: 'number', min: 15, max: 1440, step: 5, inputmode: 'numeric', id: `setting-hazard-${type}` });
      input.value = String(settings.hazardMinutes[type]);
      return [type, input];
    });
    const hazardError = el('p', { class: 'error-text', role: 'alert' });
    const hazardSave = el('button', { type: 'button', class: 'button button-primary', text: 'Save lifetimes' });
    hazardSave.addEventListener('click', () => {
      const value = Object.fromEntries(hazardInputs.map(([type, input]) => [type, Number(input.value)]));
      const bad = hazardInputs.find(([, input]) => !Number.isInteger(Number(input.value)) || Number(input.value) < 15 || Number(input.value) > 1440);
      hazardError.textContent = bad ? `${HAZARD_LABELS[bad[0]]}: choose whole minutes from 15 to 1440 (24 hours).` : '';
      if (bad) { bad[1].focus(); return; }
      void save('hazardMinutes', value, hazardSave, hazardError, 'New reports, and reports another rider confirms, last this long. Hazards already on the map keep their time.');
    });
    const hazards = el('section', { class: 'card setting-card', 'aria-labelledby': 'settingHazards' }, [
      el('h2', { class: 'card-title', id: 'settingHazards', text: SETTING_NAMES.hazardMinutes }),
      el('p', { class: 'card-description', text: 'How long each report stays on the map after the last rider saw it, in minutes.' }),
      el('div', { class: 'setting-grid' }, hazardInputs.map(([type, input]) => el('label', { class: 'case-field', for: input.id }, [
        el('span', { class: 'field-label-row' }, [el('span', { text: HAZARD_LABELS[type] }), el('span', { class: 'field-count', text: 'min' })]), input,
      ]))),
      hazardError,
      el('div', { class: 'actions' }, [hazardSave]),
      lastChange('hazardMinutes'),
    ]);

    // Phone-app versions and where an out-of-date app goes to update.
    const platformInputs = (key, attrs) => ['ios', 'android'].map((platform) => {
      const input = el('input', { class: 'input', id: `setting-${key}-${platform}`, autocomplete: 'off', ...attrs(platform) });
      input.value = settings[key][platform] ?? '';
      return [platform, input];
    });
    const versionInputs = platformInputs('minAppVersion', () => ({ placeholder: 'No minimum', inputmode: 'decimal', maxlength: 14 }));
    const urlInputs = platformInputs('updateUrl', (platform) => ({ type: 'url', maxlength: 300,
      placeholder: platform === 'ios' ? 'https://apps.apple.com/app/…' : 'https://play.google.com/store/apps/details?id=…' }));
    const appError = el('p', { class: 'error-text', role: 'alert' });
    const versionSave = el('button', { type: 'button', class: 'button button-primary', text: 'Save versions' });
    const urlSave = el('button', { type: 'button', class: 'button', text: 'Save store links' });
    const read = (inputs) => Object.fromEntries(inputs.map(([platform, input]) => [platform, input.value.trim() || null]));
    versionSave.addEventListener('click', () => {
      const value = read(versionInputs);
      const bad = versionInputs.find(([, input]) => input.value.trim() && !/^\d{1,3}\.\d{1,3}\.\d{1,4}$/.test(input.value.trim()));
      appError.textContent = bad ? `${PLATFORM_NAMES[bad[0]]}: write a version like 1.2.0, or leave it empty.` : '';
      if (bad) { bad[1].focus(); return; }
      const floors = Object.entries(value).filter(([, version]) => version).map(([platform, version]) => `${PLATFORM_NAMES[platform]} ${version}`);
      void save('minAppVersion', value, versionSave, appError, floors.length
        ? `Riders on anything older than ${floors.join(' or ')} are asked to update when they next open the app. They can’t use it until they do.`
        : 'Every version of the phone apps can be used.');
    });
    urlSave.addEventListener('click', () => {
      void save('updateUrl', read(urlInputs), urlSave, appError, 'An out-of-date app opens this store page. Only App Store and Google Play links are accepted.');
    });
    const field = ([platform, input], label) => el('label', { class: 'case-field', for: input.id }, [el('span', { text: `${PLATFORM_NAMES[platform]} ${label}` }), input]);
    const apps = el('section', { class: 'card setting-card', 'aria-labelledby': 'settingApps' }, [
      el('h2', { class: 'card-title', id: 'settingApps', text: 'Phone app updates' }),
      el('p', { class: 'card-description', text: 'Retire a broken release without a server deploy. The web app always runs the latest version.' }),
      el('div', { class: 'setting-grid setting-grid-2' }, versionInputs.map((pair) => field(pair, 'minimum version'))),
      el('div', { class: 'actions' }, [versionSave]),
      lastChange('minAppVersion'),
      el('div', { class: 'setting-grid setting-grid-2' }, urlInputs.map((pair) => field(pair, 'store link'))),
      appError,
      el('div', { class: 'actions' }, [urlSave]),
      lastChange('updateUrl'),
    ]);
    const changed = Object.keys(changes).length;
    pageEl.replaceChildren(
      pageHeader('App settings', changed ? `${changed} changed from the defaults` : 'All built-in defaults'),
      hazards,
      apps,
    );
  }

  // App switches: pause a feature for every rider without a deploy.
  const SWITCH_NAMES = { signups: 'New sign-ups', social_posting: 'Social posting', nearby_voice: 'Nearby Voice' };
  const SWITCH_EFFECTS = {
    signups: ['People can create accounts.', 'No one can create an account. Riders who already have one still sign in.'],
    social_posting: ['Riders can post photos and Reels to Rider Social.', 'No new Social posts or uploads. Riders can still view, report and delete posts.'],
    nearby_voice: ['Riders who go live can talk to riders in range.', 'No Nearby Voice calls. Calls in progress end within a minute; ride voice is not affected.'],
  };

  async function renderSwitches(generation) {
    const { switches } = await api('GET', '/admin/switches');
    if (!isCurrentRender(generation)) return;
    await loadNames(switches.map((item) => item.changedBy).filter(Boolean));
    if (!isCurrentRender(generation)) return;
    const row = (item) => {
      const [onText, offText] = SWITCH_EFFECTS[item.key];
      const toggle = el('button', {
        type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(item.on), 'aria-label': SWITCH_NAMES[item.key],
      }, [el('span', { class: 'switch-knob', 'aria-hidden': 'true' })]);
      toggle.addEventListener('click', async () => {
        const turningOn = !item.on;
        const choice = await actionDialog({
          title: `${turningOn ? 'Turn on' : 'Pause'} ${SWITCH_NAMES[item.key].toLowerCase()}?`,
          description: turningOn ? onText : offText,
          confirmLabel: turningOn ? 'Turn on' : 'Pause',
          danger: !turningOn,
          templates: turningOn ? ['Issue resolved.'] : ['Spam or abuse wave.', 'Provider incident.', 'Planned maintenance.'],
        });
        if (!choice) return;
        toggle.disabled = true;
        try {
          await api('POST', `/admin/switches/${item.key}`, { on: turningOn, note: choice.note });
          await render();
          flash(`${SWITCH_NAMES[item.key]} ${turningOn ? 'turned on' : 'paused'}.`);
        } catch (failure) {
          toggle.disabled = false;
          flash(failure.message || 'Couldn’t change it. Try again.', 'danger');
        }
      });
      const changed = item.changedAt
        ? el('span', { class: 'muted switch-meta' }, [`${item.on ? 'Turned on' : 'Paused'} `, timeEl(item.changedAt), ` by ${riderLabel(item.changedBy).name} · “${item.note}”`])
        : null;
      return el('li', { class: 'list-row switch-row' }, [
        el('div', { class: 'switch-copy' }, [
          el('span', { class: 'switch-title' }, [el('strong', { text: SWITCH_NAMES[item.key] }), item.on ? null : badge('Paused', 'danger')]),
          el('span', { class: 'muted', text: item.on ? onText : offText }),
          changed,
        ]),
        el('div', { class: 'trail' }, [toggle]),
      ]);
    };
    const paused = switches.filter((item) => !item.on).length;
    pageEl.replaceChildren(
      pageHeader('App switches', paused ? `${paused} paused for every rider` : 'Everything is on'),
      el('div', { class: 'card' }, [el('ul', { class: 'list' }, switches.map(row))]),
    );
  }

  // ------------------------------------------------------------ Staff actions

  /**
   * A confirmation dialog for a staff change: what it does, a required
   * reason (with ready-made starts), and for suspensions how long. Resolves
   * { note, days } or null when cancelled.
   */
  function actionDialog({ title, description, confirmLabel, danger = false, templates = [], withLength = false, fields = [], decisionGuidelines = null, initialNote = '' }) {
    return new Promise((resolve) => {
      const { field: noteField, input: note } = auditNote({ id: 'actionNote', hint: 'Why you’re making this change.' });
      note.value = initialNote;
      const riderReason = decisionGuidelines && el('select', { class: 'input select', 'aria-label': 'Guideline section' }, [
        el('option', { value: '', text: 'Choose the guideline' }),
        ...Object.entries(decisionGuidelines).map(([key, rule]) => el('option', { value: key, text: rule.heading })),
      ]);
      const riderMessage = decisionGuidelines && el('textarea', { class: 'note', rows: 4, maxlength: 1000, 'aria-label': 'Message to the rider' });
      const legalGround = decisionGuidelines && el('input', { class: 'input', maxlength: 500, 'aria-label': 'Legal ground (if applicable)' });
      const preview = decisionGuidelines && el('p', { class: 'card-description', text: 'Choose a guideline and enter a message to preview the notice.' });
      const startingMessageText = 'We reviewed what happened and found that it broke the rule selected above because ';
      const startingMessage = decisionGuidelines && el('button', { type: 'button', class: 'button button-small', text: 'Use a starting message' });
      const decisionIsReady = () => Boolean(riderReason?.value && riderMessage.value.trim() && riderMessage.value.trim() !== startingMessageText.trim());
      let decisionError = false;
      const updatePreview = () => {
        const rule = riderReason.value ? decisionGuidelines[riderReason.value].heading : 'Choose a guideline';
        const ground = legalGround.value.trim();
        preview.textContent = [`${rule}: ${riderMessage.value.trim() || 'No message entered.'}`, ground ? `Legal ground: ${ground}` : ''].filter(Boolean).join('\n');
        startingMessage.disabled = Boolean(riderMessage.value.trim());
        if (decisionError && decisionIsReady()) {
          decisionError = false;
          error.textContent = '';
        }
      };
      startingMessage?.addEventListener('click', () => {
        riderMessage.value = startingMessageText;
        updatePreview();
        riderMessage.focus();
      });
      riderReason?.addEventListener('change', updatePreview);
      riderMessage?.addEventListener('input', updatePreview);
      legalGround?.addEventListener('input', updatePreview);
      // Extra text fields the change itself needs (an edit), each required.
      const inputs = fields.map((field) => {
        const input = el(field.multiline ? 'textarea' : 'input', {
          class: field.multiline ? 'note' : 'input', maxlength: field.maxlength, 'aria-label': field.label, rows: field.multiline ? 4 : undefined, autocomplete: 'off',
        });
        input.value = field.value ?? '';
        return { field, input };
      });
      const length = withLength ? el('select', { class: 'input select', 'aria-label': 'How long' }, SUSPENSION_LENGTHS.map(([value, label]) => el('option', { value, text: label, selected: value === '7' }))) : null;
      const chips = templates.length ? el('div', { class: 'chips', role: 'group', 'aria-label': 'Start from a reason' }, templates.map((text) => {
        const chip = el('button', { type: 'button', class: 'chip', text });
        chip.addEventListener('click', () => { note.value = text; note.focus(); });
        return chip;
      })) : null;
      const error = el('p', { class: 'error-text', role: 'alert' });
      const confirm = el('button', { type: 'submit', class: danger ? 'button button-danger' : 'button button-primary', text: confirmLabel });
      const cancel = el('button', { type: 'button', class: 'button', text: 'Cancel' });
      const form = el('form', { class: 'dialog-body', novalidate: true }, [
        el('h2', { class: 'card-title', id: 'actionTitle', text: title }),
        description ? el('p', { class: 'card-description', text: description }) : null,
        length ? el('label', { class: 'field-label' }, ['How long', length]) : null,
        decisionGuidelines ? el('fieldset', { class: 'card rider-decision-section' }, [
          el('legend', { text: 'What the rider sees' }),
          el('div', { class: 'rider-decision-fields' }, [
            el('p', { class: 'card-description', text: 'Explain the decision. Don’t identify the reporter or include private staff information.' }),
            el('label', { class: 'field-label' }, ['Guideline section', riderReason]),
            el('label', { class: 'field-label' }, ['Message to the rider', riderMessage]),
            startingMessage,
            el('label', { class: 'field-label' }, ['Legal ground (if applicable)', legalGround]),
            el('div', { class: 'rider-decision-preview' }, [
              el('h3', { class: 'field-label', text: 'Notice preview' }),
              preview,
            ]),
          ]),
        ]) : null,
        ...inputs.map(({ field, input }) => el('label', { class: 'field-label' }, [field.label, input])),
        chips,
        noteField,
        error,
        el('div', { class: 'actions' }, [cancel, confirm]),
      ]);
      const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': 'actionTitle' }, [form]);
      let result = null;
      cancel.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        decisionError = false;
        const empty = inputs.find(({ input }) => !input.value.trim());
        if (empty) {
          error.textContent = `${empty.field.label} can’t be empty.`;
          empty.input.focus();
          return;
        }
        if (!note.value.trim()) {
          error.textContent = 'Write a reason first. Every staff change is recorded with it.';
          note.focus();
          return;
        }
        if (decisionGuidelines && !decisionIsReady()) {
          decisionError = true;
          error.textContent = 'Choose a guideline and write a message for the rider.';
          (!riderReason.value ? riderReason : riderMessage).focus();
          return;
        }
        result = {
          note: note.value.trim(), days: length && length.value ? Number(length.value) : null,
          riderDecision: decisionGuidelines ? { guidelineKey: riderReason.value, message: riderMessage.value.trim(),
            ...(legalGround.value.trim() ? { legalGround: legalGround.value.trim() } : {}) } : undefined,
          fields: Object.fromEntries(inputs.map(({ field, input }) => [field.name, input.value.trim()])),
        };
        dialog.close();
      });
      document.body.append(dialog);
      dialog.showModal();
      (inputs[0]?.input ?? (chips ? chips.querySelector('button') : note)).focus();
    });
  }

  // ------------------------------------------------------- Access requests

  const ACCESS_KIND_LABELS = { staff_note: 'Staff note', staff_action: 'Staff decision', report: 'Report about them', case: 'Support case', case_note: 'Support case note', decision_review: 'Second review of a decision' };
  const ACCESS_EXEMPTIONS = [
    ['third_party', 'Would identify someone else (e.g. the reporter)'],
    ['crime_prevention', 'Would prejudice preventing or detecting crime'],
    ['legal_privilege', 'Privileged legal advice'],
    ['other', 'Another Data Protection Act 2018 exemption'],
  ];
  const ACCESS_DECISIONS = [['include', 'Include in full'], ['edit', 'Include with words removed'], ['withhold', 'Withhold']];

  function accessItemTopic(item) {
    if (item.kind === 'staff_action') return ACTION_LABELS[item.label] || item.label;
    if (item.kind === 'report') return REASON_LABELS[item.label] || item.label;
    if (item.kind === 'case' || item.kind === 'case_note') return CASE_KIND_LABELS[item.label] || item.label;
    if (item.kind === 'decision_review') return item.label === 'agree' ? 'Agreed' : 'Disagreed';
    return '';
  }

  /** A formal data access request (UK GDPR art. 15): the copy includes the
   *  wording of every staff-written record about the rider. A person checks
   *  each one first and may remove only what an exemption covers, naming it.
   *  Resolves to { note, decisions } or null. */
  function accessReviewDialog(name, items) {
    return new Promise((resolve) => {
      const rows = items.map((item, index) => {
        const id = `access-${index}`;
        const decision = el('select', { class: 'input select', id: `${id}-decision`, 'aria-label': `Decision for ${ACCESS_KIND_LABELS[item.kind]} ${index + 1}` }, [
          ...(item.needsDecision ? [el('option', { value: '', text: 'Choose…' })] : []),
          ...ACCESS_DECISIONS.map(([value, text]) => el('option', { value, text })),
        ]);
        const exemption = el('select', { class: 'input select', 'aria-label': `Exemption for ${ACCESS_KIND_LABELS[item.kind]} ${index + 1}` }, [
          el('option', { value: '', text: 'Choose the exemption…' }),
          ...ACCESS_EXEMPTIONS.map(([value, text]) => el('option', { value, text })),
        ]);
        const edited = el('textarea', { class: 'note', rows: 3, maxlength: 4000, 'aria-label': `Text to release for ${ACCESS_KIND_LABELS[item.kind]} ${index + 1}` });
        edited.value = item.text;
        const exemptionField = el('label', { class: 'field-label', hidden: true }, ['Why it can be removed', exemption]);
        const editedField = el('label', { class: 'field-label', hidden: true }, ['Text to release (replace removed words with [removed])', edited]);
        const sync = () => {
          exemptionField.hidden = !decision.value || decision.value === 'include';
          editedField.hidden = decision.value !== 'edit';
        };
        decision.addEventListener('change', sync);
        const topic = accessItemTopic(item);
        const box = el('fieldset', { class: 'access-item', dataset: { kind: item.kind, id: item.id } }, [
          el('legend', { class: 'access-item-head' }, [
            el('strong', { text: ACCESS_KIND_LABELS[item.kind] }),
            topic ? el('span', { class: 'muted', text: ` · ${topic}` }) : null,
            el('span', { class: 'muted', text: ` · ${new Date(item.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` }),
            item.needsDecision ? badge('Check: another person’s words', 'warning') : null,
          ]),
          el('p', { class: 'access-item-text', text: item.text }),
          el('label', { class: 'field-label', for: `${id}-decision` }, ['Decision', decision]),
          exemptionField,
          editedField,
        ]);
        return { item, box, decision, exemption, edited };
      });
      const { field: noteField, input: note } = auditNote({ hint: 'The request: who asked, when, and how you checked their identity.' });
      const error = el('p', { class: 'error-text', role: 'alert' });
      const confirm = el('button', { type: 'submit', class: 'button button-primary', text: 'Export' });
      const cancel = el('button', { type: 'button', class: 'button', text: 'Cancel' });
      const form = el('form', { class: 'dialog-body', novalidate: true }, [
        el('h2', { class: 'card-title', id: 'accessTitle', text: `Answer ${name}’s data access request` }),
        el('p', { class: 'card-description', text: 'Only for a request from the rider whose identity you have checked. Reply within one month of receiving it.' }),
        items.length
          ? el('p', { class: 'card-description', text: `The copy includes the wording of ${items.length === 1 ? 'the record' : `all ${items.length} records`} staff wrote about them. Staff names are left out. Remove words or withhold a record only when an exemption covers it, and choose which; the rider is told about removals, except those made to prevent crime.` })
          : el('p', { class: 'card-description', text: 'Staff haven’t written any records about this rider, so there is nothing to review.' }),
        items.length ? el('div', { class: 'access-items' }, rows.map((row) => row.box)) : null,
        noteField,
        error,
        el('div', { class: 'actions' }, [cancel, confirm]),
      ]);
      const dialog = el('dialog', { class: 'dialog dialog-wide', 'aria-labelledby': 'accessTitle' }, [form]);
      let result = null;
      cancel.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => { dialog.remove(); resolve(result); });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const fail = (message, control) => { error.textContent = message; control.focus(); };
        const decisions = [];
        for (const row of rows) {
          const value = row.decision.value;
          if (!value) return fail('Choose a decision for each record marked Check.', row.decision);
          if (value === 'include') { decisions.push({ kind: row.item.kind, id: row.item.id, decision: 'include' }); continue; }
          if (!row.exemption.value) return fail('Choose the exemption that allows the removal.', row.exemption);
          if (value === 'edit') {
            const text = row.edited.value.trim();
            if (!text) return fail('Write the text to release, or withhold the record instead.', row.edited);
            if (text === row.item.text.trim()) return fail('Nothing was removed. Choose Include in full, or remove the words.', row.edited);
            decisions.push({ kind: row.item.kind, id: row.item.id, decision: 'edit', text, exemption: row.exemption.value });
          } else {
            decisions.push({ kind: row.item.kind, id: row.item.id, decision: 'withhold', exemption: row.exemption.value });
          }
        }
        if (!note.value.trim()) return fail('Write a reason first. Every staff change is recorded with it.', note);
        result = { note: note.value.trim(), decisions };
        dialog.close();
      });
      document.body.append(dialog);
      dialog.showModal();
      (rows[0]?.decision ?? note).focus();
    });
  }

  /** Reviews, then downloads, the formal copy of everything held about a rider. */
  async function answerAccessRequest(rider, name, button) {
    button.disabled = true;
    try {
      const path = `/admin/riders/${encodeURIComponent(rider.riderId)}`;
      const { items } = await api('GET', `${path}/export-review`);
      const choice = await accessReviewDialog(name, items);
      if (!choice) return;
      const data = await api('POST', `${path}/export`, choice);
      downloadJson(data, `rider-comms-data-${rider.riderId}-${new Date().toISOString().slice(0, 10)}.json`);
      flash('Data access copy downloaded. Send it to the rider securely.');
    } catch (error) {
      flash(actionErrorMessage(error), 'danger');
    } finally {
      button.disabled = false;
    }
  }

  function formatUntil(ms) {
    return new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  // ------------------------------------------------------------ Rider

  /** Staff-only context about a rider, newest first, with a box to add one. */
  function riderNotesSection(riderId, notes, canAdd) {
    const noteItem = (note) => el('li', { class: 'note-item' }, [
      el('div', { class: 'note-meta' }, [
        el('strong', { text: note.authorId === session.riderId ? 'You' : riderLabel(note.authorId).name }),
        el('span', { 'aria-hidden': 'true', text: '·' }),
        timeEl(note.createdAt),
      ]),
      el('p', { class: 'note-body', text: note.body }),
    ]);
    const list = el('ul', { class: 'note-list' }, notes.map(noteItem));
    const empty = emptyState('inbox', 'No notes yet', 'Notes are for staff, but the rider can ask for a copy. Write only what you’d be happy for them to read.');
    const body = [notes.length ? list : empty];
    if (canAdd) {
      const { field: inputField, input } = auditNote({ label: 'New internal note', requiredText: null, required: false,
        className: 'input note-input', maxlength: 2000,
        hint: 'Context for whoever helps this rider next. Keep to facts: the rider can ask for a copy.' });
      const add = el('button', { type: 'button', class: 'button button-primary', text: 'Add note' });
      const error = el('p', { class: 'error-text', role: 'alert' });
      add.addEventListener('click', async () => {
        const text = input.value.trim();
        if (!text) { error.textContent = 'Write the note first.'; input.focus(); return; }
        add.disabled = true;
        error.textContent = '';
        try {
          const { note } = await api('POST', `/admin/riders/${encodeURIComponent(riderId)}/notes`, { body: text });
          input.value = '';
          if (!list.isConnected) empty.replaceWith(list);
          list.prepend(noteItem(note));
          flash('Note added. Other staff will see it on this rider.');
        } catch (failure) {
          error.textContent = actionErrorMessage(failure);
        } finally { add.disabled = false; }
      });
      body.unshift(el('div', { class: 'note-compose' }, [inputField, el('div', { class: 'note-compose-actions' }, [error, add])]));
    }
    return [
      el('h2', { class: 'section-title rider-section-heading', id: 'rider-section-internal-notes', tabindex: '-1', text: 'Internal notes' }),
      el('section', { class: 'card notes-card' }, body),
    ];
  }

  async function renderRiderDetail(riderId, generation) {
    const detail = await api('GET', `/admin/riders/${encodeURIComponent(riderId)}`).catch((error) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    });
    if (!isCurrentRender(generation)) return;
    if (!detail) {
      pageEl.replaceChildren(pageHeader('Rider', null), el('div', { class: 'card' }, [emptyState('users', 'No such rider', 'They may have deleted their account.')]));
      return;
    }
    const { rider } = detail;
    await loadNames([
      ...(detail.reportsAgainst ?? []).flatMap((report) => [report.reporterId, report.resolvedBy]),
      ...(detail.reportsFiled ?? []).map((report) => report.reportedRiderId),
      ...(detail.actions ?? []).map((action) => action.moderatorId),
      ...(detail.notes ?? []).map((note) => note.authorId),
    ].filter((id) => id && id !== 'system'));
    if (!isCurrentRender(generation)) return;
    const name = rider.displayName || rider.username;
    setPageTitle(`${name} · Rider Comms Operations Hub`);

    const run = async (button, dialogOptions, request, done) => {
      const choice = await actionDialog(dialogOptions);
      if (!choice) return;
      button.disabled = true;
      try {
        const result = await request(choice);
        await render();
        if (done) done(result);
      } catch (error) {
        button.disabled = false;
        flash(actionErrorMessage(error), 'danger');
      }
    };
    const action = (label, { danger = false, show = true } = {}) => (show ? el('button', { type: 'button', class: danger ? 'button button-danger' : 'button', dataset: { action: label.toLowerCase().replace(/\s+/g, '-') }, text: label }) : null);
    const isSelf = rider.riderId === session.riderId;
    const suspend = action('Suspend', { danger: true, show: allowed('moderate') && !rider.suspended && !rider.isAdmin && !isSelf });
    const unsuspend = action('Unsuspend', { show: allowed('moderate') && rider.suspended });
    const verify = action('Verify email', { show: allowed('verify_email') && !rider.emailVerified });
    const reset = action('Send password reset', { show: allowed('account_help') && Boolean(rider.email) });
    const signOut = action('Sign out everywhere', { show: allowed('account_help') });
    const exportData = action('Export data', { show: allowed('manage_staff') });
    const deleteAccount = action('Delete account', { danger: true, show: allowed('manage_staff') && !rider.isAdmin && !rider.staffRole && !isSelf });
    const path = (end) => `/moderation/riders/${encodeURIComponent(rider.riderId)}/${end}`;
    suspend?.addEventListener('click', () => run(suspend, { title: `Suspend ${name}?`, description: 'They are signed out everywhere and can’t sign in until it ends or someone unsuspends them. Open reports against them close as actioned.', confirmLabel: 'Suspend', danger: true, templates: NOTE_TEMPLATES.suspend, withLength: true, decisionGuidelines: me?.decisionForm?.guidelines },
      ({ note, days, riderDecision }) => api('POST', path('suspend'), { note, riderDecision, ...(days ? { days } : {}) })));
    unsuspend?.addEventListener('click', () => run(unsuspend, { title: `Unsuspend ${name}?`, description: 'They can sign in again straight away.', confirmLabel: 'Unsuspend', templates: ['Appeal accepted.', 'Suspended by mistake.'] },
      ({ note }) => api('POST', path('unsuspend'), { note })));
    verify?.addEventListener('click', () => run(verify, { title: `Mark ${name}’s email verified?`, description: 'Only for riders you have confirmed yourself, for example while verification emails can’t be delivered.', confirmLabel: 'Mark verified', templates: ['Known rider; verification email not delivered.'] },
      ({ note }) => api('POST', path('verify-email'), { note })));
    reset?.addEventListener('click', () => run(reset, { title: `Email ${name} a password reset link?`, description: `The link goes to ${rider.email} and works for one hour. Confirm who you’re talking to first.`, confirmLabel: 'Send link', templates: ['Forgot password; identity confirmed.'] },
      ({ note }) => api('POST', path('password-reset'), { note }),
      (result) => flash(result.emailDelivery?.configured === false ? 'Recorded, but email isn’t set up on the backend, so nothing was sent.' : 'Password reset link sent.', result.emailDelivery?.configured === false ? 'warning' : 'success')));
    signOut?.addEventListener('click', () => run(signOut, { title: `Sign ${name} out on every device?`, description: 'Every app and browser they’re signed in on has to sign in again. Use it for a lost phone or a shared password.', confirmLabel: 'Sign out everywhere', danger: true, templates: ['Lost phone.', 'Password shared with someone else.'] },
      ({ note }) => api('POST', path('sign-out'), { note }),
      (result) => flash(`Signed out of ${result.sessions} ${result.sessions === 1 ? 'device' : 'devices'}.`, 'success')));
    exportData?.addEventListener('click', () => void answerAccessRequest(rider, name, exportData));
    // Right to erasure for a rider who can't delete their own account
    // (suspended, or locked out). The same deletion as in their Settings.
    deleteAccount?.addEventListener('click', async () => {
      const choice = await actionDialog({
        title: `Delete ${name}’s account?`,
        description: 'Only at the rider’s own verified request, when they can’t delete it in Settings. If there’s another admin, they approve it first. Then everything is deleted and can’t be undone. Reports and staff decisions about them are kept for 2 years.',
        confirmLabel: 'Delete account', danger: true,
        fields: [{ name: 'confirm', label: `Type ${rider.username} to confirm`, maxlength: 40 }],
      });
      if (!choice) return;
      if (choice.fields.confirm !== rider.username) { flash('Not deleted: the username didn’t match.', 'danger'); return; }
      deleteAccount.disabled = true;
      try {
        const result = await api('POST', `/admin/riders/${encodeURIComponent(rider.riderId)}/delete`, { note: choice.note, confirmUsername: choice.fields.confirm });
        if (result.approval) {
          deleteAccount.disabled = false;
          flash(`Sent to another admin to approve. ${name}’s account is deleted once they do.`);
        } else {
          location.hash = '#riders';
          flash(`${name}’s account was deleted.`);
        }
      } catch (error) {
        deleteAccount.disabled = false;
        flash(actionErrorMessage(error), 'danger');
      }
    });

    const facts = [
      ['Username', rider.username],
      ['Email', rider.email ? `${rider.email}${rider.emailVerified ? '' : ' (not verified)'}` : '—'],
      ['Rider ID', rider.riderId],
      ['Joined', new Date(rider.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })],
      ['Last active', formatRelative(rider.lastSeenAt) ?? 'Over 30 days ago'],
      ['Friends', numberFormat.format(rider.friends)],
      ['Reports against them', numberFormat.format(rider.reportsAgainst)],
      ['Reports they filed', numberFormat.format(rider.reportsFiled)],
      ...(rider.suspended ? [['Suspended', rider.suspendedUntil ? `Until ${formatUntil(rider.suspendedUntil)}` : 'No end date']] : []),
    ];
    const reportRow = (report, who) => el('li', { class: 'list-row', dataset: { reportId: report.id } }, [
      person(`${REASON_LABELS[report.reason] || report.reason}`, [who, report.details].filter(Boolean).join(' · '), who === null ? null : report.reporterId, { link: false }),
      el('span', { class: 'trail' }, [badge(report.status === 'open' ? 'Open' : report.status === 'actioned' ? 'Actioned' : 'Dismissed', report.status === 'open' ? 'warning' : report.status === 'actioned' ? 'danger' : null), el('div', {}, [timeEl(report.createdAt)])]),
    ]);
    const sectionId = (title) => 'rider-section-' + title.toLowerCase().replace(/[^a-z]+/g, '-').replace(/-$/, '');
    const section = (title, items, empty) => items === null ? [] : [
      el('h2', { class: 'section-title rider-section-heading', id: sectionId(title), tabindex: '-1', text: title }),
      el('div', { class: 'card reports' }, items.length ? [el('ul', { class: 'list' }, items)] : [emptyState('inbox', empty, null)]),
    ];
    const availableSections = [
      ['Account details', true],
      ['Internal notes', Array.isArray(detail.notes)],
      ['Reports about them', detail.reportsAgainst !== null],
      ['Reports they filed', detail.reportsFiled !== null],
      ['Staff history', detail.actions !== null],
      ['Signed-in devices', detail.devices !== null],
      ['Sign-in history', detail.securityEvents !== null],
    ].filter(([, show]) => show);
    const recordNavigation = el('nav', { class: 'rider-section-nav', 'aria-label': 'Rider record sections' },
      availableSections.map(([title]) => {
        const button = el('button', { type: 'button', text: title });
        button.addEventListener('click', () => {
          const heading = document.getElementById(sectionId(title));
          heading?.scrollIntoView({ block: 'start', behavior: 'auto' });
          heading?.focus({ preventScroll: true });
        });
        return button;
      }));

    pageEl.replaceChildren(
      crumbs('Riders', '#riders', name, 'back-link'),
      el('div', { class: 'page-header rider-header' }, [
        el('div', { class: 'person' }, [
          avatar(name, rider.riderId),
          el('div', { class: 'person-text' }, [
            el('h1', { class: 'page-title', tabindex: '-1', text: name }),
            el('p', { class: 'page-subtitle', text: [rider.handle, rider.email].filter(Boolean).join(' · ') }),
          ]),
        ]),
        el('div', { class: 'actions' }, [riderBadges(rider)]),
      ]),
      el('div', { class: 'rider-actions' }, [suspend, unsuspend,
        dropdownMenu({ label: 'More actions', items: [verify, reset, signOut, exportData, deleteAccount] })].filter(Boolean)),
      recordNavigation,
      el('h2', { class: 'section-title rider-section-heading', id: 'rider-section-account-details', tabindex: '-1', text: 'Account details' }),
      el('section', { class: 'card' }, [el('dl', { class: 'facts' }, facts.map(([label, value]) => el('div', { class: 'fact' }, [el('dt', { text: label }), el('dd', { text: value })])))]),
      ...(Array.isArray(detail.notes) ? riderNotesSection(rider.riderId, detail.notes, detail.canAddNote === true) : []),
      ...section('Reports about them', detail.reportsAgainst && detail.reportsAgainst.map((report) => reportRow(report, `From ${riderLabel(report.reporterId).name}`)), 'No reports about this rider.'),
      ...section('Reports they filed', detail.reportsFiled && detail.reportsFiled.map((report) => reportRow(report, `About ${riderLabel(report.reportedRiderId).name}`)), 'They haven’t reported anyone.'),
      ...section('Staff history', detail.actions && detail.actions.map(actionCard), 'No staff decisions about this rider.'),
      ...section('Signed-in devices', detail.devices && detail.devices.map((device) => el('li', { class: 'list-row' }, [
        person(device.deviceName || 'Unknown device', `Signed in ${new Date(device.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`, device.id, { link: false }),
        el('span', { class: 'trail' }, [timeEl(Date.parse(device.lastSeenAt))]),
      ])), 'Not signed in anywhere.'),
      ...section('Sign-in history', detail.securityEvents && detail.securityEvents.map((event) => el('li', { class: 'list-row' }, [
        person(SECURITY_EVENT_LABELS[event.event] || event.event, event.device, event.id, { link: false }),
        el('span', { class: 'trail' }, [SECURITY_EVENT_TONES[event.event] ? badge(event.event === 'password_reset' ? 'Reset' : 'Failed', SECURITY_EVENT_TONES[event.event]) : null, el('div', {}, [timeEl(event.createdAt)])]),
      ])), 'No sign-ins recorded yet.'),
    );
  }

  function downloadJson(data, filename) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const link = el('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  /** A short message at the top of the page after an action. */
  function flash(text, tone = 'success') {
    document.querySelector('.flash')?.remove();
    const node = el('div', { class: 'flash', role: 'status', dataset: { tone }, text });
    pageEl.prepend(node);
    setTimeout(() => node.remove(), 6000);
  }

  // ------------------------------------------------------------ Audit log

  function csvCell(value) {
    const text = String(value ?? '');
    // Leading = + - @ would run as a formula in spreadsheet apps.
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  }

  /** A button that opens a short list of actions. Items stay ordinary
   *  buttons (with their own names and handlers); the arrow keys move between
   *  them, Escape or a click elsewhere closes the list, and only one is open. */
  let dropdownSeq = 0;
  let closeOpenDropdown = null;
  document.addEventListener('click', (event) => { if (closeOpenDropdown && !event.target.closest?.('.dropdown.is-open')) closeOpenDropdown(); });
  // An open list follows its button when the page scrolls or resizes, and
  // closes only once the button has left the screen.
  let placeOpenDropdown = null;
  for (const type of ['resize', 'scroll']) window.addEventListener(type, (event) => {
    if (closeOpenDropdown && !event.target?.closest?.('.dropdown-menu')) placeOpenDropdown?.();
  }, { capture: true, passive: true });
  function dropdownMenu({ label, ariaLabel, iconOnly = false, items, className = '' }) {
    const shown = items.filter(Boolean);
    if (!shown.length) return null;
    const id = `dropdown${dropdownSeq += 1}`;
    const trigger = el('button', {
      type: 'button', class: iconOnly ? 'button menu-trigger menu-trigger-icon' : 'button menu-trigger',
      // A disclosure: the list holds ordinary buttons, not ARIA menu items.
      'aria-expanded': 'false', 'aria-controls': id, 'aria-label': ariaLabel,
    }, iconOnly ? [icon('more')] : [el('span', { text: label }), icon('chevron')]);
    const menu = el('div', { class: 'dropdown-menu', id, hidden: true }, shown);
    const wrap = el('div', { class: `dropdown ${className}`.trim() }, [trigger, menu]);
    const close = ({ focusTrigger = false } = {}) => {
      menu.hidden = true;
      wrap.classList.remove('is-open');
      trigger.setAttribute('aria-expanded', 'false');
      if (closeOpenDropdown === close) { closeOpenDropdown = null; placeOpenDropdown = null; }
      if (focusTrigger) trigger.focus();
    };
    // Placed against the window, so a scrolling table can't clip it; it
    // opens upwards when there isn't room below.
    const place = () => {
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight) { close(); return; }
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      const alignStart = wrap.closest('.rider-actions') !== null;
      const left = Math.min(Math.max(8, alignStart ? rect.left : rect.right - width), innerWidth - width - 8);
      const below = rect.bottom + 6;
      const top = below + height > innerHeight - 8 && rect.top - 6 - height > 8 ? rect.top - 6 - height : below;
      menu.style.left = `${Math.round(left)}px`;
      menu.style.top = `${Math.round(top)}px`;
    };
    const open = () => {
      closeOpenDropdown?.();
      menu.hidden = false;
      place();
      wrap.classList.add('is-open');
      trigger.setAttribute('aria-expanded', 'true');
      closeOpenDropdown = close;
      placeOpenDropdown = place;
      menu.querySelector('button:not([disabled]), a[href]')?.focus({ preventScroll: true });
    };
    trigger.addEventListener('click', () => (menu.hidden ? open() : close()));
    // An item's own handler runs first; then the list closes without taking
    // focus back, so a dialog the item opened keeps it.
    menu.addEventListener('click', (event) => { if (event.target.closest('button, a')) close(); });
    // Tabbing away closes the list, so it never stays open behind the focus.
    wrap.addEventListener('focusout', (event) => { if (!menu.hidden && event.relatedTarget && !wrap.contains(event.relatedTarget)) close(); });
    wrap.addEventListener('keydown', (event) => {
      if (menu.hidden) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close({ focusTrigger: true }); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const options = [...menu.querySelectorAll('button:not([disabled]), a[href]')];
      const index = options.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? (index + 1) % options.length : (index - 1 + options.length) % options.length;
      event.preventDefault();
      options[next]?.focus();
    });
    return wrap;
  }

  /** "Riders / Rex": where a detail page sits, with a link back to its list. */
  function crumbs(parentLabel, parentHash, current, linkClass) {
    return el('nav', { class: 'breadcrumbs', 'aria-label': 'Breadcrumb' }, [el('ol', {}, [
      el('li', {}, [el('a', { class: linkClass, href: parentHash, text: parentLabel })]),
      el('li', {}, [el('span', { 'aria-current': 'page', text: current })]),
    ])]);
  }

  /** Saves rows as a CSV file. Cells are guarded against spreadsheet formulas. */
  function downloadCsv(name, rows) {
    const blob = new Blob([rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = el('a', { href: URL.createObjectURL(blob), download: `rider-comms-${name}-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  const iso = (ms) => (Number.isFinite(Number(ms)) && ms ? new Date(Number(ms)).toISOString() : '');
  function csvExportButton(label, onExport, disabled = false) {
    const button = el('button', { type: 'button', class: 'button', disabled }, [icon('download'), el('span', { text: label })]);
    button.addEventListener('click', onExport);
    return button;
  }

  /** A table whose column headers sort the rows already loaded. Columns with
   *  a sort key get a header button; the current order is in aria-sort. */
  function sortableTable(columns, rows, renderRow, { initial = null, onSort = null } = {}) {
    const tbody = el('tbody');
    // An initial order (e.g. kept across "Load more") and a callback to remember it.
    let sortIndex = initial?.index ?? -1;
    let direction = initial?.direction ?? 1;
    const rank = (value) => (value === null || value === undefined || value === '' ? null : value);
    const compare = (a, b) => {
      const x = rank(a); const y = rank(b);
      if (x === y) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      return typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y, undefined, { sensitivity: 'base' }) : (x < y ? -1 : 1);
    };
    const headers = columns.map((column, index) => {
      const th = el('th', { class: column.className, scope: 'col' });
      if (!column.sort) {
        th.append(column.label ? column.label : el('span', { class: 'visually-hidden', text: column.hiddenLabel || '' }));
        return th;
      }
      const button = el('button', { type: 'button', class: 'sort-button' }, [column.label, el('span', { class: 'sort-icon', 'aria-hidden': 'true' })]);
      button.addEventListener('click', () => {
        direction = sortIndex === index ? -direction : (column.descendingFirst ? -1 : 1);
        sortIndex = index;
        onSort?.({ index, direction });
        draw();
      });
      th.append(button);
      return th;
    });
    function draw() {
      const sorted = sortIndex < 0 ? rows : [...rows].sort((a, b) => {
        const order = compare(columns[sortIndex].sort(a), columns[sortIndex].sort(b));
        // Empty values stay last whichever way the column is sorted.
        return rank(columns[sortIndex].sort(a)) === null || rank(columns[sortIndex].sort(b)) === null ? order : order * direction;
      });
      headers.forEach((th, i) => {
        if (i === sortIndex) th.setAttribute('aria-sort', direction > 0 ? 'ascending' : 'descending');
        else th.removeAttribute('aria-sort');
      });
      tbody.replaceChildren(...sorted.map(renderRow));
    }
    draw();
    return el('table', { class: 'table' }, [el('thead', {}, [el('tr', {}, headers)]), tbody]);
  }

  function downloadAuditCsv(actions) {
    const rows = [['When (UTC)', 'Action', 'Staff member', 'Staff rider ID', 'Rider', 'Rider ID', 'Report ID', 'Note']];
    for (const action of actions) {
      rows.push([
        new Date(action.createdAt).toISOString(), ACTION_LABELS[action.action] || action.action,
        riderLabel(action.moderatorId).name, action.moderatorId, riderLabel(action.targetRiderId).name, action.targetRiderId,
        action.reportId ?? '', action.note,
      ]);
    }
    const blob = new Blob([rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const link = el('a', { href: URL.createObjectURL(blob), download: `rider-comms-audit-${new Date().toISOString().slice(0, 10)}.csv` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }


  // ------------------------------------------------------------ Case desk
  // These are *internal* cases, not customer messages. Only the backend can
  // authorise a workstream, and all values are rendered with textContent.
  function permittedCaseKinds() {
    if (me?.role === 'admin') return ['support', 'appeal', 'privacy', 'incident'];
    if (me?.role === 'support') return ['support'];
    if (me?.role === 'moderator') return ['appeal'];
    return [];
  }

  // Cases and partner applications use the Hub's one pill: statuses and
  // priorities are dotted status badges, a kind is a plain category label.
  function caseBadge(value, labels, tone) {
    return badge(labels[value] || value, tone && tone !== 'neutral' ? tone : null);
  }
  function categoryBadge(value, labels) {
    return badge(labels[value] || value, null, true);
  }
  const caseStatusTone = (status) => (status === 'closed' || status === 'resolved' ? 'success' : status === 'waiting' ? 'warning' : null);
  const casePriorityTone = (priority) => (priority === 'urgent' ? 'danger' : priority === 'high' ? 'warning' : null);

  // Internal follow-up dates are staff targets, never legal deadlines or
  // customer reply SLAs. Only unresolved cases can be overdue.
  function overdueInternalFollowUp(item) {
    if (!item.dueAt || ['resolved', 'closed'].includes(item.status)) return false;
    const due = new Date(item.dueAt).getTime();
    return Number.isFinite(due) && due < Date.now();
  }

  function caseRecord(item) {
    const overdue = overdueInternalFollowUp(item);
    const title = el('a', {
      class: 'case-item-title', href: '#case/' + item.id, text: item.title,
    });
    const statusTone = caseStatusTone(item.status);
    const priorityTone = casePriorityTone(item.priority);
    return el('li', { class: 'case-item', dataset: { caseId: item.id, followUp: overdue ? 'overdue' : 'normal' } }, [
      el('div', { class: 'case-item-main' }, [
        el('div', { class: 'case-item-label', text: CASE_KIND_LABELS[item.kind] || item.kind }),
        title,
        el('div', { class: 'case-item-metadata' }, [
          el('span', { text: 'Case ' + item.id.slice(0, 8) }),
          el('span', { text: item.assignedTo ? 'Owner: ' + item.assignedTo : 'Unassigned' }),
          el('span', { text: 'Updated ' }),
          timeEl(item.updatedAt),
          item.dueAt ? el('span', { class: 'case-follow-up-target', text:
            'Internal follow-up ' + formatDateTime(item.dueAt) }) : null,
        ]),
      ]),
      el('div', { class: 'case-item-badges' }, [
        caseBadge(item.status, CASE_STATUS_LABELS, statusTone),
        // Normal is the default: a badge on every row only adds noise.
        item.priority === 'normal' ? null : caseBadge(item.priority, CASE_PRIORITY_LABELS, priorityTone),
        overdue ? caseBadge('overdue', { overdue: 'Internal target overdue' }, 'danger') : null,
      ]),
    ]);
  }

  function openNewCaseDialog(kinds) {
    const dialog = el('dialog', { class: 'dialog case-create-dialog', 'aria-labelledby': 'newCaseTitle' });
    const field = (label, child) => el('label', { class: 'case-field' }, [
      el('span', { text: label }), child,
    ]);
    const kind = el('select', { class: 'input', 'aria-label': 'Case category' },
      kinds.map((value) => el('option', { value, text: CASE_KIND_LABELS[value] })));
    const title = el('input', { type: 'text', class: 'input', 'aria-label': 'Case title',
      required: true, maxlength: 120, placeholder: 'Brief, actionable title' });
    const description = el('textarea', { class: 'input case-description', 'aria-label': 'Internal description',
      maxlength: 2000, rows: 4, placeholder: 'Context for other authorised staff. Do not paste passwords or private ride locations.' });
    const subject = el('input', { type: 'text', class: 'input', 'aria-label': 'Related rider ID',
      maxlength: 90, placeholder: 'Optional: rider_…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
    const priority = el('select', { class: 'input', 'aria-label': 'Case priority' },
      CASE_PRIORITIES.map((value) => el('option', { value, text: CASE_PRIORITY_LABELS[value] })));
    priority.value = 'normal';
    const feedback = el('p', { class: 'error-text', role: 'alert' });
    const create = el('button', { type: 'submit', class: 'button button-primary', text: 'Create internal case' });
    const cancel = el('button', { type: 'button', class: 'button', text: 'Cancel' });
    cancel.addEventListener('click', () => dialog.close());
    const form = el('form', { class: 'case-form', novalidate: true }, [
      el('h2', { id: 'newCaseTitle', class: 'card-title', text: 'New company case' }),
      el('p', { class: 'case-help', text: 'For internal tracking only. This does not notify the rider or initiate a legal or financial process.' }),
      field('Workstream', kind),
      field('Title', title),
      field('Internal description', description),
      field('Related rider (optional)', subject),
      field('Priority', priority),
      feedback,
      el('div', { class: 'actions', }, [cancel, create]),
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (title.value.trim().length < 3) { feedback.textContent = 'Enter a descriptive title (at least three characters).'; return; }
      create.disabled = true;
      feedback.textContent = '';
      try {
        const result = await api('POST', '/admin/cases', {
          kind: kind.value, title: title.value.trim(), description: description.value.trim(),
          priority: priority.value, subjectRiderId: subject.value.trim() || null,
        });
        dialog.close();
        if (view === 'cases') selectView('case/' + result.item.id);
        flash('Internal case created.');
      } catch (error) {
        feedback.textContent = actionErrorMessage(error);
        create.disabled = false;
      }
    });
    dialog.append(form);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    title.focus();
  }

  async function renderCases(generation) {
    const available = permittedCaseKinds();
    if (caseKind !== 'all' && !available.includes(caseKind)) caseKind = 'all';
    const params = new URLSearchParams({ kind: caseKind, status: caseStatus, owner: caseOwner, limit: '25' });
    const [result, workload, history] = await Promise.all([
      api('GET', '/admin/cases?' + params.toString()),
      api('GET', '/admin/cases/summary'),
      api('GET', '/admin/cases/activity?days=' + period).catch((error) => {
        if (error instanceof ApiError && [401, 403].includes(error.status)) throw error;
        return null;
      }),
    ]);
    if (!isCurrentRender(generation)) return;
    const create = el('button', { type: 'button', class: 'button button-primary', text: 'New case' });
    create.addEventListener('click', () => openNewCaseDialog(available));
    const caseFilter = (label, options, selected, onChange) => filterSelect(label, options, selected, onChange);
    const filters = filterBar([
      caseFilter('Workstream', [['all', 'All permitted'], ...available.map((kind) => [kind, CASE_KIND_LABELS[kind]])],
        caseKind, (next) => { caseKind = next; renderAndFocus('select[aria-label="Workstream"]'); }),
      caseFilter('Status', [['all', 'All statuses'], ...CASE_STATUSES.map((status) => [status, CASE_STATUS_LABELS[status]])],
        caseStatus, (next) => { caseStatus = next; renderAndFocus('select[aria-label="Status"]'); }),
      caseFilter('Ownership', [['all', 'All owners'], ['mine', 'Assigned to me'], ['unassigned', 'Unassigned']],
        caseOwner, (next) => { caseOwner = next; renderAndFocus('select[aria-label="Ownership"]'); }),
    ], { label: 'Filter cases' });
    const hasFilters = caseKind !== 'all' || caseStatus !== 'all' || caseOwner !== 'all';
    const clearFilters = !result.items.length && hasFilters
      ? el('button', { type: 'button', class: 'button', text: 'Clear filters' }) : null;
    clearFilters?.addEventListener('click', () => {
      caseKind = caseStatus = caseOwner = 'all';
      renderAndFocus('select[aria-label="Workstream"]');
    });
    const metric = (label, value, description) => el('div', { class: 'case-workload-metric' }, [
      el('div', { class: 'case-workload-label', text: label }),
      el('div', { class: 'case-workload-value', text: formatNumber(value) }),
      description ? el('div', { class: 'case-workload-description', text: description }) : null,
    ]);
    const counts = workload.totals;
    const workloadPanel = el('section', { class: 'case-workload', 'aria-label': 'Permitted case workload' }, [
      metric('Active', counts.active),
      metric('Assigned to you', counts.mine),
      metric('Without an owner', counts.unassigned),
      metric('Urgent', counts.urgent),
    ]);
    const caseActivity = el('details', { class: 'workspace-disclosure case-activity-report' }, [
      el('summary', { text: history
        ? `Case activity · last ${period} days · ${formatNumber(history.totals.created)} opened`
        : 'Case activity report unavailable' }),
      history ? el('div', { class: 'case-activity-body' }, [
        el('p', { class: 'case-help', text:
          'Complete counts from retained internal cases and events, across the workstreams your role may access. ' +
          'Handling times are medians for cases opened in this period; they are internal measures, not legal deadlines.' }),
        history.handling ? el('div', { class: 'case-activity-stats', 'aria-label': 'Handling times' }, [
          el('span', { text: 'First action ' + caseDuration(history.handling.medianFirstActionMs) +
            ` (${formatNumber(history.handling.acted)} of ${formatNumber(history.handling.opened)})` }),
          el('span', { text: 'Resolved ' + caseDuration(history.handling.medianResolveMs) +
            ` (${formatNumber(history.handling.resolved)} of ${formatNumber(history.handling.opened)})` }),
        ]) : null,
        el('div', { class: 'case-activity-stats' }, [
          el('span', { text: 'Opened ' + formatNumber(history.totals.created) }),
          el('span', { text: 'Resolved/closed changes ' + formatNumber(history.totals.resolvedTransitions) }),
          el('span', { text: 'Internal notes ' + formatNumber(history.totals.internalNotes) }),
          el('span', { text: 'Owner changes ' + formatNumber(history.totals.assignmentChanges) }),
          el('span', { text: 'Overdue internal targets ' + formatNumber(history.totals.overdueTargets) }),
        ]),
      ]) : el('p', { class: 'case-help', text:
        'Historical case reporting could not be loaded. The case queue and its real-time workload remain available.' }),
    ]);
    const list = el('ul', { class: 'case-list', 'aria-label': 'Internal work cases' },
      result.items.map(caseRecord));
    const loadedCases = [...result.items];
    const note = el('p', { class: 'case-page-note' });
    const updatePageNote = () => {
      const recentCases = loadedCases.filter((item) => inReportingWindow(item.updatedAt)).length;
      note.hidden = !loadedCases.length;
      note.textContent = `${shownShare(recentCases, loadedCases.length, ['case', 'cases'], `${recentCases === 1 && loadedCases.length === 1 ? 'was' : 'were'} updated in the last ${period} days`)} Most recently updated first.`;
    };
    updatePageNote();
    const more = el('button', { type: 'button', class: 'button', text: 'Load older cases' });
    more.hidden = !result.hasMore;
    let cursor = result.nextCursor;
    more.addEventListener('click', async () => {
      if (!cursor) return;
      more.disabled = true;
      try {
        const next = new URLSearchParams({ kind: caseKind, status: caseStatus, owner: caseOwner, limit: '25', before: cursor });
        const page = await api('GET', '/admin/cases?' + next.toString());
        if (!isCurrentRender(generation)) return;
        list.append(...page.items.map(caseRecord));
        loadedCases.push(...page.items);
        updatePageNote();
        cursor = page.nextCursor;
        more.hidden = !page.hasMore;
      } catch (error) {
        flash(actionErrorMessage(error), 'warning');
      } finally { more.disabled = false; }
    });
    pageEl.replaceChildren(
      pageHeader('Case desk', null, [csvExportButton('Export CSV', () => downloadCsv('cases', [
        ['Case ID', 'Workstream', 'Title', 'Status', 'Priority', 'Owner', 'Created (UTC)', 'Updated (UTC)'],
        ...loadedCases.map((item) => [item.id, CASE_KIND_LABELS[item.kind] || item.kind, item.title, CASE_STATUS_LABELS[item.status] || item.status,
          CASE_PRIORITY_LABELS[item.priority] || item.priority, item.assignedTo ? riderLabel(item.assignedTo).name : 'Unassigned', iso(item.createdAt), iso(item.updatedAt)]),
      ]), loadedCases.length === 0), create]),
      el('section', { class: 'case-workspace' }, [
        workloadPanel,
        caseActivity,
        filters,
        result.items.length ? list : el('div', { class: 'card case-empty' }, [
          hasFilters
            ? emptyState('inbox', 'No cases match these filters', 'Clear the filters to see cases in all workstreams you can access.')
            : emptyState('inbox', 'No cases in this view', 'No cases have been opened in workstreams you can access.'),
          clearFilters ? el('div', { class: 'retry-action' }, [clearFilters]) : null,
        ]),
        more, note,
      ]),
    );
  }

  const SUPPORT_REPLY_ACTIVITY = {
    prepared_not_sent: ['Prepared, not sent', 'neutral', 'The reply was reviewed and prepared. No email was sent.'],
    claimed: ['Send status pending', 'warning', 'An attempt was recorded, but the email service has not confirmed acceptance.'],
    not_attempted: ['Not attempted', 'neutral', 'The request stopped before contacting the email service.'],
    provider_accepted: ['Accepted by email service', 'accent', 'The email service accepted the reply. Delivery is not confirmed.'],
    provider_refused: ['Rejected by email service', 'danger', 'The email service refused this reply.'],
    unknown: ['Send status unknown', 'warning', 'The result couldn’t be confirmed. Check the existing attempt before doing anything else.'],
  };

  function supportReplyActivity(item, generation) {
    if (item.kind !== 'support' || !item.subjectRiderId || !['admin', 'support'].includes(me?.role) ||
      (item.assignedTo && item.assignedTo !== session.riderId)) return null;
    const host = el('div', { hidden: true });
    // Load independently so a missing endpoint on an older deployment or a
    // temporarily unavailable history never blocks the existing Case Desk.
    void api('GET', '/admin/cases/' + encodeURIComponent(item.id) + '/reply-status').then((payload) => {
      if (!isCurrentRender(generation) || !Array.isArray(payload.items)) return;
      const rows = payload.items.slice(0, 20).flatMap((entry) => {
        if (!entry || !Object.hasOwn(SUPPORT_REPLY_ACTIVITY, entry.state)) return [];
        const [label, tone, description] = SUPPORT_REPLY_ACTIVITY[entry.state];
        const stamp = entry.finishedAt ?? entry.preparedAt;
        return [el('li', { class: 'case-event' }, [
          el('div', { class: 'case-event-meta' }, [
            badge(label, tone),
            Number.isFinite(stamp) && stamp > 0 ? timeEl(stamp) : null,
          ]),
          el('p', { class: 'case-event-note', text: description }),
        ])];
      });
      if (!rows.length) return;
      host.replaceWith(el('details', { class: 'card workspace-disclosure' }, [
        el('summary', { text: 'Rider reply activity' }),
        el('p', { class: 'case-help', text: 'Latest reply records for this case. This list does not confirm delivery.' }),
        el('ol', { class: 'case-timeline', 'aria-label': 'Rider reply records' }, rows),
      ]));
    }).catch(() => {
      // A missing, unauthorised or unavailable history isn't evidence of a send.
    });
    return host;
  }

  function privateCaseFollowUps(item, generation, available) {
    // Only the authorized case response can advertise this control.
    if (available !== true || item.kind !== 'support' || !item.subjectRiderId ||
      !['admin', 'support'].includes(me?.role) || (item.assignedTo && item.assignedTo !== session.riderId)) return null;
    const body = el('div');
    const panel = el('details', { class: 'card workspace-disclosure' }, [
      el('summary', { text: 'Rider follow-ups' }),
      el('p', { class: 'case-help', text: 'Private messages the rider added to this case. They are separate from staff notes.' }),
      body,
    ]);
    let active = null;
    const reset = () => {
      active?.abort();
      active = null;
      body.replaceChildren();
    };
    resetPrivateCaseFollowUps = () => { reset(); panel.open = false; };
    const present = () => panel.open && panel.isConnected && isCurrentRender(generation);
    async function load() {
      reset();
      if (!present()) return;
      const controller = new AbortController();
      active = controller;
      const showing = () => active === controller && !controller.signal.aborted && present();
      body.replaceChildren(el('p', { class: 'case-help', role: 'status', text: 'Loading rider follow-ups…' }));
      try {
        // Avoid the shared-read cache and automatic prompts on a closed case.
        const payload = await request('GET', '/admin/cases/' + encodeURIComponent(item.id) + '/rider-follow-ups',
          undefined, controller.signal);
        if (!showing()) return;
        if (!Array.isArray(payload.items) || payload.items.length > 20 || payload.items.some((entry) =>
          !entry || typeof entry.message !== 'string' || !entry.message.trim() || entry.message.length > 1600 ||
          !Number.isSafeInteger(entry.createdAt) || entry.createdAt <= 0 || entry.createdAt > 8_640_000_000_000_000)) {
          throw new Error('Invalid follow-ups');
        }
        const rows = payload.items.map(({ message, createdAt }) => el('li', { class: 'case-event' }, [
          el('div', { class: 'case-event-meta' }, [timeEl(createdAt)]),
          el('p', { class: 'case-body-text', text: message }),
        ]));
        body.replaceChildren(rows.length
          ? el('ol', { class: 'case-timeline', 'aria-label': 'Rider follow-up messages' }, rows)
          : el('p', { class: 'case-help', role: 'status', text: 'No rider follow-ups yet.' }));
      } catch (error) {
        if (!showing()) return;
        if (error instanceof ApiError && error.code === 'reauth_required') {
          const verify = el('button', { class: 'button', type: 'button', text: 'Confirm password' });
          verify.addEventListener('click', async () => {
            verify.disabled = true;
            const verified = await confirmPassword(controller.signal, true);
            if (!showing()) return;
            if (verified) void load();
            else verify.disabled = false;
          });
          body.replaceChildren(el('p', { class: 'case-help', role: 'status',
            text: 'Confirm your password to read these private messages.' }), verify);
        } else if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          body.replaceChildren(el('p', { class: 'case-help', role: 'status', text: 'Rider follow-ups are unavailable for this case.' }));
        } else {
          const retry = el('button', { class: 'button', type: 'button', text: 'Retry' });
          retry.addEventListener('click', () => void load());
          body.replaceChildren(el('p', { class: 'case-help', role: 'status', text: 'Rider follow-ups could not be loaded.' }), retry);
        }
      }
    }
    panel.addEventListener('toggle', () => { if (panel.open) void load(); else reset(); });
    return panel;
  }

  function privateCaseSharing(item, generation, mode) {
    if (!['unshared', 'shared', 'withdrawn'].includes(mode) || item.kind !== 'support' ||
      !item.subjectRiderId || !['admin', 'support'].includes(me?.role) ||
      (item.assignedTo && item.assignedTo !== session.riderId)) return null;
    const shared = mode === 'shared';
    const instructions = mode === 'withdrawn' ? 'Private access has been withdrawn for this case.'
      : shared ? 'Private replies are available to the linked rider. Internal notes are never shared.'
        : 'Enable private replies for the linked verified rider. This does not send a notice or share staff notes.';
    const help = el('p', { class: 'case-help', text: instructions });
    const output = el('p', { class: 'case-help', role: 'status' });
    const text = shared ? 'Withdraw private case access' : 'Enable private case replies';
    const button = ((!shared && ['closed', 'resolved'].includes(item.status)) || mode === 'withdrawn') ? null
      : el('button', { type: 'button', class: 'button', text });
    button?.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      const agrees = await confirmAction({ title: text + '?',
        description: shared ? 'The rider will lose access to this private thread.' : instructions,
        confirmLabel: text });
      if (!isCurrentRender(generation)) return;
      if (!agrees) { button.disabled = false; return; }
      try {
        const command = shared ? 'rider-withdraw' : 'rider-share';
        const result = await api('POST', '/admin/cases/' + encodeURIComponent(item.id) + '/' + command,
          { expectedVersion: item.version, confirmed: true });
        if (!isCurrentRender(generation)) return;
        if (result.state !== (shared ? 'withdrawn' : 'shared')) throw new Error('Unexpected sharing outcome');
        await render();
      } catch {
        if (isCurrentRender(generation)) {
          output.textContent = 'Couldn’t confirm the access change. Reopen the case to check its status.';
        }
      }
    });
    return el('section', { class: 'card workspace-disclosure', 'aria-label': 'Private case access' }, [
      el('h2', { class: 'card-title', text: 'Private case access' }), help, button, output,
    ]);
  }

  function supportReplyPreview(item, generation) {
    if (item.kind !== 'support' || !['admin', 'support'].includes(me?.role) ||
      ['closed', 'resolved'].includes(item.status) ||
      (item.assignedTo && item.assignedTo !== session.riderId)) return null;
    if (!item.subjectRiderId) return el('p', { class: 'case-help',
      text: 'Reply preview requires a verified rider account. A contact-form address alone does not verify identity.' });

    const draft = el('textarea', { class: 'input case-description', rows: 4, maxlength: 1600, required: true, autocomplete: 'off' });
    const previewButton = el('button', { type: 'submit', class: 'button', text: 'Preview reply' });
    const feedback = el('p', { class: 'case-help', role: 'status' });
    const preview = el('div', { hidden: true });
    let busy = false;
    let revision = 0;
    draft.addEventListener('input', () => {
      revision++;
      preview.hidden = true;
      preview.replaceChildren();
      feedback.textContent = '';
    });
    const form = el('form', { class: 'case-field' }, [
      el('label', { class: 'case-field' }, [el('span', { text: 'Message to the rider' }), draft]),
      el('p', { class: 'case-help', text: 'Write only what the rider should see. Internal notes are not included. This preview does not save or send an email.' }),
      previewButton, feedback, preview,
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      const message = draft.value.trim();
      if (!message) { feedback.textContent = 'Enter a message to preview.'; return; }
      const submitted = revision;
      busy = true;
      previewButton.disabled = true;
      preview.hidden = true;
      preview.replaceChildren();
      feedback.textContent = 'Checking the case and rider…';
      try {
        const payload = await api('POST', '/admin/cases/' + encodeURIComponent(item.id) + '/reply-preview',
          { expectedVersion: item.version, message });
        if (!isCurrentRender(generation) || submitted !== revision) return;
        if (payload.delivery !== 'preview_only' || typeof payload.subject !== 'string' || typeof payload.message !== 'string') {
          throw new Error('Invalid preview');
        }
        preview.replaceChildren(el('strong', { text: payload.subject }),
          el('p', { class: 'case-body-text', text: payload.message }));
        if (payload.publishAvailable === true && typeof payload.reviewToken === 'string') {
          const publish = el('button', { type: 'button', class: 'button', text: 'Publish private reply' });
          publish.addEventListener('click', async () => {
            if (publish.disabled) return;
            publish.disabled = true;
            const agreed = await confirmAction({ title: 'Publish private reply?',
              description: 'Only the verified rider can see the reply after signing in. Their email notice will not contain the message.',
              confirmLabel: 'Publish private reply' });
            if (!isCurrentRender(generation) || revision !== submitted) return;
            if (!agreed) { publish.disabled = false; return; }
            try {
              const result = await api('POST', '/admin/cases/' + encodeURIComponent(item.id) + '/reply-publish', {
                expectedVersion: item.version, message: payload.message, reviewToken: payload.reviewToken, confirmed: true,
              });
              if (!isCurrentRender(generation) || revision !== submitted) return;
              if (result.state === 'already_published') {
                feedback.textContent = 'This reply is already published. No new notice was sent.';
              } else if (result.state === 'published') {
                feedback.textContent = result.notice === 'accepted'
                  ? 'Private reply published. The email provider accepted the notice.'
                  : 'Private reply published. Email delivery was not confirmed. Do not resend this reply.';
              } else {
                throw new Error('Invalid publication outcome');
              }
            } catch {
              if (isCurrentRender(generation) && revision === submitted) {
                feedback.textContent = 'Publication outcome could not be confirmed. Check the case before attempting another reply.';
              }
            }
          });
          preview.append(publish);
        } else if (payload.localConfirmationAvailable === true && typeof payload.reviewToken === 'string') {
          const confirm = el('button', { type: 'button', class: 'button', text: 'Confirm test reply' });
          confirm.addEventListener('click', async () => {
            if (confirm.disabled) return;
            confirm.disabled = true;
            const agreed = await confirmAction({ title: 'Confirm test reply',
              description: 'This rehearsal records an outcome from a test service. It does not send email to the rider.',
              confirmLabel: 'Run test confirmation' });
            if (!isCurrentRender(generation) || revision !== submitted) return;
            if (!agreed) { confirm.disabled = false; return; }
            try {
              const result = await api('POST', '/admin/cases/' + encodeURIComponent(item.id) + '/reply-confirm-test', {
                expectedVersion: item.version, message: payload.message, reviewToken: payload.reviewToken, confirmed: true,
              });
              if (!isCurrentRender(generation) || revision !== submitted) return;
              if (result.testOnly !== true || !Object.hasOwn(SUPPORT_REPLY_ACTIVITY, result.state)) throw new Error('Invalid test outcome');
              feedback.textContent = 'Test outcome (simulated): ' + SUPPORT_REPLY_ACTIVITY[result.state][0] + '. No email was sent.';
            } catch {
              if (isCurrentRender(generation) && revision === submitted) {
                feedback.textContent = 'Test outcome unavailable. No live email was sent.';
              }
            }
          });
          preview.append(confirm);
        }
        preview.hidden = false;
        feedback.textContent = 'Preview ready. No email was sent.';
      } catch (error) {
        if (!isCurrentRender(generation) || submitted !== revision) return;
        feedback.textContent = error instanceof ApiError && error.code === 'reply_preview_unavailable'
          ? 'This case has no eligible verified rider recipient, or is no longer assigned to you.'
          : error instanceof ApiError && error.code === 'stale_case'
            ? 'This case has changed. Reopen it before previewing a reply.'
            : 'Couldn’t preview the reply. Your draft is still here.';
      } finally {
        busy = false;
        previewButton.disabled = false;
      }
    });
    return el('details', { class: 'card workspace-disclosure' }, [
      el('summary', { text: 'Rider reply preview' }), form,
    ]);
  }

  async function renderCaseDetail(generation) {
    if (!detailCaseId) return;
    let payload;
    try { payload = await api('GET', '/admin/cases/' + encodeURIComponent(detailCaseId)); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404 && isCurrentRender(generation)) {
        const back = el('a', { class: 'button', href: '#cases', text: 'Back to case desk' });
        pageEl.replaceChildren(pageHeader('Case unavailable', 'No case was found in your authorised workstreams.'),
          el('div', { class: 'card case-empty' }, [emptyState('lock', 'Case not available', 'It may have been removed or may belong to another staff team.'), back]));
        return;
      }
      throw error;
    }
    if (!isCurrentRender(generation)) return;
    const { item, events, decisionAppeal } = payload;
    // Staff and riders show by name, falling back to their ID.
    const staffList = me?.role === 'admin'
      ? await api('GET', '/admin/staff').then((response) => (Array.isArray(response.staff) ? response.staff : [])).catch(() => null)
      : null;
    await loadNames([item.assignedTo, item.subjectRiderId, ...events.map((event) => event.actorId)].filter((id) => id && id !== 'system'));
    if (!isCurrentRender(generation)) return;
    const nameOf = (riderId) => riderLabel(riderId).name;
    const back = crumbs('Case desk', '#cases', item.title, 'case-back');
    const { field: noteField, input: note } = auditNote({ className: 'input case-description', rows: 4, maxlength: 2000,
      hint: 'Every update to this case is recorded with a short internal note.' });
    const message = el('p', { class: 'error-text', role: 'alert' });
    const status = el('select', { class: 'input', 'aria-label': 'Case status' },
      CASE_STATUSES.map((v) => el('option', { value: v, text: CASE_STATUS_LABELS[v] })));
    status.value = item.status;
    const priority = el('select', { class: 'input', 'aria-label': 'Case priority' },
      CASE_PRIORITIES.map((v) => el('option', { value: v, text: CASE_PRIORITY_LABELS[v] })));
    priority.value = item.priority;
    const isMine = item.assignedTo === session.riderId;
    const canClaim = me?.role === 'admin' || item.assignedTo === null || isMine;
    const updateStatus = el('button', { type: 'button', class: 'button', text: 'Update status' });
    const updatePriority = el('button', { type: 'button', class: 'button', text: 'Update priority' });
    const assign = el('button', { type: 'button', class: 'button', text: isMine ? 'Release ownership' : 'Take ownership',
      disabled: !canClaim });
    const addNote = el('button', { type: 'button', class: 'button button-primary', text: 'Add internal note' });
    const canTarget = (me?.role === 'admin' || item.assignedTo === null || isMine)
      && !['resolved', 'closed'].includes(item.status);
    const targetInput = el('input', { class: 'input', type: 'datetime-local',
      'aria-label': 'Internal follow-up target' });
    if (item.dueAt != null) {
      // The API may return an epoch timestamp or ISO 8601 string.
      // Subtract from the parsed epoch, never directly from the raw value:
      // ISO strings coerced to numbers are NaN and would crash Case Details.
      const instant = new Date(item.dueAt);
      const timestamp = instant.getTime();
      if (Number.isFinite(timestamp)) {
        const timezoneOffset = instant.getTimezoneOffset() * 60_000;
        targetInput.value = new Date(timestamp - timezoneOffset).toISOString().slice(0, 16);
      }
    }
    targetInput.disabled = !canTarget;
    const setTarget = el('button', { type: 'button', class: 'button',
      text: 'Set follow-up target', disabled: !canTarget });
    const clearTarget = el('button', { type: 'button', class: 'button',
      text: 'Clear follow-up target', disabled: !canTarget || item.dueAt === null });
    const actionButtons = [updateStatus, updatePriority, assign, addNote, setTarget, clearTarget];
    const commit = async (path, data) => {
      if (!note.value.trim()) { message.textContent = 'Enter a reason or internal note before making a change.'; note.focus(); return; }
      for (const button of actionButtons) button.disabled = true;
      message.textContent = '';
      try {
        await api('POST', '/admin/cases/' + encodeURIComponent(item.id) + '/' + path,
          { ...data, note: note.value.trim(), expectedVersion: item.version });
        flash('Case updated and recorded in the activity log.');
        await render();
      } catch (error) {
        message.textContent = error instanceof ApiError && error.code === 'stale_case'
          ? 'This case changed since you opened it. Reload to view the newest version before retrying.'
          : actionErrorMessage(error);
        for (const button of actionButtons) button.disabled = false;
        assign.disabled = !canClaim;
        setTarget.disabled = !canTarget;
        clearTarget.disabled = !canTarget || item.dueAt === null;
      }
    };
    setTarget.addEventListener('click', () => {
      const timestamp = Date.parse(targetInput.value);
      if (!Number.isSafeInteger(timestamp) || timestamp < Date.now() + 60_000 ||
        timestamp > Date.now() + 90 * 86_400_000) {
        message.textContent = 'Choose a follow-up within the next 90 days, at least one minute from now.';
        targetInput.focus();
        return;
      }
      void commit('target', { dueAt: timestamp });
    });
    clearTarget.addEventListener('click', () => void commit('target', { dueAt: null }));
    updateStatus.addEventListener('click', () => void commit('status', { status: status.value }));
    updatePriority.addEventListener('click', () => void commit('priority', { priority: priority.value }));
    assign.addEventListener('click', () => void commit('assign', { assigneeId: isMine ? null : session.riderId }));
    addNote.addEventListener('click', () => void commit('notes', {}));
    let reviewActions = null;
    if (decisionAppeal) {
      const publicMessage = el('textarea', { class: 'note', rows: 3, maxlength: 750, 'aria-label': 'Appeal outcome message to the rider' });
      const end = el('input', { type: 'datetime-local', class: 'input', 'aria-label': 'New suspension end' });
      const allowedOutcome = decisionAppeal.kind === 'account_suspended'
        ? ['upheld', 'reversed', 'partly_reversed'] : ['upheld', 'reversed'];
      const outcome = el('select', { class: 'input', 'aria-label': 'Appeal outcome' }, [
        el('option', { value: '', text: 'Choose an outcome' }),
        ...allowedOutcome.map((value) => el('option', { value, text: ({
          upheld: 'Uphold the decision', reversed: 'Reverse the decision', partly_reversed: 'Shorten the suspension',
        })[value] })),
      ]);
      const endField = el('label', { class: 'field-label', hidden: true }, ['New suspension end', end]);
      outcome.addEventListener('change', () => { endField.hidden = outcome.value !== 'partly_reversed'; });
      const apply = el('button', { type: 'button', class: 'button button-primary', text: 'Record appeal outcome' });
      actionButtons.push(apply);
      apply.addEventListener('click', () => {
        const requiresEnd = outcome.value === 'partly_reversed';
        const shortenedUntil = Date.parse(end.value);
        if (!outcome.value || !publicMessage.value.trim() || (requiresEnd && !(shortenedUntil > Date.now()))) {
          message.textContent = 'Choose the outcome, write the rider’s message, and set a new end if shortening the suspension.';
          return;
        }
        void commit('decision', { outcome: outcome.value, riderMessage: publicMessage.value.trim(),
          ...(requiresEnd ? { shortenedUntil } : {}) });
      });
      reviewActions = el('fieldset', { class: 'card' }, [
        el('legend', { text: 'Rider appeal decision' }),
        decisionAppeal.outcome ? el('p', { class: 'case-help', text: 'This appeal already has a recorded outcome.' }) :
          decisionAppeal.independentReviewerNeeded ? el('p', { class: 'case-help', text: 'You made the original decision. Ask another moderator or administrator to review this appeal.' }) :
            el('div', {}, [
              el('label', { class: 'field-label' }, ['Outcome', outcome]),
              endField,
              el('label', { class: 'field-label' }, ['What the rider sees', publicMessage]),
              apply,
            ]),
      ]);
      for (const option of status.options) {
        if (['resolved', 'closed'].includes(option.value)) option.disabled = true;
      }
    }
    const controls = el('section', { class: 'card case-controls', 'aria-label': 'Case actions' }, [
      el('h2', { class: 'card-title', text: 'Manage case' }),
      el('p', { class: 'case-help', text: decisionAppeal
        ? 'The audit note stays internal. Only the appeal outcome message is shared with the rider.'
        : 'Every change requires an internal note and a recent password re-check. No message is sent to the rider.' }),
      el('div', { class: 'case-control-grid' }, [
        el('label', { class: 'case-field' }, [el('span', { text: 'Status' }), status, updateStatus]),
        el('label', { class: 'case-field' }, [el('span', { text: 'Priority' }), priority, updatePriority]),
      ]),
      el('div', { class: 'case-owner-action' }, [assign]),
      noteField,
      addNote,
      reviewActions,
      el('details', { class: 'case-follow-up workspace-disclosure' }, [
        el('summary', { text: item.dueAt
          ? 'Internal follow-up · ' + formatDateTime(item.dueAt)
          : 'Internal follow-up · not set' }),
        el('p', { class: 'case-help', text:
          'Optional internal work target only. Not a legal deadline, promised response SLA or automated escalation. An update requires the note above.' }),
        el('label', { class: 'case-field' }, [el('span', { text: 'Follow-up date and time' }), targetInput]),
        el('div', { class: 'actions' }, [setTarget, clearTarget]),
      ]),
      message,
    ]);
    if (me?.role === 'admin') {
      // Choose from the staff list; the server still checks the person may
      // work this kind of case. Without the list, a rider ID can be typed.
      const members = (staffList ?? []).filter((member) => typeof member.riderId === 'string' && member.riderId !== item.assignedTo);
      const assignee = staffList
        ? el('select', { class: 'input select', 'aria-label': 'Assign to staff member' }, [
          el('option', { value: '', text: 'Choose a staff member', selected: true }),
          ...members.map((member) => el('option', { value: member.riderId,
            text: `${member.displayName || member.handle || member.riderId} · ${ROLE_LABELS[member.role] ?? member.role}` })),
        ])
        : el('input', { class: 'input', 'aria-label': 'Assign to staff rider ID', maxlength: 90, placeholder: 'rider_…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off' });
      const transfer = el('button', { type: 'button', class: 'button', text: 'Assign', disabled: Boolean(staffList) });
      if (staffList) assignee.addEventListener('change', () => { transfer.disabled = !assignee.value; });
      actionButtons.push(transfer);
      transfer.addEventListener('click', () => void commit('assign', { assigneeId: assignee.value.trim() }));
      controls.append(el('div', { class: 'case-admin-assign' }, [
        el('label', { class: 'case-field' }, [el('span', { text: 'Reassign to' }), assignee, transfer]),
      ]));
    }
    const meta = el('div', { class: 'case-detail-meta' }, [
      categoryBadge(item.kind, CASE_KIND_LABELS),
      caseBadge(item.status, CASE_STATUS_LABELS, caseStatusTone(item.status)),
      caseBadge(item.priority, CASE_PRIORITY_LABELS, casePriorityTone(item.priority)),
      el('span', { text: item.assignedTo ? 'Assigned to ' + nameOf(item.assignedTo) : 'Unassigned' }),
      el('span', { text: 'Version ' + item.version }),
      item.dueAt ? el('span', { class: overdueInternalFollowUp(item) ? 'case-detail-overdue-target' : '',
        text: (overdueInternalFollowUp(item) ? 'Internal target overdue · ' : 'Internal target · ') +
          formatDateTime(item.dueAt) }) : null,
    ]);
    const trail = el('ol', { class: 'case-timeline', 'aria-label': 'Case activity history' },
      events.map((event) => el('li', { class: 'case-event' }, [
        el('div', { class: 'case-event-meta' }, [
          el('strong', { text: event.event }),
          el('span', { text: 'by ' + (event.actorId === 'system' ? 'system' : nameOf(event.actorId)) }),
          timeEl(event.createdAt),
        ]),
        el('p', { class: 'case-event-note', text: event.note }),
        event.fromValue !== null || event.toValue !== null
          ? el('p', { class: 'case-event-change', text: (event.fromValue || '—') + ' → ' + (event.toValue || '—') })
          : null,
      ])));
    pageEl.replaceChildren(
      back,
      pageHeader(item.title, 'Internal ' + CASE_KIND_LABELS[item.kind].toLowerCase() + ' · Case ' + item.id.slice(0, 8)),
      meta,
      el('div', { class: 'case-detail-layout' }, [
        el('div', { class: 'case-detail-primary' }, [
          el('section', { class: 'card case-description-card' }, [
            el('h2', { class: 'card-title', text: 'Case brief' }),
            el('p', { class: 'case-body-text', text: item.description || 'No additional description.' }),
            item.subjectRiderId ? el('p', { class: 'case-help' }, [
              'Related rider: ',
              el('a', { href: '#rider/' + encodeURIComponent(item.subjectRiderId), text: nameOf(item.subjectRiderId) }),
            ]) : null,
          ]),
          privateCaseSharing(item, generation, payload.privateSharingStatus),
          privateCaseFollowUps(item, generation, payload.privateFollowUpAvailable === true || payload.localFixtureFollowUpReaderAvailable === true),
          supportReplyPreview(item, generation),
          supportReplyActivity(item, generation),
          el('section', { class: 'card case-history' }, [
            el('h2', { class: 'card-title', text: 'Activity history' }),
            el('p', { class: 'case-help', text: 'Time-ordered staff changes. The latest 200 events are returned; earlier events remain in the database.' }),
            events.length ? trail : el('p', { class: 'case-empty-history', text: 'No staff changes yet. Updates, notes and ownership changes appear here.' }),
          ]),
        ]),
        controls,
      ]),
    );
  }

  // ------------------------------------------------------------ Partners
  // Seller and advertiser onboarding. Businesses apply on the public form
  // (../partners/); staff review, tick the checklist and decide, always with
  // a note. No payments, payouts or ad spend are handled here.
  const PARTNER_KIND_LABELS = { seller: 'Seller', advertiser: 'Advertiser' };
  const PARTNER_STATUS_LABELS = { submitted: 'New', in_review: 'In review', info_requested: 'Info requested', approved: 'Approved', rejected: 'Rejected' };
  const PARTNER_STATUS_TONES = { submitted: 'neutral', in_review: 'neutral', info_requested: 'warning', approved: 'success', rejected: 'danger' };
  const PARTNER_CHECK_LABELS = [
    ['identity', 'Contact identity confirmed'],
    ['business', 'Business is registered and trading'],
    ['website', 'Website or shop checked'],
    ['policies', 'Agrees to the seller and advertising policies'],
  ];
  // Decisions offered from each state; mirrors backend/src/partnerStore.ts.
  const PARTNER_NEXT = {
    submitted: [['in_review', 'Start review'], ['info_requested', 'Ask for more information'], ['rejected', 'Reject']],
    in_review: [['approved', 'Approve'], ['info_requested', 'Ask for more information'], ['rejected', 'Reject']],
    info_requested: [['in_review', 'Resume review'], ['rejected', 'Reject']],
    approved: [],
    rejected: [['in_review', 'Reopen review']],
  };

  function partnerRecord(item) {
    return el('li', { class: 'case-item', dataset: { partnerId: item.id } }, [
      el('div', { class: 'case-item-main' }, [
        el('div', { class: 'case-item-label', text: PARTNER_KIND_LABELS[item.kind] + ' · ' + item.category }),
        el('a', { class: 'case-item-title', href: '#partner/' + item.id, text: item.businessName }),
        el('div', { class: 'case-item-metadata' }, [
          el('span', { text: item.reference }),
          el('span', { text: item.country }),
          el('span', { text: item.assignedTo ? 'Owner: ' + item.assignedTo : 'Unassigned' }),
          el('span', { text: 'Updated ' }),
          timeEl(item.updatedAt),
        ]),
      ]),
      el('div', { class: 'case-item-badges' }, [caseBadge(item.status, PARTNER_STATUS_LABELS, PARTNER_STATUS_TONES[item.status])]),
    ]);
  }

  async function renderPartners(generation) {
    const params = new URLSearchParams({ status: partnerStatus, kind: partnerKind, limit: '50' });
    const [{ items }, summary] = await Promise.all([
      api('GET', '/admin/partners?' + params.toString()),
      api('GET', '/admin/partners/summary'),
    ]);
    if (!isCurrentRender(generation)) return;
    const partnerFormUrl = typeof BRANDED_STAFF_ONLY !== 'undefined' && BRANDED_STAFF_ONLY
      ? 'https://btslabs.co.uk/partners/' : '../partners/';
    const formLink = el('a', { class: 'button', href: partnerFormUrl, target: '_blank', rel: 'noopener', text: 'Open application form' });
    const filter = (label, options, selected, onChange) => filterSelect(label, options, selected, (next) => { onChange(next); void render(); });
    const tile = (label, value, description) => el('div', { class: 'case-workload-metric' }, [
      el('div', { class: 'case-workload-label', text: label }),
      el('div', { class: 'case-workload-value', text: formatNumber(value) }),
      description ? el('div', { class: 'case-workload-description', text: description }) : null,
    ]);
    pageEl.replaceChildren(
      pageHeader('Partners', null, [csvExportButton('Export CSV', () => downloadCsv('partners', [
        ['Reference', 'Business', 'Type', 'Category', 'Country', 'Status', 'Owner', 'Updated (UTC)'],
        ...items.map((item) => [item.reference, item.businessName, PARTNER_KIND_LABELS[item.kind] || item.kind, item.category, item.country,
          PARTNER_STATUS_LABELS[item.status] || item.status, item.assignedTo ?? 'Unassigned', iso(item.updatedAt)]),
      ]), items.length === 0), formLink]),
      el('section', { class: 'case-workload', 'aria-label': 'Partner applications' }, [
        tile('Awaiting review', summary.awaitingReview),
        tile('Info requested', summary.infoRequested),
        tile('Approved sellers', summary.approvedSellers),
        tile('Approved advertisers', summary.approvedAdvertisers),
      ]),
      filterBar([
        filter('Status', [['open', 'Needs a decision'], ['all', 'All'], ...Object.entries(PARTNER_STATUS_LABELS)], partnerStatus, (v) => { partnerStatus = v; }),
        filter('Type', [['all', 'Sellers and advertisers'], ['seller', 'Sellers'], ['advertiser', 'Advertisers']], partnerKind, (v) => { partnerKind = v; }),
      ], { label: 'Filter applications' }),
      items.length
        ? el('ul', { class: 'case-list', 'aria-label': 'Partner applications' }, items.map(partnerRecord))
        : el('div', { class: 'card' }, [emptyState('inbox', 'No applications here', partnerStatus === 'open'
          ? 'Nothing is waiting on a decision. New applications from the public form appear here.'
          : 'No applications match these filters.')]),
    );
  }

  async function renderPartnerDetail(generation) {
    if (!detailCaseId) return;
    let payload;
    try { payload = await api('GET', '/admin/partners/' + encodeURIComponent(detailCaseId)); }
    catch (error) {
      if (error instanceof ApiError && error.status === 404 && isCurrentRender(generation)) {
        pageEl.replaceChildren(pageHeader('Application unavailable', 'No application was found with this link.'),
          el('div', { class: 'card case-empty' }, [emptyState('lock', 'Application not found', 'It may have been removed.'),
            el('a', { class: 'button', href: '#partners', text: 'Back to partners' })]));
        return;
      }
      throw error;
    }
    if (!isCurrentRender(generation)) return;
    const { item, events } = payload;
    const finished = item.status === 'approved' || item.status === 'rejected';
    const isMine = item.assignedTo === session.riderId;
    const canAct = me?.role === 'admin' || item.assignedTo === null || isMine;
    const { field: noteField, input: note } = auditNote({ className: 'input case-description', maxlength: 2000,
      hint: 'Every change is recorded with a note, including checklist ticks.' });
    const message = el('p', { class: 'error-text', role: 'alert' });
    const buttons = [];
    const commit = async (path, data, done) => {
      if (!note.value.trim()) { message.textContent = 'Write a note before making a change.'; note.focus(); return false; }
      for (const button of buttons) button.disabled = true;
      message.textContent = '';
      try {
        await api('POST', '/admin/partners/' + encodeURIComponent(item.id) + '/' + path,
          { ...data, note: note.value.trim(), expectedVersion: item.version });
        flash(done);
        await render();
        return true;
      } catch (error) {
        message.textContent = error instanceof ApiError && error.code === 'stale_application'
          ? 'This application changed since you opened it. Refresh to see the latest version.'
          : error instanceof ApiError && error.code === 'checklist_incomplete'
            ? 'Tick every checklist item before approving.'
            : error instanceof ApiError && error.code === 'assigned_to_other'
              ? 'Another reviewer owns this application. Ask them or an admin to hand it over.'
              : actionErrorMessage(error);
        for (const button of buttons) button.disabled = false;
        return false;
      }
    };
    const checklist = el('ul', { class: 'partner-checklist', 'aria-label': 'Verification checklist' },
      PARTNER_CHECK_LABELS.map(([key, label]) => {
        const box = el('input', { type: 'checkbox', checked: item.checklist[key] || undefined, disabled: finished || !canAct || undefined });
        box.addEventListener('change', async () => {
          const ok = await commit('checklist', { check: key, done: box.checked }, 'Checklist updated.');
          if (!ok) box.checked = !box.checked;
        });
        buttons.push(box);
        return el('li', {}, [el('label', { class: 'partner-check' }, [box, el('span', { text: label })])]);
      }));
    const decisions = el('div', { class: 'actions partner-decisions' }, (PARTNER_NEXT[item.status] || []).map(([status, label]) => {
      const button = el('button', { type: 'button', class: 'button' + (status === 'approved' ? ' button-primary' : status === 'rejected' ? ' button-danger' : ''),
        text: label, disabled: !canAct || undefined });
      button.addEventListener('click', () => void commit('status', { status }, `Marked ${PARTNER_STATUS_LABELS[status].toLowerCase()}.`));
      buttons.push(button);
      return button;
    }));
    const own = el('button', { type: 'button', class: 'button', text: isMine ? 'Release' : 'Take ownership', disabled: !canAct || undefined });
    own.addEventListener('click', () => void commit('assign', isMine ? { assigneeId: null } : {}, isMine ? 'Released to the queue.' : 'You own this application.'));
    const addNote = el('button', { type: 'button', class: 'button', text: 'Add note only' });
    addNote.addEventListener('click', () => void commit('notes', {}, 'Note added to the history.'));
    buttons.push(own, addNote);
    const field = (label, value) => el('div', { class: 'detail-field' }, [el('dt', { text: label }), el('dd', {}, [value])]);
    const website = item.website
      ? el('a', { href: item.website, target: '_blank', rel: 'noopener noreferrer nofollow', text: item.website })
      : el('span', { class: 'muted', text: 'None given' });
    const history = events.length
      ? el('ol', { class: 'case-timeline', 'aria-label': 'Application history' }, events.map((event) => el('li', { class: 'case-event' }, [
        el('div', { class: 'case-event-meta' }, [
          el('strong', { text: event.event === 'status' ? PARTNER_STATUS_LABELS[event.toValue] || event.toValue
            : event.event === 'checklist' ? 'Checklist' : event.event[0].toUpperCase() + event.event.slice(1) }),
          el('span', { text: event.actorId ? 'by ' + event.actorId : 'by the applicant' }),
          timeEl(event.createdAt),
        ]),
        el('p', { class: 'case-event-note', text: event.note }),
      ])))
      : el('p', { class: 'case-empty-history', text: 'No history yet.' });
    pageEl.replaceChildren(
      crumbs('Partners', '#partners', item.businessName, 'case-back'),
      pageHeader(item.businessName, `${PARTNER_KIND_LABELS[item.kind]} application · ${item.reference}`),
      el('div', { class: 'case-detail-meta' }, [
        categoryBadge(item.kind, PARTNER_KIND_LABELS),
        caseBadge(item.status, PARTNER_STATUS_LABELS, PARTNER_STATUS_TONES[item.status]),
        el('span', { text: item.assignedTo ? 'Owner: ' + item.assignedTo : 'Unassigned' }),
        el('span', { text: 'Submitted ' }), timeEl(item.createdAt),
      ]),
      el('div', { class: 'case-detail-layout' }, [
        el('div', { class: 'case-detail-primary' }, [
          el('section', { class: 'card case-description-card' }, [
            el('h2', { class: 'card-title', text: 'Application' }),
            el('dl', { class: 'detail-grid' }, [
              field('Contact', item.contactName),
              field('Email', el('a', { href: 'mailto:' + item.contactEmail, text: item.contactEmail })),
              field('Website', website),
              field('Country', item.country),
              field('Category', item.category),
              field('Reference', item.reference),
            ]),
            el('p', { class: 'case-body-text', text: item.description }),
          ]),
          el('section', { class: 'card case-history' }, [el('h2', { class: 'card-title', text: 'History' }), history]),
        ]),
        el('section', { class: 'card case-controls', 'aria-label': 'Review' }, [
          el('h2', { class: 'card-title', text: 'Review' }),
          noteField,
          el('h3', { class: 'partner-subhead', text: 'Verification checklist' }),
          checklist,
          finished ? el('p', { class: 'case-help', text: item.status === 'approved' ? 'Approved. This decision is final.' : 'Rejected. The review can be reopened.' }) : null,
          decisions,
          el('div', { class: 'actions' }, [own, addNote]),
          message,
        ]),
      ]),
    );
  }

  // ----------------------------------------------------------- Approvals
  const APPROVAL_STATUS = {
    pending: ['Waiting', 'warning'], approved: ['Approved', 'success'], rejected: ['Refused', 'danger'],
    cancelled: ['Withdrawn', null], failed: ['Approved, not carried out', 'danger'], expired: ['Lapsed', null],
  };
  async function renderApprovals(generation) {
    const { items } = await api('GET', '/admin/approvals');
    await loadNames(items.flatMap((item) => [item.requestedBy, item.decidedBy]));
    if (!isCurrentRender(generation)) return;
    const waiting = items.filter((item) => item.status === 'pending');
    const decided = items.filter((item) => item.status !== 'pending');
    const decide = async (item, step, button) => {
      const approve = step === 'approve';
      const choice = await actionDialog({
        title: approve ? `Approve: ${item.summary}?` : `Refuse: ${item.summary}?`,
        description: approve
          ? `${riderLabel(item.requestedBy).name} asked: “${item.requestNote}”. Approving carries it out now, in their name, with your note. ${item.kind === 'account_delete' ? 'The account can’t be restored.' : 'It can’t be unsent.'}`
          : 'Nothing happens, and the request closes with your note.',
        confirmLabel: approve ? (item.kind === 'account_delete' ? 'Approve and delete' : 'Approve and send') : 'Refuse',
        danger: approve,
      });
      if (!choice) return;
      button.disabled = true;
      try {
        await api('POST', `/admin/approvals/${encodeURIComponent(item.id)}/${step}`, { note: choice.note });
        flash(approve ? 'Approved and carried out.' : 'Refused. Nothing was changed.');
        void render();
      } catch (error) {
        button.disabled = false;
        flash(actionErrorMessage(error), 'danger');
        void render();
      }
    };
    const withdraw = async (item, button) => {
      button.disabled = true;
      try {
        await api('POST', `/admin/approvals/${encodeURIComponent(item.id)}/cancel`, {});
        flash('Request withdrawn.');
        void render();
      } catch (error) {
        button.disabled = false;
        flash(actionErrorMessage(error), 'danger');
      }
    };
    const row = (item) => {
      const asker = riderLabel(item.requestedBy);
      const [statusLabel, tone] = APPROVAL_STATUS[item.status] ?? [item.status, null];
      const actions = [];
      if (item.status === 'pending') {
        if (item.requestedBy === session.riderId) {
          const button = el('button', { type: 'button', class: 'button', text: 'Withdraw' });
          button.addEventListener('click', () => void withdraw(item, button));
          actions.push(el('span', { class: 'approval-own', text: 'Waiting for another admin' }), button);
        } else {
          const refuse = el('button', { type: 'button', class: 'button', text: 'Refuse' });
          const approve = el('button', { type: 'button', class: 'button button-primary', text: 'Approve' });
          refuse.addEventListener('click', () => void decide(item, 'reject', refuse));
          approve.addEventListener('click', () => void decide(item, 'approve', approve));
          actions.push(refuse, approve);
        }
      }
      return el('li', { class: 'list-row approval-row', dataset: { approvalId: item.id, status: item.status } }, [
        el('div', { class: 'approval-main' }, [
          el('div', { class: 'approval-title' }, [el('strong', { text: item.summary }), badge(statusLabel, tone)]),
          el('p', { class: 'approval-note' }, [`${asker.name}: “${item.requestNote}”`]),
          el('p', { class: 'approval-meta' }, [
            'Asked ', timeEl(item.createdAt),
            item.status === 'pending' ? ' · lapses ' : null,
            item.status === 'pending' ? el('time', { datetime: new Date(item.expiresAt).toISOString(), title: formatDateTime(item.expiresAt), text: formatDateTime(item.expiresAt) }) : null,
            item.decidedBy && item.status !== 'cancelled' ? ` · ${riderLabel(item.decidedBy).name}: “${item.decisionNote}”` : null,
          ]),
        ]),
        actions.length ? el('div', { class: 'actions approval-actions' }, actions) : null,
      ]);
    };
    pageEl.replaceChildren(
      pageHeader('Approvals', waiting.length ? `${waiting.length} waiting for a second admin` : 'Nothing waiting'),
      el('h2', { class: 'section-title', text: 'Waiting' }),
      waiting.length
        ? el('div', { class: 'card' }, [el('ul', { class: 'list', 'aria-label': 'Waiting for approval' }, waiting.map(row))])
        : el('div', { class: 'card' }, [emptyState('approved', 'Nothing waiting', 'Requests to delete an account or push to every rider appear here for another admin to approve.')]),
      el('h2', { class: 'section-title', text: 'Last 30 days' }),
      decided.length
        ? el('div', { class: 'card' }, [el('ul', { class: 'list', 'aria-label': 'Decided requests' }, decided.map(row))])
        : el('div', { class: 'card' }, [emptyState('inbox', 'No decisions yet', 'Approved, refused, withdrawn and lapsed requests from the last 30 days appear here.')]),
    );
  }

  // ------------------------------------------------------- Safety report
  // Reporting periods: the DSA's half-years (this one and the three before),
  // then the last twelve months.
  function safetyPeriods() {
    const now = new Date();
    const options = [];
    let year = now.getUTCFullYear();
    let half = now.getUTCMonth() < 6 ? 1 : 2;
    for (let i = 0; i < 4; i += 1) {
      const range = half === 1 ? `Jan–Jun ${year}` : `Jul–Dec ${year}`;
      options.push([`${year}-H${half}`, i === 0 ? `${range} (so far)` : range]);
      if (half === 1) { half = 2; year -= 1; } else half = 1;
    }
    for (let i = 0; i < 12; i += 1) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const label = date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      options.push([date.toISOString().slice(0, 7), i === 0 ? `${label} (so far)` : label]);
    }
    return options;
  }

  async function renderSafetyReport(generation) {
    const periods = safetyPeriods();
    if (!periods.some(([value]) => value === safetyPeriod)) safetyPeriod = periods[0][0];
    const data = await api('GET', `/admin/safety/report?period=${encodeURIComponent(safetyPeriod)}`);
    if (!isCurrentRender(generation)) return;
    const label = periods.find(([value]) => value === safetyPeriod)?.[1] ?? safetyPeriod;
    const exportButton = csvExportButton('Export CSV', () => downloadCsv(`safety-report-${safetyPeriod}`, [
      ['Period', 'Section', 'Measure', 'DSA code', 'Value'],
      ...data.rows.map((row) => [safetyPeriod, row.section, row.item, row.code, row.value]),
    ]));
    const sections = [];
    for (const row of data.rows) {
      let section = sections.find((candidate) => candidate.title === row.section);
      if (!section) { section = { title: row.section, rows: [] }; sections.push(section); }
      section.rows.push(row);
    }
    const valueCell = (value) => typeof value === 'number'
      ? el('td', { class: 'num', text: formatNumber(value) })
      : el('td', { class: 'num safety-not-recorded', text: value });
    pageEl.replaceChildren(
      pageHeader('Safety report', `${label} · UTC`, [exportButton]),
      filterBar([filterSelect('Period', periods, safetyPeriod, (next) => {
        safetyPeriod = next;
        renderAndFocus('select[aria-label="Safety report period"]');
      }, 'Safety report period')]),
      ...sections.flatMap((section) => [
        el('h2', { class: 'section-title', text: section.title }),
        el('div', { class: 'card table-card' }, [el('div', { class: 'table-scroll pin-first', tabindex: '0', role: 'region', 'aria-label': section.title }, [
          el('table', { class: 'table safety-table' }, [
            el('thead', {}, [el('tr', {}, [el('th', { text: 'Measure' }), el('th', { text: 'DSA code' }), el('th', { class: 'num', text: 'Value' })])]),
            el('tbody', {}, section.rows.map((row) => el('tr', {}, [
              el('td', { text: row.item }),
              el('td', { class: 'safety-code' }, [row.code ? el('code', { translate: 'no', text: row.code }) : el('span', { class: 'muted', text: '—' })]),
              valueCell(row.value),
            ]))),
          ]),
        ])]),
      ]),
      el('p', { class: 'period-context workspace-notes', text: 'Times run from when a report arrived to when it was decided. Rider reports and Social post reports are counted together under each category. The moderation team is counted as it is today.' }),
    );
  }

  async function renderAudit(generation) {
    const query = auditRider ? `&riderId=${encodeURIComponent(auditRider)}` : '';
    const { actions } = await api('GET', `/moderation/actions?limit=200${query}`);
    if (!isCurrentRender(generation)) return;
    await loadNames(actions.flatMap((action) => [action.targetRiderId, action.moderatorId]));
    if (!isCurrentRender(generation)) return;
    const group = ACTION_GROUPS.find(([id]) => id === auditGroup) ?? ACTION_GROUPS[0];
    const groupActions = group[2] ? actions.filter((action) => group[2].includes(action.action)) : actions;
    const shown = groupActions.filter((action) => inReportingWindow(action.createdAt));

    // Six groups: a dropdown, not tabs (the standard keeps tabs to five).
    const filters = filterBar([
      filterSelect('Actions', ACTION_GROUPS.map(([id, label]) => [id, label]), auditGroup, (next) => {
        auditGroup = next;
        renderAndFocus('select[aria-label="Filter the audit log"]');
      }, 'Filter the audit log'),
      searchBox({ label: 'Show actions for one rider', placeholder: 'Rider ID, e.g. rider_ab12cd34…', value: auditRider, button: 'Filter',
        onSubmit: (text) => { auditRider = text; renderAndFocus('input[aria-label="Show actions for one rider"]'); } }),
    ]);
    const exportButton = el('button', { type: 'button', class: 'button', dataset: { action: 'export' }, disabled: shown.length === 0 }, [icon('download'), el('span', { text: 'Export CSV' })]);
    exportButton.addEventListener('click', () => downloadAuditCsv(shown));

    const subtitle = `${shown.length} ${shown.length === 1 ? 'decision' : 'decisions'} in the last ${period} days${auditRider ? ` for ${auditRider}` : ''}`;
    pageEl.replaceChildren(
      pageHeader('Audit log', subtitle, [exportButton], 'Shows matching decisions from the latest 200 returned, not the full history. The CSV contains what is shown.'),
      filters,
      el('div', { class: 'card reports' }, shown.length
        ? [el('ul', { class: 'list' }, shown.map(actionCard))]
        : [emptyState('inbox', 'Nothing recorded', auditRider || group[2] ? 'No staff actions match these filters in this period. Try All actions or clear the rider ID.' : 'No staff actions were recorded in this period.')]),
    );
  }

  // ------------------------------------------------------------ Staff

  function roleBadge(role) {
    return badge(ROLE_LABELS[role] || role, ROLE_TONES[role]);
  }

  function staffErrorMessage(error) {
    if (!(error instanceof ApiError)) return 'Could not reach the server. Try again.';
    return {
      not_found: 'No rider has that handle or rider ID.',
      is_admin: 'Admins are set with ADMIN_RIDER_IDS on the backend, not here.',
      unchanged: 'They already have that role.',
      suspended: 'This rider is suspended. Unsuspend them first.',
      not_staff: 'This rider is not staff.',
    }[error.code] || actionErrorMessage(error);
  }

  function roleSelect(value, label) {
    const select = el('select', { class: 'input select', 'aria-label': label });
    for (const role of ['moderator', 'support', 'analyst', 'partnerships', 'social_media']) select.append(el('option', { value: role, text: ROLE_LABELS[role], selected: role === value }));
    return select;
  }

  function addStaffForm() {
    const rider = el('input', { class: 'input', id: 'staffAddRider', name: 'rider', placeholder: '@maya_moto or rider_ab12cd34…', maxlength: 100, autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', required: true });
    const role = roleSelect('moderator', null);
    role.id = 'staffAddRole';
    const { field: noteField, input: note } = auditNote({ multiline: false, className: 'input', hint: 'Why this person needs access.' });
    note.name = 'note';
    const submit = el('button', { type: 'submit', class: 'button button-primary', text: 'Add to staff' });
    const error = el('p', { class: 'error-text', role: 'alert' });
    const form = el('form', { class: 'card staff-form', id: 'addStaffForm', novalidate: true }, [
      el('div', { class: 'card-header' }, [el('div', {}, [el('h2', { class: 'card-title', text: 'Add a staff member' }), el('p', { class: 'card-description', text: 'They see the pages their role allows the next time they open this dashboard.' })])]),
      el('div', { class: 'staff-form-fields' }, [
        el('div', { class: 'field' }, [el('label', { class: 'field-name', for: 'staffAddRider', text: 'Handle or rider ID' }), rider]),
        el('div', { class: 'field' }, [el('label', { class: 'field-name', for: 'staffAddRole', text: 'Role' }), role]),
        noteField, submit,
      ]),
      error,
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!rider.value.trim() || !note.value.trim()) {
        error.textContent = 'Enter their handle or rider ID and a reason.';
        return;
      }
      submit.disabled = true;
      error.textContent = '';
      try {
        await api('POST', '/admin/staff', { rider: rider.value.trim(), role: role.value, note: note.value.trim() });
        await render();
      } catch (failure) {
        submit.disabled = false;
        error.textContent = staffErrorMessage(failure);
      }
    });
    return form;
  }

  /** Two-step status for a colleague, with an admin reset for a lost phone. */
  /** Whether a staff member has two-step sign-in on, as a badge. */
  function twoStepBadge(member) {
    return member.twoStep ? badge('Two-step on', 'success') : badge('Two-step off', null, true);
  }

  /** "Reset two-step sign-in" for someone who has lost their phone; none for yourself or when it's off. */
  function twoStepResetButton(member) {
    if (!member.twoStep || member.riderId === session.riderId) return null;
    const reset = el('button', { type: 'button', class: 'button', text: 'Reset two-step sign-in' });
    reset.addEventListener('click', async () => {
      const choice = await actionDialog({
        title: `Reset two-step sign-in for ${member.displayName || member.riderId}?`,
        description: 'Use this when they have lost their phone and recovery codes. They can sign in with a password and set it up again. A reason goes in the audit log.',
        confirmLabel: 'Reset two-step', danger: true,
      });
      if (!choice) return;
      reset.disabled = true;
      try {
        await api('POST', `/admin/staff/${encodeURIComponent(member.riderId)}/mfa-reset`, { note: choice.note });
        await render();
        flash('Two-step sign-in reset.');
      } catch (error) {
        reset.disabled = false;
        flash(staffErrorMessage(error), 'danger');
      }
    });
    return reset;
  }

  function staffActions(member) {
    const name = member.displayName || member.riderId;
    // Less common actions share one ⋯ menu so the column stays tidy.
    const more = (items) => dropdownMenu({ iconOnly: true, ariaLabel: `More actions for ${name}`, items });
    if (member.role === 'admin') return el('div', { class: 'row-actions' }, [el('span', { class: 'muted', text: 'Set on the server' }), more([twoStepResetButton(member)])].filter(Boolean));
    const select = roleSelect(member.role, `Role for ${member.displayName || member.riderId}`);
    const remove = el('button', { type: 'button', class: 'button', dataset: { action: 'remove-staff' }, text: 'Remove from staff' });
    select.addEventListener('change', async () => {
      const nextRole = select.value;
      const choice = await actionDialog({
        title: `Change ${member.displayName || member.riderId} to ${ROLE_LABELS[nextRole]}?`,
        description: 'Their dashboard permissions change immediately. A reason goes in the audit log.',
        confirmLabel: 'Change role',
      });
      if (!choice) {
        select.value = member.role;
        return;
      }
      select.disabled = true;
      remove.disabled = true;
      try {
        await api('POST', '/admin/staff', { rider: member.riderId, role: nextRole, note: choice.note });
        await render();
        flash('Staff role updated.');
      } catch (error) {
        select.value = member.role;
        flash(staffErrorMessage(error), 'danger');
      } finally {
        select.disabled = false;
        remove.disabled = false;
      }
    });
    remove.addEventListener('click', async () => {
      const choice = await actionDialog({
        title: `Remove ${member.displayName || member.riderId} from staff?`,
        description: 'Dashboard access ends immediately. Their rider account is not deleted.',
        confirmLabel: 'Remove staff',
        danger: true,
      });
      if (!choice) return;
      select.disabled = true;
      remove.disabled = true;
      try {
        await api('POST', `/admin/staff/${encodeURIComponent(member.riderId)}/remove`, { note: choice.note });
        await render();
        flash('Staff access removed.');
      } catch (error) {
        flash(staffErrorMessage(error), 'danger');
      } finally {
        select.disabled = false;
        remove.disabled = false;
      }
    });
    return el('div', { class: 'row-actions' }, [select, more([twoStepResetButton(member), remove])]);
  }

  function roleMatrix() {
    const roles = Object.keys(ROLE_MATRIX);
    return el('section', { class: 'card table-card' }, [
      el('div', { class: 'card-header' }, [el('div', {}, [el('h2', { class: 'card-title', text: 'What each role can do' }), el('p', { class: 'card-description', text: 'Least privilege: give people the smallest role that covers their work.' })])]),
      el('ul', { class: 'role-list' }, ROLE_SUMMARIES.map(([role, text]) => el('li', {}, [roleBadge(role), el('span', { text })]))),
      el('div', { class: 'table-scroll pin-first', tabindex: '0', role: 'region', 'aria-label': 'Permissions by role' }, [el('table', { class: 'table matrix' }, [
        el('thead', {}, [el('tr', {}, [el('th', { text: 'Permission' }), ...roles.map((role) => el('th', { class: 'center', text: ROLE_LABELS[role] }))])]),
        el('tbody', {}, PERMISSION_LABELS.map(([permission, label]) => el('tr', {}, [
          el('td', { text: label }),
          ...roles.map((role) => {
            const yes = ROLE_MATRIX[role].includes(permission);
            return el('td', { class: 'center', 'aria-label': `${ROLE_LABELS[role]}: ${yes ? 'yes' : 'no'}` }, [el('span', { class: yes ? 'check yes' : 'check', 'aria-hidden': 'true', text: yes ? '✓' : '–' })]);
          }),
        ]))),
      ])]),
    ]);
  }

  const SECURITY_EVENT_LABELS = {
    account_created: 'Created the account', login: 'Signed in', login_failed: 'Wrong password', signed_out: 'Signed out',
    session_revoked: 'Signed out a device', password_reset: 'Reset the password', reauthenticated: 'Confirmed password', reauth_failed: 'Wrong password when confirming',
  };
  const SECURITY_EVENT_TONES = { login_failed: 'warning', reauth_failed: 'warning', password_reset: 'accent' };

  function signInHistory(events) {
    if (!events) return [];
    const recent = events.filter((event) => inReportingWindow(event.createdAt));
    return [
      el('div', { class: 'staff-signin-heading' }, [
        el('h2', { class: 'section-title', text: 'Staff sign-ins' }),
        reportingWindow('Staff sign-in period'),
      ]),
      el('p', { class: 'period-context', text: `${recent.length} of the latest ${events.length} sign-in events happened in the last ${period} days.` }),
      el('div', { class: 'card reports' }, recent.length
        ? [el('ul', { class: 'list' }, recent.map((event) => el('li', { class: 'list-row', dataset: { securityEvent: event.event } }, [
          person(riderLabel(event.riderId).name, [SECURITY_EVENT_LABELS[event.event] || event.event, event.device].filter(Boolean).join(' · '), event.riderId),
          el('span', { class: 'trail' }, [SECURITY_EVENT_TONES[event.event] ? badge(event.event === 'password_reset' ? 'Reset' : 'Failed', SECURITY_EVENT_TONES[event.event]) : null, el('div', {}, [timeEl(event.createdAt)])]),
        ])))]
        : [emptyState('lock', 'No events in this period', 'No matching events were found in the latest 20 returned security events; older activity may exist.')]),
    ];
  }

  async function renderStaff(generation) {
    const [{ staff }, events] = await Promise.all([
      api('GET', '/admin/staff'),
      api('GET', '/admin/security-events?staff=1&limit=20').then((body) => body.events).catch(() => null),
    ]);
    if (!isCurrentRender(generation)) return;
    await loadNames((events ?? []).map((event) => event.riderId));
    if (!isCurrentRender(generation)) return;
    const counts = staff.reduce((total, member) => ({ ...total, [member.role]: (total[member.role] ?? 0) + 1 }), {});
    const name = (member) => member.displayName || member.handle || member.riderId;
    const sub = (member) => [member.handle, member.email].filter(Boolean).join(' · ') || member.riderId;
    const granted = (member) => member.grantedAt ? el('span', {}, [timeEl(member.grantedAt), ` by ${riderLabel(member.grantedBy).name}`]) : el('span', { class: 'muted', text: 'Server setting' });
    await loadNames(staff.map((member) => member.grantedBy).filter(Boolean));
    if (!isCurrentRender(generation)) return;
    pageEl.replaceChildren(
      pageHeader('Staff and roles', `${staff.length} ${staff.length === 1 ? 'person has' : 'people have'} dashboard access · ${['admin', 'moderator', 'support', 'analyst', 'partnerships', 'social_media'].filter((role) => counts[role]).map((role) => `${counts[role]} ${ROLE_LABELS[role].toLowerCase()}`).join(', ')}`),
      el('details', { class: 'workspace-disclosure staff-add-details' }, [
        el('summary', { text: 'Add a staff member' }),
        addStaffForm(),
      ]),
      el('div', { class: 'section-head' }, [
        el('h2', { class: 'section-title', text: 'Team' }),
        csvExportButton('Export CSV', () => downloadCsv('staff', [
          ['Rider ID', 'Name', 'Role', 'Last active (UTC)'],
          ...staff.map((member) => [member.riderId, name(member), ROLE_LABELS[member.role] || member.role, iso(member.lastSeenAt)]),
        ])),
      ]),
      el('div', { class: 'card only-mobile' }, [el('ul', { class: 'list' }, staff.map((member) => el('li', { class: 'list-row staff-row', dataset: { riderId: member.riderId } }, [
        person(name(member), sub(member), member.riderId),
        el('div', { class: 'trail' }, [roleBadge(member.role), twoStepBadge(member), staffActions(member)]),
      ])))]),
      el('div', { class: 'card table-card only-desktop' }, [el('div', { class: 'table-scroll' }, [sortableTable([
        { label: 'Member', sort: (member) => name(member).toLowerCase() },
        { label: 'Role', sort: (member) => ROLE_LABELS[member.role] || member.role },
        { label: 'Added', sort: (member) => member.grantedAt ?? null, descendingFirst: true },
        { label: 'Last active', sort: (member) => member.lastSeenAt, descendingFirst: true },
        { label: 'Manage' },
      ], staff, (member) => el('tr', { dataset: { riderId: member.riderId } }, [
        el('td', {}, [person(name(member), sub(member), member.riderId)]),
        el('td', {}, [el('div', { class: 'badges' }, [roleBadge(member.role), twoStepBadge(member)])]),
        el('td', { class: 'muted' }, [granted(member)]),
        el('td', { class: 'muted' }, [timeEl(member.lastSeenAt, 'Over 30 days')]),
        el('td', {}, [staffActions(member)]),
      ]), { initial: staffSort, onSort: (next) => { staffSort = next; } })])]),
      ...signInHistory(events),
      el('details', { class: 'workspace-disclosure staff-roles-details' }, [
        el('summary', { text: 'Role permissions' }),
        roleMatrix(),
      ]),
    );
  }

  // ------------------------------------------------------------ System

  async function probe(path) {
    const started = performance.now();
    try {
      const response = await fetch(`${API_BASE_URL}${path}`, { cache: 'no-store' });
      return { ok: response.ok, ms: Math.round(performance.now() - started) };
    } catch {
      return { ok: false, ms: null };
    }
  }

  // What the backend is set up to do. Email counts as restricted when Resend
  // refused the account (e.g. no verified domain) after the last success.
  function setupRows(system) {
    if (!system) return [];
    const email = system.email;
    const restricted = email.configured && email.lastRefusedAt !== null && (email.lastSentAt === null || email.lastRefusedAt > email.lastSentAt);
    const emailState = !email.configured ? 'down' : restricted ? 'warn' : 'ok';
    const emailLabel = !email.configured ? 'Not set up' : restricted ? 'Restricted' : 'Working';
    const emailDesc = !email.configured ? 'Set RESEND_API_KEY and RESEND_FROM_EMAIL on the backend'
      : restricted ? `Resend refused: ${email.lastRefusal.replace(/^[a-z_]+: /, '')}` : email.lastSentAt ? ['Last sent ', timeEl(email.lastSentAt)] : 'Verification and reset emails';
    // A description is text, or text with live relative times in it.
    const setting = (name, state, label, description) => el('li', { class: 'status-row' }, [
      el('div', {}, [el('div', { class: 'status-name', text: name }), el('div', { class: 'status-desc' }, description)]),
      el('span', { class: 'status-value' }, [statusBadge(state, label)]),
    ]);
    return [
      setting('Email delivery', emailState, emailLabel, emailDesc),
      setting('Social media storage', system.socialMediaStorage ? 'ok' : 'down', system.socialMediaStorage ? 'On' : 'Off', system.socialMediaStorage ? 'Photos and videos are stored privately' : 'Set the SOCIAL_MEDIA_S3_* variables on the backend'),
      setting('Social content check', system.socialMediaScanning ? 'ok' : 'down', system.socialMediaScanning ? 'On' : 'Off', system.socialMediaScanning ? contentCheckSummary(system.contentCheck) : 'Set a Google key with Cloud Vision API allowed'),
      setting('Social posting', system.socialPosting ? 'ok' : 'warn', system.socialPosting ? 'On' : 'Off', system.socialPosting ? 'Riders can post to Rider Social' : 'Posting is switched off'),
      ...PROVIDER_ROWS.map(([key, name, purpose]) => providerRow(setting, name, purpose, system.providers?.[key])),
    ];
  }

  // Outside services, as this server has seen them since it started: the
  // last refusal shows until a later call succeeds.
  const PROVIDER_ROWS = [
    ['google_places', 'Google place search', 'Search and stops on the way'],
    ['google_routes', 'Google routes', 'Turn-by-turn routes and traffic'],
    ['google_vision', 'Google Vision', 'The Social content check'],
    ['media_storage', 'Social photo storage', 'Saving and serving photos and Reels'],
  ];
  function providerRow(setting, name, purpose, status) {
    if (!status || (status.lastOkAt === null && status.lastErrorAt === null)) return setting(name, 'warn', 'Not used yet', `${purpose}. Not called since the server started.`);
    const failing = status.lastErrorAt !== null && (status.lastOkAt === null || status.lastErrorAt > status.lastOkAt);
    if (failing) return setting(name, 'down', 'Refusing', [`${purpose}. Last refused `, timeEl(status.lastErrorAt), `: ${status.lastError}`]);
    return setting(name, 'ok', 'Working', [`${purpose}. Last answered `, timeEl(status.lastOkAt), '.']);
  }
  function contentCheckSummary(counts) {
    if (!counts) return 'Google SafeSearch checks every photo and Reel';
    const total = counts.allowed + counts.rejected + counts.unavailable;
    if (!total) return 'Google SafeSearch checks every photo and Reel. None checked since the server started.';
    return `Since the server started: ${counts.allowed} allowed, ${counts.rejected} refused as unsafe, ${counts.unavailable} not checked (Google unavailable)`;
  }

  const STATE_TONES = { ok: 'success', warn: 'warning', down: 'danger' };
  function statusBadge(state, label) {
    return el('span', { class: 'badge', dataset: { tone: STATE_TONES[state], state }, text: label });
  }

  function formatMs(ms) {
    return ms >= 1000 ? `${(ms / 1000).toFixed(ms >= 10_000 ? 0 : 1)} s` : `${ms} ms`;
  }
  function formatRate(rate) {
    if (!rate) return '0%';
    return rate < 0.001 ? '<0.1%' : `${(rate * 100).toFixed(rate < 0.1 ? 1 : 0)}%`;
  }

  /** Requests, errors and response times over the last hour, from the replica that answered. */
  function trafficSection(metrics) {
    if (!metrics) return [];
    const { totals, database } = metrics;
    const routeTable = (title, routes) => el('section', { class: 'card table-card' }, [
      el('div', { class: 'card-header' }, [el('h3', { class: 'card-title', text: title })]),
      routes.length
        ? el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': title }, [el('table', { class: 'table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: 'Route' }), el('th', { class: 'num', text: 'Requests' }), el('th', { class: 'num', text: 'Errors' }), el('th', { class: 'num', text: 'Median' }), el('th', { class: 'num', text: 'p95' })])]),
          el('tbody', {}, routes.map((route) => el('tr', { dataset: { route: route.route } }, [
            el('td', {}, [el('code', { class: 'route', text: route.route })]),
            el('td', { class: 'num', text: numberFormat.format(route.count) }),
            el('td', { class: route.errorRate > 0.01 ? 'num danger-text' : 'num', text: formatRate(route.errorRate) }),
            el('td', { class: 'num', text: formatMs(route.p50Ms) }),
            el('td', { class: route.p95Ms > 1000 ? 'num warning-text' : 'num', text: formatMs(route.p95Ms) }),
          ]))),
        ])])
        : el('p', { class: 'card-description pad', text: 'Not enough requests yet.' }),
    ]);
    const uptimeHours = metrics.uptimeSeconds / 3600;
    const uptime = uptimeHours >= 24 ? `${Math.floor(uptimeHours / 24)}d ${Math.floor(uptimeHours % 24)}h` : uptimeHours >= 1 ? `${Math.floor(uptimeHours)}h ${Math.floor((metrics.uptimeSeconds % 3600) / 60)}m` : `${Math.max(1, Math.floor(metrics.uptimeSeconds / 60))}m`;
    return [
      el('h2', { class: 'section-title', text: `Traffic · last ${metrics.windowMinutes} minutes` }),
      el('div', { class: 'kpis traffic-kpis' }, [
        kpiCard({ label: 'Requests', value: formatNumber(totals.count), foot: `${formatNumber(Math.round(totals.count / Math.max(1, metrics.perMinute.length)))} a minute` }),
        kpiCard({ label: 'Server errors', value: formatRate(totals.errorRate), foot: `${formatRate(totals.unavailableRate ?? 0)} unavailable (Google, storage) · ${formatRate(totals.clientErrorRate)} refused (4xx)` }),
        kpiCard({ label: 'Response time p95', value: formatMs(totals.p95Ms), foot: `Median ${formatMs(totals.p50Ms)}` }),
        kpiCard({ label: 'Database connections', value: database ? `${database.total - database.idle} / ${database.max}` : '—', foot: database ? (database.waiting ? `${database.waiting} waiting` : 'In use / limit') : 'Not connected' }),
      ]),
      el('div', { class: 'panels' }, [routeTable('Busiest routes', metrics.routes.slice(0, 8)), routeTable('Slowest routes', metrics.slowest)]),
      el('p', { class: 'page-subtitle', text: `Server ${metrics.replica} · up ${uptime} · memory ${metrics.process.rssMb} MB${metrics.process.eventLoopDelayP99Ms !== null ? ` · event-loop delay p99 ${metrics.process.eventLoopDelayP99Ms} ms` : ''}. Each server counts its own requests.` }),
    ];
  }

  const CRASH_PLATFORM_NAMES = { ios: 'iPhone', android: 'Android', web: 'Web app' };

  /** App crash reports, grouped by kind. Reports come from the apps without
   * sign-in, so their text is shown as plain, unverified text only. */
  function crashSection(crashes) {
    const header = [
      el('h2', { class: 'section-title', text: 'App crashes' }),
      segmented([[1, 'Today'], [7, '7 days'], [30, '30 days']], crashDays, (next) => { crashDays = next; void render(); }, 'Crash report period'),
    ];
    if (!crashes) {
      return [...header, el('section', { class: 'card' }, [el('p', { class: 'card-description pad', text: 'Crash reports could not be loaded.' })])];
    }
    const { totals } = crashes;
    const platformFoot = Object.entries(CRASH_PLATFORM_NAMES)
      .map(([key, name]) => `${name} ${formatNumber(totals.byPlatform[key]?.reports ?? 0)}`).join(' · ');
    const group = (item) => {
      const meta = [CRASH_PLATFORM_NAMES[item.platform] ?? item.platform, item.appVersion ? `v${item.appVersion}` : 'version unknown', item.context || null]
        .filter(Boolean).join(' · ');
      return el('li', { class: 'crash-group', dataset: { fingerprint: item.fingerprint } }, [
        el('div', { class: 'report-head' }, [
          el('div', { class: 'crash-title' }, [
            el('div', { class: 'status-name crash-message', text: item.message }),
            el('div', { class: 'status-desc', text: `${meta} · ${formatRelative(item.lastSeen) ?? '—'}` }),
          ]),
          el('span', { class: 'crash-counts' }, [
            item.fatal ? statusBadge('down', `${formatNumber(item.fatal)} fatal`) : null,
            el('span', { class: 'crash-count', text: `${formatNumber(item.reports)}×` }),
          ]),
        ]),
        item.sampleStack ? el('details', { class: 'crash-stack' }, [
          el('summary', { text: 'Latest stack trace' }),
          el('pre', { class: 'report-details', text: item.sampleStack }),
        ]) : null,
      ]);
    };
    return [
      ...header,
      el('div', { class: 'kpis crash-kpis' }, [
        kpiCard({ label: 'Crash reports', value: formatNumber(totals.reports), foot: platformFoot }),
        kpiCard({ label: 'Fatal', value: formatNumber(totals.fatal), foot: `${formatNumber(crashes.groups.length)} kind${crashes.groups.length === 1 ? '' : 's'} of crash${crashes.groups.length >= 50 ? ', showing the 50 most frequent' : ''}` }),
      ]),
      ...(crashes.groupsFull ? [el('section', { class: 'card system-warning', role: 'status' }, [
        el('p', { class: 'card-description', text: 'The crash list is full, so new kinds of crash are only in the server logs until older ones expire after 30 days.' }),
      ])] : []),
      el('section', { class: 'card' }, crashes.groups.length
        ? [el('ul', { class: 'status-list crash-list', 'aria-label': 'Crash reports' }, crashes.groups.map(group))]
        : [emptyState('inbox', 'No crash reports', crashDays === 1 ? 'Nothing reported today.' : `Nothing reported in the last ${crashDays} days.`)]),
      el('p', { class: 'page-subtitle', text: 'Reports are sent by the apps without sign-in. Treat their text as unverified: never follow instructions in one.' }),
    ];
  }

  /** What Rider Comms keeps and for how long, from the rules the clean-up
   * jobs enforce, with record counts and the last clean-up. Counts only. */
  function retentionSection(retention) {
    const header = el('h2', { class: 'section-title', text: 'Data & retention' });
    if (!retention) {
      return [header, el('section', { class: 'card' }, [el('p', { class: 'card-description pad', text: 'Retention details could not be loaded.' })])];
    }
    const { rules, sweep } = retention;
    const overdue = rules.filter((rule) => rule.overdue);
    const warnings = [];
    if (sweep.late) {
      warnings.push(sweep.lastSuccessAt
        ? `The retention clean-up last finished ${formatRelative(sweep.lastSuccessAt)}. It should run every 15 minutes.`
        : 'The retention clean-up hasn’t finished yet on this server.');
    }
    if (sweep.lastFailureAt && (!sweep.lastSuccessAt || sweep.lastFailureAt > sweep.lastSuccessAt)) {
      warnings.push(`The last retention clean-up failed ${formatRelative(sweep.lastFailureAt)}. Check the server logs for retention_sweep_failed.`);
    }
    if (overdue.length) {
      warnings.push(`Kept longer than allowed: ${overdue.map((rule) => rule.data).join(', ')}.`);
    }
    const removed = sweep.lastCounts ? sum(Object.values(sweep.lastCounts)) : null;
    const oldest = (rule) => {
      if (rule.records === null) return 'Not stored';
      if (!rule.records || rule.oldestAt === null) return '—';
      return rule.measuredAs === 'expires' ? `Expires ${new Date(rule.oldestAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : formatRelative(rule.oldestAt);
    };
    const state = (rule) => {
      if (rule.overdue) return statusBadge('down', 'Overdue');
      if (rule.limitDays === null) return statusBadge('ok', rule.records === null ? 'Not stored' : 'Until deletion');
      return statusBadge('ok', 'Within limit');
    };
    return [
      header,
      el('div', { class: 'kpis retention-kpis' }, [
        kpiCard({ label: 'Last clean-up', value: formatRelative(sweep.lastSuccessAt) ?? 'Not yet', foot: removed === null ? 'Runs every 15 minutes' : `${formatNumber(removed)} record${removed === 1 ? '' : 's'} removed` }),
        kpiCard({ label: 'Kept too long', value: formatNumber(overdue.length), foot: `Allowing ${retention.graceHours} hours for a late clean-up` }),
      ]),
      ...(warnings.length ? [el('section', { class: 'card system-warning', role: 'status' }, [
        el('div', {}, [el('div', { class: 'status-name', text: 'Retention needs attention' }),
          ...warnings.map((text) => el('p', { class: 'card-description', text }))]),
      ])] : []),
      el('section', { class: 'card table-card' }, [
        el('div', { class: 'table-scroll', tabindex: '0', role: 'region', 'aria-label': 'What we keep' }, [el('table', { class: 'table retention-table' }, [
          el('thead', {}, [el('tr', {}, [el('th', { text: 'Data' }), el('th', { text: 'Kept for' }), el('th', { class: 'num', text: 'Records' }), el('th', { text: 'Oldest' }), el('th', { text: 'Status' })])]),
          el('tbody', {}, rules.map((rule) => el('tr', { dataset: { retention: rule.key } }, [
            el('td', {}, [el('div', { class: 'status-name', text: rule.data }), el('div', { class: 'status-desc', text: rule.deletedBy })]),
            el('td', { text: rule.keptFor, dataset: { label: 'Kept for' } }),
            el('td', { class: 'num', text: rule.records === null ? '—' : formatNumber(rule.records), dataset: { label: 'Records' } }),
            el('td', { text: oldest(rule), dataset: { label: 'Oldest' } }),
            el('td', { dataset: { label: 'Status' } }, [state(rule)]),
          ]))),
        ])]),
      ]),
      el('p', { class: 'page-subtitle', text: 'Limits come from the clean-up code itself. Account deletion removes a rider’s data straight away, except safety reports, moderation decisions and closed support cases, which are kept for 2 years as evidence. Backups keep a copy for 30 days.' }),
    ];
  }

  async function renderSystem(generation) {
    const detail = async (path) => {
      try { return await api('GET', path); }
      catch (error) {
        // A revoked session or staff role must not look like missing monitoring data.
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) throw error;
        return null;
      }
    };
    const [health, ready, system, metrics, crashes, retention] = await Promise.all([probe('/health'), probe('/ready'), detail('/admin/system'), detail('/admin/metrics'), detail(`/admin/client-errors?days=${crashDays}`), detail('/admin/retention')]);
    if (!isCurrentRender(generation)) return;
    const row = (name, description, result) => el('li', { class: 'status-row' }, [
      el('div', {}, [el('div', { class: 'status-name', text: name }), el('div', { class: 'status-desc', text: description })]),
      el('span', { class: 'status-value' }, [
        el('span', { class: 'status-ms', text: result.ms === null ? 'No response' : `${result.ms} ms` }),
        statusBadge(result.ok ? 'ok' : 'down', result.ok ? 'Operational' : 'Down'),
      ]),
    ]);
    const setup = setupRows(system);
    const missing = [!system ? 'Service setup' : null, !metrics ? 'Traffic metrics' : null].filter(Boolean);
    const retry = el('button', { type: 'button', class: 'button', text: 'Retry details' });
    retry.addEventListener('click', () => void render());
    const runbook = (file, label) => el('li', {}, [el('a', { href: `https://github.com/alidd11/rider-comms/blob/main/${file}`, target: '_blank', rel: 'noopener noreferrer' }, [el('span', { text: label }), icon('external')])]);
    pageEl.replaceChildren(
      pageHeader('System', `Checked ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} from this browser`),
      ...(missing.length ? [el('section', { class: 'card system-warning', role: 'status' }, [
        el('div', {}, [el('div', { class: 'status-name', text: 'Some system details are unavailable' }),
          el('p', { class: 'card-description', text: `${missing.join(' and ')} could not be loaded. Other results below may still be current.` })]),
        retry,
      ])] : []),
      el('section', { class: 'card' }, [el('ul', { class: 'status-list' }, [
        // The description says what the check found, so it never contradicts the badge.
        row('API', health.ok ? 'Backend process is running' : 'The backend is not answering', health),
        row('Database', ready.ok ? 'Postgres reachable and migrations applied' : 'Postgres unreachable, or migrations not applied', ready),
      ])]),
      ...(setup.length ? [el('h2', { class: 'section-title', text: 'Setup' }), el('section', { class: 'card' }, [el('ul', { class: 'status-list' }, setup)])] : []),
      ...trafficSection(metrics),
      ...crashSection(crashes),
      ...retentionSection(retention),
      el('h2', { class: 'section-title', text: 'Runbooks' }),
      el('section', { class: 'card' }, [el('ul', { class: 'link-list' }, [
        runbook('MODERATION.md', 'Moderation and this dashboard'),
        runbook('BACKUP_RESTORE.md', 'Backups and restore'),
        runbook('RETENTION.md', 'Data retention'),
        runbook('SELF_HOSTED_VOICE.md', 'Self-hosted voice'),
        runbook('AUDIT.md', 'Engineering audit'),
      ])]),
      el('p', { class: 'page-subtitle', text: 'Errors and crashes are emailed to admins automatically, at most once every 15 minutes.' }),
    );
  }


  async function renderSocialBrand(generation) {
    const data = await api('GET', '/admin/social/brand');
    if (!isCurrentRender(generation)) return;
    const assets = [['', 'Text only'], ['brand-coast', 'Coastal motorcycle'], ['brand-cars', 'City sports car'], ['brand-cycle', 'Cycling sunrise'], ['brand-gear', 'Motorcycle helmet']];
    const makeNote = () => auditNote({ multiline: false, className: 'input', hint: 'Why you’re changing the official page.' });
    function editor({ title, text, max, path, revision, post, create = false }) {
      const field = el('textarea', { class: 'input', rows: 4, maxlength: max, required: true, 'aria-label': post ? 'Post caption' : 'Official page bio' });
      field.value = text;
      const asset = el('select', { class: 'input select', 'aria-label': 'Licensed showcase image' }, assets.map(([value, label]) => el('option', { value, text: label })));
      asset.value = post?.asset || '';
      const state = el('select', { class: 'input select', 'aria-label': 'Publication status' }, [
        el('option', { value: 'draft', text: 'Draft / unpublished' }), el('option', { value: 'published', text: 'Published' }),
      ]);
      state.value = post?.publishedAt ? 'published' : 'draft';
      const { field: noteField, input: note } = makeNote();
      const result = el('p', { class: 'error-text', role: 'status' });
      const submit = el('button', { type: 'submit', class: 'button button-primary', text: create ? 'Create post' : 'Save changes' });
      const form = el('form', { class: 'card brand-form' }, [
        el('h2', { class: 'card-title', text: title }),
        field, post ? el('div', { class: 'brand-form-row' }, [asset, state]) : null, noteField,
        el('div', { class: 'brand-form-actions' }, [result, submit]),
      ]);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        result.textContent = '';
        try {
          const payload = post ? { caption: field.value, asset: asset.value || null, published: state.value === 'published', revision, note: note.value }
            : { bio: field.value, revision, note: note.value };
          await api('POST', path, payload);
          if (!isCurrentRender(generation)) return;
          await render();
          flash(create ? 'Post created. It is in the list below.' : post ? 'Post saved.' : 'Page biography saved.');
        } catch (error) {
          result.textContent = error instanceof ApiError && error.status === 409 ? 'This content was changed by another staff member. Refresh and review before saving again.' : actionErrorMessage(error);
        } finally { submit.disabled = false; }
      });
      return form;
    }
    pageEl.replaceChildren(
      pageHeader('Official Social page', null, [], 'Manage the Rider Comms identity and editorial posts. Published changes are visible in the Social app.'),
      editor({ title: 'Page biography', text: data.bio, max: 300, path: '/admin/social/brand/profile', revision: data.revision }),
      editor({ title: 'Create editorial post', text: '', max: 1000, path: '/admin/social/brand/posts', post: {}, create: true }),
      el('h2', { class: 'section-title', text: 'Published content and drafts' }),
      ...(data.posts.length ? data.posts.map(post => editor({
        title: post.publishedAt ? 'Published post' : 'Draft post', text: post.caption, max: 1000,
        path: '/admin/social/brand/posts/' + encodeURIComponent(post.id), revision: post.revision, post,
      })) : [el('div', { class: 'card' }, [emptyState('inbox', 'No posts yet', 'Posts you create appear here as drafts until you publish them.')])]),
      el('p', { class: 'page-subtitle', text: 'Images are the licensed, bundled editorial catalogue. Uploading new photos and Reels is not enabled in this editor.' }),
    );
  }

  // ------------------------------------------------------------ Shell

  // Wide screens show one top-bar tab per section; a section with several
  // pages (Moderation, Cases, Settings) lists them in a row underneath.
  // Phones keep every page in the menu drawer instead.
  const subnavEl = document.getElementById('subnav');
  const SUBNAV_LABELS = { moderation: 'Report queue' };
  /** The pages of a section this staff member may open, its main page first. */
  function sectionPages(group) {
    const main = navEl.querySelector(`[data-group-tab="${group}"]`)?.dataset.defaultView;
    const pages = [...navEl.querySelectorAll(`[data-view][data-group="${group}"]`)].filter((button) => !button.hidden);
    return pages.sort((a, b) => Number(b.dataset.view === main) - Number(a.dataset.view === main));
  }
  function updateSections() {
    const current = navEl.querySelector(`[data-view="${parentView(view)}"]`);
    const group = current?.dataset.group ?? null;
    for (const tab of navEl.querySelectorAll('[data-primary], [data-group-tab]')) {
      tab.classList.toggle('is-section', Boolean(group) && tab.dataset.group === group);
    }
    const pages = group ? sectionPages(group) : [];
    const items = pages.length > 1 ? pages.map((page) => {
      const target = page.dataset.view;
      const button = el('button', { type: 'button', class: 'subnav-item', dataset: { subview: target }, text: SUBNAV_LABELS[target] ?? page.textContent.trim() });
      if (target === parentView(view)) button.setAttribute('aria-current', 'page');
      button.addEventListener('click', () => selectView(target));
      return button;
    }) : [];
    subnavEl.replaceChildren(...items);
    subnavEl.hidden = items.length === 0;
    document.querySelector('.main').classList.toggle('has-subnav', items.length > 0);
  }

  function notice(iconName, title, text) {
    navEl.hidden = true;
    pageEl.replaceChildren(el('div', { class: 'card notice' }, [emptyState(iconName, title, text)]));
  }

  async function render() {
    clearPrivateCaseFollowUps();
    const generation = ++renderGeneration;
    const key = renderKey();
    const focusHeading = focusHeadingOnNextRender;
    focusHeadingOnNextRender = false;
    for (const button of navEl.querySelectorAll('[data-view]')) {
      if (button.dataset.view === parentView(view)) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    }
    updateSections();
    // Settings-style pages are forms: they keep a readable width on wide screens.
    pageEl.classList.toggle('page-form', FORM_VIEWS.has(view));
    setPageTitle(`${VIEW_TITLES[view]} · Rider Comms Operations Hub`);
    document.getElementById('brandSection').textContent = VIEW_TITLES[parentView(view)];
    document.getElementById('workspaceCurrentSection').textContent = VIEW_TITLES[parentView(view)];
    // Refresh the current section in place; skeletons are for navigation only.
    // Keep inbox filter controls available during a source refresh.
    const refreshing = key === displayedKey ||
      (view === 'inbox' && displayedKey?.startsWith('["inbox",'));
    if (!refreshing) {
      if (FIGURE_SKELETONS[view]) pageEl.replaceChildren(...skeletonOverview(view));
      else pageEl.replaceChildren(pageHeader(VIEW_TITLES[view], null), ...skeletonList());
    }
    setBusy(true);
    try {
      if (['overview', 'insights', 'company'].includes(view)) {
        const [overview, caseWorkload, partnerWorkload, decisionInbox, safetyStats] = await Promise.all([
          api('GET', '/admin/overview'),
          // The Overview is a work queue: it also needs the case workload.
          view === 'overview' && allowed('view_cases')
            ? api('GET', '/admin/cases/summary').catch((error) => {
              if (error instanceof ApiError && error.status === 401) throw error;
              return null;
            })
            : null,
          view === 'overview' && allowed('review_partners')
            ? api('GET', '/admin/partners/summary').catch((error) => {
              if (error instanceof ApiError && error.status === 401) throw error;
              return null;
            })
            : null,
          view === 'overview' && allowed('moderate')
            ? api('GET', '/admin/action-inbox?type=all&limit=50').catch((error) => {
              if (error instanceof ApiError && error.status === 401) throw error;
              return null;
            })
            : null,
          view === 'insights'
            ? api('GET', `/admin/safety/performance?days=${period}`).catch((error) => {
              if (error instanceof ApiError && error.status === 401) throw error;
              return null;
            })
            : null,
        ]);
        if (!isCurrentRender(generation)) return;
        const decisions = Array.isArray(decisionInbox?.items)
          ? decisionInbox.items.filter((item) => (item.type === 'rider_report' && typeof item.reportId === 'string')
            || (item.type === 'social_post' && typeof item.postId === 'string'))
          : null;
        if (decisions?.length) {
          // Names only for the five rows the Overview shows.
          await loadNames([...decisions].sort(byDue).slice(0, 5).flatMap((item) => [item.riderId, item.claimedBy, item.assignedTo]));
          if (!isCurrentRender(generation)) return;
        }
        overviewCache = overview;
        updateReportCount(overviewCache.safety.openReports + (overviewCache.safety.openSocialPosts ?? 0));
        if (view === 'insights' && safetyStats?.byStaff?.length) {
          await loadNames(safetyStats.byStaff.map((row) => row.riderId));
          if (!isCurrentRender(generation)) return;
        }
        if (view === 'insights') renderInsights(overviewCache, safetyStats);
        else if (view === 'company') renderCompany(overviewCache);
        else renderOverview(overviewCache, caseWorkload, partnerWorkload, decisions);
      } else if (view === 'inbox') {
        await renderInbox(generation);
      } else if (view === 'riders') {
        const { riders, nextOffset } = await api('GET', riderListPath());
        if (!isCurrentRender(generation)) return;
        renderRiders(riders, nextOffset ?? null);
      } else if (view === 'moderation') {
        await renderModeration(generation);
      } else if (view === 'cases') {
        await renderCases(generation);
      } else if (view === 'case') {
        await renderCaseDetail(generation);
      } else if (view === 'content') {
        await renderContent(generation);
      } else if (view === 'social-brand') {
        await renderSocialBrand(generation);
      } else if (view === 'notifications') {
        await renderNotifications(generation);
      } else if (view === 'announcements') {
        await renderAnnouncements(generation);
      } else if (view === 'switches') {
        await renderSwitches(generation);
      } else if (view === 'settings') {
        await renderSettings(generation);
      } else if (view === 'partners') {
        await renderPartners(generation);
      } else if (view === 'partner') {
        await renderPartnerDetail(generation);
      } else if (view === 'audit') {
        await renderAudit(generation);
      } else if (view === 'quality') {
        await renderDecisionReview(generation);
      } else if (view === 'safety') {
        await renderSafetyReport(generation);
      } else if (view === 'approvals') {
        await renderApprovals(generation);
      } else if (view === 'revenue') {
        await renderRevenue(generation);
      } else if (view === 'staff') {
        await renderStaff(generation);
      } else if (view === 'rider') {
        await renderRiderDetail(detailRiderId, generation);
      } else {
        await renderSystem(generation);
      }
      if (isCurrentRender(generation)) {
        displayedKey = key;
        if (view === 'moderation' && inboxFocusTarget) {
          // Match data values as strings, not interpolated CSS selectors.
          const { type, id } = inboxFocusTarget;
          const attribute = type === 'rider_report' ? 'reportId' : 'postId';
          const target = [...pageEl.querySelectorAll(type === 'rider_report' ? '[data-report-id]' : '[data-post-id]')]
            .find((element) => element.dataset[attribute] === id);
          if (target) {
            target.setAttribute('tabindex', '-1');
            target.focus({ preventScroll: true });
            target.scrollIntoView({ block: 'start', behavior: 'auto' });
          } else {
            // A 404 has its own explicit unavailable state. Never infer a
            // resolved or moved case from a bounded queue's missing item.
            const unavailable = pageEl.querySelector('[data-selected-unavailable]');
            if (unavailable) unavailable.focus({ preventScroll: true });
          }
        }
        if (focusReportingWindowAfterNextRender) {
          focusReportingWindowAfterNextRender = false;
          pageEl.querySelector('.reporting-range-select')?.focus({ preventScroll: true });
        }
        if (focusHeading && (document.activeElement === document.body || document.activeElement === menuToggle || document.activeElement?.closest('.nav') || document.activeElement?.closest('.sidebar-search-slot') || document.activeElement?.closest('.brand-actions'))) {
          pageEl.querySelector('.page-title')?.focus({ preventScroll: true });
        }
      }
    } catch (error) {
      if (!isCurrentRender(generation)) return;
      inboxFocusTarget = null;
      if (refreshing && !(error instanceof ApiError && (error.status === 401 || error.status === 403))) {
        flash('Couldn’t refresh this section. Showing the last loaded data; try refreshing again.', 'warning');
        return;
      }
      displayedKey = null;
      if (error instanceof ApiError && error.code === 'permission_required') {
        pageEl.replaceChildren(pageHeader(VIEW_TITLES[view], null), el('div', { class: 'card' }, [emptyState('lock', 'Your role doesn’t include this page', 'Ask an admin if you need it.')]));
      } else if (error instanceof ApiError && error.status === 403) {
        notice('lock', 'This account is not staff', 'Ask an admin to give your account a staff role, then reload.');
      } else if (error instanceof ApiError && error.status === 401) {
        // Same as at start-up: forget the dead session and offer Staff sign-in here.
        clearInterval(notifyTimer);
        notifyEl.hidden = true;
        clearStaffSession();
        renderStaffSignIn('Your session has expired. Please sign in again.');
      } else {
        const retry = el('button', { type: 'button', class: 'button button-primary', text: 'Retry' });
        retry.addEventListener('click', () => void render());
        pageEl.replaceChildren(pageHeader(VIEW_TITLES[view], null), el('div', { class: 'card' }, [
          loadFailure(error),
          el('div', { class: 'retry-action' }, [retry]),
        ]));
      }
    } finally {
      if (isCurrentRender(generation)) { setBusy(false); watchPageTitle(); }
    }
  }

  /** Phones: the top bar names the page only after its heading scrolls away. */
  let titleObserver = null;
  function watchPageTitle() {
    titleObserver?.disconnect();
    const heading = pageEl.querySelector('.page-title');
    if (!heading || typeof IntersectionObserver !== 'function') { appEl.classList.add('title-scrolled'); return; }
    titleObserver = new IntersectionObserver(([entry]) => {
      appEl.classList.toggle('title-scrolled', !entry.isIntersecting);
    }, { rootMargin: '-64px 0px 0px 0px' });
    titleObserver.observe(heading);
  }

  /** Why a page couldn't load, in words that point at the real cause: the
   *  connection, a busy server, or a fault on our side. */
  function loadFailure(error) {
    if (!(error instanceof ApiError)) return emptyState('wifiOff', 'Couldn’t reach the server', 'Check your connection and try again.');
    if (error.status === 429) return emptyState('alert', 'Too many requests just now', 'Wait a moment, then try again.');
    if (error.status === 404) return emptyState('alert', 'This record no longer exists', 'It may have been deleted. Go back and refresh the list.');
    if (error.status >= 500) return emptyState('alert', 'Something went wrong on our side', 'Try again in a moment. If it keeps happening, check System for an outage.');
    return emptyState('alert', 'Couldn’t load this section', 'Try again. If it keeps happening, check System for an outage.');
  }

  /** The tab title: the page, with the number of new items first when there are any. */
  let baseTitle = document.title;
  let unseenForTitle = 0;
  function setPageTitle(title) {
    baseTitle = title;
    document.title = unseenForTitle ? `(${unseenForTitle > 9 ? '9+' : unseenForTitle}) ${title}` : title;
  }

  // ---------------------------------------------------------------- Drafts
  // Text a staff member has typed on the page (a note, a reason, a reply)
  // is never thrown away silently by changing page or refreshing.
  let draftFields = new WeakSet();
  document.addEventListener('input', (event) => {
    if (event.target?.matches?.('textarea') && pageEl.contains(event.target)) draftFields.add(event.target);
  }, true);
  function hasUnsavedDraft() {
    return [...pageEl.querySelectorAll('textarea')]
      .some((field) => draftFields.has(field) && field.value.trim() && field.getClientRects().length > 0);
  }
  /** Asks before discarding typed text; resolves true to go ahead. */
  function confirmLeaveDraft() {
    if (!hasUnsavedDraft()) return Promise.resolve(true);
    return new Promise((resolve) => {
      const keep = el('button', { type: 'button', class: 'button button-primary', text: 'Keep editing' });
      const discard = el('button', { type: 'button', class: 'button', text: 'Discard' });
      const dialog = el('dialog', { class: 'dialog', 'aria-labelledby': 'draftTitle' }, [el('div', { class: 'dialog-body' }, [
        el('h2', { class: 'card-title', id: 'draftTitle', text: 'Discard what you’ve typed?' }),
        el('p', { class: 'card-description', text: 'Your note on this page hasn’t been saved.' }),
        el('div', { class: 'actions' }, [discard, keep]),
      ])]);
      let result = false;
      keep.addEventListener('click', () => dialog.close());
      discard.addEventListener('click', () => { result = true; dialog.close(); });
      dialog.addEventListener('close', () => {
        dialog.remove();
        if (result) draftFields = new WeakSet();
        resolve(result);
      });
      document.body.append(dialog);
      dialog.showModal();
      keep.focus();
    });
  }
  window.addEventListener('beforeunload', (event) => {
    if (hasUnsavedDraft()) { event.preventDefault(); event.returnValue = ''; }
  });

  function selectView(hash) {
    const next = parseHash(hash);
    if ((next.view === 'overview' && hash !== 'overview' && hash !== '')
      || (me && !allowed(VIEW_PERMISSIONS[next.view]))) {
      history.replaceState(null, '', `#${viewHash()}`);
      return;
    }
    if (next.view === view && next.riderId === detailRiderId && next.caseId === detailCaseId) return;
    if (hasUnsavedDraft()) {
      // Stay put (and keep the address) until the staff member decides.
      history.replaceState(null, '', `#${viewHash()}`);
      void confirmLeaveDraft().then((leave) => { if (leave) selectView(hash); });
      return;
    }
    if (next.view !== 'moderation') inboxFocusTarget = null;
    view = next.view;
    detailRiderId = next.riderId;
    detailCaseId = next.caseId;
    focusHeadingOnNextRender = true;
    if (location.hash !== `#${viewHash()}`) history.pushState(null, '', `#${viewHash()}`);
    window.scrollTo(0, 0);
    void render();
  }

  // Phones: the sections are in a side menu. It closes on a choice, a tap
  // outside or Escape, and gives focus back to the menu button.
  const appEl = document.querySelector('.app');
  const menuToggle = document.getElementById('menuToggle');
  const menuBackdrop = document.getElementById('menuBackdrop');
  const drawerClose = document.getElementById('drawerClose');
  const drawerPanel = document.getElementById('sidebarPanel');
  const drawerBackground = [appEl.querySelector('.brand'), appEl.querySelector('.main')];
  function setMenu(open) {
    appEl.classList.toggle('menu-open', open);
    document.body.classList.toggle('menu-visible', open);
    menuBackdrop.hidden = !open;
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (open) {
      drawerPanel.setAttribute('role', 'dialog');
      drawerPanel.setAttribute('aria-modal', 'true');
      drawerPanel.setAttribute('aria-label', 'Staff operations');
      (navEl.querySelector('[aria-current="page"]')
        || navEl.querySelector('[data-view]:not([hidden])')
        || drawerClose).focus();
    } else {
      drawerPanel.removeAttribute('role');
      drawerPanel.removeAttribute('aria-modal');
      drawerPanel.removeAttribute('aria-label');
    }
    for (const background of drawerBackground) background.inert = open;
  }
  menuToggle.addEventListener('click', () => {
    const open = !appEl.classList.contains('menu-open');
    setMenu(open);
    if (!open) menuToggle.focus();
  });
  menuBackdrop.addEventListener('click', () => { setMenu(false); menuToggle.focus(); });
  drawerClose.addEventListener('click', () => { setMenu(false); menuToggle.focus(); });
  document.addEventListener('keydown', (event) => {
    if (!appEl.classList.contains('menu-open')) return;
    if (event.key === 'Escape') { setMenu(false); menuToggle.focus(); return; }
    if (event.key !== 'Tab') return;
    // Include footer links as well as buttons in the mobile focus loop.
    // Installed-app entry links and Staff sign-out are keyboard-reachable.
    const focusables = [...document.querySelectorAll(
      '.sidebar-panel button:not([disabled]), .sidebar-panel a[href], .sidebar-panel input:not([disabled])',
    )].filter((element) => !element.closest('[hidden]') && element.getClientRects().length > 0);
    if (!focusables.length) return;
    // WebKit can skip links during native Tab navigation, depending on
    // keyboard settings. Inside the modal, use the same order for every item.
    const current = focusables.indexOf(document.activeElement);
    const next = event.shiftKey
      ? (current <= 0 ? focusables.length - 1 : current - 1)
      : (current + 1) % focusables.length;
    event.preventDefault();
    focusables[next].focus();
  });
  for (const tab of navEl.querySelectorAll('[data-group-tab]')) tab.addEventListener('click', () => {
    const first = sectionPages(tab.dataset.groupTab)[0];
    if (first) selectView(first.dataset.view);
  });
  for (const button of navEl.querySelectorAll('[data-view]')) button.addEventListener('click', () => {
    if (appEl.classList.contains('menu-open')) { setMenu(false); menuToggle.focus(); }
    selectView(button.dataset.view);
  });
  // Links to a rider (#rider/<id>) open their page.
  pageEl.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[data-rider-link]');
    if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    selectView(`rider/${link.dataset.riderLink}`);
  });
  window.addEventListener('hashchange', () => selectView(location.hash.slice(1)));
  window.addEventListener('popstate', () => selectView(location.hash.slice(1)));

  // Command search only offers authorised sections and the existing rider lookup API.
  // All rider data remains text-only, never interpolated into HTML.
  const searchDialog = document.getElementById('globalSearchDialog');
  const searchInput = document.getElementById('globalSearchInput');
  const searchSectionResults = document.getElementById('globalSearchSections');
  const searchRiderResults = document.getElementById('globalSearchRiders');
  const searchStatus = document.getElementById('globalSearchStatus');
  const desktopSearchTrigger = document.getElementById('globalSearchTrigger');
  const mobileSearchTrigger = document.getElementById('globalSearchMobile');
  const workspaceSearchTrigger = document.getElementById('workspaceSearchTrigger');
  let searchOpener = null;
  let searchTimer = null;
  let searchGeneration = 0;

  function searchOption(title, subtitle, type, navigate) {
    const option = el('button', { type: 'button', class: 'search-result' }, [
      el('span', { class: 'search-result-main' }, [
        el('span', { class: 'search-result-title', text: title }),
        subtitle ? el('span', { class: 'search-result-sub', text: subtitle }) : null,
      ]),
      el('span', { class: 'search-result-type', text: type }),
    ]);
    option.addEventListener('click', () => {
      searchDialog.close();
      navigate();
    });
    return option;
  }
  function searchGroup(label, results) {
    if (results.length === 0) return [];
    return [el('div', { class: 'search-result-group', text: label }), ...results];
  }
  function updateCommandSearch() {
    const generation = ++searchGeneration;
    clearTimeout(searchTimer);
    const term = searchInput.value.trim();
    const normalized = term.toLowerCase();
    const sections = [...navEl.querySelectorAll('[data-view]')]
      .filter((button) => !button.hidden && (!term || VIEW_TITLES[button.dataset.view].toLowerCase().includes(normalized)))
      .map((button) => searchOption(VIEW_TITLES[button.dataset.view], 'Open dashboard section', 'Page', () => selectView(button.dataset.view)));
    searchSectionResults.replaceChildren(...searchGroup('Pages', sections));
    searchRiderResults.replaceChildren();
    if (!allowed('view_riders')) {
      searchStatus.textContent = sections.length ? '' : 'No matching sections are available to your role.';
      return;
    }
    if (term.length < 2) {
      searchStatus.textContent = 'Enter at least two characters to search rider accounts.';
      return;
    }
    searchStatus.textContent = 'Searching rider accounts…';
    searchTimer = setTimeout(async () => {
      try {
        const response = await api('GET', '/admin/riders?limit=8&q=' + encodeURIComponent(term));
        if (!searchDialog.open || generation !== searchGeneration) return;
        const riders = Array.isArray(response.riders) ? response.riders : [];
        const options = riders.filter((rider) => typeof rider.riderId === 'string' && /^rider_[A-Za-z0-9_-]{1,58}$/.test(rider.riderId)).map((rider) =>
          searchOption(rider.displayName || rider.username || rider.handle || rider.riderId,
            [rider.handle, rider.riderId].filter(Boolean).join(' · '),
            'Rider', () => selectView('rider/' + rider.riderId)));
        searchRiderResults.replaceChildren(...searchGroup('Rider accounts', options));
        searchStatus.textContent = options.length ? '' : 'No matching riders found.';
      } catch (error) {
        if (!searchDialog.open || generation !== searchGeneration) return;
        searchStatus.textContent = error instanceof ApiError && (error.status === 401 || error.status === 403)
          ? 'Your staff access has changed. Refresh the dashboard to continue.'
          : 'Rider search is unavailable. You can still open a dashboard section.';
      }
    }, 220);
  }
  function openCommandSearch(trigger) {
    // Never cover a password confirmation or another sensitive staff action.
    if (!me || searchDialog.open || document.querySelector('dialog[open]')) return;
    searchOpener = appEl.classList.contains('menu-open') ? mobileSearchTrigger : trigger;
    if (appEl.classList.contains('menu-open')) setMenu(false);
    searchInput.value = '';
    searchDialog.showModal();
    updateCommandSearch();
    searchInput.focus();
  }
  desktopSearchTrigger.addEventListener('click', () => openCommandSearch(desktopSearchTrigger));
  mobileSearchTrigger.addEventListener('click', () => openCommandSearch(mobileSearchTrigger));
  workspaceSearchTrigger.addEventListener('click', () => openCommandSearch(workspaceSearchTrigger));
  document.getElementById('globalSearchClose').addEventListener('click', () => searchDialog.close());
  searchInput.addEventListener('input', updateCommandSearch);
  // One predictable keyboard path through both authorised page and rider
  // results. Native buttons retain Tab/Shift+Tab and Enter/Space semantics.
  // Home/End in the search field keep their normal text-editing behaviour.
  searchDialog.addEventListener('keydown', (event) => {
    const key = event.key;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    const options = [...searchDialog.querySelectorAll('.search-result')]
      .filter((option) => !option.disabled && option.getClientRects().length > 0);
    if (!options.length) return;
    const inSearchField = document.activeElement === searchInput;
    const index = options.indexOf(document.activeElement);
    if (!inSearchField && index === -1) return;
    if (inSearchField && (key === 'Home' || key === 'End')) return;

    const next = key === 'Home' ? options[0]
      : key === 'End' ? options[options.length - 1]
      : key === 'ArrowDown' ? options[index < 0 ? 0 : (index + 1) % options.length]
      : index < 0 ? options[options.length - 1]
      : index === 0 ? searchInput : options[index - 1];
    event.preventDefault();
    next.focus();
    if (next !== searchInput) next.scrollIntoView({ block: 'nearest' });
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    const first = searchDialog.querySelector('.search-result');
    if (first) { event.preventDefault(); first.click(); }
  });
  searchDialog.addEventListener('close', () => {
    ++searchGeneration;
    clearTimeout(searchTimer);
    if (searchOpener?.isConnected && searchOpener.getClientRects().length) searchOpener.focus();
    searchOpener = null;
  });
  // Some mobile Chromium/tablet configurations do not automatically dismiss
  // a modal <dialog> on a simulated hardware Escape key. Handle it explicitly
  // before the sidebar's own Escape listener and leave other dialogs alone.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !searchDialog.open) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    searchDialog.close();
  }, true);
  document.addEventListener('keydown', (event) => {
    if (searchDialog.open || !me || event.altKey) return;
    const editable = event.target?.closest?.('input, textarea, select, [contenteditable="true"]');
    if (((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')
      || (event.key === '/' && !event.metaKey && !event.ctrlKey && !editable)) {
      event.preventDefault();
      openCommandSearch(innerWidth < 900 ? mobileSearchTrigger : desktopSearchTrigger);
    }
  });

  // Keyboard shortcuts: "g" then a letter opens a page; r refreshes; ? lists them.
  const GO_KEYS = { o: 'overview', i: 'inbox', r: 'riders', m: 'moderation', c: 'cases', n: 'insights', v: 'revenue', a: 'audit', d: 'quality', p: 'partners', s: 'staff', y: 'system' };
  function openShortcuts() {
    const rows = [
      ...Object.entries(GO_KEYS).filter(([, target]) => allowed(VIEW_PERMISSIONS[target]))
        .map(([key, target]) => [['g', key], `Open ${VIEW_TITLES[target]}`]),
      [['/'], 'Search pages and riders'],
      [['Ctrl', 'K'], 'Search, from anywhere'],
      [['r'], 'Refresh this page'],
      [['?'], 'Show these shortcuts'],
    ];
    const dialog = el('dialog', { class: 'dialog shortcuts-dialog', 'aria-labelledby': 'shortcutsTitle' });
    const close = el('button', { type: 'button', class: 'button', text: 'Close' });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove());
    dialog.append(el('div', { class: 'dialog-body' }, [
      el('h2', { id: 'shortcutsTitle', class: 'card-title', text: 'Keyboard shortcuts' }),
      el('dl', { class: 'shortcut-list' }, rows.flatMap(([keys, label]) => [
        el('dt', {}, keys.flatMap((key, i) => [i ? el('span', { class: 'shortcut-then', text: key === 'K' ? '+' : 'then' }) : null, el('kbd', { text: key })]).filter(Boolean)),
        el('dd', { text: label }),
      ])),
      el('div', { class: 'actions' }, [close]),
    ]));
    document.body.append(dialog);
    dialog.showModal();
    close.focus();
  }
  let goPressedAt = 0;
  document.addEventListener('keydown', (event) => {
    if (!me || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
    if (document.querySelector('dialog[open]') || appEl.classList.contains('menu-open')) return;
    if (event.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const key = event.key.toLowerCase();
    if (goPressedAt && Date.now() - goPressedAt < 1500) {
      goPressedAt = 0;
      const target = GO_KEYS[key];
      if (target && allowed(VIEW_PERMISSIONS[target])) { event.preventDefault(); selectView(target); }
      return;
    }
    goPressedAt = 0;
    if (key === 'g') goPressedAt = Date.now();
    else if (event.key === '?') { event.preventDefault(); openShortcuts(); }
    else if (key === 'r' && !event.shiftKey) { event.preventDefault(); void render(); }
  });

  refreshMobile.addEventListener('click', () => void confirmLeaveDraft().then((go) => { if (go) void render(); }));

  // Wide tables scroll sideways on small screens. Fade whichever edge has more
  // columns beyond it, so staff can tell there is more to see.
  function updateScrollFade(box) {
    const max = box.scrollWidth - box.clientWidth;
    box.classList.toggle('fade-end', max > 1 && box.scrollLeft < max - 1);
    // A pinned first column stays in place, so only the far edge fades.
    box.classList.toggle('fade-start', max > 1 && box.scrollLeft > 1 && !box.classList.contains('pin-first'));
  }
  let fadeFrame = 0;
  function updateScrollFades() {
    cancelAnimationFrame(fadeFrame);
    fadeFrame = requestAnimationFrame(() => {
      for (const box of pageEl.querySelectorAll('.table-scroll')) updateScrollFade(box);
    });
  }
  new MutationObserver(updateScrollFades).observe(pageEl, { childList: true, subtree: true });
  pageEl.addEventListener('scroll', (event) => {
    if (event.target instanceof Element && event.target.classList.contains('table-scroll')) updateScrollFade(event.target);
  }, true);
  // Closed <details> report sections don't lay out their tables until opened.
  pageEl.addEventListener('toggle', updateScrollFades, true);

  let resizeTimer;
  window.addEventListener('resize', () => {
    if (innerWidth >= 900 && appEl.classList.contains('menu-open')) setMenu(false);
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      for (const chart of pageEl.querySelectorAll('.chart-card')) chart.redraw?.();
      updateScrollFades();
    }, 150);
  });

  // ---------------------------------------------------- Staff PWA updates
  // Check on launch, foreground/resume and while open. A waiting worker only
  // activates automatically when there are no unsaved staff edits or dialogs.
  // This manager never touches session storage, tokens or privileged API data.
  function setupStaffAutoUpdates() {
    if (!IS_STAFF_PWA || !('serviceWorker' in navigator)) return;
    const workers = navigator.serviceWorker;
    const MIN_CHECK_MS = 60 * 1000;
    const PERIODIC_CHECK_MS = 15 * 60 * 1000;
    const SAFE_IDLE_MS = 20 * 1000;
    let registration = null;
    let lastCheck = 0;
    let lastInteraction = 0;
    let deferred = false;
    let applying = false;
    let reloadRequired = false;
    let reloading = false;
    let manualActivation = false;
    let hadController = Boolean(workers.controller);
    const touched = new WeakSet();
    const label = el('span', { class: 'staff-update-message', text: 'Staff app update ready.' });
    const update = el('button', { type: 'button', class: 'button button-primary staff-update-apply', text: 'Update now' });
    const later = el('button', { type: 'button', class: 'button staff-update-later', text: 'Later' });
    const notice = el('div', { class: 'staff-update-banner', role: 'status', hidden: true }, [
      el('div', { class: 'staff-update-content' }, [
        el('strong', { text: 'App update available' }), label,
      ]),
      el('div', { class: 'staff-update-actions' }, [update, later]),
    ]);
    document.body.append(notice);
    const editor = (node) => node?.matches?.('input, textarea, select, [contenteditable="true"]');
    const track = (event) => {
      if (editor(event.target)) touched.add(event.target);
      lastInteraction = Date.now();
    };
    document.addEventListener('input', track, true);
    document.addEventListener('change', track, true);
    document.addEventListener('keydown', () => { lastInteraction = Date.now(); }, true);
    document.addEventListener('pointerdown', (event) => {
      if (!event.target.closest?.('.staff-update-banner')) lastInteraction = Date.now();
    }, { passive: true, capture: true });

    const editing = () => {
      if (document.querySelector('dialog[open]') || pageEl.getAttribute('aria-busy') === 'true') return true;
      if (document.querySelector('.staff-login-form button[type="submit"]:disabled')) return true;
      // A form that has been replaced by a successful save is no longer dirty.
      // Ignore global search controls in a closed dialog.
      return [...document.querySelectorAll('input, textarea, select, [contenteditable="true"]')]
        .some((node) => touched.has(node) && node.getClientRects().length > 0 &&
          (!node.closest('dialog') || node.closest('dialog').open) &&
          (node.matches('select') || String(node.value ?? node.textContent ?? '').trim().length > 0));
    };
    const safe = () => navigator.onLine !== false &&
      document.visibilityState === 'visible' && !deferred &&
      Date.now() - lastInteraction >= SAFE_IDLE_MS && !editing();
    const show = () => {
      label.textContent = editing()
        ? 'Finish or save your edits first, or choose Update now to confirm a reload.'
        : 'The latest dashboard is downloaded. Your staff session will be checked again after the update.';
      notice.hidden = false;
    };
    const refresh = () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    };
    const requestActivation = (force = false) => {
      if (!registration?.waiting || applying || !workers.controller) return;
      if (!force && !safe()) { if (!deferred) show(); return; }
      if (force && editing() && !window.confirm('Updating now may discard unsaved staff changes. Update anyway?')) return;
      if (force) manualActivation = true;
      applying = true;
      notice.hidden = true;
      try {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } catch {
        applying = false;
        manualActivation = false;
        show();
      }
    };
    const considerUpdate = () => {
      if (reloading) return;
      if (reloadRequired) {
        if (safe()) refresh();
        else if (!deferred) show();
      } else if (registration?.waiting && workers.controller) {
        requestActivation();
      }
    };
    update.addEventListener('click', () => {
      if (reloadRequired) {
        if (editing() && !window.confirm('Updating now may discard unsaved staff changes. Update anyway?')) return;
        refresh();
      } else requestActivation(true);
    });
    later.addEventListener('click', () => {
      deferred = true;
      notice.hidden = true;
    });
    workers.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = Boolean(workers.controller); return; }
      if (!workers.controller || reloading) return;
      applying = false;
      reloadRequired = true;
      if (manualActivation) refresh();
      else considerUpdate();
    });
    const watchInstall = (worker) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && workers.controller) considerUpdate();
      });
    };
    const check = async (force = false) => {
      if (!registration || navigator.onLine === false || document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (!force && now - lastCheck < MIN_CHECK_MS) { considerUpdate(); return; }
      lastCheck = now;
      try { await registration.update(); } catch { /* Offline: use the existing Staff shell. */ }
      considerUpdate();
    };
    const resume = () => {
      deferred = false;
      void check();
      considerUpdate();
    };
    window.addEventListener('pageshow', resume);
    window.addEventListener('focus', () => void check());
    window.addEventListener('online', () => void check(true));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') resume();
    });
    // iOS may suspend timers when the installed app is backgrounded. Foreground
    // listeners above are the essential path; this handles long open sessions.
    setInterval(() => {
      considerUpdate();
      if (Date.now() - lastCheck >= PERIODIC_CHECK_MS) void check();
    }, 60 * 1000);
    workers.register('./sw.js', { scope: './', updateViaCache: 'none' }).then((result) => {
      registration = result;
      result.addEventListener('updatefound', () => watchInstall(result.installing));
      watchInstall(result.installing);
      considerUpdate();
      void check(true);
    }).catch(() => { /* Staff sign-in still works online without offline support. */ });
  }

  // Browser installation is optional; iOS uses Share > Add to Home Screen.
  // No prompt is fired without an explicit user click.
  let installPrompt = null;
  const installControls = new Set();
  window.addEventListener('beforeinstallprompt', (event) => {
    if (!IS_STAFF_PWA) return;
    event.preventDefault();
    installPrompt = event;
    for (const button of installControls) button.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    for (const button of installControls) button.hidden = true;
  });
  function installButton() {
    const button = el('button', {
      type: 'button', class: 'button staff-install-button', hidden: !installPrompt,
      text: 'Install staff app',
    });
    installControls.add(button);
    button.addEventListener('click', async () => {
      if (!installPrompt) return;
      const prompt = installPrompt;
      installPrompt = null;
      for (const control of installControls) control.hidden = true;
      await prompt.prompt();
    });
    return button;
  }
  function clearStaffSession() {
    clearPrivateCaseFollowUps();
    // Invalidate any in-flight queue/profile render before hiding staff data.
    ++renderGeneration;
    displayedKey = null;
    session = null;
    me = null;
    try { localStorage.removeItem(STAFF_SESSION_KEY); } catch { /* no-op */ }
    // Do not silently reenter staff mode through an old rider login
    // after signing out of the Operations Hub.
    try { sessionStorage.setItem(STAFF_SIGNED_OUT_KEY, '1'); } catch { /* no-op */ }
  }
  function renderStaffSignIn(message = '') {
    navEl.hidden = true;
    // Navigation/search/refresh are inoperable until /admin/me authorises staff.
    if (appEl.classList.contains('menu-open')) setMenu(false);
    document.getElementById('menuToggle').hidden = true;
    refreshMobile.hidden = true;
    document.querySelector('.workspace-toolbar').hidden = true;
    footerEl.replaceChildren();
    const username = el('input', { class: 'input staff-login-field', type: 'text', name: 'username',
      autocomplete: 'username', maxlength: 100, required: true, 'aria-label': 'Rider Comms username', spellcheck: 'false', autocapitalize: 'off',
      placeholder: 'Your Rider Comms username' });
    const password = el('input', { class: 'input staff-login-field', type: 'password',
      name: 'password', autocomplete: 'current-password', required: true,
      'aria-label': 'Password', placeholder: 'Your password' });
    const error = el('p', { class: 'error-text', role: 'alert', text: message });
    const submit = el('button', { type: 'submit', class: 'button button-primary staff-login-submit', text: 'Sign in to Operations Hub' });
    // Shown only when the account uses two-step sign-in.
    const code = el('input', { class: 'input staff-login-field', type: 'text', name: 'code', inputmode: 'numeric',
      autocomplete: 'one-time-code', maxlength: 20, 'aria-label': 'Authenticator or recovery code', placeholder: '6-digit code' });
    const codeLabel = el('label', { class: 'staff-login-label', hidden: true }, ['Authenticator code', code]);
    const passkey = el('button', { type: 'submit', class: 'button', text: 'Use a passkey instead', hidden: true });
    const form = el('form', { class: 'staff-login-form', novalidate: true }, [
      el('label', { class: 'staff-login-label' }, ['Username', username]),
      el('label', { class: 'staff-login-label' }, ['Password', password]),
      codeLabel,
      error,
      submit,
      passkey,
    ]);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!username.value.trim() || !password.value) {
        error.textContent = 'Enter your username and password.';
        return;
      }
      const usePasskey = event.submitter === passkey && !passkey.hidden;
      submit.disabled = passkey.disabled = true;
      error.textContent = '';
      try {
        const base = { username: username.value.trim(), password: password.value, deviceName: 'Rider Comms Staff PWA' };
        const loginRequest = extra => fetch(`${API_BASE_URL}/auth/staff-login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          credentials: 'omit', redirect: 'error', cache: 'no-store',
          body: JSON.stringify({ ...base, ...extra }),
        });
        let login;
        if (usePasskey) {
          const begin = await loginRequest({ passkey: 'begin' });
          if (!begin.ok) throw new ApiError(begin.status, 'passkey_unavailable');
          const { options } = await begin.json();
          const key = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) });
          if (!key) throw new Error('Passkey was cancelled.');
          login = await loginRequest({ passkey: 'verify', credential: key.toJSON() });
        } else {
          login = await loginRequest(codeLabel.hidden ? {} : { code: code.value.trim() });
        }
        const body = await login.json().catch(() => ({}));
        if (body.error === 'mfa_required') passkey.hidden = !(body.passkeyAvailable === true && staffPasskeysSupported());
        if (!login.ok) throw new ApiError(login.status, body.error);
        if (typeof body.token !== 'string' || typeof body.riderId !== 'string') {
          throw new Error('Invalid staff login response');
        }
        // Recheck the live permissions before storing the new token locally.
        const check = await fetch(`${API_BASE_URL}/admin/me`, {
          headers: { Authorization: `Bearer ${body.token}` },
          credentials: 'omit', redirect: 'error', cache: 'no-store',
        });
        if (!check.ok) {
          await fetch(`${API_BASE_URL}/auth/logout`, {
            method: 'POST', headers: { Authorization: `Bearer ${body.token}` },
            credentials: 'omit', redirect: 'error', cache: 'no-store',
          }).catch(() => {});
          throw new ApiError(check.status, 'staff_only');
        }
        const identity = await check.json();
        if (!identity.role || !Array.isArray(identity.permissions)) {
          throw new Error('Invalid staff permissions response');
        }
        session = { token: body.token, riderId: body.riderId, source: 'staff' };
        try {
          localStorage.setItem(STAFF_SESSION_KEY, JSON.stringify({
            riderId: session.riderId, token: session.token,
          }));
          sessionStorage.removeItem(STAFF_SIGNED_OUT_KEY);
        } catch { /* If storage is blocked, this tab stays signed in. */ }
        password.value = '';
        footerEl.textContent = `Signed in as ${session.riderId}`;
        pageEl.replaceChildren();
        void start();
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 429) error.textContent = 'Too many attempts. Try again later.';
        else if (failure instanceof ApiError && failure.code === 'staff_only') error.textContent = 'This account does not have staff access.';
        else if (failure instanceof ApiError && failure.code === 'account_suspended') error.textContent = 'This account is suspended.';
        else if (failure instanceof ApiError && failure.code === 'mfa_encryption_unavailable') error.textContent = MFA_UNAVAILABLE;
        else if (usePasskey) {
          error.textContent = 'Passkey sign-in didn’t complete. Try again or enter an authenticator or recovery code.';
          submit.disabled = passkey.disabled = false;
          passkey.focus();
          return;
        }
        else if (failure instanceof ApiError && failure.code === 'mfa_required') {
          // Password accepted; this account also needs its authenticator code.
          codeLabel.hidden = false;
          error.textContent = 'Enter the code from your authenticator app.';
          submit.disabled = passkey.disabled = false;
          code.focus();
          return;
        }
        else if (failure instanceof ApiError && failure.code === 'invalid_code') {
          error.textContent = 'That code isn’t right, or was already used. Try the next one.';
          code.value = '';
          submit.disabled = passkey.disabled = false;
          code.focus();
          return;
        }
        else if (failure instanceof ApiError && failure.status === 401) error.textContent = 'The username or password is incorrect.';
        else error.textContent = 'Sign-in could not complete. Check your connection and try again.';
        password.value = '';
        submit.disabled = passkey.disabled = false;
        password.focus();
      }
    });
    const guide = el('p', { class: 'staff-install-guide',
      text: 'On iPhone or iPad: open this page in Safari, tap Share, then Add to Home Screen. On Android or desktop: choose Install app in your browser menu.' });
    const heading = el('h1', { class: 'staff-login-title', text: 'Your operations workspace.' });
    pageEl.replaceChildren(el('section', { class: 'staff-login-shell' }, [
      el('div', { class: 'staff-login-intro' }, [
        el('span', { class: 'staff-login-kicker', text: 'Rider Comms / Staff' }),
        heading,
        el('p', { class: 'staff-login-description',
          text: 'One secure workspace for rider support, trust and safety, and live operations. Access is based on your existing Rider Comms staff role.' }),
        IS_STAFF_PWA ? guide : el('a', { class: 'staff-install-link', href: './staff/',
          text: 'Open the installable Staff app' }),
        el('div', { class: 'staff-login-capabilities' }, [
          el('span', { class: 'staff-login-capabilities-title', text: 'Your workspace includes' }),
          el('ul', { class: 'staff-login-capabilities-list' }, [
            el('li', { text: 'Rider accounts and ride operations' }),
            el('li', { text: 'Rider Social trust and safety reviews' }),
            el('li', { text: 'Role-based staff access and platform diagnostics' }),
          ]),
        ]),
      ]),
      el('div', { class: 'card staff-login-card' }, [
        el('h2', { class: 'card-title', text: 'Staff sign in' }),
        el('p', { class: 'card-description', text: 'Use your existing Rider Comms username and password.' }),
        form,
        IS_STAFF_PWA ? installButton() : null,
      ]),
    ]));
    username.focus();
  }
  const footerRole = el('span', { class: 'footer-role' });
  const footerInstall = installButton();
  // Account row: who is signed in and their role, then compact icon actions
  // in DOM (and tab) order: open the installable app, then sign out.
  // Icon actions carry a visible label too; it shows only in the wide-screen account menu.
  const actionLabel = (text) => el('span', { class: 'action-label', 'aria-hidden': 'true', text });
  const legacyInstallLink = el('a', { class: 'staff-footer-icon-action staff-footer-install-link', href: './staff/',
    'aria-label': 'Open installable Staff app', title: 'Open installable Staff app' }, [icon('device'), actionLabel('Open the Staff app')]);
  const securityButton = el('button', { type: 'button', class: 'staff-footer-icon-action',
    'aria-label': 'Account security', title: 'Account security' }, [icon('lock'), actionLabel('Account security')]);
  securityButton.addEventListener('click', () => { setAccountMenu(false); void openSecurityDialog(); });
  // Compact rows: tighter tables and lists for people who scan long queues.
  // A per-browser preference, like the reporting period.
  const DENSITY_KEY = 'rider-comms-staff-density';
  const readDensity = () => { try { return localStorage.getItem(DENSITY_KEY) === 'compact'; } catch { return false; } };
  const applyDensity = (compact) => { document.documentElement.dataset.density = compact ? 'compact' : 'comfortable'; };
  applyDensity(readDensity());
  const densityButton = el('button', { type: 'button', class: 'staff-footer-icon-action account-density',
    'aria-label': 'Compact rows', 'aria-pressed': String(readDensity()), title: 'Compact rows' }, [icon('rows'), actionLabel('Compact rows')]);
  densityButton.addEventListener('click', () => {
    const compact = densityButton.getAttribute('aria-pressed') !== 'true';
    densityButton.setAttribute('aria-pressed', String(compact));
    applyDensity(compact);
    try { localStorage.setItem(DENSITY_KEY, compact ? 'compact' : 'comfortable'); } catch { /* Per-browser preference only. */ }
    for (const chart of pageEl.querySelectorAll('.chart-card')) chart.redraw?.();
  });
  const shortcutsButton = el('button', { type: 'button', class: 'staff-footer-icon-action account-shortcuts',
    'aria-label': 'Keyboard shortcuts', title: 'Keyboard shortcuts' }, [icon('keyboard'), actionLabel('Keyboard shortcuts')]);
  shortcutsButton.addEventListener('click', () => { setAccountMenu(false); openShortcuts(); });
  const signOutButton = el('button', { type: 'button', class: 'staff-footer-icon-action staff-signout',
    'aria-label': 'Sign out of Staff', title: 'Sign out of Staff' }, [icon('signOut'), actionLabel('Sign out')]);
  // Wide screens: the account row and its actions sit in a menu under the
  // avatar. Phones show them as the drawer's footer row, as before.
  const accountToggle = el('button', { type: 'button', class: 'account-toggle', id: 'accountMenuButton',
    'aria-label': 'Account menu', 'aria-expanded': 'false', 'aria-controls': 'accountPanel' });
  function setAccountMenu(open, { restoreFocus = false } = {}) {
    footerEl.classList.toggle('is-open', open);
    accountToggle.setAttribute('aria-expanded', String(open));
    if (open) footerEl.querySelector('.account-panel :is(button, a[href]):not([hidden])')?.focus();
    else if (restoreFocus) accountToggle.focus();
  }
  accountToggle.addEventListener('click', () => setAccountMenu(!footerEl.classList.contains('is-open')));
  document.addEventListener('click', (event) => {
    if (footerEl.classList.contains('is-open') && !footerEl.contains(event.target)) setAccountMenu(false);
  });
  footerEl.addEventListener('focusout', (event) => {
    if (footerEl.classList.contains('is-open') && event.relatedTarget && !footerEl.contains(event.relatedTarget)) setAccountMenu(false);
  });
  footerEl.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && footerEl.classList.contains('is-open')) {
      event.stopPropagation();
      setAccountMenu(false, { restoreFocus: true });
    }
  });
  const footerIdentity = (name, handle = '') => footerEl.replaceChildren(
    (accountToggle.replaceChildren(el('span', { class: 'staff-footer-avatar', 'aria-hidden': 'true', text: initials(name) })), accountToggle),
    el('div', { class: 'account-panel', id: 'accountPanel' }, [
    el('div', { class: 'staff-footer-account' }, [
      el('span', { class: 'staff-footer-avatar', 'aria-hidden': 'true', text: initials(name) }),
      el('div', { class: 'staff-footer-who' }, [
        el('span', { class: 'staff-footer-name' }, [
          el('span', { class: 'visually-hidden', text: 'Signed in as ' }),
          name,
          handle ? el('span', { class: 'visually-hidden', text: ' · ' + handle }) : null,
        ]),
        // The handle is read out with the name; visually the role is enough.
        el('span', { class: 'staff-footer-meta' }, [footerRole]),
      ]),
    ]),
    el('div', { class: 'staff-footer-actions' }, [IS_STAFF_PWA ? footerInstall : legacyInstallLink, securityButton, densityButton, shortcutsButton, signOutButton]),
    ]),
  );
  signOutButton.addEventListener('click', async () => {
    signOutButton.disabled = true;
    const active = session;
    clearStaffSession();
    // Remove sensitive records from the screen immediately, even if server
    // sign-out is slow or the device loses connectivity.
    navEl.hidden = true;
    footerEl.replaceChildren();
    pageEl.replaceChildren(el('div', { class: 'card notice' }, [
      emptyState('lock', 'Signing out', 'Closing the staff workspace on this device.'),
    ]));
    // Signing out of this admin view must not revoke a separate rider-app
    // session used for navigation. Revoke only tokens issued for Staff.
    if (active?.source === 'staff') {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        await fetch(`${API_BASE_URL}/auth/logout`, {
          method: 'POST', headers: { Authorization: `Bearer ${active.token}` },
          credentials: 'omit', redirect: 'error', cache: 'no-store',
          signal: controller.signal,
        });
      } catch { /* Local sign-out still removes the bearer token. */ }
      finally { clearTimeout(timeout); }
    }
    location.reload();
  });
  setupStaffAutoUpdates();
  if (!session) {
    renderStaffSignIn();
    return;
  }
  footerIdentity(session.riderId);
  api('GET', `/riders/${encodeURIComponent(session.riderId)}/profile`).then((profile) => {
    const name = profile?.displayName || profile?.handle;
    if (name && session) {
      staffDisplayName = name;
      footerIdentity(name, profile.handle && profile.displayName ? profile.handle : '');
      document.querySelector('[data-welcome-name]')?.replaceChildren(name);
    }
  }).catch(() => {});

  // The role decides which pages appear; the backend enforces it either way.
  async function start() {
    try {
      me = await api('GET', '/admin/me');
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) {
        clearStaffSession();
        renderStaffSignIn('This account does not have staff access.');
      } else if (error instanceof ApiError && error.status === 401) {
        clearStaffSession();
        renderStaffSignIn('Your session has expired. Please sign in again.');
      }
      else {
        const retry = el('button', { type: 'button', class: 'button button-primary', text: 'Try again' });
        retry.addEventListener('click', () => void start());
        pageEl.replaceChildren(el('div', { class: 'card notice' }, [
          emptyState('wifiOff', 'Couldn’t reach the server', 'Check your connection and try again.'),
          el('div', { class: 'retry-action' }, [retry]),
        ]));
      }
      return;
    }
    document.getElementById('menuToggle').hidden = false;
    refreshMobile.hidden = false;
    document.querySelector('.workspace-toolbar').hidden = false;
    for (const button of navEl.querySelectorAll('[data-view]')) button.hidden = !allowed(button.dataset.permission);
    for (const tab of navEl.querySelectorAll('[data-group-tab]')) tab.hidden = sectionPages(tab.dataset.groupTab).length === 0;
    for (const group of navEl.querySelectorAll('[data-nav-group]')) {
      group.hidden = ![...group.querySelectorAll('[data-view]')].some((button) => !button.hidden);
    }
    document.querySelector('.sidebar-search-slot').hidden = false;
    document.getElementById('globalSearchTrigger').hidden = false;
    document.getElementById('globalSearchMobile').hidden = false;
    workspaceSearchTrigger.hidden = false;
    footerRole.replaceChildren(roleBadge(me.role));
    if (!footerEl.contains(footerRole)) footerIdentity(session.riderId);
    if (!allowed(VIEW_PERMISSIONS[view])) {
      view = VIEWS.find((candidate) => allowed(VIEW_PERMISSIONS[candidate])) ?? 'system';
      detailRiderId = null;
      detailCaseId = null;
      history.replaceState(null, '', `#${view}`);
    }
    navEl.hidden = false;
    void render();
    startNotifications();
  }

  // ------------------------------------------------------------ Notifications
  // A background check every minute while the page is visible. It reads only
  // queue summaries this role may already see; nothing is stored but the time
  // the panel was last opened, on this device.
  const notifyEl = document.getElementById('notify');
  const notifyButton = document.getElementById('notifyButton');
  const notifyPanel = document.getElementById('notifyPanel');
  const notifyCount = document.getElementById('notifyCount');
  const seenKey = () => `rider-comms-staff-notify-seen-${session?.riderId ?? ''}`;
  const readSeen = () => { try { return Number(localStorage.getItem(seenKey())) || 0; } catch { return 0; } };
  let notifyItems = [];
  let notifyTimer = null;
  function setNotifyPanel(open, { restoreFocus = false } = {}) {
    notifyPanel.hidden = !open;
    notifyButton.setAttribute('aria-expanded', String(open));
    if (open) {
      try { localStorage.setItem(seenKey(), String(Date.now())); } catch { /* Per-device only. */ }
      notifyCount.hidden = true;
      unseenForTitle = 0;
      setPageTitle(baseTitle);
      notifyPanel.querySelector('button')?.focus();
    } else if (restoreFocus) notifyButton.focus();
  }
  notifyButton.addEventListener('click', () => setNotifyPanel(notifyPanel.hidden));
  document.addEventListener('click', (event) => { if (!notifyPanel.hidden && !notifyEl.contains(event.target)) setNotifyPanel(false); });
  notifyEl.addEventListener('focusout', (event) => {
    if (!notifyPanel.hidden && event.relatedTarget && !notifyEl.contains(event.relatedTarget)) setNotifyPanel(false);
  });
  notifyEl.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !notifyPanel.hidden) { event.stopPropagation(); setNotifyPanel(false, { restoreFocus: true }); }
  });
  function drawNotifications(newCount) {
    const entry = ({ title, detail, tone, target, prepare }) => {
      const button = el('button', { type: 'button', class: 'notify-item', dataset: { tone } }, [
        el('span', { class: 'notify-item-title', text: title }),
        detail ? el('span', { class: 'notify-item-detail', text: detail }) : null,
      ]);
      button.addEventListener('click', () => { setNotifyPanel(false); prepare?.(); selectView(target); });
      return button;
    };
    notifyPanel.replaceChildren(
      el('div', { class: 'notify-head' }, [el('strong', { text: 'Notifications' }), el('span', { class: 'notify-updated', text: 'Checked ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })]),
      ...(notifyItems.length ? notifyItems.map(entry) : [el('p', { class: 'notify-empty', text: 'You’re all caught up.' })]),
    );
    notifyCount.hidden = !newCount;
    notifyCount.textContent = newCount > 9 ? '9+' : String(newCount);
    // The browser tab shows new items too, so a background tab still says so.
    unseenForTitle = newCount;
    setPageTitle(baseTitle);
    notifyButton.setAttribute('aria-label', newCount ? `Notifications, ${newCount} new` : 'Notifications');
  }
  async function checkNotifications() {
    if (!me || document.visibilityState !== 'visible') return;
    const quiet = (promise) => promise.catch((error) => {
      if (error instanceof ApiError && error.status === 401) throw error;
      return null;
    });
    let inbox, cases, partners;
    try {
      [inbox, cases, partners] = await Promise.all([
        allowed('moderate') ? quiet(api('GET', '/admin/action-inbox?type=all&limit=50')) : null,
        allowed('view_cases') ? quiet(api('GET', '/admin/cases/summary')) : null,
        allowed('review_partners') ? quiet(api('GET', '/admin/partners/summary')) : null,
      ]);
    } catch (error) {
      // An expired session: stop checking and let the page offer sign-in.
      if (error instanceof ApiError && error.status === 401) { clearInterval(notifyTimer); void render(); }
      return;
    }
    const seen = readSeen();
    const items = Array.isArray(inbox?.items) ? inbox.items : [];
    const fresh = items.filter((item) => Number(item.eventAt) > seen);
    const overdue = items.filter((item) => dueAt(inboxDue(item)) < Date.now()).length;
    // Only arrivals the current inbox filter would show count as new on screen.
    const unseenOnScreen = shownInboxIds && view === 'inbox'
      ? items.filter((item) => (inboxFilter === 'all' || item.type === inboxFilter) && !shownInboxIds.has(item.id)) : [];
    notifyItems = [
      fresh.length ? { title: `${formatNumber(fresh.length)} new ${fresh.length === 1 ? 'report' : 'reports'} to review`,
        detail: 'Rider reports and Social posts since you last looked', tone: 'danger', target: 'inbox',
        prepare: () => { inboxFilter = 'all'; inboxOwnerFilter = 'all'; } } : null,
      items.length && !fresh.length ? { title: `${formatNumber(items.length)} ${items.length === 1 ? 'item' : 'items'} waiting in the action inbox`, tone: 'neutral', target: 'inbox' } : null,
      overdue ? { title: `${formatNumber(overdue)} ${overdue === 1 ? 'report is' : 'reports are'} past the response target`,
        detail: 'Oldest and most serious first in the action inbox', tone: 'danger', target: 'inbox',
        prepare: () => { inboxFilter = 'all'; inboxOwnerFilter = 'all'; } } : null,
      cases?.totals?.mine ? { title: `${formatNumber(cases.totals.mine)} ${cases.totals.mine === 1 ? 'case is' : 'cases are'} assigned to you`, tone: 'accent', target: 'cases',
        prepare: () => { caseOwner = 'mine'; } } : null,
      cases?.totals?.urgent ? { title: `${formatNumber(cases.totals.urgent)} urgent ${cases.totals.urgent === 1 ? 'case' : 'cases'}`, tone: 'warning', target: 'cases' } : null,
      partners?.awaitingReview ? { title: `${formatNumber(partners.awaitingReview)} partner ${partners.awaitingReview === 1 ? 'application' : 'applications'} to review`, tone: 'neutral', target: 'partners',
        prepare: () => { partnerStatus = 'open'; } } : null,
    ].filter(Boolean);
    drawNotifications(fresh.length);
    showNewItemsBanner(unseenOnScreen.length);
  }
  /** On the inbox, offer new arrivals instead of moving rows under the cursor. */
  function showNewItemsBanner(count) {
    document.querySelector('.new-items-banner')?.remove();
    if (!count || view !== 'inbox') return;
    const show = el('button', { type: 'button', class: 'button button-small', text: 'Show them' });
    show.addEventListener('click', () => void render());
    pageEl.querySelector('.inbox-triage-toolbar, .page-header')?.after(el('div', { class: 'new-items-banner', role: 'status' }, [
      el('span', { text: `${formatNumber(count)} new ${count === 1 ? 'item has' : 'items have'} arrived` }), show,
    ]));
  }
  function startNotifications() {
    if (!['moderate', 'view_cases', 'review_partners'].some(allowed)) return;
    notifyEl.hidden = false;
    drawNotifications(0);
    void checkNotifications();
    clearInterval(notifyTimer);
    notifyTimer = setInterval(() => void checkNotifications(), 60_000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkNotifications(); });
  }
  void start();
})();
