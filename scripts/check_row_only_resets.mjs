/**
 * Fails when the column resets of the gap markers' row quantities are wrong.
 *
 * A gap marker declares the quantities of both flows on the box it
 * positions, and the browser substitutes each one again on every layout
 * pass. In a column (`@container style(--row: 0)`) the row quantities are
 * read by nothing, so NodeGap and NodeGapMarkers each set the ones they
 * declare to `initial` there (docs/insertion-geometry.md, "Column flow").
 * A reset is only right while nothing in a column reads the name, and only
 * complete while every row-only name has one, so for each binding this
 * script checks that:
 *
 *   a. nothing that can apply to a marker or inside one, where the reset is
 *      inherited, reads a reset name in a column. Every rule of the
 *      library's styles counts unless it is inside the row query or its
 *      selector names a gap or an array's flow box. A declaration outside
 *      the column query counts unless a declaration of the same property,
 *      for the same selector, follows it inside the query in the same file.
 *   b. every internal name (`--_…`) a marker rule declares and nothing in a
 *      column reads is reset in the file that declares it, after the
 *      declaration, by a rule that matches the same markers at no lower
 *      specificity, without `!important`.
 *   c. a file resets only names it declares on a marker itself.
 *
 * Reads every style source of each binding's library: the components and
 * `styles/`. Before scanning, the script checks itself against fixtures.
 *
 *   node scripts/check_row_only_resets.mjs     (also part of `pnpm lint`)
 */
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alternatives, compare, parse_rules, specificity, split_top_level } from './css_expand.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const MARKER = /\.gap-(marker|edge|mid|empty)(?![\w-])/;
// A gap and an array's flow box hold no marker and sit inside none
const APART = /\.(node-gap|svedit-array-flow)(?![\w-])/;

