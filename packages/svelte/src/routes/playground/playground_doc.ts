import type { Document, DocumentNode } from 'svedit';

/** Plain single-run text value. */
function t(content: string) {
	return { content, marks: [], annotations: [] };
}

/** Node array value from ids. */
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

function heading(id: string, content: string) {
	return add({ id, type: 'heading', content: t(content) }, true);
}

function card(id: string, title: string, hue: number) {
	return add({ id, type: 'card', title: t(title), hue });
}

// Intro
heading('h_intro', 'Insertion geometry playground');
paragraph(
	'p_intro',
	'Every block below strains the node gap model in a different way. Switch to edit mode, click between things, press Enter. The plan behind this page is in docs/insertion-geometry.md. Add ?nocull to the URL to position every gap on the page at once (slow, for measuring).',
	true
);

// 1. Tabs
heading('h_tabs', '1. Tabs: a split node');
paragraph(
	'p_tabs',
	'The tab head carries the anchor, so the gaps sit between heads. Narrow the window below 48rem and the tabs stack: the anchor moves back to the whole tab from a media query.',
	true
);
paragraph('tab_a_p1', 'The first panel. Its tab head sits in the strip above.');
paragraph('tab_a_p2', 'A second paragraph, so the panel has a gap of its own to click.');
paragraph('tab_b_p1', 'The second panel.');
paragraph('tab_c_p1', 'The third panel.');
add({ id: 'tab_a', type: 'tab', label: t('Overview'), content: arr(['tab_a_p1', 'tab_a_p2']) });
add({ id: 'tab_b', type: 'tab', label: t('Details'), content: arr(['tab_b_p1']) });
add({ id: 'tab_c', type: 'tab', label: t('History'), content: arr(['tab_c_p1']) });
add({ id: 'tabs_1', type: 'tabs', items: arr(['tab_a', 'tab_b', 'tab_c']) }, true);

// 2. Deck
heading('h_deck', '2. Deck: overlapping items in a row');
paragraph(
	'p_deck',
	'Cards overlap by a third. The gap between two cards sits on the visible seam, the left edge of the card on top. The second deck rotates its cards: anchor positioning reads untransformed boxes, so watch the markers drift.',
	true
);
card('card_1', 'Ace', 20);
card('card_2', 'Two', 120);
card('card_3', 'Three', 220);
card('card_4', 'Four', 300);
add(
	{ id: 'deck_1', type: 'deck', fan: false, cards: arr(['card_1', 'card_2', 'card_3', 'card_4']) },
	true
);
card('card_5', 'Ace', 20);
card('card_6', 'Two', 120);
card('card_7', 'Three', 220);
card('card_8', 'Four', 300);
add(
	{ id: 'deck_2', type: 'deck', fan: true, cards: arr(['card_5', 'card_6', 'card_7', 'card_8']) },
	true
);

// 2b. Stack
heading('h_stack', '2b. Stack: overlapping items in a column');
paragraph(
	'p_stack',
	'The same overlap in column flow. The gap sits on the top edge of the card in front.',
	true
);
card('card_9', 'Bottom', 200);
card('card_10', 'Middle', 260);
card('card_11', 'Top', 320);
add({ id: 'stack_1', type: 'stack', cards: arr(['card_9', 'card_10', 'card_11']) }, true);

// 3. Carousel
heading('h_carousel', '3. Carousel: one visible at a time');
paragraph(
	'p_carousel',
	'A CSS-native carousel: a scroll-snap row with ::scroll-marker dots and ::scroll-button arrows, nothing but pseudo-elements around the slides. Every slide keeps its box, so the gaps sit on the seams and scroll with them; the neighbours peek in, so the seam of the shown slide is on screen. Putting the caret in a slide scrolls it into view.',
	true
);
add({
	id: 'slide_1',
	type: 'slide',
	title: t('Slide one'),
	body: t('Scroll sideways, or use the arrows and dots the browser draws.')
});
add({
	id: 'slide_2',
	type: 'slide',
	title: t('Slide two'),
	body: t('Click the seam at the edge of the stage and press Enter to add a slide there.')
});
add({
	id: 'slide_3',
	type: 'slide',
	title: t('Slide three'),
	body: t(
		'A slide hidden with display: none would have no box and no gap; a scrolled-away one keeps both.'
	)
});
add({ id: 'carousel_1', type: 'carousel', slides: arr(['slide_1', 'slide_2', 'slide_3']) }, true);

