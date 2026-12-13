import { expect, test, type Page, type Route } from '@playwright/test';
import { makeJourneyWorld } from '../support/journey-world.ts';

// The outline marks the file the keyboard is in until the reader scrolls by
// their own input (src/lib/ui/viewer/reading-line.svelte.ts). Space on a file's
// tick box ticks it and scrolls nothing of itself: when the tick puts the file
// away at the foot of the page, the page grows shorter and the browser scrolls
// it up, and that scroll, which comes just after Space, is the page's own, so
// the mark stays on the file (J2's "Changes to files themselves").
test('ticking a file with Space at the foot of the page keeps the outline on it', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('assorted');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const marked = outline.locator('a[href^="#part-"][aria-current="location"]');
		const tick = page
			.getByRole('article', { name: 'src/new-name.ts' })
			.getByRole('checkbox', { name: 'Reviewed: src/new-name.ts' });
		await tick.focus();
		// The page at its foot, by no input of the reader's: another file is under the reading
		// line. Its height is let settle first, so the foot is still the foot when Space is pressed.
		const before = await page.evaluate(
			() =>
				new Promise<number>((resolve) => {
					let last = -1;
					let steady = 0;
					const look = (): void => {
						const height = document.documentElement.scrollHeight;
						steady = height === last ? steady + 1 : 0;
						last = height;
						if (steady < 2) {
							requestAnimationFrame(look);
							return;
						}
						window.scrollTo(0, height);
						resolve(height);
					};
					requestAnimationFrame(look);
				})
		);
		await expect(marked).toHaveAccessibleName(/^src\/new-name\.ts,/);

		// The page's refreshes are held from before the tick until the reader has scrolled, so
		// none applies the frame the tick changed while the keyboard alone says where they are.
		// The tick's own answer leaves the page's frame stamp as it was: the first refresh after
		// it is the one that reads the changed frame, and `data-frame` says when it is applied.
		const frameBefore = await page.locator('main[data-frame]').getAttribute('data-frame');
		expect(frameBefore).toBeTruthy();
		const isRefresh = (url: URL): boolean =>
			/^\/api\/diffs\/[^/]+$/.test(url.pathname) && url.searchParams.has('since');
		const held: Route[] = [];
		let holding = true;
		await page.route(isRefresh, (route) => {
			if (holding) held.push(route);
			else void route.continue();
		});

		await page.keyboard.press(' ');
		await expect(tick).toBeChecked();
		// The file put away, the page grew shorter and the browser scrolled it up; once that
		// scroll's event has come, two frames on, the outline has said where the reader is. It
		// is read once, not waited for: the page's own refresh, now and then, would mend it.
		await expect
			.poll(() =>
				page.evaluate((heightBefore) => {
					const height = document.documentElement.scrollHeight;
					return {
						shorter: height < heightBefore,
						atFoot: window.scrollY >= height - window.innerHeight - 1
					};
				}, before)
			)
			.toEqual({ shorter: true, atFoot: true });
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							resolve();
						});
					});
				})
		);
		expect(await marked.getAttribute('title')).toBe('src/new-name.ts');

		// A key that scrolls the page is the reader's: the outline follows the line. The page's
		// own refresh, now and then, reads the frame the tick changed again, while the keyboard
		// is still on the file; the outline stays where the reader scrolled, not on that file.
		// The page draws no frame for longer than `SCROLL_STARTS_WITHIN_MS` after the key, as on a
		// busy machine: the key's scroll, which starts only once it draws, is still the reader's.
		await page.evaluate(() => {
			const busy = (event: KeyboardEvent): void => {
				if (event.key !== 'PageUp') return;
				window.removeEventListener('keydown', busy, true);
				// Held once the key has reached every listener, whichever was added first.
				setTimeout(() => {
					const from = performance.now();
					while (performance.now() - from < 600) {
						// The page's main thread held, as a busy machine holds it.
					}
				}, 0);
			};
			window.addEventListener('keydown', busy, true);
		});
		await page.keyboard.press('PageUp');
		// Off that file, onto another or onto a section's head, where the line may rest on none.
		await expect(outline.locator('[aria-current="location"][title="src/new-name.ts"]')).toHaveCount(
			0
		);
		// No refresh in flight before the hold, or sent without `since`, applied the changed
		// frame meanwhile, so what follows is a refresh after the reader scrolled.
		expect(
			await page.locator('main[data-frame]').getAttribute('data-frame'),
			'the frame before the hold was let go'
		).toBe(frameBefore);
		holding = false;
		await Promise.all(held.map((route) => route.continue()));
		await page.unroute(isRefresh);
		// A refresh sent before the tick's answer came is let go unused; the next, five seconds
		// on, applies the changed frame.
		await expect(page.locator('main[data-frame]')).not.toHaveAttribute(
			'data-frame',
			frameBefore ?? '',
			{ timeout: 15_000 }
		);
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							resolve();
						});
					});
				})
		);
		expect(
			await outline.locator('[aria-current="location"][title="src/new-name.ts"]').count()
		).toBe(0);
	} finally {
		await world.close();
	}
});

