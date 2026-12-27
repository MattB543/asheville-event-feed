import { execFileSync } from 'node:child_process';
import { describe, it } from 'vitest';

// The chat checks are standalone scripts (they also have a paid --live mode), so the suite runs
// their offline mode as is rather than keeping a second copy of them here
const runOffline = (script: string) =>
  execFileSync(process.execPath, ['--import', 'tsx', script], { stdio: 'pipe', timeout: 60_000 });

describe('AI chat offline checks', () => {
  it('events chat', { timeout: 60_000 }, () => {
    runOffline('scripts/test-chat.ts');
  });

  it('camps chat', { timeout: 60_000 }, () => {
    runOffline('scripts/test-camps-chat.ts');
  });
});
