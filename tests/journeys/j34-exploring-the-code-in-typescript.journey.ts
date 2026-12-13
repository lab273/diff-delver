import { test } from '../support/journey.ts';

// J34 Exploring the code, in TypeScript: Declarations changed lists what the
// shop's files change, open at the head of what is not sorted yet: a
// signature change as its old header over its new. `g` on a
// line peeks at the definition of a name it uses, in another file of the
// Delve. Escape puts the peek away, back on the line. A method indented with
// tabs, in a class, has its header drawn from its first character, under
// the class that holds it, in the folded panel of a Delve of one file.

test('J34 Exploring the code in TypeScript: declarations changed, and a peek at a definition', async ({
	journey
}) => {
	const shop = await journey.repository('shop');
	await journey.open((await journey.command([], shop)).address);
	const declarations = journey.within(
		journey.byRole('region', { name: 'Declarations changed in Not sorted yet', exact: true })
	);
	const fold = declarations.byRole('button', { name: /^Declarations changed/ });
	await journey.expectState(fold, { expanded: true });
	await journey.expectVisible(
		declarations.byRole('button', {
			name: /^Signature changed: \w+ total, in src\/cart\.ts\. Comment on, flag or ask about it$/
		})
	);
	await journey.expectVisible(
		journey.nth(declarations.byText('export function total(', { exact: false }), 1)
	);
	await journey.expectVisible(
		journey.nth(declarations.byText('export function total(', { exact: false }), 2)
	);
	await journey.step('Declarations changed in TypeScript');

	// `g` on the line that calls discount(): its definition, in the file the Delve adds.
	const cart = journey.within(journey.byRole('article', { name: 'src/cart.ts' }));
	const lineIn = (number: number) =>
		cart.byRole('button', {
			name: `Comment on, flag or ask about line ${String(number)}, after`,
			exact: false
		});
	await journey.tabTo(lineIn(1));
	for (let at = 1; at < 6; at += 1) await journey.press('ArrowDown');
	const line = lineIn(6);
	await journey.expectFocused(line);
	await journey.press('g');
	const names = journey.within(
		journey.byRole('group', { name: 'Names on After, line 6', exact: false })
	);
	await journey.activate(names.byRole('button', { name: 'discount', exact: true }));
	const peek = journey.byRole('dialog', { name: 'Definition of discount' });
	await journey.expectText(peek, /export function discount\(sum: number, code: string\): number/);
	await journey.expectText(peek, /src\/discount\.ts/);
	// Once the repository's code is read, the peek says nothing more of it.
	await journey.expectHidden(journey.within(peek).byText('files so far', { exact: false }));
	await journey.step('A peek at a TypeScript definition');

	await journey.press('Escape');
	await journey.expectHidden(peek);
	await journey.expectFocused(line);

	// A till's method, indented with tabs, takes one more parameter.
	const till = await journey.repository('till');
	await journey.open((await journey.command([], till)).address);
	const tillBlock = journey.within(
		journey.byRole('region', { name: 'Declarations changed in Not sorted yet', exact: true })
	);
	// A Delve of one file: its panel is folded, since the file's lines say the same.
	const tillFold = tillBlock.byRole('button', { name: /^Declarations changed/ });
	await journey.expectState(tillFold, { expanded: false });
	await journey.activate(tillFold);
	await journey.expectVisible(
		tillBlock.byRole('button', {
			name: /^Signature changed: \w+ total, in src\/till\.ts\. Comment on, flag or ask about it$/
		})
	);
	await journey.step('A method indented with tabs');
});
