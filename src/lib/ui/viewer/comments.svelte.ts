/**
 * The reviewer's comments on one Delve, as its page holds them: the saved
 * draft, read from the daemon, and what is being written and not saved yet.
 * It is made by the page and outlives every viewer, so an update, a regroup or
 * a file put away never loses what was typed (DESIGN 1.1, commitment 7): each
 * piece of writing is drawn under its lines while they are on the page, and
 * in the list of comments when they are not. The draft's overall review is
 * held here too, saved and as typed, for the bar at the foot of the page.
 * Flags are kept here beside the comments, as the draft keeps them: a flag
 * is saved at once, with no words, and its words are written as a comment's.
 * So are what the draft does to the threads of earlier reviews: a reply, a
 * saved comment of the draft that names its thread, drawn with the thread and
 * not among the lines, and the threads it resolves or opens again.
 */
import { actionId, reviewSync } from '../review-sync.svelte.ts';
import { SvelteMap } from 'svelte/reactivity';
import { describeApiError, type ApiClient, type ApiError } from '#lib/api/client.ts';
import type {
	AddDraftComment,
	DraftCommentView,
	OverallReviewView,
	ThreadChangeView
} from '#lib/api/schemas.ts';
import type { Result } from '#lib/core/result.ts';
import type { EditCount } from '#lib/core/edit-count.tiny.ts';
import type { EscapedPath } from '#lib/core/path-bytes.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { isThreadBody, MAX_COMMENT_LENGTH } from '#lib/core/review/draft-comment.ts';
import {
	isOverallReviewBody,
	isWritten,
	MAX_OVERALL_REVIEW_LENGTH,
	storedOverallReview
} from '#lib/core/review/overall-review.ts';
import { formatCount } from '#lib/core/viewer/words.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { ThreadId } from '#lib/core/thread-id.tiny.ts';
import type { Milliseconds } from '#lib/core/milliseconds.tiny.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import { pageNow, refusalOf, Said, type ChangeRefused } from './said.ts';

/** Lines of one side of a file, in the version they are numbered in. */
export type CommentPlace = Omit<AddDraftComment, 'body' | 'kind' | 'writing'>;

function samePlace(a: CommentPlace, b: CommentPlace): boolean {
	return (
		a.version === b.version &&
		a.anchor.path === b.anchor.path &&
		a.anchor.side === b.anchor.side &&
		a.anchor.first === b.anchor.first &&
		a.anchor.last === b.anchor.last
	);
}

/** One comment being written: a new one, or a saved one whose words are being changed. */
export class Writing {
	/** Its place among the things being written, which never changes. */
	readonly key: number;
	/**
	 * The saved comment whose words these replace, as the page last read it;
	 * undefined for a new comment.
	 */
	editing: DraftCommentView | undefined;
	/**
	 * Where the reviewer opened the box: among the diff's lines, in the list
	 * of comments, or under a row of Declarations changed (DESIGN 8.7),
	 * whose comment is on its header's lines. A comment drawn in more than one
	 * of them is written, or changed, in one box, where it was begun or Edit
	 * was pressed.
	 */
	openedIn = $state<'lines' | 'list' | 'panel'>('lines');
	/** Opened under a row of Declarations changed: the row, by its panel and its key there. */
	panelRow = $state<string>();
	/** Its comment's words were changed elsewhere while this box was open: the box shows them. */
	changedElsewhere = $state(false);
	/** The lines it is on. A new comment's move when the reviewer chooses lines of a newer version. */
	place: CommentPlace;
	/**
	 * Whether its file is one the diff changes; false for lines of another
	 * file, taken in the file reader (DESIGN 8.7), which is where it is gone to.
	 */
	fileInDiff = true;
	body: string;
	// A distinct editor survives reload. A later sequence always wins over a
	// delayed request, and submitting or discarding retires the editor.
	editor = actionId();
	sequence = 0;
	backedUp = $state<string>();
	backupProblem = $state('');
	backupTimer: ReturnType<typeof setTimeout> | undefined;
	backup: AbortController | undefined;

