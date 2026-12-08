/**
 * The viewer's speed on a large diff (docs/DEVELOPING.md, "Checking the experience"): 2,000
 * files and 200,000 changed lines, opened in the journey browser against a
 * daemon of the test's own. Time to first readable content, time to move to
 * the next file and time to tick one are recorded against their guidance,
 * and so are ticking and unticking the whole group, with the part requests
 * that sends bounded, opening the file picker, showing every file, putting
 * tests apart and back, moving to a match, the same side by side, and
 * showing, ticking and searching one change of 80,000 rows (the `long-file`
 * repository). `pnpm verify` reports a time over its guidance; time never
 * fails the test.
 *
 * Not a journey: it reads the clock and the page directly and takes no
 * screenshots. Moving and ticking are timed inside the page, from the key to
 * the frame that shows the result, so the browser driver's own work is not
 * counted.
 */
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { MEASURED_TIME_ANNOTATION } from '../../scripts/test-timings.ts';
import { WAIT_HANG_TIMEOUTS } from '../../scripts/test-time-limits.ts';
import { makeJourneyWorld } from '../support/journey-world.ts';
import { PART_REQUESTS_AT_ONCE } from '../../src/lib/ui/viewer/requests.ts';

function record(testInfo: TestInfo, what: string, ms: number, guidance: number): void {
	testInfo.annotations.push({
		type: MEASURED_TIME_ANNOTATION,
		description: JSON.stringify({ what, ms: Math.round(ms), guidance })
	});
}

/**
 * Waits until `check` holds in the page, checking once a frame, for as long as
 * an `expect` polls. Not an `expect` on a locator: each time one finds no
 * element yet, Playwright writes the whole page's accessibility tree for its
 * failure message, in the page, in one task. With 2,000 files drawn that task
 * takes seconds here and over a minute on CI, while it holds up the very
 * answers that would draw what it waits for, so the wait outlives its own
 * time limit.
 */
/** What a check in the page is given, since it runs where nothing of the test is. */
interface Look {
	readonly selector: string;
	readonly text: string;
}

async function inPage(page: Page, check: (look: Look) => boolean, look: Look): Promise<void> {
	await page.waitForFunction(check, look, {
		polling: 'raf',
		timeout: WAIT_HANG_TIMEOUTS.expectPolling
	});
}

/** Waits until a part's first line of code reads `text`. */
async function codeShows(page: Page, at: number, text: string): Promise<void> {
	await inPage(
		page,
		({ selector, text }) => document.querySelector(selector)?.textContent === text,
		{ selector: `#part-${String(at)} td.code`, text }
	);
}

/** Waits until something `selector` finds is drawn. */
async function drawn(page: Page, selector: string): Promise<void> {
	await inPage(page, ({ selector }) => document.querySelector(selector) !== null, {
		selector,
		text: ''
	});
}

/** Waits until the keyboard is on what `selector` finds, whose text starts with `text`. */
async function focusIsOn(page: Page, selector: string, text = ''): Promise<void> {
	await inPage(
		page,
		({ selector, text }) =>
			document.activeElement?.matches(selector) === true &&
			document.activeElement.textContent.trim().startsWith(text),
		{ selector, text }
	);
}

/** What a part shows when it is ready: its first line of code, and, when asked, focus. */
interface Ready {
	readonly at: number;
	/** Its first line of code; undefined for a part that is put away. */
	readonly text?: string;
	readonly focused: boolean;
	readonly checked?: boolean;
}

/**
 * Presses `key` in the page, as its keyboard shortcuts hear it, and gives the
 * milliseconds until a frame shows the part ready.
 */
