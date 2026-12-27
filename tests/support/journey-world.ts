/**
 * What a journey needs outside the browser: repositories to review and a
 * daemon of its own, as a person's machine would have them.
 *
 * - Each journey gets its own daemon, started in the Playwright worker's own
 *   process on a free port, with its own temporary data folder, a fixed clock
 *   (`JOURNEY_TIME`) and fixed ids, so its pages are the same on every run.
 *   The app is the production build (`build/handler.js`), loaded once per
 *   worker; starting a daemon on it opens a fresh database and takes a few
 *   milliseconds.
 * - Repositories are named fixtures, built once per run with real git and
 *   copied for each journey into a folder named after the fixture, so the page
 *   names the repository the same way on every machine ("shop"), whatever the
 *   temporary folder is called.
 * - The daemon is told that the journey's folder is the person's home folder
 *   and that its data folder is the machine's default, as they are for a
 *   person: a folder the page names is then named from `~`, the same on every
 *   machine, and the command it gives an agent names no data folder. The first
 *   repository of each folder name is at `~/src/<name>`.
 * - git runs with a reviewer setup of the run's own, never the machine's
 *   global config.
 * - Tailscale is a stand-in of the journey's own (`tailscale-stand-in-core.ts`),
 *   signed in on a made-up tailnet, so a journey can serve diff delver there
 *   with `--tailscale` and open it on another device; the machine's own
 *   Tailscale is never run.
 *
 * The run's folder is made by the journeys' global setup and named in
 * `JOURNEY_ROOT_VARIABLE`.
 */
import {
	kotlinBodies,
	kotlinRenamed,
	kotlinShop,
	kotlinToExplore,
	manyKotlinFiles
} from './kotlin-fixtures.ts';
import { randomUUID } from 'node:crypto';
import { access, cp, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CodeReader } from '../../src/lib/server/code/code-reader.ts';
import { ColourWorker } from '../../src/lib/server/highlight/colour-worker.ts';
import { ApiClient, describeApiError } from '../../src/lib/api/client.ts';
import { parseCommandLine, describeCommandLineError } from '../../src/lib/core/cli/command-line.ts';
import { settableClock } from '../../src/lib/core/clock.ts';
import { parseCodeVersion } from '../../src/lib/core/code-version.tiny.ts';
import { parseCommitId } from '../../src/lib/core/commit-id.tiny.ts';
import { sequentialIds } from '../../src/lib/core/ids.ts';
import { parseTimestamp } from '../../src/lib/core/timestamp.tiny.ts';
import { parseAccountId } from '../../src/lib/core/account-id.tiny.ts';
import {
	describeTailnetChange,
	describeTailnetState,
	TAILNET_RETRY_EVERY_MS
} from '../../src/lib/core/tailscale/tailnet-state.ts';
import {
	chooseOutcome,
	newerReleaseLine,
	openOutcome,
	startOutcome,
	tailnetOnOutcome
} from '../../src/lib/server/cli/outcome.ts';
import { loadAppHandler, type AppHandler } from '../../src/lib/server/daemon/app-handler.ts';
import {
	describeDaemonStartError,
	LOCK_CHECK_EVERY_MS,
	startDaemon,
	type RunningDaemon
} from '../../src/lib/server/daemon/daemon.ts';
import { committedRecording, replay } from '../agent-trials/replay.ts';
import { normaliser } from '../agent-trials/recording.ts';
import { absolutePath, defineFixture, GitRepo, type Fixture } from './git-repo.ts';
import { BADGE_BEFORE, buildImages } from './image-fixtures.ts';
import { buildReadme } from './markdown-fixtures.ts';
import { buildLedger } from './ledger.ts';
import { mcpOverHttp } from './mcp-client.ts';
import { buildShop } from './scripted-categorisation.ts';
import { parseGitHubToken } from '#lib/core/github/github-token.tiny.ts';
import {
	startGitHubStandIn,
	STAND_IN_TOKEN,
	STAND_IN_USER,
	type StandInPull
} from './github-stand-in.ts';
import { startReleaseStandIn } from './release-stand-in.ts';
import { parseReleaseVersion } from '../../src/lib/core/release-version.tiny.ts';
import { tailscaleStandInIn, type StandInState } from './tailscale-stand-in-core.ts';
import {
	buildShopUpstream,
	DISCOUNT_PULL,
	RECEIPT_PULL,
	SHOP_NAME,
	SHOP_OWNER,
	SHOP_REMOTE
} from './pull-request-fixture.ts';

/** Where the `on-github` repository keeps the repository the stand-in GitHub serves for it. */
const GITHUB_UPSTREAM = '.git/github-upstream';

/** The `on-github` repository's pull requests, updated in the days before the journey's clock. */
function journeyPulls(): readonly StandInPull[] {
	const at = (hoursBefore: number): number =>
		Math.floor(JOURNEY_TIME.getTime() / 1000) - hoursBefore * 3_600;
	return [
		{
			...DISCOUNT_PULL,
			updatedAt: at(3),
			conversation: [
				{ login: 'octo', body: 'Discounts apply before tax. Shipping stays at full price.' }
			]
		},
		{ ...RECEIPT_PULL, updatedAt: at(2 * 24) }
	];
}

/** The variable naming the run's folder, which the global setup makes and removes. */
export const JOURNEY_ROOT_VARIABLE = 'DIFF_DELVER_JOURNEY_ROOT';

/** The time on every journey's clocks, the browser's and the daemon's. */
export const JOURNEY_TIME = new Date('2026-01-15T09:30:00Z');

function root(): string {
	const dir = process.env[JOURNEY_ROOT_VARIABLE];
	if (dir === undefined) {
		throw new Error(`${JOURNEY_ROOT_VARIABLE} is not set: run journeys with playwright test.`);
	}
	return dir;
}

const lines = (...text: readonly string[]): string => `${text.join('\n')}\n`;

/** The shop's checkout, 45 lines long: long enough to have unchanged lines to open, a step at a time below the change. */
const CHECKOUT = [
	"import { total } from './cart.ts';",
	'',
	'export interface Order {',
	'\treadonly items: readonly number[];',
	'\treadonly code?: string;',
	'\treadonly address: string;',
	'}',
	'',
	'export function validate(order: Order): string[] {',
	'\tconst problems: string[] = [];',
	"\tif (order.items.length === 0) problems.push('The basket is empty.');",
	"\tif (order.address.trim() === '') problems.push('There is no address.');",
	'\treturn problems;',
	'}',
	'',
	'export function summary(order: Order): string {',
	'\tconst count = order.items.length;',
	"\tconst items = count === 1 ? '1 item' : `${count} items`;",
	'\tconst sum = total(order.items, order.code);',
	'\treturn `${items}, ${sum.toFixed(2)}`;',
	'}',
	'',
	'export function receipt(order: Order): string[] {',
	'\treturn [',
	"\t\t'Thank you for your order.',",
	'\t\tsummary(order),',
	'\t\t`Sent to ${order.address}`',
	'\t];',
	'}',
	'',
	'export function canPay(order: Order): boolean {',
	'\treturn validate(order).length === 0;',
	'}',
	'',
	'export function pay(order: Order): string[] {',
	'\tif (!canPay(order)) return validate(order);',
	"\tconsole.log('Paying', summary(order));",
	'\treturn receipt(order);',
	'}',
	'',
	'export function refund(order: Order): string {',
	'\treturn `Refunded: ${summary(order)}`;',
	'}',
	'// End of checkout.'
];

/**
 * The changes of `src/pairs.ts` in the reading repository, for side by side: two
 * lines replaced by three (two beside two, one beside nothing), a line removed
 * with nothing in its place, and a line added where there was none.
 */
const PAIRS_BEFORE = {
	at5: ['export const price5 = 50;', 'export const price6 = 60;'],
	at20: ['export const price20 = 200;'],
	at35: ['export const price35 = 350;']
} as const;
const PAIRS_AFTER = {
	at5: [
		'export const price5 = 55; // rounded up',
		'export const price6 = 65; // rounded up',
		'export const price6Note = "was 60";'
	],
	at20: [],
	at35: ['export const price35 = 350;', 'export const price35b = 355;']
} as const;

