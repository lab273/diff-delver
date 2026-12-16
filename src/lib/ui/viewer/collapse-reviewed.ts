import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import { whenReaderMoves } from './reader-input.ts';

/** Close the visible outgoing part while the page keeps it mounted. */
export function collapseReviewedPart(at: PartIndex, stickyTop: number): Animation | undefined {
	const element = document.getElementById(`part-${at}-body`);
	return element === null ? undefined : collapseReviewed(element, stickyTop);
}

export function collapseReviewed(element: HTMLElement, stickyTop: number): Animation | undefined {
	if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
	const article = element.parentElement;
	if (article === null) return;
	const box = element.getBoundingClientRect();
	if (box.height === 0 || box.bottom <= stickyTop || box.top >= window.innerHeight) return;

	const animation = element.animate(
		[
			{ boxSizing: 'border-box', height: `${box.height}px` },
			{
				boxSizing: 'border-box',
				height: '0px'
			}
		],
		{ duration: 160, easing: 'ease-out', fill: 'forwards' }
	);
	const header = article.querySelector('header');
	const start = article.getBoundingClientRect();
	if (header !== null && start.top < stickyTop && start.bottom > stickyTop) {
		// When already inside a long diff, follow its sticky header upward as the
		// bottom closes in. Keep the compact header at the reading edge.
		const height = header.getBoundingClientRect().height;
		let frame = requestAnimationFrame(keepHeader);
		const stop = whenReaderMoves(window, () => {
			cancelAnimationFrame(frame);
		});
		function keepHeader(): void {
			const bounds = article?.getBoundingClientRect();
			if (bounds === undefined) return;
			const shift = Math.min(stickyTop - bounds.top, stickyTop + height - bounds.bottom);
			if (shift > 0) window.scrollBy(0, -shift);
			if (animation.playState === 'running') frame = requestAnimationFrame(keepHeader);
		}
		const cleanup = (): void => {
			cancelAnimationFrame(frame);
			stop();
		};
		animation.addEventListener('cancel', cleanup, { once: true });
	}
	return animation;
}
