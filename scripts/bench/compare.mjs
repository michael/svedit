/**
 * Compares two commits: pnpm bench:compare <target> [<reference>]
 * (reference defaults to main). Other options as for scripts/bench/run.mjs.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [target, ...rest] = process.argv.slice(2);
if (!target || target.startsWith('--')) {
	console.error('Usage: pnpm bench:compare <target> [<reference>] [options]');
	process.exit(1);
}
const reference = rest[0] && !rest[0].startsWith('--') ? ['--reference', rest.shift()] : [];
const result = spawnSync(
	'node',
	[fileURLToPath(new URL('run.mjs', import.meta.url)), '--target', target, ...reference, ...rest],
	{ stdio: 'inherit' }
);
process.exit(result.status ?? 1);