	/** Why the last save did not happen, in place. */
	problem = $state.raw<Said>();
	/** The version the page showed when a save was refused because the Delve had a newer one. */
	behindOn = $state.raw<RevisionNumber>();
	saving = $state(false);
	/** How many places among the diff's lines draw its box now. */
	inDiff = $state(0);
	/** How many comments in the open list of comments draw its box now, as one being changed there. */
	inList = $state(0);
	/** How many rows of Declarations changed draw its box now. */
	inPanel = $state(0);
	/** Counts each time its box is asked to take the keyboard. */
	focusAsked = $state(0);
	/** Opened from the diff gutter, with alternatives to writing a comment. */
	showActions = $state(false);
	/** How many of those a box has answered, so each is answered once. */
	focusGiven = 0;

	constructor(key: number, place: CommentPlace, editing?: DraftCommentView) {
		this.key = key;
		this.place = $state.raw(place);
		this.editing = $state.raw(editing);
		this.body = $state(editing?.body ?? '');
	}

	/** Whether there is something here a careless press must not throw away. */
	get worthKeeping(): boolean {
		return this.editing === undefined ? this.body.trim() !== '' : this.body !== this.editing.body;
	}
}

/**
 * A question for the agent being written in the Ask box, kept by the tab as a
 * comment being written is, so a regroup, an update or leaving the Delve and
 * coming back never loses it. Asked or discarded, it goes.
 */
export class AskDraft {
	readonly key: number;
	/** The lines the box was opened under, in the version they are numbered in. */
	place: CommentPlace;
	/** What it is about: the lines, their whole file or their section. */
	about = $state<'lines' | 'file' | 'section'>('lines');
	text = $state('');

	constructor(key: number, place: CommentPlace) {
		this.key = key;
		this.place = $state.raw(place);
	}

	/** Whether there is something here a careless press must not throw away. */
	get worthKeeping(): boolean {
		return this.text.trim() !== '';
	}
}

/**
 * The draft's overall review as it is being written: what is typed, and the
 * saved words it started from. Its words are the saved ones until the
 * reviewer types, and the saved ones again once what was typed is saved or
 * put away.
 */
export class OverallWriting {
	/** What is typed, while it may differ from the saved words; undefined when nothing is. */
	typed = $state<string>();
	/** The saved overall review the typing started from, which a save names. */
	base = $state.raw<OverallReviewView>();
	/** Its words were changed elsewhere since the typing started: the bar shows them. */
	changedElsewhere = $state(false);
	/**
	 * Why the last save did not happen, in place. The overall review keeps its
	 * own words and whether they were refused as closed, rather than a `Said`,
	 * because it saves by itself, after a pause in typing: a read of the Delve
	 * as open does not only take the refusal back but saves its words again.
	 */
	problem = $state('');
	/** The last save was refused because the Delve was closed, so reading it open saves again. */
	refusedClosed = $state(false);
	saving = $state(false);
	/** Counts each time its box is asked to take the keyboard. */
	focusAsked = $state(0);
}

/** What a list or a file's lines draw of the comments on one version of one file. */
export interface CommentsHere {
	readonly saved: readonly DraftCommentView[];
	readonly writing: readonly Writing[];
}

export type SaveOutcome =
	{ readonly kind: 'saved'; readonly comment: DraftCommentView } | { readonly kind: 'not-saved' };

/** Why a comment was not deleted, and whether because the Delve has a newer version than the page shows. */
export interface NotDeleted {
	readonly said: Said;
	readonly behind: boolean;
}