/**
 * `tools/total.ts` in the reading repository, for hiding white-space changes:
 * a function re-indented with tabs, with one real change among the lines,
 * and further down a line whose only change is a CRLF ending.
 */
/** A workflow whose last key, `when`, belongs to `deploy` until it is moved out by its indentation alone. */
const WORKFLOW_BEFORE: readonly string[] = [
	'deploy:',
	'  steps:',
	'    - build',
	'    - test',
	'  when: manual'
];

const TOTAL_BEFORE: readonly string[] = [
	'export function total(items: number[]): number {',
	'  let sum = 0;',
	'  for (const item of items) {',
	'    sum += item;',
	'  }',
	'  return sum;',
	'}',
	...Array.from({ length: 12 }, (_, i) => `// Note ${String(i + 1)} on totals.`),
	"export const label = 'Total';",
	'// The end.'
];
const TOTAL_AFTER: readonly string[] = [
	'export function total(items: number[]): number {',
	'\tlet sum = 0;',
	'\tfor (const item of items) {',
	'\t\tsum += item;',
	'\t}',
	'\treturn Math.round(sum);',
	'}',
	...Array.from({ length: 12 }, (_, i) => `// Note ${String(i + 1)} on totals.`),
	"export const label = 'Total';\r",
	'// The end.'
];

/** The checkout as the shop's uncommitted changes leave it: the summary says when a code was used. */
export const CHECKOUT_CHANGED = CHECKOUT.flatMap((line, i) =>
	i === 19
		? [
				"\tconst saved = order.code === undefined ? '' : ` with ${order.code}`;",
				'\treturn `${items}, ${sum.toFixed(2)}${saved}`;'
			]
		: [line]
);

/**
 * An orders module of 153 lines, for a file whose changes lie in five
 * sections (J4, with many folds). `ORDERS_CHANGED` is what the working tree
 * makes of it: money kept in cents, plainer names for its states, a check
 * of the address and of each line, logging, and free shipping.
 */
const ORDERS: readonly string[] = [
	"import { log } from './log.ts';",
	"import { formatPrice } from './price.ts';",
	'',
	'/** One line of an order: what was bought, how many, and at what price each. */',
	'export interface Line {',
	'\treadonly sku: string;',
	'\treadonly quantity: number;',
	'\treadonly price: number;',
	'}',
	'',
	'/** An order as the shop keeps it. */',
	'export interface Order {',
	'\treadonly id: string;',
	'\treadonly lines: readonly Line[];',
	'\treadonly state: State;',
	'\treadonly address: string;',
	'}',
	'',
	"export type State = 'new' | 'paid' | 'sent' | 'void';",
	'',
	'/** The most of one item a single order may hold. */',
	'export const MAX_QUANTITY = 99;',
	'',
	'/** What the shop charges to send an order. */',
	'export const SHIPPING = 4.5;',
	'',
	'/** Why an order was refused, in words for the shopper. */',
	'export type Problem =',
	"\t| { readonly kind: 'empty' }",
	"\t| { readonly kind: 'too-many'; readonly sku: string }",
	"\t| { readonly kind: 'no-address' }",
	"\t| { readonly kind: 'bad-price'; readonly sku: string };",
	'',
	'/** What placing an order gives: the order, or what is wrong with it. */',
	'export type Placed =',
	'\t| { readonly ok: true; readonly order: Order }',
	'\t| { readonly ok: false; readonly problems: readonly Problem[] };',
	'',
	'/** Checks an order before it is placed, and lists every problem found. */',
	'export function validateOrder(order: Order): readonly Problem[] {',
	'\tconst problems: Problem[] = [];',
	"\tif (order.lines.length === 0) problems.push({ kind: 'empty' });",
	'\tfor (const line of order.lines) problems.push(...validateLine(line));',
	'\treturn problems;',
	'}',
	'',
	"/** The sum of an order's lines, before shipping. */",
	'export function subtotal(order: Order): number {',
	'\tlet sum = 0;',
	'\tfor (const line of order.lines) {',
	'\t\tsum += line.price * line.quantity;',
	'\t}',
	'\treturn sum;',
	'}',
	'',
	'/** A line of the receipt for one line of an order. */',
	'export function describeLine(line: Line): string {',
	'\tconst each = formatPrice(line.price);',
	'\treturn `${String(line.quantity)} × ${line.sku} at ${each}`;',
	'}',
	'',
	'/** The receipt for an order, one line for each of its lines. */',
	'export function receipt(order: Order): string {',
	'\tconst lines = order.lines.map(describeLine);',
	'\tlines.push(`Shipping: ${formatPrice(shipping(order))}`);',
	'\tlines.push(`Total: ${formatPrice(total(order))}`);',
	"\treturn lines.join('\\n');",
	'}',
	'',
	'/** Places an order: checks it, and marks it paid when nothing is wrong. */',
	'export function place(order: Order): Placed {',
	'\tconst problems = validateOrder(order);',
	'\tif (problems.length > 0) {',
	'\t\treturn { ok: false, problems };',
	'\t}',
	"\tconst placed: Order = { ...order, state: 'paid' };",
	'\treturn { ok: true, order: placed };',
	'}',
	'',
	'/** Sends an order that was paid for. */',
	'export function send(order: Order): Order {',
	"\tif (order.state !== 'paid') {",
	'\t\tthrow new Error(`Order ${order.id} is not paid`);',
	'\t}',
	"\treturn { ...order, state: 'sent' };",
	'}',
	'',
	'/** Voids an order that was not sent yet. */',
	'export function cancel(order: Order): Order {',
	"\tif (order.state === 'sent') {",
	'\t\tthrow new Error(`Order ${order.id} was sent already`);',
	'\t}',
	"\treturn { ...order, state: 'void' };",
	'}',
	'',
	'/** Checks one line of an order. */',
	'export function validateLine(line: Line): readonly Problem[] {',
	'\tconst problems: Problem[] = [];',
	'\tif (line.quantity > MAX_QUANTITY) {',
	"\t\tproblems.push({ kind: 'too-many', sku: line.sku });",
	'\t}',
	'\tif (line.price < 0) {',
	"\t\tproblems.push({ kind: 'bad-price', sku: line.sku });",
	'\t}',
	'\treturn problems;',
	'}',
	'',
	'/** What it costs to send an order. */',
	'export function shipping(order: Order): number {',
	'\tif (order.lines.length === 0) {',
	'\t\treturn 0;',
	'\t}',
	'\treturn SHIPPING;',
	'}',
	'',
	'/** What the shopper pays for an order, shipping included. */',
	'export function total(order: Order): number {',
	'\treturn subtotal(order) + shipping(order);',
	'}',
	'',
	'/** How many items an order holds, over all its lines. */',
	'export function itemCount(order: Order): number {',
	'\tlet count = 0;',
	'\tfor (const line of order.lines) {',
	'\t\tcount += line.quantity;',
	'\t}',
	'\treturn count;',
	'}',
	'',
	'/** Whether two orders hold the same items, in any order. */',
	'export function sameItems(a: Order, b: Order): boolean {',
	'\tconst key = (line: Line): string => `${line.sku}:${String(line.quantity)}`;',
	'\tconst left = a.lines.map(key).sort();',
	'\tconst right = b.lines.map(key).sort();',
	"\treturn left.join(',') === right.join(',');",
	'}',
	'',
	'/** Finds an order by its id among those given. */',
	'export function findOrder(orders: readonly Order[], id: string): Order | undefined {',
	'\treturn orders.find((order) => order.id === id);',
	'}',
	'',
	'/** Every order in a state, oldest first. */',
	'export function inState(orders: readonly Order[], state: State): readonly Order[] {',
	'\treturn orders.filter((order) => order.state === state);',
	'}',
	'',
	'/** Closes the day: every paid order is sent, and the count is returned. */',
	'export function closeDay(orders: readonly Order[]): number {',
	"\tconst paid = inState(orders, 'paid');",
	'\tfor (const order of paid) send(order);',
	'\treturn paid.length;',
	'}'
];

/** The working tree's edits of the orders module, by line from 1: each replaced, or kept with lines after it. */
const ORDERS_EDITS: ReadonlyMap<
	number,
	{ readonly kept: boolean; readonly lines: readonly string[] }
