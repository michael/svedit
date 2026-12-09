/**
 * Sets one version on the workspace root and every package, so the
 * packages are always released in lockstep (the bindings depend on the
 * exact core version, see `workspace:*`).
 *
 *   pnpm version:set 0.16.0
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const version = process.argv[2];

if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
	console.error('Usage: pnpm version:set <major.minor.patch[-prerelease]>');
	process.exit(1);
}

const manifests = [
	path.join(root, 'package.json'),
	...fs
		.readdirSync(path.join(root, 'packages'))
		.map((name) => path.join(root, 'packages', name, 'package.json'))
		.filter((file) => fs.existsSync(file))
];

for (const file of manifests) {
	const source = fs.readFileSync(file, 'utf8');
	// Replace only the top-level version field, keeping the file's formatting
	const updated = source.replace(/^(\t"version": )"[^"]*"/m, `$1"${version}"`);
	if (updated === source && !source.includes(`\t"version": "${version}"`)) {
		console.error(`No top-level version field found in ${path.relative(root, file)}`);
		process.exit(1);
	}
	fs.writeFileSync(file, updated);
	console.log(`${path.relative(root, file)}: ${version}`);
}
