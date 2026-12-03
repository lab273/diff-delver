/**
 * Searching the whole repository from a diff's page (DESIGN 8.3): the search
 * box's second scope. The daemon runs `git grep` on its copy of the version
 * shown and gives the matching lines, grouped by file and shortened around
 * their match (`core/search/repository-search.ts`); this holds what it found
 * for the text in the box, asked once typing pauses, and what the search box
 * says of it. Choosing a line opens the file reader there, which the page does.
 *
 * Only the newest question is answered: an older one is called off, so the
 * daemon stops its git, and an answer that comes late is dropped.
 */
import { describeApiError, type ApiClient } from '#lib/api/client.ts';
import type { RepositorySearchView } from '#lib/api/schemas.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { describeRepositorySearch } from '#lib/core/search/repository-search.ts';
import { parseSearchText, type SearchText } from '#lib/core/search/search-text.tiny.ts';

/** How long typing pauses before the repository is searched: longer than the diff's, since git reads every file. */
export const REPOSITORY_SEARCH_PAUSE_MS = 300;

/** What the daemon found for the text and case last searched. */
export type RepositoryFound =
	| { readonly kind: 'none' }
	| { readonly kind: 'searching' }
	| { readonly kind: 'failed'; readonly message: string }
	| {
			readonly kind: 'found';
			readonly version: RevisionNumber;
			readonly text: SearchText;
			readonly matchCase: boolean;
			readonly view: RepositorySearchView;
	  };

/** Where to search, and how to ask. */
export interface RepositorySearchTarget {
	readonly client: ApiClient;
	readonly id: ReportId;
	readonly version: RevisionNumber;
}

export class RepositorySearch {
	readonly #target: RepositorySearchTarget;
	found = $state<RepositoryFound>({ kind: 'none' });
	#pause: ReturnType<typeof setTimeout> | undefined;
	/** What is to be searched once typing pauses, while it has not been. */
	#waiting: { readonly text: string; readonly matchCase: boolean } | undefined;
	/** The search under way, if one is. */
	#searching: Promise<void> | undefined;
	#asking: AbortController | undefined;

	/** Takes over what a search of the same version found, as when the page is drawn again. */
	constructor(target: RepositorySearchTarget, carried?: RepositoryFound) {
		this.#target = target;
		if (carried?.kind === 'found' && carried.version === target.version) this.found = carried;
	}

	/** What the search box says of what was found. */
	get status(): string {
		const found = this.found;
		switch (found.kind) {
			case 'none':
				return '';
			case 'searching':
				return 'Searching the repository…';
			case 'failed':
				return found.message;
			case 'found':
				return describeRepositorySearch({
					lines: found.view.lines,
					files: found.view.files.length,
					stopped: found.view.stopped ?? undefined
				});
		}
	}

	/** The text in the box changed: the repository is searched once typing pauses. */
	typed(text: string, matchCase: boolean): void {
		this.#callOff();
		this.#waiting = { text, matchCase };
		this.#pause = setTimeout(() => {
			void this.search(text, matchCase);
		}, REPOSITORY_SEARCH_PAUSE_MS);
	}

	/**
	 * Searches at once for what is waiting for typing to pause, if anything is,
	 * and resolves once the search under way, if any, has its answer, as when
	 * Enter is pressed before the pause is over.
	 */
	async settle(): Promise<void> {
		const waiting = this.#waiting;
		if (waiting !== undefined) await this.search(waiting.text, waiting.matchCase);
		else await this.#searching;
	}

	/**
	 * Searches the repository for `text`, at once; what was found for the same
	 * text and case in this version is kept. Empty text finds nothing.
	 */
	search(text: string, matchCase: boolean): Promise<void> {
		this.#callOff();
		const searching = this.#search(text, matchCase);
		this.#searching = searching;
		return searching;
	}

	async #search(text: string, matchCase: boolean): Promise<void> {
		if (text === '') {
			this.found = { kind: 'none' };
			return;
		}
		const parsed = parseSearchText(text);
		if (!parsed.ok) {
			this.found = { kind: 'failed', message: whyNot(parsed.error.reason) };
			return;
		}
		const found = this.found;
		if (found.kind === 'found' && found.text === parsed.value && found.matchCase === matchCase) {
			return;
		}
		const asking = new AbortController();
		this.#asking = asking;
		this.found = { kind: 'searching' };
		const { client, id, version } = this.#target;
		const answer = await client.searchRepository(
			id,
			{ version, text: parsed.value, matchCase },
			asking.signal
		);
		if (asking.signal.aborted) return;
		this.#asking = undefined;
		this.found = answer.ok
			? { kind: 'found', version, text: parsed.value, matchCase, view: answer.value }
			: {
					kind: 'failed',
					message: `Could not search the repository: ${describeApiError(answer.error)}`
				};
	}

	/** Calls off a search under way, or about to be made, keeping what was found. */
	#callOff(): void {
		clearTimeout(this.#pause);
		this.#waiting = undefined;
		this.#searching = undefined;
		this.#asking?.abort();
		this.#asking = undefined;
	}

	/** Stops searching and forgets what was found. */
	clear(): void {
		this.#callOff();
		this.found = { kind: 'none' };
	}

	/** Stops searching, for a page that takes this one's place, and gives what was found. */
	handOver(): RepositoryFound {
		this.#callOff();
		return this.found;
	}
}

/** Why what is in the box cannot be searched for, and what to do instead. */
function whyNot(reason: 'empty' | 'too-long' | 'several-lines' | 'nul-byte'): string {
	switch (reason) {
		case 'empty':
			return 'Type something to search for.';
		case 'too-long':
			return 'That is too long to search for: search for part of it.';
		case 'several-lines':
			return 'Search for text on one line.';
		case 'nul-byte':
			return 'That holds a NUL character, which no line of text holds: leave it out.';
	}
}
