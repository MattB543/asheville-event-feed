import 'dotenv/config';
import { clearExpiredPayloads } from '../lib/matching/retention';

function parseDaysArg(argv: string[]): number {
  const idx = argv.findIndex((arg) => arg === '--days');
  if (idx < 0 || idx + 1 >= argv.length) return 30;
  const parsed = Number(argv[idx + 1]);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error('Invalid --days value. Must be a positive number.');
  }
  return Math.floor(parsed);
}

async function main() {
  const days = parseDaysArg(process.argv.slice(2));
  console.log('[Matching Cleanup] Cleared payloads', await clearExpiredPayloads(days));
  process.exit(0);
}

main().catch((error) => {
  console.error('[Matching Cleanup] Fatal error:', error instanceof Error ? error.message : error);
  process.exit(1);
});
