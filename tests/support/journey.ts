/**
 * The journey helper. Every journey is written with it (lint allows no other
 * `test` in tests/journeys), as named steps:
 *
 *     test('J1 Something', async ({ journey }) => {
 *         await journey.open('/');
 *         await journey.step('Start page');
 *         await journey.activate(journey.byRole('button', { name: 'Start reviewing' }));
 *         await journey.step('First section');
 *     });
 *
 * One `step` call does everything that must hold on every screen, so a journey
 * cannot leave part of it out (docs/DEVELOPING.md, "Checking the experience"). It first
 * waits until the page has finished what it said it was doing (nothing marked
 * `aria-busy="true"`, as lines are while their colours come), then checks:
 *
 * - in light mode, and also in dark mode for J0 and published pictures, what a
 *   person sees at that moment, compared exactly with the committed one
 *   (tests/journeys/screenshots/). A journey that needs to show more scrolls with
 *   the keyboard and takes another step, so a step costs about the same however
 *   long the page is. No automated accessibility scan is run: a journey checks
 *   accessibility by how it works, with the keyboard only, finding everything by
 *   its role and name, and checking where the focus is;
 * - in both schemes too, text drawn only in the bundled fonts, every character
 *   covered by them, italic and bold text each in a bundled face of its own (the
 *   app never fakes one), and drawn only once they have loaded;
 * - no error in the browser console and no request to anywhere but the app,
 *   checked again when the journey finishes; a refusal from the app's API only
 *   where the step declares it (`StepExpectations`).
 *
 * A journey gets no Playwright page, context or locator: only the `Journey`
 * below. It finds things as a person does, by role, visible text or label,
 * inside a region (`within`) or by their place on the page (`nth`), and gets
 * back a `Target`, which it can activate, check or read, nothing more. Its
 * checks wait for the app, so it never sleeps. It moves with `press`, `type`,
 * `tabTo` and `activate`, which use the keyboard and, like `open` and `step`,
 * first wait until the page says it can act on input (`data-ready`, set once
 * its scripts have run, src/lib/ui/early-input.ts), so no key is sent to a
 * page that is drawn but not yet working; the
 * things a person does outside the page have their own helpers, `readClipboard`,
 * `chooseFiles` and `editFile`. Lint closes the rest (scripts/eslint-journey-rules.ts), so a
 * journey is kept to the keyboard by what it is given, and the page is left to
 * do whatever the app does: fill in fields, change them later, click its own
 * hidden file input.
 *
 * What could vary is fixed at its source: the viewport, locale, timezone,
 * colour scheme, motion and the browser's rendering are set in
 * playwright.config.ts, fonts come only from the app, and the page's clock is
 * fixed here.
 */
import type { ConsoleMessage } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
	expect,
	test as base,
	type BrowserContextOptions,
	type CDPSession,
	type JSHandle,
	type Locator,
	type Page,
	type Route,
	type TestInfo
} from '@playwright/test';
import {
	journeySlug,
	recaptureAnnotation,
	SCREENSHOT_ANNOTATION,
	SCREENSHOT_COPY_VARIABLE,
	SCREENSHOT_DIRECTORY,
	screenshotMode,
	screenshotName,
	stepSlug,
	THEMES,
	type Theme
} from '../../scripts/journey-screenshots.ts';
import { capturePng } from '../../scripts/capture-png.ts';
import { comparePngPixels } from '../../scripts/png-pixels.ts';
import { SITE_SCREENSHOTS, type ScreenshotCrop } from '../../scripts/site-screenshots.ts';
import { stepNumberOf } from '../../src/lib/core/step-number.tiny.ts';
import { absolutePath, GitRepo } from './git-repo.ts';
import {
	JOURNEY_TIME,
	makeJourneyWorld,
	type JourneyRepositoryName,
	type JourneyWorld,
	type JourneyWorldOptions
} from './journey-world.ts';

export { expect };

/** The time the page's clock, and the daemon's, show for the whole journey. */
export { JOURNEY_TIME };
/** The shop's checkout as its uncommitted changes leave it, for a journey that edits it again. */
export { CHECKOUT_CHANGED } from './journey-world.ts';

/** The only font families text may be drawn in: the ones bundled with the app. */
const BUNDLED_FONTS: readonly string[] = ['Inter', 'JetBrains Mono', 'Iosevka'];

/** What the bundled files call themselves: the semibold and bold ones name their weight too. */
const BUNDLED_FACES = BUNDLED_FONTS.flatMap((family) => [
	family,
	`${family} SemiBold`,
	`${family} Bold`
]);

/**
 * How the images are handled, set by `pnpm journeys:*` (scripts/journeys.ts):
 * compared with the committed ones (the default), or written where they changed.
 */
const MODE = screenshotMode(process.env);

/** For the determinism check: a directory to copy every screenshot into, as taken. */
const COPY_DIRECTORY = process.env[SCREENSHOT_COPY_VARIABLE];

/** The committed images are Linux images (docs/DEVELOPING.md, "Checking the experience"). */
export const COMPARES_SCREENSHOTS = process.platform === 'linux';

/** Most Tab presses `activate` makes looking for its target. */
const MAX_TABS = 200;

// Successful sync is a temporary overlay. Its lifetime is tested in the
// browser specs. Keep waiting for pending saves and retries below.
const SYNC_SUCCESS = '[data-review-sync].success';
/** Laid over the page for each screenshot: nothing moves and nothing blinks. */
const SCREENSHOT_CSS = `
${SYNC_SUCCESS} { visibility: hidden !important; }
*, *::before, *::after {
	animation: none !important;
	transition: none !important;
	caret-color: transparent !important;
}`;

const REPOSITORY = join(import.meta.dirname, '..', '..');
const README = readFileSync(join(REPOSITORY, 'README.md'), 'utf8');

/** The roles `byRole` takes, as Playwright names them. */
export type Role = Parameters<Page['getByRole']>[0];

/**
 * Something on the page a journey found by role, text or label. Opaque: the
 * journey can hand it back to the helper, and nothing else.
 */
export interface Target {
	/** How it was found, for messages: `button "Start reviewing"`. */
	readonly description: string;
}

/** Each target's locator, kept from the journey. */
const LOCATORS = new WeakMap<object, Locator>();

function makeTarget(locator: Locator, description: string): Target {
	const target: Target = Object.freeze({ description });
	LOCATORS.set(target, locator);
	return target;
}

function locatorOf(target: Target): Locator {
	const locator = LOCATORS.get(target);
	if (locator === undefined) {
		throw new Error(
			`${target.description} was not found by the journey helper. Find it with ` +
				'journey.byRole, journey.byText or journey.byLabel.'
		);
	}
	return locator;
}

/**
 * A target that matched more than one element where the helper needs one,
 * said in plain words. Playwright calls it a "strict mode violation".
 */
class SeveralMatched extends Error {
	override name = 'SeveralMatched';
}

/** Playwright's words for a locator that matched more than one element, and how many it did. */
const STRICT_MODE = /strict mode violation: (.*?) resolved to (\d+) elements/;

/**
 * Playwright's strict mode error, from a call given `args`, as a `SeveralMatched`
 * that names the target as the journey found it, says how many elements it
 * matched and how to pick one. Any other error is given back as it is. Only a
 * failure is read, so finding one element costs nothing more.
 */
function plainlyAboutSeveral(error: unknown, args: readonly unknown[]): unknown {
	if (!(error instanceof Error) || error instanceof SeveralMatched) return error;
	const strict = STRICT_MODE.exec(error.message);
	if (strict === null) return error;
	const [, selector = '', count = 'several'] = strict;
	const targets: { readonly description: string; readonly locator: Locator }[] = [];
	for (const arg of args) {
		if (typeof arg !== 'object' || arg === null || !('description' in arg)) continue;
		const locator = LOCATORS.get(arg);
		if (locator !== undefined && typeof arg.description === 'string')
			targets.push({ description: arg.description, locator });
	}
	const named =
		targets.length === 1
			? targets
			: targets.filter((target) => String(target.locator) === selector);
	const which =
		named[0] !== undefined && named.length === 1
			? named[0].description
			: targets.length > 0
				? `One of ${targets.map((target) => target.description).join(', ')}`
				: 'A target';
	const plain = new SeveralMatched(
		`${which} matches ${count} elements on the page, so the journey cannot tell which one ` +
			'it means. Find it inside the part of the page it is in, with ' +
			'journey.within(region).byRole(…), or by its place among them, with ' +
			'journey.nth(target, position), counting from 1.\n\n' +
			`What Playwright said: ${error.message}`,
		{ cause: error }
	);
	// Where the journey made the call, from Playwright's error: this function says nothing.
	const frames = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
	plain.stack = [`${plain.name}: ${plain.message}`, ...frames].join('\n');
	return plain;
}