export class Comments {
	readonly id: ReportId;
	readonly #client: ApiClient;
	/** The saved draft, oldest first; undefined until it has been read. */
	saved = $state.raw<readonly DraftCommentView[]>();
	/** The draft's overall review as saved; undefined until it has been read. */
	overall = $state.raw<OverallReviewView>();
	/** The threads of earlier reviews the draft resolves (true) or opens again (false). */
	resolutions = $state.raw<readonly { readonly thread: ThreadId; readonly resolved: boolean }[]>(
		[]
	);
	/** Replies being typed to threads of earlier reviews, by thread, and not saved yet. */
	readonly replying = new SvelteMap<ThreadId, string>();
	/** The daemon's time when the draft was last read, to say how long ago. */
	now = $state.raw<Timestamp>();
	loading = $state(false);
	/** Why the draft could not be read. */
	problem = $state('');
	writing = $state.raw<readonly Writing[]>([]);
	/** Questions for the agent being written. */
	asks = $state.raw<readonly AskDraft[]>([]);
	/** The overall review being written. */
	readonly overallWriting = new OverallWriting();
	/** What just happened, for a screen reader: "Comment saved." */
	said = $state('');
	/**
	 * How many times the page has read the Delve as open, by a request sent
	 * after the last refusal because it was closed: such a refusal is said
	 * until the next.
	 */
	openReads = $state(0);
	/** When, by the page's clock, the last refusal because the Delve was closed arrived. */
	#closedRefusalAt: Milliseconds | undefined;
	#keys = 0;
	#restored = false;
	#reading: Promise<void> | undefined;
	#overallSaveTimer: ReturnType<typeof setTimeout> | undefined;
	#overallSavePaused = false;

	constructor(id: ReportId, client: ApiClient) {
		this.id = id;
		this.#client = client;
	}

	/** Reads the saved draft; a read already under way is the one waited for. */
	async load(): Promise<void> {
		this.#reading ??= this.#read().finally(() => (this.#reading = undefined));
		await this.#reading;
	}

	async #read(): Promise<void> {
		this.loading = true;
		const read = await this.#client.draftComments(this.id);
		this.loading = false;
		if (!read.ok) {
			this.problem = describeApiError(read.error);
			return;
		}
		this.problem = '';
		this.saved = read.value.comments;
		if (!this.#restored) {
			this.#restored = true;
			for (const { key, sequence, content } of read.value.writing ?? []) {
				if (content === null || this.writing.some((w) => w.editor === key)) continue;
				const { version, anchor, body, editing, fileInDiff } = content;
				const comment = this.saved.find((c) => c.id === editing?.id);
				const w = new Writing(++this.#keys, { version, anchor }, comment);
				w.editor = key;
				w.sequence = sequence;
				w.fileInDiff = fileInDiff;
				w.body = body;
				w.backedUp = body;
				if (comment && comment.edits !== editing?.edits) w.changedElsewhere = true;
				this.writing = [...this.writing, w];
			}
		}
		if (this.overall === undefined || read.value.overall.edits > this.overall.edits) {
			if (!this.overallUnsaved && !this.overallWriting.changedElsewhere) this.discardOverall();
			this.overall = read.value.overall;
		}
		this.resolutions = read.value.resolutions;
		this.now = read.value.now;
	}

	/** What is on one version of one file, saved and being written. */
	on(version: RevisionNumber, path: EscapedPath): CommentsHere {
		const there = ({ version: on, anchor }: CommentPlace): boolean =>
			on === version && anchor.path === path;
		return {
			// A reply is drawn with its thread, not among the lines.
			saved: (this.saved ?? []).filter((c) => c.replyTo === null && there(c)),
			// One begun under a row of Declarations changed is written there, not among the lines,
			// while the panel draws it; folded or put away, the lines draw it, so it is never lost.
			writing: this.writing.filter(
				(w) =>
					w.editing === undefined && !(w.openedIn === 'panel' && w.inPanel > 0) && there(w.place)
			)
		};
	}

	/** The questions being written under lines of a file of a version. */
	asksOn(version: RevisionNumber, path: EscapedPath): readonly AskDraft[] {
		return this.asks.filter(
			(ask) => ask.place.version === version && ask.place.anchor.path === path
		);
	}

