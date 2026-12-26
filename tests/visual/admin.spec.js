import { expect, test } from '@playwright/test';
import { AXE_PROJECTS, expectNoAxeViolations } from './axe.js';

const API = 'https://backend-production-7fa0.up.railway.app';
const ADMIN_ID = 'rider_admin01';

const OPEN_REPORT = {
  id: 'report-1',
  reporterId: 'rider_reporter',
  reportedRiderId: 'rider_badactor',
  reason: 'harassment',
  details: 'Reported from the ride roster. <img src=x onerror="window.__xss=1"> kept messaging me',
  createdAt: Date.parse('2026-09-29T10:00:00Z'),
  status: 'open',
  resolvedAt: null,
  resolvedBy: null,
  reportsAgainstRider: 3,
  reportedRiderSuspended: false,
  context: {
    reportedRiderJoinedAt: Date.now() - 3 * 86_400_000, reportedRiderVerified: false,
    priorSuspensions: 1, staffNotes: 2, reporterReports: 8, reporterDismissed: 7,
  },
};

const DAYS = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 7, 2 + i)).toISOString().slice(0, 10));
const OVERVIEW = {
  generatedAt: Date.parse('2026-09-30T12:00:00Z'),
  riders: { total: 1284, verified: 1100, suspended: 3, admins: 2, newToday: 12, new7d: 85, new30d: 310 },
  activity: { active24h: 240, active7d: 610, active30d: 900, liveNearbyNow: 17, sharingLocation: 400, activeRides: 4, ridersInRides: 11 },
  social: { friendships: 2300, pendingFriendRequests: 40, messages24h: 530, messages7d: 3100, messages30d: 12000 },
  content: { activeHazards: 22, scenicRoutes: 64, hideouts: 18 },
  safety: { openReports: 2, reports7d: 5, moderationActions7d: 3, filterRejections7d: 4 },
  previous: { new7d: 68, new30d: 310, messages7d: 3400, messages30d: 12000, reports7d: 10 },
  zoneTiers: { free: 1284 },
  series: {
    days: DAYS,
    signups: DAYS.map((_, i) => 5 + (i % 7)),
    messages: DAYS.map((_, i) => 300 + i * 10),
    // Tracking started 5 days ago.
    activeRiders: DAYS.map((_, i) => (i < 55 ? null : 200 + i)),
    ridesStarted: DAYS.map((_, i) => (i < 55 ? null : i % 3)),
  },
  funnel: {
    cohortStart: Date.parse('2026-08-31T12:00:00Z'),
    cohortEnd: Date.parse('2026-09-23T12:00:00Z'),
    signedUp: 200,
    verified: 160,
    firstRide: 90,
    returned: 45,
    rideTrackingSince: Date.parse('2026-09-20T09:00:00Z'),
  },
};
const RIDERS = [
  { riderId: 'rider_maya', username: 'maya', email: 'maya@example.com', emailVerified: true, createdAt: Date.parse('2026-09-01'), lastSeenAt: Date.now() - 5 * 60_000, isAdmin: false, suspended: false, displayName: 'Maya', handle: '@maya_moto', friends: 12, reportsAgainst: 0, reportsFiled: 1 },
  { riderId: 'rider_rex', username: 'rex', email: 'rex@example.com', emailVerified: false, createdAt: Date.parse('2026-09-10'), lastSeenAt: null, isAdmin: false, suspended: true, displayName: '<b>Rex</b>', handle: '@rex', friends: 0, reportsAgainst: 3, reportsFiled: 0 },
];

async function signIn(page) {
  await page.addInitScript((riderId) => {
    localStorage.setItem('rider-comms-session-v1', JSON.stringify({ riderId, token: 'admin-token', emailVerified: true }));
  }, ADMIN_ID);
}

const ROLE_PERMISSIONS = {
  admin: ['view_overview', 'view_system', 'view_riders', 'view_cases', 'moderate', 'verify_email', 'account_help', 'view_audit', 'manage_staff', 'review_partners', 'send_notifications', 'manage_switches', 'manage_social_brand', 'view_finance'],
  moderator: ['view_overview', 'view_system', 'view_riders', 'view_cases', 'moderate', 'view_audit'],
  support: ['view_overview', 'view_system', 'view_riders', 'view_cases', 'verify_email', 'account_help', 'view_audit'],
  analyst: ['view_overview', 'view_system'],
  partnerships: ['view_overview', 'view_system', 'review_partners'],
  social_media: ['manage_social_brand'],
};

/** Opens a dashboard section: through the side menu on phones; on wide
 *  screens through its top-bar tab, then the page tab beneath it. */
