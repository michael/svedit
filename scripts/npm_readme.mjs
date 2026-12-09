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
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repository = 'https://github.com/michael/svedit';
const readme = path.resolve('README.md');
// Not listed in `files`, so it never ends up in the tarball
const saved = path.resolve('.README.package.md');

const command = process.argv[2];

if (command === 'use-full') {
	if (!fs.existsSync(saved)) fs.renameSync(readme, saved);
	fs.writeFileSync(readme, absolute_links(fs.readFileSync(path.join(root, 'README.md'), 'utf8')));
} else if (command === 'restore') {
	if (fs.existsSync(saved)) fs.renameSync(saved, readme);
} else {
	console.error('Usage: node scripts/npm_readme.mjs use-full|restore');
	process.exit(1);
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
