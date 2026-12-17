#!/usr/bin/env node
/**
 * Compare two gap oracle captures (scripts/gap_oracle.js) and count their
 * differences by box kind and property.
 *
 * A capture is a directory of state files, as the oracle_capture tests write
 * them (.vitest/oracle/<binding>/<run>/), or one JSON file mapping
 * state -> box key -> box.
 *
 * Usage:
 *   node scripts/oracle_diff.mjs BEFORE AFTER [--detail N] [--ignore prop,prop]
 *
 * Examples:
 *   node scripts/oracle_diff.mjs .vitest/oracle/svelte/before .vitest/oracle/svelte/after
 *   node scripts/oracle_diff.mjs .vitest/oracle/svelte/main .vitest/oracle/react/main --detail 3
 *
 * Exit code: 0 when the captures are identical, 1 when they differ (a state in
 * one capture only counts as a difference), 2 on a usage or read error.
 */
import fs from 'node:fs';
import path from 'node:path';

function usage(message) {
	if (message) console.error(message);
	console.error(
		'usage: node scripts/oracle_diff.mjs BEFORE AFTER [--detail N] [--ignore prop,prop]'
	);
	process.exit(2);
}

const positional = [];
let detail = 0;
let ignore = new Set();
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
	const arg = args[i];
	if (arg === '--detail') {
		detail = Number(args[++i]);
		if (!Number.isInteger(detail) || detail < 0) usage('--detail needs a whole number');
	} else if (arg === '--ignore') {
		const list = args[++i];
		if (!list) usage('--ignore needs a comma-separated list of properties');
		ignore = new Set(list.split(',').filter(Boolean));
	} else if (arg === '--help' || arg === '-h') {
		usage();
	} else if (arg.startsWith('--')) {
		usage(`unknown option ${arg}`);
	} else {
		positional.push(arg);
	}
}
if (positional.length !== 2) usage('expected two captures');

/** @param {string} capture_path */
function load(capture_path) {
	try {
		if (fs.statSync(capture_path).isDirectory()) {
			/** @type {Record<string, Record<string, unknown>>} */
			const states = {};
			for (const name of fs.readdirSync(capture_path).sort()) {
				if (!name.endsWith('.json')) continue;
				states[name.slice(0, -5)] = JSON.parse(
					fs.readFileSync(path.join(capture_path, name), 'utf8')
				);
			}
			if (Object.keys(states).length === 0) usage(`no .json state files in ${capture_path}`);
			return states;
		}
		return JSON.parse(fs.readFileSync(capture_path, 'utf8'));
	} catch (error) {
		usage(`cannot read ${capture_path}: ${error instanceof Error ? error.message : error}`);
	}
}

const before = load(positional[0]);
const after = load(positional[1]);

/** @type {Map<string, number>} */
const by_label = new Map();
/** @type {Map<string, unknown[][]>} */
const examples = new Map();
let total = 0;

/**
 * @param {string} label
 * @param {unknown[]} example
 */
function note(label, example) {
	total += 1;
	by_label.set(label, (by_label.get(label) ?? 0) + 1);
	const list = examples.get(label) ?? [];
	if (list.length < 5) list.push(example);
	examples.set(label, list);
}

/** @param {unknown} value */
const is_object = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * @param {string} state
 * @param {string} key
 * @param {unknown} a
 * @param {unknown} b
 * @param {string} trail
 */
function walk(state, key, a, b, trail) {
	if (trail && ignore.has(trail.split('/').at(-1) ?? '')) return;
	if (is_object(a) && is_object(b)) {
		const x = /** @type {Record<string, unknown>} */ (a);
		const y = /** @type {Record<string, unknown>} */ (b);
		for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
			walk(state, key, x[k], y[k], `${trail}/${k}`);
		}
		return;
	}
	if (JSON.stringify(a) === JSON.stringify(b)) return;
	note(key.split(' ')[0] + trail, [state, key, a, b]);
}

const before_states = Object.keys(before);
const after_states = Object.keys(after);
const only_one = [
	...before_states.filter((s) => !(s in after)).map((s) => `${s} (before only)`),
	...after_states.filter((s) => !(s in before)).map((s) => `${s} (after only)`)
].sort();
for (const state of only_one) note('state in one capture only', [state, '', null, null]);

for (const state of before_states.filter((s) => s in after).sort()) {
	const a = /** @type {Record<string, unknown>} */ (before[state]);
	const b = /** @type {Record<string, unknown>} */ (after[state]);
	for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) {
		if (!(key in a)) note('added box', [state, key, null, null]);
		else if (!(key in b)) note('removed box', [state, key, null, null]);
		else walk(state, key, a[key], b[key], '');
	}
}

/** @param {unknown} value */
const short = (value) => (JSON.stringify(value) ?? 'undefined').slice(0, 120);

console.log(`states compared: ${before_states.filter((s) => s in after).length}`);
if (only_one.length > 0) console.log(`states in one capture only: ${only_one.join(', ')}`);
console.log(`total differences: ${total}`);
for (const [label, count] of [...by_label].sort((x, y) => y[1] - x[1])) {
	console.log(`${String(count).padStart(7)}  ${label}`);
	for (const [state, key, a, b] of (examples.get(label) ?? []).slice(0, detail)) {
		console.log(`           ${state} | ${key} | ${short(a)} -> ${short(b)}`);
	}
}
process.exit(total === 0 ? 0 : 1);
