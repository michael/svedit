/**
 * Enter at a node caret runs the inserter of the array's default node type
 * (transforms: insert_default_node). A config that lacks one is only found by
 * a sweep of the rendered document (lab_exercise); this finds the same gap in
 * the model, for every schema and config the demo site ships.
 */
import { describe, it, expect } from 'vitest';
import { get_default_node_type } from 'svedit';
import type { DocumentSchema } from 'svedit';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { lab_config, lab_schema } from '../routes/perftest/lab/lab_schema.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import { app_config } from '../routes/demo_config.js';

type ArrayDefinition = Parameters<typeof get_default_node_type>[0];

function missing_inserters(schema: DocumentSchema, inserters: Record<string, unknown>): string[] {
	const missing: string[] = [];
	for (const [type, node_schema] of Object.entries(schema)) {
		for (const [property, definition] of Object.entries(node_schema.properties)) {
			if (definition.type !== 'node_array') continue;
			const default_type = get_default_node_type(definition as ArrayDefinition);
			if (default_type !== null && !inserters[default_type]) {
				missing.push(`${type}.${property} → ${default_type}`);
			}
		}
	}
	return missing;
}

describe('every array’s default node type has an inserter', () => {
	it.each([
		['the demo', document_schema, app_config.inserters],
		['the playground', playground_schema, playground_config.inserters],
		['the lab', lab_schema, lab_config.inserters]
	] as const)('%s', (_, schema, inserters) => {
		expect(missing_inserters(schema as DocumentSchema, inserters)).toEqual([]);
	});
});
