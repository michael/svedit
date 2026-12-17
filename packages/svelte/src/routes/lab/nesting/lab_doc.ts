import type { Document, DocumentNode } from 'svedit';

/**
 * A deterministic six-level flush nest, and nothing else.
 *
 * The playground is the place to feel the design; this is the place to
 * MEASURE it. It renders one document, always the same size, always at the
 * top of the page, so a headless capture frames the same pixels every time
 * and two runs can be diffed. The playground could not do that: its layout
 * shifts with the viewport height, so the same crop landed on a different
 * section between two runs.
 *
 * Six levels all ending on one line is the worst case for nesting: six
 * insertion positions on one line with no padding between them, all
 * shown, told apart by their dash patterns and pressed one level at a time.
 */
function t(content: string) {
	return { content, marks: [], annotations: [] };
}
function arr(nodes: string[]) {
	return { nodes, marks: [], annotations: [] };
}

const nodes: Record<string, DocumentNode> = {};
const body: string[] = [];

function add(node: DocumentNode, top_level = false) {
	nodes[node.id] = node;
	if (top_level) body.push(node.id);
	return node.id;
}
function paragraph(id: string, content: string, top_level = false) {
	return add({ id, type: 'paragraph', content: t(content) }, top_level);
}

// A lead-in paragraph, so the outer array has a gap above the nest as well.
paragraph('lead', 'Lead-in paragraph at level 1.', true);

// Six sections, each the last child of the one outside it, so all six end on
// the same line: the flush case.
paragraph('l6_p', 'Level 6, the innermost paragraph.');
add({ id: 'l6', type: 'section', children: arr(['l6_p']) });
paragraph('l5_p', 'Level 5, before the innermost.');
add({ id: 'l5', type: 'section', children: arr(['l5_p', 'l6']) });
paragraph('l4_p', 'Level 4, before it.');
add({ id: 'l4', type: 'section', children: arr(['l4_p', 'l5']) });
paragraph('l3_p', 'Level 3, before it.');
add({ id: 'l3', type: 'section', children: arr(['l3_p', 'l4']) });
paragraph('l2_p', 'Level 2, before it.');
add({ id: 'l2', type: 'section', children: arr(['l2_p', 'l3']) });
paragraph('l1_p', 'Level 1, the outer section starts here.');
add({ id: 'l1', type: 'section', children: arr(['l1_p', 'l2']) }, true);

// A trailing paragraph, so the six-deep line has a neighbour below it.
paragraph('tail', 'Trailing paragraph at level 1.', true);

/*
 * The mirror case: six levels all STARTING on one line.
 *
 * A leading tab hangs above its line where a trailing one stands below it, so
 * the two use the band in opposite directions and only one of them was being
 * tested. Same shape, turned over: each section's FIRST child is the next
 * section down.
 */
paragraph('r6_p', 'Leading level 6, the innermost paragraph.');
add({ id: 'r6', type: 'section', children: arr(['r6_p']) });
paragraph('r5_p', 'Leading level 5, after it.');
add({ id: 'r5', type: 'section', children: arr(['r6', 'r5_p']) });
paragraph('r4_p', 'Leading level 4, after it.');
add({ id: 'r4', type: 'section', children: arr(['r5', 'r4_p']) });
paragraph('r3_p', 'Leading level 3, after it.');
add({ id: 'r3', type: 'section', children: arr(['r4', 'r3_p']) });
paragraph('r2_p', 'Leading level 2, after it.');
add({ id: 'r2', type: 'section', children: arr(['r3', 'r2_p']) });
paragraph('r1_p', 'Leading level 1, after it.');
add({ id: 'r1', type: 'section', children: arr(['r2', 'r1_p']) }, true);

paragraph('tail2', 'Final paragraph at level 1.', true);

add({ id: 'lab_1', type: 'playground', body: arr(body) });

export const lab_doc: Document = {
	document_id: 'lab_1',
	nodes
};
