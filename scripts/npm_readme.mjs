/**
 * Ships the full root README in every published package, so npm and sites
 * that read the package (such as npmx.dev) show the complete documentation.
 *
 * Run from a package directory; each package's prepack and postpack call it:
 *
 *   node ../../scripts/npm_readme.mjs use-full   (prepack)
 *   node ../../scripts/npm_readme.mjs restore    (postpack)
 *
 * `use-full` moves the package's own short README aside and writes the root
 * README in its place, with relative links rewritten to GitHub URLs (they
 * would not resolve on npm). `restore` puts the short README back. A
 * `use-full` after an interrupted pack keeps the saved short README.
 *
 *   node scripts/npm_readme.mjs restore-all      (before publishing)
 *
 * `restore-all` restores every package whose pack was interrupted, which
 * left the full README in the working tree; `pnpm publish` would otherwise
 * refuse the unclean tree. `publish:all` and `publish:check` run it first.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repository = 'https://github.com/michael/svedit';
// Not listed in `files`, so it never ends up in the tarball
const saved_name = '.README.package.md';

const command = process.argv[2];

if (command === 'use-full') {
	const readme = path.resolve('README.md');
	const saved = path.resolve(saved_name);
	if (!fs.existsSync(saved)) fs.renameSync(readme, saved);
	fs.writeFileSync(readme, absolute_links(fs.readFileSync(path.join(root, 'README.md'), 'utf8')));
} else if (command === 'restore') {
	restore(process.cwd());
} else if (command === 'restore-all') {
	for (const name of fs.readdirSync(path.join(root, 'packages'))) {
		const dir = path.join(root, 'packages', name);
		if (restore(dir)) console.log(`Restored the short README of packages/${name}`);
	}
} else {
	console.error('Usage: node scripts/npm_readme.mjs use-full|restore|restore-all');
	process.exit(1);
}

/** Puts a package's short README back. Returns whether there was one to restore. */
function restore(dir) {
	const saved = path.join(dir, saved_name);
	if (!fs.existsSync(saved)) return false;
	fs.renameSync(saved, path.join(dir, 'README.md'));
	return true;
}

/** Rewrites relative Markdown links outside fenced code blocks to GitHub URLs. */
function absolute_links(markdown) {
	let in_code = false;
	return markdown
		.split('\n')
		.map((line) => {
			if (/^\s*(```|~~~)/.test(line)) in_code = !in_code;
			if (in_code) return line;
			return line.replace(/\]\(([^)\s]+)\)/g, (match, target) => {
				if (/^([a-z][a-z0-9+.-]*:|#)/i.test(target)) return match;
				const clean = target.replace(/^\.\//, '');
				// GitHub redirects /blob/ to /tree/ for directories
				return `](${repository}/blob/main/${clean})`;
			});
		})
		.join('\n');
}
