/**
 * The next unread thing, with the agent's writing among it (DESIGN 8.1): the
 * overview, then each group's summary, then its panel of Declarations changed
 * (DESIGN 8.7), before its parts. A panel waits while it is unread and
 * something of its own group waits, as it lists that group's declarations. A summary waits while
 * it is unread and something of its section still waits, in its own group or,
 * with tests apart, in its Tests group, so what is left to read is the same
 * however tests are shown; the overview while
 * anything does, so finishing a section by its tick never leaves its summary
 * behind to read, and nothing waits once everything is reviewed.
 *
 * Groups are the page's, in reading order, each a run of parts; a group with
 * a summary names it by `unreadSummary`. With tests apart a section's summary
 * is shown, and so waits, in one group only: the section's or, when only its
 * tests are left of it, its Tests group; a summary named twice counts once.
 */
import { partIndexOf, type PartIndex } from '../part-index.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import { nextWaiting } from './reading-order.ts';
import { countOf, describeChanges } from './words.ts';

/** Where the reader can be: the overview, a group's summary or panel, or a part. */
export type ReadingPlace = HeadPlace | { readonly kind: 'part'; readonly at: PartIndex };

/** The agent's writing as a place to read: its overview, or a group's summary. */
export type WritingPlace =
	{ readonly kind: 'overview' } | { readonly kind: 'summary'; readonly group: number };

/** What is read at the head of the page or of a group, before its parts: the agent's writing, or a panel. */
export type HeadPlace = WritingPlace | { readonly kind: 'declarations'; readonly group: number };

export interface GroupToRead {
	/** Its parts' places in reading order: `first` to `first + count - 1`. */
	readonly first: number;
	readonly count: number;
	/** The section it is of, its own or the one its tests are of, by what names it. */
	readonly section?: string | undefined;
	/** The summary it shows, by what names it, when it has one not read yet. */
	readonly unreadSummary: string | undefined;
	/** Whether its panel of Declarations changed is a step, and not read yet. */
	readonly unreadDeclarations?: boolean;
}

export interface ToRead {
	/** Whether the agent wrote an overview the reader has not read. */
	readonly overviewUnread: boolean;
	readonly groups: readonly GroupToRead[];
	/** Whether each part still waits, in reading order. */
	readonly waiting: readonly boolean[];
}

interface Stop {
	readonly place: ReadingPlace;
	readonly waits: boolean;
}

/** Whether each group's summary waits. */
export function summariesWaiting(toRead: ToRead): readonly boolean[] {
	const waits = toRead.groups.map((group) =>
		toRead.waiting.slice(group.first, group.first + group.count).includes(true)
	);
	const sections = new Set(
		toRead.groups.flatMap(({ section }, i) =>
			section !== undefined && waits[i] === true ? [section] : []
		)
	);
	return toRead.groups.map(
		({ section, unreadSummary }, i) =>
			unreadSummary !== undefined &&
			(waits[i] === true || (section !== undefined && sections.has(section)))
	);
}

function stops(toRead: ToRead): Stop[] {
	const { waiting } = toRead;
	const any = waiting.includes(true);
	const summaries = summariesWaiting(toRead);
	const list: Stop[] = [{ place: { kind: 'overview' }, waits: toRead.overviewUnread && any }];
	for (const [index, group] of toRead.groups.entries()) {
		list.push({
			place: { kind: 'summary', group: index },
			waits: summaries[index] === true
		});
		list.push({
			place: { kind: 'declarations', group: index },
			waits:
				group.unreadDeclarations === true &&
				waiting.slice(group.first, group.first + group.count).includes(true)
		});
		for (let at = group.first; at < group.first + group.count; at += 1) {
			list.push({ place: { kind: 'part', at: partIndexOf(at) }, waits: waiting[at] === true });
		}
	}
	return list;
}

function samePlace(a: ReadingPlace, b: ReadingPlace): boolean {
	switch (a.kind) {
		case 'overview':
			return b.kind === 'overview';
		case 'summary':
		case 'declarations':
			return b.kind === a.kind && b.group === a.group;
		case 'part':
			return b.kind === 'part' && b.at === a.at;
	}
}

/**
 * The next place after `from` that waits, going round past the end to the
 * top, as `nextWaiting` does; with `from` undefined, the first. Undefined
 * when nothing waits.
 */
export function nextUnreadPlace(toRead: ToRead, from?: ReadingPlace): ReadingPlace | undefined {
	const list = stops(toRead);
	const at = from === undefined ? -1 : list.findIndex((stop) => samePlace(stop.place, from));
	const next = nextWaiting(
		list.map((stop) => stop.waits),
		at < 0 ? undefined : partIndexOf(at)
	);
	return next === undefined ? undefined : list[next]?.place;
}

/** What is left to read beside the changes: whether the overview, how many summaries and panels. */
export interface HeadsLeft {
	readonly overview: boolean;
	/** The summaries, counted once each. */
	readonly summaries: number;
	/** The panels of Declarations changed. */
	readonly declarations: number;
}

/** What is left of the agent's writing, counted once each, and of the panels of Declarations changed. */
export function summariesLeft(toRead: ToRead): HeadsLeft {
	const list = stops(toRead);
	const names = new Set<string>();
	let declarations = 0;
	for (const stop of list) {
		if (!stop.waits) continue;
		if (stop.place.kind === 'declarations') declarations += 1;
		if (stop.place.kind !== 'summary') continue;
		const name = toRead.groups[stop.place.group]?.unreadSummary;
		if (name !== undefined) names.add(name);
	}
	return { overview: list[0]?.waits === true, summaries: names.size, declarations };
}

/**
 * What is left to read, with the agent's writing and the panels of
 * Declarations changed apart from the changes: "Left to read: 12 changes, the
 * overview, 2 summaries, 1 list of declarations". Undefined when none of them
 * is left, since the changes alone are said by the progress.
 */
export function describeLeftToRead(changes: number, left: HeadsLeft): ReviewerMessage | undefined {
	const writing = [
		...(left.overview ? ['the overview'] : []),
		...(left.summaries > 0 ? [countOf(left.summaries, 'summary', 'summaries')] : []),
		...(left.declarations > 0
			? [countOf(left.declarations, 'list of declarations', 'lists of declarations')]
			: [])
	];
	if (writing.length === 0) return undefined;
	const items = [...(changes > 0 ? [describeChanges(changes)] : []), ...writing];
	return reviewerMessage(`Left to read: ${items.join(', ')}`);
}