// The keyboard moved to another control of the file it is already in puts the
// outline back on that file, however far the reader has scrolled from it since:
// where the reader is has not changed, so only the move itself can say so.
test('moving the keyboard within a file the reader scrolled away from marks it again', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('assorted');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const marked = outline.locator('a[href^="#part-"][aria-current="location"]');
		const file = page.getByRole('article', { name: 'notes/odd.txt' });
		const tick = file.getByRole('checkbox', { name: 'Reviewed: notes/odd.txt' });

		// The keyboard on the file, with the page at its foot, by no input of the reader's.
		await page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
		});
		await tick.focus();
		await expect(marked).toHaveAccessibleName(/^notes\/odd\.txt,/);

		// The reader scrolls to the top with the wheel: the outline follows the line, off the
		// file, which is still on the screen below it.
		await page.mouse.move(400, 400);
		await page.mouse.wheel(0, -2000);
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
		await expect(outline.locator('[aria-current="location"]')).toHaveCount(1);
		await expect(outline.locator('[aria-current="location"][title="notes/odd.txt"]')).toHaveCount(
			0
		);
		await expect(tick).toBeInViewport();

		// Tab to the file's lines, in the same file: the outline marks it again.
		await page.keyboard.press('Tab');
		await expect(
			file.getByRole('button', { name: /^Comment on, flag or ask about line/ }).first()
		).toBeFocused();
		await expect(marked).toHaveAccessibleName(/^notes\/odd\.txt,/);
	} finally {
		await world.close();
	}
});

// Focus given back to the control that had it, as when the list of keys or the
// search closes, is no move of the reader's: the outline stays where they
// scrolled, though the keyboard is back in a file further down.
test('focus given back to a file the reader scrolled away from leaves the outline where they scrolled', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('assorted');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const current = outline.locator('[aria-current="location"]');
		const marked = outline.locator('a[href^="#part-"][aria-current="location"]');
		const tick = page
			.getByRole('article', { name: 'notes/odd.txt' })
			.getByRole('checkbox', { name: 'Reviewed: notes/odd.txt' });

		// The keyboard on the file, with the page at its foot, by no input of the reader's.
		await page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
		});
		await tick.focus();
		await expect(marked).toHaveAccessibleName(/^notes\/odd\.txt,/);

		// The reader scrolls to the top with the wheel: the outline follows the line.
		await page.mouse.move(400, 400);
		await page.mouse.wheel(0, -2000);
		await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
		await expect(current).toHaveCount(1);
		await expect(outline.locator('[aria-current="location"][title="notes/odd.txt"]')).toHaveCount(
			0
		);
		const scrolledTo = await current.textContent();

		// The list of keys, opened and closed: the keyboard is back on the tick.
		await page.keyboard.press('?');
		await expect(page.getByRole('dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByRole('dialog')).toHaveCount(0);
		await expect(tick).toBeFocused();
		await expect(current).toHaveCount(1);
		await expect(current).toHaveText(scrolledTo ?? '');

		// The search, opened and closed: the same.
		await page.keyboard.press('/');
		await expect(page.getByRole('searchbox')).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(tick).toBeFocused();
		await expect(current).toHaveCount(1);
		await expect(current).toHaveText(scrolledTo ?? '');
	} finally {
		await world.close();
	}
});

