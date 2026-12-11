/**
 * Fails when a library style source has a comment inside a CSS declaration
 * value, between the declaration's `:` and its `;`.
 *
 * Svelte's CSS parser reads a declaration value up to its `;` without
 * skipping comments, so an apostrophe or a `;` inside a comment between the
 * arguments of a `min()` derails it. This repository's Svelte tolerates that;
 * an app compiling the library's components with its own, older Svelte
 * fails. A comment goes above the declaration, never inside its value.
 *
 * Scans the <style> blocks of every .svelte and .vue file and every .css file
 * under packages/<package>/src/lib. The React copies are plain CSS, but they
 * follow the same rule so the three bindings stay alike.
 *
 * Before scanning, the script checks itself against fixtures: a comment
 * inside a `min()` or `calc()` value must be found, a comment above the
 * declaration must not.
 *
 *   node scripts/check_css_value_comments.mjs     (also part of `pnpm lint`)
 */
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * Returns every comment inside a declaration value of a stylesheet, as
 * `{ line, property }`. `first_line` is the line the stylesheet starts on in
 * its file.
 */
export function comments_in_values(css, first_line = 1) {
	const found = [];
	const line_of = (index) => first_line + css.slice(0, index).split('\n').length - 1;
	let depth = 0;
	let start = 0;
	// Start offsets of the comments in the current statement.
	let comments = [];
	const statement_end = (end, terminator) => {
		const text = css.slice(start, end);
		const statement_start = start;
		const statement_comments = comments;
		start = end + 1;
		comments = [];
		// Selectors and at-rule preludes end in `{`; they hold no declaration.
		if (terminator === '{') return;
		// Comments before the property name are fine; skip them.
		const leading = /^(\s|\/\*[\s\S]*?\*\/)*/.exec(text)[0].length;
		const match = /^(--[\w-]+|-?[a-zA-Z][\w-]*)\s*:/.exec(text.slice(leading));
		if (!match) return;
		const colon = statement_start + leading + match[0].length - 1;
		for (const index of statement_comments) {
			if (index > colon) found.push({ line: line_of(index), property: match[1] });
		}
	};
	for (let i = 0; i < css.length; i++) {
		const c = css[i];
		if (c === '/' && css[i + 1] === '*') {
			comments.push(i);
			const close = css.indexOf('*/', i + 2);
			if (close === -1) break;
			i = close + 1;
		} else if (c === "'" || c === '"') {
			const close = css.indexOf(c, i + 1);
			if (close === -1) break;
			i = close;
		} else if (c === '(') depth++;
		else if (c === ')') depth--;
		else if (depth === 0 && (c === ';' || c === '{' || c === '}')) statement_end(i, c);
	}
	// A last declaration may end without `;` or `}`.
	statement_end(css.length, ';');
	return found;
}

/** Returns the stylesheets in a file as `{ css, first_line }`. */
function stylesheets(file) {
	const source = readFileSync(file, 'utf8');
	if (file.endsWith('.css')) return [{ css: source, first_line: 1 }];
	const sheets = [];
	for (const match of source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
		const opening_end = match.index + match[0].indexOf('>') + 1;
		const first_line = source.slice(0, opening_end).split('\n').length;
		sheets.push({ css: match[1], first_line });
	}
	return sheets;
}

function style_sources(dir) {
	const files = [];
	for (const name of readdirSync(dir)) {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) files.push(...style_sources(path));
		else if (/\.(svelte|vue|css)$/.test(name)) files.push(path);
	}
	return files;
}

function self_check() {
	const must_find = [
		'.a { left: min(var(--x), /* clamp */ 10px); }',
		".a { top: calc(1px + /* it's fine */ 2px); }",
		'.a { &:hover { width: 1px /* trailing */; } }',
		'.a { --token: 1px /* note */; }'
	];
	const must_pass = [
		'.a {\n\t/* clamp */\n\tleft: min(var(--x), 10px);\n}',
		'/* a */ .a:not(.b) /* b */ { top: 0; /* after */ }',
		".a { content: '/* not a comment */'; }",
		'@media (width > 1px) { .a { width: 1px; } }'
	];
	const failures = [];
	for (const css of must_find) {
		if (comments_in_values(css).length !== 1) failures.push(`missed: ${css}`);
	}
	for (const css of must_pass) {
		if (comments_in_values(css).length !== 0) failures.push(`false hit: ${css}`);
	}
	if (failures.length > 0) {
		console.error('check_css_value_comments self-check failed:\n  ' + failures.join('\n  '));
		process.exit(1);
	}
}

function main() {
	self_check();
	const packages_dir = join(root, 'packages');
	const hits = [];
	for (const pkg of readdirSync(packages_dir)) {
		const lib = join(packages_dir, pkg, 'src', 'lib');
		let is_dir = false;
		try {
			is_dir = statSync(lib).isDirectory();
		} catch {
			is_dir = false;
		}
		if (!is_dir) continue;
		for (const file of style_sources(lib)) {
			for (const { css, first_line } of stylesheets(file)) {
				for (const { line, property } of comments_in_values(css, first_line)) {
					hits.push(`${relative(root, file)}:${line}: ${property}`);
				}
			}
		}
	}
	if (hits.length > 0) {
		console.error(
			`Comments inside CSS declaration values (move them above the declaration):\n  ${hits.join('\n  ')}`
		);
		process.exit(1);
	}
	console.log('No comments inside CSS declaration values.');
}

// Node resolves symlinks in import.meta.url but not in argv[1], so compare
// real paths, or a run through a symlinked path would skip the lint silently
const is_main =
	process.argv[1] !== undefined &&
	realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (is_main) main();
