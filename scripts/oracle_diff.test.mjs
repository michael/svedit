// Run with: node --test scripts/oracle_diff.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'oracle_diff.mjs');

/**
 * @param {unknown} before
 * @param {unknown} after
 * @param {string[]} extra_args
 */
function run_diff(before, after, extra_args = []) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oracle_diff_'));
	const before_path = path.join(dir, 'before.json');
	const after_path = path.join(dir, 'after.json');
	fs.writeFileSync(before_path, JSON.stringify(before));
	fs.writeFileSync(after_path, JSON.stringify(after));
	const result = spawnSync(process.execPath, [script, before_path, after_path, ...extra_args], {
		encoding: 'utf8'
	});
	fs.rmSync(dir, { recursive: true, force: true });
	return result;
}

const before = { state: { 'gap a': { rect: { x: 1, y: 2 }, class: 'q' } } };
const after = { state: { 'gap a': { rect: { x: 5, y: 2 }, class: 'q' } } };

test('a difference inside an object property is reported', () => {
	const result = run_diff(before, after);
	assert.equal(result.status, 1);
	assert.match(result.stdout, /gap\/rect\/x/);
});

test('--ignore skips an object property and everything inside it', () => {
	const result = run_diff(before, after, ['--ignore', 'rect']);
	assert.equal(result.status, 0, result.stdout);
	assert.match(result.stdout, /total differences: 0/);
});

test('--ignore still skips a leaf property', () => {
	const result = run_diff(before, after, ['--ignore', 'x']);
	assert.equal(result.status, 0, result.stdout);
});