> = new Map([
	[
		4,
		{
			kept: false,
			lines: [
				'/** One line of an order: what was bought, how many, and at what price each, in cents. */'
			]
		}
	],
	[8, { kept: false, lines: ['\treadonly cents: number;'] }],
	[19, { kept: false, lines: ["export type State = 'open' | 'paid' | 'shipped' | 'cancelled';"] }],
	[
		25,
		{
			kept: false,
			lines: [
				'export const SHIPPING = 450;',
				'',
				'/** Orders of this much or more are sent free. */',
				'export const FREE_OVER = 5000;'
			]
		}
	],
	[
		42,
		{
			kept: true,
			lines: ["\tif (order.address.trim() === '') problems.push({ kind: 'no-address' });"]
		}
	],
	[47, { kept: false, lines: ["/** The sum of an order's lines, in cents, before shipping. */"] }],
	[51, { kept: false, lines: ['\t\tsum += line.cents * line.quantity;'] }],
	[58, { kept: false, lines: ['\tconst each = formatPrice(line.cents);'] }],
	[
		73,
		{
			kept: true,
			lines: ['\t\tlog.warn(`Order ${order.id} refused: ${String(problems.length)} problems`);']
		}
	],
	[76, { kept: true, lines: ['\tlog.info(`Order ${order.id} placed`);'] }],
	[85, { kept: false, lines: ["\treturn { ...order, state: 'shipped' };"] }],
	[88, { kept: false, lines: ['/** Cancels an order that was not sent yet. */'] }],
	[90, { kept: false, lines: ["\tif (order.state === 'shipped') {"] }],
	[93, { kept: false, lines: ["\treturn { ...order, state: 'cancelled' };"] }],
	[99, { kept: false, lines: ['\tif (line.quantity < 1 || line.quantity > MAX_QUANTITY) {'] }],
	[102, { kept: false, lines: ['\tif (!Number.isInteger(line.cents) || line.cents < 0) {'] }],
	[113, { kept: false, lines: ['\treturn subtotal(order) >= FREE_OVER ? 0 : SHIPPING;'] }],
	[
		151,
		{
			kept: false,
			lines: [
				'\tfor (const order of paid) {',
				'\t\tsend(order);',
				'\t\tlog.info(`Order ${order.id} sent`);',
				'\t}'
			]
		}
	]
]);

const ORDERS_CHANGED: readonly string[] = ORDERS.flatMap((line, i) => {
	const edit = ORDERS_EDITS.get(i + 1);
	if (edit === undefined) return [line];
	return edit.kept ? [line, ...edit.lines] : edit.lines;
});

/** The shop's labels on main, which the discount branch adds one to at the end (J25). */
const LABELS: readonly string[] = [
	"export const SHOP = 'Shop';",
	"export const CART = 'Cart';",
	"export const CHECKOUT = 'Checkout';",
	"export const PAID = 'Paid';",
	"export const REFUNDED = 'Refunded';",
	"export const THANKS = 'Thank you';",
	"export const CLOSED = 'Closed';"
];

const lexer = (rule: string): string =>
	lines(
		'/**',
		' * A small lexer for the shop’s search box.',
		' *',
		' * It reads what the shopper typed and splits it into words, so that',
		' * each word can be looked up on its own. Nothing here knows about',
		' * products or prices: that is the search index’s work.',
		' *',
		' * Rules:',
		' *   1. Words are split on white space.',
		' *   2. Upper and lower case are the same.',
		' *   3. Punctuation at either end of a word is dropped.',
		` *   4. ${rule}`,
		' *',
		' * Nothing is ever thrown: text the lexer cannot read gives no words.',
		' */',
		'export function lex(text: string): string[] {',
		'\treturn text',
		'\t\t.toLowerCase()',
		'\t\t.split(/\\s+/)',
		"\t\t.map((word) => word.replace(/^\\W+|\\W+$/g, ''))",
		'\t\t.filter((word) => word.length > 0);',
		'}'
	);

/** A file with numbered lines, for following changes across versions. */
export const numbered = (
	count: number,
	change: (i: number) => string | undefined = () => undefined
) => lines(...Array.from({ length: count }, (_, i) => change(i + 1) ?? `line ${String(i + 1)}`));

