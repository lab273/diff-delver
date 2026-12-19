import { expect, it } from 'vitest';
import { inReviewOrder, type StackPull } from './pull-stacks.ts';

function pull(
	number: number,
	head: string | null,
	base = 'main',
	repository = 'org/shop'
): StackPull {
	return { number, head, base, repository };
}

it('ranks stacks by activity and reviews dependencies before the earliest available PR', () => {
	const rows = inReviewOrder(
		[
			pull(13, 'coupon', 'price'),
			pull(1, 'other'),
			pull(11, 'receipt', 'price'),
			pull(10, 'tax', 'receipt'),
			pull(7, 'price', 'main', 'Org/Shop')
		],
		(p) => p
	);
	expect(rows.map(({ diff, stack }) => [diff.number, stack?.position, stack?.parent])).toEqual([
		[7, 1, undefined],
		[11, 2, 7],
		[10, 3, 11],
		[13, 4, 7],
		[1, undefined, undefined]
	]);
	expect(rows[0]?.stack?.total).toBe(4);
});

it('does not link across repositories, branch case, fork heads, ambiguous branches or cycles', () => {
	const pulls = [
		pull(1, 'base'),
		pull(2, 'other', 'base', 'org/app'),
		pull(3, 'third', 'Base'),
		pull(4, null),
		pull(5, 'child', 'fork'),
		pull(6, 'same'),
		pull(7, 'same'),
		pull(8, 'extra', 'same'),
		pull(9, 'a', 'b'),
		pull(10, 'b', 'a'),
		pull(11, 'c', 'a')
	];
	expect(inReviewOrder(pulls, (p) => p)).toEqual(pulls.map((diff) => ({ diff })));
});
