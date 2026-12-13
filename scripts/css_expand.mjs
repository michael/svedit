/**
 * Expands var() references in component styles the way the browser
 * substitutes them, and counts the anchor() and anchor-size() calls (and
 * the other math functions) in the result.
 *
 * A custom property is not evaluated where it is declared: its token stream
 * is substituted, as text, into every declaration that reads it, and the
 * browser walks the substituted expression on every layout pass. Nesting
 * intermediates through custom properties therefore multiplies: a row
 * marker's `left` once expanded to 154,000 characters and 2,800 anchor()
 * calls. Run this on a rule before trusting a rewrite of the gap CSS; a few
 * thousand characters per inset is the bar.
 *
 * Usage:
 *   node scripts/css_expand.mjs FILE... [START END] CLASS... -- PROPERTY... [options]
 *
 * Each FILE is a .svelte, .vue or .css file. With START and END (one FILE
 * only) only those lines are read (as raw CSS); without them every <style>
 * block of a .svelte or .vue file, or the whole .css file. Several files
 * are read in the order given, as one style sheet, for an element whose
 * rules several components declare (a gap marker's insets come from
 * NodeGap, its --_near and --_far from NodeGapMarkers). Every rule whose selector names only
 * classes from CLASS (and whose :not(.x) names none of them) contributes its
 * declarations; the cascade is by !important, then specificity, then order.
 * Each PROPERTY is then expanded from that environment.
 *
 * Options:
 *   --max N             exit 1 when an expansion is longer than N characters,
 *                       or when no matching rule declares a property (so a
 *                       selector the script cannot match never passes)
 *   --define NAME=VALUE give a custom property a value, e.g. one the element
 *                       inherits from an ancestor (repeatable; rules win)
 *   --json              print one JSON object per property instead of a line
 *   --wrap              put each substitution in parentheses, as the earlier
 *                       css-expand.py did (about 15% longer than the browser's
 *                       own substitution; use it to compare with old numbers)
 *
 * Example (a row mid marker's insets):
 *   node scripts/css_expand.mjs packages/svelte/src/lib/NodeGap.svelte \
 *     packages/svelte/src/lib/NodeGapMarkers.svelte gap-marker gap-mid -- left right --max 5000
 *
 * A rule inside `@container style(--name: value)` counts only when --define
 * gives that name that value, so the insets of a column are read with
 * `--define --row=0` and those of a row without it.
 *
 * Limits: other at-rule conditions (@media, @supports, a container query
 * with `not` or `or`) are ignored, so pass a line range when a file states
 * a property once per such condition; other
 * pseudo-classes than :not() are assumed to match; ancestor compounds count
 * as part of the element (pass their classes too, and --define what they
 * set). Selector lists inside :is(), :where(), :global() and :deep() are
 * alternatives, like a top-level list. Unresolved names are listed in the
 * output: each expands to its fallback, or to `0` without one, so the counts
 * can under-report.
 *
 * Exit codes: 0 fine, 1 over --max (or not declared with --max), 2 usage
 * error.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function usage(message) {
	if (message) console.error(`css_expand: ${message}`);
	console.error(
		'usage: node scripts/css_expand.mjs FILE... [START END] CLASS... -- PROPERTY... [--max N] [--define NAME=VALUE] [--wrap] [--json]'
	);
	process.exit(2);
}

/** Collapses whitespace runs to single spaces. */
function squash(text) {
	return text.replace(/\s+/g, ' ').trim();
}

/** Index of the parenthesis closing the one at `open`, or -1. */
function closing_paren(text, open) {
	let depth = 0;
	let quote = null;
	for (let i = open; i < text.length; i++) {
		const char = text[i];
		if (quote) {
			if (char === '\\') i++;
			else if (char === quote) quote = null;
		} else if (char === '"' || char === "'") quote = char;
		else if (char === '(') depth++;
		else if (char === ')') {
			depth--;
			if (depth === 0) return i;
		}
	}
	return -1;
}

