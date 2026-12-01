import type { IncomingMessage } from 'node:http';
import { getPool } from '../db.ts';
import { TERMS_VERSION } from '../authStore.ts';
import { appSwitches } from '../appSwitches.ts';
import { bearerToken, consumeSocialWrite, readJsonBody, RequestError, sendEmpty, sendJson } from '../serverHttp.ts';
import { validateSocialMediaIntent } from '../socialMediaPolicy.ts';
import { SOCIAL_UPLOAD_CHUNK_BYTES, UploadProtocolError } from '../socialUploadProtocol.ts';
import { UploadCapacityError, UploadFinalizationError } from '../socialUploadSessionStore.ts';
import type { SocialUploadSessionStore } from '../socialUploadSessionStore.ts';
import { finalizeSocialUpload } from '../socialUploadFinalizer.ts';
import { SocialMediaIntakeError } from '../socialMediaIntake.ts';
import { SocialMediaProcessingError } from '../socialMediaProcessor.ts';
import { MediaScanUnavailableError } from '../socialMediaScanner.ts';
import type { RouteContext } from './context.ts';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_CHUNK_READERS = 4;
let activeReaders = 0;
function decimal(value: unknown): number {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,9})$/.test(value) ? Number(value) : NaN;
}

/** Only accept exactly one bounded chunk. Never buffer an unbounded request. */
async function readChunk(req: IncomingMessage, length: number): Promise<Buffer> {
  if (activeReaders >= MAX_CHUNK_READERS) throw new RequestError(503, 'media_busy');
  activeReaders++;
  const timer = setTimeout(() => req.destroy(), 30_000);
  try {
    const bytes = Buffer.alloc(length);
    let read = 0;
    for await (const part of req) {
      const chunk = Buffer.isBuffer(part) ? part : Buffer.from(part);
      if (read + chunk.length > length) throw new RequestError(413, 'invalid_chunk');
      chunk.copy(bytes, read);
      read += chunk.length;
    }
    if (read !== length) throw new RequestError(400, 'invalid_chunk');
    return bytes;
  } finally {
    clearTimeout(timer);
    activeReaders--;
  }
}

/** Called ONLY inside the authenticated Social entitlement boundary, and
 * only when an explicit isolated session-store dependency is supplied.
 * No production storage initialization or background processing here.
 */
export async function handleSocialUploadRoutes(ctx: RouteContext, sessions: SocialUploadSessionStore): Promise<void> {
  const { req, res, url, s, actorId, authStore, socialMedia, socialPostingEnabled, socialRateLimitStore, socialPostStore } = ctx;
  const id = s[2];
  const start = req.method === 'POST' && s.length === 2;
  const status = req.method === 'GET' && s.length === 3;
  const cancel = req.method === 'DELETE' && s.length === 3;
  const chunk = req.method === 'PUT' && s.length === 4 && s[3] === 'chunk';
  const complete = req.method === 'POST' && s.length === 4 && s[3] === 'complete';
  if (!(start || status || cancel || chunk || complete) || (!start && !UUID.test(id ?? ''))) {
    sendJson(res, 404, { error: 'not_found' }); return;
  }
  // Cancellation is still possible during a posting pause. All content
  // operations, including retries, need a live session and eligible account.
  const authorize = async (writing = true) => {
    if (await authStore.riderForToken(bearerToken(req)) !== actorId) throw new RequestError(401, 'unauthorized');
    const account = await getPool().query(
      'SELECT email_verified_at, terms_version, suspended_at FROM users WHERE id = $1', [actorId]);
    const row = account.rows[0];
    if (!row || row.suspended_at !== null) throw new RequestError(403, 'upload_not_eligible');
    if (!cancel && (!row.email_verified_at || row.terms_version !== TERMS_VERSION))
      throw new RequestError(403, 'upload_not_eligible');
    if (writing && (!socialMedia?.scan || !socialPostingEnabled || !(await appSwitches.isOn('social_posting'))))
      throw new RequestError(503, 'social_posting_disabled');
  };
  try {
    await authorize(start || chunk || complete);
    const action = start ? 'social_upload_start' : chunk ? 'social_upload_chunk' :
      complete ? 'social_upload' : 'social_upload_status';
    if (!(await consumeSocialWrite(res, socialRateLimitStore, actorId, action))) return;
    if (start) {
      const body = await readJsonBody(req);
      const intent = validateSocialMediaIntent(body.mime, body.totalBytes);
      if (!intent.ok) { sendJson(res, intent.error === 'invalid_media_type' ? 415 : 413, { error: intent.error }); return; }
      sendJson(res, 201, await sessions.start(actorId, intent.mime, intent.bytes)); return;
    }
    if (status) { sendJson(res, 200, await sessions.status(id, actorId)); return; }
    if (cancel) { await sessions.cancel(id, actorId); sendEmpty(res, 204); return; }
    if (chunk) {
      const offset = decimal(url.searchParams.get('offset'));
      const length = decimal(req.headers['content-length']);
      if (req.headers['content-type'] !== 'application/octet-stream' || req.headers['transfer-encoding'] ||
          !Number.isSafeInteger(offset) || offset % SOCIAL_UPLOAD_CHUNK_BYTES !== 0 ||
          !Number.isSafeInteger(length) || length < 1 || length > SOCIAL_UPLOAD_CHUNK_BYTES) {
        sendJson(res, 400, { error: 'invalid_chunk' }); return;
      }
      const current = await sessions.status(id, actorId);
      if (offset > current.receivedBytes || offset >= current.totalBytes ||
          length !== Math.min(current.chunkBytes, current.totalBytes - offset)) {
        sendJson(res, 409, { error: 'offset_conflict' }); return;
      }
      const bytes = await readChunk(req, length);
      await authorize();
      sendJson(res, 200, await sessions.append(id, actorId, offset, bytes)); return;
    }
    // Synchronous completion is for isolated integration tests only; public
    // deployment needs a durable job/status contract and bounded workers.
    const media = await finalizeSocialUpload(sessions, socialPostStore, socialMedia!, actorId, id, authorize);
    sendJson(res, 200, { media });
  } catch (error) {
    if (error instanceof RequestError) { sendJson(res, error.status, { error: error.message }); return; }
    if (error instanceof UploadCapacityError) { sendJson(res, 429, { error: 'upload_capacity' }); return; }
    if (error instanceof UploadProtocolError) {
      const code = error.code;
      const statusCode = code === 'not_found' || code === 'expired' ? 404 :
        code === 'invalid_intent' || code === 'invalid_chunk' ? 400 : 409;
      sendJson(res, statusCode, { error: code }); return;
    }
    if (error instanceof UploadFinalizationError) {
      sendJson(res, error.code === 'not_eligible' ? 403 : error.code === 'result_gone' ? 410 : 409, { error: error.message }); return;
    }
    if (error instanceof SocialMediaIntakeError) { sendJson(res, error.code === 'media_rejected' ? 422 : 415, { error: error.code }); return; }
    if (error instanceof SocialMediaProcessingError) {
      sendJson(res, error.code === 'media_busy' ? 503 : error.code === 'media_processing_failed' ? 500 : 422, { error: error.code }); return;
    }
    if (error instanceof MediaScanUnavailableError) { sendJson(res, 503, { error: 'media_scan_unavailable' }); return; }
    if (error instanceof Error && error.message === 'social_media_storage_unavailable') {
      sendJson(res, 502, { error: 'media_storage_unavailable' }); return;
    }
    throw error;
  }
}
