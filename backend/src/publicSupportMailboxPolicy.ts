export const PUBLIC_MAILBOX_TEMPLATES = Object.freeze({
  received: 'Thank you for contacting BTS Labs. Our support team has received your enquiry and is reviewing it.',
  signin: 'For account-specific help, please sign in to Rider Comms and use its support channel. We cannot confirm or discuss account details by public enquiry email.',
  information: 'Thank you for your enquiry. Please refer to the relevant app information and support pages on https://btslabs.co.uk/.',
  acknowledgement: 'Thank you for sharing your feedback with BTS Labs. We appreciate you taking the time to contact us.',
} as const);
export type PublicMailboxTemplate = keyof typeof PUBLIC_MAILBOX_TEMPLATES;
export type PublicMailboxOutcome = 'accepted'|'refused'|'unknown';
export type PublicMailboxMail = Readonly<{ kind: 'verify'; caseId: string; recipient: string; proof: string; attempt: string } |
  { kind: 'reply'; caseId: string; recipient: string; template: PublicMailboxTemplate; attempt: string }>;
export type PublicMailboxTransport = (mail: PublicMailboxMail) => Promise<PublicMailboxOutcome>;