/** Splits at top-level commas (outside parentheses and strings). */
export function split_top_level(text, separator = ',') {
	const parts = [];
	let depth = 0;
	let quote = null;
	let start = 0;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (quote) {
			if (char === '\\') i++;
			else if (char === quote) quote = null;
		} else if (char === '"' || char === "'") quote = char;
		else if (char === '(' || char === '[') depth++;
		else if (char === ')' || char === ']') depth--;
		else if (char === separator && depth === 0) {
			parts.push(text.slice(start, i));
			start = i + 1;
		}
	}
	parts.push(text.slice(start));
	return parts;
}

/** Resolves a nested selector against its parent (`&`, or a descendant). */
function nest(parent, child) {
	if (!parent) return child;
	const parents = split_top_level(parent).map((part) => part.trim());
	return split_top_level(child)
		.map((part) => part.trim())
		.flatMap((part) =>
			parents.map((p) => (part.includes('&') ? part.replaceAll('&', p) : `${p} ${part}`))
		)
		.join(', ');
}

/**
 * The style() queries on custom properties that an @container prelude joins
 * with `and`. A prelude with `not` or `or` gives none, so its rules count
 * as unconditional.
 */
function style_queries(prelude) {
	if (!prelude.startsWith('@container') || /\b(not|or)\b/.test(prelude)) return [];
	return [...prelude.matchAll(/style\(\s*(--[\w-]+)\s*:\s*([^)]*?)\s*\)/g)].map((m) => [m[1], m[2]]);
}

/**
 * Parses CSS into a flat list of rules { selector, declarations: [[name,
 * value, important]] } in source order. Comments and strings are respected,
 * declarations before, between and after nested blocks all count, and the
 * rules inside at-rules are kept. Of their conditions only the style()
 * queries of an @container are kept, as `queries: [[name, value]]`.
 */
export function parse_rules(css) {
	const source = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
	const rules = [];
	let i = 0;

	function add_declaration(rule, text) {
		const colon = text.indexOf(':');
		if (!rule || colon === -1) return;
		const name = text.slice(0, colon).trim();
		let value = squash(text.slice(colon + 1));
		const important = /!\s*important$/i.test(value);
		if (important) value = value.replace(/!\s*important$/i, '').trim();
		if (name) rule.declarations.push([name, value, important]);
	}

	function parse_block(selector, queries = []) {
		const rule = selector === null ? null : { selector, declarations: [], queries };
		if (rule) rules.push(rule);
		let buffer = '';
		let depth = 0;
		let quote = null;
		while (i < source.length) {
			const char = source[i];
			i++;
			if (quote) {
				buffer += char;
				if (char === '\\' && i < source.length) buffer += source[i++];
				else if (char === quote) quote = null;
				continue;
			}
			if (char === '"' || char === "'") {
				quote = char;
				buffer += char;
			} else if (char === '(') {
				depth++;
				buffer += char;
			} else if (char === ')') {
				depth--;
				buffer += char;
			} else if (depth > 0) {
				buffer += char;
			} else if (char === '{') {
				const prelude = squash(buffer);
				buffer = '';
				if (prelude.startsWith('@')) {
					// The rules inside keep the enclosing selector; keyframes hold none.
					parse_block(prelude.startsWith('@keyframes') ? '' : selector, [
						...queries,
						...style_queries(prelude)
					]);
				} else {
					parse_block(nest(selector, prelude), queries);
				}
			} else if (char === '}') {
				add_declaration(rule, buffer);
				return;
			} else if (char === ';') {
				add_declaration(rule, buffer);
				buffer = '';
			} else {
				buffer += char;
			}
		}
		add_declaration(rule, buffer);
	}

	parse_block(null);
	return rules.filter((rule) => rule.selector && rule.declarations.length > 0);
}

/**
 * Finds the first call of one of the functional pseudo-classes `names` that
 * is not inside a `:not(...)`. Returns { name, index, close } or null.
 */
