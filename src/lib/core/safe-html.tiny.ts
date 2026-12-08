import type { Tiny } from './tiny.ts';

/**
 * HTML the page may draw with `{@html}`: what one of the two sanitising
 * renderers made, the agent's prose (`renderAgentMarkdown`) or a Markdown
 * file's block (`markdownRenderer`). Making one checks nothing; lint lets only
 * those two modules (and tests) make one, so nothing else reaches `{@html}`.
 */
export type SafeHtml = Tiny<string, 'SafeHtml'>;

/** Marks HTML a sanitising renderer made. */
export function safeHtml(html: string): SafeHtml {
	return html as SafeHtml;
}

/** Nothing to draw, which any module may use. */
export const NO_HTML = '' as SafeHtml;