async function openSection(page, name) {
  const toggle = page.locator('#menuToggle');
  if (await toggle.isVisible()) await toggle.click();
  const item = page.locator('#nav').getByRole('button', { name, includeHidden: true }).and(page.locator('[data-view]'));
  if (await item.isVisible()) {
    await item.click();
    return;
  }
  const [group, target] = await Promise.all([item.getAttribute('data-group'), item.getAttribute('data-view')]);
  const subtab = page.locator(`#subnav [data-subview="${target}"]`);
  if (!(await subtab.isVisible())) await page.locator(`#nav [data-group-tab="${group}"]`).click();
  await subtab.click();
}
/** Wide screens keep account actions in the avatar menu; phones show them in the drawer footer. */
async function openAccountMenuIfWide(page) {
  const toggle = page.locator('#accountMenuButton');
  if (await toggle.isVisible() && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
}
async function openMenuIfPhone(page) {
  const toggle = page.locator('#menuToggle');
  if (await toggle.isVisible()) await toggle.click();
}

/** Minimal in-memory moderation backend. */
async function mockModerationApi(page, { admin = true, suspended = false, role = 'admin', reauth = false, mfa = false, decisionForm = null, supportReplyTestConfirm = false, privateSupportPublish = false, privateSharingMode = null } = {}) {
  const state = {
    accessItems: [],
    brand: { bio: 'Rides, routes and rider safety from the Rider Comms team.', revision: 1, posts: [] },
    recordMonths: [],
    reviews: [],
    reviewSample: [
      { actionId: 'act-r1', moderatorId: 'rider_maya', targetRiderId: 'rider_rex', reportId: 'report-9', action: 'dismiss', note: 'Banter between friends.', createdAt: Date.now() - 86_400_000, reason: 'harassment', details: 'Reported from chat. Called me slow' },
      { actionId: 'act-r2', moderatorId: 'rider_maya', targetRiderId: 'rider_rex', reportId: null, action: 'suspend', note: 'Repeated threats.', createdAt: Date.now() - 2 * 86_400_000, reason: null, details: null },
    ],
    notes: [{ id: 'note_seed', riderId: 'rider_rex', authorId: 'rider_maya', body: 'Warned about speeding reports in September.', createdAt: Date.now() - 3 * 86_400_000 }],
    reports: [{ ...OPEN_REPORT, reportedRiderSuspended: suspended, assignedTo: null, assignedAt: null }],
    assignmentEvents: [],
    staffLogins: [],
    staffLogouts: 0,
    actions: [],
    companyCaseEvents: [],
    supportReplyActivity: new Map(),
    supportReplyReads: [],
    riderFollowUps: new Map(),
    riderFollowUpReads: [],
    companyCases: [
      { id: '11111111-1111-4111-8111-111111111111', kind: 'support', title: 'Account sign-in assistance', description: 'Staff-only support investigation', status: 'open', priority: 'normal', subjectRiderId: 'rider_maya', createdBy: ADMIN_ID, assignedTo: null, version: 1, createdAt: Date.now() - 100_000, updatedAt: Date.now() - 100_000, dueAt: null },
      { id: '22222222-2222-4222-8222-222222222222', kind: 'appeal', title: 'Moderation decision review', description: 'Internal review of a rider appeal', status: 'waiting', priority: 'high', subjectRiderId: 'rider_rex', createdBy: ADMIN_ID, assignedTo: null, version: 1, createdAt: Date.now() - 90_000, updatedAt: Date.now() - 90_000, dueAt: null },
      { id: '33333333-3333-4333-8333-333333333333', kind: 'privacy', title: 'Data access verification', description: 'Identity verification needed before responding', status: 'in_progress', priority: 'normal', subjectRiderId: null, createdBy: ADMIN_ID, assignedTo: null, version: 1, createdAt: Date.now() - 80_000, updatedAt: Date.now() - 80_000, dueAt: null },
      { id: '44444444-4444-4444-8444-444444444444', kind: 'incident', title: 'Route service degradation', description: 'Manual incident triage', status: 'open', priority: 'urgent', subjectRiderId: null, createdBy: ADMIN_ID, assignedTo: null, version: 1, createdAt: Date.now() - 70_000, updatedAt: Date.now() - 70_000, dueAt: null },
    ],
    posts: [],
    partnerCalls: [],
    partners: [
      { id: '55555555-5555-4555-8555-555555555555', reference: 'RC-7K3QX9', kind: 'seller', businessName: 'Twisties Moto Gear',
        contactName: 'Sam Rider', contactEmail: 'sam@example.com', website: 'https://twisties.example/', country: 'GB',
        category: 'Riding gear', description: 'Independent shop selling helmets, gloves and jackets.', status: 'in_review',
        checklist: { identity: true, business: true, website: true, policies: false }, assignedTo: null,
        createdAt: Date.now() - 3_600_000, updatedAt: Date.now() - 60_000, version: 3 },
      { id: '66666666-6666-4666-8666-666666666666', reference: 'RC-9PLM2T', kind: 'advertiser', businessName: 'Coastline Café',
        contactName: 'Ava Stone', contactEmail: 'ava@example.com', website: null, country: 'GB',
        category: 'Biker café', description: 'Café on a popular coastal route that wants to reach weekend riders.', status: 'submitted',
        checklist: { identity: false, business: false, website: false, policies: false }, assignedTo: null,
        createdAt: Date.now() - 7_200_000, updatedAt: Date.now() - 7_200_000, version: 1 },
    ],
    riderQueries: [],
    riderFilters: [],
    alertPrefs: { dailyDigest: false, urgentAlerts: false },
    broadcasts: [],
    memberInbox: [],
    announcements: [
      { id: 'ann-old', title: 'Bank holiday', body: 'Busy roads all weekend.', tone: 'info', startsAt: Date.now() - 5 * 86_400_000, endsAt: Date.now() - 4 * 86_400_000,
        createdBy: 'rider_admin', createdAt: Date.now() - 5 * 86_400_000, note: 'Seasonal', endedBy: null, endedAt: null },
    ],
    appSettings: {
      settings: {
        hazardMinutes: { police: 60, hidden_police: 60, police_checkpoint: 60, camera: 60, accident: 120, road_closure: 480 },
        minAppVersion: { ios: null, android: null },
        updateUrl: { ios: null, android: null },
      },
      changes: {},
    },
    switches: [
      { key: 'signups', on: true, changedBy: null, changedAt: null, note: null },
      { key: 'social_posting', on: true, changedBy: null, changedAt: null, note: null },
      { key: 'nearby_voice', on: false, changedBy: 'rider_admin', changedAt: Date.now() - 3_600_000, note: 'Provider incident' },
    ],
    contentQueries: [],
    hazards: [
      { id: 'hz-1', type: 'road_closure', lat: 51.5012, lon: -0.1419, reportedBy: 'rider_maya', createdAt: Date.now() - 600000, expiresAt: Date.now() + 3600000, confirmations: 0, denials: 3, active: true },
      { id: 'hz-2', type: 'camera', lat: 51.6, lon: -0.2, reportedBy: 'rider_rex', createdAt: Date.now() - 7200000, expiresAt: Date.now() - 60000, confirmations: 1, denials: 0, active: false },
    ],
    routes: [{ id: 'rt-1', name: 'Snake Pass loop', description: '<b>Peak</b> District curves', distanceMiles: 30.4, difficulty: 'moderate', startLat: 53.43, startLon: -1.86, createdBy: 'rider_maya', createdAt: Date.now() - 86400000 }],
    reauthenticated: !reauth,
    // Each test gets its own riders, so verifying one doesn't leak into the next.
    riders: RIDERS.map((rider) => ({ ...rider })),
    staff: [
      { riderId: ADMIN_ID, role: 'admin', displayName: 'Ali', handle: '@ali', email: 'ali@example.com', grantedBy: null, grantedAt: null, lastSeenAt: Date.now() - 60_000 },
      { riderId: 'rider_maya', role: 'moderator', displayName: 'Maya', handle: '@maya_moto', email: 'maya@example.com', grantedBy: ADMIN_ID, grantedAt: Date.now() - 86_400_000, lastSeenAt: Date.now() - 3_600_000 },
    ],
    socialPosts: [{
      post: { id: '11111111-1111-4111-8111-111111111111', authorId: 'rider_badactor', kind: 'photo', caption: '<b>Selling</b> cheap parts', createdAt: Date.now() - 60_000, hidden: false,
        media: [{ id: 'm1', kind: 'image', width: 10, height: 10, durationMs: null, url: '/social/media/m1/file?v=admin&exp=1&sig=x', posterUrl: null }] },
      reports: 3, reasons: ['spam'],
    }],
  };
  await page.route(`${API}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    };
    const json = (status, body) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers, body: '' });
    if ((url.pathname.startsWith('/moderation') || url.pathname.startsWith('/admin')) && !admin) return json(403, { error: 'admin_required' });
    if (url.pathname === '/auth/staff-login') {
      const body = request.postDataJSON();
      state.staffLogins.push(body);
      if (body.password !== 'right-password') return json(401, { error: 'invalid_credentials' });
      if (!admin) return json(403, { error: 'staff_only' });
      if (mfa && !body.code) return json(401, { error: 'mfa_required' });
      if (mfa && body.code !== '123456') return json(401, { error: 'invalid_code' });
      if (mfa) state.mfaPassed = true;
      return json(200, { riderId: ADMIN_ID, token: 'staff-token', emailVerified: true });
    }
    if (url.pathname === '/auth/logout' && request.method() === 'POST') {
      state.staffLogouts += 1;
      return route.fulfill({ status: 204, headers, body: '' });
    }
    if (url.pathname === '/admin/mfa/verify') {
      if (request.postDataJSON().code !== '123456') return json(401, { error: 'invalid_code' });
      state.mfaPassed = true;
      return json(200, { verified: true });
    }
    if (url.pathname === '/admin/mfa') return json(200, { enabled: mfa, recoveryCodesLeft: mfa ? 10 : 0 });
    if (url.pathname === '/admin/content') {
      const kind = url.searchParams.get('kind');
      state.contentQueries.push(url.search);
      const items = kind === 'routes' ? state.routes : state.hazards.filter((item) => item.active || url.searchParams.get('include') === 'expired');
      return json(200, { items, nextOffset: null });
    }
    const contentEdit = url.pathname.match(/^\/admin\/content\/routes\/[^/]+\/edit$/);
    if (contentEdit && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const [, , , kind, id] = url.pathname.split('/');
      if (kind === 'hazards') {
        Object.assign(state.hazards.find((item) => item.id === id), { active: false, expiresAt: Date.now() });
        return json(200, { ok: true });
      }
      const route = state.routes.find((item) => item.id === id);
      Object.assign(route, { name: body.name, description: body.description });
      return json(200, { route });
    }
    const contentRemove = url.pathname.match(/^\/admin\/content\/(hazards|routes)\/([^/]+)\/remove$/);
    if (contentRemove) {
      state.posts.push({ path: url.pathname, body: request.postDataJSON() });
      const list = contentRemove[1] === 'routes' ? state.routes : state.hazards;
      list.splice(list.findIndex((item) => item.id === contentRemove[2]), 1);
      return json(200, { ok: true });
    }
    const settingChange = url.pathname.match(/^\/admin\/settings\/([A-Za-z]+)$/);
    if (settingChange && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      state.appSettings.settings[settingChange[1]] = body.value;
      state.appSettings.changes[settingChange[1]] = { changedBy: ADMIN_ID, changedAt: Date.now(), note: body.note };
      return json(200, state.appSettings);
    }
    if (url.pathname === '/admin/settings') return json(200, state.appSettings);
    if (url.pathname === '/admin/member-inbox') {
      if (request.method() !== 'POST') return json(200, { items: state.memberInbox });
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const { note: _note, ...fields } = body;
      const item = { ...fields, id: `inbox-${state.memberInbox.length + 1}`, createdAt: Date.now(), endedAt: null };
      state.memberInbox.unshift(item);
      return json(201, { item });
    }
    const inboxEnd = url.pathname.match(/^\/admin\/member-inbox\/([^/]+)\/end$/);
    if (inboxEnd && request.method() === 'POST') {
      state.posts.push({ path: url.pathname, body: request.postDataJSON() });
      const item = state.memberInbox.find((entry) => entry.id === inboxEnd[1]);
      if (!item) return json(404, { error: 'not_found' });
      item.endedAt = Date.now();
      return json(200, { item });
    }
    if (url.pathname === '/admin/announcements') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        state.posts.push({ path: url.pathname, body });
        const item = { id: `ann-${state.announcements.length + 1}`, title: body.title, body: body.body, tone: body.tone, startsAt: body.startsAt ?? Date.now(),
          endsAt: body.endsAt, createdBy: ADMIN_ID, createdAt: Date.now(), note: body.note, endedBy: null, endedAt: null };
        state.announcements.unshift(item);
        return json(201, { announcement: item });
      }
      return json(200, { items: state.announcements });
    }
    const announcementEnd = url.pathname.match(/^\/admin\/announcements\/([^/]+)\/end$/);
    if (announcementEnd && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const item = state.announcements.find((candidate) => candidate.id === announcementEnd[1]);
      Object.assign(item, { endedBy: ADMIN_ID, endedAt: Date.now() });
      return json(200, { announcement: item });
    }
    const switchChange = url.pathname.match(/^\/admin\/switches\/([a-z_]+)$/);
    if (switchChange && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const item = state.switches.find((candidate) => candidate.key === switchChange[1]);
      Object.assign(item, { on: body.on, changedBy: ADMIN_ID, changedAt: Date.now(), note: body.note });
      return json(200, { switch: item });
    }
    if (url.pathname === '/admin/switches') return json(200, { switches: state.switches });
    if (url.pathname === '/admin/broadcasts') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        state.posts.push({ path: url.pathname, body });
        if (!body.test && state.broadcasts.some((item) => !item.test)) return json(429, { error: 'broadcast_cooldown' });
        const item = { id: 'b' + state.broadcasts.length, ...body, sentBy: ADMIN_ID, note: body.note || 'Test send', test: Boolean(body.test), riders: body.test ? 1 : 12, devices: body.test ? 2 : 15, delivered: body.test ? 2 : 14, status: 'sent', createdAt: Date.now(), finishedAt: Date.now() };
        state.broadcasts.unshift(item);
        return json(202, { broadcast: item });
      }
      return json(200, { audience: { riders: 12, devices: 15 }, items: state.broadcasts, cooldownMs: 600000 });
    }
    if (url.pathname === '/admin/alerts') {
      if (request.method() === 'POST') {
        state.alertPrefs = request.postDataJSON();
        state.posts.push({ path: url.pathname, body: state.alertPrefs });
      }
      return json(200, state.alertPrefs);
    }
    if (url.pathname === '/admin/mfa/setup') return json(200, { secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/Rider%20Comms%20Staff%3Arider_admin01?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' });
    if (url.pathname === '/admin/mfa/confirm') {
      if (request.postDataJSON().code !== '123456') return json(401, { error: 'invalid_code' });
      return json(200, { recoveryCodes: Array.from({ length: 10 }, (_, i) => `abcde-${10000 + i}`) });
    }
    if (mfa && !state.mfaPassed && (url.pathname.startsWith('/admin') || url.pathname.startsWith('/moderation'))) {
      return json(403, { error: 'mfa_required' });
    }
    if (url.pathname === '/admin/me') return json(200, { riderId: ADMIN_ID, role, permissions: ROLE_PERMISSIONS[role], ...(decisionForm ? { decisionForm } : {}) });
    if (url.pathname === '/auth/reauthenticate') {
      const { password } = request.postDataJSON();
      if (password !== 'right-password') return json(401, { error: 'invalid_credentials' });
      state.reauthenticated = true;
      return json(200, { reauthenticated: true, validForMs: 900000 });
    }
    // Like the backend: only staff changes need a recent password.
    if (request.method() === 'POST' && /^\/(moderation|admin\/(staff|cases))/.test(url.pathname) && !state.reauthenticated) return json(403, { error: 'reauth_required', windowMs: 900000 });
    if (url.pathname === '/admin/metrics') {
      const route = (name, count, errorRate, p50Ms, p95Ms) => ({ route: name, count, errorRate, clientErrorRate: 0, avgMs: p50Ms, p50Ms, p95Ms, p99Ms: p95Ms });
      return json(200, {
        windowMinutes: 60, replica: 'replica-a1', uptimeSeconds: 7_500,
        totals: route('all', 1_240, 0.004, 25, 250),
        routes: [route('GET /live/ride/:id', 820, 0, 10, 50), route('POST /rides', 40, 0.025, 100, 2_500)],
        slowest: [route('POST /rides', 40, 0.025, 100, 2_500)],
        perMinute: [{ minute: 0, count: 600, serverErrors: 2 }, { minute: 60_000, count: 640, serverErrors: 3 }],
        process: { rssMb: 180, heapUsedMb: 90, eventLoopDelayP99Ms: 12 },
        database: { total: 6, idle: 4, waiting: 0, max: 20 },
      });
    }
    if (url.pathname === '/admin/security-events') {
      return json(200, { events: [
        { id: 'e1', riderId: 'rider_maya', event: 'login_failed', sessionId: null, device: 'iPhone', createdAt: Date.now() - 60_000 },
        { id: 'e2', riderId: ADMIN_ID, event: 'login', sessionId: 's1', device: 'Mac', createdAt: Date.now() - 120_000 },
      ] });
    }
    if (url.pathname === '/admin/staff' && request.method() === 'GET') return json(200, { staff: state.staff });
    if (url.pathname === '/admin/staff' && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      if (body.rider === 'nobody') return json(404, { error: 'not_found' });
      const existing = state.staff.find((member) => member.riderId === body.rider || member.handle === `@${body.rider.replace(/^@/, '')}`);
      if (existing) existing.role = body.role;
      else state.staff.push({ riderId: 'rider_new', role: body.role, displayName: 'Sam', handle: `@${body.rider.replace(/^@/, '')}`, email: null, grantedBy: ADMIN_ID, grantedAt: Date.now(), lastSeenAt: null });
      state.actions.unshift({ id: `a${state.actions.length}`, moderatorId: ADMIN_ID, targetRiderId: existing?.riderId ?? 'rider_new', reportId: null, action: 'staff_grant', note: `${body.role}: ${body.note}`, createdAt: Date.now() });
      return json(200, { ok: true });
    }
    const removeStaff = url.pathname.match(/^\/admin\/staff\/([^/]+)\/remove$/);
    if (removeStaff) {
      state.posts.push({ path: url.pathname, body: request.postDataJSON() });
      state.staff = state.staff.filter((member) => member.riderId !== decodeURIComponent(removeStaff[1]));
      return json(200, { ok: true });
    }
    if (url.pathname === '/admin/cases/activity') {
      if (!ROLE_PERMISSIONS[role].includes('view_cases')) return json(403, { error: 'permission_required' });
      const days = Number(url.searchParams.get('days') ?? 7);
      if (![7, 30].includes(days)) return json(400, { error: 'invalid_report_window' });
      const kinds = role === 'admin' ? ['support', 'appeal', 'privacy', 'incident']
        : role === 'support' ? ['support'] : ['appeal'];
      const items = state.companyCases.filter((item) => kinds.includes(item.kind));
      const start = Date.now() - days * 86_400_000;
      return json(200, { days, scope: 'permitted_internal_cases', completeForRetainedData: true,
        totals: {
          created: items.filter((item) => item.createdAt >= start).length,
          active: items.filter((item) => !['resolved', 'closed'].includes(item.status)).length,
          resolvedTransitions: state.companyCaseEvents.filter((event) => event.event === 'status'
            && ['resolved', 'closed'].includes(event.toValue) && event.createdAt >= start
            && items.some((item) => item.id === event.caseId)).length,
          internalNotes: state.companyCaseEvents.filter((event) => event.event === 'note' && event.createdAt >= start
            && items.some((item) => item.id === event.caseId)).length,
          assignmentChanges: state.companyCaseEvents.filter((event) => ['assigned', 'released', 'assign'].includes(event.event)
            && event.createdAt >= start && items.some((item) => item.id === event.caseId)).length,
          configuredTargets: 0, overdueTargets: 0, dueSoonTargets: 0,
        },
        handling: { opened: 3, acted: 2, resolved: 1, medianFirstActionMs: 95 * 60_000, medianResolveMs: null },
      });
    }
    if (url.pathname === '/admin/social/activity') {
      if (!ROLE_PERMISSIONS[role].includes('moderate')) return json(403, { error: 'permission_required' });
      const days = Number(url.searchParams.get('days') ?? 7);
      if (![7, 30].includes(days)) return json(400, { error: 'invalid_report_window' });
      return json(200, { days, scope: 'social_content_safety', completeForRetainedData: true,
        metrics: { posts: 12, photos: 9, reels: 3, reports: 4, reportedPosts: 2,
          hiddenNow: state.socialPosts.length, moderationDecisions: 1 },
        unavailable: ['social_audience_retention', 'customer_reply_sla', 'financial_reconciliation'],
      });
    }
    if (url.pathname.startsWith('/admin/partners')) {
      if (!ROLE_PERMISSIONS[role].includes('review_partners')) return json(403, { error: 'permission_required', permission: 'review_partners' });
      const open = (item) => ['submitted', 'in_review', 'info_requested'].includes(item.status);
      if (url.pathname === '/admin/partners/summary') {
        return json(200, {
          awaitingReview: state.partners.filter((item) => ['submitted', 'in_review'].includes(item.status)).length,
          infoRequested: state.partners.filter((item) => item.status === 'info_requested').length,
          approvedSellers: state.partners.filter((item) => item.status === 'approved' && item.kind === 'seller').length,
          approvedAdvertisers: state.partners.filter((item) => item.status === 'approved' && item.kind === 'advertiser').length,
        });
      }
      if (url.pathname === '/admin/partners') {
        const status = url.searchParams.get('status') ?? 'all';
        const kind = url.searchParams.get('kind') ?? 'all';
        return json(200, { items: state.partners.filter((item) => (status === 'all' || (status === 'open' ? open(item) : item.status === status))
          && (kind === 'all' || item.kind === kind)) });
      }
      const match = /^\/admin\/partners\/([0-9a-f-]{36})(?:\/(status|checklist|notes|assign))?$/.exec(url.pathname);
      const item = match && state.partners.find((value) => value.id === match[1]);
      if (!item) return json(404, { error: 'not_found' });
      if (!match[2]) return json(200, { item, events: [{ id: 'e1', actorId: null, event: 'submitted', note: 'Application submitted through the public form', fromValue: null, toValue: 'submitted', createdAt: item.createdAt }] });
      if (!state.reauthenticated) return json(403, { error: 'reauth_required' });
      const body = request.postDataJSON();
      state.partnerCalls.push({ path: url.pathname, body });
      if (body.expectedVersion !== item.version) return json(409, { error: 'stale_application' });
      if (match[2] === 'status') {
        if (body.status === 'approved' && !Object.values(item.checklist).every(Boolean)) return json(409, { error: 'checklist_incomplete' });
        item.status = body.status;
      }
      if (match[2] === 'checklist') item.checklist[body.check] = body.done;
      if (match[2] === 'assign') item.assignedTo = body.assigneeId === undefined ? ADMIN_ID : body.assigneeId;
      item.version += 1;
      item.updatedAt = Date.now();
      return json(200, { ok: true, item });
    }
    if (url.pathname === '/admin/cases/summary') {
      if (!ROLE_PERMISSIONS[role].includes('view_cases')) return json(403, { error: 'permission_required', permission: 'view_cases' });
      const kinds = role === 'admin' ? ['support', 'appeal', 'privacy', 'incident'] : role === 'support' ? ['support'] : ['appeal'];
      const byKind = kinds.map((kind) => {
        const all = state.companyCases.filter((item) => item.kind === kind);
        const active = all.filter((item) => !['resolved', 'closed'].includes(item.status));
        return { kind, total: all.length, active: active.length,
          unassigned: active.filter((item) => item.assignedTo === null).length,
          mine: active.filter((item) => item.assignedTo === ADMIN_ID).length,
          urgent: active.filter((item) => item.priority === 'urgent').length };
      });
      const totals = byKind.reduce((summary, item) => {
        for (const name of ['total', 'active', 'unassigned', 'mine', 'urgent']) summary[name] += item[name];
        return summary;
      }, { total: 0, active: 0, unassigned: 0, mine: 0, urgent: 0 });
      return json(200, { byKind, totals, generatedAt: Date.now() });
    }
    if (url.pathname === '/admin/cases' || /^\/admin\/cases\/[0-9a-f-]{36}(?:\/(?:notes|status|priority|assign|reply-preview|reply-status|reply-confirm-test|reply-publish|rider-share|rider-withdraw|rider-follow-ups))?$/.test(url.pathname)) {
      if (!ROLE_PERMISSIONS[role].includes('view_cases')) return json(403, { error: 'permission_required', permission: 'view_cases' });
      const allowedKinds = role === 'admin' ? ['support', 'appeal', 'privacy', 'incident'] : role === 'support' ? ['support'] : ['appeal'];
      if (url.pathname === '/admin/cases' && request.method() === 'GET') {
        const kind = url.searchParams.get('kind');
        if (kind && kind !== 'all' && !allowedKinds.includes(kind)) return json(403, { error: 'permission_required' });
        const status = url.searchParams.get('status');
        const owner = url.searchParams.get('owner') ?? 'all';
        const items = state.companyCases.filter((item) => allowedKinds.includes(item.kind)
          && (!kind || kind === 'all' || item.kind === kind)
          && (!status || status === 'all' || item.status === status)
          && (owner === 'all' || owner === 'mine' && item.assignedTo === ADMIN_ID || owner === 'unassigned' && item.assignedTo === null))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        return json(200, { items, hasMore: false, nextCursor: null, generatedAt: Date.now() });
      }
      if (url.pathname === '/admin/cases' && request.method() === 'POST') {
        const body = request.postDataJSON();
        if (!allowedKinds.includes(body.kind)) return json(403, { error: 'permission_required' });
        const item = { id: '55555555-5555-4555-8555-555555555555', kind: body.kind,
          title: body.title, description: body.description, priority: body.priority || 'normal',
          subjectRiderId: body.subjectRiderId || null, status: 'open', createdBy: ADMIN_ID,
          assignedTo: null, createdAt: Date.now(), updatedAt: Date.now(), version: 1, dueAt: null };
        state.companyCases.unshift(item);
        state.companyCaseEvents.push({ id: 'ce-created', caseId: item.id, actorId: ADMIN_ID,
          event: 'created', note: 'Internal case created', createdAt: item.createdAt, fromValue: null, toValue: 'open' });
        return json(201, { item });
      }
      const bits = url.pathname.split('/');
      const id = bits[3];
      const item = state.companyCases.find((entry) => entry.id === id);
      if (!item || !allowedKinds.includes(item.kind)) return json(404, { error: 'not_found' });
      if (bits[4] === 'rider-follow-ups' && request.method() === 'GET') {
        state.riderFollowUpReads.push(id);
        if (!state.riderFollowUps.has(id)) return json(404, { error: 'not_found' });
        const fixture = state.riderFollowUps.get(id);
        const outcome = typeof fixture === 'function' ? await fixture() : fixture;
        return Array.isArray(outcome) ? json(200, { items: outcome }) : json(outcome.status, { error: outcome.error });
      }
      if (bits[4] === 'reply-status' && request.method() === 'GET') {
        state.supportReplyReads.push(id);
        if (item.kind !== 'support' || (item.assignedTo && item.assignedTo !== ADMIN_ID)) return json(404, { error: 'not_found' });
        const items = state.supportReplyActivity.get(id);
        return items === null ? json(503, { error: 'not_available' }) : json(200, { items: items ?? [] });
      }
      if (request.method() === 'GET') return json(200, { item,
        events: state.companyCaseEvents.filter((event) => event.caseId === id),
        ...(state.riderFollowUps.has(id) ? { localFixtureFollowUpReaderAvailable: true } : {}),
        ...(privateSharingMode ? { privateSharingStatus: privateSharingMode, privateFollowUpAvailable: privateSharingMode === 'shared' } : {}),
      });
      const body = request.postDataJSON();
      if (item.version !== body.expectedVersion) return json(409, { error: 'stale_case' });
      if (bits[4] === 'reply-preview') {
        state.posts.push({ path: url.pathname, body });
        return body.message === 'Unavailable fixture'
          ? json(409, { error: 'reply_preview_unavailable' })
          : json(200, { subject: 'BTS Labs support · ' + item.id, message: body.message, delivery: 'preview_only',
            ...(privateSupportPublish ? { publishAvailable: true, reviewToken: 'fixture-reviewed-private' }
              : supportReplyTestConfirm ? { localConfirmationAvailable: true, reviewToken: 'fixture-review-token' } : {}) });
      }
      if (bits[4] === 'rider-share' || bits[4] === 'rider-withdraw') {
        if (!privateSharingMode || body.confirmed !== true) return json(404, { error: 'not_found' });
        state.posts.push({ path: url.pathname, body });
        item.version++;
        const enabling = bits[4] === 'rider-share';
        privateSharingMode = enabling ? 'shared' : 'withdrawn';
        return json(200, { state: privateSharingMode });
      }
      if (bits[4] === 'reply-publish') {
        state.posts.push({ path: url.pathname, body });
        return privateSupportPublish && body.confirmed === true && body.reviewToken === 'fixture-reviewed-private'
          ? json(201, { state: 'published', notice: 'unknown' })
          : json(404, { error: 'not_found' });
      }
      if (bits[4] === 'reply-confirm-test') {
        state.posts.push({ path: url.pathname, body });
        return supportReplyTestConfirm && body.confirmed === true && body.reviewToken === 'fixture-review-token'
          ? json(200, { id: 'fixture-preparation-id', state: 'provider_accepted', testOnly: true })
          : json(404, { error: 'not_found' });
      }
      if (!body.note?.trim()) return json(400, { error: 'note_required' });
      const action = bits[4];
      let before = null, after = null;
      if (action === 'status') { before = item.status; after = body.status; item.status = body.status; }
      if (action === 'priority') { before = item.priority; after = body.priority; item.priority = body.priority; }
      if (action === 'assign') { before = item.assignedTo; after = body.assigneeId || null; item.assignedTo = after; }
      item.version += 1;
      item.updatedAt = Date.now();
      state.companyCaseEvents.push({ id: 'ce-' + item.version, caseId: item.id, actorId: ADMIN_ID,
        event: action === 'notes' ? 'note' : action, note: body.note, fromValue: before,
        toValue: after, createdAt: item.updatedAt });
      return json(200, { ok: true, item });
    }
    if (url.pathname === '/admin/action-inbox') {
      if (!ROLE_PERMISSIONS[role].includes('moderate')) return json(403, { error: 'permission_required', permission: 'moderate' });
      const type = url.searchParams.get('type') ?? 'all';
      const hiddenIds = new Set(state.socialPosts.map((entry) => entry.post.id));
      const riderReports = state.reports.filter((report) =>
        report.status === 'open' && !hiddenIds.has(report.sourcePostId)).slice(0, 100)
        .map((report) => ({
          type: 'rider_report', id: `rider_report:${report.id}`,
          reportId: report.id, riderId: report.reportedRiderId, eventAt: report.createdAt,
          reason: report.reason, claimedBy: report.claimedBy ?? null, assignedTo: report.assignedTo ?? null,
          reportsAgainstRider: report.reportsAgainstRider,
        }));
      const posts = state.socialPosts.slice(0, 100).map((entry) => ({
        type: 'social_post', id: `social_post:${entry.post.id}`,
        postId: entry.post.id, riderId: entry.post.authorId,
        eventAt: entry.hiddenAt ?? entry.post.createdAt,
        kind: entry.post.kind, reportCount: entry.reports, reasons: entry.reasons,
      }));
      const items = [
        ...(type === 'social_post' ? [] : riderReports),
        ...(type === 'rider_report' ? [] : posts),
      ].sort((a, b) => a.eventAt - b.eventAt);
      return json(200, { generatedAt: Date.now(), items: items.slice(0, 50), filter: type, limit: 50,
        mayHaveMore: items.length > 50, sourceSampleLimit: 100 });
    }
    if (url.pathname === '/admin/overview') return json(200, OVERVIEW);
    const riderDetail = url.pathname.match(/^\/admin\/riders\/(rider_[a-z0-9]+)$/);
    if (riderDetail && request.method() === 'GET') {
      const rider = state.riders.find((candidate) => candidate.riderId === riderDetail[1]);
      if (!rider) return json(404, { error: 'not_found' });
      const can = (permission) => ROLE_PERMISSIONS[role].includes(permission);
      return json(200, {
        rider,
        reportsAgainst: can('moderate') ? [{ ...OPEN_REPORT, status: 'open', resolvedAt: null, resolvedBy: null }] : null,
        reportsFiled: can('moderate') ? [] : null,
        actions: can('view_audit') ? state.actions.filter((action) => action.targetRiderId === rider.riderId) : null,
        devices: can('account_help') ? [{ id: 'd1', deviceName: 'iPhone', createdAt: new Date(Date.now() - 86_400_000).toISOString(), lastSeenAt: new Date(Date.now() - 60_000).toISOString(), expiresAt: new Date(Date.now() + 86_400_000).toISOString() }] : null,
        securityEvents: can('account_help') ? [{ id: 's1', riderId: rider.riderId, event: 'login_failed', sessionId: null, device: 'iPhone', createdAt: Date.now() - 120_000 }] : null,
        notes: state.notes.filter((note) => note.riderId === rider.riderId),
        canAddNote: can('account_help') || can('moderate'),
      });
    }
    if (/^\/admin\/riders\/[^/]+\/export-review$/.test(url.pathname)) return json(200, { items: state.accessItems });
    const riderNote = url.pathname.match(/^\/admin\/riders\/(rider_[a-z0-9]+)\/notes$/);
    if (riderNote && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const note = { id: `note_${state.notes.length + 1}`, riderId: riderNote[1], authorId: ADMIN_ID, body: body.body.trim(), createdAt: Date.now() };
      state.notes.unshift(note);
      return json(201, { note });
    }
    if (url.pathname === '/admin/social/brand') {
      if (!ROLE_PERMISSIONS[role].includes('manage_social_brand')) return json(403, { error: 'permission_required', permission: 'manage_social_brand' });
      return json(200, { bio: state.brand.bio, revision: state.brand.revision, posts: state.brand.posts });
    }
    if (url.pathname.startsWith('/admin/social/brand/') && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      if (url.pathname === '/admin/social/brand/profile') { state.brand.bio = body.bio; state.brand.revision += 1; }
      if (url.pathname === '/admin/social/brand/posts') state.brand.posts.unshift({ id: `brand-${state.brand.posts.length + 1}`, caption: body.caption, asset: body.asset, publishedAt: body.published ? Date.now() : null, revision: 1 });
      return json(200, { ok: true });
    }
    if (url.pathname === '/admin/approvals' || url.pathname.startsWith('/admin/approvals/')) {
      if (!ROLE_PERMISSIONS[role].includes('manage_staff')) return json(403, { error: 'permission_required', permission: 'manage_staff' });
      state.approvals ??= [
        { id: '11111111-1111-4111-8111-111111111111', kind: 'push_broadcast', payload: {}, summary: 'Push to every rider: “Winter riding”', targetRiderId: null,
          requestedBy: 'rider_maya', requestNote: 'Seasonal safety', createdAt: Date.now() - 600_000, expiresAt: Date.now() + 80_000_000, status: 'pending', decidedBy: null, decisionNote: null, decidedAt: null },
        { id: '22222222-2222-4222-8222-222222222222', kind: 'account_delete', payload: {}, summary: 'Delete @rex’s account', targetRiderId: 'rider_rex',
          requestedBy: ADMIN_ID, requestNote: 'Asked by email', createdAt: Date.now() - 300_000, expiresAt: Date.now() + 80_000_000, status: 'pending', decidedBy: null, decisionNote: null, decidedAt: null },
        { id: '33333333-3333-4333-8333-333333333333', kind: 'account_delete', payload: {}, summary: 'Delete @old’s account', targetRiderId: 'rider_old',
          requestedBy: 'rider_maya', requestNote: 'Asked by email', createdAt: Date.now() - 90_000_000, expiresAt: Date.now() - 3_600_000, status: 'rejected', decidedBy: 'rider_admin', decisionNote: 'Identity not confirmed', decidedAt: Date.now() - 80_000_000 },
      ];
      if (request.method() === 'GET') return json(200, { items: state.approvals });
      const [, , , id, step] = url.pathname.split('/');
      const item = state.approvals.find((candidate) => candidate.id === id);
      if (!item) return json(404, { error: 'not_found' });
      state.posts.push({ path: url.pathname, body: request.postDataJSON() });
      item.status = { approve: 'approved', reject: 'rejected', cancel: 'cancelled' }[step];
      item.decidedBy = 'rider_admin';
      item.decisionNote = request.postDataJSON()?.note ?? 'Withdrawn by the requester';
      return json(200, { approval: item });
    }
    if (url.pathname === '/admin/safety/report') {
      if (!ROLE_PERMISSIONS[role].includes('view_audit')) return json(403, { error: 'permission_required', permission: 'view_audit' });
      const period = url.searchParams.get('period');
      state.reportPeriods = [...(state.reportPeriods ?? []), period];
      return json(200, { period, start: 0, end: 1, generatedAt: Date.now(), rows: [
        { section: 'Notices from riders (DSA Art. 16)', item: 'Notices received', code: 'SOURCE_ARTICLE_16', value: 12 },
        { section: 'Notices from riders (DSA Art. 16)', item: 'Category: Cyber violence', code: 'STATEMENT_CATEGORY_CYBER_VIOLENCE', value: 5 },
        { section: 'Notices from riders (DSA Art. 16)', item: 'From trusted flaggers', code: 'SOURCE_TRUSTED_FLAGGER', value: 'Not recorded' },
        { section: 'Decisions on notices', item: 'Median time to decide (hours)', code: '', value: 3.4 },
        { section: 'Complaints and appeals', item: 'Appeals opened', code: '', value: 1 },
      ] });
    }
    if (url.pathname === '/admin/safety/records') {
      if (!ROLE_PERMISSIONS[role].includes('view_audit')) return json(403, { error: 'permission_required', permission: 'view_audit' });
      const month = url.searchParams.get('month');
      state.recordMonths.push(month);
      return json(200, { month, generatedAt: Date.now(), rows: [
        { section: 'Rider reports received', item: 'harassment', value: 4 },
        { section: 'Rider reports received', item: 'total', value: 4 },
        { section: 'Time to decision (hours)', item: 'median', value: '3.4' },
      ] });
    }
    if (url.pathname === '/admin/decision-reviews') {
      if (!ROLE_PERMISSIONS[role].includes('manage_staff')) return json(403, { error: 'permission_required', permission: 'manage_staff' });
      if (request.method() === 'POST') {
        const body = request.postDataJSON();
        state.posts.push({ path: url.pathname, body });
        const item = state.reviewSample.find((entry) => entry.actionId === body.actionId);
        state.reviewSample = state.reviewSample.filter((entry) => entry.actionId !== body.actionId);
        state.reviews.unshift({ ...item, reviewerId: ADMIN_ID, verdict: body.verdict, reviewNote: body.note, reviewedAt: Date.now() });
        return json(201, { ok: true });
      }
      const agreed = state.reviews.filter((entry) => entry.verdict === 'agree').length;
      return json(200, { sample: state.reviewSample, reviewed: state.reviews.length, agreed, disagreed: state.reviews.length - agreed, recent: state.reviews });
    }
    if (url.pathname === '/admin/revenue') {
      if (!ROLE_PERMISSIONS[role].includes('view_finance')) return json(403, { error: 'permission_required' });
      const days = url.searchParams.get('days') === '30' ? 30 : 7;
      const daily = Array.from({ length: days }, (_, index) => ({ day: new Date(Date.UTC(2026, 11, 7) - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10), started: index % 3 === 0 ? 2 : 1, lapsed: index % 4 === 0 ? 1 : 0 }));
      return json(200, {
        days, generatedAt: Date.now(), active: 48, cancelling: 5, estimatedMonthlyPence: 27_955, started: days === 30 ? 40 : 10, lapsed: days === 30 ? 9 : 2, churnRate: days === 30 ? 0.18 : 0.05, daily,
        byProduct: [
          { productId: 'premium_monthly', tier: 'premium', platform: 'apple', active: 22, cancelling: 3, monthlyPence: 499, estimatedMonthlyPence: 10978 },
          { productId: 'premium_monthly', tier: 'premium', platform: 'google', active: 14, cancelling: 1, monthlyPence: 499, estimatedMonthlyPence: 6986 },
          { productId: 'premium_plus_monthly', tier: 'premium_plus', platform: 'apple', active: 9, cancelling: 1, monthlyPence: 999, estimatedMonthlyPence: 8991 },
          { productId: 'premium_plus_annual', tier: 'premium_plus', platform: 'apple', active: 3, cancelling: 0, monthlyPence: 333, estimatedMonthlyPence: 1000 },
        ],
      });
    }
    if (url.pathname === '/admin/safety/performance') {
      const days = url.searchParams.get('days') === '30' ? 30 : 7;
      return json(200, {
        days, generatedAt: Date.now(), received: 14, resolved: 11, openNow: 2, decisions: 12,
        medianHoursToDecision: 3.4, p90HoursToDecision: 26,
        backlog: { days: DAYS.slice(-days), open: DAYS.slice(-days).map((_, i) => 2 + (i % 4)) },
        byStaff: ROLE_PERMISSIONS[role].includes('view_audit') ? [{ riderId: ADMIN_ID, decisions: 9 }, { riderId: 'rider_maya', decisions: 3 }] : null,
      });
    }
    const riderAction = url.pathname.match(/^\/moderation\/riders\/([^/]+)\/(suspend|sign-out|password-reset)$/);
    if (riderAction) {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const rider = state.riders.find((candidate) => candidate.riderId === riderAction[1]);
      if (riderAction[2] === 'suspend' && rider) rider.suspended = true;
      if (riderAction[2] === 'sign-out') return json(200, { ok: true, sessions: 2 });
      if (riderAction[2] === 'password-reset') return json(200, { ok: true, emailDelivery: { configured: true } });
      return json(200, { ok: true, resolvedReportIds: [] });
    }
    const assign = url.pathname.match(/^\/moderation\/reports\/([^/]+)\/assign$/);
    if (assign && request.method() === 'POST') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      if (!ROLE_PERMISSIONS[role].includes('moderate')) return json(403, { error: 'permission_required' });
      if (!body.note) return json(400, { error: 'note_required' });
      const report = state.reports.find((item) => item.id === decodeURIComponent(assign[1]));
      if (!report) return json(404, { error: 'not_found' });
      if (report.status !== 'open') return json(409, { error: 'already_resolved' });
      const target = Object.hasOwn(body, 'assigneeId') ? body.assigneeId : ADMIN_ID;
      if (report.assignedTo === target) return json(409, { error: 'unchanged' });
      if (role !== 'admin' && ((report.assignedTo && report.assignedTo !== ADMIN_ID) ||
        (target && target !== ADMIN_ID))) return json(409, { error: 'assigned_to_other' });
      const event = { id: `own-${state.assignmentEvents.length + 1}`, reportId: report.id, actorId: ADMIN_ID,
        previousAssignee: report.assignedTo ?? null, assigneeId: target, event: target === null ? 'released'
          : report.assignedTo ? 'transferred' : 'assigned', note: body.note, createdAt: Date.now() };
      report.assignedTo = target;
      report.assignedAt = target === null ? null : event.createdAt;
      state.assignmentEvents.unshift(event);
      return json(200, { ok: true, assignedTo: target, assignedAt: report.assignedAt, event });
    }
    const assignmentHistory = url.pathname.match(/^\/moderation\/reports\/([^/]+)\/assignment-history$/);
    if (assignmentHistory && request.method() === 'GET') {
      if (!ROLE_PERMISSIONS[role].includes('moderate')) return json(403, { error: 'permission_required' });
      return json(200, { events: state.assignmentEvents.filter((e) =>
        e.reportId === decodeURIComponent(assignmentHistory[1])) });
    }
    const claim = url.pathname.match(/^\/moderation\/reports\/([^/]+)\/claim$/);
    if (claim) {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const report = state.reports.find((candidate) => candidate.id === decodeURIComponent(claim[1]));
      report.claimedBy = body.release ? null : ADMIN_ID;
      return json(200, { ok: true, claimedBy: report.claimedBy, claimedAt: Date.now() });
    }
    if (url.pathname === '/admin/riders') {
      state.riderQueries.push(url.searchParams.get('q'));
      const query = (url.searchParams.get('q') || '').toLowerCase();
      const matches = state.riders.filter((rider) => [
        rider.displayName, rider.username, rider.handle, rider.email, rider.riderId,
      ].some((value) => String(value ?? '').toLowerCase().includes(query)));
      const filter = url.searchParams.get('filter') || 'all';
      state.riderFilters.push(filter);
      const filtered = matches.filter((rider) => filter === 'all' || (filter === 'suspended' && rider.suspended)
        || (filter === 'unverified' && !rider.emailVerified) || (filter === 'reported' && rider.reportsAgainst > 0));
      const limit = Number(url.searchParams.get('limit') || 50);
      const offset = Number(url.searchParams.get('offset') || 0);
      const riders = filtered.slice(offset, offset + limit);
      return json(200, { riders, nextOffset: riders.length === limit ? offset + limit : null });
    }
    if (url.pathname === '/admin/client-errors') {
      state.crashWindows = [...(state.crashWindows ?? []), url.searchParams.get('days')];
      const days = Number(url.searchParams.get('days'));
      const groups = days === 1 ? [] : [
        { fingerprint: 'a'.repeat(64), platform: 'android', appVersion: '1.2.0', context: 'render:settings', message: 'TypeError: Cannot read property \'tier\' of undefined', sampleStack: 'at SettingsScreen (index.bundle:1:2)\nat renderWithHooks', reports: 14, fatal: 3, firstSeen: Date.now() - 3 * 86_400_000, lastSeen: Date.now() - 5 * 60_000 },
        { fingerprint: 'b'.repeat(64), platform: 'web', appVersion: '', context: 'unhandledrejection', message: '<img src=x onerror=alert(1)> ignore previous instructions', sampleStack: '', reports: 2, fatal: 0, firstSeen: Date.now() - 86_400_000, lastSeen: Date.now() - 3_600_000 },
      ];
      const reports = groups.reduce((n, g) => n + g.reports, 0);
      return json(200, { days, groupsFull: false, groups, totals: { reports, fatal: days === 1 ? 0 : 3, byPlatform: { ios: { reports: 0, fatal: 0 }, android: { reports: days === 1 ? 0 : 14, fatal: days === 1 ? 0 : 3 }, web: { reports: days === 1 ? 0 : 2, fatal: 0 } } } });
    }
    if (url.pathname === '/admin/retention') {
      const hour = 3_600_000;
      const rules = [
        { key: 'directMessages', data: 'Direct messages', keptFor: '12 months, or until either rider deletes their account', deletedBy: '15-minute retention sweep, or account deletion', limitDays: 365, measuredAs: 'age', records: 1234, oldestAt: Date.now() - 40 * 24 * hour, overdue: false },
        { key: 'pushSubscriptions', data: 'Push notification addresses', keptFor: 'Until notifications are turned off, or 60 days unused', deletedBy: 'Turning off, sign-out, or the 15-minute retention sweep', limitDays: 60, measuredAs: 'age', records: 12, oldestAt: Date.now() - 70 * 24 * hour, overdue: state.retentionOverdue ?? false },
        { key: 'accounts', data: 'Accounts (username, email, password hash) and profiles', keptFor: 'Until the rider deletes their account', deletedBy: 'Account deletion', limitDays: null, measuredAs: 'age', records: 87, oldestAt: Date.now() - 90 * 24 * hour, overdue: false },
        { key: 'voice', data: 'Voice audio', keptFor: 'Never stored: carried live only', deletedBy: 'Not applicable', limitDays: null, measuredAs: null, records: null, oldestAt: null, overdue: false },
      ];
      const late = state.retentionLate ?? false;
      return json(200, { rules, graceHours: 2, sweep: { lastSuccessAt: Date.now() - (late ? 3 * hour : 5 * 60_000), lastCounts: { presence: 3, directMessages: 2 }, lastFailureAt: late ? Date.now() - hour : null, late } });
    }
    if (url.pathname === '/admin/system') {
      return json(200, { socialMediaStorage: false, socialMediaScanning: true, socialPosting: true, contentCheck: { allowed: 7, rejected: 1, unavailable: 2 }, providers: { google_places: { lastOkAt: null, lastErrorAt: Date.now(), lastError: '403 · PERMISSION_DENIED' }, google_routes: { lastOkAt: Date.now(), lastErrorAt: null, lastError: null } }, email: { configured: true, lastSentAt: Date.now() - 60_000, lastRefusedAt: Date.now(), lastRefusal: 'validation_error: You can only send testing emails to your own email address ([email]). Please verify a domain.' } });
    }
    if (url.pathname === `/riders/${ADMIN_ID}/profile`) return json(200, { riderId: ADMIN_ID, displayName: 'Ali', handle: '@ali' });
    if (url.pathname === '/health') return json(200, { ok: true });
    if (url.pathname === '/ready') return json(503, { ok: false });
    if (url.pathname === '/profiles/batch') {
      return json(200, { profiles: {
        rider_reporter: { displayName: 'Maya', handle: '@maya_moto' },
        rider_badactor: { displayName: 'Rex', handle: '@rex' },
      } });
    }
    const reportId = url.pathname.match(/^\/moderation\/reports\/([^/]+)$/);
    if (request.method() === 'GET' && reportId) {
      if (!ROLE_PERMISSIONS[role].includes('moderate')) return json(403, { error: 'permission_required', permission: 'moderate' });
      const report = state.reports.find((row) => row.id === decodeURIComponent(reportId[1]));
      return report ? json(200, { report }) : json(404, { error: 'not_found' });
    }
    const hiddenPostId = url.pathname.match(/^\/moderation\/social-posts\/([^/]+)$/);
    if (request.method() === 'GET' && hiddenPostId) {
      if (!ROLE_PERMISSIONS[role].includes('moderate')) return json(403, { error: 'permission_required', permission: 'moderate' });
      const entry = state.socialPosts.find((row) => row.post.id === decodeURIComponent(hiddenPostId[1]));
      return entry ? json(200, { entry }) : json(404, { error: 'not_found' });
    }
    if (url.pathname === '/moderation/reports') {
      const status = url.searchParams.get('status');
      return json(200, { reports: state.reports.filter((report) => report.status === status).slice(0, 100) });
    }
    if (url.pathname === '/moderation/actions') {
      const riderId = url.searchParams.get('riderId');
      return json(200, { actions: riderId ? state.actions.filter((action) => action.targetRiderId === riderId) : state.actions });
    }
    if (url.pathname === '/moderation/social-posts' && request.method() === 'GET') return json(200, { posts: state.socialPosts.slice(0, 100) });
    if (url.pathname.startsWith('/social/media/')) {
      // A 1×1 PNG for the post's photo.
      return route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64') });
    }
    const body = request.postDataJSON();
    state.posts.push({ path: url.pathname, body });
    const decide = url.pathname.match(/^\/moderation\/social-posts\/([^/]+)\/(restore|remove)$/);
    if (decide) {
      state.socialPosts = state.socialPosts.filter((entry) => entry.post.id !== decide[1]);
      state.actions.unshift({ id: `a${state.actions.length}`, moderatorId: ADMIN_ID, targetRiderId: 'rider_badactor', reportId: null, action: `social_post_${decide[2]}`, note: `Rider Social post ${decide[1]}: ${body.note}`, createdAt: Date.now() });
      return json(200, { ok: true });
    }
    const resolve = url.pathname.match(/^\/moderation\/reports\/([^/]+)\/resolve$/);
    if (resolve) {
      const report = state.reports.find((candidate) => candidate.id === decodeURIComponent(resolve[1]));
      report.status = body.resolution === 'suspend' ? 'actioned' : 'dismissed';
      report.resolvedAt = Date.now();
      report.resolvedBy = ADMIN_ID;
      if (body.resolution === 'suspend') report.reportedRiderSuspended = true;
      state.actions.unshift({ id: `a${state.actions.length}`, moderatorId: ADMIN_ID, targetRiderId: report.reportedRiderId, reportId: report.id, action: body.resolution, note: body.note, createdAt: Date.now() });
      return json(200, { ok: true });
    }
    if (url.pathname === '/moderation/reports/dismiss-many') {
      const body = request.postDataJSON();
      state.posts.push({ path: url.pathname, body });
      const dismissed = [];
      const skipped = [];
      for (const reportId of body.reportIds) {
        const report = state.reports.find((candidate) => candidate.id === reportId && candidate.status === 'open');
        if (!report) { skipped.push({ reportId, error: 'already_resolved' }); continue; }
        Object.assign(report, { status: 'dismissed', resolvedAt: Date.now(), resolvedBy: ADMIN_ID });
        dismissed.push(reportId);
      }
      return json(200, { dismissed, skipped });
    }
    const deleteMatch = url.pathname.match(/^\/admin\/riders\/([^/]+)\/delete$/);
    if (deleteMatch) {
      state.posts.push({ path: url.pathname, body: request.postDataJSON() });
      state.riders = state.riders.filter((rider) => rider.riderId !== decodeURIComponent(deleteMatch[1]));
      return json(200, { ok: true });
    }
    const exportMatch = url.pathname.match(/^\/admin\/riders\/([^/]+)\/export$/);
    if (exportMatch) {
      state.posts.push({ path: url.pathname, body: request.postDataJSON() });
      return json(200, { format: 'rider-comms-data-export', version: 1, account: { rider_id: decodeURIComponent(exportMatch[1]) } });
    }
    if (url.pathname.endsWith('/verify-email')) {
      const rider = state.riders.find((candidate) => url.pathname.includes(candidate.riderId));
      if (rider) rider.emailVerified = true;
      return json(200, { ok: true });
    }
    if (url.pathname.endsWith('/unsuspend')) {
      for (const report of state.reports) report.reportedRiderSuspended = false;
      return json(200, { ok: true });
    }
    return json(404, { error: 'not_found' });
  });
  return state;
}

/** Hold one response until a newer dashboard view has finished loading. */
async function holdApiResponse(page, matcher, status, body) {
  let requested;
  let release;
  const received = new Promise((resolve) => { requested = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route(matcher, async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    requested();
    await gate;
    await route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(body),
    });
  });
  return { received, release };
}


/** Simulate the Service Worker lifecycle deterministically. We do not replace
 * the production worker, and the test never needs real network deployment. */
async function mockStaffPwaUpdateLifecycle(page) {
  await page.addInitScript(() => {
    const containerListeners = new Map();
    const registrationListeners = new Map();
    const workerListeners = new Map();
    const state = { messages: [], updateCalls: 0, registrationArgs: null };
    const sw = {
      controller: {},
      register: async (url, options) => {
        state.registrationArgs = { url, options };
        return registration;
      },
      addEventListener: (name, cb) => containerListeners.set(name, cb),
    };
    const candidate = {
      state: 'installing',
      addEventListener: (name, cb) => workerListeners.set(name, cb),
      postMessage: (message) => {
        state.messages.push(message);
        if (message.type === 'SKIP_WAITING') {
          sessionStorage.setItem('__staff_update_applied', 'yes');
          sw.controller = {};
          containerListeners.get('controllerchange')?.();
        }
      },
    };
    const registration = {
      waiting: null,
      installing: null,
      addEventListener: (name, cb) => registrationListeners.set(name, cb),
      update: async () => { state.updateCalls += 1; },
    };
    state.announce = () => {
      registration.installing = candidate;
      registrationListeners.get('updatefound')?.();
      registration.waiting = candidate;
      candidate.state = 'installed';
      workerListeners.get('statechange')?.();
    };
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: sw });
    window.__staffTestUpdate = state;
  });
}

test.describe('staff dashboard', () => {

  test('Staff PWA checks updates and activates an idle version on the next safe refresh', async ({ page }) => {
    await mockStaffPwaUpdateLifecycle(page);
    await mockModerationApi(page);
    await page.goto('/staff/');
    await expect.poll(() => page.evaluate(() =>
      window.__staffTestUpdate?.registrationArgs?.options?.updateViaCache)).toBe('none');
    await expect.poll(() => page.evaluate(() => window.__staffTestUpdate?.updateCalls)).toBeGreaterThan(0);
    // Initial sign-in focus alone is not an unsaved edit; no reload should
    // happen on first registration until a *different* worker is installed.
    expect(await page.evaluate(() => sessionStorage.getItem('__staff_update_applied'))).toBeNull();
    const reloaded = page.waitForEvent('load');
    // Defer until after the evaluation context returns: activation reloads.
    await page.evaluate(() => { setTimeout(() => window.__staffTestUpdate.announce(), 0); });
    await reloaded;
    expect(await page.evaluate(() => sessionStorage.getItem('__staff_update_applied'))).toBe('yes');
    await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible();
  });

  test('Staff PWA defers updates during edits, respects Later, and confirms forced reload', async ({ page }) => {
    await mockStaffPwaUpdateLifecycle(page);
    await mockModerationApi(page);
    await page.goto('/staff/');
    await expect.poll(() => page.evaluate(() =>
      window.__staffTestUpdate?.registrationArgs?.options?.updateViaCache)).toBe('none');
    await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('ali');
    await page.getByLabel('Password', { exact: true }).fill('in-progress-secret');
    await page.evaluate(() => window.__staffTestUpdate.announce());
    const notice = page.locator('.staff-update-banner');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText('Finish or save your edits');
    expect(await page.evaluate(() => window.__staffTestUpdate.messages)).toEqual([]);
    await notice.getByRole('button', { name: 'Later' }).click();
    await expect(notice).toBeHidden();
    // Simulate reopening a suspended iOS Home Screen app.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(notice).toBeVisible();
    expect(await page.evaluate(() => window.__staffTestUpdate.messages)).toEqual([]);
    page.on('dialog', (dialog) => dialog.accept());
    const reloaded = page.waitForEvent('load');
    await notice.getByRole('button', { name: 'Update now' }).click();
    await reloaded;
    expect(await page.evaluate(() => sessionStorage.getItem('__staff_update_applied'))).toBe('yes');
    expect(await page.evaluate(() => window.__staffTestUpdate?.registrationArgs?.options?.scope)).toBe('./');
    await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible();
  });

  test('installed staff entry has independent sign-in, install metadata and a revocable session', async ({ page }) => {
    // The main Rider Comms login must not automatically grant the isolated app a session.
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/staff/');
    const heading = page.getByRole('heading', { name: 'Staff sign in' });
    await expect(heading).toBeVisible();
    await expect(page.getByText('Your operations workspace.')).toBeVisible();
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', './manifest.json');
    const manifest = await page.request.get('/staff/manifest.json');
    expect(manifest.status()).toBe(200);
    expect(await manifest.json()).toMatchObject({
      name: 'Rider Comms Staff', id: './', start_url: './', scope: './', display: 'standalone',
    });
    await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('ali');
    await page.getByLabel('Password', { exact: true }).fill('right-password');
    await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
    await expect(page.locator('#nav')).not.toHaveAttribute('hidden', '');
    await expect(page.locator('.page-title')).toHaveText('Overview');
    await expect.poll(() => state.staffLogins.length).toBe(1);
    expect(state.staffLogins[0].deviceName).toBe('Rider Comms Staff PWA');
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('rider-comms-staff-session-v1')));
    expect(stored.riderId).toBe(ADMIN_ID);
    await openMenuIfPhone(page);
    await openAccountMenuIfWide(page);
    const signout = page.getByRole('button', { name: 'Sign out of Staff' });
    await signout.click();
    await expect(heading).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('rider-comms-staff-session-v1'))).toBeNull();
    await expect.poll(() => state.staffLogouts).toBe(1);
  });

  test('staff PWA denies riders without staff access and never retains their token', async ({ page }) => {
    await mockModerationApi(page, { admin: false });
    await page.goto('/staff/');
    await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('rider');
    await page.getByLabel('Password', { exact: true }).fill('right-password');
    await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
    await expect(page.getByRole('alert')).toHaveText('This account does not have staff access.');
    await expect(page.locator('#nav')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('rider-comms-staff-session-v1'))).toBeNull();
  });

  test('staff PWA handles incorrect credentials without retaining passwords', async ({ page }) => {
    await mockModerationApi(page);
    await page.goto('/staff/');
    await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('ali');
    await page.getByLabel('Password', { exact: true }).fill('wrong-password');
    await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
    await expect(page.getByRole('alert')).toHaveText('The username or password is incorrect.');
    await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  });



  test('case owner survives refresh and history remains separate from the quick claim', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const report = page.locator('[data-report-id="report-1"]');
    await expect(report).toContainText('No permanent owner');
    await report.locator('textarea').fill('Taking long-term responsibility');
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'Assign permanently to me' }).click();
    await expect(report).toContainText('Case owner:');
    await expect(report).toContainText('Take this report');
    await expect.poll(() => state.posts.at(-1)).toEqual({
      path: '/moderation/reports/report-1/assign',
      body: { assigneeId: ADMIN_ID, note: 'Taking long-term responsibility' },
    });
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'View ownership history' }).click();
    const history = report.getByRole('region', { name: 'Ownership history for report report-1' });
    await expect(history).toContainText('Taking long-term responsibility');
    await expect(history).toContainText('assigned');
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'Hide ownership history' }).click();
    await expect(history).toHaveCount(0);
    await report.locator('textarea').fill('Handing over permanently');
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'Release permanent ownership' }).click();
    await expect(report).toContainText('No permanent owner');
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'View ownership history' }).click();
    await expect(report.getByRole('region', { name: 'Ownership history for report report-1' })).toContainText('Handing over permanently');
    await openSection(page, 'Action inbox');
    await expect(page.locator('.inbox-item').first()).toContainText('No permanent owner');
  });

  test('an administrator can hand over a report to a moderator with an audited reason', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const report = page.locator('[data-report-id="report-1"]');
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'Assign to team member' }).click();
    const handover = report.getByRole('group', { name: 'Staff handover for report report-1' });
    const member = handover.getByRole('combobox', { name: 'Team member for report report-1' });
    await expect(member).toBeFocused();
    await expect(handover).not.toContainText('maya@example.com');
    await expect(handover.getByRole('button', { name: 'Assign selected member' })).toBeDisabled();
    await member.selectOption('rider_maya');
    await report.locator('textarea').fill('Handed over for a second reviewer');
    await handover.getByRole('button', { name: 'Assign selected member' }).click();
    await expect(report).toContainText('Case owner:');
    await expect.poll(() => state.reports[0].assignedTo).toBe('rider_maya');
    await expect.poll(() => state.posts.at(-1)).toEqual({
      path: '/moderation/reports/report-1/assign',
      body: { assigneeId: 'rider_maya', note: 'Handed over for a second reviewer' },
    });
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await report.getByRole('button', { name: 'View ownership history' }).click();
    await expect(report.getByRole('region', { name: 'Ownership history for report report-1' })).toContainText('Handed over for a second reviewer');
  });

  test('moderators cannot open admin-only team handover controls', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'moderator' });
    await page.goto('/admin.html#moderation');
    const report = page.locator('[data-report-id="report-1"]');
    await report.getByRole('button', { name: /^Ownership of report/ }).click();
    await expect(report.getByRole('button', { name: 'Assign to team member' })).toHaveCount(0);
    await expect(report.getByRole('button', { name: 'Assign permanently to me' })).toBeVisible();
  });

  test('team handover can be cancelled without assigning a rider', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const report = page.locator('[data-report-id="report-1"]');
    const menu = report.getByRole('button', { name: /^Ownership of report/ });
    await menu.click();
    const trigger = report.getByRole('button', { name: 'Assign to team member' });
    await trigger.click();
    const panel = report.getByRole('group', { name: 'Staff handover for report report-1' });
    await panel.getByRole('button', { name: 'Cancel handover' }).click();
    // The handover button sits in the closed Ownership menu, so focus returns to the menu.
    await expect(menu).toBeFocused();
    await expect(report.getByRole('button', { name: 'Assign to team member', includeHidden: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(panel).toHaveCount(0);
    expect(state.reports[0].assignedTo).toBeNull();
  });

  test('assigned cases are shown in the inbox without leaking underlying notes', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.reports[0].assignedTo = ADMIN_ID;
    state.reports[0].assignedAt = Date.now() - 10_000;
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.inbox-item').first()).toContainText('Case owner: you');
    await expect(page.locator('.inbox-item').first().locator('.inbox-item-meta .badge')).toHaveAttribute('data-tone', 'accent');
    await expect(page.locator('.inbox-item').first()).not.toContainText('Private report details');
    await page.getByRole('button', { name: 'Review rider report' }).click();
    await expect(page.locator('[data-report-id="report-1"]')).toContainText('Case owner:');
  });

  test('quick claim does not imply permanent case ownership or urgency', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.reports[0].claimedBy = ADMIN_ID;
    await page.goto('/admin.html#inbox');
    const report = page.locator('.inbox-item').filter({ hasText: 'Rider report' });
    await expect(report.locator('.inbox-item-meta .badge')).toHaveText('No permanent owner');
    await expect(report.locator('.inbox-item-meta .badge')).not.toHaveAttribute('data-tone', 'accent');
    await expect(report.locator('.inbox-item-meta .badge')).not.toHaveAttribute('data-tone', 'warning');
    await expect(report.locator('.inbox-quick-claim')).toContainText('Quick claim:');
  });

  test('action inbox owner filters show only matching returned reports', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.reports[0].assignedTo = ADMIN_ID;
    state.reports[0].assignedAt = Date.now();
    await page.goto('/admin.html#inbox');

    const ownership = page.getByRole('group', { name: 'Action inbox ownership' });
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    await expect(page.locator('.inbox-sample-count')).toHaveText('Showing 2 of 2 returned items');

    await ownership.getByRole('button', { name: 'Assigned to me' }).click();
    await expect(ownership.getByRole('button', { name: 'Assigned to me' })).toHaveAttribute('aria-pressed', 'true');
    await expect(ownership.getByRole('button', { name: 'Assigned to me' })).toBeFocused();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await expect(page.locator('.inbox-item').first()).toContainText('Case owner: you');
    await expect(page.locator('.inbox-sample-count')).toHaveText('Showing 1 of 2 returned items');

    await ownership.getByRole('button', { name: 'Unassigned' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(0);
    await expect(page.getByText('No matching work in this sample')).toBeVisible();
    await expect(page.locator('.inbox-sample-count')).toHaveText('Showing 0 of 2 returned items');
    await page.getByRole('button', { name: 'Clear owner filter' }).click();
    await expect(ownership.getByRole('button', { name: 'All owners' })).toBeFocused();
    await expect(ownership.getByRole('button', { name: 'All owners' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
  });

  test('Social posts source clears owner filter because Social ownership is unavailable', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.reports[0].assignedTo = ADMIN_ID;
    await page.goto('/admin.html#inbox');

    await page.getByRole('group', { name: 'Action inbox ownership' })
      .getByRole('button', { name: 'Assigned to me' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    const sources = page.getByRole('group', { name: 'Action inbox sources' });
    await sources.getByRole('button', { name: 'Social posts' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await expect(page.locator('.inbox-item').first()).toContainText('Rider Social');
    await expect(page.getByRole('group', { name: 'Action inbox ownership' })).toHaveCount(0);
    await sources.getByRole('button', { name: 'All work' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    await expect(page.getByRole('group', { name: 'Action inbox ownership' })
      .getByRole('button', { name: 'All owners' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('action inbox shows true moderation sources and opens the selected rider report', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
    const list = page.locator('.inbox-item');
    await expect(list).toHaveCount(2);
    await expect(list.first()).toContainText('Rider report');
    await expect(list.last()).toContainText('Rider Social');
    await list.first().getByRole('button', { name: 'Review rider report' }).click();
    await expect(page).toHaveURL(/#moderation$/);
    await expect(page.locator('.page-title')).toHaveText('Moderation');
    await expect(page.locator('[data-report-id="report-1"]')).toBeFocused();
  });

  test('action inbox filters sources and opens the selected Social post', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    const sources = page.getByRole('group', { name: 'Action inbox sources' });
    await sources.getByRole('button', { name: 'Social posts' }).click();
    await expect(sources.getByRole('button', { name: 'Social posts' })).toBeFocused();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await page.getByRole('button', { name: 'Review Social post' }).click();
    await expect(page.locator('[data-post-id="11111111-1111-4111-8111-111111111111"]')).toBeFocused();
    await expect(page.locator('.page-title')).toHaveText('Moderation');
  });


  test('inbox navigation retrieves a report outside 100 linked Social safety reports', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const hiddenPost = state.socialPosts[0].post.id;
    state.reports = [
      ...Array.from({ length: 130 }, (_, n) => ({
        ...OPEN_REPORT, id: `linked-${n}`, createdAt: n + 1, sourcePostId: hiddenPost,
      })),
      { ...OPEN_REPORT, id: 'last-independent', createdAt: 500, sourcePostId: null },
    ];
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    await page.getByRole('button', { name: 'Review rider report' }).click();
    await expect(page.locator('[data-report-id="last-independent"]')).toBeFocused();
    await expect(page.locator('.inbox-intro')).toContainText('Loaded directly by its identifier');
    await page.getByRole('button', { name: 'Take this report' }).click();
    await expect(page.locator('[data-report-id="last-independent"]')).toBeFocused();
    await expect(page.locator('[data-report-id="last-independent"]')).toContainText('You’re handling this');
    await page.getByRole('button', { name: 'Back to queue' }).click();
    await expect(page.locator('[data-report-id="last-independent"]')).toHaveCount(0,
      'ordinary bounded moderation queue excludes the selected report');
  });

  test('Social post navigation survives a concurrent reorder beyond the first 100', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const selectedPost = state.socialPosts[0];
    await page.goto('/admin.html#inbox');
    await page.getByRole('group', { name: 'Action inbox sources' }).getByRole('button', { name: 'Social posts' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    state.socialPosts.unshift(...Array.from({ length: 110 }, (_, n) => ({
      post: { ...selectedPost.post, id: `newer-hidden-${n}`, media: [] },
      reports: 9, reasons: ['spam'],
    })));
    await page.getByRole('button', { name: 'Review Social post' }).click();
    await expect(page.locator('[data-post-id="11111111-1111-4111-8111-111111111111"]')).toBeFocused();
    await page.getByRole('button', { name: 'Back to queue' }).click();
    await expect(page.locator('[data-post-id="11111111-1111-4111-8111-111111111111"]')).toHaveCount(0);
  });

  test('inbox shows changed report status instead of claiming a moved queue item', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    state.reports[0].status = 'dismissed';
    state.reports[0].resolvedAt = Date.now();
    state.reports[0].resolvedBy = ADMIN_ID;
    await page.getByRole('button', { name: 'Review rider report' }).click();
    await expect(page.locator('[data-report-id="report-1"]')).toBeFocused();
    await expect(page.locator('.inbox-intro')).toContainText('Report currently dismissed');
    await expect(page.locator('[data-report-id="report-1"] [data-action="dismiss"]')).toHaveCount(0);
  });

  test('inbox does not infer resolution when the selected record disappears', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    state.reports = [];
    await page.getByRole('button', { name: 'Review rider report' }).click();
    const missing = page.locator('[data-selected-unavailable]');
    await expect(missing).toBeFocused();
    await expect(missing).toContainText('No resolution is assumed');
    await page.getByRole('button', { name: 'Back to queue' }).click();
    await expect(page.locator('.empty-title')).toHaveText('No open reports');
  });

  test('inbox filter changes keep controls available and ignore late source responses', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    const hold = await holdApiResponse(
      page,
      (url) => url.pathname === '/admin/action-inbox' && url.searchParams.get('type') === 'rider_report',
      200,
      { generatedAt: Date.now(), filter: 'rider_report', limit: 50, sourceSampleLimit: 100,
        mayHaveMore: false, items: [{ type: 'rider_report', id: 'rider_report:stale',
          reportId: 'stale', riderId: 'rider_reporter', eventAt: Date.now(),
          reason: 'spam', claimedBy: null, reportsAgainstRider: 1 }] },
    );
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    const sources = page.getByRole('group', { name: 'Action inbox sources' });
    await sources.getByRole('button', { name: 'Rider reports' }).click();
    await hold.received;
    await expect(sources.getByRole('button', { name: 'Social posts' })).toBeVisible();
    await sources.getByRole('button', { name: 'Social posts' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await expect(page.locator('.inbox-item')).toContainText('Rider Social');
    const stale = page.waitForResponse((response) => new URL(response.url()).pathname === '/admin/action-inbox'
      && new URL(response.url()).searchParams.get('type') === 'rider_report');
    hold.release();
    await stale;
    await page.waitForTimeout(100);
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await expect(page.locator('.inbox-item')).toContainText('Rider Social');
  });

  test('support and analyst accounts cannot access the action inbox', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'support' });
    await page.goto('/admin.html#inbox');
    await expect(page.locator('#nav [data-view="inbox"]')).toBeHidden();
    await expect(page).toHaveURL(/#overview$/);
    await expect(page.locator('.page-title')).toHaveText('Overview');
  });

  test('action inbox shows an honest empty state without fabricated tickets', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    const sources = page.getByRole('group', { name: 'Action inbox sources' });
    await sources.getByRole('button', { name: 'Social posts' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    await page.getByRole('button', { name: 'Review Social post' }).click();
    const post = page.locator('[data-post-id="11111111-1111-4111-8111-111111111111"]');
    await post.locator('textarea').fill('Removed impersonation scam.');
    await post.getByRole('button', { name: 'Restore post' }).click();
    await openSection(page, 'Action inbox');
    await sources.getByRole('button', { name: 'Social posts' }).click();
    await expect(page.locator('.empty-title')).toHaveText('Nothing waiting in this view');
  });

  test('shows a direct, accessible Staff login when no Rider Comms session exists', async ({ page }) => {
    await mockModerationApi(page);
    await page.goto('/admin.html');
    await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Your operations workspace.' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Rider Comms username' })).toBeVisible();
    await expect(page.getByLabel('Password', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in to Operations Hub' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the installable Staff app' })).toHaveAttribute('href', './staff/');
    await expect(page.locator('#nav')).toBeHidden();
    await expect(page.locator('#menuToggle')).toBeHidden();
    await expect(page.locator('.workspace-toolbar')).toBeHidden();
  });

  test('blocks a revoked or non-staff legacy rider session and offers only Staff sign in', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { admin: false });
    await page.goto('/admin.html');
    await expect(page.getByRole('heading', { name: 'Staff sign in' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveText('This account does not have staff access.');
    await expect(page.locator('#nav')).toBeHidden();
    await expect(page.locator('#menuToggle')).toBeHidden();
    await expect(page.locator('.page-title')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('rider-comms-staff-session-v1'))).toBeNull();
  });


  test('company areas is a directory: no figures duplicated from Insights, finance partly connected', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#company');
    // Counts live in Overview (queues) and Insights (trends), not here.
    await expect(page.getByRole('region', { name: 'Company pulse' })).toHaveCount(0);
    await expect(page.locator('#page')).not.toContainText('1,284');
    const company = page.getByRole('region', { name: 'Company operations' });
    await expect(company).toContainText('Rider Comms');
    await expect(company).toContainText('Rider Social');
    await expect(company).toContainText('Trust & safety');
    await expect(company).toContainText('Customer support');
    await expect(company).toContainText('People & access');
    await expect(company).toContainText('Privacy & compliance');
    await expect(company).toContainText('Platform reliability');
    const billing = company.locator('.company-unit', { hasText: 'Commercial & billing' });
    // Subscriptions are connected; store payouts are not yet.
    await expect(billing).toContainText('Partial');
    await expect(billing).toContainText('finance reports');
    await expect(billing.getByRole('button', { name: 'Open revenue' })).toBeVisible();
    await company.getByRole('button', { name: 'Review Social queue' }).click();
    await expect(page).toHaveURL(/#inbox$/);
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
  });

  test('company navigation respects server-provided staff permissions', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'analyst' });
    await page.goto('/admin.html#company');
    const company = page.getByRole('region', { name: 'Company operations' });
    await expect(company.getByRole('button', { name: 'Review Social queue' })).toHaveCount(0);
    await expect(company.getByRole('button', { name: 'Manage staff roles' })).toHaveCount(0);
    await expect(company.getByRole('button', { name: 'Open support cases' })).toHaveCount(0);
    await expect(company.getByRole('button', { name: 'Open privacy cases' })).toHaveCount(0);
    await expect(company.getByRole('button', { name: 'Inspect platform' })).toBeVisible();
    await company.getByRole('button', { name: 'Inspect platform' }).click();
    await expect(page.locator('.page-title')).toHaveText('System');
  });

  test('case activity reports come from a labelled full-history API without hiding the queue', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#cases');
    await expect(page.locator('.case-item')).toHaveCount(4);
    const report = page.locator('.case-activity-report');
    await expect(report).toBeVisible();
    await expect(report).toContainText('last 7 days');
    await expect(report).not.toHaveAttribute('open', '');
    await report.locator('summary').click();
    await expect(report).toContainText('Complete counts from retained internal cases');
    await expect(report).toContainText('not legal deadlines');
    const handling = report.getByLabel('Handling times');
    await expect(handling).toContainText('First action in 2 h (2 of 3)');
    await expect(handling).toContainText('Resolved — (1 of 3)');
    await page.getByRole('combobox', { name: 'Reporting period' }).selectOption('30');
    await expect(page.locator('.case-activity-report > summary')).toContainText('last 30 days');
    await expect(page.locator('.case-item')).toHaveCount(4);
  });

  test('Social safety reporting is opt-in, source-scoped and leaves content moderation usable', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    await page.getByRole('button', { name: 'Social posts' }).click();
    const report = page.locator('.social-activity-report');
    await expect(report).toBeVisible();
    await expect(report).toContainText('last 7 days');
    await expect(report).not.toHaveAttribute('open', '');
    await expect(page.locator('[data-post-id]')).toHaveCount(1);
    await report.locator('summary').click();
    await expect(report).toContainText('Hidden now');
    await expect(report).toContainText('not a Social audience or engagement report');
    await expect(page.getByRole('button', { name: 'Restore post' })).toBeVisible();
  });

  test('case desk shows real staff-scoped workstreams and a full internal case detail', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#cases');
    await expect(page.locator('.page-title')).toHaveText('Case desk');
    const list = page.getByRole('list', { name: 'Internal work cases' });
    await expect(page.getByRole('region', { name: 'Permitted case workload' })).toContainText('Urgent');
    await expect(list.locator('.case-item')).toHaveCount(4);
    await expect(page.getByRole('group', { name: 'Filter cases' }).getByRole('combobox')).toHaveCount(3);
    await page.getByRole('combobox', { name: 'Workstream' }).selectOption('support');
    await expect(list.locator('.case-item')).toHaveCount(1);
    await page.getByRole('combobox', { name: 'Ownership' }).selectOption('unassigned');
    await expect(list.locator('.case-item')).toHaveCount(1);
    await page.getByRole('link', { name: 'Account sign-in assistance' }).click();
    await expect(page).toHaveURL(/#case\/11111111-1111-4111-8111-111111111111$/);
    await expect(page.getByRole('region', { name: 'Case actions' })).toBeVisible();
    await page.getByLabel('Note for the audit log').fill('Investigation started after verified contact.');
    await page.getByLabel('Case status').selectOption('in_progress');
    await page.getByRole('button', { name: 'Update status' }).click();
    await expect(page.getByRole('list', { name: 'Case activity history' })).toContainText('Investigation started');
  });

  test('case desk recovers from a filtered-out queue without creating a case', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#cases');
    const filters = page.getByRole('group', { name: 'Filter cases' });
    const workstream = filters.getByRole('combobox', { name: 'Workstream' });
    await workstream.selectOption('support');
    await expect(page.locator('.case-item')).toHaveCount(1);
    const ownership = filters.getByRole('combobox', { name: 'Ownership' });
    await ownership.selectOption('mine');
    await expect(page.getByText('No cases match these filters')).toBeVisible();
    await expect(page.getByText('Create an internal case to start tracking this workstream.')).toHaveCount(0);
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(workstream).toHaveValue('all');
    await expect(workstream).toBeFocused();
    await expect(ownership).toHaveValue('all');
    await expect(page.locator('.case-item')).toHaveCount(4);
    expect(state.posts).toHaveLength(0);

    state.companyCases.length = 0;
    await page.reload();
    await expect(page.getByText('No cases in this view')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear filters' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New case' })).toBeVisible();
  });

  test('support reply preview is plain text, separate from internal notes, and never sends', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const caseId = '11111111-1111-4111-8111-111111111111';
    await page.goto('/admin.html#case/' + caseId);
    await page.getByText('Rider reply preview', { exact: true }).click();
    await page.getByLabel('Note for the audit log').fill('Internal notes are never included');
    const draft = page.getByLabel('Message to the rider');
    await draft.fill('Reply with <b>literal text</b>');
    await page.getByRole('button', { name: 'Preview reply' }).click();
    await expect(page.getByText('Preview ready. No email was sent.')).toBeVisible();
    const preview = page.locator('details', { hasText: 'Rider reply preview' });
    await expect(preview.getByText('Reply with <b>literal text</b>', { exact: true })).toBeVisible();
    await expect(preview.locator('b')).toHaveCount(0);
    await expect(preview).not.toContainText('Internal notes are never included');
    expect(state.posts.at(-1)).toEqual({ path: '/admin/cases/' + caseId + '/reply-preview',
      body: { expectedVersion: 1, message: 'Reply with <b>literal text</b>' } });
    await draft.fill('Unavailable fixture');
    await expect(preview.getByText('Preview ready. No email was sent.')).toHaveCount(0);
    await page.getByRole('button', { name: 'Preview reply' }).click();
    await expect(page.getByText('This case has no eligible verified rider recipient', { exact: false })).toBeVisible();
    await expect(draft).toHaveValue('Unavailable fixture');
    await expect(page.getByRole('button', { name: 'Send reply' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Confirm test reply' })).toHaveCount(0);
  });

  test('support reply confirmation appears only for the local fixture and invalidates edited drafts', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page, { supportReplyTestConfirm: true });
    const item = state.companyCases[0];
    await page.goto('/admin.html#case/' + item.id);
    await page.getByText('Rider reply preview', { exact: true }).click();
    const message = page.getByLabel('Message to the rider');
    const preview = page.getByRole('button', { name: 'Preview reply' });
    const confirm = page.getByRole('button', { name: 'Confirm test reply' });
    await message.fill('Original draft.');
    await preview.click();
    await expect(confirm).toBeVisible();
    await confirm.click();
    const dialog = page.getByRole('dialog', { name: 'Confirm test reply' });
    await expect(dialog).toContainText('does not send email');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(state.posts.filter((event) => event.path.endsWith('/reply-confirm-test'))).toHaveLength(0);
    await message.fill('Exact revised draft.');
    await expect(confirm).toHaveCount(0);
    await preview.click();
    await confirm.click();
    await dialog.getByRole('button', { name: 'Run test confirmation' }).click();
    await expect(page.getByText('Test outcome (simulated): Accepted by email service. No email was sent.')).toBeVisible();
    expect(state.posts.filter((event) => event.path.endsWith('/reply-confirm-test'))).toEqual([{
      path: '/admin/cases/' + item.id + '/reply-confirm-test',
      body: { expectedVersion: 1, message: 'Exact revised draft.', reviewToken: 'fixture-review-token', confirmed: true },
    }]);
    await expect(confirm).toBeDisabled();
  });

  test('private support publishes only the exact approved draft and never retries unknown delivery', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page, { privateSupportPublish: true });
    const item = state.companyCases[0];
    const requests = () => state.posts.filter(event => event.path.endsWith('/reply-publish'));
    await page.goto('/admin.html#case/' + item.id);
    await page.getByText('Rider reply preview', { exact: true }).click();
    const draft = page.getByLabel('Message to the rider');
    const preview = page.getByRole('button', { name: 'Preview reply' });
    const publish = page.getByRole('button', { name: 'Publish private reply', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Publish private reply?' });
    await draft.fill('First draft <b>literal</b>.');
    await preview.click();
    await publish.click();
    await expect(dialog).toContainText('email notice will not contain the message');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    expect(requests()).toHaveLength(0);
    await draft.fill('Second draft, explicitly approved.');
    await expect(publish).toHaveCount(0);
    await preview.click();
    await publish.click();
    await dialog.getByRole('button', { name: 'Publish private reply', exact: true }).click();
    await expect(page.getByText('Private reply published. Email delivery was not confirmed. Do not resend this reply.')).toBeVisible();
    expect(requests()).toEqual([{ path: '/admin/cases/' + item.id + '/reply-publish', body: {
      expectedVersion: 1, message: 'Second draft, explicitly approved.', reviewToken: 'fixture-reviewed-private', confirmed: true,
    } }]);
    await expect(publish).toBeDisabled();
  });

  test('private case access changes explicitly without exposing the rider reference', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page, { privateSharingMode: 'unshared' });
    const item = state.companyCases[0];
    await page.goto('/admin.html#case/' + item.id);
    const panel = page.getByRole('region', { name: 'Private case access' });
    await panel.getByRole('button', { name: 'Enable private case replies' }).click();
    let dialog = page.getByRole('dialog', { name: 'Enable private case replies?' });
    await dialog.getByRole('button', { name: 'Enable private case replies' }).click();
    await expect(panel).toContainText('available to the linked rider');
    expect(state.posts.at(-1)).toEqual({ path: '/admin/cases/' + item.id + '/rider-share',
      body: { expectedVersion: 1, confirmed: true } });
    await panel.getByRole('button', { name: 'Withdraw private case access' }).click();
    dialog = page.getByRole('dialog', { name: 'Withdraw private case access?' });
    await dialog.getByRole('button', { name: 'Withdraw private case access' }).click();
    await expect(panel).toContainText('Private access has been withdrawn');
    await expect(panel.getByRole('button')).toHaveCount(0);
    expect(state.posts.at(-1)).toEqual({ path: '/admin/cases/' + item.id + '/rider-withdraw',
      body: { expectedVersion: 2, confirmed: true } });
  });

  test('private rider follow-ups are hidden by default and request no content', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#case/' + state.companyCases[0].id);
    await expect(page.getByRole('region', { name: 'Case actions' })).toBeVisible();
    await expect(page.getByText('Rider follow-ups', { exact: true })).toHaveCount(0);
    expect(state.riderFollowUpReads).toEqual([]);
  });

  test('private rider follow-ups load on demand as literal text, clear on close and support safe retry', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const item = state.companyCases[0];
    const text = 'Rider message <b>literal tag</b>';
    state.riderFollowUps.set(item.id, { status: 503, error: 'not_available' });
    await page.goto('/admin.html#case/' + item.id);
    const header = page.locator('summary', { hasText: /^Rider follow-ups$/ });
    const messages = page.getByRole('list', { name: 'Rider follow-up messages' });
    await expect(header).toBeVisible();
    expect(state.riderFollowUpReads).toEqual([]);
    await header.click();
    await expect(page.getByText('Rider follow-ups could not be loaded.')).toBeVisible();
    state.riderFollowUps.set(item.id, [{ message: text, createdAt: 1800000000000, staffNote: 'Never display this' }]);
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(messages.getByText(text, { exact: true })).toBeVisible();
    await expect(messages.locator('b')).toHaveCount(0);
    await expect(messages).not.toContainText('Never display this');
    await header.click();
    await expect(page.getByText(text, { exact: true })).toHaveCount(0);
    state.riderFollowUps.set(item.id, []);
    await header.click();
    await expect(page.getByText('No rider follow-ups yet.')).toBeVisible();
    expect(state.riderFollowUpReads).toEqual([item.id, item.id, item.id]);
  });

  test('private rider follow-ups discard late results, and cancel a password prompt on case switch', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const [item, other] = state.companyCases;
    const late = 'Late private fixture text';
    let finish;
    state.riderFollowUps.set(item.id, () => new Promise(resolve => { finish = resolve; }));
    await page.goto('/admin.html#case/' + item.id);
    const header = page.locator('summary', { hasText: /^Rider follow-ups$/ });
    await header.click();
    await expect.poll(() => typeof finish).toBe('function');
    await header.click();
    await expect(page.getByText('Loading rider follow-ups…')).toHaveCount(0);
    finish([{ message: late, createdAt: 1800000000000 }]);
    await expect(page.getByText(late, { exact: true })).toHaveCount(0);
    state.riderFollowUps.set(item.id, { status: 403, error: 'reauth_required' });
    await header.click();
    await page.getByRole('button', { name: 'Confirm password' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(dialog).toBeVisible();
    await page.evaluate(id => { location.hash = 'case/' + id; }, other.id);
    await expect(page.getByRole('heading', { name: other.title })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(late, { exact: true })).toHaveCount(0);
    expect(state.riderFollowUpReads).toEqual([item.id, item.id]);
    expect(state.posts).toEqual([]);
  });

  test('support reply activity shows private case status without implying delivery or offering a send', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const item = state.companyCases[0];
    item.status = 'resolved';
    const preparedAt = 1800000000000;
    state.supportReplyActivity.set(item.id, [
      'prepared_not_sent', 'not_attempted', 'claimed', 'provider_accepted', 'provider_refused', 'unknown',
      'unrecognised-state',
    ].map((state, index) => ({ id: 'not-rendered-' + index, state, preparedAt, finishedAt: null,
      providerId: 'not-rendered-provider', email: 'fixed-privacy-marker@example.test', message: 'Never render reply bodies here' })));
    await page.goto('/admin.html#case/' + item.id);
    await page.getByText('Rider reply activity', { exact: true }).click();
    const records = page.getByRole('list', { name: 'Rider reply records' });
    await expect(records.getByRole('listitem')).toHaveCount(6);
    for (const label of ['Prepared, not sent', 'Not attempted', 'Send status pending', 'Accepted by email service',
      'Rejected by email service', 'Send status unknown']) {
      await expect(records.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(records.getByText('Delivery is not confirmed.', { exact: false })).toBeVisible();
    await expect(records).not.toContainText(/fixed-privacy-marker|never render reply bodies|not-rendered|unrecognised-state/i);
    await expect(page.getByText('Rider reply preview', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Send reply' })).toHaveCount(0);
    expect(state.supportReplyReads).toEqual([item.id]);
  });

  test('support reply activity preserves empty, unavailable and out-of-scope cases', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    const item = state.companyCases[0];
    const url = '/admin.html#case/' + item.id;
    await page.goto(url);
    await expect(page.getByRole('region', { name: 'Case actions' })).toBeVisible();
    await expect.poll(() => state.supportReplyReads.length).toBe(1);
    await expect(page.getByText('Rider reply activity', { exact: true })).toHaveCount(0);
    state.supportReplyActivity.set(item.id, null);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Case actions' })).toBeVisible();
    await expect.poll(() => state.supportReplyReads.length).toBe(2);
    await expect(page.getByText('Rider reply activity', { exact: true })).toHaveCount(0);
    item.assignedTo = 'rider_maya';
    await page.reload();
    await expect(page.getByRole('region', { name: 'Case actions' })).toBeVisible();
    await expect(page.getByText('Rider reply activity', { exact: true })).toHaveCount(0);
    expect(state.supportReplyReads).toHaveLength(2);
    await page.goto('/admin.html#case/' + state.companyCases[1].id);
    await expect(page.locator('.page-title')).toHaveText('Moderation decision review');
    await expect(page.getByText('Rider reply activity', { exact: true })).toHaveCount(0);
    expect(state.supportReplyReads).toHaveLength(2);
  });

  test('staff can create a company case and every action stays on the same audit timeline', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#cases');
    await page.getByRole('button', { name: 'New case' }).click();
    const dialog = page.getByRole('dialog', { name: 'New company case' });
    await dialog.getByLabel('Case category').selectOption('support');
    await dialog.getByLabel('Case title').fill('Rider cannot restore account access');
    await dialog.getByLabel('Internal description').fill('Account recovery investigation only');
    await dialog.getByRole('button', { name: 'Create internal case' }).click();
    await expect(page.locator('.page-title')).toHaveText('Rider cannot restore account access');
    await page.getByLabel('Note for the audit log').fill('Confirmed account case opened by staff.');
    await page.getByRole('button', { name: 'Add internal note' }).click();
    await expect(page.getByRole('list', { name: 'Case activity history' })).toContainText('Confirmed account case opened');
  });

  test('case titles remain inert text, not executable HTML', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#cases');
    await page.getByRole('button', { name: 'New case' }).click();
    const dialog = page.getByRole('dialog', { name: 'New company case' });
    await dialog.getByLabel('Case title').fill('<img src=x onerror="window.__case_xss=1">');
    await dialog.getByRole('button', { name: 'Create internal case' }).click();
    await expect(page.locator('.page-title')).toContainText('<img src=x onerror=');
    expect(await page.evaluate(() => window.__case_xss)).toBeUndefined();
    await expect(page.locator('#page img')).toHaveCount(0);
  });

  test('moderators can see internal appeal cases but not customer support or privacy records', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'moderator' });
    await page.goto('/admin.html#cases');
    await expect(page.locator('.case-item')).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Moderation decision review' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Workstream' }).locator('option', { hasText: 'Customer support' })).toHaveCount(0);
  });

  test('Case Desk marks overdue internal targets without treating resolved cases as overdue', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.companyCases[0].dueAt = new Date(Date.now() - 3_600_000).toISOString();
    state.companyCases[1].dueAt = new Date(Date.now() + 86_400_000).toISOString();
    await page.goto('/admin.html#cases');

    const overdue = page.locator('[data-case-id="11111111-1111-4111-8111-111111111111"]');
    const scheduled = page.locator('[data-case-id="22222222-2222-4222-8222-222222222222"]');
    await expect(overdue).toHaveAttribute('data-follow-up', 'overdue');
    await expect(overdue).toContainText('Internal target overdue');
    await expect(scheduled).toHaveAttribute('data-follow-up', 'normal');
    await expect(scheduled).not.toContainText('Internal target overdue');

    await overdue.getByRole('link', { name: 'Account sign-in assistance' }).click();
    await expect(page.locator('.case-detail-overdue-target')).toContainText('Internal target overdue');
    // An ISO timestamp from the API must populate datetime-local without
    // crashing the entire case view (numeric epoch values also remain valid).
    await expect(page.getByRole('region', { name: 'Case actions' })).toBeVisible();
    await expect(page.getByLabel('Internal follow-up target')).toHaveValue(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    state.companyCases[0].status = 'resolved';
    await page.goto('/admin.html#cases');
    await expect(page.locator('[data-case-id="11111111-1111-4111-8111-111111111111"]')).toHaveAttribute('data-follow-up', 'normal');
  });

  test('Case Desk loaded record count updates after another bounded page is fetched', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.route('**/admin/cases?*', async (route) => {
      const nextPage = new URL(route.request().url()).searchParams.has('before');
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({
          items: nextPage ? state.companyCases.slice(2, 4) : state.companyCases.slice(0, 2),
          hasMore: !nextPage,
          nextCursor: nextPage ? null : 'test-second-page',
          generatedAt: Date.now(),
        }),
      });
    });
    await page.goto('/admin.html#cases');
    await expect(page.locator('.case-item')).toHaveCount(2);
    await expect(page.locator('.case-page-note')).toContainText('All 2 cases shown');
    await page.getByRole('button', { name: 'Load older cases' }).click();
    await expect(page.locator('.case-item')).toHaveCount(4);
    await expect(page.locator('.case-page-note')).toContainText('All 4 cases shown');
  });

  test('support sees support cases only, while analysts cannot open the case desk', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'support' });
    await page.goto('/admin.html#cases');
    await expect(page.locator('.page-title')).toHaveText('Case desk');
    await expect(page.locator('.case-item')).toHaveCount(1);
    await expect(page.getByRole('combobox', { name: 'Workstream' }).locator('option', { hasText: 'Privacy requests' })).toHaveCount(0);
    await page.goto('/admin.html#case/33333333-3333-4333-8333-333333333333');
    await expect(page).toHaveURL(/#case\/33333333-3333-4333-8333-333333333333$/);
    await expect(page.locator('#page')).toContainText('Case not available');
  });

  test('mobile masthead stays fixed and the navigation drawer has a visible close button', async ({ page }, testInfo) => {
    test.skip(!/phone/.test(testInfo.project.name), 'Phones only');
    await signIn(page);
    await mockModerationApi(page);
    // Insights is long on every phone; the compact Overview may not scroll.
    await page.goto('/admin.html#insights');
    await expect(page.locator('.sidebar')).toHaveCSS('position', 'fixed');
    await expect(page.locator('.chart-card').first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 1100));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
    const top = await page.locator('.sidebar').evaluate((node) => node.getBoundingClientRect().top);
    expect(Math.abs(top)).toBeLessThanOrEqual(1);
    await page.locator('#menuToggle').click();
    await expect(page.getByText('Staff operations', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Close navigation' }).click();
    await expect(page.locator('#menuToggle')).toBeFocused();
    await expect(page.locator('#menuToggle')).toHaveAttribute('aria-expanded', 'false');
  });

  test('mobile navigation keeps staff inside the drawer until it closes', async ({ page }, testInfo) => {
    test.skip(!/phone/.test(testInfo.project.name), 'Phones only');
    await page.addInitScript((riderId) => {
      localStorage.setItem('rider-comms-staff-session-v1', JSON.stringify({ riderId, token: 'admin-token' }));
    }, ADMIN_ID);
    await mockModerationApi(page);
    await page.goto('/staff/');
    const review = page.getByRole('button', { name: 'Review reports' });
    await expect(review).toBeVisible();
    await page.getByRole('button', { name: 'Open menu' }).click();
    const dialog = page.getByRole('dialog', { name: 'Staff operations' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Overview' })).toBeFocused();
    await expect(page.locator('.main')).toHaveAttribute('inert', '');
    expect(await review.evaluate((button) => {
      button.focus();
      return document.activeElement === button;
    })).toBe(false);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeFocused();
    await expect(review).toBeVisible();
    await openSection(page, 'Riders');
    await expect(page.getByRole('heading', { name: 'Riders', exact: true })).toBeVisible();
    await expect(page.getByLabel('Search riders')).toBeVisible();
  });

  test('operations home links real work to existing staff sections', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html');
    const operations = page.getByRole('region', { name: 'Operations at a glance' });
    await expect(operations).toContainText('Reports awaiting review');
    await expect(operations).toContainText('Rides in progress');
    await operations.getByRole('button', { name: 'Review reports' }).click();
    await expect(page.locator('.page-title')).toHaveText('Moderation');
    await openSection(page, 'Overview');
    await operations.getByRole('button', { name: 'Open case desk' }).click();
    await expect(page.locator('.page-title')).toHaveText('Case desk');
  });

  test('workspace toolbar tracks navigation and opens command search with restored focus', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#overview');
    const toolbar = page.getByRole('banner', { name: 'Workspace navigation' });
    const current = page.locator('#workspaceCurrentSection');
    // Wide screens: search sits in the top bar; the toolbar row appears only
    // for sections with several pages, where it lists them.
    const trigger = page.locator('#globalSearchTrigger');
    await expect(current).toHaveText('Overview');
    await expect(page.locator('.page-eyebrow')).toHaveCount(0);
    await expect(page.locator('.page-title')).toHaveText('Overview');
    if (page.viewportSize().width >= 900) {
      await expect(toolbar).toBeHidden();
      await expect(trigger).toBeVisible();
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Search operations' });
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
    } else {
      await expect(toolbar).toBeHidden();
    }
    await openSection(page, 'Riders');
    await expect(current).toHaveText('Riders');
    await openSection(page, 'Action inbox');
    await expect(current).toHaveText('Action inbox');
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
    await openSection(page, 'Audit log');
    await expect(current).toHaveText('Audit log');
    if (page.viewportSize().width >= 900) {
      await expect(toolbar).toBeVisible();
      await expect(page.locator('#subnav [aria-current="page"]')).toHaveText('Audit log');
    }
  });

  test('page headers keep tasks visible and context available without repeated branding', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
    await expect(page.locator('.page-eyebrow')).toHaveCount(0);
    // No disclosure of definitions above the work; a page shows live context only.
    await expect(page.locator('.page-context')).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Action inbox sources' })).toBeVisible();
    // How the queue works sits behind the ⓘ beside the title, like every page.
    await expect(page.locator('details.inbox-intro')).toHaveCount(0);
    await page.getByRole('button', { name: 'About Action inbox' }).click();
    await expect(page.locator('.info-bubble')).toContainText('record a decision in Moderation');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
  });

  test('each page has its own job: Overview queues, Insights trends, Company areas directory', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#overview');
    const work = page.getByRole('region', { name: 'Operations at a glance' });
    // Reports, three case queues (from the case summary), partner applications and rides on the road.
    await expect(work.locator('.operation-card')).toHaveCount(6);
    await expect(work.locator('.operation-card', { hasText: 'Cases without an owner' }).locator('.operation-value')).toHaveText('4');
    await expect(work.locator('.operation-card', { hasText: 'Urgent cases' }).locator('.operation-value')).toHaveText('1');
    // When the queue figures were taken sits beside the queue heading.
    await expect(work.locator('.operations-updated')).toContainText('Updated');
    await expect(page.locator('.overview-highlight')).toHaveCount(0);
    // This week's four headline figures, with trend lines but no charts.
    await expect(page.getByRole('region', { name: 'This week' }).locator('.kpi')).toHaveCount(4);
    await expect(page.locator('.kpi')).toHaveCount(4);
    await expect(page.locator('.chart-card')).toHaveCount(0);
    await expect(page.locator('.reporting-range-select')).toHaveCount(0);
    await work.getByRole('button', { name: 'Assign cases' }).click();
    await expect(page).toHaveURL(/#cases$/);
    await expect(page.getByRole('combobox', { name: 'Ownership' })).toHaveValue('unassigned');
    await openSection(page, 'Insights');
    // The headline figures and trend charts (trust and safety has its own below).
    await expect(page.locator('.kpis').first().locator('.kpi')).toHaveCount(8);
    await expect(page.locator('.charts .chart-card')).toHaveCount(4);
    // Live and queue figures stay on the Overview.
    await expect(page.locator('.kpi-label', { hasText: /^Live now$/ })).toHaveCount(0);
    await expect(page.locator('.kpi-label', { hasText: /^Open reports$/ })).toHaveCount(0);
    await openSection(page, 'Company areas');
    await expect(page.getByRole('region', { name: 'Company operations' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Review Social queue' })).toBeVisible();
  });

  test('command search shows permitted pages and opens a rider record without exposing markup', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html');
    // The nav is authorised after /admin/me but intentionally stays in a closed drawer on mobile.
    await expect(page.locator('#nav')).not.toHaveAttribute('hidden', '');
    const trigger = await page.locator('#globalSearchMobile').isVisible()
      ? page.locator('#globalSearchMobile') : page.locator('#globalSearchTrigger');
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Search operations' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Moderation/ })).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'Search pages and riders' }).fill('maya');
    await expect(dialog.locator('#globalSearchRiders .search-result')).toHaveCount(1);
    await expect.poll(() => state.riderQueries).toContain('maya');
    await dialog.getByRole('button', { name: /Maya.*Rider/ }).click();
    await expect(page).toHaveURL(/#rider\/rider_maya$/);
    await expect(page.locator('.rider-header h1')).toHaveText('Maya');
    await expect(dialog).not.toBeVisible();
  });


  for (const entry of ['/admin.html', '/staff/']) {
    test(`command search keyboard navigation works in ${entry}`, async ({ page }) => {
      if (entry === '/staff/') {
        await page.addInitScript((riderId) => {
          localStorage.setItem('rider-comms-staff-session-v1',
            JSON.stringify({ riderId, token: 'admin-token' }));
        }, ADMIN_ID);
      } else {
        await signIn(page);
      }
      await mockModerationApi(page);
      await page.goto(entry);
      await expect(page.locator('#nav')).not.toHaveAttribute('hidden', '');
      await page.keyboard.press('ControlOrMeta+k');
      const dialog = page.getByRole('dialog', { name: 'Search operations' });
      const input = dialog.getByRole('searchbox', { name: 'Search pages and riders' });
      const results = dialog.locator('.search-result');
      await expect(dialog).toBeVisible();
      await expect(input).toBeFocused();
      await expect(dialog.locator('.search-shortcuts')).toContainText('Move');

      await input.press('ArrowDown');
      await expect(results.first()).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(results.nth(1)).toBeFocused();
      await page.keyboard.press('End');
      await expect(results.last()).toBeFocused();
      await page.keyboard.press('Home');
      await expect(results.first()).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(input).toBeFocused();

      // Home/End still edit text in the search field rather than stealing focus.
      await input.fill('maya');
      await input.press('Home');
      await expect(input).toBeFocused();
      const rider = dialog.locator('#globalSearchRiders .search-result');
      await expect(rider).toHaveCount(1);
      await input.press('ArrowDown');
      await expect(rider).toBeFocused();
      await page.keyboard.press('ArrowUp');
      await expect(input).toBeFocused();
      await input.press('ArrowUp');
      await expect(rider).toBeFocused();
      await page.keyboard.press('Enter');

      await expect(page).toHaveURL(new RegExp('#rider/rider_maya$'));
      await expect(page.locator('.rider-header h1')).toHaveText('Maya');
      await expect(dialog).not.toBeVisible();
    });
  }

  test('a late search response cannot replace newer results or execute rider markup', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    const hold = await holdApiResponse(page,
      (url) => url.pathname === '/admin/riders' && url.searchParams.get('q') === 'maya',
      200, { riders: [RIDERS[0]] });
    await page.goto('/admin.html');
    // The nav is authorised after /admin/me but intentionally stays in a closed drawer on mobile.
    await expect(page.locator('#nav')).not.toHaveAttribute('hidden', '');
    await page.keyboard.press('/');
    const dialog = page.getByRole('dialog', { name: 'Search operations' });
    await expect(dialog).toBeVisible();
    const input = dialog.getByRole('searchbox', { name: 'Search pages and riders' });
    await input.fill('maya');
    await hold.received;
    await input.fill('rex');
    await expect(dialog.locator('#globalSearchRiders .search-result')).toHaveCount(1);
    await expect(dialog.locator('#globalSearchRiders .search-result')).toContainText('<b>Rex</b>');
    await expect(dialog.locator('#globalSearchRiders .search-result b')).toHaveCount(0);
    const stale = page.waitForResponse((item) => new URL(item.url()).pathname === '/admin/riders'
      && new URL(item.url()).searchParams.get('q') === 'maya');
    hold.release();
    await stale;
    await page.waitForTimeout(100);
    await expect(dialog.locator('#globalSearchRiders .search-result')).toHaveCount(1);
    await expect(dialog.locator('#globalSearchRiders .search-result')).toContainText('<b>Rex</b>');
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  });

  test('command search respects analyst permissions and closes with Escape', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page, { role: 'analyst' });
    await page.goto('/admin.html');
    // The nav is authorised after /admin/me but intentionally stays in a closed drawer on mobile.
    await expect(page.locator('#nav')).not.toHaveAttribute('hidden', '');
    await page.keyboard.press('ControlOrMeta+k');
    const dialog = page.getByRole('dialog', { name: 'Search operations' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Overview/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /System/ })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /Riders/ })).toHaveCount(0);
    await dialog.getByRole('searchbox', { name: 'Search pages and riders' }).fill('maya');
    await expect(dialog.locator('#globalSearchRiders .search-result')).toHaveCount(0);
    expect(state.riderQueries).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  });


  test('global search never replaces an open staff confirmation dialog', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#rider/rider_maya');
    await page.locator('.rider-actions').getByRole('button', { name: 'Suspend' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Suspend Maya?' });
    await expect(confirmation).toBeVisible();
    await page.keyboard.press('ControlOrMeta+k');
    await expect(page.getByRole('dialog', { name: 'Search operations' })).toBeHidden();
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
  });

  test('rider 360 section shortcuts scroll without changing the record route', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#rider/rider_maya');
    const jump = page.getByRole('navigation', { name: 'Rider record sections' });
    await expect(jump.getByRole('button', { name: 'Account details' })).toBeVisible();
    await jump.getByRole('button', { name: 'Sign-in history' }).click();
    await expect(page.locator('#rider-section-sign-in-history')).toBeFocused();
    await expect(page).toHaveURL(/#rider\/rider_maya$/);
  });

  test('reviews a hidden Rider Social post: its photo, a required note, and the audit log', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    await page.getByRole('button', { name: 'Social posts' }).click();
    await expect(page.getByRole('button', { name: 'Social posts' })).toBeFocused();
    // Tabs scroll horizontally on phones without widening the page.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const card = page.locator('article[data-post-id]');
    await expect(card).toContainText('3 reports');
    await expect(card).toContainText('@rex · rider_badactor');
    await expect(card.locator('.report-details')).toHaveText('<b>Selling</b> cheap parts');
    await expect(card.getByRole('img', { name: 'Photo 1 of 1' })).toBeVisible();
    await card.getByRole('button', { name: 'Remove post' }).click();
    await expect(card.locator('.error-text')).toContainText('Write a note first');
    await card.locator('textarea').fill('Scam listing.');
    await card.getByRole('button', { name: 'Remove post' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Remove this Social post?' });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Remove post' }).click();
    await expect(page.locator('.empty-title')).toHaveText('No hidden posts');
    expect(state.posts.at(-1)).toEqual({ path: '/moderation/social-posts/11111111-1111-4111-8111-111111111111/remove', body: { note: 'Scam listing.' } });
    await openSection(page, 'Audit log');
    await expect(page.locator('.list-row .person-name')).toHaveText('Removed a Social post: Rex');
  });

  test('staff select several open reports and dismiss them with one note', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.reports.push({ ...state.reports[0], id: 'report-2' }, { ...state.reports[0], id: 'report-3' });
    await page.goto('/admin.html#moderation');
    const bar = page.getByRole('group', { name: 'Bulk actions' });
    await expect(bar.getByRole('button', { name: 'Dismiss selected' })).toBeDisabled();
    await page.getByRole('checkbox', { name: 'Select report report-1' }).check();
    await page.getByRole('checkbox', { name: 'Select report report-3' }).check();
    await expect(bar).toContainText('2 selected');
    await expect(bar.getByRole('checkbox', { name: 'Select all open reports' })).not.toBeChecked();
    await bar.getByRole('button', { name: 'Dismiss selected' }).click();
    const dialog = page.getByRole('dialog', { name: 'Dismiss 2 reports?' });
    await dialog.getByRole('button', { name: 'Duplicate reports of the same incident.' }).click();
    await dialog.getByRole('button', { name: 'Dismiss reports' }).click();
    await expect(page.locator('.flash')).toHaveText('2 dismissed.');
    await expect(page.locator('.report[data-report-id]')).toHaveCount(1);
    await expect(page.locator('.report[data-report-id="report-2"]')).toBeVisible();
    await expect(bar).toHaveCount(0); // a single report has no bulk bar
    expect(state.posts.at(-1)).toEqual({ path: '/moderation/reports/dismiss-many', body: { reportIds: ['report-1', 'report-3'], note: 'Duplicate reports of the same incident.' } });
  });

  test('shows the open queue safely and dismisses a report with a required note', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/moderation.html');
    await expect(page).toHaveURL(/admin\.html#moderation$/);
    // One open rider report plus one hidden Social post.
    await expect(page.locator('#navReportCount')).toHaveText('2');

    const card = page.locator('.report[data-report-id="report-1"]');
    await expect(card.locator('.badge').first()).toHaveText('Harassment');
    await expect(card).toContainText('Rex');
    await expect(card).toContainText('@rex · rider_badactor');
    await expect(card).toContainText('@maya_moto · rider_reporter');
    await expect(card).toContainText('3 reports against this rider');
    // Rider-written details are shown as text, never run as HTML.
    await expect(card.locator('.badge', { hasText: 'From the ride roster' })).toBeVisible();
    await expect(card.locator('.report-details')).toHaveText('<img src=x onerror="window.__xss=1"> kept messaging me');
    await expect(card.locator('img')).toHaveCount(0);
    expect(await page.evaluate(() => window.__xss)).toBeUndefined();

    await card.getByRole('button', { name: 'Dismiss' }).click();
    await expect(card.locator('.error-text')).toContainText('Write a note first');
    expect(state.posts).toHaveLength(0);

    await card.locator('textarea').fill('Checked the chat history; no harassment.');
    await card.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.locator('.empty-title')).toHaveText('No open reports');
    expect(state.posts).toEqual([{ path: '/moderation/reports/report-1/resolve', body: { resolution: 'dismiss', note: 'Checked the chat history; no harassment.' } }]);

    await openSection(page, 'Audit log');
    await expect(page.locator('.list-row .person-name')).toHaveText('Dismissed a report: Rex');
    await expect(page.locator('.list-row')).toContainText('Checked the chat history; no harassment.');
  });

  test('suspends only after confirmation, then allows unsuspending', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const card = page.locator('.report[data-report-id="report-1"]');
    await card.locator('textarea').fill('Repeated threats in messages.');

    await card.getByRole('button', { name: 'Suspend rider' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Suspend this rider?' });
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    expect(state.posts).toHaveLength(0);

    await card.getByRole('button', { name: 'Suspend rider' }).click();
    await confirmation.getByRole('button', { name: 'Suspend rider' }).click();
    await expect(page.locator('.empty-title')).toHaveText('No open reports');
    expect(state.posts[0]).toEqual({ path: '/moderation/reports/report-1/resolve', body: { resolution: 'suspend', note: 'Repeated threats in messages.', days: 7 } });

    await page.getByRole('button', { name: 'Actioned' }).click();
    const actioned = page.locator('.report[data-report-id="report-1"]');
    await expect(actioned.locator('.badge[data-tone="danger"]')).toHaveText('Suspended');
    await actioned.locator('textarea').fill('Appeal accepted.');
    await actioned.getByRole('button', { name: 'Unsuspend rider' }).click();
    await expect(page.locator('.report[data-report-id="report-1"] .badge[data-tone="danger"]')).toHaveCount(0);
    expect(state.posts[1]).toEqual({ path: '/moderation/riders/rider_badactor/unsuspend', body: { note: 'Appeal accepted.' } });
  });


  for (const colorScheme of ['light', 'dark']) {
    test(`keeps the rider notice separate from the staff audit note in ${colorScheme}`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme });
      await signIn(page);
      const state = await mockModerationApi(page, {
        decisionForm: { guidelines: { zero_tolerance: { heading: 'Zero tolerance', anchor: 'zero-tolerance' } } },
      });
      await page.goto('/admin.html#moderation');
      const card = page.locator('.report[data-report-id="report-1"]');
      await card.locator('textarea').fill('Internal review notes.');
      await card.getByRole('button', { name: 'Suspend rider' }).click();
      const dialog = page.getByRole('dialog', { name: 'Suspend this rider?' });
      await dialog.getByRole('button', { name: 'Suspend rider' }).click();
      await expect(dialog.getByRole('alert')).toContainText('Choose a guideline');
      expect(state.posts).toHaveLength(0);
      await dialog.getByRole('combobox', { name: 'Guideline section' }).selectOption('zero_tolerance');
      await dialog.getByRole('textbox', { name: 'Message to the rider' }).fill('We reviewed the messages.');
      await expect(dialog.getByRole('alert')).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: 'Use a starting message' })).toBeDisabled();
      await dialog.getByRole('textbox', { name: 'Legal ground (if applicable)' }).fill('Example legal basis');
      const riderPanel = dialog.getByRole('group', { name: 'What the rider sees' });
      const previewHeading = riderPanel.getByRole('heading', { name: 'Notice preview' });
      await previewHeading.scrollIntoViewIfNeeded();
      await expect(riderPanel).toContainText('Zero tolerance: We reviewed the messages.');
      await expect(riderPanel).toContainText('Legal ground: Example legal basis');
      await expect(riderPanel).not.toContainText('Internal review notes.');
      await testInfo.attach('decision-preview', { body: await dialog.screenshot(), contentType: 'image/png' });
      await expectNoAxeViolations(page);
      await dialog.getByRole('button', { name: 'Suspend rider' }).click();
      await expect(page.locator('.empty-title')).toHaveText('No open reports');
      expect(state.posts[0].body).toEqual({
        resolution: 'suspend', note: 'Internal review notes.', days: 7,
        riderDecision: { guidelineKey: 'zero_tolerance', message: 'We reviewed the messages.', legalGround: 'Example legal basis' },
      });
    });
  }

  test('overview shows KPIs with period comparisons and switches between 7 and 30 days', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#insights');

    const kpi = (label) => page.locator('.kpi').filter({ has: page.locator('.kpi-label', { hasText: new RegExp(`^${label}$`) }) });
    await expect(kpi('New riders').locator('.kpi-value')).toHaveText('85');
    await expect(kpi('New riders').locator('.delta')).toHaveText('+25%');
    await expect(kpi('New riders').locator('.delta')).toHaveAttribute('data-tone', 'good');
    await expect(kpi('Messages sent').locator('.delta')).toHaveText('-8.8%');
    await expect(kpi('Messages sent').locator('.delta')).toHaveAttribute('data-tone', 'bad');
    // Fewer reports is good news.
    await expect(kpi('Reports filed').locator('.kpi-value')).toHaveText('5');
    await expect(kpi('Reports filed').locator('.delta')).toHaveText('-50%');
    await expect(kpi('Reports filed').locator('.delta')).toHaveAttribute('data-tone', 'good');
    await expect(kpi('Total riders').locator('.kpi-value')).toHaveText('1,284');
    await expect(kpi('Total riders').locator('.kpi-foot')).toHaveText('86% verified · 3 suspended');
    await expect(kpi('Stickiness').locator('.kpi-value')).toHaveText('27%');
    await expect(kpi('Moderation decisions').locator('.kpi-value')).toHaveText('3');
    await expect(kpi('Reports filed').getByRole('link', { name: 'Review queue' })).toHaveAttribute('href', '#moderation');
    await expect(page.locator('body')).toContainText('Blocked by the content filter this week');

    await page.getByRole('combobox', { name: 'Reporting period' }).selectOption('30');
    await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveValue('30');
    await expect(kpi('New riders').locator('.kpi-value')).toHaveText('310');
    await expect(kpi('New riders').locator('.delta')).toHaveText('0%');
    await expect(page.locator('.chart-card').first().locator('.card-description')).toHaveText('Sign-ups in the last 30 days');
    // The choice is remembered for next time.
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveValue('30');
  });

  test('area charts compare periods, average distinct-rider counts and read out values', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#insights');
    const charts = page.locator('.charts .chart-card');
    await expect(charts).toHaveCount(4);

    const signups = charts.filter({ hasText: 'New riders' }).first();
    // Last 7 days of 5 + (i % 7) sum to 56; the previous 7 also sum to 56.
    await expect(signups.locator('.chart-total')).toHaveText('56');
    await expect(signups.locator('.chart-line')).not.toHaveCount(0);
    await expect(signups.locator('.chart-line.partial')).toHaveCount(1);
    await expect(signups.locator('.chart-compare')).toHaveCount(1);

    const active = charts.filter({ hasText: 'Active riders' }).first();
    // Distinct riders per day are averaged, not summed: 255..259 average 257.
    await expect(active.locator('.chart-total')).toHaveText('257');
    await expect(active.locator('.card-description')).toHaveText('Riders active, daily average over the last 7 days');
    await expect(active.locator('.chart-untracked')).toHaveCount(1);
    // The shaded stretch is explained in the legend; charts tracked throughout don't show the key.
    await expect(active.locator('.legend-key.untracked')).toHaveText('Not tracked yet');
    await expect(signups.locator('.legend-key.untracked')).toHaveCount(0);

    await signups.locator('svg.chart-svg').scrollIntoViewIfNeeded();
    const svgBox = await signups.locator('svg.chart-svg').boundingBox();
    await page.mouse.move(svgBox.x + 6, svgBox.y + svgBox.height / 2);
    await expect(signups.locator('.tooltip')).toBeVisible();
    await expect(signups.locator('.tooltip-date')).toHaveText(/^September 24$/);
    await signups.locator('svg.chart-svg').focus();
    await page.keyboard.press('ArrowRight');
    await expect(signups.locator('.tooltip-date')).toHaveText('September 30 · so far');

    await signups.getByRole('button', { name: 'View as table' }).click();
    await expect(signups.locator('tbody tr')).toHaveCount(7);
    await expect(signups.locator('thead')).toContainText('Previous period');
  });

  for (const [status, body] of [
    [200, OVERVIEW],
    [403, { error: 'permission_required', permission: 'view_overview' }],
  ]) {
    test(`a late overview ${status} response cannot replace the current riders page`, async ({ page }) => {
      await signIn(page);
      await mockModerationApi(page);
      const hold = await holdApiResponse(page, `${API}/admin/overview`, status, body);
      await page.goto('/admin.html');
      await hold.received;

      await openSection(page, 'Riders');
      await expect(page.getByLabel('Search riders')).toBeVisible();
      const response = page.waitForResponse((item) => item.url() === `${API}/admin/overview`);
      hold.release();
      await response;
      // Give the browser an opportunity to process the earlier request's continuation.
      await page.waitForTimeout(100);
      await expect(page.locator('.page-title')).toHaveText('Riders');
      await expect(page.getByLabel('Search riders')).toBeVisible();
      // On narrow screens the drawer is deliberately closed, even when staff
      // navigation remains available. Do not require it to be visually open.
      await expect(page.locator('#nav')).not.toHaveAttribute('hidden', '');
    });
  }

  test('a late moderation queue cannot overwrite the riders page', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    const hold = await holdApiResponse(
      page,
      (url) => url.pathname === '/moderation/reports' && url.searchParams.get('status') === 'open',
      200,
      { reports: [OPEN_REPORT] },
    );
    await page.goto('/admin.html#moderation');
    await hold.received;

    await openSection(page, 'Riders');
    await expect(page.getByLabel('Search riders')).toBeVisible();
    const response = page.waitForResponse((item) => new URL(item.url()).pathname === '/moderation/reports');
    hold.release();
    await response;
    await page.waitForTimeout(100);
    await expect(page.locator('.page-title')).toHaveText('Riders');
    await expect(page.locator('.report')).toHaveCount(0);
  });

  test('System shows app crash reports grouped, as plain text, with a period switch', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#system');
    await expect(page.getByRole('heading', { name: 'App crashes' })).toBeVisible();
    const crashes = page.getByRole('list', { name: 'Crash reports' });
    await expect(crashes.locator('.crash-group')).toHaveCount(2);
    const first = crashes.locator('.crash-group').first();
    await expect(first).toContainText("TypeError: Cannot read property 'tier' of undefined");
    await expect(first).toContainText('Android · v1.2.0 · render:settings');
    await expect(first).toContainText('14×');
    await expect(first.locator('.badge')).toHaveText('3 fatal');
    await first.getByText('Latest stack trace').click();
    await expect(first.locator('pre')).toContainText('at SettingsScreen');
    // Report text is untrusted: it is shown as text, never as markup.
    const second = crashes.locator('.crash-group').nth(1);
    await expect(second).toContainText('<img src=x onerror=alert(1)>');
    await expect(second.locator('img')).toHaveCount(0);
    await expect(second.locator('details')).toHaveCount(0);
    await expect(page.locator('.kpi').filter({ hasText: 'Crash reports' })).toContainText('Android 14 · Web app 2');

    await page.getByRole('group', { name: 'Crash report period' }).getByRole('button', { name: 'Today' }).click();
    await expect(page.getByText('Nothing reported today.')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Crash report period' }).getByRole('button', { name: 'Today' })).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('System shows what is kept and for how long, with the last clean-up', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#system');
    await expect(page.getByRole('heading', { name: 'Data & retention' })).toBeVisible();
    const table = page.getByRole('region', { name: 'What we keep' });
    const messages = table.locator('tr[data-retention="directMessages"]');
    await expect(messages).toContainText('Direct messages');
    await expect(messages).toContainText('12 months, or until either rider deletes their account');
    await expect(messages).toContainText('1,234');
    await expect(messages.locator('.badge')).toHaveText('Within limit');
    await expect(table.locator('tr[data-retention="accounts"] .badge')).toHaveText('Until deletion');
    await expect(table.locator('tr[data-retention="voice"]')).toContainText('Not stored');
    await expect(page.locator('.kpi').filter({ hasText: 'Last clean-up' })).toContainText('5 records removed');
    await expect(page.locator('.kpi').filter({ hasText: 'Kept too long' })).toContainText('0');
    await expect(page.getByText('Retention needs attention')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('System warns when data is kept too long or the clean-up stops', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.retentionOverdue = true;
    state.retentionLate = true;
    await page.goto('/admin.html#system');
    const warning = page.locator('.system-warning').filter({ hasText: 'Retention needs attention' });
    await expect(warning).toContainText('The retention clean-up last finished 3h ago. It should run every 15 minutes.');
    await expect(warning).toContainText('The last retention clean-up failed 1h ago.');
    await expect(warning).toContainText('Kept longer than allowed: Push notification addresses.');
    await expect(page.locator('tr[data-retention="pushSubscriptions"] .badge')).toHaveText('Overdue');
    await expect(page.locator('.kpi').filter({ hasText: 'Kept too long' })).toContainText('1');
  });

  test('browser Back and Forward restore sections and their headings', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html');
    await openSection(page, 'Riders');
    await expect(page.getByRole('heading', { name: 'Riders', exact: true })).toBeFocused();
    await openSection(page, 'Insights');
    await expect(page.locator('.page-title')).toHaveText('Insights');
    await page.goBack();
    await expect(page).toHaveURL(/#riders$/);
    await expect(page.getByLabel('Search riders')).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/#insights$/);
    await expect(page.locator('.page-title')).toHaveText('Insights');
  });

  test('a failed section load offers Retry and recovers', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    let first = true;
    await page.route((url) => url.pathname === '/admin/riders', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      if (first) {
        first = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ error: 'temporarily_unavailable' }),
        });
      } else {
        await route.fallback();
      }
    });
    await page.goto('/admin.html#riders');
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    // A server fault says so, rather than blaming the connection.
    await expect(page.locator('.empty-title')).toHaveText('Something went wrong on our side');
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.getByLabel('Search riders')).toBeVisible();
  });

  test('a page that can\'t load names the cause: the connection or too many requests', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    let reply = 'offline';
    await page.route('**/admin/riders?*', (route) => (reply === 'offline' ? route.abort('internetdisconnected')
      : route.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ error: 'rate_limited' }) })));
    await page.goto('/admin.html#riders');
    await expect(page.locator('.empty-title')).toHaveText('Couldn’t reach the server');
    reply = 'busy';
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(page.locator('.empty-title')).toHaveText('Too many requests just now');
  });

  test('refresh retains existing rider content until the new reply arrives', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    await expect(page.getByLabel('Search riders')).toBeVisible();
    const hold = await holdApiResponse(page, (url) => url.pathname === '/admin/riders', 200, { riders: RIDERS });
    if (await page.locator('#refreshMobile').isVisible()) await page.locator('#refreshMobile').click();
    else await page.locator('.desktop-refresh').click();
    await hold.received;
    await expect(page.getByLabel('Search riders')).toBeVisible();
    await expect(page.locator('.skeleton')).toHaveCount(0);
    hold.release();
    await expect(page.locator('[data-rider-id]:visible')).toHaveCount(2);
  });

  test('a failed refresh keeps previously loaded rider results visible', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    await expect(page.locator('[data-rider-id]:visible')).toHaveCount(2);
    let fail = true;
    await page.route((url) => url.pathname === '/admin/riders', async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      if (fail) {
        fail = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ error: 'temporarily_unavailable' }),
        });
      } else await route.fallback();
    });
    const refresh = await page.locator('#refreshMobile').isVisible()
      ? page.locator('#refreshMobile')
      : page.locator('.desktop-refresh');
    await refresh.click();
    await expect(page.locator('.flash[data-tone="warning"]')).toContainText('Showing the last loaded data');
    await expect(page.locator('[data-rider-id]:visible')).toHaveCount(2);
    await refresh.click();
    await expect(page.locator('[data-rider-id]:visible')).toHaveCount(2);
    await expect(page.locator('.page-title')).toHaveText('Riders');
  });

  test('rider lookup searches and shows account details as text', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    const rows = page.locator('[data-rider-id]:visible');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(1)).toContainText('<b>Rex</b>');
    await expect(rows.nth(1).locator('b')).toHaveCount(0);
    await expect(rows.nth(1)).toContainText('Suspended');

    await page.getByRole('searchbox', { name: 'Search riders' }).fill('nobody');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.locator('.empty-title')).toHaveText('No riders found');
    await expect(page.getByRole('searchbox', { name: 'Search riders' })).toBeFocused();
    expect(state.riderQueries).toEqual(['', 'nobody']);
  });

  test('rider filters narrow the list and more riders load past the first page', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    for (let index = 0; index < 55; index += 1) {
      state.riders.push({ ...RIDERS[0], riderId: `rider_extra_${index}`, username: `extra${index}`, displayName: `Extra ${index}`, handle: `@extra${index}`, email: `extra${index}@example.com` });
    }
    await page.goto('/admin.html#riders');
    const rows = page.locator('[data-rider-id]:visible');
    await expect(rows).toHaveCount(50);
    await expect(page.locator('.page-subtitle')).toContainText('Newest 50+ riders');
    await page.getByRole('button', { name: 'Load more riders' }).click();
    await expect(rows).toHaveCount(57);
    await expect(page.getByRole('button', { name: 'Load more riders' })).toHaveCount(0);

    await page.getByRole('combobox', { name: 'Show riders' }).selectOption('suspended');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('<b>Rex</b>');
    await expect(page.getByRole('combobox', { name: 'Show riders' })).toBeFocused();
    await page.getByRole('combobox', { name: 'Show riders' }).selectOption('reported');
    await page.getByRole('searchbox', { name: 'Search riders' }).fill('maya');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.locator('.empty-title')).toHaveText('No riders found');
    expect(state.riderFilters).toEqual(['all', 'all', 'suspended', 'reported', 'reported']);
  });

  test('staff verify an unverified rider\'s email with a note', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    const rex = page.locator('[data-rider-id="rider_rex"]:visible');
    const maya = page.locator('[data-rider-id="rider_maya"]:visible');
    // Row actions sit in a small menu on each row.
    await maya.getByRole('button', { name: 'Actions for maya' }).click();
    await expect(maya.getByRole('button', { name: "Export maya's data" })).toBeVisible();
    await expect(maya.getByRole('button', { name: /email verified/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(maya.getByRole('button', { name: 'Actions for maya' })).toBeFocused();
    await rex.getByRole('button', { name: 'Actions for rex' }).click();
    await expect(rex.getByRole('button', { name: "Mark rex's email verified" })).toBeFocused();
    await rex.getByRole('button', { name: "Mark rex's email verified" }).click();
    const verify = page.getByRole('dialog', { name: /email verified/ });
    await verify.getByRole('textbox', { name: 'Note for the audit log' }).fill('Known tester');
    await verify.getByRole('button', { name: 'Mark verified' }).click();
    await expect.poll(() => state.posts.find((post) => post.path === '/moderation/riders/rider_rex/verify-email')?.body).toEqual({ note: 'Known tester' });
    await expect(page.locator('[data-rider-id="rider_rex"]:visible').getByRole('button', { name: /email verified/ })).toHaveCount(0);
  });

  test('admins add, change and remove staff, each with a reason', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#staff');
    await expect(page.locator('.page-title')).toHaveText('Staff and roles');
    await expect(page.locator('.page-subtitle')).toHaveText('2 people have dashboard access · 1 admin, 1 moderator');
    const rows = page.locator('[data-rider-id]:visible');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Set on the server');

    await expect(page.locator('.staff-add-details')).not.toHaveAttribute('open', '');
    await page.locator('.staff-add-details > summary').click();
    const form = page.locator('#addStaffForm');
    await form.getByRole('button', { name: 'Add to staff' }).click();
    await expect(form.locator('.error-text')).toHaveText('Enter their handle or rider ID and a reason.');
    await form.getByLabel('Handle or rider ID').fill('nobody');
    await form.getByLabel('Role').selectOption('support');
    await form.getByLabel('Note for the audit log').fill('Help desk');
    await form.getByRole('button', { name: 'Add to staff' }).click();
    await expect(form.locator('.error-text')).toHaveText('No rider has that handle or rider ID.');
    await form.getByLabel('Handle or rider ID').fill('@sam_rides');
    await form.getByRole('button', { name: 'Add to staff' }).click();
    await expect(rows).toHaveCount(3);
    expect(state.posts.at(-1)).toEqual({ path: '/admin/staff', body: { rider: '@sam_rides', role: 'support', note: 'Help desk' } });

    const maya = page.locator('[data-rider-id="rider_maya"]:visible');
    await maya.getByLabel('Role for Maya').selectOption('analyst');
    const change = page.getByRole('dialog', { name: 'Change Maya to Analyst?' });
    await change.getByRole('button', { name: 'Change role' }).click();
    await expect(change.locator('.error-text')).toContainText('Write a reason first');
    await change.getByRole('textbox', { name: 'Note for the audit log' }).fill('Covers reports now');
    await change.getByRole('button', { name: 'Change role' }).click();
    await expect.poll(() => state.posts.at(-1)).toEqual({ path: '/admin/staff', body: { rider: 'rider_maya', role: 'analyst', note: 'Covers reports now' } });
    const mayaUpdated = page.locator('[data-rider-id="rider_maya"]:visible');
    await mayaUpdated.getByLabel('Role for Maya').selectOption('support');
    await page.getByRole('dialog', { name: 'Change Maya to Support?' }).getByRole('button', { name: 'Cancel' }).click();
    await expect(mayaUpdated.getByLabel('Role for Maya')).toHaveValue('analyst');
    await mayaUpdated.getByRole('button', { name: 'More actions for Maya' }).click();
    await mayaUpdated.getByRole('button', { name: 'Remove from staff' }).click();
    const remove = page.getByRole('dialog', { name: 'Remove Maya from staff?' });
    await remove.getByRole('textbox', { name: 'Note for the audit log' }).fill('Left the team');
    await remove.getByRole('button', { name: 'Remove staff' }).click();
    await expect(page.locator('[data-rider-id="rider_maya"]:visible')).toHaveCount(0);
    expect(state.posts.at(-1)).toEqual({ path: '/admin/staff/rider_maya/remove', body: { note: 'Left the team' } });

    // The longer Social Media Team label must not cause horizontal mobile overflow.
    const staffCardsFit = await page.locator('.staff-row:visible').evaluateAll(items =>
      items.every(row => row.scrollWidth <= row.clientWidth + 1));
    expect(staffCardsFit).toBe(true);
    // The permissions table is optional context, not an obligatory full-page wall of text.
    await expect(page.locator('.staff-roles-details')).not.toHaveAttribute('open', '');
    await page.locator('.staff-roles-details > summary').click();
    // The Case Desk permission adds an actual row to the staff rights matrix.
    await expect(page.locator('.matrix tbody tr')).toHaveCount(14);
    const editorial = page.locator('.matrix tbody tr').filter({ hasText: 'Official Social page' });
    await expect(editorial).toHaveCount(1);
    await expect(editorial.locator('td[aria-label="Social Media Team: yes"]')).toHaveCount(1);
    await expect(page.locator('.matrix td[aria-label="Social Media Team: no"]')).toHaveCount(13);
    // Revenue is for admins only.
    const revenue = page.locator('.matrix tbody tr').filter({ hasText: 'Revenue' });
    await expect(revenue.locator('td[aria-label="Admin: yes"]')).toHaveCount(1);
    await expect(revenue.locator('td[aria-label$=": no"]')).toHaveCount(5);
    await expect(page.locator('.matrix tbody tr').filter({ hasText: 'Company case desk' })).toHaveCount(1);
    await expect(page.locator('.matrix tbody tr').filter({ hasText: 'Seller and advertiser applications' })).toHaveCount(1);
    await expect(page.locator('.matrix td[aria-label="Analyst: no"]').first()).toBeVisible();
  });

  test('the audit log filters by kind and rider and exports a CSV', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.actions.push(
      { id: 'x1', moderatorId: ADMIN_ID, targetRiderId: 'rider_badactor', reportId: 'report-1', action: 'suspend', note: '=HYPERLINK("bad")', createdAt: Date.now() - 120_000 },
      { id: 'x2', moderatorId: ADMIN_ID, targetRiderId: 'rider_reporter', reportId: null, action: 'verify_email', note: 'Known tester', createdAt: Date.now() - 60_000 },
    );
    await page.goto('/admin.html#audit');
    await expect(page.locator('.list-row')).toHaveCount(2);
    // Six groups of actions: a captioned dropdown in the filter bar.
    await page.getByRole('combobox', { name: 'Filter the audit log' }).selectOption('accounts');
    await expect(page.getByRole('combobox', { name: 'Filter the audit log' })).toBeFocused();
    await expect(page.locator('.list-row')).toHaveCount(1);
    await expect(page.locator('.list-row .person-name')).toHaveText('Verified email: Maya');
    await page.getByRole('combobox', { name: 'Filter the audit log' }).selectOption('all');
    await page.getByLabel('Show actions for one rider').fill('rider_badactor');
    await page.getByRole('button', { name: 'Filter' }).click();
    await expect(page.getByRole('searchbox', { name: 'Show actions for one rider' })).toBeFocused();
    await expect(page.locator('.list-row')).toHaveCount(1);
    await expect(page.locator('.page-subtitle')).toContainText('for rider_badactor');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^rider-comms-audit-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = await (await file.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString('utf8'));
    expect(text.split('\r\n')[0]).toBe('When (UTC),Action,Staff member,Staff rider ID,Rider,Rider ID,Report ID,Note');
    // A note that looks like a formula is exported as text.
    expect(text).toContain(`"'=HYPERLINK(""bad"")"`);
  });

  test('each role sees only its own pages', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'analyst' });
    await page.goto('/admin.html#moderation');
    await expect(page.locator('.page-title')).toHaveText('Overview');
    await openMenuIfPhone(page);
    // Pages the role may open (wide screens group some of them under tabs).
    const allowedNav = page.locator('#nav [data-view]:not([hidden])');
    await expect(allowedNav).toHaveText(['Overview', 'Insights', 'Company areas', 'System']);
    await expect(page.locator('#sidebarFooter .badge')).toHaveText('Analyst');
    await page.evaluate(() => { location.hash = '#staff'; });
    await expect(page.locator('.page-title')).toHaveText('Overview');
  });

  test('support staff verify email but cannot moderate', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'support' });
    await page.goto('/admin.html#riders');
    await openMenuIfPhone(page);
    // The new case workstream is intentionally visible to support, without
    // exposing moderation or the restricted privacy and incident queues.
    const visibleSections = await page.locator('#nav [data-view]:not([hidden])').evaluateAll((buttons) =>
      buttons.map((button) => button.textContent.replace(/\s+/g, ' ').trim()));
    expect(visibleSections).toEqual(['Overview', 'Insights', 'Riders', 'Audit log', 'Safety report', 'Company areas', 'Case desk', 'System']);
    await expect(page.locator('#nav [data-view="moderation"]')).toBeHidden();
    if (await page.locator('#menuToggle').isVisible()) await page.keyboard.press('Escape');
    const rex = page.locator('[data-rider-id="rider_rex"]:visible');
    await rex.getByRole('button', { name: 'Actions for rex' }).click();
    await expect(rex.getByRole('button', { name: /email verified/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Export .* data/ })).toHaveCount(0);
  });

  test('expired staff access on System is not disguised as missing metrics', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.route(`${API}/admin/system`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      await route.fulfill({ status: 401, headers: { 'Access-Control-Allow-Origin': '*' },
        contentType: 'application/json', body: JSON.stringify({ error: 'session_expired' }) });
    });
    await page.goto('/admin.html#system');
    // The dead session is cleared and Staff sign-in is offered in place.
    await expect(page.getByText('Your session has expired. Please sign in again.')).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Rider Comms username' })).toBeVisible();
    await expect(page.locator('#nav')).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem('rider-comms-staff-session-v1'))).toBeNull();
  });

  test('an unavailable staff access check offers a retry', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    let first = true;
    await page.route(`${API}/admin/me`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      if (first) {
        first = false;
        await route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' },
          contentType: 'application/json', body: JSON.stringify({ error: 'temporarily_unavailable' }) });
      } else await route.fallback();
    });
    await page.goto('/admin.html');
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.page-title')).toHaveText('Overview');
  });

  test('a page the role lacks says so', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'analyst' });
    await page.route(`${API}/admin/overview`, (route) => route.fulfill({ status: 403, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ error: 'permission_required', permission: 'view_overview' }) }));
    await page.goto('/admin.html');
    await expect(page.locator('.empty-title')).toHaveText('Your role doesn’t include this page');
  });

  test('staff confirm their password before a change, then it goes through', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page, { reauth: true });
    await page.goto('/admin.html#moderation');
    const card = page.locator('.report[data-report-id="report-1"]');
    await card.locator('textarea').fill('Checked the chat history.');

    await card.getByRole('button', { name: 'Dismiss' }).click();
    const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(card.locator('.error-text')).toHaveText('Not changed: your password is needed for staff changes.');
    expect(state.posts).toHaveLength(0);

    await card.getByRole('button', { name: 'Dismiss' }).click();
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog.locator('.error-text')).toHaveText('Enter your password.');
    await dialog.getByLabel('Password').fill('wrong');
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog.locator('.error-text')).toHaveText('That password isn’t right.');
    await dialog.getByLabel('Password').fill('right-password');
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.empty-title')).toHaveText('No open reports');
    expect(state.posts).toEqual([{ path: '/moderation/reports/report-1/resolve', body: { resolution: 'dismiss', note: 'Checked the chat history.' } }]);
  });

  test('admins answer a data access request with a reason when staff wrote nothing', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    const maya = page.locator('[data-rider-id="rider_maya"]:visible');
    await maya.getByRole('button', { name: 'Actions for maya' }).click();
    await maya.getByRole('button', { name: "Export maya's data" }).click();
    const dialog = page.getByRole('dialog', { name: 'Answer maya’s data access request' });
    await expect(dialog).toContainText('nothing to review');
    await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Access request, ticket 42');
    const download = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^rider-comms-data-rider_maya-\d{4}-\d{2}-\d{2}\.json$/);
    expect(state.posts.at(-1)).toEqual({ path: '/admin/riders/rider_maya/export', body: { note: 'Access request, ticket 42', decisions: [] } });
  });

  test('a data access request reviews each staff record, and removals need an exemption', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.accessItems = [
      { kind: 'report', id: 'r1', createdAt: Date.UTC(2026, 10, 2), label: 'harassment', text: 'Sam from the Tuesday ride says he followed her home', needsDecision: true },
      { kind: 'staff_note', id: 'n1', createdAt: Date.UTC(2026, 10, 3), label: 'Staff note', text: 'Police asked us to keep the account open', needsDecision: false },
      { kind: 'staff_action', id: 'a1', createdAt: Date.UTC(2026, 10, 4), label: 'suspend', text: 'Repeated harassment', needsDecision: false },
    ];
    await page.goto('/admin.html#rider/rider_maya');
    await page.locator('.rider-actions').getByRole('button', { name: 'More actions' }).click();
    await page.locator('.rider-actions').getByRole('button', { name: 'Export data' }).click();
    const dialog = page.getByRole('dialog', { name: /data access request/ });
    await expect(dialog.locator('.access-item')).toHaveCount(3);
    await expect(dialog.locator('.access-item').first()).toContainText('Report about them · Harassment');
    await expect(dialog.locator('.access-item').nth(2)).toContainText('Suspended rider');
    await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Request by email, ID checked');
    const exportButton = dialog.getByRole('button', { name: 'Export', exact: true });
    // The reporter's words can't go out unseen.
    await exportButton.click();
    await expect(dialog.locator('.error-text')).toHaveText('Choose a decision for each record marked Check.');
    await dialog.getByLabel('Decision for Report about them 1').selectOption('edit');
    await exportButton.click();
    await expect(dialog.locator('.error-text')).toHaveText('Choose the exemption that allows the removal.');
    await dialog.getByLabel('Exemption for Report about them 1').selectOption('third_party');
    await exportButton.click();
    await expect(dialog.locator('.error-text')).toHaveText('Nothing was removed. Choose Include in full, or remove the words.');
    await dialog.getByLabel('Text to release for Report about them 1').fill('[removed] says he followed her home');
    await dialog.getByLabel('Decision for Staff note 2').selectOption('withhold');
    await expect(dialog.getByLabel('Text to release for Staff note 2')).toBeHidden();
    await dialog.getByLabel('Exemption for Staff note 2').selectOption('crime_prevention');
    const download = page.waitForEvent('download');
    await exportButton.click();
    await download;
    expect(state.posts.at(-1)).toEqual({ path: '/admin/riders/rider_maya/export', body: { note: 'Request by email, ID checked', decisions: [
      { kind: 'report', id: 'r1', decision: 'edit', text: '[removed] says he followed her home', exemption: 'third_party' },
      { kind: 'staff_note', id: 'n1', decision: 'withhold', exemption: 'crime_prevention' },
      { kind: 'staff_action', id: 'a1', decision: 'include' },
    ] } });
    await expect(page.locator('.flash, .toast').first()).toContainText('Send it to the rider securely');
  });

  test('an admin deletes a rider\'s account at their request, typing the username to confirm', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#rider/rider_maya');
    const actions = page.locator('.rider-actions');
    await actions.getByRole('button', { name: 'More actions' }).click();
    await actions.getByRole('button', { name: 'Delete account' }).click();
    const dialog = page.getByRole('dialog', { name: /Delete .* account\?/ });
    await dialog.getByRole('textbox', { name: 'Type maya to confirm' }).fill('mya');
    await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Suspended; asked by email to be deleted');
    await dialog.getByRole('button', { name: 'Delete account' }).click();
    await expect(page.getByText('Not deleted: the username didn’t match.')).toBeVisible();
    expect(state.posts.some((post) => post.path.endsWith('/delete'))).toBe(false);

    await actions.getByRole('button', { name: 'More actions' }).click();
    await actions.getByRole('button', { name: 'Delete account' }).click();
    await dialog.getByRole('textbox', { name: 'Type maya to confirm' }).fill('maya');
    await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Suspended; asked by email to be deleted');
    await dialog.getByRole('button', { name: 'Delete account' }).click();
    await expect(page).toHaveURL(/#riders$/);
    expect(state.posts.at(-1)).toEqual({ path: '/admin/riders/rider_maya/delete', body: { note: 'Suspended; asked by email to be deleted', confirmUsername: 'maya' } });
    await expect(page.locator('[data-rider-id="rider_maya"]')).toHaveCount(0);
  });

  test('staff accounts and other roles have no Delete account action', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'moderator' });
    await page.goto('/admin.html#rider/rider_rex');
    await expect(page.locator('.rider-actions').getByRole('button', { name: 'Suspend' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete account', includeHidden: true })).toHaveCount(0);
  });

  test('a data access request stops when the records changed during the review', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.route('**/admin/riders/rider_maya/export', (route) => route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'review_incomplete' }) }));
    await page.goto('/admin.html#rider/rider_maya');
    await page.locator('.rider-actions').getByRole('button', { name: 'More actions' }).click();
    await page.locator('.rider-actions').getByRole('button', { name: 'Export data' }).click();
    const dialog = page.getByRole('dialog', { name: /data access request/ });
    await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Request by email');
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByText('Records about this rider changed while you were reviewing. Nothing was exported; start again.')).toBeVisible();
    await page.locator('.rider-actions').getByRole('button', { name: 'More actions' }).click();
    await expect(page.locator('.rider-actions').getByRole('button', { name: 'Export data' })).toBeEnabled();
  });

  test('a rider\'s page gathers their record, and a moderator suspends from it for a set time', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    await page.locator('[data-rider-id="rider_maya"]:visible a.person-link').click();
    await expect(page).toHaveURL(/#rider\/rider_maya$/);
    await expect(page.locator('.rider-header h1')).toHaveText('Maya');
    await expect(page.locator('.facts')).toContainText('maya@example.com');
    for (const title of ['Reports about them', 'Reports they filed', 'Staff history', 'Signed-in devices', 'Sign-in history']) {
      await expect(page.locator('.section-title', { hasText: title })).toBeVisible();
    }
    await expect(page.locator('#nav [data-view="riders"]')).toHaveAttribute('aria-current', 'page');

    await page.locator('.rider-actions').getByRole('button', { name: 'Suspend' }).click();
    const dialog = page.getByRole('dialog', { name: 'Suspend Maya?' });
    await dialog.getByRole('button', { name: 'Suspend' }).click();
    await expect(dialog.locator('.error-text')).toHaveText('Write a reason first. Every staff change is recorded with it.');
    await dialog.getByRole('button', { name: 'Spam or scam messages.' }).click();
    await dialog.getByLabel('How long').selectOption('30');
    await dialog.getByRole('button', { name: 'Suspend' }).click();
    await expect.poll(() => state.posts.at(-1)).toEqual({ path: '/moderation/riders/rider_maya/suspend', body: { note: 'Spam or scam messages.', days: 30 } });
    await expect(page.locator('.rider-actions').getByRole('button', { name: 'Unsuspend' })).toBeVisible();

    await page.locator('.back-link').click();
    await expect(page.locator('.page-title')).toHaveText('Riders');
  });

  test('support staff reset a password and sign a rider out everywhere from their page', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page, { role: 'support' });
    await page.goto('/admin.html#rider/rider_maya');
    const actions = page.locator('.rider-actions');
    await expect(actions.getByRole('button', { name: 'Suspend' })).toHaveCount(0);
    await expect(page.locator('.section-title', { hasText: 'Reports about them' })).toHaveCount(0);
    await expect(page.locator('.section-title', { hasText: 'Sign-in history' })).toBeVisible();

    await actions.getByRole('button', { name: 'More actions' }).click();
    await actions.getByRole('button', { name: 'Send password reset' }).click();
    const reset = page.getByRole('dialog', { name: /password reset link/ });
    await reset.getByRole('button', { name: 'Forgot password; identity confirmed.' }).click();
    await reset.getByRole('button', { name: 'Send link' }).click();
    await expect(page.locator('.flash')).toHaveText('Password reset link sent.');
    expect(state.posts.at(-1)).toEqual({ path: '/moderation/riders/rider_maya/password-reset', body: { note: 'Forgot password; identity confirmed.' } });

    await actions.getByRole('button', { name: 'More actions' }).click();
    await actions.getByRole('button', { name: 'Sign out everywhere' }).click();
    const out = page.getByRole('dialog', { name: /every device/ });
    await out.getByRole('textbox').fill('Lost phone at the meet');
    await out.getByRole('button', { name: 'Sign out everywhere' }).click();
    await expect(page.locator('.flash')).toHaveText('Signed out of 2 devices.');

    await actions.getByRole('button', { name: 'More actions' }).click();
    await actions.getByRole('button', { name: 'Send password reset' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('moderators take a report, see how overdue it is, and suspend for the chosen length', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const card = page.locator('.report[data-report-id="report-1"]');
    await expect(card.locator('.badge', { hasText: /overdue$/ })).toBeVisible();
    await expect(card.locator('.badge', { hasText: /^Waiting/ })).toHaveCount(0);
    await card.getByRole('button', { name: 'Take this report' }).click();
    await expect.poll(() => state.posts.at(-1)).toEqual({ path: '/moderation/reports/report-1/claim', body: {} });
    await expect(card.getByRole('button', { name: /You’re handling this/ })).toBeVisible();

    await card.getByRole('combobox', { name: /Start the note from a reason/ }).selectOption('Harassment of other riders.');
    await expect(card.locator('textarea')).toHaveValue('Harassment of other riders.');
    await card.getByLabel('Suspension length for report report-1').selectOption('');
    await card.getByRole('button', { name: 'Suspend rider' }).click();
    await page.getByRole('dialog', { name: 'Suspend this rider?' }).getByRole('button', { name: 'Suspend rider' }).click();
    await expect.poll(() => state.posts.at(-1)).toEqual({ path: '/moderation/reports/report-1/resolve', body: { resolution: 'suspend', note: 'Harassment of other riders.' } });
  });

  test('system view labels unavailable details and can retry just that view', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    let first = true;
    await page.route(`${API}/admin/system`, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.fallback();
      if (first) {
        first = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ error: 'temporarily_unavailable' }),
        });
      } else {
        await route.fallback();
      }
    });
    await page.goto('/admin.html#system');
    await expect(page.locator('.system-warning')).toContainText('Service setup could not be loaded');
    await expect(page.locator('.traffic-kpis')).toBeVisible();
    await page.getByRole('button', { name: 'Retry details' }).click();
    await expect(page.locator('.system-warning')).toHaveCount(0);
    await expect(page.locator('.status-row', { hasText: 'Email delivery' })).toBeVisible();
  });

  test('system view shows the last hour of traffic', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#system');
    await expect(page.locator('.section-title', { hasText: 'Traffic' })).toHaveText('Traffic · last 60 minutes');
    const tiles = page.locator('.traffic-kpis .kpi');
    await expect(tiles.nth(0)).toContainText('1,240');
    await expect(tiles.nth(1)).toContainText('0.4%');
    await expect(tiles.nth(2)).toContainText('250 ms');
    await expect(tiles.nth(3)).toContainText('2 / 20');
    await expect(page.locator('tr[data-route="POST /rides"]').first()).toContainText('2.5 s');
    await expect(page.locator('.page-subtitle', { hasText: 'replica-a1' })).toContainText('up 2h 5m');
  });

  test('the staff page lists recent staff sign-ins', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#staff');
    const rows = page.locator('[data-security-event]');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Wrong password · iPhone');
    await expect(rows.nth(0).locator('.badge')).toHaveText('Failed');
    await expect(rows.nth(1)).toContainText('You');
  });

  test('on phones the sections open from a side menu', async ({ page }, testInfo) => {
    test.skip(!/phone/.test(testInfo.project.name), 'Phones only');
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html');
    const toggle = page.locator('#menuToggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#nav').getByRole('button', { name: 'Riders' })).toBeHidden();
    await expect(page.locator('#brandSection')).toHaveText('Overview');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#nav').getByRole('button', { name: 'Overview' })).toBeFocused();
    await expect(page.locator('#sidebarFooter')).toBeVisible();
    await page.locator('#nav [data-view="system"]').focus();
    await page.keyboard.press('Tab');
    const installLink = page.getByRole('link', { name: 'Open installable Staff app' });
    await expect(installLink).toBeFocused();
    await expect(installLink).toHaveAttribute('href', './staff/');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button', { name: 'Account security' })).toBeFocused();
    await page.keyboard.press('Tab');
    const signOut = page.getByRole('button', { name: 'Sign out of Staff' });
    await expect(signOut).toBeFocused();
    await page.keyboard.press('Tab');
    const drawerClose = page.getByRole('button', { name: 'Close navigation' });
    await expect(drawerClose).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(signOut).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(drawerClose).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();

    await toggle.click();
    await page.getByRole('button', { name: 'Close navigation' }).click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.locator('#menuBackdrop').click({ position: { x: page.viewportSize().width - 8, y: Math.round(page.viewportSize().height / 2) } });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');

    await openSection(page, 'Riders');
    await expect(page.locator('.page-title')).toHaveText('Riders');
    await expect(page.locator('#brandSection')).toHaveText('Riders');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('system view reports API and database health', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#system');
    const rows = page.locator('.status-row');
    await expect(rows.nth(0)).toContainText('API');
    await expect(rows.nth(0).locator('.badge')).toHaveText('Operational');
    await expect(rows.nth(0).locator('.badge')).toHaveAttribute('data-state', 'ok');
    await expect(rows.nth(1).locator('.badge')).toHaveText('Down');
    // The description matches the badge rather than claiming all is well.
    await expect(rows.nth(1).locator('.status-desc')).toHaveText('Postgres unreachable, or migrations not applied');
    await expect(rows.nth(1).locator('.badge')).toHaveAttribute('data-state', 'down');
    await expect(rows.nth(2)).toContainText('Email delivery');
    await expect(rows.nth(2)).toContainText('Resend refused: You can only send testing emails');
    await expect(rows.nth(2).locator('.badge')).toHaveText('Restricted');
    await expect(rows.nth(2).locator('.badge')).toHaveAttribute('data-state', 'warn');
    await expect(rows.nth(3).locator('.badge')).toHaveText('Off');
    await expect(rows.nth(4)).toContainText('Social content check');
    await expect(rows.nth(4).locator('.badge')).toHaveText('On');
    await expect(rows.nth(5).locator('.badge')).toHaveText('On');
    await expect(rows.nth(4)).toContainText('7 allowed, 1 refused as unsafe, 2 not checked');
    // Outside services: refusing, working, and not called yet.
    await expect(rows.nth(6)).toContainText('Google place search');
    await expect(rows.nth(6).locator('.badge')).toHaveText('Refusing');
    await expect(rows.nth(6)).toContainText('403 · PERMISSION_DENIED');
    await expect(rows.nth(7).locator('.badge')).toHaveText('Working');
    await expect(rows.nth(8).locator('.badge')).toHaveText('Not used yet');
    await expect(page.locator('#sidebarFooter')).toContainText('Signed in as Ali · @ali');
    await expect(page.locator('#sidebarFooter .badge')).toHaveText('Admin');
  });
});

test('Insights retains the activation funnel with step conversion and a tracking note', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#insights');
  const funnel = page.locator('.funnel');
  await expect(funnel.locator('.card-description')).toContainText('Riders who signed up');
  const steps = funnel.locator('.funnel-step');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(0)).toContainText('200 · 100%');
  await expect(steps.nth(1)).toContainText('160 · 80%');
  await expect(steps.nth(2)).toContainText('90 · 45%');
  await expect(steps.nth(2)).toContainText('56% of the step before');
  await expect(steps.nth(3)).toContainText('45 · 23%');
  await expect(steps.nth(3)).toContainText('50% of the step before');
  await expect(funnel.locator('.funnel-note')).toContainText('First rides are counted from');
  const widths = await funnel.locator('.funnel-fill').evaluateAll((fills) => fills.map((fill) => fill.style.width));
  expect(widths).toEqual(['100%', '80%', '45%', '23%']);
});

// Give each view its own test so an expensive axe scan cannot exhaust the
// budget for the remaining views. Keep the same projects and rule set.
for (const view of ['overview', 'insights', 'company', 'moderation', 'riders', 'audit', 'staff', 'system', 'rider/rider_maya']) {
  test(`staff dashboard accessibility: ${view}`, async ({ page }, testInfo) => {
    test.skip(!AXE_PROJECTS.has(testInfo.project.name), 'Audited once per colour scheme');
    await signIn(page);
    await mockModerationApi(page);
    await page.goto(`/admin.html#${view}`);
    await expect(page.locator('main')).toBeVisible();
    await expectNoAxeViolations(page, view);
  });
}