// Focus the page hands on as a box closes, to the line's number or to the
// comment, is no move of the reader's either: the outline stays where they
// scrolled while the box was open, though the keyboard is back in its file.
test('focus handed on as a comment box closes leaves the outline where the reader scrolled', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('assorted');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const current = outline.locator('[aria-current="location"]');
		const marked = outline.locator('a[href^="#part-"][aria-current="location"]');
		const file = page.getByRole('article', { name: 'notes/odd.txt' });
		const number = file.locator('button.pick-line').first();
		const box = file.getByRole('textbox');

		/** The wheel to the top of the page, with the outline then on another file. */
		const scrollAway = async (): Promise<string | null> => {
			await page.mouse.move(400, 400);
			await page.mouse.wheel(0, -100000);
			await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
			await expect(current).toHaveCount(1);
			await expect(outline.locator('[aria-current="location"][title="notes/odd.txt"]')).toHaveCount(
				0
			);
			return current.textContent();
		};

		// A comment box on the file's first line, with a word in it.
		await page.evaluate(() => {
			window.scrollTo(0, document.documentElement.scrollHeight);
		});
		await number.focus();
		await expect(marked).toHaveAccessibleName(/^notes\/odd\.txt,/);
		const line = await number.getAttribute('data-reading-line');
		await page.keyboard.press('c');
		await expect(box).toBeFocused();
		await page.keyboard.type('Why?');

		// The reader scrolls away, then saves: the keyboard is back on the line's number.
		const scrolledTo = await scrollAway();
		await page.keyboard.press('Control+Enter');
		await expect(file.locator(`button.pick-line[data-reading-line="${line ?? ''}"]`)).toBeFocused();
		await expect(current).toHaveCount(1);
		await expect(current).toHaveText(scrolledTo ?? '');

		// Its words edited, with the reader scrolled away meanwhile: the keyboard goes to the comment.
		const comment = file.getByRole('article', { name: /^Your comment on/ });
		await comment.getByRole('button', { name: 'Edit' }).focus();
		await expect(marked).toHaveAccessibleName(/^notes\/odd\.txt,/);
		await page.keyboard.press('Enter');
		await expect(box).toBeFocused();
		await page.keyboard.type(' Really?');
		const scrolledAgain = await scrollAway();
		await page.keyboard.press('Control+Enter');
		await expect(comment).toBeFocused();
		await expect(current).toHaveCount(1);
		await expect(current).toHaveText(scrolledAgain ?? '');
	} finally {
		await world.close();
	}
});

// A regroup with the keyboard outside the diff, as from the View menu, keeps
// the file the reader moved to when it is still on the screen once the page is
// laid out again, though the page is at its top and keeps nothing in place.
test('putting tests apart from the menu on a page that does not scroll keeps the file the reader moved to', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		await page.setViewportSize({ width: 1280, height: 2400 });
		const directory = await world.repository('tested');
		const { address } = await world.command([], directory);
		await page.goto(address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		expect(
			await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight)
		).toBe(true);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const marked = outline.locator('a[href^="#part-"][aria-current="location"]');
		await page.keyboard.press('j');
		await page.keyboard.press('j');
		await expect(marked).toHaveAccessibleName(/^src\/cart\.test\.ts,/);

		const view = page.getByRole('button', { name: 'View', exact: true });
		await view.click();
		await page.getByRole('menuitemradio', { name: /Tests apart/ }).click();
		await expect(page.getByRole('article').first()).toHaveAccessibleName('src/cart.ts');
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
		await expect(marked).toHaveAccessibleName(/^src\/cart\.test\.ts,/);
		// Some frames later, once the page has settled, it stays so.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					let frames = 0;
					const next = (): void => {
						frames += 1;
						if (frames === 20) resolve();
						else requestAnimationFrame(next);
					};
					requestAnimationFrame(next);
				})
		);
		await expect(marked).toHaveAccessibleName(/^src\/cart\.test\.ts,/);
	} finally {
		await world.close();
	}
});

