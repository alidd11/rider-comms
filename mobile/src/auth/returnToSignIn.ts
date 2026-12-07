const RETURN_TO_SIGN_IN = 'ridercomms://signin';

/** A link is only a hint to check the current session, never proof it expired. */
export function createSignInReturnCheck(checkSession: () => Promise<unknown>): (url: string) => Promise<void> {
  let checking = false;
  return async (url) => {
    if (url !== RETURN_TO_SIGN_IN || checking) return;
    checking = true;
    try {
      await checkSession();
    } catch {
      // The authenticated client's own 401 handler expires the session. A
      // temporary network error must not sign an offline rider out.
    } finally {
      checking = false;
    }
  };
}