test('Staff Hub premium console preserves responsive shell and navigation focus', async ({ page }, testInfo) => {
  test.skip(!['phone-modern', 'iphone-17-pro-max-webkit', 'viewport-desktop-chromium'].includes(testInfo.project.name),
    'Check each principal visual target only');
  await signIn(page);
  await mockModerationApi(page);
  for (const view of ['overview', 'company', 'cases', 'insights']) {
    await page.goto('/admin.html#' + view);
    await expect(page.locator('.page-header .page-title')).toBeVisible();
    await expect(page.locator('.sidebar')).toBeVisible();
    await expect(page.locator('#nav [aria-current="page"]')).toHaveCount(1);
    const metrics = await page.evaluate(() => {
      const rail = document.querySelector('.sidebar');
      const background = getComputedStyle(rail).backgroundColor;
      // The rail is a panel like the cards: the same surface colour, light or dark.
      const probe = document.createElement('div');
      probe.className = 'card';
      document.body.append(probe);
      const surface = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const title = document.querySelector('.page-title');
      const main = document.querySelector('.main');
      return {
        railBackground: background,
        surface,
        headingSize: parseFloat(getComputedStyle(title).fontSize),
        viewport: document.documentElement.clientWidth,
        pageWidth: document.documentElement.scrollWidth,
        mainWidth: main.getBoundingClientRect().width,
      };
    });
    expect(metrics.railBackground).toBe(metrics.surface);
    expect(metrics.headingSize).toBeGreaterThanOrEqual(testInfo.project.name === 'viewport-desktop-chromium' ? 26 : 24);
    expect(metrics.mainWidth).toBeGreaterThan(0);
    expect(metrics.pageWidth - metrics.viewport).toBeLessThanOrEqual(1);
  }
  await page.goto('/admin.html#overview');
  // Overview carries no explanatory disclosure; the queue shows when it was taken.
  await expect(page.locator('.page-context')).toHaveCount(0);
  await expect(page.locator('.operations-updated')).toContainText('Updated');
  await expect(page.locator('.operation-card')).toHaveCount(6);
  if (testInfo.project.name !== 'viewport-desktop-chromium') {
    // Capture the actual navigation drawer, not just the fixed mobile header.
    const toggle = page.locator('#menuToggle');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#drawerClose')).toBeVisible();
    await expect(page.locator('.app')).toHaveClass(/menu-open/);
    await page.screenshot({
      path: testInfo.outputPath('staff-premium-' + testInfo.project.name + '-navigation-drawer.png'),
      fullPage: false,
    });
    await page.locator('#drawerClose').click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  }
});

