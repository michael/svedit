/**
 * Geometry for revealing a selection: where the caret is, and the band in
 * which something counts as visible.
 *
 * The reveal band of an element is what is left of the screen after every
 * clipping ancestor, the window and the visual viewport (which the iOS
 * keyboard shrinks) have cut it down, each minus its `scroll-padding`.
 * Hosts declare floating chrome such as a bottom toolbar with
 * `scroll-padding` on the scroller (or on the root element for the page),
 * and reveals keep the caret clear of it.
 */

import { char_to_utf16_offset, get_char_length } from './utils.js';

export type RevealBand = {
	left: number;
	top: number;
	right: number;
	bottom: number;
};

const SCROLLABLE = /^(auto|scroll|hidden)$/;

function resolve_padding(value: string, scrollport_size: number): number {
	// `auto` resolves to 0, percentages against the scrollport
	if (value.endsWith('%')) return ((parseFloat(value) || 0) / 100) * scrollport_size;
	return parseFloat(value) || 0;
}

function inset_by_scroll_padding(
	band: RevealBand,
	style: CSSStyleDeclaration,
	width: number,
	height: number
): RevealBand {
	return {
		left: band.left + resolve_padding(style.scrollPaddingLeft, width),
		top: band.top + resolve_padding(style.scrollPaddingTop, height),
		right: band.right - resolve_padding(style.scrollPaddingRight, width),
		bottom: band.bottom - resolve_padding(style.scrollPaddingBottom, height)
	};
}

function intersect(a: RevealBand, b: RevealBand): RevealBand {
	return {
		left: Math.max(a.left, b.left),
		top: Math.max(a.top, b.top),
		right: Math.min(a.right, b.right),
		bottom: Math.min(a.bottom, b.bottom)
	};
}

/**
 * The ancestors of `el` (itself included) that clip and scroll their
 * content, innermost first. The document scroller is left out: the window
 * stands for it. Elements without overflow are skipped before their style
 * is read, so the walk stays cheap on every keystroke.
 */
function scroll_containers(el: Element | null): HTMLElement[] {
	const result: HTMLElement[] = [];
	const root = document.scrollingElement ?? document.documentElement;
	for (
		let current = el as HTMLElement | null;
		current && current !== root && current !== document.body;
		current = current.parentElement
	) {
		if (current.scrollHeight <= current.clientHeight && current.scrollWidth <= current.clientWidth)
			continue;
		const style = getComputedStyle(current);
		if (SCROLLABLE.test(style.overflowX) || SCROLLABLE.test(style.overflowY)) result.push(current);
	}
	return result;
}

/** A scroll container's scrollport (its padding box) minus its scroll-padding. */
function scrollport_band(scroller: HTMLElement): RevealBand {
	const rect = scroller.getBoundingClientRect();
	const left = rect.left + scroller.clientLeft;
	const top = rect.top + scroller.clientTop;
	return inset_by_scroll_padding(
		{ left, top, right: left + scroller.clientWidth, bottom: top + scroller.clientHeight },
		getComputedStyle(scroller),
		scroller.clientWidth,
		scroller.clientHeight
	);
}

/**
 * The window viewport cut down to the visual viewport, minus the root's
 * scroll-padding. The padding is taken off the visible edges, so a toolbar
 * that rides on top of the keyboard is covered by it.
 */
function viewport_band(): RevealBand {
	const root = document.documentElement;
	let band: RevealBand = { left: 0, top: 0, right: root.clientWidth, bottom: root.clientHeight };
	const vv = window.visualViewport;
	if (vv) {
		band = intersect(band, {
			left: vv.offsetLeft,
			top: vv.offsetTop,
			right: vv.offsetLeft + vv.width,
			bottom: vv.offsetTop + vv.height
		});
	}
	const scroller = document.scrollingElement ?? root;
	return inset_by_scroll_padding(
		band,
		getComputedStyle(scroller),
		root.clientWidth,
		root.clientHeight
	);
}

/**
 * The reveal band for content inside `container`: every scroll container
 * from `container` outward, the window and the visual viewport, each minus
 * its scroll-padding.
 */
