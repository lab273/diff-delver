/**
 * What each side of a part's lines is called. In the plain diff the old side
 * is the code before the change and the new side after it. In the changes
 * since a review or a version (DESIGN 6.5) the old side is the code as that
 * review's or version's was, and the new side the code now, so they are named
 * as the view's head names its start: "Review 1" and "Now".
 */
import type { ByteSize } from '../byte-size.tiny.ts';
import type { Side } from '../side.tiny.ts';
import type { SinceStart } from '../since/since-files.ts';
import { describeSinceStart } from '../since/since-view.ts';
import { describeByteSize } from './words.ts';

/** One side's name in each place a part says it. */
export interface SideName {
	/** On its own, as a heading or a caption: "Before", "Review 1", "Now". */
	readonly heading: string;
	/** Within a sentence: "before", "in review 1", "now". */
	readonly inSentence: string;
	/** The heading of its line numbers: "Line before", "Line in review 1". */
	readonly line: string;
	/** The heading of its + and − column: "Change before", "Change in review 1". */
	readonly change: string;
}

export type SideNames = Readonly<Record<Side, SideName>>;

function named(heading: string, inSentence: string): SideName {
	return { heading, inSentence, line: `Line ${inSentence}`, change: `Change ${inSentence}` };
}

const PLAIN: SideNames = { old: named('Before', 'before'), new: named('After', 'after') };

/** The names of both sides: of the plain diff, or, given where they start, of the changes since. */
export function sideNames(since: SinceStart | undefined): SideNames {
	if (since === undefined) return PLAIN;
	const start = describeSinceStart(since);
	return {
		old: named(`${start.charAt(0).toUpperCase()}${start.slice(1)}`, `in ${start}`),
		new: named('Now', 'now')
	};
}

/**
 * A binary file's size on each side it has, for "A binary file, so it is not
 * shown as text: …": "4 KB before, 3.9 KB after", or one size alone.
 */
export function describeSizes(
	sizes: Readonly<Record<Side, ByteSize | null>>,
	names: SideNames
): string {
	if (sizes.old !== null && sizes.new !== null) {
		return `${describeByteSize(sizes.old)} ${names.old.inSentence}, ${describeByteSize(sizes.new)} ${names.new.inSentence}`;
	}
	if (sizes.new !== null) return describeByteSize(sizes.new);
	if (sizes.old !== null) return describeByteSize(sizes.old);
	return 'its size is not known';
}