/** The repositories a journey can ask for, by name. */
export const JOURNEY_REPOSITORIES = {
	/** Just the reading fixture's lexer, for tests of comments on its lines. */
	lexer: defineFixture('reading', async (repo) => {
		await repo.write('src/lexer.ts', lexer('Numbers are words too.'));
		await repo.commit('Start');
		await repo.write('src/lexer.ts', lexer('A number is a word, and keeps its digits.'));
	}),
	numbered: defineFixture('numbered', async (repo) => {
		await repo.write('src/long.ts', numbered(30));
		await repo.commit('A long file');
	}),
	lists: defineFixture('lists', async (repo) => {
		await repo.commit('Before the lists');
		for (const name of ['one.txt', 'two.txt', 'three.txt', 'four.txt', 'five.txt', 'six.txt']) {
			await repo.write(
				name,
				numbered(60, (n) => `${name} line ${String(n)}`)
			);
		}
		await repo.commit('Add the lists');
	}),
	price: defineFixture('price', async (repo) => {
		await repo.write('src/price.ts', 'export const original = 0;\n');
		await repo.commit('Start price file');
		await repo.write('src/price.ts', 'export const first = "one";\n');
	}),
	/** A committed shop, with uncommitted changes: two edits, one in a longer file, a new file and a lockfile. */
	shop: defineFixture('shop', async (repo) => {
		await repo.write('README.md', lines('# Shop', '', 'A small shop.'));
		await repo.write(
			'src/cart.ts',
			lines(
				"import { price } from './price.ts';",
				'',
				'export function total(items: readonly number[]): number {',
				'\treturn items.reduce((sum, item) => sum + price(item), 0);',
				'}'
			)
		);
		await repo.write('src/price.ts', lines('export const price = (cents: number) => cents / 100;'));
		await repo.write('pnpm-lock.yaml', lines("lockfileVersion: '9.0'", 'packages: {}'));
		await repo.write('src/checkout.ts', lines(...CHECKOUT));
		await repo.commit('A small shop');
		await repo.write('src/checkout.ts', lines(...CHECKOUT_CHANGED));
		await repo.write(
			'src/cart.ts',
			lines(
				"import { discount } from './discount.ts';",
				"import { price } from './price.ts';",
				'',
				'export function total(items: readonly number[], code?: string): number {',
				'\tconst sum = items.reduce((sum, item) => sum + price(item), 0);',
				'\treturn code === undefined ? sum : discount(sum, code);',
				'}'
			)
		);
		await repo.write(
			'src/discount.ts',
			lines(
				'const CODES: Record<string, number> = { SPRING: 0.1, LOYAL: 0.15 };',
				'',
				'export function discount(sum: number, code: string): number {',
				'\treturn sum * (1 - (CODES[code] ?? 0));',
				'}'
			)
		);
		await repo.write('pnpm-lock.yaml', lines("lockfileVersion: '9.0'", 'packages:', '  zod: {}'));
	}),

	/**
	 * A shop with its tests beside its code: a test and a snapshot of the cart's,
	 * a test of the discounts', one that covers nothing in particular, and a
	 * file with tests in it.
	 */
	tested: defineFixture('tested', async (repo) => {
		const rounding = (body: string, test: string): string =>
			lines(
				'pub fn round(cents: u32) -> u32 {',
				body,
				'}',
				'',
				'#[cfg(test)]',
				'mod tests {',
				'    #[test]',
				'    fn rounds() {',
				test,
				'    }',
				'}'
			);
		const cart = (body: string): string =>
			lines('export function total(items: number[]): number {', body, '}');
		await repo.write('src/cart.ts', cart('\treturn items.length;'));
		await repo.write(
			'src/rounding.rs',
			rounding('    cents', '        assert_eq!(super::round(1), 1);')
		);
		await repo.write(
			'src/cart.test.ts',
			lines("it('adds up', () => {", '\texpect(total([1])).toBe(1);', '});')
		);
		await repo.write('src/__snapshots__/cart.test.ts.snap', lines('exports[`adds up 1`] = `1`;'));
		await repo.commit('A shop with tests');
		await repo.write('src/cart.ts', cart('\treturn items.reduce((sum, item) => sum + item, 0);'));
		await repo.write(
			'src/rounding.rs',
			rounding('    (cents + 4) / 5 * 5', '        assert_eq!(super::round(1), 5);')
		);
		await repo.write(
			'src/cart.test.ts',
			lines(
				"it('adds up', () => {",
				'\texpect(total([1, 2])).toBe(3);',
				'\texpect(total([])).toBe(0);',
				'});'
			)
		);
		await repo.write('src/__snapshots__/cart.test.ts.snap', lines('exports[`adds up 1`] = `3`;'));
		await repo.write(
			'src/discount.test.ts',
			lines("it('takes a tenth off', () => {", '\texpect(discount(100)).toBe(90);', '});')
		);
		await repo.write(
			'src/discount.ts',
			lines('export function discount(sum: number): number {', '\treturn sum * 0.9;', '}')
		);
		await repo.write(
			'test/smoke.test.ts',
			lines("it('starts', async () => {", '\tawait start();', '});')
		);
	}),

	/** On a branch two commits ahead of main, with nothing uncommitted. */
	'feature-branch': defineFixture('feature-branch', async (repo) => {
		await repo.write('src/app.ts', lines('export const name = "app";'));
		await repo.commit('Start');
		await repo.git('checkout', '--quiet', '-b', 'discounts');
		await repo.write(
			'src/app.ts',
			lines('export const name = "app";', 'export const sale = true;')
		);
		await repo.commit('Turn the sale on');
		await repo.write('src/discount.ts', lines('export const rate = 0.1;'));
		await repo.commit('Add the discount rate');
	}),

	/** On a branch ahead of both main and master, either of which could be the main branch. */
	'two-main-branches': defineFixture('two-main-branches', async (repo) => {
		await repo.write('src/app.ts', lines('export const name = "app";'));
		await repo.commit('Start');
		await repo.git('branch', 'master');
		await repo.write('docs/notes.md', lines('# Notes'));
		await repo.commit('Notes on main');
		await repo.git('checkout', '--quiet', '-b', 'discounts');
		await repo.write('src/discount.ts', lines('export const rate = 0.1;'));
		await repo.commit('Add the discount rate');
	}),

	/**
	 * Every awkward kind of change, uncommitted: a file renamed and one made
	 * executable with nothing else changed, a binary image changed, a file with
	 * tabs, trailing spaces, CRLF endings, a control character, a character that
	 * turns text round, markup, a very long line and no newline at the end, a
	 * generated data file too large to draw at once, new files whose names hold a character that turns text round
	 * and one that cannot be seen, and a lockfile.
	 */
	assorted: defineFixture('assorted', async (repo) => {
		await repo.write('src/old-name.ts', lines('export const name = "moved";'));
		await repo.write('scripts/build.sh', lines('#!/bin/sh', 'echo building'));
		await repo.write('assets/logo.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
		await repo.write('notes/odd.txt', lines('A note.', 'Nothing odd yet.'));
		await repo.write('package-lock.json', lines('{ "lockfileVersion": 3 }'));
		await repo.commit('Start');
		await repo.move('src/old-name.ts', 'src/new-name.ts');
		await repo.setExecutable('scripts/build.sh', true);
		await repo.write(
			'assets/logo.png',
			new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 9, 8, 7, 6, 5, 4, 3, 2, 1])
		);
		await repo.write(
			'notes/odd.txt',
			[
				'A note.\r',
				'\tIndented with a tab, and two spaces after it.  \r',
				'<b>Not bold</b> &amp; not an entity, a bell \u0007 and \u202Ereversed\u202C text.\r',
				`A very long line: ${Array.from({ length: 40 }, (_, i) => `word${String(i + 1)}`).join(' ')}.\r`,
				'No newline after this line.'
			].join('\n')
		);
		await repo.write(
			'data/prices.csv',
			lines(
				'sku,price',
				...Array.from({ length: 900 }, (_, i) => `item-${String(i + 1)},${String(i % 97)}.99`)
			)
		);
		await repo.write('notes/cafe.txt', lines('A note about coffee.'));
		// Names that would read as something else if drawn as they are.
		await repo.write('notes/report\u202Etxt.exe', lines('Not an executable.'));
		await repo.write('notes/a\u200Bb.txt', lines('A zero-width space in the name.'));
		await repo.write('package-lock.json', lines('{ "lockfileVersion": 3, "packages": {} }'));
	}),

	// The bar tests need two long commit subjects and enough plain text to scroll.
	'long-title': defineFixture('long-title', async (repo) => {
		await repo.write('README.md', 'Start\n');
		await repo.commit('Before the long ones');
		const subjects = [
			'Read every price list in one pass, keep the words of each line as they were written, and say which of them changed since the shop last looked at its prices',
			'Write the prices out again in the order the shop reads them, with the old price beside each one that changed and a line that says how many changed in all'
		];

		for (const [n, subject] of subjects.entries()) {
			for (const name of ['first.txt', 'second.txt', 'third.txt']) {
				await repo.write(
					name,
					lines(...Array.from({ length: 80 }, (_, i) => `${name} ${String(i + n)}`))
				);
			}
			await repo.commit(subject);
		}
	}),

	/**
	 * Code to read, uncommitted, for colours by language: a change deep inside a
	 * TypeScript block comment, far from the line that opens it; Python, Rust and
	 * CSS changed; and a TypeScript file whose changed lines hold a tab, white
	 * space at the end, a CRLF ending and a character that cannot be seen, in a string.
	 */
	reading: defineFixture('reading', async (repo) => {
		/** Forty lines of prices, with `changed` in place of lines 5 and 6, 20 and 35. */
		const pairs = (changed: {
			readonly at5: readonly string[];
			readonly at20: readonly string[];
			readonly at35: readonly string[];
		}): string =>
			lines(
				...Array.from({ length: 40 }, (_, i): readonly string[] => {
					const n = i + 1;
					if (n === 5) return changed.at5;
					if (n === 6) return [];
					if (n === 20) return changed.at20;
					if (n === 35) return changed.at35;
					return [`export const price${String(n)} = ${String(n * 10)};`];
				}).flat()
			);
		const basket = (...add: string[]): string =>
			lines(
				'class Basket:',
				'    """Items a shopper has chosen."""',
				'',
				'    def __init__(self) -> None:',
				'        self.items: list[str] = []',
				'',
				...add
			);
		await repo.write('src/lexer.ts', lexer('Numbers are words too.'));
		await repo.write(
			'src/format-price.ts',
			'export const formatPrice = (price: number) => price.toFixed(2);\n'
		);
		await repo.write(
			'app/models.py',
			basket('    def add(self, item: str) -> None:', '        self.items.append(item)')
		);
		await repo.write(
			'src/main.rs',
			lines('fn main() {', '    let total: u32 = 3;', '    println!("{} items", total);', '}')
		);
		await repo.write('styles/site.css', lines('.price {', '\tcolor: #1f2328;', '}'));
		await repo.write(
			'src/marks.ts',
			lines(
				"export const greeting = 'hello';",
				'export function shout(text: string): string {',
				'\treturn text.toUpperCase();',
				'}'
			)
		);
		await repo.write('src/pairs.ts', pairs(PAIRS_BEFORE));
		await repo.write('tools/total.ts', lines(...TOTAL_BEFORE));
		await repo.write('tools/workflow.yml', lines(...WORKFLOW_BEFORE));
		await repo.commit('Start');
		// Only white space changes, but `when` moves out of `deploy`: in YAML that changes what it says.
		await repo.write(
			'tools/workflow.yml',
			lines(...WORKFLOW_BEFORE.map((l) => l.replace(/^ {2}when/, 'when')))
		);
		await repo.write('tools/total.ts', TOTAL_AFTER.join('\n') + '\n');
		await repo.write('src/pairs.ts', pairs(PAIRS_AFTER));
		await repo.write('src/lexer.ts', lexer('A number is a word, and keeps its digits.'));
		await repo.write(
			'app/models.py',
			basket(
				'    def add(self, item: str, count: int = 1) -> None:',
				'        # Each one is kept, so the basket can say how many.',
				'        self.items.extend([item] * count)'
			)
		);
		await repo.write(
			'src/main.rs',
			lines(
				'fn main() {',
				'    let total: u32 = 3;',
				'    let label = if total == 1 { "item" } else { "items" };',
				'    println!("{} {}", total, label);',
				'}'
			)
		);
		await repo.write(
			'styles/site.css',
			lines('.price {', '\tcolor: #1a7f37;', '\tfont-weight: 700;', '}')
		);
		await repo.write(
			'src/marks.ts',
			[
				"export const greeting = 'hel\u200Blo';\r",
				'export function shout(text: string): string {  ',
				"\treturn text.toUpperCase() + '!';",
				'}',
				''
			].join('\n')
		);
	}),

	/** Enough rows to cross the large-change threshold and scroll across chunks. */
	'long-file': defineFixture('long-file', async (repo) => {
		const numbered = (prefix: string): string =>
			Array.from({ length: 1_200 }, (_, i) => `${prefix} line ${String(i + 1)}\n`).join('');
		await repo.write('data/rows.txt', numbered('old'));
		await repo.commit('base');
		await repo.write('data/rows.txt', numbered('new'));
	}),

	/**
	 * The agent trials' repositories (tests/agent-trials/), for the journeys that
	 * show what an agent made of them. Each is copied into a folder named as the
	 * trial named it, so the page says the same as the agent read.
	 */
	'trial-shop': defineFixture('shop', buildShop),
	'trial-ledger': defineFixture('ledger', buildLedger),

	/**
	 * A history to choose from (J17), made in the week before the journey's
	 * clock: main with a merge, `discounts` three commits ahead of it and checked
	 * out, the first two with a test file added and changed (so tests are counted
	 * apart), main's commit before it adding a picture (a binary file, said with
	 * its size), an old local branch, a branch only on the remote, and a remote
	 * (a bare repository inside the clone's .git folder, so it is copied with
	 * it) whose main has a commit this copy has not fetched, while the local
	 * main has two the remote has not been sent, the newer only a test (so its
	 * size is all tests). The fetch is recorded only in
	 * the remote branches' reflogs, at a fixed time.
	 */
	history: defineFixture(
		'shop',
		async (repo) => {
			const server = '.git/server.git';
			await repo.git('init', '--quiet', '--bare', '--initial-branch=main', server);
			await repo.write('README.md', lines('# Shop', '', 'A small shop.'));
			await repo.write(
				'src/cart.ts',
				lines('export function total(items: number[]): number {', '\treturn items.length;', '}')
			);
			await repo.commit('Start the shop');
			await repo.write('src/prices.ts', lines('export const PRICES = { tea: 3, cake: 4 };'));
			await repo.write(
				'src/cart.ts',
				lines(
					"import { PRICES } from './prices.ts';",
					'',
					'export function total(items: (keyof typeof PRICES)[]): number {',
					'\treturn items.reduce((sum, item) => sum + PRICES[item], 0);',
					'}'
				)
			);
			await repo.commit('Add prices');
			await repo.git('checkout', '--quiet', '-b', 'loyalty-card');
			await repo.write('src/loyalty.ts', lines('export const STAMPS_FOR_A_FREE_TEA = 9;'));
			await repo.commit('Try a loyalty card');
			await repo.git('checkout', '--quiet', '-b', 'tidy-styles', 'main');
			await repo.write('styles/site.css', lines('body {', '\tfont-family: sans-serif;', '}'));
			await repo.commit('Tidy the styles');
			await repo.git('checkout', '--quiet', 'main');
			await repo.git('merge', '--quiet', '--no-ff', '-m', 'Merge the tidier styles', 'tidy-styles');
			await repo.git('branch', '--quiet', '-D', 'tidy-styles');
			await repo.write(
				'src/basket.ts',
				lines(
					"import { total } from './cart.ts';",
					'',
					'export function basketLine(items: Parameters<typeof total>[0]): string {',
					'\treturn `Total: ${total(items)}`;',
					'}'
				)
			);
			await repo.write('images/basket.png', BADGE_BEFORE);
			await repo.commit('Show the total in the basket');
			await repo.git('checkout', '--quiet', '-b', 'discounts');
			await repo.write('src/discount.ts', lines('export const RATES = { SPRING: 0.1 };'));
			await repo.write(
				'src/cart.test.ts',
				lines(
					"import { total } from './cart.ts';",
					'',
					"test('a basket of tea', () => expect(total(['tea'])).toBe(3));"
				)
			);
			await repo.commit('Add a discount rate');
			await repo.write(
				'src/cart.ts',
				lines(
					"import { RATES } from './discount.ts';",
					"import { PRICES } from './prices.ts';",
					'',
					'export function total(items: (keyof typeof PRICES)[], code?: keyof typeof RATES): number {',
					'\tconst sum = items.reduce((sum, item) => sum + PRICES[item], 0);',
					'\treturn code === undefined ? sum : sum * (1 - RATES[code]);',
					'}'
				)
			);
			await repo.write(
				'src/cart.test.ts',
				lines(
					"import { total } from './cart.ts';",
					'',
					"test('tea costs 3', () => expect(total(['tea'])).toBe(3));",
					"test('a spring discount', () => expect(total(['tea'], 'SPRING')).toBe(2.7));"
				)
			);
			await repo.commit('Apply discounts at checkout');
			await repo.write(
				'src/basket.ts',
				lines(
					"import { total } from './cart.ts';",
					'',
					'export function basketLine(items: Parameters<typeof total>[0], code?: string): string {',
					"\tconst saved = code === undefined ? '' : ` with ${code}`;",
					'\treturn `Total: ${total(items)}${saved}`;',
					'}'
				)
			);
			await repo.commit('Say which code was used');
			await repo.git('checkout', '--quiet', 'main');
			await repo.write('README.md', lines('# Shop', '', 'A small shop that sells tea and cake.'));
			await repo.commit('Describe the shop');
			await repo.git('checkout', '--quiet', '-b', 'new-menu');
			await repo.write('src/menu.ts', lines("export const MENU = ['tea', 'cake'];"));
			await repo.commit('Add a menu');
			// Sent to the server by its address, so that only the fetch makes the remote branches.
			await repo.git('push', '--quiet', server, 'main', 'discounts', 'new-menu');
			await repo.git('remote', 'add', 'origin', server);
			await repo.git('fetch', '--quiet', 'origin');
			await repo.git('remote', 'set-head', 'origin', 'main');
			// Then someone else adds to main on the server.
			await repo.git('checkout', '--quiet', '--detach', 'main');
			await repo.write('README.md', lines('# Shop', '', 'Open every day but Monday.'));
			await repo.commit('Say when the shop is open');
			// Advance the server directly. Some git versions update origin/main
			// when a push names the remote's address instead of its name.
			await repo.git(
				`--git-dir=${server}`,
				'fetch',
				'--quiet',
				'--no-write-fetch-head',
				join(repo.dir, '.git'),
				'HEAD:refs/heads/main'
			);
			// And main here gets a commit that is not pushed.
			await repo.git('checkout', '--quiet', 'main');
			await repo.write('src/receipt.ts', lines("export const THANKS = 'Thank you!';"));
			await repo.commit('Thank the customer on the receipt');
			await repo.write(
				'src/receipt.test.ts',
				lines(
					"import { THANKS } from './receipt.ts';",
					'',
					"test('the receipt thanks the customer', () => expect(THANKS).toBe('Thank you!'));"
				)
			);
			await repo.commit('Test the receipt');
			await repo.git('checkout', '--quiet', 'discounts');
			await repo.git('branch', '--quiet', '-D', 'new-menu');
			// Its time is the machine's; the reflogs hold the fetch's fixed one.
			await repo.remove('.git/FETCH_HEAD');
		},
		{ dates: { first: Math.floor(JOURNEY_TIME.getTime() / 1000) - 7 * 86_400, step: 12 * 3_600 } }
	),

	/** Changed images, uncommitted: one changed in place, one resized, one added, one deleted, and an SVG. */
	images: defineFixture('images', buildImages),
	/** A README changed, uncommitted, with pictures from the repository and the web (J32). */
	readme: defineFixture('readme', buildReadme),

	/**
	 * A TypeScript till indented with tabs, uncommitted: a method of a class
	 * whose header runs over several lines takes one more parameter (J34).
	 */
	till: defineFixture('till', async (repo) => {
		const till = (parameters: readonly string[]): string =>
			lines(
				'export class Till {',
				'\t/** Adds up what the till rang up. */',
				'\tasync total(',
				...parameters.map((parameter) => `\t\t${parameter},`),
				'\t): Promise<number> {',
				'\t\treturn items.reduce((sum, item) => sum + item, 0);',
				'\t}',
				'}'
			);
		await repo.write('src/till.ts', till(['items: readonly number[]']));
		await repo.commit('A till');
		await repo.write('src/till.ts', till(['items: readonly number[]', 'code?: string']));
	}),

	/** A Kotlin shop whose cart takes discounts, uncommitted (J33, `kotlin-fixtures.ts`). */
	kotlin: kotlinShop,
	/** A Kotlin shop whose checkout is new, to explore its names' definitions (J34, J35). */
	'kotlin-explore': kotlinToExplore,
	/** Twelve Kotlin products, one changed: more files than a journey's index takes (J34). */
	'kotlin-many': manyKotlinFiles,
	/** A Kotlin file renamed, with a line that used `Money` rewritten (finding references). */
	'kotlin-renamed': kotlinRenamed,
	/** A Kotlin ledger whose functions change only in their bodies (commenting on a declaration). */
	'kotlin-bodies': kotlinBodies,

	/**
	 * A clone of acme/shop on GitHub (J11), with nothing uncommitted: its origin
	 * is github.com's address, and the repository the stand-in GitHub serves as
	 * acme/shop, with its two open pull requests, is inside its .git folder
	 * (`GITHUB_UPSTREAM`), so it is copied with it.
	 */
	'on-github': defineFixture(
		'shop',
		async (repo) => {
			const upstream = await GitRepo.init(absolutePath(join(repo.dir, GITHUB_UPSTREAM)), {
				dates: { first: Math.floor(JOURNEY_TIME.getTime() / 1000) - 3 * 86_400, step: 3_600 }
			});
			await buildShopUpstream(upstream);
			// Its time is the fixture's, in the remote branches' reflogs: FETCH_HEAD's would be the machine's.
			await repo.git(
				'fetch',
				'--quiet',
				'--no-write-fetch-head',
				upstream.dir,
				'refs/heads/*:refs/remotes/origin/*'
			);
			await repo.git('checkout', '--quiet', '-B', 'main', 'refs/remotes/origin/main');
			await repo.git('remote', 'add', 'origin', SHOP_REMOTE);
		},
		{ dates: { first: Math.floor(JOURNEY_TIME.getTime() / 1000) - 3 * 86_400, step: 3_600 } }
	),

	/**
	 * A second round (J25): a shop on `main`, and the branch `discounts`,
	 * checked out with nothing uncommitted, that adds discount codes in one
	 * commit, so the Delve is the branch compared with main. The journey then
	 * commits on the branch and rebases it onto a main that moved on.
	 */
	'discount-branch': defineFixture('shop', async (repo) => {
		await repo.write('README.md', lines('# Shop', '', 'A small shop.'));
		await repo.write(
			'src/cart.ts',
			lines(
				"import { price } from './price.ts';",
				'',
				'export function total(items: readonly number[]): number {',
				'\treturn items.reduce((sum, item) => sum + price(item), 0);',
				'}'
			)
		);
		await repo.write('src/price.ts', lines('export const price = (cents: number) => cents / 100;'));
		await repo.write('src/labels.ts', lines(...LABELS));
		await repo.commit('A small shop');
		await repo.git('checkout', '--quiet', '-b', 'discounts');
		await repo.write('src/labels.ts', lines(...LABELS, "export const DISCOUNT = 'Discount';"));
		await repo.write(
			'src/cart.ts',
			lines(
				"import { discount } from './discount.ts';",
				"import { price } from './price.ts';",
				'',
				'export function total(items: readonly number[], code?: string): number {',
				'\tconst sum = items.reduce((sum, item) => sum + price(item), 0);',
				'\treturn code === undefined ? sum : discount(sum, code);',
				'}'
			)
		);
		await repo.write(
			'src/discount.ts',
			lines(
				'const CODES: Record<string, number> = { SPRING: 0.1, LOYAL: 0.15 };',
				'',
				'export function discount(sum: number, code: string): number {',
				'\treturn sum * (1 - (CODES[code] ?? 0));',
				'}'
			)
		);
		await repo.commit('Add discount codes');
	}),

	/**
	 * One long file, src/orders.ts, committed, with uncommitted changes in seven
	 * hunks, for a file whose lines an agent sorts into five sections (J4).
	 */
	orders: defineFixture('orders', async (repo) => {
		await repo.write('src/orders.ts', lines(...ORDERS));
		await repo.commit('Take orders');
		await repo.write('src/orders.ts', lines(...ORDERS_CHANGED));
	}),

	/** On main, with nothing uncommitted and no other branch: nothing new to review. */
	'nothing-new': defineFixture('nothing-new', async (repo) => {
		await repo.write('src/app.ts', lines('export const name = "app";'));
		await repo.commit('Start');
	})
} as const satisfies Record<string, Fixture>;

