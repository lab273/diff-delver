/**
 * The file reader's way from a changed line to its change in the diff, for
 * browser specs: on the Delve's current version, open, the line's number
 * opens its menu, Comment, Flag and Show the change; on another version, or a
 * closed Delve, the number goes to the change itself.
 */
import { expect, type Locator } from '@playwright/test';

/** The number of a changed line in the reader, whichever it does. */
export function changedNumber(reader: Locator, line: number): Locator {
	return reader
		.getByRole('button', { name: `Comment on or flag line ${String(line)}, changed in this Delve` })
		.or(reader.getByRole('button', { name: `Show change at line ${String(line)} in the diff` }));
}

/** Goes from a changed line in the reader to its change in the diff. */
export async function showChange(reader: Locator, line: number): Promise<void> {
	const number = changedNumber(reader, line);
	await expect(number).toBeVisible();
	const menu = (await number.getAttribute('aria-label'))?.startsWith('Comment') === true;
	await number.click();
	if (menu) await reader.getByRole('button', { name: 'Show the change', exact: true }).click();
}
