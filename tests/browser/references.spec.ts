import { expect, test, type Locator, type Page } from '@playwright/test';
import { makeJourneyWorld, type JourneyWorld } from '../support/journey-world.ts';

// Finding a definition's references from the peek (DESIGN 8.7), with the
// keyboard and on a phone, which J34 leaves to the reader: Find references
// shows them in the peek's place, the keyboard on the nearest; Escape closes
// it with the keyboard back on the line, and Back closes it too; Show the
// definition goes back to it; a changed line goes to the diff, by its path
// in the diff when the file is renamed; the reader offers it only at the
// definition it went to; and on a phone the list is in the sheet, each line
// a target a finger can take.

const CHECKOUT = 'src/main/kotlin/shop/checkout/Checkout.kt';

/** Opens the shop to explore, with every file of its trees read. */
async function openShop(page: Page): Promise<JourneyWorld> {
	const world = await makeJourneyWorld();
	const shop = await world.repository('kotlin-explore');
	await page.goto((await world.command([], shop)).address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.getByRole('button', { name: /^Declarations changed/ })).toHaveCount(1);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	return world;
}

function line8(page: Page): Locator {
	return page
		.getByRole('article', { name: CHECKOUT })
		.getByRole('button', { name: 'Comment on, flag or ask about line 8, after', exact: false });
}

/** Peeks at `total` on line 8 of the checkout with the keyboard, and finds its references. */
async function referencesToTotal(page: Page): Promise<Locator> {
	await line8(page).focus();
	await page.keyboard.press('g');
	await page
		.getByRole('group', { name: 'Names on After, line 8', exact: false })
		.getByRole('button', { name: 'total', exact: true })
		.press('Enter');
	const peek = page.getByRole('dialog', { name: 'Definition of total' });
	await peek.getByRole('button', { name: /^Find references to / }).press('Enter');
	const references = page.getByRole('dialog', { name: 'References to total' });
	await expect(references).toBeVisible();
	return references;
}

test('references are found from the peek with the keyboard, and Escape, Back and Show the definition behave as the peek does', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		const references = await referencesToTotal(page);
		const first = references.getByRole('button', { name: /^Line 8 val due = cart\.total/ });
		await expect(first).toBeFocused();
		await expect(references).toContainText('In the lines this Delve changes');
		await expect(references).toContainText('Found by name');

		// Escape closes it, and the keyboard is on the line it came from.
		await page.keyboard.press('Escape');
		await expect(references).toBeHidden();
		await expect(line8(page)).toBeFocused();

		// Back closes it too.
		await referencesToTotal(page);
		await page.goBack();
		await expect(references).toBeHidden();
		await expect(page.getByRole('dialog')).toHaveCount(0);

		// Show the definition goes back to it in the same place.
		await referencesToTotal(page);
		await references.getByRole('button', { name: 'Show the definition' }).click();
		await expect(page.getByRole('dialog', { name: 'Definition of total' })).toBeVisible();
		await page.goBack();
		await expect(page.getByRole('dialog')).toHaveCount(0);

		// A line the Delve changes goes to it in the diff.
		await referencesToTotal(page);
		await expect(first).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(references).toBeHidden();
		await expect(
			page
				.getByRole('article', { name: CHECKOUT })
				.getByRole('row', { name: /val due = cart\.total/ })
		).toBeFocused();
	} finally {
		await world.close();
	}
});

test('on a phone, references are listed in the sheet, each line a target a finger can take', async ({
	page
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	const world = await openShop(page);
	try {
		const references = await referencesToTotal(page);
		const box = await references.boundingBox();
		expect(box?.height ?? 0).toBeLessThanOrEqual(844 * 0.6 + 1);
		const line = references.getByRole('button', { name: /^Line 8 val due/ });
		expect((await line.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
	} finally {
		await world.close();
	}
});

test('the reader offers Find references at the definition it went to, and not once it shows the other side', async ({
	page
}) => {
	const world = await openShop(page);
	try {
		await line8(page).focus();
		await page.keyboard.press('g');
		await page
			.getByRole('group', { name: 'Names on After, line 8', exact: false })
			.getByRole('button', { name: 'total', exact: true })
			.press('Enter');
		await page
			.getByRole('dialog', { name: 'Definition of total' })
			.getByRole('button', { name: /^Open .+ at line [0-9]+$/ })
			.click();
		const reader = page.getByRole('dialog', { name: 'src/main/kotlin/shop/Cart.kt' });
		const find = reader.getByRole('button', { name: /^Find references to / });
		await expect(find).toBeVisible();
		await reader.getByRole('button', { name: 'Show before' }).click();
		await expect(reader.getByRole('button', { name: 'Show after' })).toBeVisible();
		await expect(find).toHaveCount(0);
	} finally {
		await world.close();
	}
});

test('a changed line of a renamed file, found before the changes, goes to the diff by its path there', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const shop = await world.repository('kotlin-renamed');
		await page.goto((await world.command([], shop)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		await page
			.getByRole('button', { name: 'Comment on, flag or ask about line 4, before', exact: false })
			.focus();
		await page.keyboard.press('g');
		await page
			.getByRole('group', { name: 'Names on Before, line 4', exact: false })
			.getByRole('button', { name: 'Money', exact: true })
			.first()
			.press('Enter');
		await page
			.getByRole('dialog', { name: 'Definition of Money' })
			.getByRole('button', { name: /^Find references to / })
			.press('Enter');
		const references = page.getByRole('dialog', { name: 'References to Money' });
		await expect(references).toContainText('src/main/kotlin/shop/Old.kt');
		const removed = references.getByRole('button', { name: /^Line 4 fun tax\(\): Money/ });
		await expect(removed).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(references).toBeHidden();
		await expect(page.getByRole('row', { name: /fun tax\(\): Money/ })).toBeFocused();
	} finally {
		await world.close();
	}
});