export type JourneyRepositoryName = keyof typeof JOURNEY_REPOSITORIES;

async function exists(path: string): Promise<boolean> {
	return access(path).then(
		() => true,
		() => false
	);
}

/** Builds a fixture once per run; workers that race each build their own and the first rename wins. */
async function template(key: string, fixture: Fixture): Promise<string> {
	const done = join(root(), 'templates', key);
	if (await exists(done)) return done;
	const building = join(root(), 'building', randomUUID());
	await fixture.build(await GitRepo.init(absolutePath(building), fixture.options));
	await mkdir(join(root(), 'templates'), { recursive: true });
	try {
		await rename(building, done);
	} catch {
		await rm(building, { recursive: true, force: true });
	}
	return done;
}

/** git's environment for the reviewer in journeys: a home and global config of the run's own. */
async function reviewerGitEnv(): Promise<Readonly<Record<string, string>>> {
	const home = join(root(), 'reviewer');
	await mkdir(join(home, 'xdg'), { recursive: true });
	await writeFile(join(home, 'gitconfig'), '');
	return {
		HOME: home,
		XDG_CONFIG_HOME: join(home, 'xdg'),
		GIT_CONFIG_GLOBAL: join(home, 'gitconfig'),
		GIT_CONFIG_NOSYSTEM: '1'
	};
}

