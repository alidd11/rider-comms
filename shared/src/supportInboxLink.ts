// The email link and app handoff identify only the destination. A rider's
// selected case, session and messages must never travel through a browser URL.
export const SUPPORT_INBOX_LANDING_PATH = '/account/support/';
export const SUPPORT_INBOX_APP_LINK = 'ridercomms://support-inbox';
export const SUPPORT_INBOX_NOTICE_SUBJECT = 'An update from Rider Comms support';

export function supportInboxNoticeText(approvedOrigin: string): string {
  return 'Sign in to Rider Comms to view your support case update:\n' + approvedOrigin + SUPPORT_INBOX_LANDING_PATH;
}