function timeKey(page: Page, key: string, ready: Ready): Promise<number> {
	return page.evaluate(
		({ key, ready }) =>
			new Promise<number>((resolve) => {
				const isReady = (): boolean => {
					const part = document.getElementById(`part-${String(ready.at)}`);
					const code = part?.querySelector('td.code');
					const toggle = document.getElementById(`part-${String(ready.at)}-toggle`);
					const box = part?.querySelector<HTMLInputElement>('input[type=checkbox]');
					return (
						(ready.text === undefined || code?.textContent === ready.text) &&
						(!ready.focused || document.activeElement === toggle) &&
						(ready.checked === undefined || box?.checked === ready.checked)
					);
				};
				const started = performance.now();
				(document.activeElement ?? document.body).dispatchEvent(
					new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
				);
				const look = (): void => {
					if (isReady()) resolve(performance.now() - started);
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			}),
		{ key, ready }
	);
}

/**
 * Presses Enter in the search box, as the person moving to the next match
 * does, and gives the milliseconds until a frame shows the match it moved to
 * marked on the screen and the count saying which it is, another than before.
 */
function timeNextMatch(page: Page): Promise<number> {
	return page.evaluate(
		() =>
			new Promise<number>((resolve) => {
				const status = (): string => document.getElementById('search-status')?.textContent ?? '';
				const before = status();
				const started = performance.now();
				(document.activeElement ?? document.body).dispatchEvent(
					new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
				);
				const look = (): void => {
					const now = status().trim();
					const box = document.querySelector('mark.match.current')?.getBoundingClientRect();
					const shown = box !== undefined && box.top >= 0 && box.bottom <= window.innerHeight;
					if (now !== before.trim() && /^[0-9,]+ of /.test(now) && shown) {
						resolve(performance.now() - started);
					} else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			})
	);
}

/**
 * Clicks the element at `selector` in the page and gives the milliseconds
 * until a frame shows each selector's element starting with its text.
 */
function timeClick(
	page: Page,
	selector: string,
	ready: () => readonly (readonly [string, string])[]
): Promise<number> {
	return page.evaluate(
		({ selector, wanted }) =>
			new Promise<number>((resolve, reject) => {
				const target = document.querySelector<HTMLElement>(selector);
				if (target === null) {
					reject(new Error(`Nothing on the page matches ${selector}`));
					return;
				}
				const started = performance.now();
				target.click();
				const look = (): void => {
					const shown = wanted.every(([where, text]) =>
						(document.querySelector(where)?.textContent ?? '').trim().startsWith(text)
					);
					if (shown) resolve(performance.now() - started);
					else requestAnimationFrame(look);
				};
				requestAnimationFrame(look);
			}),
		{ selector, wanted: ready() }
	);
}

/** Separate the picker opening, the HTTP round trip, and painting the options. */
async function measureFilePicker(page: Page, testInfo: TestInfo): Promise<void> {
	const measured = await page.evaluate(async () => {
		const frame = (): Promise<void> =>
			new Promise((ready) => {
				requestAnimationFrame(() => {
					ready();
				});
			});
		const waitForOptions = async (name: string, after: number, expectedPath?: string) => {
			for (;;) {
				await frame();
				const option = document.querySelector<HTMLElement>('#file-matches [role="option"]');
				if (
					option?.offsetHeight !== undefined &&
					option.offsetHeight > 0 &&
					(expectedPath === undefined || option.textContent.includes(expectedPath))
				) {
					const resource = performance.getEntriesByType('resource').findLast((entry) => {
						const url = new URL(entry.name);
						return (
							entry.startTime >= after &&
							url.pathname.endsWith('/files') &&
							url.searchParams.get('name') === name
						);
					});
					if (resource instanceof PerformanceResourceTiming) {
						const now = performance.now();
						return {
							response: resource.duration,
							render: now - resource.responseEnd,
							total: now - after
						};
					}
				}
			}
		};

		performance.clearResourceTimings();
		const started = performance.now();
		(document.activeElement ?? document.body).dispatchEvent(
			new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true })
		);
		await frame();
		const input = document.querySelector<HTMLInputElement>('#file-name');
		if (input === null || document.activeElement !== input)
			throw new Error('File picker did not focus its input');
		const focus = performance.now() - started;
		const initial = await waitForOptions('', started);
		const typed = performance.now();
		input.value = 'm14f1499';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		const fuzzy = await waitForOptions(input.value, typed, 'src/module-14/file-1499.ts');
		return { focus, initial, fuzzy };
	});
	record(testInfo, 'time to focus the file picker, 2,000 files', measured.focus, 250);
	for (const [name, timing] of [
		['initial', measured.initial],
		['fuzzy', measured.fuzzy]
	] as const) {
		record(testInfo, `${name} filename response, 2,000 files`, timing.response, 500);
		record(
			testInfo,
			`time from response to ${name} filename options, 2,000 files`,
			timing.render,
			250
		);
		record(testInfo, `time to show ${name} filename options, 2,000 files`, timing.total, 500);
	}
}

