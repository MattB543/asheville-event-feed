import * as os from 'node:os';
import * as path from 'node:path';
import type { BrowserContext } from 'patchright';
import { FB_CONFIG } from '../config/env';
import { buildFacebookCookies } from './facebook-stealth';

// The interactive login and the scheduled task run as the same OS user.
// Keep this separate from both personal Chrome and the old temporary profile.
export const facebookProfileDir = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), '.local', 'share'),
  'AVL GO',
  'facebook-profile'
);

export function scraperProfileDir() {
  return FB_CONFIG.useBrowserProfile
    ? facebookProfileDir
    : path.join(os.tmpdir(), 'fb-scraper-profile');
}

export async function prepareFacebookSession(context: BrowserContext) {
  // Never overwrite a browser-managed session with the legacy .env cookies.
  if (FB_CONFIG.useBrowserProfile) return;
  const { c_user, xs, fr, datr, sb } = FB_CONFIG.cookies;
  if (!c_user || !xs || !fr || !datr || !sb) {
    throw new Error('Facebook cookies missing. Check FB_USE_BROWSER_PROFILE and Facebook login.');
  }
  await context.addCookies(buildFacebookCookies({ c_user, xs, fr, datr, sb }));
}

export class FacebookAuthError extends Error {
  constructor(reason: string) {
    const action = FB_CONFIG.useBrowserProfile
      ? 'Sign in with npm run facebook:login, then retry with npm run scrape:facebook.'
      : 'Refresh the local Facebook session or enable FB_USE_BROWSER_PROFILE.';
    super(`Facebook auth failed: ${reason}. ${action}`);
    this.name = 'FacebookAuthError';
  }
}
