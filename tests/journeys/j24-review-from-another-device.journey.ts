import { expect, test } from '../support/journey.ts';

// J24 Review from another device: one command serves diff delver on the
// person's tailnet too, and says where and who can reach it. The page says it
// is on the tailnet, and gives its own address there to type on another
// device, which opens the Delve with no code to enter and can tick and comment
// as on the machine. The machine's own page shows what was done there. Then
// the person turns it off. The tailnet is a stand-in with made-up names.
test.describe('J24 Review from another device', () => {
	test('the reviewer serves diff delver on their tailnet, reviews from another device and turns it off', async ({
		journey
	}) => {
		const tailnetAddress = 'https://laptop.example-tailnet.ts.net:12321';
		const feature = await journey.repository('feature-branch');
		const on = await journey.command(['--tailscale'], feature);
		expect(on.output).toContain(`diff delver is on your tailnet too, at ${tailnetAddress}`);
		expect(on.output).toContain(
			'Anyone who can reach this computer on your tailnet can read and review your Delves.'
		);
		expect(on.output).toContain('It stays on until you run diff-delver tailscale off.');
		await journey.open(on.address);
		const title = journey.byRole('heading', { level: 1, name: 'discounts compared with main' });
		await journey.expectVisible(title);
		// Quietly beside the build, the bar says it is on the tailnet.
		await journey.expectVisible(journey.byText('On your tailnet', { exact: true }));
		await journey.step('The Delve on your tailnet');

		// The More menu gives this page's address on the tailnet, to type on the other device.
		await journey.pickInMenu(
			journey.byRole('button', { name: 'More', exact: true }),
			journey.byRole('menuitem', { name: 'Open on another device' })
		);
		const dialog = journey.within(journey.byRole('dialog', { name: 'Open on another device' }));
		await journey.expectText(dialog.byRole('code'), `${tailnetAddress}/diffs/r_1`);
		await journey.activate(dialog.byRole('button', { name: 'Copy the address' }));
		await journey.expectVisible(dialog.byText(/^Copied\./));
		await journey.step('The address to open on another device');
		const address = await journey.readClipboard();
		expect(address).toBe(`${tailnetAddress}/diffs/r_1`);
		await journey.press('Escape');
		await journey.expectFocused(journey.byRole('button', { name: 'More', exact: true }));

		// On the other device, the address typed opens the Delve, with no code to enter.
		await journey.onAnotherDevice(address, async (device) => {
			await device.expectVisible(
				device.byRole('heading', { level: 1, name: 'discounts compared with main' })
			);
			expect(await device.address()).toBe('/diffs/r_1');
			// It may already write: nothing offers to turn comments on.
			await device.expectHidden(device.byRole('button', { name: /^Turn on comments/ }));
			await device.step('The Delve on another device');

			// Tick one file, and comment on a line of the other.
			const app = device.within(device.byRole('article', { name: 'src/app.ts' }));
			await device.activate(app.byRole('checkbox', { name: 'Reviewed: src/app.ts' }), 'Space');
			await device.expectState(app.byRole('checkbox', { name: 'Reviewed: src/app.ts' }), {
				checked: true
			});
			const discount = device.within(device.byRole('article', { name: 'src/discount.ts' }));
			await device.activate(
				discount.byRole('button', {
					name: 'Comment on, flag or ask about line 1, after',
					exact: true
				})
			);
			await device.press('c');
			await device.type('Say where the rate comes from.');
			await device.press('Control+Enter');
			await device.expectVisible(
				discount.byRole('article', { name: 'Your comment on After, line 1' })
			);
			await device.step('Ticked and commented on another device');
		});

		// Back on the machine, coming back to its own page shows what was done there.
		await journey.returnToPage();
		await journey.expectState(journey.byRole('checkbox', { name: 'Reviewed: src/app.ts' }), {
			checked: true
		});
		const comment = journey
			.within(journey.byRole('article', { name: 'src/discount.ts' }))
			.byRole('article', { name: 'Your comment on After, line 1' });
		await journey.expectText(comment, /Say where the rate comes from\./);
		await journey.step('The review on this computer');

		// The list of Delves says it too, in the header, and offers the same address.
		await journey.open('/');
		const header = journey.within(journey.byRole('banner'));
		await journey.expectVisible(header.byText('On your tailnet', { exact: true }));
		const another = journey.byRole('button', { name: 'Open on another device' });
		await journey.expectVisible(another);
		await journey.step('Your Delves on your tailnet');

		// One command turns it off; coming back, the page says nothing of the tailnet.
		const off = await journey.command(['tailscale', 'off']);
		expect(off.output).toBe('diff delver is no longer on your tailnet.');
		await journey.returnToPage();
		await journey.expectHidden(header.byText('On your tailnet', { exact: true }));
		await journey.expectHidden(another);
		await journey.step('Off your tailnet');
	});
});