/**
 * The journey, with every call that fails because a target matched several
 * elements failing in plain words instead (`plainlyAboutSeveral`).
 */
function sayingWhenSeveralMatch(journey: Journey): Journey {
	return new Proxy(journey, {
		get(target, property, receiver) {
			const value: unknown = Reflect.get(target, property, receiver);
			if (typeof value !== 'function') return value;
			return (...args: unknown[]): unknown => {
				const result: unknown = Reflect.apply(value, target, args);
				if (!(result instanceof Promise)) return result;
				return result.catch((error: unknown) => {
					throw plainlyAboutSeveral(error, args);
				});
			};
		}
	});
}

/** Ways to find something, on the whole page or inside a region of it. */
export interface Finder {
	/** What has this role and, if given, this accessible name or heading level. */
	byRole(
		role: Role,
		options?: { readonly name?: string | RegExp; readonly level?: number; readonly exact?: boolean }
	): Target;
	/** What shows this text. */
	byText(text: string | RegExp, options?: { readonly exact?: boolean }): Target;
	/** The form control with this label. */
	byLabel(text: string | RegExp, options?: { readonly exact?: boolean }): Target;
}

/**
 * A control's state as assistive technology reports it. Each is checked only
 * if given: `checked` for a checkbox, radio or switch, native or ARIA;
 * `pressed` for a toggle button and `expanded` for a disclosure, from
 * `aria-pressed` and `aria-expanded`; `selected` from `aria-selected`, as on a
 * tab; `disabled` for any control.
 */
export interface ControlState {
	/** `'mixed'` for a box that is partly checked, such as "All reviewed" with some reviewed. */
	readonly checked?: boolean | 'mixed';
	readonly pressed?: boolean;
	readonly expanded?: boolean;
	readonly selected?: boolean;
	readonly disabled?: boolean;
	/** What a field holds, as a person reads it there: the text typed into it. */
	readonly value?: string;
}

/**
 * What keeps an element from being seen whole: "not wholly on the screen",
 * "under <div> "Search the diff"" for what is drawn over it, or "uncovered".
 * Its corners, a pixel in, and its middle are checked.
 */
export function whatCovers(locator: Locator): Promise<string> {
	return locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		if (
			box.top < -1 ||
			box.left < -1 ||
			box.bottom > innerHeight + 1 ||
			box.right > innerWidth + 1
		) {
			return 'not wholly on the screen';
		}
		const xs = [box.left + 1, box.left + box.width / 2, box.right - 1];
		const ys = [box.top + 1, box.top + box.height / 2, box.bottom - 1];
		for (const x of xs) {
			for (const y of ys) {
				const hit = document.elementFromPoint(x, y);
				if (hit !== null && hit !== element && !element.contains(hit)) {
					const label = hit.getAttribute('aria-label') ?? hit.textContent;
					return `under <${hit.tagName.toLowerCase()}> "${label.trim().slice(0, 40)}"`;
				}
			}
		}
		return 'uncovered';
	});
}

/**
 * Everything a journey can do. The `expect…` methods wait: each retries until
 * what it expects holds, so a journey waits for the app without sleeping, and
 * fails only once the hang timeout passes (scripts/test-time-limits.ts).
 */
export interface Journey extends Finder {
	/**
	 * A private copy of a named repository (tests/support/journey-world.ts), to run
	 * the command in. The page names it by its folder, which is the fixture's name.
	 */
	repository(name: JourneyRepositoryName): Promise<JourneyRepository>;
	/**
	 * What running `diff-delver <args>` in `where` does, against this journey's own
	 * daemon: what it prints, and the address it opens, with which `open` goes
	 * where the person's browser would be sent. Without `where`, it runs in an
	 * empty folder that is not a repository.
	 */
	command(args: readonly string[], where?: JourneyRepository): Promise<CommandRun>;
	/**
	 * What a recorded agent trial did (tests/agent-trials/recordings/, by file
	 * name, such as `shop.claude.json`), done again in `where` against this
	 * journey's daemon: the agent's MCP calls, in order, as it sent them. Gives
	 * the address the agent gave the person, for `open`. Fails if the tools now
	 * accept or refuse one of the calls otherwise. To open the report before
	 * sorting, pass a callback that receives its address as soon as it exists.
	 */
	agentTrial(
		recording: string,
		where: JourneyRepository,
		afterCreate?: (address: string) => Promise<void>
	): Promise<string>;
	/** Makes an agent's MCP call on an existing report, requires it to succeed, and gives its answer. */
	agentCall(tool: string, args: Readonly<Record<string, unknown>>): Promise<string>;
	/**
	 * Makes an agent's MCP calls one after another, each required to succeed,
	 * holding what the page asks of diff delver meanwhile until the last is done.
	 * The page then finds what the calls did together, never what lies between
	 * them, which its own look now and then, on a timer the journey cannot fix,
	 * would otherwise find on a slow machine.
	 */
	agentCalls(calls: readonly AgentCall[]): Promise<void>;
	/**
	 * The address a coding agent gives the person for the uncommitted changes of
	 * `where`, for `open`: what its `create_report` answers through MCP, when
	 * diff delver was not asked to open a browser.
	 */
	agentLink(where: JourneyRepository): Promise<string>;
	/** Delays the next lazy part request for a file until the journey lets it through. */
	holdPartRead(path: string): Promise<{ requested: Promise<void>; release: () => void }>;
	/** Delays the next tick the page sends, marking or unmarking, until the journey lets it through. */
	holdTick(): Promise<{ requested: Promise<void>; release: () => void }>;
	/**
	 * Delays the page's own looks at whether its Delve changed, its frame and its
	 * source, which it takes now and then on a timer the journey cannot fix,
	 * until the journey lets them through: what another tab did is then learnt
	 * when the journey says, as by `returnToPage` after `release`. Nothing else
	 * the page asks is held.
	 */
	holdLooks(): Promise<{ release: () => Promise<void> }>;
	/**
	 * Holds the daemon's index of each tree, for going to a definition, once
	 * `read` of its files are read, until the journey lets it go on: the page
	 * meanwhile answers from the Delve's own files and says how far it has got.
	 */
	holdIndex(read: number): { release: () => void };
	/** Opens a page of the app by its path, as a person does from a link: `/`, `/reports/1`. */
	open(path: string): Promise<void>;
	/** Returns to the previous entry, including an in-page history entry. */
	back(): Promise<void>;
	/**
	 * Checks the screen as it is now, as the next numbered step (see above), and
	 * that the app's API refused nothing since the last step but what `expected`
	 * says it would.
	 */
	step(name: string, expected?: StepExpectations): Promise<void>;
	/**
	 * Presses a key or a combination: `Tab`, `Shift+Tab`, `ArrowDown`, `Control+Enter`,
	 * `PageDown` and `End` to scroll a long page.
	 */
	press(key: string): Promise<void>;
	/**
	 * Holds a key down for `presses` presses, as when it is held until it
	 * repeats: every press after the first is a repeat. Then lets it go.
	 */
	holdKey(key: string, presses: number): Promise<void>;
	/** Presses a scrolling key and waits until the page has stopped at its new position. */
	scroll(key: 'PageDown' | 'PageUp' | 'Home' | 'End'): Promise<void>;
	/** Checks whether a disclosure’s content is animated when it is closed by an action. */
	expectCollapse(
		disclosure: Target,
		motion: 'reduce' | 'no-preference',
		close: () => Promise<void>
	): Promise<void>;
	/** Types text key by key into what has focus. */
	type(text: string): Promise<void>;
	/** Moves focus to the target with Tab, as a keyboard user does, then presses `key`. */
	activate(target: Target, key?: string): Promise<void>;
	/**
	 * Opens a menu with its button, unless it is open, moves to one of its items
	 * with the arrow keys and presses Enter there, as a keyboard user does. An
	 * item that is a choice leaves the menu open.
	 */
	pickInMenu(button: Target, item: Target): Promise<void>;
	/** Moves focus to the target with Tab and presses nothing more, as before arrow keys. */
	tabTo(target: Target): Promise<void>;
	/** Moves focus back to the target with Shift+Tab, as to something not far above. */
	tabBackTo(target: Target): Promise<void>;
	/**
	 * What Tab reaches on the screen, from the top, in order, each as its role
	 * and accessible name: `link "Start reviewing"`.
	 */
	tabOrder(): Promise<readonly string[]>;
	/** What has focus, as its role and accessible name like `tabOrder`, or `''` if nothing does. */
	focused(): Promise<string>;

