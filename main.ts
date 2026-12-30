// Sandbox entrypoint for predicted-forex-week-01 (Node 22, stdlib only).
// Copies the bind receipt PREDICTED.json from the repository root (/bot)
// to /output/PREDICTED.json. Live trading runs outside the sandbox in
// node/bot.mjs; this sandbox has no network and takes no secrets.
// Bracket FX Split Target: split long EUR-USD and short USD-JPY at
// gross 10x each, one +6% target a day, banked in cash.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(OUTPUT_DIR, { recursive: true });
try {
  copyFileSync(join(BOT_DIR, 'PREDICTED.json'), join(OUTPUT_DIR, 'PREDICTED.json'));
} catch (err) {
  console.error(`PREDICTED.json could not be copied from ${BOT_DIR}: ${(err as Error).message}`);
  process.exit(1);
}
