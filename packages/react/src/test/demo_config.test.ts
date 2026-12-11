/**
 * The shipped demo config must be complete for the demo schema: every node
 * type renders through a component, every type is reachable and every
 * default node type can be inserted (by a custom inserter or from schema
 * defaults). A miss here would otherwise surface as UnknownNode or as an
 * Enter that fails.
 */
import { describe, it, expect } from 'vitest';
import { check_config_completeness, validate_config_components } from '@svedit/react';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import create_test_session from './create_test_session.js';

describe('demo config', () => {
	it('has no completeness warnings for the demo schema', () => {
		expect(check_config_completeness(document_schema, app_config)).toEqual([]);
	});

	it('registers no component for an annotation type', () => {
		expect(() => validate_config_components(document_schema, app_config)).not.toThrow();
	});

	it('leaves nothing missing in the test session config', () => {
		const session = create_test_session();
		expect(check_config_completeness(session.schema, session.config)).toEqual([]);
	});
});