	/** The same ways to find, kept inside `region`: one file's "Mark reviewed" button. */
	within(region: Target): Finder;
	/**
	 * One of the target's matches, counted from 1 in the order they come on the
	 * page: `nth(journey.byRole('button', { name: 'Mark reviewed' }), 2)` is the second.
	 */
	nth(target: Target, position: number): Target;

	/** Waits until the target is shown on the page. */
	expectVisible(target: Target): Promise<void>;
	/** Waits until the target is gone, or hidden. */
	expectHidden(target: Target): Promise<void>;
	/** Waits until the target is scrolled into the part of the page on the screen. */
	expectInView(target: Target): Promise<void>;
	/**
	 * Where a visible control is relative to the top of the screen, in pixels,
	 * once Declarations changed, which moves what is below it when it comes,
	 * is not still coming.
	 */
	verticalPosition(target: Target): Promise<number>;
	/**
	 * Waits until the whole of the target is on the screen with nothing drawn
	 * over any of it, such as a bar that stays at the top: as a person sees it.
	 */
	expectUncovered(target: Target): Promise<void>;
	/** Waits until the target shows this text, as part of its text or matching the pattern. */
	expectText(target: Target, text: string | RegExp): Promise<void>;
	/** Waits until the target has focus. */
	expectFocused(target: Target): Promise<void>;
	/** Waits until the control is in this state: `{ checked: true }`, `{ expanded: false }`. */
	expectState(target: Target, state: ControlState): Promise<void>;

	/** The text the target shows, as it is now. */
	textOf(target: Target): Promise<string>;
	/** The page's title, as the browser tab shows it. */
	title(): Promise<string>;
	/** The path of the page the browser is on, with its query and fragment: `/reports/1#s2`. */
	address(): Promise<string>;
	/**
	 * Where a link goes: a path like `address` for a page of the app, or the whole
	 * address for anywhere else.
	 */
	destinationOf(link: Target): Promise<string>;

	/** What the app put on the clipboard, read as a person pasting it elsewhere would. */
	readClipboard(): Promise<string>;
	/**
	 * Writes a file in a repository the journey asked for, as a person editing it
	 * in their editor does: `path` is inside the repository, such as `src/cart.ts`.
	 */
	editFile(where: JourneyRepository, path: string, text: string): Promise<void>;
	/**
	 * Commits everything in a repository the journey asked for, as a person does
	 * in a terminal, with a fixed author and date so the commit's id is the same
	 * on every run.
	 */
	commitAll(where: JourneyRepository, message: string): Promise<void>;
	/**
	 * The main branch moves on and the branch checked out is rebased onto it,
	 * as a person does after pulling main: a commit on `main` writes `path`,
	 * then `git rebase main` on the branch, with a fixed author and date so
	 * the commits' ids are the same on every run.
	 */
	rebaseOntoNewerMain(
		where: JourneyRepository,
		path: string,
		text: string,
		message: string
	): Promise<void>;
	/**
	 * Someone pushes a commit to pull request `number` on GitHub, the journey's
	 * stand-in, whose repository `where` (the `on-github` one) is a clone of:
	 * `path` is written on the pull request's branch there, and the clone is
	 * left as it was, as a push by someone else leaves it.
	 */
	pushToPullRequest(
		where: JourneyRepository,
		number: number,
		path: string,
		text: string,
		message: string
	): Promise<void>;
	/**
	 * Comes back to the page after doing something elsewhere, such as editing a
	 * file or running the command: the page's window gets the focus, as when a
	 * person switches back to the browser.
	 */
	returnToPage(): Promise<void>;
	/**
	 * Opens the file chooser by activating the target with the keyboard, then picks
	 * these files in it, as a person does in the system's dialog.
	 */
	chooseFiles(target: Target, files: readonly string[], key?: string): Promise<void>;
	/**
	 * Opens an address in a second tab, as running the command again does, does
	 * `what` there with that tab's own journey, and closes the tab. This journey's
	 * page is left as it was, and is not told it was left: `returnToPage` tells
	 * it. The other tab checks fonts and errors in both themes without
	 * capturing images.
	 */
	inAnotherTab(address: string, what: (tab: Journey) => Promise<void>): Promise<void>;
	/**
	 * Opens an address on another device of the person's tailnet, as a person
	 * types it there once `diff-delver --tailscale` serves diff delver on it:
	 * another browser, with nothing of this one's, whose requests to the
	 * tailnet address go through the journey's stand-in `tailscale serve`, as a
	 * device's go through Tailscale. Does `what` there with that device's own
	 * journey, then puts the device away. Its steps are this journey's next
	 * steps, and their screenshots are kept as any step's are. Fails when diff
	 * delver is not served on the journey's tailnet, or the address is not there.
	 */
	onAnotherDevice(address: string, what: (device: Journey) => Promise<void>): Promise<void>;
}

/**
 * An element's role and accessible name, as a screen reader announces it:
 * `link "Start reviewing"`. The first line of its ARIA snapshot, without the
 * colon that introduces its children (a link's address, a list's items).
 */
/** One MCP call an agent makes: a tool's name and its arguments. */
export interface AgentCall {
	readonly tool: string;
	readonly args: Readonly<Record<string, unknown>>;
}

/** A repository a journey asked for. Only the helper knows where it is. */
export interface JourneyRepository {
	readonly description: string;
}

/** What the command printed, and where it sends the browser. */
export interface CommandRun {
	readonly output: string;
	readonly address: string;
}

const REPOSITORY_PATHS = new WeakMap<JourneyRepository, string>();

async function roleAndName(locator: Locator): Promise<string> {
	const first = (await locator.ariaSnapshot()).split('\n')[0] ?? '';
	return first.replace(/^- /, '').replace(/:$/, '');
}

/** Waits until the bundled fonts are loaded and the page has drawn twice since. */
async function settle(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await document.fonts.ready;
		await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
		await document.fonts.ready;
	});
}

/**
 * Every element with text of its own whose text is drawn in a font that is not
 * bundled. The walk goes into shadow roots, the browser's own included (where a
 * field's value and placeholder, a text area's text and a select's choice are
 * drawn), into same-origin frames, and through SVG. What it cannot see is text
 * painted on a canvas: that is pixels, with no font to ask about. An element
 * gone before its font is asked about, as when the page draws it again meanwhile,
 * makes it read the whole page again, a few times at most.
 */
export async function fontsNotBundled(
	page: Page,
	hooks: FontCheckHooks = {}
): Promise<readonly string[]> {
	const cdp = await page.context().newCDPSession(page);
	try {
		await cdp.send('DOM.enable');
		await cdp.send('CSS.enable');
		for (let attempt = 1; ; attempt += 1) {
			const problems = await fontsNotBundledOnce(cdp, async () => {
				await hooks.afterCollecting?.(attempt);
			});
			if (problems !== 'changed') return problems;
			if (attempt === FONT_CHECK_ATTEMPTS) {
				throw new Error(
					`The page went on changing while its fonts were checked: an element was gone ` +
						`before its font could be asked about, ${String(FONT_CHECK_ATTEMPTS)} times. ` +
						'Let the step wait until the page has stopped changing.'
				);
			}
		}
	} finally {
		await cdp.detach();
	}
}

/** How many times the font check reads the page again when an element it found is gone. */
const FONT_CHECK_ATTEMPTS = 5;

/** For the helper's own tests: something done between finding the elements and asking about them. */
export interface FontCheckHooks {
	readonly afterCollecting?: (attempt: number) => Promise<void>;
}

/**
 * One reading of the page's fonts, or `changed` when an element it asked about
 * was gone before its font could be asked, as when the page draws it again.
 * Then nothing it found is trusted: the element's replacement is drawn too, and
 * may be the only one of its font and characters, so the whole page is read again.
 * An element replaced that was not asked about, since another stood for its font
 * and characters, is not noticed, nor is one replaced after the reading: the check
 * holds for the page as it was read.
 */
