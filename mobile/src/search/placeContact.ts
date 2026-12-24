// Accept only provider-supplied dialable numbers and ordinary business URLs.
export function placePhone(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const phone = value.trim();
  if (!/^\+?[0-9 ().-]{3,32}$/.test(phone)) return;
  const number = phone.replace(/[ ().-]/g, '');
  return /^\+?[0-9]{3,15}$/.test(number) ? phone : undefined;
}

export function placeWebsite(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return;
  const website = value.trim();
  if (!/^https?:\/\//i.test(website) || /[\s\\]/.test(website) || [...website].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return;
  const host = website.match(/^https?:\/\/([a-z0-9.-]+)(?::[0-9]{1,5})?(?=[/?#]|$)/i)?.[1];
  if (!host || !host.includes('.') || host.startsWith('.') || host.endsWith('.')) return;
  try {
    const url = new URL(website);
    return url.hostname.includes('.') && !url.username && !url.password ? website : undefined;
  } catch {
    return undefined;
  }
}

export function placeContact(place: { phone?: unknown; website?: unknown }) {
  const phone = placePhone(place.phone);
  const website = placeWebsite(place.website);
  return { ...(phone ? { phone } : {}), ...(website ? { website } : {}) };
}