test('one change of 80,000 rows is shown and ticked quickly', async ({ page }, testInfo) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('long-file');
		const run = await world.command([], repo);
		await page.goto(run.address);
		const part = page.getByRole('article', { name: 'data/rows.txt' });
		await expect(part).toContainText('This is a large change: 80,000 lines.');
		await part.getByRole('button', { name: 'Show this large change' }).focus();
		// Shown: from the key to its first and last rows drawn.
		const showing = performance.now();
		await page.keyboard.press('Enter');
		await page.waitForFunction(
			() => document.querySelector('#part-0 td.code')?.textContent === 'old line 1',
			undefined,
			{ polling: 'raf' }
		);
		record(testInfo, 'time to show a change of 80,000 rows', performance.now() - showing, 1_000);
		// Ticked: from the key to the box shown ticked.
		// The only file: once ticked, everything is reviewed, and focus goes there.
		const ticked = await timeKey(page, 'r', { at: 0, focused: false, checked: true });
		record(testInfo, 'time to tick a change of 80,000 rows', ticked, 500);
		await expect(page.getByRole('complementary', { name: 'Outline' })).toContainText(
			'Everything reviewed'
		);
		// A match deep in it, now put away as reviewed: found, and reached with one key.
		await page.keyboard.press('/');
		await page.keyboard.type('new line 39999');
		await expect(page.locator('#search-status')).toHaveText(
			'1 match in 1 file. Press Enter to go to the first.'
		);
		const reached = await timeNextMatch(page);
		record(testInfo, 'time to reach a match deep in a change of 80,000 rows', reached, 1_500);
		await expect(page.locator('mark.match.current')).toHaveText('new line 39999');
		await page.keyboard.press('Escape');
		await page.keyboard.press('t');
		await expect(page.getByRole('option', { name: /data\/rows.txt/ })).toBeVisible();
		const openingFile = performance.now();
		await page.keyboard.press('Enter');
		const reader = page.getByRole('dialog', { name: 'data/rows.txt' });
		await expect(reader.locator('code').first()).toHaveText('new line 1');
		record(
			testInfo,
			'time to open a 40,000-line snapshot file',
			performance.now() - openingFile,
			750
		);
		await expect(reader.locator('code')).toHaveCount(200);
		await reader.getByRole('spinbutton', { name: 'Go to line' }).fill('39999');
		await reader.getByRole('button', { name: 'Go', exact: true }).press('Enter');
		await expect(reader.locator('code').last()).toHaveText('new line 40000');
		await expect(reader.locator('code')).toHaveCount(200);

		// A single dense line remains readable without a DOM node for every tab.
		await page.keyboard.press('Escape');
		await expect(reader).toBeHidden();
		await page.keyboard.press('t');
		await page.getByRole('combobox', { name: 'File name or path' }).fill('dense');
		await expect(page.getByRole('option', { name: 'data/dense.txt' })).toBeVisible();
		await page.keyboard.press('Enter');
		const dense = page.getByRole('dialog', { name: 'data/dense.txt' });
		await expect(dense.locator('code')).toHaveText(/^a\\x09.*end$/);
	} finally {
		await world.close();
	}
});