// A key that moves the keyboard into another section's file scrolls the page to
// it, and that scroll is the reader's: the outline follows the reading line.
// Its scroll event comes with the next frame, so a next key pressed within the
// same frame, as with a key held down or keys sent one after the other, comes
// first; the move is still the first key's, never the page's own because the
// next key has not moved the window since. The first key and its move are made
// at the start of a frame, and the next key in a task of its own straight
// after, long before the next frame, so they always come in that order.
test('a key pressed before the frame that brings the last key’s scroll still leaves the outline on the reading line', async ({
	page
}) => {
	const world = await makeJourneyWorld();
	try {
		const directory = await world.repository('shop');
		await page.goto((await world.command([], directory)).address);
		await expect(page.locator('html[data-ready]')).toHaveCount(1);
		await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);

		const outline = page.getByRole('navigation', { name: 'Sections' });
		const current = outline.locator('[aria-current="location"]');
		await expect(current.filter({ hasText: 'Not sorted yet' })).toHaveCount(1);
		const toggle = page.getByRole('button', { name: 'pnpm-lock.yaml', exact: true });
		const moved = await toggle.evaluate(
			(element) =>
				new Promise<{ from: number; to: number; scrollFirst: boolean }>((resolve) => {
					const tab = (): void => {
						document.body.dispatchEvent(
							new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
						);
					};
					let scrolled = false;
					window.addEventListener(
						'scroll',
						() => {
							scrolled = true;
						},
						{ once: true, capture: true }
					);
					requestAnimationFrame(() => {
						const from = window.scrollY;
						// The first key moves the keyboard to the file, which scrolls the page to it.
						tab();
						if (element instanceof HTMLElement) element.focus();
						const to = window.scrollY;
						const next = new MessageChannel();
						next.port1.onmessage = () => {
							const scrollFirst = scrolled;
							tab();
							// Once the scroll's event has come, and a frame has been drawn since.
							window.addEventListener(
								'scrollend',
								() => {
									requestAnimationFrame(() => {
										requestAnimationFrame(() => {
											resolve({ from, to, scrollFirst });
										});
									});
								},
								{ once: true }
							);
						};
						next.port2.postMessage(null);
					});
				})
		);
		expect(moved.scrollFirst).toBe(false);
		expect(moved.to).toBeGreaterThan(moved.from);
		await expect(toggle).toBeFocused();
		await expect(current.filter({ hasText: 'Ignored' })).toHaveCount(0);
		await expect(current.filter({ hasText: 'Not sorted yet' })).toHaveCount(1);
	} finally {
		await world.close();
	}
});

// Settled as the next input comes, the first key's move leaves its scroll event,
// come later, nothing more to say: the window has not moved since. So the next
// input's own move of the keyboard into a file already in view, which scrolls
// nothing, is kept, as it is when the event comes first: a key that moves the
// keyboard there, or a press on the file, after which nothing is left of the
// first key's scroll, made at once, to take a later event for the reader's.

/** Opens the shop's Delve at its start, settled. */
async function openShop(page: Page, address: string): Promise<void> {
	await page.goto(address);
	await expect(page.locator('html[data-ready]')).toHaveCount(1);
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
	await expect(
		page
			.getByRole('navigation', { name: 'Sections' })
			.locator('[aria-current="location"]')
			.filter({ hasText: 'Not sorted yet' })
	).toHaveCount(1);
}

