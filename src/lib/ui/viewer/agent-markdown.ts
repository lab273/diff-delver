/**
 * Shared by GitHub comments and the agent’s overview, section summaries,
 * notes and answers, which the page takes from the frame of the version on
 * screen. Markdown, with raw HTML escaped and the destinations of links and
 * pictures discarded, so untrusted prose cannot make the browser
 * request anything.
 */
import { Marked } from 'marked';
import type { AgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import { safeHtml, type SafeHtml } from '#lib/core/safe-html.tiny.ts';

function escapeHtml(text: string): string {
	return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const markdown = new Marked({
	async: false,
	renderer: {
		html: ({ text }) => escapeHtml(text),
		// Agent prose may describe links and images, but cannot send the browser
		// anywhere or request resources from the daemon or another host.
		link({ tokens }) {
			return this.parser.parseInline(tokens);
		},
		image: ({ text }) => escapeHtml(text),
		heading({ tokens }) {
			return `<p><strong>${this.parser.parseInline(tokens)}</strong></p>`;
		},
		checkbox: ({ checked }) => (checked ? '[x] ' : '[ ] ')
	}
});

/** The only HTML used for agent prose; raw HTML and resource URLs stay inert. */
export function renderAgentMarkdown(text: AgentMarkdown, breaks = false): SafeHtml {
	try {
		return safeHtml(markdown.parse(text, { async: false, breaks }));
	} catch {
		return safeHtml(`<p>${escapeHtml(text)}</p>`);
	}
}
