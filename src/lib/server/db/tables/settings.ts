/**
 * The `settings` table: how the person likes the diff drawn (`core/settings.ts`),
 * one row per setting they have changed; a setting with no row has its
 * default. The only code that sees its rows.
 */
import { z } from 'zod';
import { COMPARE_MODES } from '#lib/core/image/compare-modes.ts';
import { MARKDOWN_VIEWS } from '#lib/core/markdown/markdown-file.ts';
import {
	CODE_FONTS,
	CODE_SPACINGS,
	LINE_NUMBERS,
	DEFAULT_SETTINGS,
	withSetting,
	type SettingChange,
	type ViewSettings
} from '#lib/core/settings.ts';
import { parseRow } from '../columns.ts';
import type { Queries } from '../database.ts';
import type { StoredRowInvalid } from '../database-error.ts';

const row = z.discriminatedUnion('name', [
	z.object({
		name: z.literal('colours'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({ name: z.literal('layout'), value: z.enum(['unified', 'side-by-side']) }),
	z.object({ name: z.literal('tests'), value: z.enum(['with-section', 'apart']) }),
	z.object({
		name: z.literal('hide-white-space'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('search-match-case'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('search-changed-only'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('search-skip-closed'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('overall-review-open'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('agent-notes'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({ name: z.literal('image-compare'), value: z.enum(COMPARE_MODES) }),
	z.object({ name: z.literal('markdown-view'), value: z.enum(MARKDOWN_VIEWS) }),
	z.object({ name: z.literal('code-font'), value: z.enum(CODE_FONTS) }),
	z.object({ name: z.literal('code-spacing'), value: z.enum(CODE_SPACINGS) }),
	z.object({ name: z.literal('line-numbers'), value: z.enum(LINE_NUMBERS) }),
	z.object({
		name: z.literal('narrow-diff-signs'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('declarations'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('check-releases'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	}),
	z.object({
		name: z.literal('names-hint'),
		value: z.enum(['on', 'off']).transform((v) => v === 'on')
	})
]);

/** The names of the settings this diff delver knows. */
const KNOWN_NAMES: ReadonlySet<string> = new Set(
	row.options.map((option) => option.shape.name.value)
);

/** The settings as stored, and the rows of settings it knows that could not be read. */
export interface StoredSettings {
	readonly settings: ViewSettings;
	readonly unreadable: readonly StoredRowInvalid[];
}

/**
 * The settings as stored: the defaults, with each row's change. Each row is
 * read on its own, so one that cannot be read leaves only its own setting at
 * its default: a row of a setting this diff delver does not know, written by a
 * newer one, is passed over, and a row of one it knows whose value does not
 * read is given back as unreadable.
 */
export function readSettings(q: Queries): StoredSettings {
	let settings = DEFAULT_SETTINGS;
	const unreadable: StoredRowInvalid[] = [];
	for (const raw of q.all('SELECT name, value FROM settings ORDER BY name')) {
		const change = parseRow('settings', row, raw);
		if (change.ok) settings = withSetting(settings, change.value);
		else if (typeof raw['name'] === 'string' && KNOWN_NAMES.has(raw['name']))
			unreadable.push(change.error);
	}
	return { settings, unreadable };
}

/** A setting's value as its row holds it. */
function stored(change: SettingChange): string {
	switch (change.name) {
		case 'colours':
		case 'hide-white-space':
		case 'search-match-case':
		case 'search-changed-only':
		case 'search-skip-closed':
		case 'overall-review-open':
		case 'agent-notes':
		case 'check-releases':
		case 'names-hint':
		case 'narrow-diff-signs':
		case 'declarations':
			return change.value ? 'on' : 'off';
		case 'layout':
		case 'tests':
		case 'image-compare':
		case 'markdown-view':
		case 'code-font':
		case 'code-spacing':
		case 'line-numbers':
			return change.value;
	}
}

/** Stores one setting, replacing what was stored for it. */
export function writeSetting(q: Queries, change: SettingChange): void {
	q.run(
		'INSERT INTO settings (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value',
		change.name,
		stored(change)
	);
}