export function get_reveal_band(container: Element | null): RevealBand {
	let band = viewport_band();
	for (const scroller of scroll_containers(container))
		band = intersect(band, scrollport_band(scroller));
	return band;
}

/** Whether any part of `rect` lies inside `band`. */
export function intersects_band(rect: DOMRect, band: RevealBand): boolean {
	return (
		rect.bottom > band.top &&
		rect.top < band.bottom &&
		rect.right > band.left &&
		rect.left < band.right
	);
}

/** Whether any part of an element's border box is inside its reveal band. */
export function is_in_reveal_band(el: Element | null | undefined): boolean {
	if (!el) return false;
	return intersects_band(el.getBoundingClientRect(), get_reveal_band(el.parentElement));
}

/**
 * The scroll that brings [start, end] inside [min, max] by the smallest
 * amount, 0 when it already is. A span longer than the band keeps its
 * start in view.
 */
function minimal_delta(start: number, end: number, min: number, max: number): number {
	if (start < min) return whole_pixels(start - min);
	if (end <= max) return 0;
	// A span longer than the band: rounding up would push its start out
	if (start - min < end - max) return Math.floor(start - min + 0.01);
	return whole_pixels(end - max);
}

/**
 * A scroll rounded away from zero to whole pixels: Safari scrolls by whole
 * pixels and drops the fraction, which left a caret half a pixel outside
 * the band. A hundredth of a pixel is taken for rounding noise, not a scroll.
 */
function whole_pixels(delta: number): number {
	return delta > 0 ? Math.ceil(delta - 0.01) : Math.floor(delta + 0.01);
}

/**
 * Scrolls every scroll container from `container` outward, then the
 * window, by the smallest amount that brings the rect `measure` returns
 * inside each one's reveal band. The rect is measured again after each
 * step. A scroller that cannot move far enough leaves the rest to the
 * scrollers around it. Scrolls are instant, so a smooth `scroll-behavior`
 * does not leave the next step measuring mid-animation.
 */
export function reveal_rect(measure: () => DOMRect | null, container: Element | null): void {
	for (const scroller of scroll_containers(container)) {
		const rect = measure();
		if (!rect) return;
		const band = scrollport_band(scroller);
		const dx = minimal_delta(rect.left, rect.right, band.left, band.right);
		const dy = minimal_delta(rect.top, rect.bottom, band.top, band.bottom);
		if (dx || dy) scroller.scrollBy({ left: dx, top: dy, behavior: 'instant' });
	}
	const rect = measure();
	if (!rect) return;
	const band = viewport_band();
	const dx = minimal_delta(rect.left, rect.right, band.left, band.right);
	const dy = minimal_delta(rect.top, rect.bottom, band.top, band.bottom);
	if (dx || dy) window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
}

/**
 * The screen rect of a caret at a text offset, or null when there is no
 * geometry (an element offset, such as in empty text, or an offset past
 * the text's end). A collapsed range's own rect is empty in Safari, so a
 * zero-height result is replaced by the edge of the adjacent grapheme.
 * At a soft line wrap that edge can sit on the neighbouring line, which is
 * close enough for a reveal.
 */
export function get_caret_rect(node: Node, offset: number): DOMRect | null {
	if (node.nodeType !== Node.TEXT_NODE || !node.isConnected) return null;
	const text = (node as Text).data;
	if (offset < 0 || offset > text.length) return null;
	const range = document.createRange();
	range.setStart(node, offset);
	range.collapse(true);
	const rect = range.getBoundingClientRect();
	if (rect.height > 0) return rect;
	if (offset < text.length) {
		range.setEnd(node, offset + char_to_utf16_offset(text.slice(offset), 1));
		const next = range.getBoundingClientRect();
		if (next.height > 0) return new DOMRect(next.left, next.top, 0, next.height);
	}
	if (offset > 0) {
		const before = text.slice(0, offset);
		range.setStart(node, char_to_utf16_offset(before, get_char_length(before) - 1));
		range.setEnd(node, offset);
		const previous = range.getBoundingClientRect();
		if (previous.height > 0) return new DOMRect(previous.right, previous.top, 0, previous.height);
	}
	return null;
}