async function fontsNotBundledOnce(
	cdp: CDPSession,
	afterCollecting: () => Promise<void>
): Promise<readonly string[] | 'changed'> {
	const [{ root }, snapshot] = await Promise.all([
		cdp.send('DOM.getDocument', { depth: -1, pierce: true }),
		cdp.send('DOMSnapshot.captureSnapshot', {
			computedStyles: ['font-family', 'font-style', 'font-weight', 'font-stretch']
		})
	]);
	type Node = typeof root;
	interface WithText {
		readonly node: Node;
		/** The element a person sees: the <input>, not the browser's <div> inside it. */
		readonly host: Node;
		/** Inside a shadow root the browser made for a form control. */
		readonly inControl: boolean;
		readonly text: string;
	}
	const withText: WithText[] = [];
	const visit = (node: Node, inHead: boolean, host: Node | undefined): void => {
		const head = inHead || node.nodeName === 'HEAD';
		const text = (node.children ?? [])
			.filter((child) => child.nodeType === 3)
			.map((child) => child.nodeValue)
			.join('');
		if (!head && node.nodeType === 1 && text.trim() !== '') {
			withText.push({ node, host: host ?? node, inControl: host !== undefined, text });
		}
		const inner = [
			...(node.children ?? []),
			...(node.pseudoElements ?? []),
			...(node.contentDocument === undefined ? [] : [node.contentDocument])
		];
		for (const child of inner) visit(child, head, host);
		for (const shadow of node.shadowRoots ?? []) {
			visit(shadow, head, shadow.shadowRootType === 'user-agent' ? (host ?? node) : host);
		}
	};
	visit(root, false, undefined);

	// Which font draws a character depends only on the element's font settings and
	// the character, so one element is asked about for each pair of the two that
	// appears, not every element: on a long page, a few dozen instead of thousands.
	// One snapshot gives every element's font settings; it leaves out the
	// browser's own shadow roots, so text inside a form control is always asked about.
	const settings = new Map<number, string>();
	for (const doc of snapshot.documents) {
		const ids = doc.nodes.backendNodeId ?? [];
		doc.layout.nodeIndex.forEach((nodeIndex, layoutIndex) => {
			const id = ids[nodeIndex];
			const styles = doc.layout.styles[layoutIndex] ?? [];
			if (id !== undefined) {
				settings.set(id, styles.map((index) => snapshot.strings[index] ?? '').join('|'));
			}
		});
	}
	const seen = new Set<string>();
	const asked = withText.filter(({ node, inControl, text }) => {
		const key = settings.get(node.backendNodeId);
		if (inControl || key === undefined) return true;
		let added = false;
		for (const char of text) {
			if (/\s/.test(char)) continue;
			const pair = `${key}\u0000${char}`;
			if (seen.has(pair)) continue;
			seen.add(pair);
			added = true;
		}
		return added;
	});

	await afterCollecting();
	const problems: string[] = [];
	// Every question is sent at once and answered in one go, not one round trip each.
	const answers = await Promise.allSettled(
		asked.map(({ node }) => cdp.send('CSS.getPlatformFontsForNode', { nodeId: node.nodeId }))
	);
	for (const answer of answers) {
		if (answer.status === 'rejected') {
			const gone =
				answer.reason instanceof Error &&
				answer.reason.message.includes('Could not find node with given id');
			if (gone) return 'changed';
			throw answer.reason;
		}
	}
	for (const [index, answer] of answers.entries()) {
		const host = asked[index]?.host;
		if (host === undefined || answer.status === 'rejected') continue;
		for (const font of answer.value.fonts) {
			if (!font.isCustomFont || !BUNDLED_FACES.includes(font.familyName)) {
				problems.push(
					`<${host.localName}> has ${String(font.glyphCount)} character(s) drawn in an ` +
						`installed font ("${font.familyName}"), not in one of the app's web fonts. ` +
						`Give it a font-family of ${BUNDLED_FONTS.map((f) => `'${f}'`).join(' or ')}` +
						(FORM_CONTROLS.includes(host.localName)
							? `, or font: inherit, as src/app.css does for every form control.`
							: '.')
				);
			}
		}
	}
	return [...new Set(problems)];
}

/** Elements the browser draws with its own font unless told to inherit the page's. */
const FORM_CONTROLS: readonly string[] = ['button', 'input', 'select', 'textarea', 'option'];

/**
 * Every character on the page that no bundled font face of its element's family
 * covers. Such a character is drawn as a missing-glyph box here, and in a
 * person's browser in some system font, so it must not appear. Like the font
 * check it reads fields' values and placeholders, open shadow roots, same-origin
 * frames and SVG; a canvas it cannot read.
 */
async function charactersNotCovered(page: Page): Promise<readonly string[]> {
	return page.evaluate(() => {
		const problems: string[] = [];
		const unquote = (family: string): string => family.trim().replace(/^["']|["']$/g, '');
		const check = (doc: Document, root: Node): void => {
			const ranges = new Map<string, [number, number][]>();
			for (const face of doc.fonts) {
				const family = unquote(face.family);
				const list = ranges.get(family) ?? [];
				for (const part of face.unicodeRange.split(',')) {
					const [low = '', high = low] = part.trim().replace(/^U\+/i, '').split('-');
					const from = parseInt(low.replace(/\?/g, '0'), 16);
					const to = parseInt(high.replace(/\?/g, 'F'), 16);
					if (Number.isFinite(from) && Number.isFinite(to)) list.push([from, to]);
				}
				ranges.set(family, list);
			}
			const faces = [...doc.fonts];
			/**
			 * Whether a face of the family has this style and weight, or, for semibold or
			 * bold, the other of the two, which the browser takes for it (Iosevka's 700 for
			 * 600), so the emphasis shows without the browser faking a face.
			 */
			const hasFace = (family: string, style: string, weight: number): boolean =>
				faces.some((face) => {
					if (unquote(face.family) !== family) return false;
					const italic = face.style !== 'normal';
					if (italic !== (style !== 'normal')) return false;
					const [low = 0, high = low] = face.weight.split(/\s+/).map(Number);
					const bold = (w: number): boolean => w >= 600 && w <= 700;
					if (bold(weight)) return [low, high].some(bold) || (low < 600 && high > 700);
					return weight >= low && weight <= high;
				});
			const report = (element: Element, text: string, pseudo?: string): void => {
				const style = getComputedStyle(element, pseudo);
				const family = unquote(style.fontFamily.split(',')[0] ?? '');
				const weight = Number(style.fontWeight);
				if (text.trim() !== '' && ranges.has(family) && !hasFace(family, style.fontStyle, weight)) {
					// With font-synthesis: none the browser draws it in the nearest face it has,
					// so the emphasis does not show.
					const shape = `${style.fontStyle === 'normal' ? '' : `${style.fontStyle} `}${String(weight)}`;
					problems.push(
						`<${element.localName}> is set in ${shape} "${family}", but no bundled face of ` +
							`"${family}" is ${shape}, so the browser draws it in another face and the ` +
							'emphasis does not show. Bundle that face (src/routes/+layout.svelte), or ' +
							'use a weight and style that is bundled.'
					);
				}
				const covered = ranges.get(family) ?? [];
				const missing = new Set<string>();
				for (const char of text) {
					if (/\s/.test(char)) continue;
					const code = char.codePointAt(0) ?? 0;
					if (!covered.some(([from, to]) => code >= from && code <= to)) missing.add(char);
				}
				if (missing.size > 0) {
					problems.push(
						`<${element.localName}> shows ${[...missing].map((c) => `"${c}"`).join(', ')}, ` +
							`which no bundled font face of "${family}" covers. Use characters the bundled ` +
							'fonts have, or bundle a font that has them.'
					);
				}
			};
			const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
			for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
				if (node.nodeType === Node.TEXT_NODE) {
					const element = node.parentElement;
					if (element !== null) report(element, node.textContent ?? '');
					continue;
				}
				if (!(node instanceof Element)) continue;
				if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
					if (node.type !== 'hidden' && node.type !== 'password') report(node, node.value);
					report(node, node.placeholder, '::placeholder');
				}
				if (node.shadowRoot !== null) check(doc, node.shadowRoot);
				if (node instanceof HTMLIFrameElement) {
					try {
						const inner = node.contentDocument;
						if (inner?.body) check(inner, inner.body);
					} catch {
						// Another origin's frame: not the app's to check.
					}
				}
			}
		};
		check(document, document.body);
		return [...new Set(problems)];
	});
}

async function referenceImage(file: string): Promise<Buffer | undefined> {
	if (!COMPARES_SCREENSHOTS) return undefined;
	const path = join(REPOSITORY, SCREENSHOT_DIRECTORY, file);
	return existsSync(path) ? readFile(path) : undefined;
}

