/**
 * What the page holds of each part of a Delve while a person reads: its
 * blocks of lines, the lines opened around its changes, and its colours.
 * The viewer (`viewer.svelte.ts`) makes and changes them; the search, the
 * bookmark and the lines' components read them from here, so none of those
 * imports the viewer for its types.
 */
import type { SvelteMap } from 'svelte/reactivity';
import type { PartLines, PartView, PlaceView, ShownLineView } from '#lib/api/schemas.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import type { LineSpan } from '#lib/core/viewer/part-lines.ts';

/** An unchanged line opened in a part, numbered on both sides. */
export interface OpenLine {
	readonly old: LineNumber;
	readonly new: LineNumber;
	readonly text: LineText;
}

export type BlockState =
	| {
			readonly kind: 'hidden';
			readonly old: LineSpan;
			readonly new: LineSpan;
			/** Opened at the top, below the hunk above, in order. */
			top: OpenLine[];
			/** Opened at the bottom, above the hunk below, in order. */
			bottom: OpenLine[];
			/** A bounded stretch opened around a bookmark, between the two edges. */
			bookmark: OpenLine[];
			busy: boolean;
			problem: string;
			/**
			 * When it is the first block of a row that gathers folds next to each
			 * other (`core/viewer/gathered-folds.ts`): whether the person opened that row.
			 */
			gatheredOpen: boolean;
	  }
	| {
			readonly kind: 'hunk';
			readonly heading: LineText;
			readonly lines: readonly ShownLineView[];
			/** Its white-space changes shown although the person hides them elsewhere. */
			showWhiteSpace: boolean;
	  }
	| {
			readonly kind: 'elsewhere';
			/** Its hunk's heading when it is the first block drawn of the part's own hunk; else empty. */
			readonly heading: LineText;
			readonly places: readonly PlaceView[];
			readonly lines: readonly ShownLineView[];
			/** Folded within a hunk of the part's own: its unchanged lines are searched. */
			readonly within: boolean;
			/** Whether its lines are shown here too. */
			shown: boolean;
			/**
			 * When it is the first block of a row that gathers folds next to each
			 * other (`core/viewer/gathered-folds.ts`): whether the person opened that row.
			 */
			gatheredOpen: boolean;
	  };

export type LinesState =
	| { readonly kind: 'waiting' }
	| { readonly kind: 'loading' }
	| { readonly kind: 'failed'; readonly message: string }
	| {
			readonly kind: 'loaded';
			readonly blocks: BlockState[];
			readonly sizes: PartLines['sizes'];
			readonly image: PartLines['image'];
			readonly tooLarge: PartLines['tooLarge'];
			readonly language: PartLines['language'];
	  };

/** The colours of a part's lines that have come, by side and line number. */
export interface LineColours {
	readonly old: SvelteMap<number, readonly ColourRun[]>;
	readonly new: SvelteMap<number, readonly ColourRun[]>;
}

/** Why a part's file is shown plain although colours were asked for, when it is worth saying. */
export type PlainBecause = 'large' | 'minified' | 'failed';

export interface PartState {
	/** Its place in reading order, which its element's id uses. */
	readonly index: PartIndex;
	/** The same for the same part of the same file in any answer: group, step and path. */
	readonly key: string;
	/** The view measures this part while restoring the reader's place. */
	measuring: boolean;
	part: PartView;
	open: boolean;
	/** Whether it is on the screen or near it, so its lines are wanted when open. */
	near: boolean;
	/** For a large part: whether the person asked to see it. */
	showLarge: boolean;
	lines: LinesState;
	/** A tick being saved. */
	busy: boolean;
	/** Why the last tick did not happen, in place. */
	problem: string;
	/** The tick was refused because the diff has a newer version than the page shows. */
	behind: boolean;
	/** The colours of its lines that have come. */
	colours: LineColours;
	/** How many requests for its colours are under way: while any is, its lines say they are busy. */
	colouring: number;
	/** Why it is shown plain although colours were asked for, if it is worth saying. */
	plain: PlainBecause | undefined;
	/**
	 * In the changes since a review: how many of its file's changed lines are no
	 * change of the current version, such as one put back as it was, with
	 * nothing to tick.
	 */
	nothingToTick: number;
}