let app: Promise<AppHandler> | undefined;

/** One journey's world: its folder, its daemon and the repositories it has asked for. */
export interface JourneyWorld {
	readonly daemon: RunningDaemon;
	/** The daemon's data folder: for a test that damages what is stored, never a journey. */
	readonly dataDirectory: string;
	/** A private copy of a named repository, in a folder named as its fixture is. */
	repository(name: JourneyRepositoryName): Promise<string>;
	/**
	 * Someone pushes a commit to an open pull request of the `on-github`
	 * repository in `directory`, on GitHub (the stand-in): `path` is written on
	 * its branch there, never in the clone.
	 */
	pushToPullRequest(
		directory: string,
		number: number,
		path: string,
		text: string,
		message: string
	): Promise<void>;
	/** Someone renames an open pull request of the `on-github` repository on GitHub (the stand-in). */
	retitlePullRequest(number: number, title: string): Promise<void>;
	/**
	 * The person signs in to GitHub (the stand-in) as the account `login`, as
	 * `gh auth switch` would, or with undefined signs out. Each journey starts
	 * signed in as `STAND_IN_USER`.
	 */
	signInToGitHub(login: string | undefined): void;
	/**
	 * A recorded agent trial (tests/agent-trials/recordings/), replayed in
	 * `directory` against this journey's daemon: every MCP call, in order, as
	 * the agent sent it. Fails if the tools now accept or refuse one of them
	 * otherwise. Gives the address of the page of the report the agent sorted.
	 */
	agentTrial(
		recording: string,
		directory: string,
		afterCreate?: (address: string) => Promise<void>
	): Promise<string>;
	agentCall(tool: string, args: Readonly<Record<string, unknown>>): Promise<string>;
	/**
	 * The address an agent is given for the uncommitted changes of `directory`:
	 * what `create_report` answers through MCP, from a session that asked for no
	 * browser window, as `diff-delver mcp --no-open` does.
	 */
	agentLink(directory: string): Promise<string>;
	/**
	 * What `diff-delver <args>` prints, and the address it opens, run in `directory`
	 * (or the journey's own empty folder) against this journey's daemon.
	 */
	command(
		args: readonly string[],
		directory: string | undefined
	): Promise<{ readonly output: string; readonly address: string }>;
	/**
	 * Where diff delver is on the journey's tailnet, while it serves there: its
	 * address, and the address of the stand-in `tailscale serve` that passes a
	 * device's requests on to it, as Tailscale does; undefined when it does not.
	 */
	onTailnet(): Promise<{ readonly address: string; readonly through: string } | undefined>;
	/**
	 * Changes what the journey's stand-in `tailscale` says from now on, as when
	 * the person signs out of Tailscale: for a test of what the page says
	 * while diff delver cannot serve on the tailnet.
	 */
	setTailscale(changes: Partial<StandInState>): Promise<void>;
	/**
	 * Moves the daemon's clock on by a minute and runs its repeating check
	 * now, so it looks at Tailscale again as it does every minute, and waits
	 * until that is done: for a test, never a journey, whose clock stays put.
	 */
	tailnetLooksAgain(): Promise<void>;
	/**
	 * Has the daemon ask the stand-in for the newest release now, when it is a
	 * release and it is due, and waits until it has: before a journey begins
	 * (`useNewerRelease`), or in a test.
	 */
	releaseLooksAgain(): Promise<void>;
	/**
	 * Holds the index of each tree read for going to a definition (DESIGN
	 * 8.7) once `read` of its files are read, until released: for the step
	 * that shows a peek while the index is still being read.
	 */
	holdIndex(read: number): { release: () => void };
	/** Stops the daemon and removes the journey's folder. */
	close(): Promise<void>;
}