/** An exact match needs no second capture. For a new or changed image,
 * updates and repeat runs, require two consecutive frames to agree. */
function stableScreenshot(
	page: Page,
	testInfo: TestInfo,
	file: string,
	notBusy: () => Promise<void>,
	reference: Buffer | undefined
): Promise<Buffer> {
	const shoot = async (): Promise<Buffer> => {
		// A slow call can reveal its status between themes or while checking fonts.
		await notBusy();
		return page.screenshot({
			// What a person sees at this moment: the viewport. To show more, a journey
			// scrolls with the keyboard and takes another step.
			fullPage: false,
			animations: 'disabled',
			caret: 'hide',
			scale: 'css',
			style: SCREENSHOT_CSS
		});
	};
	const comparing = MODE === 'compare' && COPY_DIRECTORY === undefined;
	return capturePng(shoot, comparing ? reference : undefined, (extra, ms) => {
		if (!comparing || !COMPARES_SCREENSHOTS) return;
		testInfo.annotations.push(recaptureAnnotation(file, extra, ms));
		console.log(`${file} needed ${String(extra)} extra shots in ${String(ms)} ms.`);
	});
}

/** Compares a screenshot with its committed image, or writes it in update mode. */
async function checkScreenshot(
	testInfo: TestInfo,
	fileName: string,
	label: string,
	shot: Buffer,
	reference: Buffer | undefined
): Promise<string | undefined> {
	testInfo.annotations.push({ type: SCREENSHOT_ANNOTATION, description: fileName });
	if (COPY_DIRECTORY !== undefined) {
		const copy = join(COPY_DIRECTORY, String(testInfo.repeatEachIndex), fileName);
		await mkdir(dirname(copy), { recursive: true });
		await writeFile(copy, shot);
	}
	if (!COMPARES_SCREENSHOTS) return undefined;

	const committed = join(REPOSITORY, SCREENSHOT_DIRECTORY, fileName);
	const relative = `${SCREENSHOT_DIRECTORY}/${fileName}`;
	if (reference?.equals(shot)) return undefined;
	const comparison =
		reference !== undefined && fileName.endsWith('.png')
			? comparePngPixels(reference, shot)
			: undefined;
	const same = comparison === undefined ? reference?.equals(shot) : comparison.kind === 'Same';
	if (MODE === 'update') {
		if (!same) {
			await mkdir(dirname(committed), { recursive: true });
			await writeFile(committed, shot);
		}
		return undefined;
	}
	if (reference === undefined) {
		return (
			`${label} has no committed screenshot (${relative}). Run pnpm journeys:update to make ` +
			'it, look at the image, and commit it.'
		);
	}
	if (same) return undefined;
	const actual = testInfo.outputPath(fileName);
	await writeFile(actual, shot);
	if (comparison === undefined) {
		await testInfo.attach(`${fileName} (now)`, { path: actual, contentType: 'image/jpeg' });
		return `${label} changed ${relative}. Run pnpm journeys:update and review the new JPEG.`;
	}
	if (comparison.kind === 'Same') return undefined;
	const diff = testInfo.outputPath(fileName.replace(/\.png$/, '.diff.png'));
	await writeFile(diff, comparison.diff);
	await testInfo.attach(`${fileName} (now)`, { path: actual, contentType: 'image/png' });
	await testInfo.attach(`${fileName} (differences)`, { path: diff, contentType: 'image/png' });
	const sizes =
		comparison.expectedSize === comparison.actualSize
			? ''
			: ` The size changed from ${comparison.expectedSize} to ${comparison.actualSize}.`;
	return (
		`${label} no longer matches ${relative}: ${String(comparison.pixels)} pixel(s) differ.${sizes} ` +
		`The new screenshot is ${actual}, the differences in magenta in ${diff}. If the change is ` +
		'intended, run pnpm journeys:update and commit the new image.'
	);
}

/** Crops and encodes the exact frame already captured for the PNG baseline. */
async function siteJpeg(page: Page, shot: Buffer, crop: ScreenshotCrop | null): Promise<Buffer> {
	const encoded = await page.evaluate(
		async ({ source, crop }) => {
			const bytes = Uint8Array.from(atob(source), (character) => character.charCodeAt(0));
			const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
			const { x, y, width, height } = crop ?? {
				x: 0,
				y: 0,
				width: image.width,
				height: image.height
			};
			if (x + width > image.width || y + height > image.height) {
				throw new Error('The website screenshot crop is outside its journey frame.');
			}
			const canvas = document.createElement('canvas');
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext('2d');
			if (context === null) throw new Error('Chromium could not create a screenshot canvas.');
			context.drawImage(image, x, y, width, height, 0, 0, width, height);
			image.close();
			return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
		},
		{ source: shot.toString('base64'), crop }
	);
	if (encoded === undefined) throw new Error('Chromium could not encode the website JPEG.');
	return Buffer.from(encoded, 'base64');
}

/**
 * A refusal from the app's API that a step expects, such as a tick sent for a
 * version the diff has moved on from: the route as the app names it, with
 * `[id]` for any one part of the path (`/api/diffs/[id]/reviewed`), and the
 * status.
 */
export interface ExpectedRefusal {
	readonly route: string;
	readonly status: number;
	/** How many times it must have come, when that matters; at least once otherwise. */
	readonly times?: number;
}

/** What a step expects besides a screen that passes its checks. */
export interface StepExpectations {
	/**
	 * The refusals from the app's API since the last step, each of which must
	 * have come at least once. The page says them in place, so they are not
	 * errors of the page; any other refusal, and any other console error, is.
	 */
	readonly refusals?: readonly ExpectedRefusal[];
}

/** A refusal from the app's API the browser noted in its console: path and status. */
interface Refusal {
	readonly path: string;
	readonly status: number;
}

/** The browser's own note that the app's API refused a request (4xx), or undefined for anything else. */
function refusalOf(message: ConsoleMessage): Refusal | undefined {
	const status = /^Failed to load resource: the server responded with a status of (4\d\d)\b/.exec(
		message.text()
	)?.[1];
	if (status === undefined) return undefined;
	let path: string;
	try {
		path = new URL(message.location().url).pathname;
	} catch {
		return undefined;
	}
	return path.startsWith('/api/') ? { path, status: Number(status) } : undefined;
}

function routeMatches(route: string, path: string): boolean {
	const pattern = route
		.split(/\[[^\]/]+\]/)
		.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
		.join('[^/]+');
	return new RegExp(`^${pattern}$`).test(path);
}

/**
 * The problems with the refusals since the last step, against those it
 * expected: one it did not expect, or one it expected that never came.
 */
function refusalProblems(
	seen: readonly Refusal[],
	expected: readonly ExpectedRefusal[]
): readonly string[] {
	const problems: string[] = [];
	for (const refusal of seen) {
		if (!expected.some((e) => e.status === refusal.status && routeMatches(e.route, refusal.path))) {
			problems.push(
				`The app's API refused ${refusal.path} with ${String(refusal.status)}, which the step ` +
					'did not expect. If the page does this on purpose and says so, declare it: ' +
					`journey.step(name, { refusals: [{ route, status: ${String(refusal.status)} }] }).`
			);
		}
	}
	for (const e of expected) {
		const times = seen.filter((r) => r.status === e.status && routeMatches(e.route, r.path)).length;
		if (times === 0) {
			problems.push(
				`The step expected the app's API to refuse ${e.route} with ${String(e.status)}, and it did not.`
			);
		} else if (e.times !== undefined && times !== e.times) {
			const often = (n: number): string => (n === 1 ? 'once' : `${String(n)} times`);
			problems.push(
				`The step expected the app's API to refuse ${e.route} with ${String(e.status)} ` +
					`${often(e.times)}, and it did ${often(times)}.`
			);
		}
	}
	return problems;
}

/** How a journey's steps treat their screenshots. */
export interface JourneyOptions {
	/**
	 * `check`, for every journey: compared with the committed images (or written,
	 * in update mode). `skip` keeps the other checks for secondary tabs
	 * and helper tests that have no reference images.
	 */
	readonly screenshots: 'check' | 'skip';
	/**
	 * How long `tabTo`, `tabBackTo` and `activate` wait for their target to be
	 * on the page before saying it is not: by default as long as any wait of a
	 * journey's (`expect`'s). The helper's own tests give a short one.
	 */
	readonly targetWaitMs?: number;
}

/** A journey on a page, and what must hold once it has finished. */
export interface RunningJourney {
	readonly journey: Journey;
	/** Fails if anything since the last step broke the rules a step checks. */
	finish(): Promise<void>;
}

