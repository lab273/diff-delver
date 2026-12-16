/** The person's settings, and changing one. */
import { z } from 'zod';
import { COMPARE_MODES } from '#lib/core/image/compare-modes.ts';
import { MARKDOWN_VIEWS } from '#lib/core/markdown/markdown-file.ts';
import { CODE_FONTS, CODE_SPACINGS, LINE_NUMBERS } from '#lib/core/settings.ts';

/** GET and POST /api/settings: how the person likes diffs shown (`core/settings.ts`). */
const LayoutSchema = z.enum(['unified', 'side-by-side']);
const TestsSchema = z.enum(['with-section', 'apart']);
const CompareModeSchema = z.enum(COMPARE_MODES);
const MarkdownViewSchema = z.enum(MARKDOWN_VIEWS);
const CodeFontSchema = z.enum(CODE_FONTS);
const CodeSpacingSchema = z.enum(CODE_SPACINGS);
const LineNumbersSchema = z.enum(LINE_NUMBERS);
export const SettingsSchema = z.object({
	colours: z.boolean(),
	layout: LayoutSchema,
	tests: TestsSchema,
	hideWhiteSpace: z.boolean(),
	searchMatchCase: z.boolean(),
	searchChangedOnly: z.boolean(),
	searchSkipClosed: z.boolean(),
	overallReviewOpen: z.boolean(),
	agentNotes: z.boolean(),
	imageCompare: CompareModeSchema,
	markdownView: MarkdownViewSchema,
	codeFont: CodeFontSchema,
	codeSpacing: CodeSpacingSchema,
	lineNumbers: LineNumbersSchema,
	narrowDiffSigns: z.boolean(),
	declarations: z.boolean(),
	checkReleases: z.boolean(),
	namesHint: z.boolean()
});
export type SettingsView = z.output<typeof SettingsSchema>;

/** POST /api/settings: one setting changed. */
export const SettingChangeSchema = z.discriminatedUnion('name', [
	z.object({ name: z.literal('colours'), value: z.boolean() }),
	z.object({ name: z.literal('layout'), value: LayoutSchema }),
	z.object({ name: z.literal('tests'), value: TestsSchema }),
	z.object({ name: z.literal('hide-white-space'), value: z.boolean() }),
	z.object({ name: z.literal('search-match-case'), value: z.boolean() }),
	z.object({ name: z.literal('search-changed-only'), value: z.boolean() }),
	z.object({ name: z.literal('search-skip-closed'), value: z.boolean() }),
	z.object({ name: z.literal('overall-review-open'), value: z.boolean() }),
	z.object({ name: z.literal('agent-notes'), value: z.boolean() }),
	z.object({ name: z.literal('image-compare'), value: CompareModeSchema }),
	z.object({ name: z.literal('markdown-view'), value: MarkdownViewSchema }),
	z.object({ name: z.literal('code-font'), value: CodeFontSchema }),
	z.object({ name: z.literal('code-spacing'), value: CodeSpacingSchema }),
	z.object({ name: z.literal('line-numbers'), value: LineNumbersSchema }),
	z.object({ name: z.literal('narrow-diff-signs'), value: z.boolean() }),
	z.object({ name: z.literal('declarations'), value: z.boolean() }),
	z.object({ name: z.literal('check-releases'), value: z.boolean() }),
	z.object({ name: z.literal('names-hint'), value: z.boolean() })
]);
export type SettingChangeRequest = z.output<typeof SettingChangeSchema>;
