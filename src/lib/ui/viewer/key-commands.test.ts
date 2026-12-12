/**
 * A key pressed on a Delve's page does its shortcut's command once it has
 * passed every guard: not while typing, a held key only to move, never a
 * change as of a finished review, and nothing while the page takes no keys.
 */
import { describe, expect, it } from 'vitest';
import { parseReviewNumber, type ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { CHANGES, pressKey, type KeyCommands, type KeyDown } from './key-commands.ts';
import { HeldShortcut, SHORTCUTS, type KeyAction, type KeyPress } from './keys.ts';

const BUTTON: KeyPress['target'] = { tagName: 'BUTTON' };
const FIELD: KeyPress['target'] = { tagName: 'INPUT', type: 'search' };

function down(key: string, how: Partial<KeyDown> = {}): KeyDown {
	return {
		key,
		ctrlKey: false,
		altKey: false,
		metaKey: false,
		target: BUTTON,
		repeat: false,
		inSearchBox: false,
		...how
	};
}

/** A page that records the commands done and what it said. */
function page({ takesKeys = true, asOf }: { takesKeys?: boolean; asOf?: ReviewNumber } = {}) {
	const done: KeyAction[] = [];
	const said: string[] = [];
	const does = (action: KeyAction) => () => {
		done.push(action);
	};
	// Written out, so an action added to keys.ts without a command here does not compile.
	const commands: KeyCommands = {
		'next-part': does('next-part'),
		'previous-part': does('previous-part'),
		'next-unread': does('next-unread'),
		'mark-reviewed': does('mark-reviewed'),
		'toggle-open': does('toggle-open'),
		comment: does('comment'),
		flag: does('flag'),
		ask: does('ask'),
		names: does('names'),
		'next-flag': does('next-flag'),
		'next-thread': does('next-thread'),
		'whole-file': does('whole-file'),
		'only-unreviewed': does('only-unreviewed'),
		'side-by-side': does('side-by-side'),
		'tests-apart': does('tests-apart'),
		'changes-since': does('changes-since'),
		'white-space': does('white-space'),
		'agent-notes': does('agent-notes'),
		'compare-images': does('compare-images'),
		'markdown-view': does('markdown-view'),
		bookmark: does('bookmark'),
		'return-to-bookmark': does('return-to-bookmark'),
		search: does('search'),
		'open-file': does('open-file'),
		'other-delves': does('other-delves'),
		'overall-review': does('overall-review'),
		help: does('help')
	};
	const held = new HeldShortcut();
	return {
		done,
		said,
		held,
		commands,
		page: {
			held,
			commands: () => (takesKeys ? commands : undefined),
			asOf: () => asOf,
			say: (words: string) => said.push(words)
		}
	};
}

describe('the keys of a Delve’s page', () => {
	it('do the command of every shortcut’s key, and every command has a key', () => {
		const withKeys = new Set<string>(SHORTCUTS.map((s) => s.action));
		expect(Object.keys(page().commands).filter((action) => !withKeys.has(action))).toEqual([]);
		for (const shortcut of SHORTCUTS) {
			for (const key of shortcut.keys) {
				const world = page();
				expect(pressKey(down(key), world.page)).toBe(true);
				expect(world.done).toEqual([shortcut.action]);
			}
		}
	});

	it('leave a key that is no shortcut, or typed in a field, to the browser', () => {
		const world = page();
		expect(pressKey(down('x'), world.page)).toBe(false);
		expect(pressKey(down('j', { target: FIELD }), world.page)).toBe(false);
		expect(pressKey(down('j', { ctrlKey: true }), world.page)).toBe(false);
		expect(world.done).toEqual([]);
	});

	it('do nothing while the page takes no keys, as with a dialog open', () => {
		const world = page({ takesKeys: false });
		expect(pressKey(down('j'), world.page)).toBe(false);
		expect(pressKey(down('f', { ctrlKey: true }), world.page)).toBe(false);
		expect(world.done).toEqual([]);
	});

	it('open the search for the browser’s find, but leave it the browser’s in the search box', () => {
		const world = page();
		expect(pressKey(down('f', { ctrlKey: true }), world.page)).toBe(true);
		expect(pressKey(down('F', { metaKey: true }), world.page)).toBe(true);
		expect(world.done).toEqual(['search', 'search']);
		expect(pressKey(down('f', { ctrlKey: true, inSearchBox: true }), world.page)).toBe(false);
		expect(world.done).toEqual(['search', 'search']);
	});

	it('repeat only moving while a key is held, taking the other repeats', () => {
		const world = page();
		expect(pressKey(down('j', { repeat: true }), world.page)).toBe(true);
		expect(pressKey(down('r', { repeat: true }), world.page)).toBe(true);
		expect(world.done).toEqual(['next-part']);
	});

	it('drop the repeats of a held key in the field its shortcut opened', () => {
		const world = page();
		expect(pressKey(down('/'), world.page)).toBe(true);
		expect(pressKey(down('/', { repeat: true, target: FIELD }), world.page)).toBe(true);
		expect(world.done).toEqual(['search']);
		world.held.released('/');
		expect(pressKey(down('/', { repeat: true, target: FIELD }), world.page)).toBe(false);
	});

	it('change nothing as of a finished review, and say why', () => {
		const review = parseReviewNumber(2);
		if (!review.ok) throw new Error('A review number was refused.');
		const world = page({ asOf: review.value });
		for (const shortcut of SHORTCUTS) {
			for (const key of shortcut.keys) pressKey(down(key), world.page);
		}
		expect(world.done.some((action) => CHANGES.has(action))).toBe(false);
		expect(world.done).toContain('next-part');
		expect(world.said.length).toBe(
			SHORTCUTS.filter((s) => CHANGES.has(s.action)).flatMap((s) => s.keys).length
		);
		expect(world.said[0]).toBe(
			'This is the Delve as of review 2, which cannot be changed. Go back to the current version to change it.'
		);
	});
});
