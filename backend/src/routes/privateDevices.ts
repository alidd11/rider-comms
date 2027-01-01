import type { PrivateDeviceRegistry } from '../privateDeviceRegistry.ts';
import { bearerToken, consumeRateLimit, rateLimitSubject, readJsonBody, RequestError, sendJson } from '../serverHttp.ts';
import { NOT_HANDLED, type RouteContext } from './context.ts';

const root = '/auth/private-devices';
export async function handlePrivateDevices(ctx: RouteContext, registry?: PrivateDeviceRegistry) {
  const { req, res, url, actorId, rateLimitStore } = ctx;
  if (url.pathname !== root && !url.pathname.startsWith(root + '/')) return NOT_HANDLED;
  res.setHeader('Cache-Control', 'no-store');
  if (!registry) return sendJson(res, 404, { error: 'not_found' });
  const bearer = bearerToken(req);
  try {
    if (req.method === 'GET' && url.pathname === root) {
      const devices = await registry.list(actorId, bearer);
      return devices ? sendJson(res, 200, { devices }) : sendJson(res, 403, { error: 'private_devices_unavailable' });
    }
    if (req.method !== 'POST' || !['/enrol/challenge', '/enrol/complete', '/revoke', '/admission-check', '/directory/challenge', '/directory/complete', '/key-packages/challenge', '/key-packages/complete', '/group-ledger/challenge', '/group-ledger/complete'].some(path => root + path === url.pathname))
      return sendJson(res, 404, { error: 'not_found' });
    if (!(await consumeRateLimit(res, rateLimitStore, rateLimitSubject('rider', actorId), 'auth'))) return;
    if (url.pathname.startsWith(root + '/key-packages/') && !registry.keyPackages) return sendJson(res,404,{error:'not_found'});
    if (url.pathname.startsWith(root + '/group-ledger/') && !registry.groupLedger) return sendJson(res,404,{error:'not_found'});
    const body = await readJsonBody(req);
    if (url.pathname.startsWith(root + '/group-ledger/')) {
      const result=url.pathname.endsWith('/challenge')?await registry.groupLedger!.begin(actorId,bearer,body):await registry.groupLedger!.complete(actorId,bearer,body);
      return result?sendJson(res,200,result):sendJson(res,403,{error:'private_group_ledger_unavailable'});
    }
    if (url.pathname.startsWith(root + '/key-packages/')) {
      const result = url.pathname.endsWith('/challenge') ? await registry.keyPackages!.begin(actorId,bearer,body) : await registry.keyPackages!.complete(actorId,bearer,body);
      return result ? sendJson(res,200,result) : sendJson(res,403,{error:'private_key_package_unavailable'});
    }
    if (url.pathname === root + '/enrol/challenge') {
      const challenge = await registry.begin(actorId, bearer);
      return challenge ? sendJson(res, 200, challenge) : sendJson(res, 409, { error: 'private_device_enrolment_unavailable' });
    }
    if (url.pathname === root + '/enrol/complete') {
      const device = await registry.complete(actorId, bearer, body);
      return device ? sendJson(res, 201, device) : sendJson(res, 400, { error: 'invalid_private_device' });
    }
    if (url.pathname === root + '/admission-check') {
      return await registry.checkAdmission(actorId, bearer, body)
        ? sendJson(res, 200, { eligible: true, transportAvailable: false })
        : sendJson(res, 403, { error: 'private_device_admission_unavailable' });
    }
    if (url.pathname === root + '/directory/challenge' || url.pathname === root + '/directory/complete') {
      const challenge = url.pathname.endsWith('/challenge');
      const fields = challenge ? ['deviceId', 'kind', 'targetId'] : ['deviceId', 'kind', 'targetId', 'challengeId', 'signature'];
      if (Object.keys(body).some(field => !fields.includes(field))) return sendJson(res,403,{error:'private_device_directory_unavailable'});
      const result = challenge ? await registry.beginDirectory(actorId,bearer,body) : await registry.completeDirectory(actorId,bearer,body);
      return result ? sendJson(res,200,result) : sendJson(res,403,{error:'private_device_directory_unavailable'});
    }
    return await registry.revoke(actorId, bearer, body.id)
      ? sendJson(res, 200, { revoked: true }) : sendJson(res, 404, { error: 'not_found' });
  } catch (error) {
    if (error instanceof RequestError) return sendJson(res, error.status, { error: 'invalid_private_device_request' });
    return sendJson(res, 503, { error: 'private_devices_unavailable' });
  }
}
