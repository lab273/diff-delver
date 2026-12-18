/**
 * The stamps by which a page knows that what it shows is still current, for
 * one connection to the database. A page checks its pinned revision's stamp
 * before it fetches a frame again. The person's settings and writes to other
 * Delves on the same connection leave it as it is; a write by another
 * connection (SQLite's `data_version`, `db/data-version.ts`) changes every
 * stamp, to be safe. Ticks of a slice or a group compare the frame's sorting
 * stamp inside their write transaction; reading a part and searching use a
 * separate stamp of which lines the sections hold, checked in the same read
 * transaction as the rows they read. Editing a section's summary changes the
 * frame's stamp but not that one, so a page keeps the parts it has loaded; a
 * change of which lines the sections hold loads them again.
 */
import { randomUUID } from 'node:crypto';
import type { RevisionId } from '#lib/core/revision-id.tiny.ts';
import type { Report } from '#lib/core/reports/report.ts';

/** Opaque stamps for one connection. Changes from other connections invalidate them. */
export class FrameVersions {
	readonly #instance = randomUUID();
	readonly #edits = new Map<RevisionId, number>();

	/** Review marks and overview edits, in addition to sorting writes. */
	edited(revision: RevisionId): void {
		this.#edits.set(revision, (this.#edits.get(revision) ?? 0) + 1);
	}

	frame(report: Report, revision: RevisionId, sorting: string): string {
		const state = report.state.kind === 'open' ? 'open' : report.state.reason;
		const pull = report.source.kind === 'github' ? (report.source.status ?? '') : '';
		const edits = this.#edits.get(revision) ?? 0;
		return `${sorting}:${String(edits)}:${state}:${pull}:${String(report.lastActivityAt)}`;
	}

	/** A write count with the identity and external changes of this connection. */
	stamp(revision: RevisionId, writes: number, elsewhere: number | undefined): string {
		return elsewhere === undefined
			? randomUUID()
			: `${this.#instance}:${revision}:${String(elsewhere)}:${String(writes)}`;
	}
}
