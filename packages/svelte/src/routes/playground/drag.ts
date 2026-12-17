/**
 * Pointer drag for the playground's placement components (pins, notes).
 * Captures the pointer on the handle, reports the offset from the start
 * point on every move and calls `on_end` with the final offset on release.
 * The default action is prevented so the contenteditable canvas does not
 * start a text selection. A synthetic event (tests driving the page) has no
 * active pointer to capture; the handle still receives the events dispatched
 * to it.
 */
export function start_drag(
	event: PointerEvent,
	on_move: (dx: number, dy: number) => void,
	on_end: (dx: number, dy: number) => void
) {
	const handle = event.currentTarget as HTMLElement;
	const start_x = event.clientX;
	const start_y = event.clientY;
	let dx = 0;
	let dy = 0;
	try {
		handle.setPointerCapture(event.pointerId);
	} catch {
		/* no capture */
	}
	const move = (e: PointerEvent) => {
		dx = e.clientX - start_x;
		dy = e.clientY - start_y;
		on_move(dx, dy);
	};
	const end = () => {
		handle.removeEventListener('pointermove', move);
		handle.removeEventListener('pointerup', end);
		handle.removeEventListener('pointercancel', end);
		on_end(dx, dy);
	};
	handle.addEventListener('pointermove', move);
	handle.addEventListener('pointerup', end);
	handle.addEventListener('pointercancel', end);
	event.preventDefault();
}
