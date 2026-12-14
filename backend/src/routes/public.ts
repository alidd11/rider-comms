import { suspendedNoticeForProof } from '../decisionNoticeStore.ts';
import { appSwitches } from '../appSwitches.ts';
import { appSettings, defaultAppSettings } from '../appSettings.ts';
import { reportOperationalError } from '../errorAlerts.ts';
import { log } from '../log.ts';
import { consumeRateLimit, rateLimitSubject, readJsonBody, sendJson } from '../serverHttp.ts';
import { isGoogleMapsModuleLoadFailure, parseClientErrorReport } from '../clientErrors.ts';
import { clientErrorStore } from '../clientErrorStore.ts';
import { countFilterRejection, NOT_HANDLED } from './context.ts';
import type { PublicRouteContext } from './context.ts';
import { parsePartnerApplication } from '../partnerStore.ts';
import { partnerStore } from './adminPartners.ts';
import { staffMfa } from '../staffMfa.ts';
import { staffPasskeys, staffPasskeysAvailable } from '../staffPasskeys.ts';

export async function handlePublicRoutes(ctx: PublicRouteContext): Promise<unknown> {
  const { req, res, url, address, profileStore, authStore, rateLimitStore, socialActivityStore, readinessCheck, adminStatsStore } = ctx;
  // Uptime monitors often probe with HEAD; Node drops the body for HEAD.
  const isProbe = req.method === 'GET' || req.method === 'HEAD';
  if (isProbe && url.pathname === '/health') {
    // Which commit is live, so a deploy can be checked at a glance.
    const commit = process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12);
    return sendJson(res, 200, commit ? { ok: true, commit } : { ok: true });
  }
  if (isProbe && url.pathname === '/ready') {
    try {
      await readinessCheck();
      return sendJson(res, 200, { ok: true });
    } catch (error) {
      log('error', 'readiness_failed', { message: error instanceof Error ? error.message : String(error) });
      return sendJson(res, 503, { ok: false, error: 'not_ready' });
    }
  }
  if (req.method === 'GET' && url.pathname === '/config') {
    // The phone apps check minAppVersion at launch and ask an older one to update.
    // A database problem must not take the maps key with it: fall back to the defaults.
    const { minAppVersion, updateUrl } = await appSettings.current().catch((error: unknown) => {
      log('error', 'app_settings_unavailable', { message: error instanceof Error ? error.message : String(error) });
      return defaultAppSettings();
    });
    return sendJson(res, 200, { googleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY ?? '', minAppVersion, updateUrl });
  }
  // Sellers and advertisers apply without a Rider Comms account. Staff
  // review every application; nothing is published automatically.
  if (req.method === 'POST' && url.pathname === '/partners/apply') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'partner_apply'))) return;
    const body = await readJsonBody(req);
    // A field real people never see; anything that fills it is a bot.
    if (typeof body.company === 'string' && body.company.trim()) return sendJson(res, 202, { ok: true });
    if (body.acceptTerms !== true) return sendJson(res, 400, { error: 'terms_not_accepted' });
    const input = parsePartnerApplication(body);
    if ('error' in input) return sendJson(res, 400, { error: input.error });
    const { reference } = await partnerStore.submit(input);
    return sendJson(res, 201, { ok: true, reference });
  }
  if (req.method === 'POST' && url.pathname === '/auth/signup') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'auth'))) return;
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'signup_ip'))) return;
    // Staff can pause new accounts from the Staff Hub; existing riders still sign in.
    if (!(await appSwitches.isOn('signups'))) return sendJson(res, 403, { error: 'signups_paused' });
    const body = await readJsonBody(req);
    // App Store guideline 1.2: no account without agreeing to the Terms and
    // Community Guidelines; the version agreed to is stored with it.
    if (body.acceptTerms !== true) return sendJson(res, 400, { error: 'terms_not_accepted' });
    const result = await authStore.signUp(body.username, body.email, body.password, body.deviceName);
    if ('error' in result && result.error === 'objectionable_username') countFilterRejection(adminStatsStore);
    if ('error' in result) return sendJson(res, result.error === 'username_taken' || result.error === 'email_taken' ? 409 : 400, { error: result.error });
    await profileStore.getOrCreate(result.riderId);
    await socialActivityStore.touch(result.riderId);
    return sendJson(res, 201, result);
  }
  if (req.method === 'POST' && url.pathname === '/auth/login') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'auth'))) return;
    const body = await readJsonBody(req);
    if (typeof body.username === 'string' && body.username.trim()) {
      if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('account', body.username.trim().toLowerCase()), 'auth_account'))) return;
    }
    const result = await authStore.logIn(body.username, body.password, body.deviceName);
    if ('error' in result && result.error === 'account_suspended' && result.provenRiderId) {
      res.setHeader('Cache-Control', 'no-store');
      const proof = await suspendedNoticeForProof(result.provenRiderId, Date.now());
      return sendJson(res, 403, { error: result.error, ...proof });
    }
    if ('error' in result) return sendJson(res, result.error === 'account_suspended' ? 403 : 401, { error: result.error });
    await profileStore.getOrCreate(result.riderId);
    await socialActivityStore.touch(result.riderId);
    return sendJson(res, 200, result);
  }
  // A staff-only entrypoint for the standalone Operations Hub PWA.
  // Password verification and both rate limits match normal sign-in. A rider
  // who is not active staff must not retain the freshly issued session.
  if (req.method === 'POST' && url.pathname === '/auth/staff-login') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'auth'))) return;
    const body = await readJsonBody(req);
    if (typeof body.username === 'string' && body.username.trim()) {
      if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('account', body.username.trim().toLowerCase()), 'auth_account'))) return;
    }
    const result = await authStore.logIn(body.username, body.password, body.deviceName);
    if ('error' in result) return sendJson(res, result.error === 'account_suspended' ? 403 : 401, { error: result.error });
    const staffRole = await authStore.staffRole(result.riderId);
    if (!staffRole) {
      await authStore.revokeToken(result.token);
      return sendJson(res, 403, { error: 'staff_only' });
    }
    const canUsePasskeys = staffPasskeysAvailable(req.headers.origin);
    if (body.passkey !== undefined) {
      res.setHeader('Cache-Control', 'no-store');
      let keepSession = false;
      try {
        if (!canUsePasskeys) return sendJson(res, 404, { error: 'not_found' });
        if (body.passkey === 'begin') {
          const options = await staffPasskeys.beginSignIn(result.riderId);
          return options ? sendJson(res, 200, { options }) : sendJson(res, 401, { error: 'passkey_unavailable' });
        }
        if (body.passkey !== 'verify' || !await staffPasskeys.completeSignIn(result.riderId, result.token, body.credential)) {
          return sendJson(res, 401, { error: 'invalid_passkey' });
        }
        // Account holds or role changes after the password check fail closed.
        if (!(await authStore.staffRole(result.riderId)) || !(await staffMfa.status(result.riderId)).enabled) {
          return sendJson(res, 403, { error: 'staff_only' });
        }
        keepSession = true;
        return sendJson(res, 200, result);
      } finally {
        if (!keepSession) await authStore.revokeToken(result.token);
      }
    }
    // Two-step sign-in: without a valid code the new session is revoked at
    // once, so a stolen password alone never yields a staff session.
    if ((await staffMfa.status(result.riderId)).enabled) {
      if (body.code === undefined || body.code === '') {
        await authStore.revokeToken(result.token);
        return sendJson(res, 401, { error: 'mfa_required', ...(canUsePasskeys ? { passkeyAvailable: (await staffPasskeys.list(result.riderId)).length > 0 } : {}) });
      }
      if (!(await staffMfa.verify(result.riderId, body.code))) {
        await authStore.revokeToken(result.token);
        return sendJson(res, 401, { error: 'invalid_code' });
      }
      await staffMfa.markSessionVerified(result.token);
    }
    // /admin/me still rechecks current role on every dashboard launch.
    return sendJson(res, 200, result);
  }
  if (req.method === 'POST' && url.pathname === '/auth/verify-email') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'auth'))) return;
    const body = await readJsonBody(req);
    const result = await authStore.verifyEmail(body.token);
    if ('error' in result) return sendJson(res, result.error === 'invalid_token' ? 400 : 410, { error: result.error });
    return sendJson(res, 200, result);
  }
  if (req.method === 'POST' && url.pathname === '/auth/password-reset/request') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'password_reset_request'))) return;
    const body = await readJsonBody(req);
    // Per account too, so spreading requests over many addresses can't flood
    // one inbox. Answered the same way as success: never says whether the
    // address has an account.
    if (typeof body.email === 'string' && body.email.trim()) {
      const accountLimit = await rateLimitStore.consume(rateLimitSubject('account', `reset:${body.email.trim().toLowerCase()}`), 'password_reset_account');
      if (!accountLimit.allowed) return sendJson(res, 202, { accepted: true });
    }
    await authStore.requestPasswordReset(body.email);
    return sendJson(res, 202, { accepted: true });
  }
  if (req.method === 'POST' && url.pathname === '/auth/password-reset/confirm') {
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'auth'))) return;
    const body = await readJsonBody(req);
    const result = await authStore.resetPassword(body.token, body.password);
    if ('error' in result) return sendJson(res, result.error === 'expired_token' ? 410 : 400, { error: result.error });
    return sendJson(res, 200, result);
  }
  if (req.method === 'POST' && url.pathname === '/client-errors') {
    // Unauthenticated on purpose: crashes can happen before sign-in.
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('ip', address), 'client_error'))) return;
    const report = parseClientErrorReport(await readJsonBody(req));
    if (!report) return sendJson(res, 400, { error: 'platform and message are required' });
    // A bare "Script error." is a cross-origin script (Google Maps, a browser
    // extension) whose details the browser hides. Logged as a warning, but
    // nothing in it can be acted on, so it doesn't email staff. Checked here
    // too, because cached copies of the old PWA still send it as fatal.
    // Google Maps loads parts of itself ("webgl", "marker"…) on demand; on a
    // network blip or when iOS suspends the page one of those fetches fails
    // with this message. The map keeps working and there's nothing to fix,
    // so it's logged without emailing staff too.
    if ((report.message === 'Script error.' && !report.stack) || isGoogleMapsModuleLoadFailure(report.message)) {
      log('warn', 'client_error', { ...report, fatal: false });
      return sendJson(res, 202, { received: true });
    }
    log(report.fatal ? 'fatal' : 'error', 'client_error', { ...report });
    // Grouped for the Staff Hub's System page. Best-effort: a database
    // problem must not turn a crash report into a second error for the app.
    if (process.env.DATABASE_URL) {
      try {
        if (!(await clientErrorStore.record(report))) log('warn', 'client_error_groups_full', { platform: report.platform });
      } catch (error) {
        log('warn', 'client_error_store_failed', { error: error instanceof Error ? error.message : String(error) });
      }
    }
    // Anyone can post a crash report, so the alert marks its text as
    // unverified: staff shouldn't act on instructions inside one.
    reportOperationalError('client_error', `${report.platform}${report.fatal ? ' (fatal)' : ''}${report.appVersion ? ` v${report.appVersion}` : ''} [unverified client report]: ${report.message}`);
    return sendJson(res, 202, { received: true });
  }
  return NOT_HANDLED;
}