/**
 * In a tab of its own, what the first key alone leaves the outline on, once its
 * scroll has ended: not discount.ts, so the case below cannot pass by the layout.
 */
async function firstKeyAloneMarks(page: Page, address: string): Promise<void> {
	const alone = await page.context().newPage();
	try {
		await openShop(alone, address);
		const lockfile = alone.getByRole('button', { name: 'pnpm-lock.yaml', exact: true });
		await lockfile.evaluate(
			(element) =>
				new Promise<void>((resolve, reject) => {
					requestAnimationFrame(() => {
						const from = window.scrollY;
						document.body.dispatchEvent(
							new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
						);
						if (element instanceof HTMLElement) element.focus();
						if (window.scrollY === from) {
							reject(new Error('The first key scrolled nothing.'));
							return;
						}
						window.addEventListener(
							'scrollend',
							() => {
								requestAnimationFrame(() => {
									requestAnimationFrame(() => {
										resolve();
									});
								});
							},
							{ once: true }
						);
					});
				})
		);
		const marked = alone
			.getByRole('navigation', { name: 'Sections' })
			.locator('a[href^="#part-"][aria-current="location"]');
		await expect(marked).toHaveCount(1);
		await expect(marked.filter({ hasText: 'discount.ts' })).toHaveCount(0);
	} finally {
		await alone.close();
	}
}

for (const how of ['key', 'press'] as const) {
	test(`a ${how} that moves the keyboard into a file in view, before the frame that brings the last key’s scroll, leaves the outline on that file`, async ({
		page
	}) => {
		const world = await makeJourneyWorld();
		try {
			const directory = await world.repository('shop');
			const { address } = await world.command([], directory);
			await firstKeyAloneMarks(page, address);
			await openShop(page, address);

			const outline = page.getByRole('navigation', { name: 'Sections' });
			const current = outline.locator('[aria-current="location"]');
			const lockfile = page.getByRole('button', { name: 'pnpm-lock.yaml', exact: true });
			const discount = page.getByRole('button', { name: 'src/discount.ts', exact: true });
			const seen = await page.evaluate(
				([first, second, pressed]) =>
					new Promise<{ moved: boolean; scrollFirst: boolean; inView: boolean }>((resolve) => {
						const tab = (): void => {
							document.body.dispatchEvent(
								new KeyboardEvent('keydown', { key: 'Tab', bubbles: true })
							);
						};
						let scrolled = false;
						window.addEventListener(
							'scroll',
							() => {
								scrolled = true;
							},
							{ once: true, capture: true }
						);
						requestAnimationFrame(() => {
							const from = window.scrollY;
							// The first key moves the keyboard to the lockfile, which scrolls the page to it.
							tab();
							if (first instanceof HTMLElement) first.focus();
							const moved = window.scrollY !== from;
							const next = new MessageChannel();
							next.port1.onmessage = () => {
								const scrollFirst = scrolled;
								// The next moves it to a file the first move brought into view.
								const box = second.getBoundingClientRect();
								const inView = box.top >= 0 && box.bottom <= window.innerHeight;
								const at = window.scrollY;
								if (pressed) {
									second.dispatchEvent(
										new PointerEvent('pointerdown', { bubbles: true, composed: true })
									);
								} else {
									tab();
								}
								if (second instanceof HTMLElement) second.focus();
								const still = window.scrollY === at;
								window.addEventListener(
									'scrollend',
									() => {
										requestAnimationFrame(() => {
											requestAnimationFrame(() => {
												resolve({ moved, scrollFirst, inView: inView && still });
											});
										});
									},
									{ once: true }
								);
							};
							next.port2.postMessage(null);
						});
					}),
				[await lockfile.elementHandle(), await discount.elementHandle(), how === 'press'] as const
			);
			expect(seen).toEqual({ moved: true, scrollFirst: false, inView: true });
			await expect(discount).toBeFocused();
			await expect(current.filter({ hasText: 'discount.ts' })).toHaveCount(1);
		} finally {
			await world.close();
		}
	});
}
