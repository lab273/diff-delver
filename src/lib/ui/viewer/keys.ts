/**
 * The diff page's keyboard shortcuts (DESIGN 1.1 commitments 5 and 10, 8.3).
 * Each is a faster way to a control the page also shows, and each key is one
 * people know from other tools where one exists: `j` and `k` (and `]` and `[`)
 * to the next and previous file, as in GitLab and Gmail; `r` to mark reviewed
 * and go on to the next file waiting, as in Gerrit; `o` to open or close, as
 * in Gmail; `c` to comment, as in Gerrit and GitLab; `f` to flag lines to
 * look at again, and `F` to go from flag to flag, as `b` and `B` do for the
 * bookmark; `p` to go to the next open comment from a previous review; `q`
 * to ask the agent about lines; `g`, for go to definition, for the names a
 * line uses, to see where one is defined; `d` to open another
 * Delve; `v`, for review, to write the overall review; `a` to hide or show
 * the agent's notes; `m` to draw Markdown files rendered or as their
 * source; `T` to show tests apart or with their section; `C` to
 * show only the changes since the last review, or the whole diff; `?` for
 * this list, as on GitHub. They never fire while the person types in a field, nor with
 * Control, Alt or Meta held, so the browser's and the system's own keys still
 * work.
 */

export type KeyAction =
	| 'next-part'
	| 'previous-part'
	| 'next-unread'
	| 'mark-reviewed'
	| 'toggle-open'
	| 'comment'
	| 'flag'
	| 'ask'
	| 'names'
	| 'next-flag'
	| 'next-thread'
	| 'whole-file'
	| 'only-unreviewed'
	| 'side-by-side'
	| 'tests-apart'
	| 'changes-since'
	| 'white-space'
	| 'agent-notes'
	| 'compare-images'
	| 'markdown-view'
	| 'bookmark'
	| 'return-to-bookmark'
	| 'search'
	| 'open-file'
	| 'other-delves'
	| 'overall-review'
	| 'help';

/** What a shortcut is for: the help lists them by it, in this order. */
export const SHORTCUT_PURPOSES = [
	{ purpose: 'read', heading: 'Go through the diff' },
	{ purpose: 'write', heading: 'Review it' },
	{ purpose: 'view', heading: 'Change what is shown' },
	{ purpose: 'find', heading: 'Find and open' }
] as const;

/** Each shortcut, as the help lists it. */
export const SHORTCUTS: readonly {
	readonly keys: readonly string[];
	/** Keys held with Control or Command that do the same, as the list shows them. */
	readonly chords?: readonly string[];
	readonly does: string;
	readonly action: KeyAction;
	readonly purpose: (typeof SHORTCUT_PURPOSES)[number]['purpose'];
}[] = [
	{
		keys: ['n'],
		does: 'Go to the next thing you have not read: a file you have not reviewed, or the agent’s summary before it',
		action: 'next-unread',
		purpose: 'read'
	},
	{ keys: ['j', ']'], does: 'Go to the next file', action: 'next-part', purpose: 'read' },
	{ keys: ['k', '['], does: 'Go to the previous file', action: 'previous-part', purpose: 'read' },
	{
		keys: ['r'],
		does: 'Mark the file you are on as reviewed and go to the next thing you have not read; on the agent’s summary, only go on. To take the mark off, use the file’s tick box',
		action: 'mark-reviewed',
		purpose: 'write'
	},
	{
		keys: ['o'],
		does: 'Show or hide the changes of the file you are on',
		action: 'toggle-open',
		purpose: 'view'
	},
	{
		keys: ['c'],
		does: 'Comment on the line you are on. From anywhere else, go to the lines of the file you are on: the arrow keys move between lines, and Shift with them takes several',
		action: 'comment',
		purpose: 'write'
	},
	{
		keys: ['f'],
		does: 'Flag the line you are on, or the lines taken, to look at again. From anywhere else, go to the lines of the file you are on',
		action: 'flag',
		purpose: 'write'
	},
	{ keys: ['F'], does: 'Go to the next flag', action: 'next-flag', purpose: 'write' },
	{
		keys: ['p'],
		does: 'Go to the next comment from a previous review that is still open, to reply to it or resolve it',
		action: 'next-thread',
		purpose: 'write'
	},
	{
		keys: ['q'],
		does: 'Ask the agent about the line you are on, or the lines taken. From anywhere else, go to the lines of the file you are on',
		action: 'ask',
		purpose: 'write'
	},
	{
		keys: ['g'],
		does: 'Show the names used on the line you are on, to see where one is defined. From anywhere else, go to the lines of the file you are on',
		action: 'names',
		purpose: 'find'
	},
	{
		keys: ['e'],
		does: 'Show the whole file you are on, or only its changes',
		action: 'whole-file',
		purpose: 'view'
	},
	{
		keys: ['u'],
		does: 'Show only what you have not reviewed, or everything',
		action: 'only-unreviewed',
		purpose: 'view'
	},
	{
		keys: ['s'],
		does: 'Show changes side by side, or in one column',
		action: 'side-by-side',
		purpose: 'view'
	},
	{
		keys: ['T'],
		does: 'Show tests apart from the sections they are in, or with them',
		action: 'tests-apart',
		purpose: 'view'
	},
	{
		keys: ['C'],
		does: 'Show only what changed since your last review, or since the version before, or the whole diff again',
		action: 'changes-since',
		purpose: 'view'
	},
	{
		keys: ['w'],
		does: 'Hide changes that only change white space, or show them',
		action: 'white-space',
		purpose: 'view'
	},
	{
		keys: ['a'],
		does: 'Hide the agent’s notes, or show them again',
		action: 'agent-notes',
		purpose: 'view'
	},
	{
		keys: ['i'],
		does: 'Compare changed images another way: side by side, with a slider, in onion skin, or by the pixels that changed',
		action: 'compare-images',
		purpose: 'view'
	},
	{
		keys: ['m'],
		does: 'Draw changed Markdown files rendered, as GitHub shows them, or as their source',
		action: 'markdown-view',
		purpose: 'view'
	},
	{
		keys: ['/'],
		chords: ['Ctrl+F'],
		does: 'Search the diff, or the whole repository when that is chosen under the search box. In the diff, Enter and Shift+Enter go from match to match; in the whole repository, Enter goes to the lines found and the arrow keys move among them. Escape closes the search. In the search box, Ctrl+F (Command+F on a Mac) is the browser’s own find',
		action: 'search',
		purpose: 'find'
	},
	{ keys: ['t'], does: 'Open a file by name', action: 'open-file', purpose: 'find' },
	{ keys: ['b'], does: 'Bookmark where you are reading', action: 'bookmark', purpose: 'read' },
	{ keys: ['B'], does: 'Return to your bookmark', action: 'return-to-bookmark', purpose: 'read' },
	{
		keys: ['d'],
		does: 'Open another Delve, or something new in this repository',
		action: 'other-delves',
		purpose: 'find'
	},
	{
		keys: ['v'],
		does: 'Write your overall review of the change, at the foot of the page, or put it away',
		action: 'overall-review',
		purpose: 'write'
	},
	{ keys: ['?'], does: 'Show these shortcuts', action: 'help', purpose: 'find' }
];

