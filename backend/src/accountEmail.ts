const SUPPORT_URL = 'https://btslabs.co.uk/support/';

function escapeMarkup(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!);
}

const COPY = {
  verify: {
    subject: 'Verify your Rider Comms email',
    heading: 'Confirm your email address',
    intro: 'Verify your email address to finish setting up your Rider Comms account.',
    action: 'Verify email address',
    label: 'Verification code',
    expiry: '24 hours',
    ignore: 'If you didn’t create a Rider Comms account, you can ignore this email.',
  },
  reset: {
    subject: 'Reset your Rider Comms password',
    heading: 'Reset your password',
    intro: 'We received a request to reset your Rider Comms password.',
    action: 'Choose a new password',
    label: 'Password reset code',
    expiry: 'one hour',
    ignore: 'If you didn’t request a reset, you can ignore this email. Your password won’t change.',
  },
} as const;

/** Authenticated delivery and existing link routing are owned by email.ts. */
export function accountEmail(kind: keyof typeof COPY, url: string, token?: string) {
  const copy = COPY[kind];
  const expiry = token ? `This link and code expire in ${copy.expiry}.` : `This link expires in ${copy.expiry}.`;
  const text = [
    'Rider Comms', '', copy.heading, '', copy.intro, '', `${copy.action}: ${url}`,
    ...(token ? ['', `Or enter this code in the app. ${copy.label}: ${token}`] : []), '',
    expiry, copy.ignore, '', `Rider Comms by BTS Labs Ltd | Support: ${SUPPORT_URL}`,
  ].join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${copy.subject}</title></head>
<body style="margin:0;background:#eef3f5;color:#10212a;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all" aria-hidden="true">${copy.intro}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #d6e1e6;border-radius:16px">
<tr><td style="padding:24px 24px 16px;border-top:4px solid #008096;border-radius:16px 16px 0 0;font-weight:700;font-size:19px">Rider Comms</td></tr>
<tr><td style="padding:0 24px 24px;font-size:16px;line-height:1.5">
<h1 style="margin:0 0 12px;font-size:28px;line-height:1.2">${copy.heading}</h1>
<p style="margin:0 0 20px">${copy.intro}</p>
<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#123646" style="border-radius:8px">
<a href="${escapeMarkup(url)}" style="display:inline-block;padding:12px 18px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:700">${copy.action}</a>
</td></tr></table>
${token ? `<p style="margin:24px 0 8px">Or enter this code in the app:</p>
<div style="padding:12px 14px;background:#edf6f8;color:#10212a;border:1px solid #ccdee5;border-radius:8px">
<div style="font-size:13px;font-weight:700">${copy.label}</div>
<strong style="display:block;margin-top:5px;overflow-wrap:anywhere;word-break:break-all;font-family:Consolas,monospace;font-size:16px">${escapeMarkup(token)}</strong></div>` : ''}
<p style="margin:15px 0 0;color:#354c59;font-size:14px">${expiry} ${copy.ignore}</p>
</td></tr>
<tr><td style="border-top:1px solid #d6e1e6;padding:16px 24px;color:#354c59;font-size:14px;line-height:1.5">Rider Comms by BTS Labs Ltd<br><a href="${SUPPORT_URL}" style="color:#07566d;text-decoration:underline">Get support at btslabs.co.uk</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject: copy.subject, text, html };
}

/** A security receipt, not another way to access the account. */
export function passwordChangedEmail() {
  const subject = 'Your Rider Comms password was changed';
  const heading = 'Your password was changed';
  const details = 'The password for your Rider Comms account has been changed. For your security, we signed out your devices.';
  const recovery = 'If you made this change, there’s nothing else to do. If you didn’t, open Rider Comms to reset your password and contact BTS Labs support.';
  const text = [
    'Rider Comms', '', heading, '', details, '', recovery, '',
    `Rider Comms by BTS Labs Ltd | Support: ${SUPPORT_URL}`,
  ].join('\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${subject}</title></head>
<body style="margin:0;background:#eef3f5;color:#10212a;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef3f5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #d6e1e6;border-radius:16px">
<tr><td style="padding:24px 24px 16px;border-top:4px solid #008096;border-radius:16px 16px 0 0;font-weight:700;font-size:19px">Rider Comms</td></tr>
<tr><td style="padding:0 24px 24px;font-size:16px;line-height:1.5">
<h1 style="margin:0 0 12px;font-size:28px;line-height:1.2">${heading}</h1>
<p style="margin:0 0 16px">${details}</p>
<p style="margin:0">${recovery}</p>
</td></tr>
<tr><td style="border-top:1px solid #d6e1e6;padding:16px 24px;color:#354c59;font-size:14px;line-height:1.5">Rider Comms by BTS Labs Ltd<br><a href="${SUPPORT_URL}" style="color:#07566d;text-decoration:underline">Get support at btslabs.co.uk</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