	/**
	 * Opens the Ask box under lines: the one there already, else one being
	 * written on a version no longer shown, which moves here with its words,
	 * else a new one.
	 */
	startAsk(place: CommentPlace): AskDraft {
		const there = this.asks.find((ask) => samePlace(ask.place, place));
		if (there !== undefined) return there;
		const waiting = this.asks.find((ask) => ask.place.version !== place.version);
		if (waiting !== undefined) {
			waiting.place = place;
			this.asks = [...this.asks];
			return waiting;
		}
		const made = new AskDraft((this.#keys += 1), place);
		this.asks = [...this.asks, made];
		return made;
	}

	/** Puts a question away: asked, or discarded. */
	dropAsk(ask: AskDraft): void {
		this.asks = this.asks.filter((a) => a !== ask);
	}

	/** The new comments whose lines are in another version than the page shows: they wait for new lines. */
	waitingForLines(shown: RevisionNumber): readonly Writing[] {
		return this.writing.filter((w) => w.editing === undefined && w.place.version !== shown);
	}

	/**
	 * Starts a comment on lines of the version shown. If one is being written
	 * there already, that one takes the keyboard. If a new comment still waits
	 * for lines, because the version it was written on is no longer shown, it
	 * moves here with its words, the oldest first: that is how the reviewer
	 * keeps what they typed across an update. Begun under a row of
	 * Declarations changed, `panelRow` names the row, where its box is drawn.
	 */
	start(place: CommentPlace, fileInDiff = true, panelRow?: string): Writing {
		const there = this.writing.find((w) => w.editing === undefined && samePlace(w.place, place));
		const waiting = this.waitingForLines(place.version)[0];
		const writing = there ?? waiting ?? new Writing((this.#keys += 1), place);
		if (there === undefined) writing.fileInDiff = fileInDiff;
		if (there === undefined && waiting !== undefined) {
			waiting.place = place;
			waiting.problem = undefined;
			waiting.behindOn = undefined;
			this.typeComment(waiting, waiting.body);
		}
		writing.openedIn = panelRow === undefined ? 'lines' : 'panel';
		writing.panelRow = panelRow;
		if (!this.writing.includes(writing)) this.writing = [...this.writing, writing];
		writing.focusAsked += 1;
		return writing;
	}

	/**
	 * Starts changing a saved comment's words, in a box that starts with them, or
	 * goes back to the box already open for it, where Edit was pressed: among
	 * the lines, in the list, or under a row of Declarations changed, `panelRow`.
	 */
	edit(comment: DraftCommentView, from: 'lines' | 'list' | 'panel', panelRow?: string): Writing {
		const there = this.changing(comment);
		const writing =
			there ??
			new Writing((this.#keys += 1), { version: comment.version, anchor: comment.anchor }, comment);
		writing.fileInDiff = comment.fileInDiff;
		if (there === undefined) this.writing = [...this.writing, writing];
		writing.openedIn = from;
		writing.panelRow = from === 'panel' ? panelRow : undefined;
		writing.focusAsked += 1;
		return writing;
	}

	/** The box open on a saved comment's words, if there is one. */
	changing(comment: DraftCommentView): Writing | undefined {
		return this.writing.find((w) => w.editing?.id === comment.id);
	}

	/**
	 * Deletes a saved comment, from a page that shows the Delve's current
	 * version. One the daemon no longer has is gone already, which is what was
	 * asked. Otherwise it stays, with why.
	 */
	async remove(comment: DraftCommentView, shown: RevisionNumber): Promise<NotDeleted | undefined> {
		const deleted = await this.#client.deleteDraftComment(this.id, comment.id, {
			version: shown,
			edits: comment.edits
		});
		if (
			!deleted.ok &&
			!(deleted.error.kind === 'refused' && deleted.error.reason === 'CommentNotFound')
		) {
			// Changed elsewhere since this page read it, or finished in a review: show
			// the draft as it is now.
			if (
				deleted.error.kind === 'refused' &&
				(deleted.error.reason === 'CommentChanged' || deleted.error.reason === 'CommentFinished')
			) {
				await this.load();
			}
			return {
				said: this.refused(refusalOf(deleted.error)),
				behind: deleted.error.kind === 'refused' && deleted.error.reason === 'VersionOutOfDate'
			};
		}
		this.saved = (this.saved ?? []).filter((c) => c.id !== comment.id);
		for (const w of this.writing) if (w.editing?.id === comment.id) this.discard(w);
		this.said = comment.kind === 'flag' ? 'Flag cleared.' : 'Comment deleted.';
		return undefined;
	}

	/** The overall review's words as the bar's box shows them: what is typed, else what is saved. */
	get overallText(): string {
		return this.overallWriting.typed ?? this.overall?.body ?? '';
	}

	set overallText(text: string) {
		reviewSync.edited();
		const writing = this.overallWriting;
		if (writing.typed === undefined) writing.base = this.overall;
		writing.typed = text;
		this.#scheduleOverallSave();
	}

	/** Whether words are waiting to be saved, including while a save is in flight. */
	get overallUnsaved(): boolean {
		const { typed, base, saving } = this.overallWriting;
		return (
			saving ||
			(typed !== undefined && storedOverallReview(typed) !== ((base ?? this.overall)?.body ?? ''))
		);
	}

	/** New typing during finishing belongs to the draft that remains when it answers. */
	setOverallSavePaused(paused: boolean): void {
		this.#overallSavePaused = paused;
		this.#scheduleOverallSave();
	}

	#cancelOverallSave(): void {
		clearTimeout(this.#overallSaveTimer);
		this.#overallSaveTimer = undefined;
	}

	/** Save after a pause in typing. A conflict needs an explicit choice before overwriting. */
	#scheduleOverallSave(): void {
		this.#cancelOverallSave();
		const { saving, changedElsewhere } = this.overallWriting;
		if (
			saving ||
			changedElsewhere ||
			!this.overallUnsaved ||
			!isOverallReviewBody(this.overallText)
		)
			return;
		this.#overallSaveTimer = setTimeout(() => {
			this.#overallSaveTimer = undefined;
			void this.saveOverall();
		}, 600);
	}

	/** How many saved comments the draft holds, flags apart. */
	get commentCount(): number {
		return (this.saved ?? []).filter((c) => c.kind === 'comment').length;
	}

	/** How many saved flags the draft holds. */
	get flagCount(): number {
		return (this.saved ?? []).filter((c) => c.kind === 'flag').length;
	}

	/**
	 * Flags lines of the version shown, at once and with no words. Lines
	 * flagged already keep the flag they have, which is given back. A flag
	 * that is refused says why, for a screen reader and in `problem`'s place.
	 */
	async flag(place: CommentPlace): Promise<DraftCommentView | undefined> {
		const there = (this.saved ?? []).find((c) => c.kind === 'flag' && samePlace(c, place));
		if (there !== undefined) {
			this.said = 'Those lines are flagged already. Clear the flag under them to take it off.';
			return there;
		}
		const saved = await this.#client.addDraftComment(this.id, {
			...place,
			kind: 'flag',
			body: ''
		});
		if (!saved.ok) {
			this.said = `The lines were not flagged. ${describeApiError(saved.error)}`;
			return undefined;
		}
		if (!(this.saved ?? []).some((c) => c.id === saved.value.id)) {
			this.saved = [...(this.saved ?? []), saved.value];
		}
		this.said = 'Flagged to look at again.';
		void this.load();
		return saved.value;
	}

	/** Whether there is anything to finish: a saved comment, a saved overall review, or a resolution. */
	get finishable(): boolean {
		return (
			(this.saved ?? []).length > 0 ||
			isWritten(this.overall?.body ?? '') ||
			this.resolutions.length > 0
		);
	}

	/** The draft's saved reply to a thread of an earlier review, if it has one. */
	replyTo(thread: ThreadId): DraftCommentView | undefined {
		return (this.saved ?? []).find((c) => c.replyTo === thread);
	}

	/** What the draft does to a thread: resolves it (true), opens it again (false), or nothing. */
	resolutionOf(thread: ThreadId): boolean | undefined {
		return this.resolutions.find((r) => r.thread === thread)?.resolved;
	}

	/** Whether a reply typed to some thread is not saved yet. */
	get replyUnsaved(): boolean {
		return [...this.replying.values()].some((text) => text.trim() !== '');
	}

	/**
	 * A thread's change (DESIGN 6.5): its lines as they were, against what is
	 * there in version `shown`, or as of finished review `asOf`.
	 */
	threadChange(
		thread: ThreadId,
		shown: RevisionNumber,
		asOf: ReviewNumber | undefined
	): Promise<Result<ThreadChangeView, ApiError>> {
		return this.#client.readThreadChange(this.id, shown, thread, asOf);
	}

	/**
	 * Saves the reply typed to a thread, from a page that shows the current
	 * version. Saved, it is put away; refused, it stays as typed and the
	 * answer says why.
	 */
	async reply(thread: ThreadId, shown: RevisionNumber): Promise<Said | undefined> {
		const body = this.replying.get(thread) ?? '';
		if (!isThreadBody('comment', body)) {
			return new Said(
				reviewerMessage(
					body.trim() === ''
						? 'Write a reply before saving.'
						: `This reply is too long to save: keep it to ${String(MAX_COMMENT_LENGTH)} characters.`
				)
			);
		}
		const saved = await this.#client.changeThread(this.id, {
			action: 'reply',
			version: shown,
			thread,
			body
		});
		if (!saved.ok) return this.refused(refusalOf(saved.error));
		const comment = saved.value.comment;
		if (comment !== null && !(this.saved ?? []).some((c) => c.id === comment.id)) {
			this.saved = [...(this.saved ?? []), comment];
		}
		this.resolutions = saved.value.resolutions;
		this.replying.delete(thread);
		this.said = 'Reply saved.';
		void this.load();
		return undefined;
	}

	/**
	 * Resolves a thread in the draft, opens it again, or takes that back, from
	 * a page that shows the current version; refused, the answer says why.
	 */
	async resolve(
		thread: ThreadId,
		shown: RevisionNumber,
		action: 'resolve' | 'reopen' | 'undo'
	): Promise<Said | undefined> {
		const done = await this.#client.changeThread(this.id, { action, version: shown, thread });
		if (!done.ok) return this.refused(refusalOf(done.error));
		this.resolutions = done.value.resolutions;
		this.said =
			action === 'resolve'
				? 'Resolved in this review.'
				: action === 'reopen'
					? 'Opened again in this review.'
					: 'Left as it was.';
		return undefined;
	}

	/** Puts away what was typed in the overall review: the box shows the saved words again. */
	discardOverall(): void {
		const writing = this.overallWriting;
		if (writing.saving) return;
		this.#cancelOverallSave();
		writing.typed = undefined;
		writing.base = undefined;
		writing.changedElsewhere = false;
		writing.problem = '';
		writing.refusedClosed = false;
	}

	/**
	 * What is said of a refusal where it was tried. One because the Delve was
	 * closed is said until the page next reads the Delve as open by a request
	 * sent after it arrived, and is then no longer true: the reviewer tries
	 * again when they choose.
	 */
	refused(refusal: ChangeRefused): Said {
		switch (refusal.kind) {
			case 'other':
				return new Said(refusal.words);
			case 'closed': {
				this.#closedRefusalAt = pageNow();
				const at = this.openReads;
				return new Said(refusal.words, () => this.openReads === at);
			}
		}
	}

	/**
	 * The page read the Delve as open, by its frame, a refresh or a tick, whose
	 * request was sent at `sentAt` by the page's clock (`pageNow`). A read sent
	 * before the last refusal because the Delve was closed arrived says nothing
	 * of it, since the Delve may have been closed after it was answered, and is
	 * passed over. A later one takes back what was refused so, and words of the
	 * overall review a save was refused for so are saved after the usual pause,
	 * as though just typed. Such a save, refused again, is a newer refusal, so
	 * only a read sent after it tries once more: nothing loops on its own.
	 */
	readOpen(sentAt: Milliseconds): void {
		if (this.#closedRefusalAt !== undefined && sentAt < this.#closedRefusalAt) return;
		this.openReads += 1;
		const writing = this.overallWriting;
		if (!writing.refusedClosed) return;
		writing.refusedClosed = false;
		writing.problem = '';
		this.#scheduleOverallSave();
	}

	/**
	 * Saves what is typed in the overall review, on the saved words it started
	 * from. When those were changed elsewhere since, as in another tab, nothing
	 * is saved: the bar keeps what was typed and shows the words as they are
	 * now, and saving again puts what was typed in their place.
	 */
	async saveOverall(): Promise<boolean> {
		const writing = this.overallWriting;
		const from = writing.base ?? this.overall;
		if (this.#overallSavePaused || writing.saving || from === undefined || !this.overallUnsaved)
			return false;
		this.#cancelOverallSave();
		let body = this.overallText;
		if (!isOverallReviewBody(body)) {
			writing.problem = `This overall review is too long to save: keep it to ${formatCount(MAX_OVERALL_REVIEW_LENGTH)} characters.`;
			return false;
		}
		writing.problem = '';
		writing.refusedClosed = false;
		writing.saving = true;
		const saved = await this.#client.saveOverallReview(this.id, { edits: from.edits, body }, () => {
			body = this.overallText;
			return body;
		});
		let alreadySaved = false;
		if (
			!saved.ok &&
			saved.error.kind === 'refused' &&
			saved.error.reason === 'OverallReviewChanged'
		) {
			await this.#reading;
			await this.load();
			writing.changedElsewhere = this.problem === '' && this.overall !== undefined;
			if (writing.changedElsewhere) {
				writing.base = this.overall;
				alreadySaved = storedOverallReview(this.overallText) === this.overall?.body;
			}
		}
		writing.saving = false;
		if (!saved.ok) {
			if (alreadySaved) {
				this.discardOverall();
				return true;
			}
			const refusal = refusalOf(saved.error);
			writing.problem = refusal.words;
			switch (refusal.kind) {
				case 'closed':
					writing.refusedClosed = true;
					this.#closedRefusalAt = pageNow();
					break;
				case 'other':
					writing.refusedClosed = false;
					break;
			}
			return false;
		}
		if (this.overall === undefined || saved.value.edits >= this.overall.edits) {
			this.overall = saved.value;
		}
		if (writing.typed === body) {
			writing.typed = undefined;
			writing.base = undefined;
		} else {
			writing.base = saved.value;
		}
		writing.changedElsewhere = false;
		this.said = isWritten(saved.value.body) ? 'Overall review saved.' : 'Overall review emptied.';
		this.#scheduleOverallSave();
		return true;
	}

	/**
	 * After this page finished a review, which empties the draft: reads the
	 * draft again, and when what is typed in the overall review started from
	 * the one just finished, as it was when the page sent it, starts it again
	 * from the empty one. Saving it then starts the next review's overall
	 * review, and is not refused as though another tab had changed it.
	 */
	async reviewFinished(finished: EditCount): Promise<void> {
		await this.#reading;
		await this.load();
		const writing = this.overallWriting;
		const now = this.overall;
		if (writing.typed === undefined || writing.saving || now === undefined) return;
		// Only an empty successor of the submitted words can be the draft cleared by Finish.
		if (
			now.body !== '' ||
			now.edits !== finished + 1 ||
			writing.base?.edits !== finished ||
			!isWritten(writing.base.body)
		)
			return;
		writing.base = now;
		writing.changedElsewhere = false;
		writing.problem = '';
	}

	/** Typing never adds a second queued request for this box. A retry reads
	 * the newest text, and an answer to an older save schedules one follow-up. */
	typeComment(w: Writing, body: string): void {
		reviewSync.edited();
		w.body = body;
		w.backupProblem = '';
		clearTimeout(w.backupTimer);
		if (w.backup || w.saving || body.length > MAX_COMMENT_LENGTH) return;
		w.backupTimer = setTimeout(() => {
			void this.#backup(w);
		}, 750);
	}

	async #backup(w: Writing): Promise<void> {
		if (w.backup || w.saving || !this.writing.includes(w)) return;
		const controller = new AbortController();
		w.backup = controller;
		const key = w.editor;
		// Clearing retires the editor permanently, even if its reply goes missing.
		// Finish that clear before backing up any new words under a fresh key.
		let clearing = false;
		const saved = await this.#client.saveWriting(
			this.id,
			() => {
				clearing ||= !w.worthKeeping;
				return {
					key,
					sequence: ++w.sequence,
					content: !clearing
						? {
								...w.place,
								body: w.body,
								fileInDiff: w.fileInDiff,
								editing: w.editing ? { id: w.editing.id, edits: w.editing.edits } : null
							}
						: null
				};
			},
			controller.signal
		);
		if (controller.signal.aborted) return;
		w.backup = undefined;
		if (!saved.ok) {
			w.backupProblem = describeApiError(saved.error);
			return;
		}
		const content = saved.value.content;
		if (content === null) {
			w.editor = actionId();
			w.sequence = 0;
		}
		w.backedUp = content?.body;
		if (
			(content === null && w.worthKeeping) ||
			(content !== null && (content.body !== w.body || !samePlace(w.place, content)))
		)
			this.typeComment(w, w.body);
	}

	#stopBackup(w: Writing): void {
		clearTimeout(w.backupTimer);
		w.backup?.abort();
		w.backup = undefined;
	}

	/** Retire even a save whose answer has not arrived. */
	discard(writing: Writing): void {
		if (writing.saving) return;
		this.#stopBackup(writing);
		this.writing = this.writing.filter((w) => w !== writing);
		if (writing.sequence > 0) {
			const request = { key: writing.editor, sequence: writing.sequence + 1, content: null };
			void this.#client
				.saveWriting(this.id, () => request, new AbortController().signal)
				.then((result) => {
					if (!result.ok) this.problem = describeApiError(result.error);
				});
		}
	}

	/**
	 * Saves a new comment on the version the page shows, or a saved comment's
	 * new words from a page that shows the current version. One that is refused
	 * stays as it was typed, with why; when the Delve has moved on, it says so
	 * and waits for the page to show the new version.
	 */
	async save(writing: Writing, shown: RevisionNumber): Promise<SaveOutcome> {
		const editing = writing.editing;
		if (writing.saving || (editing === undefined && writing.place.version !== shown)) {
			return { kind: 'not-saved' };
		}
		if (!isThreadBody(editing?.kind ?? 'comment', writing.body)) {
			writing.problem = new Said(
				reviewerMessage(
					writing.body.trim() === ''
						? 'Write a comment before saving.'
						: `This comment is too long to save: keep it to ${String(MAX_COMMENT_LENGTH)} characters.`
				)
			);
			return { kind: 'not-saved' };
		}
		writing.problem = undefined;
		this.#stopBackup(writing);
		writing.saving = true;
		const editor = writing.sequence > 0 ? { writing: writing.editor } : {};
		const saved =
			editing === undefined
				? await this.#client.addDraftComment(this.id, {
						...writing.place,
						...editor,
						kind: 'comment',
						body: writing.body
					})
				: await this.#client.editDraftComment(this.id, editing.id, {
						version: shown,
						edits: editing.edits,
						...editor,
						body: writing.body
					});
		if (!saved.ok && saved.error.kind === 'refused' && saved.error.reason === 'CommentChanged') {
			// Its words were changed elsewhere, as in another tab. The box keeps what was
			// typed here and shows the words as they are now; saving again replaces them.
			await this.load();
			const now = this.saved?.find((c) => c.id === editing?.id);
			if (now !== undefined) {
				writing.editing = now;
				writing.changedElsewhere = true;
			}
		}
		writing.saving = false;
		if (!saved.ok) {
			writing.problem = this.refused(refusalOf(saved.error));
			writing.behindOn =
				saved.error.kind === 'refused' && saved.error.reason === 'VersionOutOfDate'
					? shown
					: undefined;
			return { kind: 'not-saved' };
		}
		this.saved =
			editing === undefined
				? [...(this.saved ?? []).filter((c) => c.id !== saved.value.id), saved.value]
				: (this.saved ?? []).map((c) => (c.id === editing.id ? saved.value : c));
		writing.sequence = 0; // The submission retired the editor atomically.
		this.discard(writing);
		this.said =
			editing === undefined
				? 'Comment saved.'
				: editing.kind === 'flag'
					? 'Flag’s words saved.'
					: 'Comment changed.';
		// Read again for the daemon's time, and for what another tab saved meanwhile.
		void this.load();
		return { kind: 'saved', comment: saved.value };
	}
}
