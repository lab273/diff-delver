/**
 * What a key pressed on a Delve's page does: the guards every shortcut
 * passes, in order, and then the page's command for its `KeyAction`. The page
 * gives the commands, one for every action, so a shortcut added to `keys.ts`
 * without one does not compile.
 */

import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import {
	actsOnRepeat,
	isFindKey,
	shortcutOf,
	type HeldShortcut,
	type KeyAction,
	type KeyPress
} from './keys.ts';

/** The page's command for each shortcut. */
export type KeyCommands = { readonly [Action in KeyAction]: () => void };

/** A key pressed down, as the page reads it. */
export interface KeyDown extends KeyPress {
	/** Whether it is a repeat of a key held down. */
	readonly repeat: boolean;
	/** Whether it was pressed in the search box, where the browser's own find is left to it. */
	readonly inSearchBox: boolean;
}

/** What the page gives the keys. */
export interface KeyPage {
	/** The shortcut whose key is held down. */
	readonly held: HeldShortcut;
	/**
	 * The commands, or undefined while the page takes no shortcuts: before it
	 * shows a Delve, and while a dialog is open.
	 */
	readonly commands: () => KeyCommands | undefined;
	/** The finished review the page shows the Delve as of, if any. */
	readonly asOf: () => ReviewNumber | undefined;
	/** Says something to the reader, as the page's announcements do. */
	readonly say: (words: string) => void;
}

/** The keys that change the Delve, which do nothing as of a finished review. */
export const CHANGES: ReadonlySet<KeyAction> = new Set<KeyAction>([
	'mark-reviewed',
	'comment',
	'flag',
	'ask',
	'overall-review'
]);

/**
 * Does what a key pressed down asks of the page, if anything, and says
 * whether the page took the key, so the browser does nothing more with it.
 */
export function pressKey(press: KeyDown, page: KeyPage): boolean {
	if (page.held.drops(press)) return true;
	const commands = page.commands();
	if (commands === undefined) return false;
	if (isFindKey(press, press.inSearchBox)) {
		commands.search();
		return true;
	}
	const action = shortcutOf(press);
	if (action === undefined) return false;
	if (press.repeat && !actsOnRepeat(action)) return true;
	if (!press.repeat) page.held.done(press.key);
	const asOf = page.asOf();
	if (asOf !== undefined && CHANGES.has(action)) {
		page.say(
			`This is the Delve as of review ${String(asOf)}, which cannot be changed. Go back to the current version to change it.`
		);
		return true;
	}
	commands[action]();
	return true;
}