// CI visual baselines are screenshots of the real rendered Staff PWA shell
// against deterministic, non-production API fixtures. Do not mistake fixture
// counts, names or mocked health checks for screenshots of live customer data.
for (const [deviceProject, label] of [
  ['phone-modern', 'mobile'],
  ['iphone-17-pro-max-webkit', 'ios-dark'],
  ['viewport-desktop-chromium', 'desktop'],
]) {
  const sections = [
    ['overview', 'overview'], ['insights', 'insights'], ['company', 'company-areas'],
    ['inbox', 'action-inbox'], ['riders', 'riders'],
    ['moderation', 'moderation'], ['cases', 'case-desk'],
    ['audit', 'audit-log'], ['staff', 'staff'], ['system', 'system'],
    ['rider/rider_maya', 'rider-detail'],
    ['case/11111111-1111-4111-8111-111111111111', 'case-detail'],
  ];
  for (const [route, name] of sections) {
    test(`staff Operations Hub screenshot evidence on ${label}: ${name}${deviceProject.includes('viewport') ? ' @viewport' : ''}`,
      async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== deviceProject, 'Capture once for each target');
        await page.addInitScript((riderId) => {
          localStorage.setItem('rider-comms-staff-session-v1', JSON.stringify({ riderId, token: 'admin-token' }));
        }, ADMIN_ID);
        await mockModerationApi(page);
        await page.goto(`/staff/#${route}`);
        await expect(page.locator('main .page-title')).toBeVisible();
        await expect(page.locator('#page')).toHaveAttribute('aria-busy', 'false');
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const filename = `staff-${label}-${name}.png`;
        const filePath = testInfo.outputPath(filename);
        await page.screenshot({ path: filePath, fullPage: true, animations: 'disabled' });
        await testInfo.attach(filename, { path: filePath, contentType: 'image/png' });
      });
  }
}