function find_call(selector, names) {
	for (let i = 0; i < selector.length; i++) {
		if (selector.startsWith(':not(', i)) {
			const close = closing_paren(selector, i + 4);
			if (close === -1) return null;
			i = close;
			continue;
		}
		const name = names.find((fn) => selector.startsWith(fn, i));
		if (name) {
			const close = closing_paren(selector, i + name.length - 1);
			if (close === -1) return null;
			return { name, index: i, close };
		}
	}
	return null;
}

/**
 * Expands the selector lists inside the given functional pseudo-classes into
 * alternatives: `:where(.a, .b) .c` becomes `.a .c` and `.b .c`.
 */
export function alternatives(selector, names) {
	const call = find_call(selector, names);
	if (!call) return [selector];
	const before = selector.slice(0, call.index);
	const after = selector.slice(call.close + 1);
	const inner = selector.slice(call.index + call.name.length, call.close);
	return split_top_level(inner).flatMap((part) =>
		alternatives(`${before}${part.trim()}${after}`, names)
	);
}

/** Removes every `:not(...)` from a selector. */
function strip_nots(selector) {
	let result = selector;
	let index;
	while ((index = result.indexOf(':not(')) !== -1) {
		const close = closing_paren(result, index + 4);
		if (close === -1) break;
		result = result.slice(0, index) + result.slice(close + 1);
	}
	return result;
}

function add(a, b) {
	return a.map((value, i) => value + b[i]);
}

/**
 * The [ids, classes, types] specificity of one complex selector: `:where()`
 * counts nothing, `:is()`, `:not()` and `:has()` count their most specific
 * argument, and `:global()` and `:deep()` are transparent.
 */