const squash = (text) => text.replace(/\s+/g, ' ').trim();
const strip_nots = (selector) => selector.replace(/:not\([^()]*\)/g, '');
const classes_of = (selector) => [...selector.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
const reads = (value) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
const has_query = (entry, value) => entry.queries.some(([n, v]) => n === '--row' && v === value);
const column_only = (entry) => entry.queries.length === 1 && has_query(entry, '0');

/** A selector without its `:global(...)` parts. */
function without_global(selector) {
	let result = '';
	let depth = 0;
	for (let i = 0; i < selector.length; i++) {
		if (depth === 0 && selector.startsWith(':global(', i)) {
			depth = 1;
			i += ':global('.length - 1;
		} else if (depth > 0) {
			if (selector[i] === '(') depth++;
			else if (selector[i] === ')') depth--;
		} else result += selector[i];
	}
	return result;
}

/**
 * One entry per selector alternative of every rule in `sheets`
 * (`{ file, css, scoped }`), in source order.
 */
function entries_of(sheets) {
	const entries = [];
	let order = 0;
	for (const sheet of sheets) {
		for (const rule of parse_rules(sheet.css)) {
			order++;
			for (const item of split_top_level(rule.selector)) {
				// A scoped compound gets the component's class on top
				const own = squash(without_global(item));
				const scope = sheet.scoped && own ? 1 : 0;
				const [ids, classes, types] = specificity(item.trim());
				for (const alt of alternatives(item.trim(), [':global(', ':deep(', ':is(', ':where('])) {
					const selector = squash(alt);
					const subject =
						strip_nots(selector)
							.split(/[\s>+~]+/)
							.pop() ?? '';
					entries.push({
						file: sheet.file,
						order,
						selector,
						spec: [ids, classes + scope, types],
						declarations: rule.declarations,
						queries: rule.queries ?? [],
						apart: !MARKER.test(selector) && APART.test(strip_nots(selector)),
						on_marker: !selector.includes('::') && MARKER.test(subject)
					});
				}
			}
		}
	}
	return entries;
}

/** The problems with the resets in `sheets`, as messages. */
export function reset_problems(sheets) {
	const entries = entries_of(sheets);
	const problems = [];
	const is_reset = (entry, [name, value]) =>
		entry.on_marker && has_query(entry, '0') && name.startsWith('--') && value === 'initial';

	// Whether a declaration of the same property replaces this one in a column
	const replaced_in_column = (entry, property) =>
		entries.some(
			(other) =>
				other.file === entry.file &&
				other.order > entry.order &&
				column_only(other) &&
				other.selector === entry.selector &&
				compare(other.spec, entry.spec) >= 0 &&
				other.declarations.some(([name]) => name === property)
		);

	// What a marker in a column reads: from its properties, through its custom properties
	const read_by = new Map();
	const edges = new Map();
	for (const entry of entries) {
		if (entry.apart || has_query(entry, '1')) continue;
		for (const declaration of entry.declarations) {
			const [name, value] = declaration;
			if (is_reset(entry, declaration)) continue;
			if (name.startsWith('--')) {
				if (!edges.has(name)) edges.set(name, new Set());
				for (const read of reads(value)) edges.get(name).add(read);
			} else if (has_query(entry, '0') || !replaced_in_column(entry, name)) {
				for (const read of reads(value)) {
					if (!read_by.has(read)) read_by.set(read, `${name} of ${entry.selector}`);
				}
			}
		}
	}
	const queue = [...read_by.keys()];
	while (queue.length > 0) {
		const name = queue.pop();
		for (const read of edges.get(name) ?? []) {
			if (read_by.has(read)) continue;
			read_by.set(read, `${name}, which ${read_by.get(name)} reads`);
			queue.push(read);
		}
	}

	const resets = entries.flatMap((entry) =>
		entry.declarations
			.filter((declaration) => is_reset(entry, declaration))
			.map(([name, , important]) => ({ name, important, entry }))
	);
	const declared = entries
		.filter((entry) => entry.on_marker && !has_query(entry, '1'))
		.flatMap((entry) =>
			entry.declarations
				.filter(([name, value]) => name.startsWith('--_') && value !== 'initial')
				.map(([name]) => ({ name, entry }))
		);

	for (const { name, important, entry } of resets) {
		const where = `${entry.file}: the reset of ${name}`;
		if (read_by.has(name)) problems.push(`${where} breaks ${read_by.get(name)} in a column`);
		if (important) problems.push(`${where} must not need !important`);
		if (!column_only(entry)) problems.push(`${where} must be inside style(--row: 0) alone`);
		if (!declared.some((d) => d.name === name && d.entry.file === entry.file)) {
			problems.push(`${where}: the file does not declare it on a marker`);
		}
	}
	for (const { name, entry } of declared) {
		if (read_by.has(name)) continue;
		const wanted = classes_of(strip_nots(entry.selector));
		const covered = resets.some(
			(reset) =>
				reset.name === name &&
				reset.entry.file === entry.file &&
				reset.entry.order > entry.order &&
				!reset.entry.selector.includes(':not(') &&
				classes_of(reset.entry.selector).every((name) => wanted.includes(name)) &&
				compare(reset.entry.spec, entry.spec) >= 0
		);
		if (!covered) {
			problems.push(
				`${entry.file}: ${name} of ${entry.selector} is read only in a row and has no reset after it that matches the same markers at its specificity`
			);
		}
	}
	return [...new Set(problems)];
}

function self_check() {
	const shared = `
		:where(.node-gap.positioned, .gap-marker) { --_a: anchor(top); --_d: anchor(left); }
		:where(.gap-marker.gap-mid) { top: min(var(--_a), var(--_d)); }`;
	const column = (reset) => `
		@container style(--row: 0) {
			${reset}
			:where(.gap-marker.gap-mid) { top: var(--_a); }
		}`;
	const sheet = (css) => [{ file: 'fixture', css, scoped: false }];
	const must_pass = [
		shared + column(':where(.gap-marker) { --_d: initial; }'),
		// The same name read by a gap, which the reset does not reach
		shared +
			'.node-gap .line { width: var(--_d); }' +
			column(':where(.gap-marker) { --_d: initial; }'),
		// A name the marker's own rule declares at a higher specificity
		shared +
			'.gap-marker.last { --_w: var(--_d); }' +
			column(':where(.gap-marker) { --_d: initial; } .gap-marker.last { --_w: initial; }')
	];
	const must_fail = [
		// A row-only name without a reset
		shared + column(''),
		// A reset of a name a column inset reads
		shared + column(':where(.gap-marker) { --_d: initial; --_a: initial; }'),
		// A name read through another custom property
		shared.replace('anchor(top)', 'var(--_d)') + column(':where(.gap-marker) { --_d: initial; }'),
		// A child of the marker that reads a reset name, which it inherits
		shared + '.line { width: var(--_d); }' + column(':where(.gap-marker) { --_d: initial; }'),
		// A row inset the column query does not replace
		shared + '.gap-marker { left: var(--_d); }' + column(':where(.gap-marker) { --_d: initial; }'),
		// A reset below the specificity of the declaration
		shared +
			'.gap-marker.last { --_w: var(--_d); }' +
			column(':where(.gap-marker) { --_d: initial; --_w: initial; }'),
		// A reset before the declaration
		column(':where(.gap-marker) { --_d: initial; }') + shared,
		// A reset that needs !important
		shared + column(':where(.gap-marker) { --_d: initial !important; }'),
		// A reset of a name the file does not declare
		shared + column(':where(.gap-marker) { --_d: initial; --_other: initial; }')
	];
	const failures = [];
	for (const css of must_pass) {
		const problems = reset_problems(sheet(css));
		if (problems.length > 0) failures.push(`false hit (${problems[0]}): ${squash(css)}`);
	}
	for (const css of must_fail) {
		if (reset_problems(sheet(css)).length === 0) failures.push(`missed: ${squash(css)}`);
	}
	if (failures.length > 0) {
		console.error('check_row_only_resets self-check failed:\n  ' + failures.join('\n  '));
		process.exit(1);
	}
}

/** Every style source of a binding's library: its components and `styles/`. */
function sheets_of(pkg) {
	const lib = join(root, 'packages', pkg, 'src', 'lib');
	const paths = [
		...readdirSync(lib).map((name) => join(lib, name)),
		...readdirSync(join(lib, 'styles')).map((name) => join(lib, 'styles', name))
	].filter((path) => /\.(css|svelte|vue)$/.test(path));
	return paths.sort().map((path) => {
		const source = readFileSync(path, 'utf8');
		const css = path.endsWith('.css')
			? source
			: [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
		return { file: relative(root, path), css, scoped: path.endsWith('.svelte') };
	});
}

function main() {
	self_check();
	const problems = [];
	let count = 0;
	for (const pkg of ['svelte', 'react', 'vue']) {
		const sheets = sheets_of(pkg);
		problems.push(...reset_problems(sheets));
		count += entries_of(sheets).reduce(
			(sum, entry) =>
				sum +
				entry.declarations.filter(
					([name, value]) => entry.on_marker && has_query(entry, '0') && value === 'initial' && name
				).length,
			0
		);
	}
	if (problems.length > 0) {
		console.error(
			`Row-only custom properties and their column resets:\n  ${problems.join('\n  ')}`
		);
		process.exit(1);
	}
	if (count === 0) {
		console.error('check_row_only_resets found no reset at all: its selectors no longer match.');
		process.exit(1);
	}
	console.log(`Row-only custom properties are reset in a column (${count} resets).`);
}

// Node resolves symlinks in import.meta.url but not in argv[1], so compare
// real paths, or a run through a symlinked path would skip the lint silently
const is_main =
	process.argv[1] !== undefined &&
	realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (is_main) main();
