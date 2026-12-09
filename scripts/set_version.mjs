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

// Check every manifest before writing any, so a failure never leaves the
// packages on different versions
const updates = manifests.map((file) => {
	const source = fs.readFileSync(file, 'utf8');
	// Replace only the top-level version field, keeping the file's formatting
	const pattern = /^(\t"version": )"[^"]*"/m;
	if (!pattern.test(source)) {
		console.error(`No top-level version field found in ${path.relative(root, file)}`);
		process.exit(1);
	}
	return { file, updated: source.replace(pattern, `$1"${version}"`) };
});

for (const { file, updated } of updates) {
	fs.writeFileSync(file, updated);
	console.log(`${path.relative(root, file)}: ${version}`);
}
