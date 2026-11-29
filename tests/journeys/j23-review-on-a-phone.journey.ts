import { expect, test, usePhoneViewport } from '../support/journey.ts';

usePhoneViewport();

test('J23 Review on a phone: code comes first, with sections and review controls in reach', async ({
	journey
}) => {
	const shop = await journey.repository('shop');
	await journey.open((await journey.command([], shop)).address);

	const sections = journey.byRole('button', { name: 'Sections', exact: true });
	const panel = journey.byRole('dialog', { name: 'Sections', exact: true });
	const dock = journey.within(journey.byRole('region', { name: 'Your review' }));
	const start = dock.byRole('button', { name: 'Start reviewing' });
	const cart = journey.within(journey.byRole('article', { name: 'src/cart.ts' }));
	const firstRow = cart.byRole('row', { name: /import.*discount/ });
	await journey.expectVisible(firstRow);
	expect(await journey.verticalPosition(firstRow)).toBeLessThan(844 / 3);
	await journey.expectUncovered(firstRow);
	await journey.expectInView(start);
	await journey.expectHidden(panel);
	await journey.step('The diff on a phone');

	await journey.activate(sections);
	await journey.expectFocused(journey.within(panel).byRole('button', { name: 'Close' }));
	await journey.step('Sections over the diff');
	await journey.press('Escape');
	await journey.expectHidden(panel);
	await journey.expectFocused(sections);

	await journey.activate(sections);
	await journey.activate(
		journey.within(panel).byRole('link', { name: 'src/checkout.ts, not reviewed', exact: true })
	);
	await journey.expectHidden(panel);
	const checkout = journey.byRole('button', { name: 'src/checkout.ts', exact: true });
	await journey.expectFocused(checkout);
	await journey.expectInView(checkout);
	await journey.step('A file chosen from Sections');

	const toggle = dock.byRole('button', { name: 'Your review', exact: true });
	await journey.activate(toggle);
	await journey.expectState(toggle, { expanded: true });
	await journey.expectInView(start);
	await journey.step('The next step with Your review open');
	await journey.activate(start);
	await journey.expectState(toggle, { expanded: false });
});
