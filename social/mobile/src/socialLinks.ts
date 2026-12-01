export type SocialDestination = { kind: 'profile' | 'post' | 'reel'; id: string };
export const SOCIAL_WEB_ORIGIN = 'https://social-web-preview-preview.up.railway.app';

export function socialLink(destination: SocialDestination, origin = SOCIAL_WEB_ORIGIN): string {
  return origin.replace(/\/$/, '') + '/#/' + destination.kind + '/' + encodeURIComponent(destination.id);
}

export function parseSocialLink(value: string): SocialDestination | null {
  try {
    const url = new URL(value);
    const path = url.protocol === 'rider-social-dev:' ? '/' + url.hostname + url.pathname : url.hash.slice(1);
    const match = /^\/(profile|post|reel)\/([A-Za-z0-9_-]{1,100})$/.exec(path);
    return match ? { kind: match[1] as SocialDestination['kind'], id: match[2] } : null;
  } catch {
    return null;
  }
}
