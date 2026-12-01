/**
 * The fields of a Supabase AuthError that we look at. Read as a plain object, so this file
 * doesn't need to import supabase-js (only SupabaseService does).
 */
interface AuthErrorLike {
  code?: string;
  name?: string;
  status?: number;
}

const MESSAGES: Record<string, string> = {
  invalid_credentials: 'Wrong email or password.',
  user_already_exists: 'An account with this email already exists. Log in instead.',
  email_exists: 'An account with this email already exists. Log in instead.',
  weak_password: 'That password is too weak. Choose a longer one.',
  email_address_invalid: 'That email address is not valid.',
  over_request_rate_limit: 'Too many attempts. Wait a minute and try again.',
  over_email_send_rate_limit: 'Too many attempts. Wait a minute and try again.',
  signup_disabled: 'Sign-ups are closed at the moment.',
  email_not_confirmed: 'Please confirm your email address first.',
};

/** Turns a Supabase auth error into a message for the user. */
export function authErrorMessage(error: unknown, action: 'login' | 'signup'): string {
  const e = (error ?? {}) as AuthErrorLike;

  // No answer from the server at all (offline, blocked, Supabase down).
  if (e.name === 'AuthRetryableFetchError' || e.status === 0) {
    return "Can't reach the server. Check your connection.";
  }
  if (e.code && MESSAGES[e.code]) {
    return MESSAGES[e.code];
  }
  // During sign-up, "unexpected_failure" (HTTP 500, "Database error saving new user") means our
  // database trigger failed. We check the username before signing up, so the likely cause is
  // that someone took the same username in the meantime.
  if (action === 'signup' && e.code === 'unexpected_failure') {
    return 'Could not create the account. The username may have just been taken. Try another one.';
  }
  return 'Something went wrong. Please try again.';
}