export function specificity(selector) {
	let text = selector;
	let total = [0, 0, 0];
	const names = [':where(', ':is(', ':not(', ':has(', ':global(', ':deep('];
	let call;
	while ((call = find_any_call(text, names))) {
		const inner = text.slice(call.index + call.name.length, call.close);
		if (call.name !== ':where(') {
			const best = split_top_level(inner)
				.map((part) => specificity(part.trim()))
				.reduce((a, b) => (compare(a, b) >= 0 ? a : b), [0, 0, 0]);
			total = add(total, best);
		}
		text = `${text.slice(0, call.index)} ${text.slice(call.close + 1)}`;
	}
	const ids = (text.match(/#[\w-]+/g) ?? []).length;
	const classes =
		(text.match(/\.[\w-]+/g) ?? []).length +
		(text.match(/\[[^\]]*\]/g) ?? []).length +
		(text.match(/(?<!:):[\w-]+/g) ?? []).length;
	const types = (
		text
			.replace(/\[[^\]]*\]/g, ' ')
			.replace(/::?[\w-]+/g, ' ')
			.match(/(?:^|[\s>+~(])([a-zA-Z][\w-]*)/g) ?? []
	).length;
	return add(total, [ids, classes, types]);
}

/** The first call of one of `names` anywhere in a selector, :not() included. */
function find_any_call(selector, names) {
	let first = null;
	for (const name of names) {
		const index = selector.indexOf(name);
		if (index !== -1 && (!first || index < first.index)) first = { name, index };
	}
	if (!first) return null;
	const close = closing_paren(selector, first.index + first.name.length - 1);
	return close === -1 ? null : { ...first, close };
}

/** Whether one compound-free alternative applies to an element with `classes`. */
function applies(selector, classes) {
	const nots = [...selector.matchAll(/:not\(([^)]*)\)/g)].flatMap((m) =>
		[...m[1].matchAll(/\.([\w-]+)/g)].map((c) => c[1])
	);
	if (nots.some((name) => classes.has(name))) return false;
	const required = [...strip_nots(selector).matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
	return required.length > 0 && required.every((name) => classes.has(name));
}

/**
 * The highest specificity among the selectors in `selector` that apply to an
 * element with every class in `classes`, or null. Selector lists inside
 * `:global()`, `:deep()`, `:is()` and `:where()` are alternatives, as in a
 * top-level list. Pseudo-element rules never apply.
 */
function match(selector, classes) {
	let best = null;
	const selectors = split_top_level(selector).flatMap((raw) =>
		alternatives(raw.trim(), [':global(', ':deep('])
	);
	for (const one of selectors) {
		if (one.includes('::')) continue;
		const options = alternatives(one, [':is(', ':where(']);
		if (!options.some((option) => applies(option, classes))) continue;
		const value = specificity(one);
		if (!best || compare(value, best) > 0) best = value;
	}
	return best;
}

export function compare(a, b) {
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
	return 0;
}

/** Reads the CSS to scan: a line range, the <style> blocks, or the file. */
function read_css(file, start, end) {
	const source = readFileSync(file, 'utf8');
	if (start !== undefined)
		return source
			.split('\n')
			.slice(start - 1, end)
			.join('\n');
	if (/\.(svelte|vue)$/.test(file)) {
		return [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
	}
	return source;
}

/** Builds the custom property environment for an element with `classes`. */
export function environment(rules, classes, defines = {}) {
	const winners = new Map();
	rules.forEach((rule, order) => {
		if ((rule.queries ?? []).some(([name, wanted]) => defines[name] !== wanted)) return;
		const value = match(rule.selector, classes);
		if (!value) return;
		for (const [name, declared, important] of rule.declarations) {
			const rank = [important ? 1 : 0, ...value, order];
			const current = winners.get(name);
			if (!current || compare(rank, current.rank) >= 0) {
				winners.set(name, { rank, value: declared });
			}
		}
	});
	const env = new Map(Object.entries(defines));
	for (const [name, { value }] of winners) env.set(name, value);
	return env;
}

/**
 * Substitutes every var() in `value` from `env`, recursively, as the
 * browser does: a reference to a name that is undefined or part of a cycle
 * takes its fallback (expanded too), or `0` here where the browser would make
 * the declaration invalid. With `wrap`, each substitution is put in
 * parentheses (the convention of the earlier css-expand.py, whose numbers
 * the bar was set with); the browser adds none. Returns the text and the names left unresolved.
 */
export function expand(value, env, { wrap = false } = {}) {
	const group = (text) => (wrap ? `(${text})` : text);
	const unresolved = new Set();
	const cyclic = new Set();
	const cache = new Map();

	function resolve(name, stack) {
		if (stack.includes(name)) {
			for (const n of stack.slice(stack.indexOf(name))) cyclic.add(n);
			return null;
		}
		if (!env.has(name)) return null;
		if (cache.has(name)) return cache.get(name);
		const text = substitute(env.get(name), [...stack, name]);
		if (!cyclic.has(name)) cache.set(name, text);
		return cyclic.has(name) ? null : text;
	}

	function substitute(text, stack) {
		let out = '';
		let i = 0;
		while (i < text.length) {
			const index = text.indexOf('var(', i);
			const is_var = index !== -1 && (index === 0 || !/[\w-]/.test(text[index - 1]));
			if (index === -1) {
				out += text.slice(i);
				break;
			}
			if (!is_var) {
				out += text.slice(i, index + 4);
				i = index + 4;
				continue;
			}
			const close = closing_paren(text, index + 3);
			if (close === -1) {
				out += text.slice(i);
				break;
			}
			out += text.slice(i, index);
			const [name_part, ...fallback_parts] = split_top_level(text.slice(index + 4, close));
			const name = name_part.trim();
			const fallback = fallback_parts.length > 0 ? fallback_parts.join(',').trim() : null;
			const resolved = resolve(name, stack);
			if (resolved !== null) out += group(resolved);
			else {
				unresolved.add(name);
				out += group(fallback !== null ? substitute(fallback, stack) : '0');
			}
			i = close + 1;
		}
		return squash(out);
	}

	const text = substitute(value, []);
	return { text, unresolved: [...unresolved].sort(), cyclic: [...cyclic].sort() };
}

/** Counts the calls that cost layout time in an expanded value. */
export function count_calls(text) {
	const count = (name) => (text.match(new RegExp(`(?<![\\w-])${name}\\(`, 'g')) ?? []).length;
	return {
		anchor: count('anchor'),
		anchor_size: count('anchor-size'),
		calc: count('calc'),
		min: count('min'),
		max: count('max'),
		clamp: count('clamp'),
		abs: count('abs'),
		sign: count('sign')
	};
}

function main(argv) {
	const args = [...argv];
	let max = null;
	let json = false;
	let wrap = false;
	const defines = {};
	const positional = [];
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === '--max') {
			max = Number(args[++i]);
			if (!Number.isFinite(max)) usage('--max needs a number');
		} else if (arg === '--json') json = true;
		else if (arg === '--wrap') wrap = true;
		else if (arg === '--define') {
			const definition = args[++i] ?? '';
			const eq = definition.indexOf('=');
			if (!definition.startsWith('--') || eq === -1) usage('--define needs --NAME=VALUE');
			defines[definition.slice(0, eq)] = squash(definition.slice(eq + 1));
		} else if (arg === '-h' || arg === '--help') usage();
		else positional.push(arg);
	}
	const separator = positional.indexOf('--');
	if (separator === -1) usage('missing -- before the properties');
	const selection = positional.slice(0, separator);
	const files = [];
	while (/\.(svelte|vue|css)$/.test(selection[0] ?? '')) files.push(selection.shift());
	const properties = positional.slice(separator + 1);
	if (files.length === 0 || properties.length === 0) usage();
	let start;
	let end;
	if (/^\d+$/.test(selection[0] ?? '') && /^\d+$/.test(selection[1] ?? '')) {
		if (files.length > 1) usage('a line range needs a single FILE');
		start = Number(selection.shift());
		end = Number(selection.shift());
	}
	if (selection.length === 0) usage('name at least one class');
	const classes = new Set(selection.map((name) => name.replace(/^\./, '')));

	let css;
	try {
		css = files.map((file) => read_css(file, start, end)).join('\n');
	} catch (error) {
		usage(error.message);
	}
	const env = environment(parse_rules(css), classes, defines);

	let over = false;
	for (const property of properties) {
		const declared = env.get(property);
		const result = declared === undefined ? null : expand(declared, env, { wrap });
		const chars = result ? result.text.length : 0;
		const calls = count_calls(result ? result.text : '');
		if (max !== null && (chars > max || !result)) over = true;
		if (json) {
			console.log(
				JSON.stringify({
					property,
					declared: declared !== undefined,
					chars,
					...calls,
					unresolved: result?.unresolved ?? [],
					cyclic: result?.cyclic ?? []
				})
			);
			continue;
		}
		if (!result) {
			const failing = max !== null ? ` FAILS --max ${max}` : '';
			console.log(`${property}: not declared by any matching rule${failing}`);
			continue;
		}
		const mark = max !== null && chars > max ? ` OVER --max ${max}` : '';
		console.log(
			`${property}: chars=${chars} anchor()=${calls.anchor} anchor-size()=${calls.anchor_size} ` +
				`calc=${calls.calc} min=${calls.min} max=${calls.max} clamp=${calls.clamp} ` +
				`abs=${calls.abs} sign=${calls.sign}${mark}`
		);
		if (result.unresolved.length > 0) {
			console.log(`  unresolved (fallback or 0): ${result.unresolved.join(' ')}`);
		}
		if (result.cyclic.length > 0) console.log(`  cyclic: ${result.cyclic.join(' ')}`);
	}
	process.exit(over ? 1 : 0);
}

const is_main =
	process.argv[1] !== undefined &&
	realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (is_main) main(process.argv.slice(2));