test('a diff of 2,000 files and 200,000 changed lines opens and moves at once', async ({
	page
}, testInfo) => {
	const world = await makeJourneyWorld();
	try {
		const repo = await world.repository('large');
		const run = await world.command([], repo);
		expect(run.output).toContain('2,000 files changed, 100,000 lines added and 100,000 removed');

		// First readable content: the first file's changed lines on the screen.
		const opening = performance.now();
		await page.goto(run.address);
		await page.waitForFunction(
			() => document.querySelector('#part-0 td.code')?.textContent === 'old line 1',
			undefined,
			{ polling: 'raf' }
		);
		record(
			testInfo,
			'time to first readable content, 2,000 files',
			performance.now() - opening,
			1_500
		);
		// Its colours, which come after it is readable, never before.
		await page.waitForFunction(
			() => document.querySelector('#part-0 td.code span[class^="code-"]') !== null,
			undefined,
			{ polling: 'raf' }
		);
		record(
			testInfo,
			'time to coloured code on the first screen, 2,000 files',
			performance.now() - opening,
			2_500
		);
		await expect(page.getByRole('complementary', { name: 'Outline' })).toContainText(
			'0 of 200,000 reviewed'
		);

		// Moving to the next file: focus on it and its lines drawn. The slowest of several.
		await page.getByRole('button', { name: /^Start reviewing/ }).press('Enter');
		await expect(page.locator('#part-0-toggle')).toBeFocused();
		let slowest = 0;
		for (let at = 1; at <= 5; at += 1) {
			slowest = Math.max(
				slowest,
				await timeKey(page, 'j', { at, text: 'old line 1', focused: true })
			);
		}
		record(testInfo, 'time to move to the next file, 2,000 files', slowest, 200);

		// Ticking the file and seeing it ticked.
		// A ticked file is put away, so only its tick is looked for; then r goes on to the next.
		const ticked = await timeKey(page, 'r', {
			at: 5,
			focused: false,
			checked: true
		});
		record(testInfo, 'time to tick a file, 2,000 files', ticked, 500);
		await expect(page.locator('#part-6-toggle')).toBeFocused();
		await expect(page.getByRole('complementary', { name: 'Outline' })).toContainText(
			'100 of 200,000 reviewed'
		);

		// Ticking and unticking the whole group: every part is opened again, but only
		// those near the screen fetch their lines, a few at a time, and none fails.
		let inFlight = 0;
		let mostInFlight = 0;
		let partRequests = 0;
		const isPart = (url: string): boolean => url.includes('/part?');
		page.on('request', (request) => {
			if (!isPart(request.url())) return;
			partRequests += 1;
			inFlight += 1;
			mostInFlight = Math.max(mostInFlight, inFlight);
		});
		const ended = (url: string): void => {
			if (isPart(url)) inFlight -= 1;
		};
		page.on('requestfinished', (request) => {
			ended(request.url());
		});
		page.on('requestfailed', (request) => {
			ended(request.url());
		});
		// Timed in the page, from the press to the frame that shows the result: a
		// locator's role query walks all 2,000 parts and would take longer than the page.
		const group = 'input[aria-label="All reviewed: Not sorted yet"]';
		const progress = '[data-progress]';
		const groupTicked = await timeClick(page, group, () => [
			['[data-progress]', 'Everything reviewed']
		]);
		record(testInfo, 'time to tick a group of 2,000 files', groupTicked, 1_000);
		partRequests = 0;
		const unticked = await timeClick(page, group, () => [
			[progress, '0 of 200,000 reviewed'],
			['#part-0 td.code', 'old line 1']
		]);
		record(testInfo, 'time to untick a group of 2,000 files', unticked, 1_000);
		await expect.poll(() => inFlight).toBe(0);
		expect(mostInFlight).toBeLessThanOrEqual(PART_REQUESTS_AT_ONCE);
		expect(partRequests).toBeLessThan(100);
		await expect(page.getByText('diff delver is not answering')).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);

		// Every file once: the by-file view, to its heading and first file drawn.
		await page.locator('#view-menu').press('Enter');
		await focusIsOn(page, '[role="menuitemradio"]', 'By section');
		const switched = await timeClick(
			page,
			'[role="menuitemradio"] + [role="menuitemradio"]',
			() => [
				['#by-file-heading', 'Every file'],
				['.by-file li .path', 'src/module-00/file-0000.ts']
			]
		);
		record(testInfo, 'time to show every file, 2,000 files', switched, 500);
		await expect(page.getByRole('heading', { name: /^Every file/ })).toBeFocused();

		// Searching every file: from the last key typed to the count of matches shown.
		await page.keyboard.press('/');
		await focusIsOn(page, '#search-input');
		await page.keyboard.type('new line 3');
		const searching = performance.now();
		await page.keyboard.type('7');
		await page.waitForFunction(
			() =>
				(document.getElementById('search-status')?.textContent ?? '').startsWith(
					'2,000 matches in 2,000 files'
				),
			undefined,
			{ polling: 'raf' }
		);
		record(
			testInfo,
			'time from typing to search results, 2,000 files',
			performance.now() - searching,
			1_000
		);
		// From match to match, each in a file of its own whose lines may not be fetched yet.
		let slowestMatch = 0;
		for (let n = 1; n <= 5; n += 1) {
			slowestMatch = Math.max(slowestMatch, await timeNextMatch(page));
		}
		record(testInfo, 'time to move to the next match, 2,000 files', slowestMatch, 300);
		await page.keyboard.press('Escape');
		await measureFilePicker(page, testInfo);
	} finally {
		await world.close();
	}
});