// 3b. Accordion
heading('h_accordion', '3b. Accordion: hidden nested arrays');
paragraph(
	'acc_a_p1',
	'The answer is a node array. Collapsed, its gaps have no anchors and stay hidden.'
);
paragraph('acc_a_p2', 'Open, they work like any stack.');
paragraph('acc_b_p1', 'Second answer.');
add({
	id: 'acc_a',
	type: 'accordion_item',
	question: t('What is hidden here?'),
	answer: arr(['acc_a_p1', 'acc_a_p2'])
});
add({ id: 'acc_b', type: 'accordion_item', question: t('And here?'), answer: arr(['acc_b_p1']) });
add({ id: 'accordion_1', type: 'accordion', items: arr(['acc_a', 'acc_b']) }, true);

// 3c. Outline: deep nesting in an outliner
heading('h_outline', '3c. Outline: five levels deep');
paragraph(
	'p_outline',
	'An outliner: every line has a bullet, and a nested outline hangs under the line before it, one indent in, with a guide line. Every level shows the gaps between its lines; the width of a gap tells which level it inserts into. Press Escape to go a level up. Flush nesting with no styling at all is at /lab/nesting.',
	true
);
paragraph('ol_5_p1', 'Level 5, the innermost line.');
add({ id: 'ol_5', type: 'outline', children: arr(['ol_5_p1']) });
paragraph('ol_4_p1', 'Level 4, before the innermost level.');
paragraph('ol_4_p2', 'Level 4, after it.');
add({ id: 'ol_4', type: 'outline', children: arr(['ol_4_p1', 'ol_5', 'ol_4_p2']) });
paragraph('ol_3_p1', 'Level 3.');
add({ id: 'ol_3', type: 'outline', children: arr(['ol_3_p1', 'ol_4']) });
paragraph('ol_2_p1', 'Level 2.');
add({ id: 'ol_2', type: 'outline', children: arr(['ol_2_p1', 'ol_3']) });
paragraph('ol_1_p1', 'Level 1, the outline starts here.');
paragraph('ol_1_p2', 'Level 1, and ends here.');
add({ id: 'ol_1', type: 'outline', children: arr(['ol_1_p1', 'ol_2', 'ol_1_p2']) }, true);

// 4. Pinboard
heading('h_pinboard', '4. Pinboard: placement by coordinates');
paragraph(
	'p_pinboard',
	'Pins live in cells. Click an empty cell to add a pin there, drag a pin by its handle to move it. The node gaps are switched off: order is bookkeeping here, position is the meaning.',
	true
);
add({ id: 'pin_1', type: 'pin', x: 1, y: 1, content: t('Top left') });
add({ id: 'pin_2', type: 'pin', x: 4, y: 2, content: t('Middle right') });
add({ id: 'pin_3', type: 'pin', x: 2, y: 3, content: t('Bottom') });
add({ id: 'pinboard_1', type: 'pinboard', pins: arr(['pin_1', 'pin_2', 'pin_3']) }, true);

// 4b. Canvas
heading('h_canvas', '4b. Canvas: free placement');
paragraph(
	'p_canvas',
	'Notes sit at pixel coordinates. Click empty canvas to add a note there, click a note to select it, drag it by its top strip. Each note is absolutely positioned inside its own zero-height node, and the anchor is moved onto the positioned box.',
	true
);
add({ id: 'note_1', type: 'sticky', x: 24, y: 24, hue: 80, content: t('Move me') });
add({
	id: 'note_2',
	type: 'sticky',
	x: 260,
	y: 90,
	hue: 200,
	content: t('Click empty space\nto add a note')
});
add({ id: 'note_3', type: 'sticky', x: 520, y: 40, hue: 330, content: t('Esc selects the note') });
add({ id: 'canvas_1', type: 'canvas', items: arr(['note_1', 'note_2', 'note_3']) }, true);

// 4c. Table
heading('h_table', '4c. Table: rows of cells');
paragraph(
	'p_table',
	'Rows are a column-flow array, cells a row-flow array inside each row. Every column seam is drawn once, over the whole table, and so is the column caret, so a seam reads as one insertion point; the gap between two cells inserts a whole column, the inserter mirrors the cell into every row. The gap between rows inserts a row with the right number of cells. Deleting a selected cell still deletes only that cell.',
	true
);
const table_rows: string[] = [];
const table_data = [
	['Name', 'Kind', 'Anchor'],
	['Tabs', 'split node', 'head'],
	['Deck', 'overlap', 'card'],
	['Canvas', 'coordinates', 'positioned box']
];
table_data.forEach((row, r) => {
	const cells = row.map((text, c) =>
		add({ id: `cell_${r}_${c}`, type: 'table_cell', content: t(text) })
	);
	table_rows.push(add({ id: `row_${r}`, type: 'row', cells: arr(cells) }));
});
add({ id: 'table_1', type: 'table', rows: arr(table_rows) }, true);

