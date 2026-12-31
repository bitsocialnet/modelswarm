import type { AccountProblem } from '../../lib/account-session';

/** What went wrong and what to do about it. `host` is the account service, and `retryAt` when it said to try again. */
export function problemText(problem: AccountProblem, host: string, retryAt?: number): string {
  switch (problem) {
    case 'invalid_email':
      return 'Enter a complete email address.';
    case 'invalid_password':
      return 'Use a password of at least 8 characters.';
    case 'invalid_key':
      return 'That is not a private key. Paste the whole key, 43 or 44 characters, with nothing around it.';
    case 'invalid_service':
      return `${host} is not a Bitsocial account service.`;
    case 'invalid_login':
      return 'That email and password do not match an account here.';
    case 'invalid_code':
    case 'invalid_mfa':
    case 'mfa_required':
      return 'That code is wrong or has expired.';
    case 'no_account':
      return `${host} has no account with that email.`;
    case 'email_taken':
      return 'That email already has an account. Log in instead.';
    case 'key_taken':
      return 'The key in this browser already has an account. Log in with its email instead.';
    case 'email_unverified':
      return 'This account still waits for the code from its email. Enter it in the browser you signed up with.';
    case 'account_disabled':
      return `${host} has disabled this account. Your key still works without it.`;
    case 'antispam_failed':
      return 'The check against bots did not pass. Try again, or sign up on modelswarm.org and log in here afterwards.';
    case 'unsupported_antispam':
      return `${host} asks for a sign-up check that ModelSwarm does not support.`;
    case 'connection_restricted':
      return 'New accounts cannot be created over a VPN, proxy, iCloud Private Relay or datacenter connection. Turn it off and try again; after that you can log in from any connection.';
    case 'connection_check_unavailable':
      return 'The connection check is not available right now. Try again in a few minutes.';
    case 'address_limit': {
      // A midnight in UTC, so the local day after the word "after" is never too early.
      const when = retryAt ? `after ${new Date(retryAt * 1000).toLocaleDateString(undefined, { dateStyle: 'long' })}` : 'later';
      return `This connection has reached its limit of new accounts. Log in to an account you have, or try again ${when}.`;
    }
    case 'rate_limited':
      return 'Too many attempts. Wait a few minutes, then try again.';
    case 'unlock_failed':
      return `${host} returned a key that your password does not open. Use a saved copy of your key instead.`;
    case 'key_changed':
      return 'The key in this browser changed meanwhile. Close this and start again.';
    case 'not_saved':
      return 'This browser does not let the site save your key. Allow storage for this site, then try again.';
    case 'insecure_page':
      return 'Accounts need a secure page. Open this site with https://.';
    case 'shared_page':
      return 'Other sites on this gateway could read your key. Open modelswarm.org instead.';
    default:
      return `${host} did not answer as expected. Check your connection, then try again.`;
  }
}
