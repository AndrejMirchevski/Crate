import { authErrorMessage } from './auth.errors';

describe('authErrorMessage', () => {
  it('maps known Supabase error codes to clear messages', () => {
    expect(authErrorMessage({ code: 'invalid_credentials' }, 'login')).toBe('Wrong email or password.');
    expect(authErrorMessage({ code: 'email_exists' }, 'signup')).toContain('already exists');
    expect(authErrorMessage({ code: 'weak_password' }, 'signup')).toContain('too weak');
    expect(authErrorMessage({ code: 'over_request_rate_limit' }, 'login')).toContain('Too many attempts');
  });

  it('treats no answer from the server as a connection problem', () => {
    expect(authErrorMessage({ name: 'AuthRetryableFetchError', status: 0 }, 'login')).toBe(
      "Can't reach the server. Check your connection.",
    );
  });

  it('explains a failed database trigger only for sign-up', () => {
    expect(authErrorMessage({ code: 'unexpected_failure' }, 'signup')).toContain('username');
    expect(authErrorMessage({ code: 'unexpected_failure' }, 'login')).toBe('Something went wrong. Please try again.');
  });

  it('falls back to a generic message', () => {
    expect(authErrorMessage({ code: 'something_new' }, 'login')).toBe('Something went wrong. Please try again.');
    expect(authErrorMessage(null, 'login')).toBe('Something went wrong. Please try again.');
  });
});
