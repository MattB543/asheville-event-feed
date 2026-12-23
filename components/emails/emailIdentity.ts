/**
 * The address this browser has confirmed, with its private token, so another alert from here needs
 * no second confirmation email and /emails/manage opens without the link from one.
 */

const KEY = 'emailAlerts';

export interface EmailIdentity {
  email: string;
  token: string;
}

export function readIdentity(): EmailIdentity | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<EmailIdentity> | null;
    return saved && typeof saved.email === 'string' && typeof saved.token === 'string'
      ? { email: saved.email, token: saved.token }
      : null;
  } catch {
    return null; // Storage is blocked, or holds something else
  }
}

export function saveIdentity(identity: EmailIdentity | null): void {
  try {
    if (identity) localStorage.setItem(KEY, JSON.stringify(identity));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: the next alert just needs confirming again
  }
}
