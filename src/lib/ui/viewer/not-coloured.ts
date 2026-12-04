/** What a part, or a file the changes since show apart, says when its code is not coloured. */
import type { PlainBecause } from './viewer.svelte.ts';

/** Why a file's code is shown plain although colours were asked for. */
export function notColouredText(because: PlainBecause): string {
	switch (because) {
		case 'large':
			return 'Not coloured: this file is too large to colour.';
		case 'minified':
			return 'Not coloured: its lines are too long to colour.';
		case 'failed':
			return 'Not coloured: its colours could not be worked out.';
	}
}