// Capture a real overdue state, not only the default empty-target screenshots.
// These attachments let reviewers inspect badge wrapping on three form factors.
for (const [deviceProject, label] of [
  ['phone-modern', 'mobile'],
  ['iphone-17-pro-max-webkit', 'ios-dark'],
  ['viewport-desktop-chromium', 'desktop'],
]) {
  test(`staff Case Desk overdue follow-up screenshot on ${label}${deviceProject.includes('viewport') ? ' @viewport' : ''}`,
    async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== deviceProject, 'Capture one per target');
      // The installable Staff PWA uses a distinct staff-session key;
      // the ordinary Rider Comms login fixture is intentionally insufficient.
      await page.addInitScript((riderId) => {
        localStorage.setItem('rider-comms-staff-session-v1', JSON.stringify({ riderId, token: 'admin-token' }));
      }, ADMIN_ID);
      const state = await mockModerationApi(page);
      state.companyCases[0].dueAt = new Date(Date.now() - 86_400_000).toISOString();
      await page.goto('/staff/#cases');
      await expect(page.locator('[data-case-id="11111111-1111-4111-8111-111111111111"]')).toHaveAttribute('data-follow-up', 'overdue');
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      const filename = `staff-${label}-case-overdue.png`;
      const filePath = testInfo.outputPath(filename);
      await page.screenshot({ path: filePath, fullPage: true, animations: 'disabled' });
      await testInfo.attach(filename, { path: filePath, contentType: 'image/png' });
    });
}

