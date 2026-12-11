import { apply_op } from './doc_utils.js';
import { snapshot } from './utils.js';
import type { Document, DocumentOperation } from './types.js';

/** The op types `apply_op` knows. A new op type must be added here as well. */
const OP_TYPES = new Set(['set', 'create', 'delete', 'splice']);

/**
 * Applies ops to a document and returns the new document; the input is left
 * untouched. Values are copied from the ops, so the result never aliases
 * them; nodes the ops don't touch are shared with the input, so treat the
 * result as read-only like any session value.
 *
 * Replays a version from a base document plus the ops recorded after it
 * (for example spilled history entries), or rewinds with an entry's
 * inverse ops in reverse order. The result is not validated; use
 * `validate_document` for ops from an untrusted source.
 *
 * @throws {Error} Throws for an op type it does not know
 */
export function apply_ops(doc: Document, ops: readonly DocumentOperation[]): Document {
	const draft = { ...doc, nodes: { ...doc.nodes } };
	for (const op of ops) {
		if (!OP_TYPES.has(op[0])) throw new Error(`Unknown operation type: ${String(op[0])}`);
		apply_op(draft, op, snapshot);
	}
	return draft;
}