test('side by side, a diff of 2,000 files opens and moves at once, and a change of 80,000 rows shows quickly', async ({
	page
}, testInfo) => {
	const world = await makeJourneyWorld();
	try {
		const run = await world.command([], await world.repository('large'));
		await page.goto(run.address);
		await codeShows(page, 0, 'old line 1');
		// Side by side is remembered, so the page opened again shows it from the start.
		await page.keyboard.press('s');
		await drawn(page, '#part-0 table.split td.code');
		const opening = performance.now();
		await page.reload();
		await page.waitForFunction(
			() => document.querySelector('#part-0 table.split td.code')?.textContent === 'old line 1',
			undefined,
			{ polling: 'raf' }
		);
		record(
			testInfo,
			'time to first readable content side by side, 2,000 files',
			performance.now() - opening,
			1_500
		);
		await page.getByRole('button', { name: /^Start reviewing/ }).press('Enter');
		await expect(page.locator('#part-0-toggle')).toBeFocused();
		let slowest = 0;
		for (let at = 1; at <= 5; at += 1) {
			slowest = Math.max(
				slowest,
				await timeKey(page, 'j', { at, text: 'old line 1', focused: true })
			);
		}
		record(testInfo, 'time to move to the next file side by side, 2,000 files', slowest, 200);
		const ticked = await timeKey(page, 'r', { at: 5, focused: false, checked: true });
		record(testInfo, 'time to tick a file side by side, 2,000 files', ticked, 500);
		await expect(page.locator('#part-6-toggle')).toBeFocused();

		// One change of 80,000 rows, side by side: 40,000 rows of pairs.
		const long = await world.command([], await world.repository('long-file'));
		await page.goto(long.address);
		const part = page.getByRole('article', { name: 'data/rows.txt' });
		await part.getByRole('button', { name: 'Show this large change' }).focus();
		const showing = performance.now();
		await page.keyboard.press('Enter');
		await page.waitForFunction(
			() => document.querySelector('#part-0 table.split td.code')?.textContent === 'old line 1',
			undefined,
			{ polling: 'raf' }
		);
		record(
			testInfo,
			'time to show a change of 80,000 rows side by side',
			performance.now() - showing,
			1_000
		);
	} finally {
		await world.close();
	}
});

test('tests of a diff of 2,000 files are put apart, and back, quickly', async ({
	page
}, testInfo) => {
	const world = await makeJourneyWorld();
	try {
		const run = await world.command([], await world.repository('large'));
		const report = new URL(run.address).pathname.split('/').at(-1) ?? '';
		// Two sections of a thousand files, 300 of them tests.
		await world.agentCall('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'first', title: 'First half' },
				{ id: 'second', title: 'Second half' }
			]
		});
		const tests = new Set([0, 1, 10]);
		await world.agentCall('assign', {
			report,
			version: 1,
			items: Array.from({ length: 20 }, (_, i) => ({
				glob: `src/module-${String(i).padStart(2, '0')}/**`,
				section: i < 10 ? 'first' : 'second',
				role: tests.has(i) ? 'test' : 'code'
			}))
		});
		await page.goto(run.address);
		await codeShows(page, 0, 'old line 1');
		await expect(page.locator('#part-1999')).toHaveCount(1);
		/** From the key to a frame with the tests there, or not, and the first file wanted with its code. */
		const pressed = (apart: boolean, path: string): Promise<number> =>
			page.evaluate(
				({ apart, path }) =>
					new Promise<number>((resolve) => {
						const started = performance.now();
						(document.activeElement ?? document.body).dispatchEvent(
							new KeyboardEvent('keydown', { key: 'T', bubbles: true, cancelable: true })
						);
						const look = (): void => {
							const part = [...document.querySelectorAll('article.part')].find((article) => {
								const box = article.getBoundingClientRect();
								return box.bottom > 100 && box.top < window.innerHeight;
							});
							if (
								(document.getElementById('outline-tests') !== null) === apart &&
								part?.querySelector('.path')?.textContent.trim() === path &&
								part.querySelector('td.code')?.textContent === 'old line 1'
							) {
								resolve(performance.now() - started);
							} else requestAnimationFrame(look);
						};
						requestAnimationFrame(look);
					}),
				{ apart, path }
			);
		const first = 'src/module-00/file-0000.ts';
		const code = 'src/module-02/file-0200.ts';
		record(testInfo, 'time to put tests apart, 2,000 files', await pressed(true, code), 1_500);
		record(testInfo, 'time to put tests back, 2,000 files', await pressed(false, first), 1_500);
		// From the last file, with every one before it drawn again.
		await page.keyboard.press('k');
		const last = 'src/module-19/file-1999.ts';
		await codeShows(page, 1999, 'old line 1');
		await expect(page.locator('#part-1999-toggle')).toBeFocused();
		record(
			testInfo,
			'time to put tests apart from the last file, 2,000 files',
			await pressed(true, last),
			2_000
		);
	} finally {
		await world.close();
	}
});