const BY_KEY: ReadonlyMap<string, KeyAction> = new Map(
	SHORTCUTS.flatMap((s) => s.keys.map((key) => [key, s.action] as const))
);

/** What a key press is, as far as the shortcuts care. */
export interface KeyPress {
	readonly key: string;
	readonly ctrlKey: boolean;
	readonly altKey: boolean;
	readonly metaKey: boolean;
	/** The element it was pressed in: what has focus. */
	readonly target: {
		readonly tagName: string;
		readonly type?: string;
		readonly isContentEditable?: boolean;
	} | null;
}

/** A key press as the shortcuts read it. */
export function keyPressOf(event: KeyboardEvent): KeyPress {
	const target = event.target instanceof HTMLElement ? event.target : null;
	return {
		key: event.key,
		ctrlKey: event.ctrlKey,
		altKey: event.altKey,
		metaKey: event.metaKey,
		target:
			target === null
				? null
				: {
						tagName: target.tagName,
						...(target instanceof HTMLInputElement ? { type: target.type } : {}),
						isContentEditable: target.isContentEditable
					}
	};
}

/** Inputs that take no typing, where a letter key means nothing to the control. */
const NOT_TYPED = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range']);

/** Whether the press was made while typing in a field. */
export function inField(target: KeyPress['target']): boolean {
	if (target === null) return false;
	if (target.isContentEditable === true) return true;
	switch (target.tagName.toLowerCase()) {
		case 'textarea':
		case 'select':
			return true;
		case 'input':
			return !NOT_TYPED.has((target.type ?? 'text').toLowerCase());
		default:
			return false;
	}
}

/**
 * Whether a press is the browser's "find in page" (Control+F, or Command+F on
 * a Mac), which opens the diff's search: it finds text in every file of the
 * diff, not only those drawn. Pressed again in the search box it is left to
 * the browser, so its own find is one more press away.
 */
export function isFindKey(
	press: Pick<KeyPress, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>,
	inSearchBox: boolean
): boolean {
	if (inSearchBox || press.altKey || !(press.ctrlKey || press.metaKey)) return false;
	return press.key === 'f' || press.key === 'F';
}

/** The shortcuts that move from file to file, which a key held down repeats. */
const REPEATED: ReadonlySet<KeyAction> = new Set(['next-part', 'previous-part', 'next-unread']);

/**
 * Whether a shortcut acts again on the presses a key held down repeats. Only
 * moving does: no other shortcut acts on a repeat, so holding `r` marks one
 * file, not a file for each repeat, and holding `o` does not open and close a
 * file over and over. A key that puts the focus in a field, as `/`, `v` and
 * `t` do, does not type its repeats there either (`HeldShortcut`).
 */
export function actsOnRepeat(action: KeyAction): boolean {
	return REPEATED.has(action);
}

/** The shortcut a key press asks for, or undefined when it is not one here. */
export function shortcutOf(press: KeyPress): KeyAction | undefined {
	if (press.ctrlKey || press.altKey || press.metaKey) return undefined;
	if (inField(press.target)) return undefined;
	return BY_KEY.get(press.key);
}

/**
 * The key of the shortcut last done, while it is held down. A shortcut that
 * puts the focus in a field, as `/`, `v`, `t`, `c` and `q` do, would otherwise
 * have the presses its held key repeats typed there, since in a field the key
 * is no longer a shortcut: those are dropped, until the key is let go or
 * another is pressed.
 */
export class HeldShortcut {
	#key: string | undefined;

	/** A shortcut was done on a press, not a repeat, of `key`. */
	done(key: string): void {
		this.#key = key;
	}

	/** Whether a key down is a repeat of the held shortcut's key in a field, to be dropped. */
	drops(press: Pick<KeyPress, 'key' | 'target'> & { readonly repeat: boolean }): boolean {
		if (this.#key === undefined) return false;
		if (!press.repeat || press.key !== this.#key) {
			this.#key = undefined;
			return false;
		}
		return inField(press.target);
	}

	/** A key was let go. */
	released(key: string): void {
		if (key === this.#key) this.#key = undefined;
	}
}
