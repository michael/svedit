/**
 * Guards the component styles that are intentionally duplicated across the
 * three bindings against drifting apart.
 *
 * Each binding keeps its component styles in its own idiom (Svelte and Vue
 * inline in the component, React in a colocated .css file), so a copied
 * component stays self-contained. This script makes sure a fix applied to
 * one copy is applied to all three:
 *
 * - Svelte and Vue must have the same rules: matched by selector (after
 *   unwrapping `:global(...)` and `:deep(...)`) and at-rule context, with
 *   identical declarations.
 * - React must have a rule with the same at-rule context and declarations
 *   for every Svelte rule, and no others. Its selectors are not compared
 *   verbatim: without scoped styles the React port qualifies them by hand
 *   (e.g. `[data-type='property'] > .property-selectable`). The same applies
 *   to rules in Vue's unscoped `<style>` blocks, which Vue uses where scoping
 *   would raise specificity (e.g. the zero-specificity `:where()` base rule).
 *   Their qualifiers are compared instead, part by part of a selector list:
 *   the `:not(...)` arguments and the pseudo-class and pseudo-element names
 *   must be the same, and every class and attribute of the Svelte selector
 *   must appear in the matching selector. Hand qualification may add
 *   classes, attributes and combinators, never drop or negate them (a
 *   missing `:not(.selection-endpoint)` is how a culling rule once drifted).
 * - styles/svedit-animations.css and styles/svedit-nesting.css must be
 *   identical, and
 *   styles/svedit-colors.css must define the same variables (each binding
 *   picks its own brand values).
 *
 * Comments and formatting are ignored, nested rules (`&::before { ... }`)
 * are flattened, and all <style> blocks of a component are read. Rules are
 * matched by content, not position, so a pure reordering of rules is not
 * detected.
 *
 *   node scripts/check_style_drift.mjs     (also part of `pnpm lint`)
 */
import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const lib = (pkg) => join(root, 'packages', pkg, 'src', 'lib');

/**
 * Returns the contents of the <style> blocks of a .svelte/.vue file, split
 * into scoped and unscoped blocks. Svelte styles count as scoped (they use
 * `:global(...)` where needed); in Vue only `<style scoped>` does.
 */
function style_blocks(file, framework) {
	const source = readFileSync(file, 'utf8');
	const blocks = { scoped: '', unscoped: '' };
	for (const match of source.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)) {
		const scoped = framework === 'svelte' || /\bscoped\b/.test(match[1]);
		blocks[scoped ? 'scoped' : 'unscoped'] += match[2] + '\n';
	}
	return blocks;
}

/** Unwraps `:global(x)` and `:deep(x)` (balanced parentheses) to `x`. */
function unwrap_scoping(selector) {
	let result = selector;
	for (const fn of [':global(', ':deep(']) {
		let index;
		while ((index = result.indexOf(fn)) !== -1) {
			let depth = 1;
			let end = index + fn.length;
			while (end < result.length && depth > 0) {
				if (result[end] === '(') depth++;
				else if (result[end] === ')') depth--;
				end++;
			}
			result =
				result.slice(0, index) + result.slice(index + fn.length, end - 1) + result.slice(end);
		}
	}
	return result;
}

