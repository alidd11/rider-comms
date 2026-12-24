import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { API_ENDPOINTS, apiPath, openApiDocument, requiresVerifiedEmail } from '../src/apiCatalogue.ts';
import { startTestServer } from './httpTestUtils.ts';
import type { TestServer } from './httpTestUtils.ts';

const ROUTES = fileURLToPath(new URL('../src/routes/', import.meta.url));

describe('API catalogue', () => {
  it('lists every literal route the handlers serve', () => {
    const listed = new Set(API_ENDPOINTS.map((endpoint) => `${endpoint.method} ${endpoint.path}`));
    const missing: string[] = [];
    for (const file of readdirSync(ROUTES).filter((name) => name.endsWith('.ts'))) {
      const source = readFileSync(`${ROUTES}${file}`, 'utf8');
      for (const match of source.matchAll(/req\.method === '([A-Z]+)' && url\.pathname === '([^']+)'/g)) {
        if (!listed.has(`${match[1]} ${match[2]}`)) missing.push(`${match[1]} ${match[2]} (${file})`);
      }
      for (const match of source.matchAll(/url\.pathname === '([^']+)' && req\.method === '([A-Z]+)'/g)) {
        if (!listed.has(`${match[2]} ${match[1]}`)) missing.push(`${match[2]} ${match[1]} (${file})`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('documents Apple sign-in separately from protected identity confirmation and account linking', () => {
    const apple = API_ENDPOINTS.filter(({ path }) => path.startsWith('/auth/apple/'));
    assert.equal(apple.length, 9);
    const protectedEndpoints = apple.filter(({ access }) => access === 'rider').map(({ method, path }) => method + ' ' + path);
    assert.deepEqual(protectedEndpoints, [
      'POST /auth/apple/step-up/challenge',
      'POST /auth/apple/step-up/complete',
      'GET /auth/apple/link/status',
      'POST /auth/apple/link/challenge',
      'POST /auth/apple/link/complete',
    ]);
  });

  it('documents scoped appeals separately from signed-in rider and staff operations', () => {
    const doc = openApiDocument() as { paths: Record<string, Record<string, { security?: unknown[]; responses: Record<string, unknown> }>> };
    const scoped = doc.paths['/auth/appeals/{noticeId}']!.get!;
    assert.deepEqual(scoped.security, [{ appeal: [] }]);
    assert.ok(scoped.responses[404]);
    assert.equal(scoped.responses[401], undefined);
    assert.equal(doc.paths['/account/decisions']!.get!.security, undefined);
    assert.ok(doc.paths['/account/decisions']!.get!.responses[401]);
    const decision = API_ENDPOINTS.find(({ path }) => path === '/admin/cases/{caseId}/decision');
    assert.equal(decision?.access, 'staff');
    assert.equal(decision.reauth, true);
  });

  it('distinguishes signed-in private support reads from staff-only case changes', () => {
    const list = API_ENDPOINTS.find(({ method, path }) => method === 'GET' && path === '/account/support/cases');
    assert.equal(list?.access, 'rider');
    assert.match(list.summary, /verified account when enabled/);
    for (const action of ['rider-share', 'rider-withdraw', 'reply-publish']) {
      const endpoint = API_ENDPOINTS.find(({ method, path }) => method === 'POST' && path === '/admin/cases/{caseId}/' + action);
      assert.equal(endpoint?.access, 'staff');
      assert.equal(endpoint.permission, 'view_cases');
      assert.equal(endpoint.reauth, true);
      assert.match(endpoint.summary, /enrolled staff MFA/);
    }
  });

  it('has no duplicates and gives staff endpoints their permission', () => {
    const keys = API_ENDPOINTS.map((endpoint) => `${endpoint.method} ${endpoint.path}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const endpoint of API_ENDPOINTS.filter((candidate) => candidate.reauth)) assert.equal(endpoint.access, 'staff');
  });

  it('describes the API as OpenAPI 3.1, with access notes per operation', () => {
    const doc = openApiDocument('https://api.example.com/') as { openapi: string; servers: { url: string }[]; paths: Record<string, Record<string, { description: string; security?: unknown[]; parameters?: { name: string }[]; responses: Record<string, unknown>; 'x-permission'?: string }>> };
    assert.equal(doc.openapi, '3.1.0');
    assert.deepEqual(doc.servers.map((server) => server.url), ['https://api.example.com/', 'https://api.example.com/v1']);
    assert.deepEqual(doc.paths['/health']!.get!.security, []);
    // Staff sign-in is a password-authenticated public entry point, not an
    // already-signed-in staff endpoint. The handler verifies role and revokes
    // the newly minted token for non-staff identities.
    const staffLogin = doc.paths['/auth/staff-login']?.post;
    assert.ok(staffLogin, 'Staff PWA login must be in the published API catalogue');
    assert.deepEqual(staffLogin.security, []);
    assert.match(staffLogin.description, /No sign-in needed/);
    assert.match((staffLogin as { summary: string }).summary, /non-staff/);
    assert.match(doc.paths['/messages']!.post!.description, /verified email/);
    assert.ok(doc.paths['/messages']!.post!.responses[403]);
    assert.match(doc.paths['/messages']!.get!.description, /^Signed in\./);
    const internalCase = doc.paths['/admin/cases/{caseId}/status']!.post!;
    assert.equal(internalCase['x-permission'], 'view_cases');
    assert.match(internalCase.description, /re-entered within 15 minutes/);
    assert.deepEqual(internalCase.parameters!.map((parameter) => parameter.name), ['caseId']);
    assert.equal(doc.paths['/admin/cases']?.get?.['x-permission'], 'view_cases');
    assert.equal(doc.paths['/admin/cases/summary']?.get?.['x-permission'], 'view_cases');
    assert.equal(doc.paths['/admin/cases/activity']?.get?.['x-permission'], 'view_cases');
    assert.equal(doc.paths['/admin/social/activity']?.get?.['x-permission'], 'moderate');
    assert.equal(doc.paths['/admin/cases']?.post?.['x-permission'], 'view_cases');
    const target = doc.paths['/admin/cases/{caseId}/target']!.post!;
    assert.equal(target['x-permission'], 'view_cases');
    assert.match(target.description, /re-entered within 15 minutes/);
    const staff = doc.paths['/admin/staff/{riderId}/remove']!.post!;
    assert.equal(staff['x-permission'], 'manage_staff');
    assert.match(staff.description, /re-entered within 15 minutes/);
    assert.deepEqual(staff.parameters!.map((parameter) => parameter.name), ['riderId']);
    assert.equal((openApiDocument() as { servers?: unknown }).servers, undefined);
  });

  it('knows which posts need a verified email', () => {
    assert.equal(requiresVerifiedEmail('POST', '/messages'), true);
    assert.equal(requiresVerifiedEmail('POST', '/hazards/abc/confirm'), true);
    assert.equal(requiresVerifiedEmail('POST', '/social/posts/abc/report'), true);
    assert.equal(requiresVerifiedEmail('GET', '/messages'), false);
    assert.equal(requiresVerifiedEmail('POST', '/auth/logout'), false);
  });

  it('maps /v1 paths onto the API', () => {
    assert.equal(apiPath('/v1/rides/current'), '/rides/current');
    assert.equal(apiPath('/v1'), '/');
    assert.equal(apiPath('/v10/rides'), '/v10/rides');
    assert.equal(apiPath('/rides'), '/rides');
  });
});

describe('served API description and versioned paths', () => {
  let ctx: TestServer;
  before(async () => { ctx = startTestServer({ publicApiUrl: 'https://api.example.com' }); await ctx.ready; });
  after(async () => { await ctx.close(); });

  it('serves /openapi.json and answers under /v1', async () => {
    const doc = await (await fetch(`${ctx.baseUrl()}/openapi.json`)).json() as { info: { title: string }; servers: unknown[] };
    assert.equal(doc.info.title, 'Rider Comms API');
    assert.equal(doc.servers.length, 2);
    assert.equal((await fetch(`${ctx.baseUrl()}/v1/health`)).status, 200);
    assert.equal((await fetch(`${ctx.baseUrl()}/v1/openapi.json`)).status, 200);
    assert.equal((await fetch(`${ctx.baseUrl()}/v1/auth/me`)).status, 401);
  });
});