/** What a test may change of the journey's world. */
export interface JourneyWorldOptions {
	/** Make the receipt PR target the discount PR. */
	readonly stackedPulls?: boolean;
	/** Screenshot journeys also exercise a cold start. */
	readonly freshWorkers?: boolean;
	/**
	 * The daemon is this release, and the stand-in GitHub names `newest` as the
	 * newest release (`release-stand-in.ts`): for what the pages say of a newer
	 * release, in J30 (`useNewerRelease`) and its spec; any other journey's
	 * build is no release.
	 */
	readonly release?: { readonly running: string; readonly newest: string };
	/**
	 * The most files in languages with packs whose tree the daemon indexes
	 * for going to a definition, lowered so a small repository is past it
	 * (J34); by default the daemon's own.
	 */
	readonly mostIndexedFiles?: number;
}

// One pair per Playwright process. Both threads unref when idle and exit with
// that process. Only grammars stay warm, never a daemon's results or database.
let workers: { code: CodeReader; colour: ColourWorker } | undefined;

function sharedWorkers() {
	workers ??= { code: new CodeReader(console.warn), colour: new ColourWorker(console.warn) };
	return workers;
}

export async function makeJourneyWorld(options: JourneyWorldOptions = {}): Promise<JourneyWorld> {
	app ??= loadAppHandler();
	const dir = join(root(), 'journeys', randomUUID());
	const elsewhere = join(dir, 'elsewhere');
	await mkdir(elsewhere, { recursive: true });
	const time = parseTimestamp(JOURNEY_TIME.getTime());
	const version = parseCodeVersion(
		options.release === undefined ? 'journey' : `${options.release.running}+journey`
	);
	const running =
		options.release === undefined ? undefined : parseReleaseVersion(options.release.running);
	if (running?.ok === false) throw new Error('The journey’s release does not parse.');
	// Never GitHub: the newest release is a stand-in's, asked only by a release.
	const releases =
		options.release === undefined
			? undefined
			: await startReleaseStandIn({ tag: `v${options.release.newest}` });
	// The build the header names: fixed, so no screenshot changes with each commit.
	const builtFrom = parseCommitId('a3f9c21d5e8b4f6071c2e9d3b8a7f5e4c1d0b9a8');
	const builtAt = parseTimestamp(JOURNEY_TIME.getTime() - 2 * 86_400_000);
	if (!time.ok || !version.ok || !builtFrom.ok || !builtAt.ok)
		throw new Error('The journey time, version or build does not parse.');
	// GitHub is a stand-in on this machine, so no journey reaches it.
	const github = await startGitHubStandIn();
	/** The person's sign-in to it, which `signInToGitHub` changes. */
	let gitHubToken: string | undefined = STAND_IN_TOKEN;
	const gitHubAccess = github.access(STAND_IN_TOKEN);
	const pulls = journeyPulls().map((p) =>
		options.stackedPulls && p.number === RECEIPT_PULL.number
			? { ...p, base: DISCOUNT_PULL.head }
			: p
	);
	/** Pull requests renamed since the fixture made them. */
	const titles = new Map<number, string>();
	const pullNumbered = (number: number): StandInPull | undefined => {
		const pull = pulls.find((p) => p.number === number);
		const title = titles.get(number);
		return pull === undefined || title === undefined ? pull : { ...pull, title };
	};
	// Tailscale is a stand-in too, so no journey runs the machine's or changes what it serves.
	await mkdir(join(dir, 'tailscale'));
	const stopLeftServes: (() => void)[] = [];
	const tailscale = await tailscaleStandInIn(absolutePath(join(dir, 'tailscale')), (stop) =>
		stopLeftServes.push(stop)
	);
	const account = parseAccountId(process.getuid?.() ?? -1);
	const clock = settableClock(time.value);
	// The daemon's repeating check, run as a daemon runs it, and on demand by tailnetLooksAgain.
	let check: (() => Promise<void>) | undefined;
	const dataDirectory = absolutePath(join(dir, 'data'));
	/** Where the index of each tree is held, until released (`holdIndex`). */
	let indexHold: { readonly at: number; readonly gate: Promise<undefined> } | undefined;
	const started = await startDaemon({
		...(options.freshWorkers ? {} : { sharedWorkers: sharedWorkers() }),
		codeIndex: {
			...(options.mostIndexedFiles === undefined ? {} : { mostFiles: options.mostIndexedFiles }),
			beforeFile: (file) =>
				indexHold !== undefined && file >= indexHold.at
					? indexHold.gate.then(() => undefined)
					: Promise.resolve()
		},
		dataDirectory,
		clock,
		repeat: (repeated) => {
			check = repeated;
			const timer = setInterval(() => void repeated(), LOCK_CHECK_EVERY_MS);
			timer.unref();
			return () => {
				clearInterval(timer);
			};
		},
		ids: sequentialIds(),
		version: version.value,
		build: {
			release: running?.value,
			commit: { commit: builtFrom.value, committedAt: builtAt.value, changes: false }
		},
		...(releases === undefined ? {} : { releases: releases.options() }),
		app: await app,
		repository: { gitEnv: await reviewerGitEnv() },
		// The journey's person is signed in to it, so a review can be posted.
		github: {
			...gitHubAccess,
			token: () => {
				const token = gitHubToken === undefined ? undefined : parseGitHubToken(gitHubToken);
				return Promise.resolve(token?.ok === true ? token.value : undefined);
			}
		},
		// Sizes on disk are not the same on every machine, nor when they come.
		measureDiskUsage: false,
		// The stand-in's serve runs as this process's account, as tailscaled would run as its own.
		tailscale: {
			command: tailscale.command,
			...(account.ok ? { account: account.value } : {})
		},
		machine: {
			home: absolutePath(dir),
			defaultDataDirectory: dataDirectory
		}
	});
	if (!started.ok) throw new Error(describeDaemonStartError(started.error));
	const daemon = started.value;
	await daemon.cleaned;
	const client = new ApiClient({ fetch, base: daemon.origin, token: daemon.token });

	return {
		daemon,
		dataDirectory,
		async repository(name) {
			const fixture = JOURNEY_REPOSITORIES[name];
			// A second repository of the same folder name, as a namesake elsewhere on the machine.
			const first = join(dir, 'src', fixture.name);
			const copy = (await exists(first)) ? join(dir, randomUUID(), fixture.name) : first;
			await cp(await template(name, fixture), copy, {
				recursive: true,
				verbatimSymlinks: true
			});
			if (name === 'on-github') {
				const upstream = GitRepo.open(absolutePath(join(copy, GITHUB_UPSTREAM)));
				github.addRepository(SHOP_OWNER, SHOP_NAME, upstream);
				for (const pull of pulls) await github.setPull(SHOP_OWNER, SHOP_NAME, pull);
				github.plantReview(SHOP_OWNER, SHOP_NAME, 7, {
					user: 'claude[bot]',
					state: 'COMMENTED',
					body: 'The calculation looks right. Could we test both boundaries?\n\n- No discount\n- A full discount'
				});
				github.plantReview(SHOP_OWNER, SHOP_NAME, 7, {
					user: 'chatgpt-codex-connector[bot]',
					state: 'COMMENTED',
					body: '',
					commitId: (await upstream.git('rev-parse', 'discount')).trim(),
					comments: [
						{
							path: 'src/discount.ts',
							line: 3,
							side: 'RIGHT',
							body: '**Check the range** before rounding.\nA rate above `1` gives a negative price.'
						}
					]
				});
			}
			return copy;
		},
		async pushToPullRequest(directory, number, path, text, message) {
			const pull = pullNumbered(number);
			if (pull === undefined)
				throw new Error(`The on-github repository has no pull request #${String(number)}.`);
			const upstream = GitRepo.open(absolutePath(join(directory, GITHUB_UPSTREAM)));
			await upstream.git('checkout', '--quiet', pull.head);
			await upstream.write(path, text);
			await upstream.git('add', '--all');
			await upstream.git('commit', '--quiet', '--no-verify', '-m', message);
			await upstream.git('checkout', '--quiet', 'main');
			await github.setPull(SHOP_OWNER, SHOP_NAME, pull);
		},
		signInToGitHub(login) {
			if (login === undefined || login === STAND_IN_USER) {
				gitHubToken = login === undefined ? undefined : STAND_IN_TOKEN;
				return;
			}
			gitHubToken = `stand-in-token-${login}`;
			github.addAccount(gitHubToken, login);
		},
		async retitlePullRequest(number, title) {
			titles.set(number, title);
			const pull = pullNumbered(number);
			if (pull === undefined)
				throw new Error(`The on-github repository has no pull request #${String(number)}.`);
			await github.setPull(SHOP_OWNER, SHOP_NAME, pull);
		},
		async agentTrial(name, directory, afterCreate) {
			const recording = await committedRecording(name);
			const report = recording.finalState.at(-1)?.id;
			if (report === undefined) throw new Error(`${name} made no report.`);
			const address = (): string => `${daemon.origin}/diffs/${report}`;
			const session = await mcpOverHttp({
				origin: daemon.origin,
				token: daemon.mcpToken,
				directory
			});
			const data = join(dir, 'data');
			const paths = { repository: directory, data, trial: dir };
			try {
				const { changed } = await replay(
					recording,
					{
						...session,
						async call(tool, args) {
							const answer = await session.call(tool, args);
							if (tool === 'create_report' && !answer.refused && afterCreate !== undefined) {
								await afterCreate(address());
								afterCreate = undefined;
							}
							return answer;
						}
					},
					paths,
					normaliser(paths)
				);
				if (changed.length > 0) {
					throw new Error(
						`The tools no longer take ${name}'s calls as recorded:\n${changed.join('\n')}`
					);
				}
			} finally {
				await session.close();
			}
			return address();
		},
		async agentCall(tool, args) {
			const session = await mcpOverHttp({ origin: daemon.origin, token: daemon.mcpToken });
			try {
				const answer = await session.call(tool, args);
				if (answer.refused) throw new Error(`${tool} was refused: ${answer.text}`);
				return answer.text;
			} finally {
				await session.close();
			}
		},
		async agentLink(directory) {
			const session = await mcpOverHttp({
				origin: daemon.origin,
				token: daemon.mcpToken,
				directory
			});
			try {
				const answer = await session.call('create_report', { source: 'working-tree' });
				const address = /Give the person this address to open it in their browser: (http:\S+)/.exec(
					answer.text
				)?.[1];
				if (answer.refused || address === undefined) {
					throw new Error(`create_report gave no address: ${answer.text}`);
				}
				return address;
			} finally {
				await session.close();
			}
		},
		async command(args, directory) {
			const parsed = parseCommandLine(args);
			if (!parsed.ok) return { output: describeCommandLineError(parsed.error), address: '' };
			const where = absolutePath(directory ?? elsewhere);
			const { command } = parsed.value;
			switch (command.kind) {
				case 'serve': {
					const address = `${daemon.origin}/`;
					return {
						output: `diff delver is running. Open this in your browser: ${address}`,
						address
					};
				}
				case 'start':
				case 'open':
				case 'choose': {
					const tailnet = parsed.value.tailscale
						? await tailnetOnOutcome(client, process.platform)
						: { lines: [], error: undefined };
					const before = [
						...tailnet.lines,
						...(tailnet.error === undefined ? [] : [tailnet.error])
					];
					const outcome =
						command.kind === 'start'
							? await startOutcome(client, where)
							: command.kind === 'choose'
								? await chooseOutcome(client, where)
								: await openOutcome(client, where, command.source);
					// As the command says after what it opened: a newer release, from a release's daemon alone.
					const newer = await newerReleaseLine(client, version.value, '');
					const after = newer === undefined ? [] : [newer];
					if (outcome.page === undefined)
						return { output: [...before, ...outcome.lines, ...after].join('\n'), address: '' };
					const address = `${daemon.origin}${outcome.page}`;
					return {
						output: [
							...before,
							...outcome.lines,
							`Open this in your browser: ${address}`,
							...after
						].join('\n'),
						address
					};
				}
				case 'tailscale': {
					// With a daemon running, as the journey's always is, the command asks it.
					if (command.off) {
						const changed = await client.changeTailnet(false);
						if (!changed.ok) throw new Error(describeApiError(changed.error));
						return { output: describeTailnetChange(changed.value).join('\n'), address: '' };
					}
					const state = await client.tailnetState();
					if (!state.ok) throw new Error(describeApiError(state.error));
					return { output: describeTailnetState(state.value).join('\n'), address: '' };
				}
				case 'stop':
				case 'mcp':
				case 'setup':
				case 'help':
				case 'version':
				case 'instances':
				case 'remove-instances':
				case 'upgrade':
					throw new Error(`diff-delver ${command.kind} opens no page; journeys do not run it.`);
			}
		},
		async onTailnet() {
			const state = daemon.tailnet.state();
			if (state.kind !== 'serving') return undefined;
			const serve = (await tailscale.serves())[0];
			if (serve === undefined) return undefined;
			return { address: state.address, through: `http://127.0.0.1:${String(serve.reachedAt)}` };
		},
		setTailscale: (changes) => tailscale.set(changes),
		holdIndex(read) {
			const gate = Promise.withResolvers<undefined>();
			indexHold = { at: read, gate: gate.promise };
			return {
				release: () => {
					indexHold = undefined;
					gate.resolve(undefined);
				}
			};
		},
		async releaseLooksAgain() {
			await daemon.releases.checkIfDue();
		},
		async tailnetLooksAgain() {
			clock.advance(TAILNET_RETRY_EVERY_MS);
			if (check === undefined) throw new Error('The daemon has not started its regular check yet.');
			await check();
			await daemon.tailnet.settled();
		},
		async close() {
			await daemon.stop();
			for (const stop of stopLeftServes) stop();
			await github.close();
			await releases?.close();
			await rm(dir, { recursive: true, force: true });
		}
	};
}