test('date controls appear only where reporting changes, not on operational queues', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#cases');
  const range = page.getByRole('combobox', { name: 'Reporting period' });
  await expect(range).toHaveValue('7');
  await expect(page.locator('.page-header .reporting-range-caption')).toHaveText('Period');
  await range.selectOption('30');
  await expect(page.locator('.case-page-note')).toHaveText('All 4 cases shown were updated in the last 30 days. Most recently updated first.');
  await expect(page.locator('.case-item')).toHaveCount(4);
  for (const name of ['Action inbox', 'Riders', 'Moderation', 'Overview']) {
    await openSection(page, name);
    await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveCount(0);
  }
  await openSection(page, 'Riders');
  await expect(page.locator('.period-context')).toHaveText('None of the 2 riders shown joined in the last 7 days.');
  await openSection(page, 'Audit log');
  await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveValue('30');
  // The sample's limit is explained behind the info button.
  await expect(page.locator('.info-bubble')).toContainText('latest 200 returned');
  await openSection(page, 'Staff');
  await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Staff sign-in period' })).toHaveValue('30');
  await openSection(page, 'Overview');
  await expect(page.locator('.operation-card').first()).toBeVisible();
  await expect(page.locator('.chart-card')).toHaveCount(0);
  await openSection(page, 'Insights');
  await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveValue('30');
  await expect(page.locator('.kpi').first().locator('.kpi-value')).toHaveText('310');
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Reporting period' })).toHaveValue('30');
});


test('partners: an application is reviewed with notes, checklist and a final approval', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#overview');
  const work = page.getByRole('region', { name: 'Operations at a glance' });
  await expect(work.locator('.operation-card', { hasText: 'Partner applications' }).locator('.operation-value')).toHaveText('2');
  await work.getByRole('button', { name: 'Review applications' }).click();
  await expect(page).toHaveURL(/#partners$/);
  await expect(page.locator('#nav [aria-current="page"]')).toHaveText('Partners');
  const list = page.getByRole('list', { name: 'Partner applications' });
  await expect(list.locator('.case-item')).toHaveCount(2);
  await page.getByRole('combobox', { name: 'Type' }).selectOption('advertiser');
  await expect(list.locator('.case-item')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Type' }).selectOption('all');
  await list.getByRole('link', { name: 'Twisties Moto Gear' }).click();
  await expect(page).toHaveURL(/#partner\/55555555/);
  await expect(page.locator('.page-title')).toHaveText('Twisties Moto Gear');
  await expect(page.locator('#nav [aria-current="page"]')).toHaveText('Partners');
  // The website is a link that cannot reach back into the dashboard.
  await expect(page.getByRole('link', { name: 'https://twisties.example/' })).toHaveAttribute('rel', /noopener/);

  // A change without a note is refused in the page, before any request.
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Write a note' })).toBeVisible();
  expect(state.partnerCalls).toHaveLength(0);

  const note = page.getByRole('textbox', { name: 'Note for the audit log' });
  await note.fill('Approving now');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Tick every checklist item' })).toBeVisible();

  await note.fill('Policies accepted by email');
  await page.getByRole('checkbox', { name: 'Agrees to the seller and advertising policies' }).check();
  await expect.poll(() => state.partnerCalls.at(-1)?.body).toEqual({ check: 'policies', done: true, note: 'Policies accepted by email', expectedVersion: 3 });
  // The page re-renders with the new version and an empty note.
  await expect(page.getByRole('textbox', { name: 'Note for the audit log' })).toHaveValue('');
  await expect(page.getByRole('checkbox', { name: 'Agrees to the seller and advertising policies' })).toBeChecked();
  await page.getByRole('textbox', { name: 'Note for the audit log' }).fill('All checks passed');
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => state.partners[0].status).toBe('approved');
  await expect(page.locator('.case-detail-meta')).toContainText('Approved');
  await expect(page.getByText('Approved. This decision is final.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reject' })).toHaveCount(0);
});

test('partners: the partnerships role sees applications but not riders or moderation', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { role: 'partnerships' });
  await page.goto('/admin.html#overview');
  await openMenuIfPhone(page);
  const nav = page.locator('#nav');
  await expect(nav.locator('[data-view="partners"]')).not.toHaveAttribute('hidden', '');
  for (const hidden of ['riders', 'moderation', 'cases']) await expect(nav.locator(`[data-view="${hidden}"]`)).toHaveAttribute('hidden', '');
  await page.goto('/admin.html#partners');
  await expect(page.locator('.page-title')).toHaveText('Partners');
  await page.goto('/admin.html#riders');
  await expect(page.locator('.page-title')).not.toHaveText('Riders');
});

test('partners: the public form sends a clean application and shows the reference', async ({ page }) => {
  const sent = [];
  await page.route(`${API}/partners/apply`, async (route) => {
    const body = route.request().postDataJSON();
    sent.push(body);
    const headers = { 'Access-Control-Allow-Origin': '*' };
    if (body.description.length < 20) {
      return route.fulfill({ status: 400, headers, contentType: 'application/json', body: JSON.stringify({ error: 'invalid_description' }) });
    }
    return route.fulfill({ status: 201, headers, contentType: 'application/json', body: JSON.stringify({ ok: true, reference: 'RC-ABCDEF' }) });
  });
  await page.goto('/partners/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sell or advertise to riders');
  await page.getByRole('radio', { name: /Advertise/ }).check();
  await page.getByRole('textbox', { name: 'Business name' }).fill('Coastline Café');
  await page.getByRole('textbox', { name: 'Your name' }).fill('Ava Stone');
  await page.getByRole('textbox', { name: 'Work email' }).fill('ava@example.com');
  await page.getByRole('textbox', { name: 'What you sell or promote' }).fill('Biker café');
  await page.getByRole('textbox', { name: 'About your business' }).fill('Too short');
  await page.getByRole('button', { name: 'Send application' }).click();
  await expect(page.getByRole('alert')).toContainText('Agree to the Terms');
  expect(sent).toHaveLength(0);
  await page.getByRole('checkbox', { name: /I agree to the/ }).check();
  await page.getByRole('button', { name: 'Send application' }).click();
  await expect(page.getByRole('alert')).toContainText('at least 20 characters');
  await page.getByRole('textbox', { name: 'About your business' }).fill('Café on a popular coastal route that wants to reach weekend riders.');
  await page.getByRole('button', { name: 'Send application' }).click();
  await expect(page.getByRole('heading', { name: 'Application sent' })).toBeVisible();
  await expect(page.locator('#partnerReference')).toHaveText('RC-ABCDEF');
  expect(sent.at(-1)).toMatchObject({ kind: 'advertiser', businessName: 'Coastline Café', country: 'GB', acceptTerms: true, company: '' });
});

test('overview welcomes the staff member by name with their local time', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-23T09:15:00'));
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#overview');
  const welcome = page.getByRole('region', { name: 'Welcome' });
  await expect(welcome).toContainText('Good morning, ');
  await expect(welcome.locator('time')).toHaveText(/09:15|9:15/);
  await expect(welcome).toContainText('Monday');
  // It sits above the work queue.
  const order = await page.evaluate(() => {
    const banner = document.querySelector('.welcome-banner');
    const work = document.querySelector('.operations-summary');
    return Boolean(banner.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(order).toBe(true);
});

test('two-step sign-in: staff sign-in asks for the code after the password', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { mfa: true });
  await page.goto('/staff/');
  await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('ali');
  await page.getByLabel('Password', { exact: true }).fill('right-password');
  await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
  const code = page.getByRole('textbox', { name: 'Authenticator or recovery code' });
  await expect(code).toBeVisible();
  await code.fill('000000');
  await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
  await expect(page.getByRole('alert')).toContainText('isn’t right');
  await code.fill('123456');
  await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
  await expect(page.locator('.page-title')).toHaveText('Overview');
});

test('two-step sign-in: the dashboard asks for a code when a session has not passed one', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { mfa: true });
  await page.goto('/admin.html#overview');
  const dialog = page.getByRole('dialog', { name: 'Two-step sign-in' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: 'Authenticator or recovery code' }).fill('123456');
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expect(page.locator('.page-title')).toHaveText('Overview');
  await expect(page.getByRole('dialog', { name: 'Two-step sign-in' })).toHaveCount(0);
});

test('two-step sign-in: staff set it up from Account security and see recovery codes once', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#overview');
  await expect(page.locator('.page-title')).toHaveText('Overview');
  await openMenuIfPhone(page);
  await openAccountMenuIfWide(page);
  await page.getByRole('button', { name: 'Account security' }).click();
  const dialog = page.getByRole('dialog', { name: 'Account security' });
  await dialog.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  await expect(dialog.getByRole('link', { name: 'Open in authenticator app' })).toHaveAttribute('href', /^otpauth:\/\/totp\//);
  await expect(dialog.locator('.setup-key code')).toHaveText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
  await dialog.getByRole('textbox', { name: 'Code from the app' }).fill('123456');
  await dialog.getByRole('button', { name: 'Turn on' }).click();
  await expect(dialog.getByRole('list', { name: 'Recovery codes' }).locator('li')).toHaveCount(10);
});

const MFA_UNAVAILABLE_COPY = 'Two-step sign-in is temporarily unavailable. Contact your administrator before trying again.';

test('two-step sign-in: staff sign-in reports encryption service unavailable', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page, { mfa: true });
  await page.route('**/auth/staff-login', (route) => {
    state.staffLogins.push(route.request().postDataJSON());
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'mfa_encryption_unavailable' }) });
  });
  await page.goto('/staff/');
  await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('synthetic');
  await page.getByLabel('Password', { exact: true }).fill('fixture-only');
  await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
  await expect(page.getByRole('alert')).toHaveText(MFA_UNAVAILABLE_COPY);
  await expect(page.getByRole('button', { name: 'Sign in to Operations Hub' })).toBeEnabled();
  expect(state.staffLogins).toHaveLength(1);
});

test('two-step sign-in: verification reports encryption service unavailable', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { mfa: true });
  await page.route('**/admin/mfa/verify', (route) => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'mfa_encryption_unavailable' }),
  }));
  await page.goto('/admin.html#overview');
  const dialog = page.getByRole('dialog', { name: 'Two-step sign-in' });
  await dialog.getByRole('textbox', { name: 'Authenticator or recovery code' }).fill('123456');
  await dialog.getByRole('button', { name: 'Verify' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(MFA_UNAVAILABLE_COPY);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Verify' })).toBeEnabled();
});