// 5. Chips
heading('h_chips', '5. Chips: one to three of them');
add({ id: 'chip_1', type: 'chip', content: t('design') });
add({ id: 'chip_2', type: 'chip', content: t('svelte') });
add({ id: 'chips_1', type: 'chips', items: arr(['chip_1', 'chip_2']) }, true);

// 5b. Hero: slots
heading('h_hero', '5b. Hero: an optional slot and a required one');
paragraph(
	'p_hero',
	'The media slot takes at most one card: full, it has no gaps; emptied, it shows the placeholder. The caption is exactly one paragraph: Enter does nothing, deleting the node is refused, but selecting it and pasting replaces it. The second hero starts empty.',
	true
);
card('card_12', 'Cover', 40);
paragraph('hero_1_cap', 'A caption that must exist.');
add({ id: 'hero_1', type: 'hero', media: arr(['card_12']), caption: arr(['hero_1_cap']) }, true);
paragraph('hero_2_cap', 'This hero has no media yet.');
add({ id: 'hero_2', type: 'hero', media: arr([]), caption: arr(['hero_2_cap']) }, true);

// 6. Timeline
heading('h_timeline', '6. Timeline: a merged sequence');
paragraph(
	'p_timeline',
	'A spine runs through the events. The anchor sits on the text column, so gaps and carets stay right of the spine. A positioned wrapper around the array carries the spine and is the containing block of the gap chrome; its padding gives the edge gaps room.',
	true
);
add({ id: 'ev_1', type: 'event', date: t('2024'), content: t('First release.') });
add({
	id: 'ev_2',
	type: 'event',
	date: t('2025'),
	content: t('Node gaps get anchor positioning.')
});
add({ id: 'ev_3', type: 'event', date: t('2026'), content: t('Insertion geometry.') });
add({ id: 'timeline_1', type: 'timeline', events: arr(['ev_1', 'ev_2', 'ev_3']) }, true);

// Control: a wrapping grid, then wrapping rows aligned in ways that strain
// the same-row test of a gap (NodeGap, `--_same`)
heading('h_grid', 'Control: a wrapping grid');
for (let i = 1; i <= 5; i++) add({ id: `cell_${i}`, type: 'cell', content: t(`Cell ${i}`) });
add(
	{ id: 'grid_1', type: 'grid', cells: arr(['cell_1', 'cell_2', 'cell_3', 'cell_4', 'cell_5']) },
	true
);

heading('h_wrap', 'Wrapping rows: centred, end-aligned, single column, right-to-left');
paragraph(
	'p_wrap',
	'Wrap detection reads the flow direction from the first two nodes and asks whether the next node lies further along it on both edges. The centred and end-aligned rows use mixed widths, so the last row starts right of where the previous row ended its first item: the leading edge alone read that as no wrap. The last two rows run right to left, by writing direction and by flex-direction.',
	true
);
const wraps: Array<[string, number, boolean, string, string, boolean]> = [
	['wrap_center', 3, true, 'center', 'ltr', false],
	['wrap_end', 3, true, 'end', 'ltr', false],
	['wrap_single', 1, false, 'start', 'ltr', false],
	['wrap_rtl', 3, false, 'start', 'rtl', false],
	['wrap_reverse', 3, false, 'start', 'ltr', true]
];
for (const [id, columns, mixed, align, dir, reverse] of wraps) {
	const count = mixed ? 4 : columns === 1 ? 3 : 5;
	const cells: string[] = [];
	for (let i = 1; i <= count; i++) {
		cells.push(add({ id: `${id}_${i}`, type: 'cell', content: t(`${align} ${i}`) }));
	}
	add({ id, type: 'wrap', columns, mixed, align, dir, reverse, cells: arr(cells) }, true);
}

add({ id: 'playground_1', type: 'playground', body: arr(body) });

export const playground_doc: Document = {
	document_id: 'playground_1',
	nodes
};
