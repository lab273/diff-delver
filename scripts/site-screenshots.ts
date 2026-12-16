/** Website images, keyed by the journey step that produces them in both themes. */
export interface ScreenshotCrop {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

export const SITE_SCREENSHOTS: ReadonlyMap<string, ScreenshotCrop | null> = new Map([
	['trial-shop-codex.01.sections-in-reading-order', null],
	['j8-the-diff-changes-mid-review.03.updated-new-lines-marked-and-a-tick-taken-off', null],
	[
		'j25-what-changed-since-my-review.02.the-changes-since-review-1-the-comment-beside-its-answer',
		null
	],
	['j33-declarations-changed.01.declarations-changed-in-a-section', null],
	['j23-review-on-a-phone.01.the-diff-on-a-phone', null],
	['j13-visual-changes.04.comparing-pixel-by-pixel', { x: 0, y: 0, width: 1280, height: 669 }],
	['j32-rendered-markdown.02.the-readme-rendered', { x: 0, y: 0, width: 1280, height: 755 }],
	[
		'j34-exploring-the-code-in-typescript.01.a-peek-at-a-typescript-definition',
		{ x: 150, y: 181, width: 980, height: 469 }
	]
]);