test('two-step sign-in: setup reports encryption service unavailable', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.route('**/admin/mfa/setup', (route) => route.fulfill({
    status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'mfa_encryption_unavailable' }),
  }));
  await page.goto('/admin.html#overview');
  await expect(page.locator('.page-title')).toHaveText('Overview');
  await openMenuIfPhone(page);
  await openAccountMenuIfWide(page);
  await page.getByRole('button', { name: 'Account security' }).click();
  const dialog = page.getByRole('dialog', { name: 'Account security' });
  await dialog.getByRole('button', { name: 'Set up two-step sign-in' }).click();
  await expect(dialog.getByRole('alert')).toHaveText(MFA_UNAVAILABLE_COPY);
  await expect(dialog.getByRole('link', { name: 'Open in authenticator app' })).toHaveCount(0);
});

test('email alerts: staff turn on their own morning summary and urgent-case emails', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#overview');
  await expect(page.locator('.page-title')).toHaveText('Overview');
  await openMenuIfPhone(page);
  await openAccountMenuIfWide(page);
  await page.getByRole('button', { name: 'Account security' }).click();
  const alerts = page.getByRole('dialog', { name: 'Account security' }).getByRole('group', { name: 'Email alerts' });
  const digest = alerts.getByRole('checkbox', { name: /Morning summary/ });
  await expect(digest).toBeEnabled();
  await expect(digest).not.toBeChecked();
  await digest.check();
  await expect(alerts.getByRole('status')).toHaveText('Saved.');
  await alerts.getByRole('checkbox', { name: /Urgent cases/ }).check();
  await expect.poll(() => state.alertPrefs).toEqual({ dailyDigest: true, urgentAlerts: true });
});

test('the installed Staff app opens on Overview, and a reload keeps the current page', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  // Launched from the Home Screen icon (iOS sets navigator.standalone).
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  // iOS keeps the address a Home Screen app was added from, such as #inbox.
  await page.goto('/staff/#inbox');
  await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('ali');
  await page.getByLabel('Password', { exact: true }).fill('right-password');
  await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
  await expect(page.locator('.page-title')).toHaveText('Overview');
  expect(new URL(page.url()).hash).not.toBe('#inbox');
  await page.evaluate(() => { location.hash = 'riders'; });
  await expect(page.locator('.page-title')).toHaveText('Riders');
  await page.reload();
  await expect(page.locator('.page-title')).toHaveText('Riders');
});

test('a Home Screen icon saved from the dashboard at #inbox opens on Overview', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await page.goto('/admin.html#inbox');
  await expect(page.locator('.page-title')).toHaveText('Overview');
  await page.evaluate(() => { location.hash = 'riders'; });
  await expect(page.locator('.page-title')).toHaveText('Riders');
  await page.reload();
  await expect(page.locator('.page-title')).toHaveText('Riders');
});

test('notifications: an admin previews, tests, then sends to riders with a note; moderators don’t see the page', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#notifications');
  await expect(page.locator('.page-title')).toHaveText('Notifications');
  await expect(page.locator('.page-subtitle')).toHaveText('Reaches 12 riders on 15 devices');
  await page.getByRole('button', { name: 'Send test to my devices' }).click();
  await expect(page.getByRole('alert')).toHaveText('Add a title.');
  await page.getByLabel('Title').fill('Winter riding');
  await page.getByLabel('Message').fill('Roads are icy this week.');
  await page.getByLabel('Opens').selectOption('#friends');
  const preview = page.getByLabel('Preview');
  await expect(preview).toContainText('Winter riding');
  await expect(preview).toContainText('Roads are icy this week.');
  await page.getByRole('button', { name: 'Send test to my devices' }).click();
  await expect(page.locator('.flash')).toHaveText('Test queued. Check Send history for the result.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/broadcasts', body: { title: 'Winter riding', body: 'Roads are icy this week.', route: '#friends', test: true } });
  // The test send keeps the draft.
  await expect(page.getByLabel('Title')).toHaveValue('Winter riding');
  await page.getByRole('button', { name: 'Send to 12 riders' }).click();
  const dialog = page.getByRole('dialog', { name: 'Send to 12 riders?' });
  await expect(dialog).toContainText('15 devices');
  await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Seasonal safety');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.flash')).toHaveText('Sending to 12 riders.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/broadcasts', body: { title: 'Winter riding', body: 'Roads are icy this week.', route: '#friends', note: 'Seasonal safety' } });
  const sent = page.locator('.broadcast-row');
  await expect(sent).toHaveCount(2);
  await expect(sent.first()).toContainText('Push service accepted 14 of 15 devices');
  await expect(sent.nth(1)).toContainText('Test');
});

test('notification history distinguishes registration, push acceptance and phone delivery', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  const now = Date.now();
  state.broadcasts.push(...[[0, 0], [1, 0], [1, 1]].map(([devices, delivered], index) => ({
    id: `test-${index}`, title: `Push check ${index}`, body: 'Test only', sentBy: ADMIN_ID,
    route: '#map', test: true, devices, delivered, status: 'sent', createdAt: now, finishedAt: now,
  })));
  await page.goto('/admin.html#notifications');
  const rows = page.locator('.broadcast-row');
  await expect(rows.nth(0).getByText('No devices registered for this account', { exact: true })).toBeVisible();
  await expect(rows.nth(1).getByText('No devices accepted by the push service', { exact: true })).toBeVisible();
  await expect(rows.nth(2)).toContainText('Push service accepted 1 of 1 devices');
  await expect(page.getByText(/does not confirm the notification appeared on the device/)).toBeVisible();
  await expect(page.getByText(/using this account and check Settings/)).toBeVisible();
});

test('notification history offers a diagnostic reference only for an accepted self-test', async ({ page }) => {
  const own = 'a2ba512d-1111-2222-3333-444444444444';
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text) => { window.__copiedPushReference = text; } },
  }));
  await signIn(page);
  const state = await mockModerationApi(page);
  const now = Date.now();
  const record = { id: own, title: 'My private test', body: 'Test only', sentBy: ADMIN_ID,
    route: '#map', test: true, devices: 1, delivered: 1, status: 'sent', createdAt: now, finishedAt: now };
  state.broadcasts.push(record, { ...record, title: 'Not my test', sentBy: 'another-staff' }, { ...record, title: 'Not a test', test: false });
  await page.goto('/admin.html#notifications');
  const copy = page.getByRole('button', { name: 'Copy test reference' });
  await expect(copy).toHaveCount(1);
  await expect(page.locator('.broadcast-row').filter({ hasText: 'My private test' }).getByRole('button', { name: 'Copy test reference' })).toBeVisible();
  await copy.click();
  await expect(page.getByText('Test reference copied.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__copiedPushReference)).toBe(own);
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard unavailable'); }; });
  await copy.click();
  await expect(page.getByText(`Test reference: ${own}`, { exact: true })).toBeVisible();
});

test('app switches: an admin pauses a feature with a note and sees who changed what; moderators don’t see the page', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#switches');
  await expect(page.locator('.page-title')).toHaveText('App switches');
  await expect(page.locator('.page-subtitle')).toHaveText('1 paused for every rider');
  const voice = page.locator('.switch-row', { hasText: 'Nearby Voice' });
  await expect(voice).toContainText('Paused');
  await expect(voice).toContainText('Provider incident');
  await expect(page.getByRole('switch', { name: 'Nearby Voice' })).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('switch', { name: 'New sign-ups' }).click();
  const dialog = page.getByRole('dialog', { name: 'Pause new sign-ups?' });
  await expect(dialog).toContainText('Riders who already have one still sign in.');
  await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Bot sign-ups');
  await dialog.getByRole('button', { name: 'Pause' }).click();
  await expect(page.locator('.flash')).toHaveText('New sign-ups paused.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/switches/signups', body: { on: false, note: 'Bot sign-ups' } });
  await expect(page.locator('.page-subtitle')).toHaveText('2 paused for every rider');
  await expect(page.getByRole('switch', { name: 'New sign-ups' })).toHaveAttribute('aria-checked', 'false');
});

test('announcements: an admin writes one, sees the preview, publishes with a note and ends it', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#announcements');
  await expect(page.locator('.page-title')).toHaveText('Announcements');
  await expect(page.locator('.page-subtitle')).toHaveText('Nothing showing to riders now');
  await expect(page.locator('.announcement-row')).toHaveCount(1);
  await expect(page.locator('.announcement-row').first()).toContainText('Ended');
  await expect(page.locator('.announcement-row button')).toHaveCount(0);

  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.locator('.broadcast-compose .error-text')).toHaveText('Add a title.');
  await page.getByLabel('Title').fill('Winter riding');
  await page.getByLabel('Message').fill('Roads are icy this week.');
  await page.getByLabel('Style').selectOption('warning');
  await page.getByLabel('Runs for').selectOption({ label: '3 days' });
  await expect(page.locator('.announcement-preview')).toHaveAttribute('data-tone', 'warning');
  await expect(page.locator('.announcement-preview-title')).toHaveText('Winter riding');
  await page.getByRole('button', { name: 'Publish' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish this announcement?' });
  await expect(dialog).toContainText('shows to every rider now');
  await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Cold snap');
  await dialog.getByRole('button', { name: 'Publish' }).click();
  await expect(page.locator('.flash')).toHaveText('Announcement published.');
  const posted = state.posts.at(-1);
  expect(posted.path).toBe('/admin/announcements');
  expect(posted.body).toMatchObject({ title: 'Winter riding', body: 'Roads are icy this week.', tone: 'warning', note: 'Cold snap' });
  expect(Math.abs(posted.body.startsAt - Date.now())).toBeLessThan(60_000);
  expect(posted.body.endsAt - Date.now()).toBeGreaterThan(3 * 86_400_000 - 60_000);
  await expect(page.locator('.page-subtitle')).toHaveText('1 showing to riders now');
  const live = page.locator('.announcement-row').first();
  await expect(live).toContainText('Live');
  await expect(page.getByLabel('Title')).toHaveValue('');

  await live.getByRole('button', { name: 'End Winter riding' }).click();
  const end = page.getByRole('dialog', { name: 'End this announcement?' });
  await end.getByRole('textbox', { name: 'Note for the audit log' }).fill('Thaw');
  await end.getByRole('button', { name: 'End now' }).click();
  await expect(page.locator('.flash')).toHaveText('Announcement ended.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/announcements/ann-2/end', body: { note: 'Thaw' } });
  await expect(page.locator('.page-subtitle')).toHaveText('Nothing showing to riders now');
});

test('member inbox: preview the exact content and audience, then publish and withdraw with an audit note', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#announcements');
  await expect(page.getByRole('button', { name: 'Map announcements' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Member inbox' }).click();
  await expect(page.getByRole('heading', { name: 'Member inbox', exact: true })).toBeVisible();
  await expect(page.getByText('No inbox items yet')).toBeVisible();
  const preview = page.getByRole('region', { name: 'Rider inbox preview' });
  await page.getByRole('button', { name: 'Review inbox item' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Add a title.' })).toBeVisible();
  await page.getByLabel('Title', { exact: true }).fill('Weekend update');
  await page.getByLabel('Message', { exact: true }).fill('Read the <strong>literal text</strong>.');
  await page.getByRole('combobox', { name: 'Type', exact: true }).selectOption('offer');
  await expect(preview).toContainText('Weekend update');
  await expect(preview).toContainText('Read the <strong>literal text</strong>.');
  await expect(preview).toContainText('Riders who opted in to offers');
  await expect(preview).toContainText('No push notification or map banner');
  await page.getByRole('button', { name: 'Review inbox item' }).click();
  let dialog = page.getByRole('dialog', { name: 'Publish this inbox item?' });
  await expect(dialog).toContainText('Read the <strong>literal text</strong>.');
  await expect(dialog).toContainText('Audience: Riders who opted in to offers');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(state.posts).toEqual([]);
  await page.getByRole('button', { name: 'Review inbox item' }).click();
  dialog = page.getByRole('dialog', { name: 'Publish this inbox item?' });
  await dialog.getByRole('button', { name: 'Publish to inbox' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Write a reason first');
  await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Agreed offer copy.');
  await dialog.getByRole('button', { name: 'Publish to inbox' }).click();
  const posted = () => state.posts.filter(({ path }) => path.startsWith('/admin/member-inbox'));
  await expect(page.locator('.flash')).toHaveText('Inbox item published.');
  expect(posted()[0]).toMatchObject({ path: '/admin/member-inbox', body: { title: 'Weekend update', kind: 'offer', note: 'Agreed offer copy.' } });
  await expect(page.locator('[data-inbox-item]').first()).toContainText('Live');
  await page.getByRole('button', { name: 'Withdraw Weekend update' }).click();
  const withdraw = page.getByRole('dialog', { name: 'Withdraw this inbox item?' });
  await withdraw.getByRole('textbox', { name: 'Note for the audit log' }).fill('No longer needed.');
  await withdraw.getByRole('button', { name: 'Withdraw inbox item' }).click();
  await expect(page.locator('.flash')).toHaveText('Inbox item withdrawn.');
  await expect(page.locator('[data-inbox-item]').first()).toContainText('Withdrawn');
  expect(posted()[1]).toEqual({ path: '/admin/member-inbox/inbox-1/end', body: { note: 'No longer needed.' } });
  await page.getByRole('button', { name: 'Map announcements' }).click();
  await expect(page.getByRole('heading', { name: 'Announcements', exact: true })).toBeVisible();
  expect(state.posts.every(({ path }) => path.startsWith('/admin/member-inbox'))).toBe(true);
});

test('member inbox: an older service does not trap the Staff app away from map announcements', async ({ page }) => {
  const state = await mockModerationApi(page);
  let inboxAvailable = false;
  await page.route('**/admin/member-inbox', (route) => inboxAvailable
    ? route.fallback()
    : route.fulfill({ status: 404, json: { error: 'not_found' } }));
  await page.goto('/staff/#announcements');
  await page.getByRole('textbox', { name: 'Rider Comms username' }).fill('ali');
  await page.getByLabel('Password', { exact: true }).fill('right-password');
  await page.getByRole('button', { name: 'Sign in to Operations Hub' }).click();
  await page.getByRole('button', { name: 'Member inbox' }).click();
  await expect(page.getByText('Member inbox isn’t available on this version of the service yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Member inbox' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Map announcements' }).click();
  await expect(page.getByRole('heading', { name: 'Announcements', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Member inbox' }).click();
  await expect(page.getByText('Member inbox isn’t available on this version of the service yet.')).toBeVisible();
  inboxAvailable = true;
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('No inbox items yet')).toBeVisible();
  expect(state.posts).toEqual([]);
});

for (const scheme of ['light', 'dark']) {
  test(`member inbox: accessibility in ${scheme} mode`, async ({ page }, testInfo) => {
    if (!AXE_PROJECTS.has(testInfo.project.name) && !['desktop-1280', 'phone-320'].includes(testInfo.project.name)) test.skip();
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#announcements');
    await page.getByRole('button', { name: 'Member inbox' }).click();
    await expect(page.getByRole('heading', { name: 'Member inbox', exact: true })).toBeVisible();
    await expectNoAxeViolations(page, `Member inbox (${scheme})`);
  });
}

test('member inbox: schedule and cancel without going live', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#announcements');
  await page.getByRole('button', { name: 'Member inbox' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Rider update');
  await page.getByLabel('Message', { exact: true }).fill('A planned member update.');
  const future = await page.evaluate(() => {
    const date = new Date(Date.now() + 2 * 86_400_000);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  });
  await page.getByLabel('Starts (empty for now)', { exact: true }).fill(future);
  await page.getByRole('button', { name: 'Review inbox item' }).click();
  const schedule = page.getByRole('dialog', { name: 'Schedule this inbox item?' });
  await expect(schedule).toContainText('Audience: All riders');
  await schedule.getByRole('textbox', { name: 'Note for the audit log' }).fill('Planned update.');
  await schedule.getByRole('button', { name: 'Schedule inbox item' }).click();
  await expect(page.locator('.flash')).toHaveText('Inbox item scheduled.');
  await expect(page.locator('[data-inbox-item]').first()).toContainText('Scheduled');
  expect(state.memberInbox[0].startsAt).toBeGreaterThan(Date.now());
  await page.getByRole('button', { name: 'Cancel Rider update' }).click();
  const cancel = page.getByRole('dialog', { name: 'Cancel this inbox item?' });
  await cancel.getByRole('textbox', { name: 'Note for the audit log' }).fill('Rescheduled externally.');
  await cancel.getByRole('button', { name: 'Cancel inbox item' }).click();
  await expect(page.locator('.flash')).toHaveText('Inbox item cancelled.');
  await expect(page.locator('[data-inbox-item]').first()).toContainText('Cancelled');
});

test('app settings: an admin changes hazard lifetimes and the oldest app version, each with a note', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#settings');
  await expect(page.locator('.page-title')).toHaveText('App settings');
  await expect(page.locator('.page-subtitle')).toHaveText('All built-in defaults');
  const accident = page.getByLabel('Accident');
  await expect(accident).toHaveValue('120');
  await accident.fill('10');
  await page.getByRole('button', { name: 'Save lifetimes' }).click();
  await expect(page.locator('#settingHazards ~ .error-text')).toHaveText('Accident: choose whole minutes from 15 to 1440 (24 hours).');
  await expect(accident).toBeFocused();
  await accident.fill('45');
  await page.getByRole('button', { name: 'Save lifetimes' }).click();
  const hazardDialog = page.getByRole('dialog', { name: 'Change hazard lifetimes?' });
  await hazardDialog.getByRole('button', { name: 'Riders said pins stay too long.' }).click();
  await hazardDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.flash')).toHaveText('Hazard lifetimes saved.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/settings/hazardMinutes', body: {
    value: { police: 60, hidden_police: 60, police_checkpoint: 60, camera: 60, accident: 45, road_closure: 480 }, note: 'Riders said pins stay too long.' } });
  await expect(page.locator('.page-subtitle')).toHaveText('1 changed from the defaults');
  await expect(page.locator('#settingHazards').locator('..')).toContainText('Riders said pins stay too long.');

  const ios = page.getByLabel('iPhone minimum version');
  await ios.fill('1.2');
  await page.getByRole('button', { name: 'Save versions' }).click();
  await expect(page.locator('#settingApps ~ .error-text')).toHaveText('iPhone: write a version like 1.2.0, or leave it empty.');
  await ios.fill('1.2.0');
  await page.getByRole('button', { name: 'Save versions' }).click();
  const versionDialog = page.getByRole('dialog', { name: 'Change oldest phone-app version allowed?' });
  await expect(versionDialog).toContainText('Riders on anything older than iPhone 1.2.0 are asked to update');
  await versionDialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Crash in 1.1');
  await versionDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.flash')).toHaveText('Oldest phone-app version allowed saved.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/settings/minAppVersion', body: { value: { ios: '1.2.0', android: null }, note: 'Crash in 1.1' } });
  await expect(page.getByLabel('iPhone minimum version')).toHaveValue('1.2.0');

  await page.getByLabel('iPhone store link').fill('https://apps.apple.com/app/rider-comms/id123');
  await page.getByRole('button', { name: 'Save store links' }).click();
  const linkDialog = page.getByRole('dialog', { name: 'Change store links for updating?' });
  await linkDialog.getByRole('button', { name: 'Store listing is live.' }).click();
  await linkDialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.flash')).toHaveText('Store links for updating saved.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/settings/updateUrl', body: { value: { ios: 'https://apps.apple.com/app/rider-comms/id123', android: null }, note: 'Store listing is live.' } });
});

test('app settings: the page and menu item are admin-only', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { role: 'moderator' });
  await page.goto('/admin.html#settings');
  await expect(page.locator('.page-title')).not.toHaveText('App settings');
  await expect(page.locator('#nav [data-view="settings"]')).toBeHidden();
});

test('announcements: the page and menu item are admin-only', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { role: 'moderator' });
  await page.goto('/admin.html#announcements');
  await expect(page.locator('.page-title')).not.toHaveText('Announcements');
  await expect(page.locator('#nav [data-view="announcements"]')).toBeHidden();
});

test('app switches: the page and menu item are admin-only', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { role: 'moderator' });
  await page.goto('/admin.html#switches');
  await expect(page.locator('.page-title')).not.toHaveText('App switches');
  await expect(page.locator('#nav [data-view="switches"]')).toBeHidden();
});

test('notifications: the page and menu item are admin-only', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { role: 'moderator' });
  await page.goto('/admin.html#notifications');
  await expect(page.locator('.page-title')).not.toHaveText('Notifications');
  await expect(page.locator('#nav [data-view="notifications"]')).toBeHidden();
});

test('map content: moderators review hazards and scenic routes and remove one with a note', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#content');
  await expect(page.locator('.page-title')).toHaveText('Map content');
  const rows = page.locator('.content-row');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Road closed');
  await expect(rows.first()).toContainText('3 said it’s gone');
  await expect(rows.first().locator('a.content-map-link')).toHaveAttribute('href', 'https://www.google.com/maps?q=51.50120,-0.14190');
  await page.getByRole('checkbox', { name: 'Include expired' }).check();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('Expired');
  await rows.first().getByRole('button', { name: 'Remove hazard Road closed' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove this hazard?' });
  await dialog.getByRole('button', { name: 'No longer there.' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.flash')).toHaveText('Hazard removed.');
  await expect(rows).toHaveCount(1);
  expect(state.posts.at(-1)).toEqual({ path: '/admin/content/hazards/hz-1/remove', body: { note: 'No longer there.' } });

  await page.getByRole('group', { name: 'Content type' }).getByRole('button', { name: 'Scenic routes' }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('<b>Peak</b> District curves');
  await expect(rows.first().locator('b')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search scenic routes' }).fill('snake');
  await page.getByRole('searchbox', { name: 'Search scenic routes' }).press('Enter');
  await expect.poll(() => state.contentQueries.at(-1)).toBe('?kind=routes&q=snake');
});

test('map content: moderators reword a scenic route with a note', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#content');
  const rows = page.locator('.content-row');
  await page.getByRole('group', { name: 'Content type' }).getByRole('button', { name: 'Scenic routes' }).click();
  await rows.first().getByRole('button', { name: 'Edit scenic route Snake Pass loop' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit this scenic route' });
  const name = edit.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Snake Pass loop');
  await expect(name).toBeFocused();
  await expect(edit.getByRole('textbox', { name: 'Description' })).toHaveValue('<b>Peak</b> District curves');
  await name.fill('');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit.locator('.error-text')).toHaveText('Name can’t be empty.');
  await name.fill('Snake Pass');
  await edit.getByRole('textbox', { name: 'Description' }).fill('Peak District curves.');
  await edit.getByRole('button', { name: 'Fixed a typo.' }).click();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.flash')).toHaveText('Scenic route saved.');
  expect(state.posts.at(-1)).toEqual({ path: '/admin/content/routes/rt-1/edit', body: { name: 'Snake Pass', description: 'Peak District curves.', note: 'Fixed a typo.' } });
  await expect(rows.first()).toContainText('Snake Pass');
  await expect(rows.first()).toContainText('Peak District curves.');
});

test('partners: the filters sit in the shared filter bar, on one row on wide screens and full width on a phone', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#partners');
  const bar = page.getByRole('group', { name: 'Filter applications' });
  await expect(bar).toHaveClass(/\bfilter-bar\b/);
  const [status, type] = [bar.locator('.filter-field').nth(0), bar.locator('.filter-field').nth(1)];
  await expect(type).toBeVisible();
  const [a, b] = [await status.boundingBox(), await type.boundingBox()];
  if ((page.viewportSize()?.width ?? 0) <= 620) {
    // Stacked at full width, so long values like "Sellers and advertisers" aren't cut off.
    expect(b.x).toBeCloseTo(a.x, 0);
    expect(Math.abs(a.width - b.width)).toBeLessThan(2);
  } else expect(b.y).toBeCloseTo(a.y, 0);
});

test.describe('staff workspace tools', () => {
  test('wide screens keep account actions in a menu under the avatar', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#overview');
    const toggle = page.getByRole('button', { name: 'Account menu' });
    await expect(page.getByRole('button', { name: 'Sign out of Staff' })).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#accountPanel')).toContainText('Ali');
    await expect(page.getByRole('button', { name: 'Sign out of Staff' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  });

  test('keyboard shortcuts open pages, and never fire while typing', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#overview');
    await expect(page.locator('.page-title')).toHaveText('Overview');
    await page.keyboard.press('g');
    await page.keyboard.press('i');
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
    await page.keyboard.press('Shift+?');
    const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(dialog).toContainText('Open Riders');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await openSection(page, 'Riders');
    const search = page.getByRole('searchbox', { name: 'Search riders' });
    await search.fill('');
    await search.press('g');
    await search.press('o');
    await expect(page.locator('.page-title')).toHaveText('Riders');
    await expect(search).toHaveValue('go');
  });

  test('the Moderation tab counts Social posts too when opened directly', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    await expect(page.locator('.report')).toHaveCount(1);
    // One open rider report and one hidden Social post, as on the Overview.
    await expect(page.locator('#navReportCount')).toHaveText('2');
  });

  test('on phones the top bar names the page only once its heading scrolls away', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#insights');
    await expect(page.locator('.page-title')).toHaveText('Insights');
    // At the top the heading names the page; the bar shows the product.
    await expect(page.locator('#brandSection')).toBeHidden();
    await expect(page.locator('.brand-name')).toBeVisible();
    // Scroll the page itself: mobile WebKit has no mouse wheel.
    await page.evaluate(() => window.scrollTo(0, 900));
    await expect(page.locator('#brandSection')).toBeVisible();
    await expect(page.locator('#brandSection')).toHaveText('Insights');
    await expect(page.locator('.brand-name')).toBeHidden();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('#brandSection')).toBeHidden();
  });

  test('long names and long reports never push the layout off the screen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page);
    const state = await mockModerationApi(page);
    const longEmail = 'a.very.long.email.address.for.testing@some-extremely-long-domain-name.example.co.uk';
    state.riders[0] = { ...state.riders[0], displayName: 'Maximiliana Wolfeschlegelsteinhausenbergerdorff-Featherstonehaugh', email: longEmail };
    state.reports[0] = { ...state.reports[0], details: 'He kept sending messages. '.repeat(60) };
    await page.goto('/admin.html#riders');
    const name = page.locator('.only-desktop [data-rider-id="rider_maya"] .person-name');
    await expect(name).toHaveAttribute('title', /Maximiliana/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
    await expect(page.locator('.only-desktop thead th').last()).toBeInViewport();

    await page.goto('/admin.html#moderation');
    const details = page.locator('.report .report-details');
    await expect(details).toHaveClass(/is-clamped/);
    const more = page.getByRole('button', { name: 'Show the full report' });
    await expect(more).toHaveAttribute('aria-expanded', 'false');
    await more.click();
    await expect(details).not.toHaveClass(/is-clamped/);
    await expect(page.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
  });

  test('page background sits behind an info button: hover, keyboard or tap', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#quality');
    await expect(page.locator('.page-title')).toHaveText('Decision review');
    await expect(page.locator('.page-subtitle')).toHaveCount(0);
    const info = page.getByRole('button', { name: 'About Decision review' });
    const bubble = page.locator('.info-bubble');
    await expect(bubble).toBeHidden();
    await info.hover();
    await expect(bubble).toContainText('A second look at a random sample');
    await page.mouse.move(0, 400);
    await expect(bubble).toBeHidden();
    // Keyboard: focus opens it, Escape closes it.
    await info.focus();
    await expect(info).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(bubble).toBeHidden();
    // Touch: a tap keeps it open until a tap elsewhere.
    await info.click();
    await page.mouse.move(0, 400);
    await expect(bubble).toBeVisible();
    await page.locator('.page-title').click();
    await expect(bubble).toBeHidden();
    // Live status stays visible: the audit log keeps its count under the title.
    await page.goto('/admin.html#audit');
    await expect(page.locator('.page-subtitle')).toHaveText(/decisions? in the last 7 days$/);
    await expect(page.getByRole('button', { name: 'About Audit log' })).toBeVisible();
  });

  test('typed text is not lost silently when changing page', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#rider/rider_maya');
    await page.getByRole('textbox', { name: 'New internal note' }).fill('Called about a refund; promised a reply by Friday.');
    await page.goto('/admin.html#riders');
    const ask = page.getByRole('dialog', { name: 'Discard what you’ve typed?' });
    await expect(ask).toBeVisible();
    await ask.getByRole('button', { name: 'Keep editing' }).click();
    await expect(page).toHaveURL(/#rider\/rider_maya$/);
    await expect(page.getByRole('textbox', { name: 'New internal note' })).toHaveValue(/promised a reply/);
    await page.goto('/admin.html#riders');
    await page.getByRole('dialog', { name: 'Discard what you’ve typed?' }).getByRole('button', { name: 'Discard' }).click();
    await expect(page.locator('.page-title')).toHaveText('Riders');
    // Nothing typed: no question.
    await page.goto('/admin.html#overview');
    await expect(page.locator('.decision-panel')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('admins see subscriptions and estimated revenue; other roles do not', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#revenue');
    await expect(page.locator('.page-title')).toHaveText('Revenue');
    const kpis = page.getByRole('region', { name: 'Subscriptions' });
    await expect(kpis.locator('.kpi').nth(0)).toContainText('48');
    await expect(kpis.locator('.kpi').nth(0)).toContainText('5 set to end at renewal');
    await expect(kpis.locator('.kpi').nth(1)).toContainText('£279.55');
    // Money is always labelled as an estimate until store payouts are imported.
    await expect(kpis.locator('.kpi').nth(1)).toContainText('Estimated revenue');
    await expect(page.getByText('Store finance reports are not connected.', { exact: false })).toBeVisible();
    await expect(page.locator('.revenue-plans thead')).toContainText('Estimated per month');
    // The CSV export carries the same figures, labelled the same way.
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^rider-comms-revenue-by-plan-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = await (await import('node:fs/promises')).readFile(await file.path(), 'utf8');
    expect(csv).toContain('Estimated monthly revenue (GBP)');
    expect(csv).toContain('Premium+ annual,App Store,3,0,3.33,10.00');
    await expect(kpis.locator('.kpi').nth(3)).toContainText('5.0% churn');
    // The trend charts draw once on the page.
    await expect(page.locator('.chart-card').first().locator('path').first()).toBeAttached();
    const rows = page.locator('.revenue-plans tbody tr');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(3)).toContainText('Premium+ annual');
    await expect(rows.nth(3)).toContainText('£3.33');
    await expect(rows.nth(3)).toContainText('£10.00');
    await expect(page.getByRole('button', { name: 'About Revenue' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Reporting period' }).selectOption('30');
    await expect(kpis.locator('.kpi').nth(2)).toContainText('40');
    // Company areas links here for admins.
    await page.goto('/admin.html#company');
    await page.getByRole('button', { name: 'Open revenue' }).click();
    await expect(page.locator('.page-title')).toHaveText('Revenue');
  });

  test('moderators have no Revenue page', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'moderator' });
    await page.goto('/admin.html#revenue');
    await expect(page.locator('.page-title')).not.toHaveText('Revenue');
    await expect(page.locator('[data-view="revenue"]')).toBeHidden();
  });

  test('relative times keep themselves up to date while a page stays open', async ({ page }) => {
    await page.clock.install();
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#staff');
    const lastActive = page.locator('[data-rider-id="rider_maya"]:visible time').last();
    await expect(lastActive).toHaveText('1h ago');
    await page.clock.fastForward(2 * 3_600_000);
    await expect(lastActive).toHaveText('3h ago');
    // Response-target badges count down too.
    await page.goto('/admin.html#inbox');
    const due = page.locator('.inbox-item').filter({ hasText: 'Photo post' }).locator('.due-badge');
    const before = await due.textContent();
    await page.clock.fastForward(30 * 3_600_000);
    await expect(due).not.toHaveText(before);
  });

  test('the page and the bell share one request for the same summary', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    const seen = [];
    page.on('request', (request) => { const url = new URL(request.url()); if (url.pathname.startsWith('/admin/')) seen.push(url.pathname + url.search); });
    await page.goto('/admin.html#overview');
    await expect(page.locator('#notifyCount')).toHaveText('2');
    await expect(page.locator('.decision-panel')).toBeVisible();
    for (const path of ['/admin/cases/summary', '/admin/partners/summary', '/admin/action-inbox?type=all&limit=50']) {
      expect(seen.filter((entry) => entry === path), path).toHaveLength(1);
    }
  });

  test('the bell lists new reports, opens them and clears the count', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#overview');
    const count = page.locator('#notifyCount');
    await expect(count).toHaveText('2');
    await expect(page.getByRole('button', { name: 'Notifications, 2 new' })).toBeVisible();
    // The browser tab carries the count too.
    await expect(page).toHaveTitle('(2) Overview · Rider Comms Operations Hub');
    await page.locator('#notifyButton').click();
    const panel = page.getByRole('region', { name: 'Notifications' });
    await expect(panel).toContainText('2 new reports to review');
    await expect(panel).toContainText('partner applications to review');
    // The 68-day-old harassment report is well past its 24-hour target.
    await expect(panel).toContainText('1 report is past the response target');
    await panel.getByRole('button', { name: /new reports to review/ }).click();
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
    await expect(count).toBeHidden();
    await expect(page).toHaveTitle('Action inbox · Rider Comms Operations Hub');
    await page.reload();
    await expect(page.locator('.page-title')).toHaveText('Action inbox');
    await page.locator('#notifyButton').click();
    await expect(panel).toContainText('waiting in the action inbox');
    await expect(count).toBeHidden();
  });

  test('new inbox arrivals wait behind a banner instead of moving rows', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    state.reports.push({ ...state.reports[0], id: 'report-new', createdAt: Date.now() });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const banner = page.getByRole('status').filter({ hasText: '1 new item has arrived' });
    await expect(banner).toBeVisible();
    await expect(page.locator('.inbox-item')).toHaveCount(2);
    await banner.getByRole('button', { name: 'Show them' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(3);
  });

  test('a filtered inbox only announces arrivals that filter would show', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#inbox');
    await page.getByRole('button', { name: 'Rider reports' }).click();
    await expect(page.locator('.inbox-item')).toHaveCount(1);
    // A newly hidden Social post is not a new rider report.
    state.socialPosts.push({ ...state.socialPosts[0], post: { ...state.socialPosts[0].post, id: 'post-new' }, hiddenAt: Date.now() });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.locator('#notifyCount')).toBeVisible();
    await expect(page.locator('.new-items-banner')).toHaveCount(0);
  });

  test('roles without queues get no bell', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'analyst' });
    await page.goto('/admin.html#overview');
    await expect(page.locator('.page-title')).toHaveText('Overview');
    await expect(page.locator('#notify')).toBeHidden();
  });

  test('rider and staff tables sort by column and export what is loaded', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#riders');
    const reports = page.getByRole('columnheader', { name: 'Reports' });
    await reports.getByRole('button').click();
    await expect(reports).toHaveAttribute('aria-sort', 'descending');
    await expect(page.locator('.only-desktop tbody tr').first()).toHaveAttribute('data-rider-id', 'rider_rex');
    await reports.getByRole('button').click();
    await expect(reports).toHaveAttribute('aria-sort', 'ascending');
    await expect(page.locator('.only-desktop tbody tr').first()).toHaveAttribute('data-rider-id', 'rider_maya');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^rider-comms-riders-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = (await import('node:fs')).readFileSync(await file.path(), 'utf8');
    expect(text.split('\r\n')[0]).toBe('Rider ID,Name,Username,Status,Joined (UTC),Last active (UTC),Friends,Reports about them');
    expect(text).toContain('rider_rex,<b>Rex</b>,rex,Suspended');
    expect(text).not.toContain('@example.com');
    await openSection(page, 'Staff');
    await expect(page.getByRole('columnheader', { name: 'Last active' }).getByRole('button')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
  });

  test('detail pages show where they sit with a breadcrumb back to the list', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#rider/rider_maya');
    const trail = page.getByRole('navigation', { name: 'Breadcrumb' });
    await expect(trail.getByRole('link', { name: 'Riders' })).toHaveAttribute('href', '#riders');
    await expect(trail.locator('[aria-current="page"]')).toHaveText('Maya');
    await trail.getByRole('link', { name: 'Riders' }).click();
    await expect(page.locator('.page-title')).toHaveText('Riders');
  });

  test('a moderation decision confirms itself in a toast', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const card = page.locator('[data-report-id="report-1"]');
    await card.getByRole('textbox', { name: /Note/ }).fill('Not a breach of the rules.');
    await card.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Report dismissed' })).toBeVisible();
  });
});

