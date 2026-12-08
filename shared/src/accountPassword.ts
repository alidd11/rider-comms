/** Rules for a new or replacement password, not for signing in with an existing one. */
export const NEW_ACCOUNT_PASSWORD_MIN_LENGTH = 8;
/** Preserve the existing input and hashing work limit (UTF-16 code units). */
export const ACCOUNT_PASSWORD_MAX_LENGTH = 128;
export const NEW_ACCOUNT_PASSWORD_MESSAGE = `Use a password between ${NEW_ACCOUNT_PASSWORD_MIN_LENGTH} and ${ACCOUNT_PASSWORD_MAX_LENGTH} characters, including at least one special character (for example, ! or #).`;

export function isNewAccountPassword(password: unknown): password is string {
  return typeof password === 'string' && password.length <= ACCOUNT_PASSWORD_MAX_LENGTH
    && [...password].length >= NEW_ACCOUNT_PASSWORD_MIN_LENGTH && /[\p{P}\p{S}]/u.test(password);
}
