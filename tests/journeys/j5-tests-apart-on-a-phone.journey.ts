import { test, usePhoneViewport } from '../support/journey.ts';

usePhoneViewport();

// J5 on a phone: tests put apart are a list of their own in Sections, and a
// file of tests says so beside its path.
test('J5 Tests apart on a phone: a list of their own in Sections', async ({ journey }) => {
	const repo = await journey.repository('tested');
	const opened = await journey.command([], repo);
	const report = new URL(opened.address).pathname.split('/').at(-1) ?? '';
	await journey.agentCalls([
		{
			tool: 'upsert_sections',
			args: {
				report,
				version: 1,
				sections: [
					{ id: 'totals', title: 'A cart adds up its items', summary: 'total() sums the items.' },
					{ id: 'smoke', title: 'A smoke test starts the shop' }
				]
			}
		},
		{
			tool: 'assign',
			args: {
				report,
				version: 1,
				items: [
					{ file: 'src/cart.ts', section: 'totals' },
					{ file: 'src/cart.test.ts', section: 'totals' },
					{ file: 'src/__snapshots__/cart.test.ts.snap', section: 'totals' },
					{ file: 'src/rounding.rs', section: 'totals' },
					{ file: 'src/discount.ts', section: 'totals' },
					{ file: 'src/discount.test.ts', section: 'totals' },
					{ file: 'test/smoke.test.ts', section: 'smoke' }
				]
			}
		}
	]);
	await journey.open(opened.address);
	await journey.expectVisible(
		journey.byRole('article', { name: 'src/__snapshots__/cart.test.ts.snap' })
	);
	await journey.step('A snapshot and a test beside the code');
	await journey.press('T');
	await journey.activate(journey.byRole('button', { name: 'Sections', exact: true }));
	const panel = journey.byRole('dialog', { name: 'Sections', exact: true });
	await journey.step('Tests apart in Sections');
	const tests = journey.within(panel).byRole('list', { name: 'Tests', exact: true });
	await journey.activate(
		journey.within(tests).byRole('link', { name: 'Tests: A cart adds up its items', exact: true })
	);
	await journey.expectFocused(
		journey.byRole('heading', { name: 'Tests: A cart adds up its items' })
	);
	await journey.step("A section's tests");
});