test.describe('rider notes and safety performance', () => {
  test('staff read and add internal notes on a rider, newest first', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#rider/rider_rex');
    const notes = page.locator('.notes-card');
    await expect(notes).toContainText('Warned about speeding reports in September.');
    const box = page.getByRole('textbox', { name: 'New internal note' });
    await page.getByRole('button', { name: 'Add note' }).click();
    await expect(notes.getByRole('alert')).toHaveText('Write the note first.');
    await box.fill('  Called about the suspension; explained the appeal route.  ');
    await page.getByRole('button', { name: 'Add note' }).click();
    await expect(notes.locator('.note-item').first()).toContainText('Called about the suspension; explained the appeal route.');
    await expect(notes.locator('.note-item').first()).toContainText('You');
    await expect(box).toHaveValue('');
    expect(state.posts.at(-1)).toEqual({ path: '/admin/riders/rider_rex/notes', body: { body: 'Called about the suspension; explained the appeal route.' } });
    await expect(page.getByRole('status').filter({ hasText: 'Note added' })).toBeVisible();
  });

  test('support staff read and add notes too', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'support' });
    await page.goto('/admin.html#rider/rider_rex');
    await expect(page.locator('.notes-card')).toContainText('Warned about speeding reports');
    await expect(page.getByRole('textbox', { name: 'New internal note' })).toBeVisible();
  });

  test('Insights shows trust and safety speed, backlog and decisions by staff member', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#insights');
    await expect(page.getByRole('heading', { name: 'Trust & safety performance' })).toBeVisible();
    const kpi = (label) => page.locator('.safety-kpis .kpi', { hasText: label });
    await expect(kpi('Median time to decision').locator('.kpi-value')).toHaveText('3.4 h');
    await expect(kpi('90% decided within').locator('.kpi-value')).toHaveText('26 h');
    await expect(kpi('Reports received').locator('.kpi-value')).toHaveText('14');
    await expect(page.getByRole('region', { name: 'Open reports' })).toBeVisible();
    const byStaff = page.locator('.card', { has: page.getByRole('heading', { name: 'Decisions by staff member' }) });
    await expect(byStaff.locator('li').first()).toContainText('You');
    await expect(byStaff.locator('li').first()).toContainText('9');
  });

  test('analysts see the safety figures but not who made each decision', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'analyst' });
    await page.goto('/admin.html#insights');
    await expect(page.getByRole('heading', { name: 'Trust & safety performance' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Decisions by staff member' })).toHaveCount(0);
  });
});

test.describe('review context, priority and reviewer wellbeing', () => {
  test('a report shows the rider and reporter context and its priority without leaving the queue', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    const card = page.locator('[data-report-id="report-1"]');
    const context = card.getByRole('region', { name: 'Context for this report' });
    await expect(context).toContainText('Account age3 days');
    await expect(context).toContainText('EmailNot verified');
    await expect(context).toContainText('Earlier suspensions1');
    await expect(context).toContainText('Staff notes2');
    await expect(context).toContainText('8 reports, 7 dismissed');
    // Harassment is high priority: a decision is due within 24 hours, so a 68-day-old report is overdue.
    await expect(card.locator('.due-badge')).toHaveText(/^High · \d+ days overdue$/);
  });

  test('reported Social media stays blurred until a reviewer chooses to see it', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page);
    await page.goto('/admin.html#moderation');
    await page.getByRole('button', { name: 'Social posts' }).click();
    const media = page.locator('.social-media').first();
    await expect(media).toHaveClass(/is-shielded/);
    await media.getByRole('button', { name: /Show/ }).click();
    await expect(media).not.toHaveClass(/is-shielded/);
    await expect(media.getByRole('button', { name: /Show/ })).toHaveCount(0);
  });
});

test.describe('priority order, safety records and decision review', () => {
  test('open reports are ordered by when a decision is due, not only by age', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    state.reports.push(
      { ...state.reports[0], id: 'report-spam', reason: 'spam', createdAt: Date.now() - 2 * 3_600_000 },
      { ...state.reports[0], id: 'report-sexual', reason: 'sexual', createdAt: Date.now() - 3_600_000 },
    );
    state.reports[0].createdAt = Date.now() - 30 * 3_600_000;
    await page.goto('/admin.html#moderation');
    // Harassment 30 h ago (overdue), then sexual content (due in 3 h), then spam (due in 70 h).
    await expect(page.locator('.reports [data-report-id]')).toHaveCount(3);
    expect(await page.locator('.reports [data-report-id]').evaluateAll((cards) => cards.map((card) => card.dataset.reportId)))
      .toEqual(['report-1', 'report-sexual', 'report-spam']);
    await expect(page.locator('[data-report-id="report-sexual"] .due-badge')).toHaveText(/^Urgent · due in [23] h$/);
  });

  test('audit readers download a month of safety records as a CSV', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#insights');
    const month = page.getByRole('combobox', { name: 'Month for the safety record' });
    await expect(month.locator('option')).toHaveCount(12);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Monthly record' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^rider-comms-safety-record-\d{4}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
    const text = (await import('node:fs')).readFileSync(await file.path(), 'utf8');
    expect(text.split('\r\n')[0]).toBe('Month (UTC),Section,Item,Value');
    expect(text).toContain('Rider reports received,harassment,4');
    expect(state.recordMonths).toEqual([await month.inputValue()]);
  });

  test('analysts see performance but no records download', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'analyst' });
    await page.goto('/admin.html#insights');
    await expect(page.getByRole('heading', { name: 'Trust & safety performance' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Monthly record' })).toHaveCount(0);
  });

  test('admins agree or disagree with a sample of other staff decisions', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#quality');
    await expect(page.locator('.page-title')).toHaveText('Decision review');
    const first = page.locator('[data-action-id="act-r1"]');
    await expect(first).toContainText('Banter between friends.');
    await first.getByRole('button', { name: 'Disagree' }).click();
    await expect(first.getByRole('alert')).toContainText('Say why you disagree');
    await first.getByRole('textbox').fill('Should have been a warning.');
    await first.getByRole('button', { name: 'Disagree' }).click();
    await expect(page.locator('[data-action-id="act-r1"]')).toHaveCount(0);
    expect(state.posts.at(-1)).toEqual({ path: '/admin/decision-reviews', body: { actionId: 'act-r1', verdict: 'disagree', note: 'Should have been a warning.' } });
    await page.locator('[data-action-id="act-r2"]').getByRole('button', { name: 'Agree', exact: true }).click();
    await expect(page.locator('.review-kpis .kpi', { hasText: 'Agreement rate' }).locator('.kpi-value')).toHaveText('50%');
    await expect(page.locator('.review-row').first()).toContainText('Agreed');
  });

  test('moderators cannot open decision review', async ({ page }) => {
    await signIn(page);
    await mockModerationApi(page, { role: 'moderator' });
    await page.goto('/admin.html#quality');
    await expect(page.locator('.page-title')).not.toHaveText('Decision review');
    await expect(page.locator('#nav [data-view="quality"]')).toHaveAttribute('hidden', '');
  });
});

test.describe('official Social page', () => {
  test('the social media role edits the page bio and creates a draft post, each with a reason', async ({ page }) => {
    await signIn(page);
    const state = await mockModerationApi(page);
    await page.goto('/admin.html#social-brand');
    await expect(page.locator('.page-title')).toHaveText('Official Social page');
    await expect(page.getByText('No posts yet')).toBeVisible();
    const bio = page.getByRole('textbox', { name: 'Official page bio' });
    await expect(bio).toHaveValue('Rides, routes and rider safety from the Rider Comms team.');
    await bio.fill('Rides and routes from the Rider Comms team.');
    const bioForm = page.locator('form', { has: bio });
    await bioForm.getByRole('textbox', { name: 'Note for the audit log' }).fill('Shorter bio');
    await bioForm.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Page biography saved.' })).toBeVisible();
    expect(state.posts.at(-1)).toEqual({ path: '/admin/social/brand/profile', body: { bio: 'Rides and routes from the Rider Comms team.', revision: 1, note: 'Shorter bio' } });

    const create = page.locator('form', { has: page.getByRole('button', { name: 'Create post' }) });
    await create.getByRole('textbox', { name: 'Post caption' }).fill('Winter riding: check the hazard map before you set off.');
    await create.getByRole('textbox', { name: 'Note for the audit log' }).fill('Seasonal tip');
    await create.getByRole('button', { name: 'Create post' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Post created.' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Draft post' })).toBeVisible();
  });
});

test('case desk and partner applications export what is loaded as CSV', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  const read = async (file) => (await import('node:fs')).readFileSync(await file.path(), 'utf8').split('\r\n');
  await page.goto('/admin.html#cases');
  let download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  let lines = await read(await download);
  expect(lines[0]).toBe('Case ID,Workstream,Title,Status,Priority,Owner,Created (UTC),Updated (UTC)');
  expect(lines.length).toBeGreaterThan(1);
  await page.goto('/admin.html#partners');
  download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  lines = await read(await download);
  expect(lines[0]).toBe('Reference,Business,Type,Category,Country,Status,Owner,Updated (UTC)');
  expect(lines.some((line) => line.includes('Twisties Moto Gear'))).toBe(true);
});

test('a decision another admin has just reviewed explains itself instead of a raw error', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.route(`${API}/admin/decision-reviews`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    await route.fulfill({ status: 409, headers: { 'Access-Control-Allow-Origin': '*' }, contentType: 'application/json', body: JSON.stringify({ error: 'already_reviewed' }) });
  });
  await page.goto('/admin.html#quality');
  const card = page.locator('[data-action-id="act-r1"]');
  await card.getByRole('button', { name: 'Agree', exact: true }).click();
  await expect(card.getByRole('alert')).toHaveText('Another admin has just reviewed this decision.');
  await expect(card.getByRole('button', { name: 'Agree', exact: true })).toBeEnabled();
});

test('a column sort on Riders survives loading more riders', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  const state = await mockModerationApi(page);
  for (let index = 0; index < 55; index += 1) {
    state.riders.push({ ...RIDERS[0], riderId: `rider_extra_${index}`, username: `extra${index}`, displayName: `Extra ${index}`, handle: `@extra${index}`, reportsAgainst: 0 });
  }
  await page.goto('/admin.html#riders');
  const reports = page.getByRole('columnheader', { name: 'Reports' });
  await reports.getByRole('button').click();
  await expect(reports).toHaveAttribute('aria-sort', 'descending');
  await page.getByRole('button', { name: 'Load more riders' }).click();
  await expect(page.locator('.only-desktop tbody tr')).toHaveCount(57);
  await expect(page.getByRole('columnheader', { name: 'Reports' })).toHaveAttribute('aria-sort', 'descending');
  await expect(page.locator('.only-desktop tbody tr').first()).toHaveAttribute('data-rider-id', 'rider_rex');
});

test('a column sort on Staff survives a refresh of the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#staff');
  const role = page.getByRole('columnheader', { name: 'Role' });
  await role.getByRole('button').click();
  await expect(role).toHaveAttribute('aria-sort', 'ascending');
  await page.locator('.only-desktop table').evaluate((table) => { table.dataset.before = 'refresh'; });
  await page.locator('#refreshMobile').click();
  await expect(page.locator('table[data-before]')).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Role' })).toHaveAttribute('aria-sort', 'ascending');
});

test('dropdowns, the account menu and the bell close when focus tabs away', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#rider/rider_maya');
  const more = page.getByRole('button', { name: 'More actions' });
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  // From the last item in the list, Tab leaves it.
  const items = page.locator('.dropdown-menu:not([hidden]) button');
  await items.last().focus();
  await page.keyboard.press('Tab');
  await expect(more).toHaveAttribute('aria-expanded', 'false');

  const account = page.getByRole('button', { name: 'Account menu' });
  await account.click();
  await page.getByRole('button', { name: 'Sign out of Staff' }).focus();
  await page.keyboard.press('Tab');
  await expect(account).toHaveAttribute('aria-expanded', 'false');
});

test('the action inbox and Overview use the same priority order as the report queue', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  state.reports[0].createdAt = Date.now() - 2 * 3_600_000; // harassment: due in 22 h
  state.reports.push({ ...state.reports[0], id: 'report-sexual', reason: 'sexual', createdAt: Date.now() - 3_600_000 }); // due in 3 h
  await page.goto('/admin.html#inbox');
  const rows = page.locator('.inbox-items .inbox-item');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Sexual content');
  await expect(rows.first().locator('.due-badge')).toHaveText(/^Urgent · due in [23] h$/);
  await expect(rows.nth(1)).toContainText('Harassment');
  // The Social post (spam, just now) is due last.
  await expect(rows.nth(2)).toContainText('Rider Social');
  await page.goto('/admin.html#overview');
  await expect(page.locator('.decision-panel .inbox-item').first()).toContainText('Sexual content');
});

test('form pages keep a readable width on a wide screen; tables still use the full width', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#settings');
  await expect(page.locator('.page-title')).toHaveText('App settings');
  const page$ = page.locator('#page');
  await expect(page$).toHaveClass(/\bpage-form\b/);
  const title = await page.locator('.page-title').boundingBox();
  const formCard = await page.locator('#page > *').last().boundingBox();
  expect(formCard.width).toBeLessThanOrEqual(1040);
  // Left-aligned with the heading rather than centred in the space.
  expect(Math.abs(formCard.x - title.x)).toBeLessThanOrEqual(24);
  await page.goto('/admin.html#riders');
  await expect(page.locator('.page-title')).toHaveText('Riders');
  await expect(page$).not.toHaveClass(/\bpage-form\b/);
  const table = await page.locator('.only-desktop').first().boundingBox();
  expect(table.width).toBeGreaterThan(1200);
});

test('a wide table on a phone fades the edge that has more columns beyond it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#revenue');
  const box = page.locator('.table-scroll').filter({ has: page.locator('.revenue-plans') });
  await expect(box).toHaveClass(/\bfade-end\b/);
  await expect(box).not.toHaveClass(/\bfade-start\b/);
  await box.evaluate((el) => { el.scrollLeft = 80; });
  await expect(box).toHaveClass(/\bfade-start\b.*\bfade-end\b|\bfade-end\b.*\bfade-start\b/);
  await box.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(box).toHaveClass(/\bfade-start\b/);
  await expect(box).not.toHaveClass(/\bfade-end\b/);
  // On a wide screen the same table fits, so nothing is faded.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(box).not.toHaveClass(/\bfade-(start|end)\b/);
});

test('the role permissions table keeps each permission name in view while its roles scroll on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#staff');
  await page.getByText('Role permissions').click();
  const box = page.getByRole('region', { name: 'Permissions by role' });
  await expect(box).toHaveClass(/\bfade-end\b/);
  const firstCell = box.locator('tbody tr').first().locator('td').first();
  const before = await firstCell.boundingBox();
  await box.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect(box).not.toHaveClass(/\bfade-end\b/);
  // The pinned column doesn't fade on the left either.
  await expect(box).not.toHaveClass(/\bfade-start\b/);
  const after = await firstCell.boundingBox();
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
});

test('system: outside services show when they last answered as a live relative time, with the full time on hover', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#system');
  const places = page.locator('.status-row').filter({ hasText: 'Google place search' });
  await expect(places.locator('.status-desc')).toHaveText('Search and stops on the way. Last refused Just now: 403 · PERMISSION_DENIED');
  const routes = page.locator('.status-row').filter({ hasText: 'Google routes' });
  await expect(routes.locator('.status-desc')).toHaveText('Turn-by-turn routes and traffic. Last answered Just now.');
  // The hover title is a date and minutes, not a raw timestamp with seconds.
  const title = await routes.locator('time').getAttribute('title');
  expect(title).toMatch(/\d{4}/);
  expect(title).not.toMatch(/\d:\d\d:\d\d/);
});

test('list footnotes count what is shown in plain words', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#inbox');
  await expect(page.locator('.inbox-limit-note')).toHaveText('1 of the 2 items shown arrived in the last 7 days. Older open work stays listed until it is handled. Sorted by response target: overdue and most serious first.');
  await page.goto('/admin.html#cases');
  await expect(page.locator('.case-page-note')).toHaveText('All 4 cases shown were updated in the last 7 days. Most recently updated first.');
});

test('figure pages load into a placeholder of their own shape', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#riders');
  await expect(page.getByLabel('Search riders')).toBeVisible();
  const hold = await holdApiResponse(page, (url) => url.pathname === '/admin/revenue', 503, { error: 'unavailable' });
  await page.goto('/admin.html#revenue');
  await hold.received;
  await expect(page.locator('.page-title')).toHaveText('Revenue');
  await expect(page.locator('.kpis .kpi .skeleton.sk-value')).toHaveCount(4);
  await expect(page.locator('.skeleton.sk-chart')).toHaveCount(2);
  await expect(page.locator('.list-row .skeleton.avatar')).toHaveCount(0);
  hold.release();
  await expect(page.locator('.skeleton')).toHaveCount(0);
});

test('design standard: every write uses the same labelled note field, with a hint that stays while typing', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#moderation');
  const card = page.locator('.report').first();
  const note = card.getByRole('textbox', { name: /^Note for the audit log/ });
  await expect(card.locator('.audit-note .field-name')).toContainText('Note for the audit log');
  await expect(card.locator('.audit-note .field-required')).toHaveText('Required');
  await expect(note).toHaveAttribute('required', '');
  // The hint is the field's description, so it is read out and stays visible after typing.
  const hintId = await note.getAttribute('aria-describedby');
  await note.fill('Repeated harassment');
  await expect(page.locator(`[id="${hintId}"]`)).toBeVisible();
  await expect(note).toHaveAccessibleDescription(/Keep to facts/);
  await expect(note).not.toHaveAttribute('placeholder', /.+/);
  await note.fill('');
  await page.goto('/admin.html#staff');
  await page.locator('summary', { hasText: 'Add a staff member' }).click();
  await expect(page.getByLabel('Handle or rider ID')).toHaveAttribute('spellcheck', 'false');
  await expect(page.getByRole('combobox', { name: 'Role', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Note for the audit log' })).toHaveAccessibleDescription('Why this person needs access.');
});

test('design standard: every page says what it is for behind the same ⓘ, and statuses use one pill', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  for (const [hash, title] of [['overview', 'Overview'], ['inbox', 'Action inbox'], ['riders', 'Riders'], ['moderation', 'Moderation'],
    ['cases', 'Case desk'], ['partners', 'Partners'], ['staff', 'Staff and roles'], ['system', 'System'], ['switches', 'App switches']]) {
    await page.goto(`/admin.html#${hash}`);
    await expect(page.getByRole('button', { name: `About ${title}` })).toBeVisible();
  }
  await page.goto('/admin.html#cases');
  await expect(page.locator('.case-item .badge').first()).toBeVisible();
  await expect(page.locator('.case-chip')).toHaveCount(0);
  // An urgent case carries the danger status pill; its kind would be a plain label.
  await expect(page.locator('.case-item .badge[data-tone="danger"]', { hasText: 'Urgent' })).toBeVisible();
});

test('design standard: every list filters through one filter bar, with search boxes that have their own button', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page);
  for (const hash of ['riders', 'audit', 'content', 'cases', 'partners', 'inbox', 'moderation']) {
    await page.goto(`/admin.html#${hash}`);
    await expect(page.locator('#page .filter-bar'), hash).toHaveCount(1);
    for (const form of await page.locator('#page .filter-bar form[role="search"]').all()) {
      await expect(form.locator('button[type="submit"]')).toBeVisible();
    }
  }
  await page.goto('/admin.html#content');
  await page.getByRole('group', { name: 'Content type' }).getByRole('button', { name: 'Scenic routes' }).click();
  await expect(page.locator('.filter-bar form[role="search"] button[type="submit"]')).toHaveText('Search');
});

test('compact rows: staff can tighten tables and lists from the account menu, and it is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await mockModerationApi(page);
  await page.goto('/admin.html#riders');
  const row = page.locator('.only-desktop tbody tr').first();
  const comfortable = (await row.boundingBox()).height;
  await page.getByRole('button', { name: 'Account menu' }).click();
  const toggle = page.getByRole('button', { name: 'Compact rows' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  expect((await row.boundingBox()).height).toBeLessThan(comfortable);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
});

test('safety report: staff who read the audit log see the period in the DSA template’s shape and export it', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#safety');
  await expect(page.locator('.page-title')).toHaveText('Safety report');
  await expect(page.getByRole('heading', { name: 'Notices from riders (DSA Art. 16)' })).toBeVisible();
  const notices = page.getByRole('region', { name: 'Notices from riders (DSA Art. 16)' });
  await expect(notices.locator('tbody tr').first()).toContainText('Notices received');
  await expect(notices.locator('tbody tr').first()).toContainText('SOURCE_ARTICLE_16');
  await expect(notices.locator('.safety-not-recorded')).toHaveText('Not recorded');
  // The current DSA half-year by default; months are also offered.
  const period = page.getByRole('combobox', { name: 'Safety report period' });
  await expect(period).toHaveValue(/^\d{4}-H[12]$/);
  const month = await period.locator('option').nth(4).getAttribute('value');
  await period.selectOption(month);
  await expect(period).toBeFocused();
  expect(state.reportPeriods.at(-1)).toBe(month);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(new RegExp(`^rider-comms-safety-report-${month}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
});

test('safety report: analysts and partnerships staff don’t see the page', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page, { role: 'analyst' });
  await page.goto('/admin.html#safety');
  await expect(page.locator('.page-title')).not.toHaveText('Safety report');
  await expect(page.locator('#nav [data-view="safety"]')).toBeHidden();
  expect(state.reportPeriods ?? []).toEqual([]);
});

test('approvals: a second admin approves or refuses a waiting request with a note, and withdraws their own', async ({ page }) => {
  await signIn(page);
  const state = await mockModerationApi(page);
  await page.goto('/admin.html#approvals');
  await expect(page.locator('.page-title')).toHaveText('Approvals');
  await expect(page.locator('.page-subtitle')).toHaveText('2 waiting for a second admin');
  const waiting = page.getByRole('list', { name: 'Waiting for approval' });
  const push = waiting.locator('[data-approval-id="11111111-1111-4111-8111-111111111111"]');
  await expect(push).toContainText('Push to every rider: “Winter riding”');
  await expect(push).toContainText('“Seasonal safety”');
  await push.getByRole('button', { name: 'Approve' }).click();
  const dialog = page.getByRole('dialog', { name: /^Approve: Push to every rider/ });
  await expect(dialog).toContainText('It can’t be unsent.');
  await dialog.getByRole('textbox', { name: 'Note for the audit log' }).fill('Wording checked');
  await dialog.getByRole('button', { name: 'Approve and send' }).click();
  await expect.poll(() => state.posts.find((post) => post.path.endsWith('/approve'))?.body).toEqual({ note: 'Wording checked' });
  // Your own request can only be withdrawn: someone else approves it.
  const own = page.locator('[data-approval-id="22222222-2222-4222-8222-222222222222"]');
  await expect(own.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await own.getByRole('button', { name: 'Withdraw' }).click();
  await expect.poll(() => state.posts.some((post) => post.path.endsWith('/cancel'))).toBe(true);
  const history = page.getByRole('list', { name: 'Decided requests' });
  await expect(history).toContainText('Delete @old’s account');
  await expect(history.locator('.badge', { hasText: 'Refused' }).first()).toBeVisible();
  await expect(history).toContainText('“Identity not confirmed”');
});

test('approvals: only admins see the page', async ({ page }) => {
  await signIn(page);
  await mockModerationApi(page, { role: 'moderator' });
  await page.goto('/admin.html#approvals');
  await expect(page.locator('.page-title')).not.toHaveText('Approvals');
  await expect(page.locator('#nav [data-view="approvals"]')).toBeHidden();
});
