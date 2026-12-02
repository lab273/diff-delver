import type { Tiny } from '../tiny.ts';

/**
 * What Tailscale, or the system beneath it, said, in its own words, on one
 * line: shown to the reviewer only inside a message that says what it means.
 * Any text is valid; the type records where the text came from.
 */
export type TailscaleWords = Tiny<string, 'TailscaleWords'>;

/** The first line of what was said that is not blank, and not too long, for a message. */
export function firstWords(said: string): TailscaleWords {
	const line = said
		.split('\n')
		.map((text) => text.trim())
		.find((text) => text !== '');
	if (line === undefined) return 'it said nothing' as TailscaleWords;
	return (line.length > 200 ? `${line.slice(0, 199)}…` : line) as TailscaleWords;
}