/**
 * Sets up a journey on a fresh page: the fixed clock and the
 * watch on browser errors and outside requests. The `journey` fixture uses it;
 * so do the helper's own tests, on pages they make.
 */
export async function startJourney(
	page: Page,
	testInfo: TestInfo,
	baseURL: string | undefined,
	options: JourneyOptions = { screenshots: 'check' },
	world?: JourneyWorld,
	/** The journey's steps so far, shared with another device's, whose steps go on from them. */
	counted: { steps: number } = { steps: 0 }
): Promise<RunningJourney> {
	const journeyName = journeySlug(testInfo.file);
	const browserErrors: string[] = [];
	/** The API's refusals since the last step, for the step to check against what it expects. */
	const refusals: Refusal[] = [];

	await page.clock.setFixedTime(JOURNEY_TIME);
	const origin = new URL(baseURL ?? 'http://127.0.0.1').origin;
	// The app may copy to the clipboard, as a person lets it, and the journey read it back.
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
	page.on('console', (message) => {
		if (message.type() !== 'error') return;
		const refusal = refusalOf(message);
		if (refusal !== undefined) {
			refusals.push(refusal);
			return;
		}
		browserErrors.push(`console error: ${message.text()}`);
	});
	page.on('pageerror', (error) => {
		browserErrors.push(`uncaught error: ${error.message}`);
	});
	// Nothing is fetched from anywhere but the app: no fonts, scripts or images
	// from the network, which could change or fail.
	await page.context().route(
		(url) => url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:',
		async (route) => {
			browserErrors.push(`request to ${route.request().url()}, outside the app`);
			await route.abort();
		}
	);

	/**
	 * Waits until the page can act on what a person does: its scripts have run
	 * and it says so (`data-ready` on the root element, src/lib/ui/early-input.ts).
	 * Until then it is drawn but a key pressed on it does nothing of its own, so
	 * no input is sent before, and every navigation waits for it.
	 */
	const ready = async (): Promise<void> => {
		await page.locator('html[data-ready]').waitFor({ state: 'attached' });
	};

	/**
	 * Waits until nothing on the page says it is busy (`aria-busy="true"`), as
	 * lines do while their colours are on their way, and any visible sync
	 * has succeeded. Capture need not wait for the success message to expire.
	 */
	const notBusy = async (): Promise<void> => {
		await expect(
			page.locator(`[aria-busy="true"], [data-review-sync]:not(${SYNC_SUCCESS})`),
			'the page should finish what it is doing'
		).toHaveCount(0);
	};

	const isFocused = (target: Target): Promise<boolean> =>
		locatorOf(target).evaluate((element) => element === document.activeElement);

	const tabWith = async (key: 'Tab' | 'Shift+Tab', target: Target): Promise<void> => {
		await ready();
		// A target that is not on the page fails here, naming it, instead of
		// waiting in the first look at whether it has the focus until the test
		// times out. It is waited for first, since a page may still be drawing it.
		await expect(
			locatorOf(target),
			`${target.description} should be on the page, for ${key} to reach it`
		).toBeAttached(options.targetWaitMs === undefined ? {} : { timeout: options.targetWaitMs });
		// Resolving a role across a large diff on every Tab costs more than the key
		// itself. Follow the same element until it is replaced, then resolve it again.
		const locator = locatorOf(target);
		let element = await locator.elementHandle();
		try {
			for (let n = 0; n < MAX_TABS; n += 1) {
				const state = await element.evaluate((node) =>
					node.isConnected ? node === document.activeElement : null
				);
				if (state === null) {
					await element.dispose();
					element = await locator.elementHandle();
				}
				if (state !== false && (await isFocused(target))) return;
				await page.keyboard.press(key);
			}
		} finally {
			await element.dispose();
		}
		throw new Error(
			`${target.description} could not be reached with ${key} in ${String(MAX_TABS)} presses. ` +
				'Everything a person can do must be reachable by keyboard.'
		);
	};
	const tabTo = (target: Target): Promise<void> => tabWith('Tab', target);
	const tabBackTo = (target: Target): Promise<void> => tabWith('Shift+Tab', target);

	const activate = async (target: Target, key = 'Enter'): Promise<void> => {
		await tabTo(target);
		await page.keyboard.press(key);
	};

	const pickInMenu = async (button: Target, item: Target): Promise<void> => {
		const opener = locatorOf(button);
		if ((await opener.getAttribute('aria-expanded')) !== 'true') await activate(button);
		await expect(opener, `${button.description} should open its menu`).toHaveAttribute(
			'aria-expanded',
			'true'
		);
		await expect(
			locatorOf(item),
			`${item.description} should be in the menu of ${button.description}`
		).toBeVisible();
		for (let n = 0; n < MAX_TABS; n += 1) {
			if (await isFocused(item)) {
				await page.keyboard.press('Enter');
				return;
			}
			await page.keyboard.press('ArrowDown');
		}
		throw new Error(`${item.description} could not be reached with the arrow keys.`);
	};

	/** A path for a page of the app, the whole address for anywhere else. */
	const shortAddress = (address: string): string => {
		const url = new URL(address);
		return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : url.href;
	};

	const described = (
		kind: string,
		what: string | RegExp,
		options: Readonly<Record<string, unknown>> = {}
	): string => {
		const extra = Object.entries(options)
			.map(([key, value]) => `${key}: ${String(value)}`)
			.join(', ');
		return `${kind} ${typeof what === 'string' ? `"${what}"` : String(what)}${extra === '' ? '' : ` (${extra})`}`;
	};

	/** Finding on the whole page, or inside one region of it. */
	const finder = (root: Page | Locator, where: string): Finder => ({
		byRole(role, options = {}) {
			return makeTarget(
				root.getByRole(role, options),
				described(role, options.name ?? '', {
					...(options.level === undefined ? {} : { level: options.level })
				}) + where
			);
		},
		byText(text, options = {}) {
			return makeTarget(root.getByText(text, options), described('text', text) + where);
		},
		byLabel(text, options = {}) {
			return makeTarget(root.getByLabel(text, options), described('field labelled', text) + where);
		}
	});

	const journey: Journey = {
		async open(path) {
			await page.goto(new URL(path, origin).href);
			await ready();
		},
		async back() {
			await page.goBack();
			await ready();
		},
		async repository(name) {
			if (world === undefined)
				throw new Error('This journey has no world to make repositories in.');
			const repo: JourneyRepository = Object.freeze({ description: `the ${name} repository` });
			REPOSITORY_PATHS.set(repo, await world.repository(name));
			return repo;
		},
		async agentTrial(recording, where, afterCreate) {
			if (world === undefined) throw new Error('This journey has no daemon to replay a trial on.');
			const directory = REPOSITORY_PATHS.get(where);
			if (directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			return world.agentTrial(recording, directory, afterCreate);
		},
		async agentCall(tool, args) {
			if (world === undefined) throw new Error('This journey has no daemon for MCP.');
			return world.agentCall(tool, args);
		},
		async agentCalls(calls) {
			if (world === undefined) throw new Error('This journey has no daemon for MCP.');
			const done = Promise.withResolvers<undefined>();
			const held = (url: URL): boolean => url.pathname.startsWith('/api/');
			const hold = async (route: Route): Promise<void> => {
				await done.promise;
				await route.fallback();
			};
			await page.route(held, hold);
			try {
				for (const call of calls) await world.agentCall(call.tool, call.args);
			} finally {
				done.resolve(undefined);
				await page.unroute(held, hold);
			}
		},
		async agentLink(where) {
			if (world === undefined) throw new Error('This journey has no daemon for MCP.');
			const directory = REPOSITORY_PATHS.get(where);
			if (directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			return world.agentLink(directory);
		},
		async holdPartRead(path) {
			const requested = Promise.withResolvers<undefined>();
			const released = Promise.withResolvers<undefined>();
			await page.route(
				(url) => url.pathname.endsWith('/part') && url.searchParams.get('path') === path,
				async (route) => {
					requested.resolve(undefined);
					await released.promise;
					await route.continue();
				},
				{ times: 1 }
			);
			return {
				requested: requested.promise,
				release: () => {
					released.resolve(undefined);
				}
			};
		},
		async holdTick() {
			const requested = Promise.withResolvers<undefined>();
			const released = Promise.withResolvers<undefined>();
			await page.route(
				(url) => url.pathname.endsWith('/reviewed'),
				async (route) => {
					requested.resolve(undefined);
					await released.promise;
					await route.continue();
				},
				{ times: 1 }
			);
			return {
				requested: requested.promise,
				release: () => {
					released.resolve(undefined);
				}
			};
		},
		holdIndex(read) {
			if (world === undefined) throw new Error('This journey has no daemon whose index to hold.');
			return world.holdIndex(read);
		},
		async holdLooks() {
			const released = Promise.withResolvers<undefined>();
			const looks = (url: URL): boolean =>
				(/^\/api\/diffs\/[^/]+$/.test(url.pathname) && url.searchParams.has('since')) ||
				/^\/api\/diffs\/[^/]+\/changes$/.test(url.pathname);
			const hold = async (route: Route): Promise<void> => {
				await released.promise;
				await route.fallback();
			};
			await page.route(looks, hold);
			return {
				release: async () => {
					released.resolve(undefined);
					await page.unroute(looks, hold);
				}
			};
		},
		async command(args, where) {
			if (world === undefined)
				throw new Error('This journey has no daemon to run the command against.');
			const directory = where === undefined ? undefined : REPOSITORY_PATHS.get(where);
			if (where !== undefined && directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			return world.command(args, directory);
		},
		async step(name, expected = {}) {
			const slug = stepSlug(name);
			if (!slug.ok) {
				throw new Error(
					`"${name}" cannot name a step: use a few plain words, such as "Start page".`
				);
			}
			counted.steps += 1;
			const number = counted.steps;
			const label = `Step ${String(number)}, "${name}"`;
			await base.step(label, async () => {
				await ready();
				await notBusy();
				const problems: string[] = [];
				// Fonts and characters in both schemes: a theme can change the font too.
				const fontProblems = new Map<string, Theme[]>();
				for (const theme of THEMES) {
					// The context starts light and each step restores it.
					if (theme !== THEMES[0]) await page.emulateMedia({ colorScheme: theme });
					await settle(page);
					const [fonts, characters] = await Promise.all([
						fontsNotBundled(page),
						charactersNotCovered(page)
					]);
					for (const problem of [...fonts, ...characters]) {
						fontProblems.set(problem, [...(fontProblems.get(problem) ?? []), theme]);
					}
					if (options.screenshots === 'check') {
						const file = screenshotName(journeyName, stepNumberOf(number), slug.value, theme);
						const step = file.slice(0, -`.${theme}.png`.length);
						const crop = SITE_SCREENSHOTS.get(step);
						if (
							theme === 'dark' &&
							journeyName !== 'j0-first-run' &&
							crop === undefined &&
							!README.includes(`${SCREENSHOT_DIRECTORY}/${step}.light.png`)
						)
							continue;
						const reference = await referenceImage(file);
						const shot = await stableScreenshot(page, testInfo, file, notBusy, reference);
						const problem = await checkScreenshot(
							testInfo,
							file,
							`${label} (${theme})`,
							shot,
							reference
						);
						if (problem !== undefined) problems.push(problem);
						if (crop !== undefined) {
							const webFile = file.replace(/\.png$/, '.jpg');
							const jpeg = await siteJpeg(page, shot, crop);
							const webProblem = await checkScreenshot(
								testInfo,
								webFile,
								`${label} (website, ${theme})`,
								jpeg,
								await referenceImage(webFile)
							);
							if (webProblem !== undefined) problems.push(webProblem);
						}
					}
				}
				await page.emulateMedia({ colorScheme: THEMES[0] });
				for (const [problem, themes] of fontProblems) {
					problems.push(`(${themes.join(' and ')}) ${problem}`);
				}
				problems.push(...browserErrors.splice(0));
				problems.push(...refusalProblems(refusals.splice(0), expected.refusals ?? []));
				if (problems.length > 0) throw new Error(problems.join('\n\n'));
			});
		},
		async press(key) {
			await ready();
			await page.keyboard.press(key);
		},
		async holdKey(key, presses) {
			await ready();
			// Playwright marks each press of a key already down as a repeat.
			for (let n = 0; n < presses; n += 1) await page.keyboard.down(key);
			await page.keyboard.up(key);
		},
		async scroll(key) {
			await ready();
			// Home may already be at its destination, in which case there is no scrollend.
			if (key === 'Home') {
				await page.keyboard.press(key);
				await page.waitForFunction(() => window.scrollY === 0);
				return;
			}
			const scroll = await page.evaluateHandle(() => ({
				finished: new Promise<void>((resolve) => {
					document.addEventListener(
						'scrollend',
						() => {
							resolve();
						},
						{ once: true }
					);
				})
			}));
			try {
				await page.keyboard.press(key);
				await scroll.evaluate(({ finished }) => finished);
			} finally {
				await scroll.dispose();
			}
		},
		async type(text) {
			await ready();
			await page.keyboard.type(text);
		},
		activate,
		pickInMenu,
		tabTo,
		tabBackTo,
		async tabOrder() {
			await ready();
			await page.evaluate(() => {
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			});
			const order: string[] = [];
			const focused = page.locator(':focus');
			// Tab has come round again when the first element it reached has focus again:
			// the same element, not one with the same name.
			let first: JSHandle | undefined;
			try {
				for (let n = 0; n < MAX_TABS; n += 1) {
					await page.keyboard.press('Tab');
					if ((await focused.count()) === 0) break;
					if (first === undefined) {
						first = await page.evaluateHandle(() => document.activeElement);
					} else if (await first.evaluate((element) => element === document.activeElement)) {
						break;
					}
					order.push(await roleAndName(focused));
				}
			} finally {
				await first?.dispose();
			}
			return order;
		},
		...finder(page, ''),
		within(region) {
			return finder(locatorOf(region), ` in ${region.description}`);
		},
		nth(target, position) {
			if (!Number.isInteger(position) || position < 1) {
				throw new Error(
					`nth counts from 1, the first match on the page; ${String(position)} names none.`
				);
			}
			return makeTarget(
				locatorOf(target).nth(position - 1),
				`${target.description}, number ${String(position)}`
			);
		},
		async expectVisible(target) {
			await expect(locatorOf(target), `${target.description} should be shown`).toBeVisible();
		},
		async expectHidden(target) {
			await expect(locatorOf(target), `${target.description} should not be shown`).toBeHidden();
		},
		async expectInView(target) {
			await expect(
				locatorOf(target),
				`${target.description} should be scrolled into view`
			).toBeInViewport();
		},
		async verticalPosition(target) {
			await expect(page.locator('[data-declarations][aria-busy="true"]')).toHaveCount(0);
			const box = await locatorOf(target).boundingBox();
			if (box === null) throw new Error(`${target.description} has no place on the screen.`);
			return box.y;
		},
		async expectCollapse(disclosure, motion, close) {
			await page.emulateMedia({ reducedMotion: motion });
			const control = locatorOf(disclosure);
			await control.evaluate((element) => {
				const id = element.getAttribute('aria-controls');
				const body = id === null ? null : document.getElementById(id);
				if (body === null) throw new Error('The disclosure must name the content it controls.');
				element.removeAttribute('data-observed-collapse');
				const observer = new MutationObserver(() => {
					if (element.getAttribute('aria-expanded') !== 'false') return;
					element.setAttribute('data-observed-collapse', String(body.getAnimations().length > 0));
					observer.disconnect();
				});
				observer.observe(element, { attributeFilter: ['aria-expanded'] });
			});
			await close();
			await expect(control).toHaveAttribute('data-observed-collapse', String(motion !== 'reduce'));
			await page.emulateMedia({ reducedMotion: 'reduce' });
		},
		async expectUncovered(target) {
			const locator = locatorOf(target);
			await expect
				.poll(() => whatCovers(locator), {
					message: `${target.description} should be wholly on the screen, with nothing over it`
				})
				.toBe('uncovered');
		},
		async expectText(target, text) {
			await expect(
				locatorOf(target),
				`${target.description} should show ${typeof text === 'string' ? `"${text}"` : String(text)}`
			).toContainText(text);
		},
		async expectFocused(target) {
			await expect(locatorOf(target), `${target.description} should have focus`).toBeFocused();
		},
		async expectState(target, state) {
			const locator = locatorOf(target);
			const should = (what: string): string => `${target.description} should be ${what}`;
			const { checked, pressed, expanded, selected, disabled, value } = state;
			if (value !== undefined) {
				await expect(locator, should(`holding "${value}"`)).toHaveValue(value);
			}
			if (checked === 'mixed') {
				await expect(locator, should('partly checked')).toBeChecked({ indeterminate: true });
			} else if (checked !== undefined) {
				await expect(locator, should(checked ? 'checked' : 'not checked')).toBeChecked({
					checked
				});
			}
			const aria: readonly (readonly [string, boolean | undefined])[] = [
				['pressed', pressed],
				['expanded', expanded],
				['selected', selected]
			];
			for (const [name, value] of aria) {
				if (value === true) {
					await expect(locator, should(name)).toHaveAttribute(`aria-${name}`, 'true');
				} else if (value === false) {
					// Not set counts as not pressed, expanded or selected, as a screen reader takes it.
					await expect(locator, should(`not ${name}`)).not.toHaveAttribute(`aria-${name}`, 'true');
				}
			}
			if (disabled === true) await expect(locator, should('disabled')).toBeDisabled();
			if (disabled === false) await expect(locator, should('enabled')).toBeEnabled();
		},
		async textOf(target) {
			return locatorOf(target).innerText();
		},
		async title() {
			return page.title();
		},
		address() {
			return Promise.resolve(shortAddress(page.url()));
		},
		async destinationOf(link) {
			const href = await locatorOf(link).evaluate((element) =>
				element instanceof HTMLAnchorElement || element instanceof SVGAElement
					? new URL(element.getAttribute('href') ?? '', document.baseURI).href
					: null
			);
			if (href === null) throw new Error(`${link.description} is not a link.`);
			return shortAddress(href);
		},
		async focused() {
			const focused = page.locator(':focus');
			return (await focused.count()) === 0 ? '' : roleAndName(focused);
		},
		async readClipboard() {
			return page.evaluate(() => navigator.clipboard.readText());
		},
		async commitAll(where, message) {
			const directory = REPOSITORY_PATHS.get(where);
			if (directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			await GitRepo.open(absolutePath(directory)).commit(message);
		},
		async rebaseOntoNewerMain(where, path, text, message) {
			const directory = REPOSITORY_PATHS.get(where);
			if (directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			const repo = GitRepo.open(absolutePath(directory));
			const branch = (await repo.git('symbolic-ref', '--short', 'HEAD')).trim();
			if (branch === 'main') throw new Error(`${where.description} has main checked out.`);
			await repo.git('checkout', '--quiet', 'main');
			await repo.write(path, text);
			await repo.commit(message);
			await repo.git('checkout', '--quiet', branch);
			await repo.git('rebase', '--quiet', 'main');
		},
		async pushToPullRequest(where, number, path, text, message) {
			if (world === undefined) throw new Error('This journey has no GitHub to push to.');
			const directory = REPOSITORY_PATHS.get(where);
			if (directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			await world.pushToPullRequest(directory, number, path, text, message);
		},
		async returnToPage() {
			await page.evaluate(() => {
				window.dispatchEvent(new FocusEvent('blur'));
				window.dispatchEvent(new FocusEvent('focus'));
			});
		},
		async editFile(where, path, text) {
			const directory = REPOSITORY_PATHS.get(where);
			if (directory === undefined) {
				throw new Error(`${where.description} was not made by journey.repository.`);
			}
			const file = join(directory, path);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, text);
		},
		async chooseFiles(target, files, key = 'Enter') {
			const chooser = page.waitForEvent('filechooser');
			await activate(target, key);
			await (await chooser).setFiles([...files]);
		},
		async inAnotherTab(address, what) {
			const other = await page.context().newPage();
			try {
				const tab = await startJourney(other, testInfo, origin, { screenshots: 'skip' }, world);
				await tab.journey.open(address);
				await what(tab.journey);
				await tab.finish();
			} finally {
				await other.close();
			}
		},
		async onAnotherDevice(address, what) {
			if (world === undefined) throw new Error('This journey has no daemon to serve a tailnet.');
			const tailnet = await world.onTailnet();
			if (tailnet === undefined) {
				throw new Error(
					'diff delver is not served on the journey’s tailnet. Run the command with --tailscale first.'
				);
			}
			if (new URL(address).origin !== tailnet.address) {
				throw new Error(
					`${address} is not on the journey’s tailnet, where diff delver is at ${tailnet.address}.`
				);
			}
			const browser = page.context().browser();
			if (browser === null) throw new Error('The journey’s browser cannot open another.');
			// Another computer like this one, with nothing of this browser's: no cookies, no history.
			const device = await browser.newContext(deviceOptions(testInfo));
			try {
				const devicePage = await device.newPage();
				const running = await startJourney(
					devicePage,
					testInfo,
					tailnet.address,
					options,
					world,
					counted
				);
				// Every request to the tailnet address goes through Tailscale: the stand-in's serve.
				await device.route(
					(url) => url.origin === tailnet.address,
					async (route) => {
						const asked = new URL(route.request().url());
						const response = await route.fetch({
							url: `${tailnet.through}${asked.pathname}${asked.search}`,
							maxRedirects: 0
						});
						await route.fulfill({ response });
					}
				);
				await running.journey.open(address);
				await what(running.journey);
				await running.finish();
			} finally {
				await device.close();
			}
		}
	};

	return {
		journey: sayingWhenSeveralMatch(journey),
		async finish() {
			// What the page did after the last step counts as much as what it did before.
			await settle(page);
			const late = [...browserErrors.splice(0), ...refusalProblems(refusals.splice(0), [])];
			if (late.length > 0) {
				throw new Error(
					`After the last step: ${late.join('; ')}. The page must log no errors and fetch ` +
						'nothing from outside the app at any time; fix what caused it.'
				);
			}
			// Said only of a journey that otherwise passed, so it never hides the real failure.
			if (counted.steps === 0 && testInfo.status === 'passed') {
				throw new Error(
					'This journey has no steps. Call journey.step on every screen it reaches, so each is ' +
						'checked and has a committed screenshot.'
				);
			}
		}
	};
}

/**
 * What another device's browser is made with: the journey's own settings
 * (playwright.config.ts), so its screen is drawn as deterministically as the
 * journey's.
 */
function deviceOptions(testInfo: TestInfo): BrowserContextOptions {
	const use = testInfo.project.use;
	return {
		...(use.viewport === undefined ? {} : { viewport: use.viewport }),
		...(use.deviceScaleFactor === undefined ? {} : { deviceScaleFactor: use.deviceScaleFactor }),
		...(use.isMobile === undefined ? {} : { isMobile: use.isMobile }),
		...(use.hasTouch === undefined ? {} : { hasTouch: use.hasTouch }),
		...(use.userAgent === undefined ? {} : { userAgent: use.userAgent }),
		...(use.locale === undefined ? {} : { locale: use.locale }),
		...(use.timezoneId === undefined ? {} : { timezoneId: use.timezoneId }),
		...(use.colorScheme === undefined ? {} : { colorScheme: use.colorScheme }),
		...(use.reducedMotion === undefined ? {} : { reducedMotion: use.reducedMotion }),
		...(use.forcedColors === undefined ? {} : { forcedColors: use.forcedColors }),
		...(use.contrast === undefined ? {} : { contrast: use.contrast })
	};
}

export const test = base.extend<{ journey: Journey; journeyWorld: JourneyWorldOptions }>({
	/** What a journey changes of its world, by `useNewerRelease`; by default nothing. */
	journeyWorld: [{}, { option: true }],
	journey: async ({ page, journeyWorld }, use, testInfo) => {
		// A daemon of the journey's own, with its own data folder, clock and ids.
		const world = await makeJourneyWorld({ ...journeyWorld, freshWorkers: true });
		try {
			// A release asks for the newest one before the journey begins, so its first page knows.
			if (journeyWorld.release !== undefined) await world.releaseLooksAgain();
			const running = await startJourney(
				page,
				testInfo,
				world.daemon.origin,
				{ screenshots: 'check' },
				world
			);
			await use(running.journey);
			await running.finish();
		} finally {
			await world.close();
		}
	}
});

/**
 * The journey's daemon is release `running`, and the stand-in GitHub names
 * `newest` as the newest release (`release-stand-in.ts`), which the daemon
 * has asked for before the journey begins.
 */
export function useNewerRelease(running: string, newest: string): void {
	test.use({ journeyWorld: { release: { running, newest } } });
}

/**
 * The journey's daemon indexes for going to a definition only a tree with at
 * most `files` files in languages with packs, so a small repository is past
 * the limit (J34); the daemon's own limit is far higher.
 */
export function useMostIndexedFiles(files: number): void {
	test.use({ journeyWorld: { mostIndexedFiles: files } });
}

/** The narrowest phone width the layout is designed for, with a touch pointer. */
export function usePhoneViewport(): void {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
}
