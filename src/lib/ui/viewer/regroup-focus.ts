/**
 * The keyboard, kept through a diff drawn again with tests shown another way
 * (DESIGN 4.4): what had it, as a place of the diff or its outline, and the
 * control that is the same place's now, so a key pressed next does what it
 * would have done.
 */
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import { parsePartIndex } from '#lib/core/part-index.tiny.ts';
import { markedLine, type BookmarkLine } from './bookmark.ts';
import type { GroupInfo, Viewer } from './viewer.svelte.ts';
import type { PartState } from './part-state.ts';

export type HeldFocus =
	/** A control of a part: a line's number, its Reviewed box, or any other. */
	| {
			readonly kind: 'part';
			readonly part: PartState;
			readonly control: 'line' | 'tick' | 'other';
			readonly line: BookmarkLine | null;
	  }
	/** A group's head: its All reviewed box, the agent's writing, or anything else of it. */
	| {
			readonly kind: 'head';
			readonly group: GroupInfo;
			readonly control: 'tick' | 'summary' | 'look-for' | 'other';
	  }
	/** The outline: a group's link or its Files button, or a file's link. */
	| {
			readonly kind: 'outline';
			readonly group: GroupInfo | undefined;
			readonly part: PartState | undefined;
			readonly control: 'files' | 'link';
	  };

function isTick(element: Element): boolean {
	return element instanceof HTMLInputElement && element.type === 'checkbox';
}

/** What of the diff or its outline has the keyboard, as `shown` draws it. */
export function heldFocus(shown: Viewer, active: Element | null): HeldFocus | undefined {
	if (active === null) return undefined;
	const partWith = (id: string): PartState | undefined => {
		const index = parsePartIndex(Number(id.replace(/^#?part-/, '')));
		return index.ok ? shown.parts[index.value] : undefined;
	};
	const groupWith = (anchor: string | undefined): GroupInfo | undefined =>
		shown.groups.find((g) => g.anchor === anchor);
	const article = active.closest('article.part');
	const part = article === null ? undefined : partWith(article.id);
	if (part !== undefined) {
		const line = active.closest('[data-reading-line]');
		const control = line !== null ? 'line' : isTick(active) ? 'tick' : 'other';
		return { kind: 'part', part, control, line: line === null ? null : markedLine(line) };
	}
	const group = groupWith(active.closest('section.group')?.id);
	if (group !== undefined) {
		const control = isTick(active)
			? 'tick'
			: active.id === `${group.anchor}-summary`
				? 'summary'
				: active.id === `${group.anchor}-look-for`
					? 'look-for'
					: 'other';
		return { kind: 'head', group, control };
	}
	const outline = active.closest('nav[aria-label="Sections"]');
	if (outline === null) return undefined;
	const href = active.closest('a')?.getAttribute('href') ?? '';
	const files = active.getAttribute('aria-controls');
	const file = href.startsWith('#part-') ? partWith(href) : undefined;
	const anchor =
		files?.replace(/-files$/, '') ??
		(href.startsWith('#group-') ? href.slice(1) : undefined) ??
		active.closest('li')?.querySelector('a')?.getAttribute('href')?.slice(1);
	return {
		kind: 'outline',
		group: file === undefined ? groupWith(anchor) : shown.groupOfPart(file.index),
		part: file,
		control: files === null ? 'link' : 'files'
	};
}

/**
 * What has the same place in `next`, which is drawn. `at` is the part that
 * holds the one that had the keyboard, if any does.
 */
export function focusNow(
	shown: Viewer,
	next: Viewer,
	held: HeldFocus,
	at: PartIndex | undefined
): HTMLElement | null {
	const byId = (id: string): HTMLElement | null => document.getElementById(id);
	const inOutline = (selector: string): HTMLElement | null =>
		document.querySelector(`nav[aria-label="Sections"] ${selector}`);
	const was = held.kind === 'part' ? undefined : held.group;
	const group = was === undefined ? undefined : next.groupAcross(shown, was.id);
	switch (held.kind) {
		case 'part': {
			if (at === undefined) return null;
			const part = byId(`part-${String(at)}`);
			const heading = byId(`${next.groupOfPart(at)?.anchor ?? ''}-heading`);
			const same = next.parts[at]?.part.path === held.part.part.path;
			if (held.control === 'tick') {
				// Never the button that opens and closes it, which the same key would press.
				return (
					(same ? part?.querySelector<HTMLElement>('header input[type=checkbox]') : null) ?? heading
				);
			}
			const line =
				held.line === null
					? null
					: part?.querySelector<HTMLElement>(
							`button.pick-line[data-reading-line="${held.line.side}:${String(held.line.line)}"]`
						);
			return line ?? byId(`part-${String(at)}-toggle`) ?? heading;
		}
		case 'head': {
			if (group === undefined) return null;
			const heading = byId(`${group.anchor}-heading`);
			if (held.control === 'tick') {
				const box = '.group-head input[type=checkbox]';
				return byId(group.anchor)?.querySelector<HTMLElement>(box) ?? heading;
			}
			return held.control === 'other'
				? heading
				: (byId(`${group.anchor}-${held.control}`) ?? heading);
		}
		case 'outline': {
			const now = held.part === undefined ? undefined : next.nearestPart(held.part);
			const file = now === undefined ? null : inOutline(`a[href="#part-${String(now)}"]`);
			const anchor =
				(now === undefined ? undefined : next.groupOfPart(now)?.anchor) ?? group?.anchor ?? '';
			const link = inOutline(`a[href="#${CSS.escape(anchor)}"]`);
			return held.control === 'files'
				? (inOutline(`[aria-controls="${CSS.escape(`${anchor}-files`)}"]`) ?? link)
				: (file ?? link);
		}
	}
}