function normalize(text) {
	return text
		.replace(/\s+/g, ' ')
		.replace(/\(\s+/g, '(')
		.replace(/\s+\)/g, ')')
		.replace(/"/g, "'")
		.trim();
}

function normalize_selector(selector) {
	return normalize(unwrap_scoping(selector))
		.split(',')
		.map((part) => part.trim())
		.join(', ');
}

/** Resolves a nested selector against its parent (`&` or descendant). */
function nest(parent, child) {
	if (!parent) return child;
	const parents = parent.split(',').map((part) => part.trim());
	return child
		.split(',')
		.map((part) => part.trim())
		.flatMap((part) =>
			parents.map((p) => (part.includes('&') ? part.replaceAll('&', p) : `${p} ${part}`))
		)
		.join(', ');
}

/**
 * Parses CSS into a flat list of rules:
 * { context: '@media ... > @supports ...', selector, declarations: [] }.
 * Handles comments, at-rule blocks, nested rules and declarations; enough
 * for the component stylesheets, not a general CSS parser.
 */
function parse(css) {
	const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
	const rules = [];
	let i = 0;

	function parse_block(context, selector) {
		const declarations = [];
		const own = { context, selector, declarations };
		if (selector !== null) rules.push(own);
		let buffer = '';
		while (i < source.length) {
			const char = source[i];
			if (char === '{') {
				i++;
				const prelude = normalize(buffer);
				buffer = '';
				if (prelude.startsWith('@')) {
					// keyframes and other at-rules: keep the chain as context
					const next_context = context ? `${context} > ${prelude}` : prelude;
					parse_block(next_context, prelude.startsWith('@keyframes') ? '' : selector);
				} else {
					parse_block(context, nest(selector, prelude));
				}
			} else if (char === '}') {
				i++;
				const rest = normalize(buffer);
				if (rest) declarations.push(rest);
				return;
			} else if (char === ';') {
				i++;
				const declaration = normalize(buffer);
				if (declaration) declarations.push(declaration);
				buffer = '';
			} else {
				buffer += char;
				i++;
			}
		}
		const rest = normalize(buffer);
		if (rest) declarations.push(rest);
	}

	parse_block('', null);
	return rules.filter((rule) => rule.declarations.length > 0);
}

/**
 * Classes the React port renames on purpose, because an unscoped short name
 * would collide with the host page's own classes.
 */
const react_class_renames = new Map([['caret', 'svedit-caret']]);

/** Returns the index after the parenthesis that closes the one at `start`. */
function close_paren(text, start) {
	let depth = 0;
	for (let i = start; i < text.length; i++) {
		if (text[i] === '(') depth++;
		else if (text[i] === ')' && --depth === 0) return i + 1;
	}
	return text.length;
}

/**
 * Reads the qualifiers of one complex selector (one part of a selector
 * list): the `:not(...)` arguments, the pseudo-class and pseudo-element
 * names, and the classes and attributes outside `:not(...)`.
 */
function qualifiers(selector, renames = new Map()) {
	const rename = (text) =>
		text.replace(/\.(-?[_a-zA-Z][\w-]*)/g, (match, name) =>
			renames.has(name) ? `.${renames.get(name)}` : match
		);
	const source = rename(selector);
	const negations = [];
	const pseudos = [];
	const simples = new Set();
	let i = 0;
	while (i < source.length) {
		const rest = source.slice(i);
		let match;
		if ((match = /^:not\(/.exec(rest))) {
			const end = close_paren(source, i + 4);
			negations.push(normalize(source.slice(i + 5, end - 1)));
			pseudos.push(':not');
			i = end;
		} else if ((match = /^::?[\w-]+/.exec(rest))) {
			pseudos.push(match[0]);
			i += match[0].length;
			// Other functional pseudos (`:where`, `:has`, ...) are read inside
			if (source[i] === '(') i++;
		} else if ((match = /^\.-?[_a-zA-Z][\w-]*/.exec(rest))) {
			simples.add(match[0]);
			i += match[0].length;
		} else if ((match = /^\[[^\]]*\]/.exec(rest))) {
			simples.add(match[0]);
			i += match[0].length;
		} else {
			i++;
		}
	}
	return { negations: negations.sort(), pseudos: pseudos.sort(), simples };
}

/**
 * Whether `selector` (a React or Vue unscoped selector list) keeps the
 * qualifiers of `reference` (the Svelte selector list): each part of the
 * list has a counterpart with the same negations and pseudos and a
 * superset of its classes and attributes.
 */
function keeps_qualifiers(reference, selector, renames) {
	const parts = (text) => normalize_selector(text).split(', ');
	const wanted = parts(reference).map((part) => qualifiers(part, renames));
	const available = parts(selector).map((part) => qualifiers(part));
	if (wanted.length !== available.length) return false;
	return wanted.every((want) => {
		const index = available.findIndex(
			(have) =>
				have.negations.join('|') === want.negations.join('|') &&
				have.pseudos.join('|') === want.pseudos.join('|') &&
				[...want.simples].every((simple) => have.simples.has(simple))
		);
		if (index === -1) return false;
		available.splice(index, 1);
		return true;
	});
}

/**
 * Finds the rule among `candidates` with the same at-rule context and
 * declarations as `rule`, preferring one that keeps its qualifiers.
 * Returns its index and whether the qualifiers are kept, or index -1.
 */
function match_block(rule, candidates, renames) {
	const block = (r) => `${r.context}|${r.declarations.join('; ')}`;
	let first = -1;
	for (let index = 0; index < candidates.length; index++) {
		if (block(candidates[index]) !== block(rule)) continue;
		if (keeps_qualifiers(rule.selector, candidates[index].selector, renames)) {
			return { index, qualified: true };
		}
		if (first === -1) first = index;
	}
	return { index: first, qualified: false };
}

const problems = [];

function compare_component(name) {
	const vue_blocks = style_blocks(join(lib('vue'), `${name}.vue`), 'vue');
	const parsed = {
		svelte: parse(style_blocks(join(lib('svelte'), `${name}.svelte`), 'svelte').scoped),
		vue: parse(vue_blocks.scoped),
		vue_unscoped: parse(vue_blocks.unscoped),
		react: parse(readFileSync(join(lib('react'), `${name}.css`), 'utf8'))
	};
	const where = (rule) => (rule.context ? ` (in ${rule.context})` : '');
	const body = (rule) => rule.declarations.join('; ');

	// Svelte and Vue: same selectors, same declarations
	const by_selector = (rules) => {
		const map = new Map();
		for (const rule of rules) {
			const key = `${rule.context}|${normalize_selector(rule.selector)}`;
			map.set(key, [...(map.get(key) ?? []), rule]);
		}
		return map;
	};
	const svelte_rules = by_selector(parsed.svelte);
	const vue_rules = by_selector(parsed.vue);
	const vue_unscoped_rules = [...parsed.vue_unscoped];
	for (const [key, rules] of svelte_rules) {
		const others = vue_rules.get(key);
		const selector = normalize_selector(rules[0].selector) + where(rules[0]);
		if (!others) {
			// Vue may hold it in an unscoped block with a hand-qualified selector
			const unmatched = rules.filter((rule) => {
				const { index, qualified } = match_block(rule, vue_unscoped_rules);
				if (index === -1) return true;
				if (!qualified) {
					problems.push(
						`${name}: vue's unscoped \`${normalize_selector(vue_unscoped_rules[index].selector)}\` qualifiers differ from svelte \`${normalize_selector(rule.selector)}\`${where(rule)}`
					);
				}
				vue_unscoped_rules.splice(index, 1);
				return false;
			});
			if (unmatched.length > 0) {
				problems.push(
					`${name}: no vue rule matches svelte \`${selector}\`\n    svelte: ${unmatched.map(body).join(' | ')}`
				);
			}
		} else if (rules.map(body).join(' | ') !== others.map(body).join(' | ')) {
			problems.push(
				`${name}: \`${selector}\` declarations differ\n    svelte: ${rules.map(body).join(' | ')}\n    vue:    ${others.map(body).join(' | ')}`
			);
		}
	}
	for (const [key, rules] of vue_rules) {
		if (!svelte_rules.has(key)) {
			problems.push(
				`${name}: rule \`${normalize_selector(rules[0].selector)}${where(rules[0])}\` exists only in vue`
			);
		}
	}
	for (const rule of vue_unscoped_rules) {
		problems.push(
			`${name}: vue has an unscoped rule no svelte rule matches${where(rule)}\n    vue: ${body(rule)}`
		);
	}

	// React: same declaration blocks, selectors qualified by hand
	const react_rules = [...parsed.react];
	for (const rule of parsed.svelte) {
		const { index, qualified } = match_block(rule, react_rules, react_class_renames);
		if (index === -1) {
			problems.push(
				`${name}: no react rule matches svelte \`${normalize_selector(rule.selector)}\`${where(rule)}\n    svelte: ${body(rule)}`
			);
			continue;
		}
		if (!qualified) {
			problems.push(
				`${name}: react \`${normalize_selector(react_rules[index].selector)}\` qualifiers differ from svelte \`${normalize_selector(rule.selector)}\`${where(rule)}`
			);
		}
		react_rules.splice(index, 1);
	}
	for (const rule of react_rules) {
		problems.push(
			`${name}: react has a rule no svelte rule matches${where(rule)}\n    react: ${body(rule)}`
		);
	}
}

function compare_shared_styles() {
	const read = (pkg, file) => readFileSync(join(lib(pkg), 'styles', file), 'utf8');
	for (const file of ['svedit-animations.css', 'svedit-nesting.css']) {
		const rules = (pkg) => JSON.stringify(parse(read(pkg, file)));
		for (const pkg of ['react', 'vue']) {
			if (rules(pkg) !== rules('svelte') || read(pkg, file) !== read('svelte', file)) {
				problems.push(`styles/${file}: ${pkg} differs from svelte`);
			}
		}
	}
	const variables = (pkg) =>
		parse(read(pkg, 'svedit-colors.css'))
			.flatMap((rule) => rule.declarations.map((d) => d.split(':')[0].trim()))
			.sort()
			.join(', ');
	for (const pkg of ['react', 'vue']) {
		if (variables(pkg) !== variables('svelte')) {
			problems.push(
				`styles/svedit-colors.css: ${pkg} defines different variables\n    svelte: ${variables('svelte')}\n    ${pkg}: ${variables(pkg)}`
			);
		}
	}
}

const components = readdirSync(lib('react'))
	.filter((file) => file.endsWith('.css'))
	.map((file) => basename(file, '.css'));

for (const name of components) compare_component(name);
compare_shared_styles();

if (problems.length > 0) {
	console.error(`Component styles drifted apart between the bindings:\n`);
	for (const problem of problems) console.error(`- ${problem}\n`);
	console.error(
		'Apply the change to the matching component in every binding (packages/{svelte,react,vue}/src/lib).'
	);
	process.exit(1);
}
console.log(
	`Component styles in sync across svelte, react and vue (${components.length} components).`
);
