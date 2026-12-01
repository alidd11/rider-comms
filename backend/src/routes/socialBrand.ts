import { brandPage, parseBrandPost, updateBrandProfile, validBrandText, writeBrandPost } from '../socialBrandStore.ts';
import { MAX_MODERATION_NOTE_LENGTH } from '../moderationStore.ts';
import { readJsonBody, sendJson } from '../serverHttp.ts';
import { roleCan } from '../staffRoles.ts';
import type { StaffRole } from '../staffRoles.ts';
import { NOT_HANDLED, refuseWithoutRecentReauth } from './context.ts';
import type { RouteContext } from './context.ts';

export async function handleBrandReadRoute(ctx: RouteContext): Promise<unknown> {
  if (ctx.req.method !== 'GET' || ctx.url.pathname !== '/social/brand') return NOT_HANDLED;
  return sendJson(ctx.res, 200, await brandPage(false));
}

// Called only inside the existing staff-role and two-step-authentication boundary.
export async function handleBrandAdminRoutes(ctx: RouteContext, role: StaffRole): Promise<unknown> {
  const { req, res, s, actorId } = ctx;
  if (!roleCan(role, 'manage_social_brand')) return sendJson(res, 403, { error: 'permission_required', permission: 'manage_social_brand' });
  if (req.method === 'GET' && s.length === 3) return sendJson(res, 200, await brandPage(true));
  if (req.method !== 'POST' || !(s.length === 4 || (s.length === 5 && s[3] === 'posts'))) return sendJson(res, 404, { error: 'not_found' });
  if (await refuseWithoutRecentReauth(ctx)) return;
  const body = await readJsonBody(req);
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (!note || note.length > MAX_MODERATION_NOTE_LENGTH) return sendJson(res, 400, { error: 'invalid_note' });
  const revision = body.revision;
  if (s[3] === 'profile' && s.length === 4) {
    if (!validBrandText(body.bio, 300) || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return sendJson(res, 400, { error: 'invalid_profile' });
    const saved = await updateBrandProfile(body.bio.trim(), revision, actorId, note);
    return sendJson(res, saved ? 200 : 409, saved ? { ok: true } : { error: 'revision_conflict' });
  }
  if (s[3] !== 'posts') return sendJson(res, 404, { error: 'not_found' });
  const id = s[4] ?? null;
  if (id && (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ||
    typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1)) return sendJson(res, 400, { error: 'invalid_post' });
  const input = parseBrandPost(body);
  if (!input) return sendJson(res, 400, { error: 'invalid_post' });
  const saved = await writeBrandPost(input, id, typeof revision === 'number' ? revision : 0, actorId, note);
  return sendJson(res, saved ? (id ? 200 : 201) : 409, saved ? { post: saved } : { error: id ? 'revision_conflict' : 'editorial_limit_reached' });
}
