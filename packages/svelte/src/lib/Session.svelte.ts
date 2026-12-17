import { Session as CoreSession } from '@svedit/core';
import type { Document, DocumentSchema, SessionConfig, SessionOptions } from '@svedit/core';
import { create_tracker } from './reactivity.svelte.js';

/**
 * The @svedit/core Session with Svelte reactivity: reading `session.get(path)`,
 * `session.selection`, `session.can_undo` etc. inside a `$derived`, `$effect`
 * or template subscribes to exactly what was read, and every change updates
 * only the readers of what it changed.
 */
export default class Session<S extends DocumentSchema = DocumentSchema> extends CoreSession<S> {
	/**
	 * @param schema - The document schema
	 * @param doc - The document
	 * @param config - configuration object
	 * @param options - Optional settings: the initial selection, the history
	 *   limit and spill callback (see `SessionOptions`)
	 */
	constructor(
		schema: S,
		doc: Document,
		config: SessionConfig,
		options: Omit<SessionOptions, 'tracker'> = {}
	) {
		super(schema, doc, config, { ...options, tracker: create_tracker() });
	}
}
