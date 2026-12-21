/**
 * What reading a file with its pack found (DESIGN 8.7), kept on disk by the
 * file's blob, in the data folder apart from the stores (DESIGN 9.1): one
 * blob's tags serve every store, Delve, version and side that holds it, and
 * are found once.
 *
 * Each is a file of its own, `code/<pack>/<aa>/<blob>.json`, where `<pack>`
 * names the pack's grammar and a hash of all that decides what reading finds
 * (`packKey`): its query and rules, the grammar's and the runtime's
 * WebAssembly, and the form of what the worker sends (`TAGS_FORMAT`), so tags
 * found by an earlier pack, grammar, runtime or worker are never read as the
 * current one's; and `<aa>` is the blob id's first two characters. The
 * WebAssembly's hashes are worked out again whenever its files change, and
 * tags are kept only when the worker says it read them with the WebAssembly
 * they are keyed by, so a build replaced under a running daemon keys apart
 * too; while a file of it cannot be read, nothing is kept or taken. A file is
 * written whole, by renaming, so it is never read half written; one that
 * cannot be read is read again from its blob.
 *
 * A blob that took the worker longer than the time limit is kept as such, so
 * it does not end the worker again every time it is asked for. One that went
 * wrong while it was parsed is remembered only while this runs, since what
 * went wrong may have been the worker's; one the worker was not there for, or
 * could not load the grammar for, is not remembered at all.
 *
 * `size` is what they take, shown on the Storage page beside the database's.
 * `dropUnheld`, run after a store is collected, removes the files of blobs no
 * store holds any more, and the folders of packs that are no longer the
 * current ones.
 */
import { hasTreeColours } from './tree-colours.ts';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { GRAMMARS, grammarOf } from '#lib/core/code/grammars.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { PackedColours } from '../highlight/packed-colours.ts';
import type { Language } from '#lib/core/highlight/language.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { TagsMessageSchema, type TagsMessage } from './code-messages.ts';
import { z } from 'zod';
import { CODE_WORKER, tagsFromMessage, type CodeFailure, type ReadCode } from './code-reader.ts';
import { bytesHash, grammarFilesFor, wasmIdentity, type GrammarFiles } from './grammar-files.ts';
import { PACKS, type Pack } from './packs/packs.ts';

/** The folder of the data folder that holds what was found. */
export const CODE_FOLDER = 'code';

/**
 * The form of what the worker sends and what is kept: raise it whenever
 * `tags-of.ts` or `TagsMessage` changes what a file yields.
 */
export const TAGS_FORMAT = 4;

/** A pack's folder name, and the WebAssembly it is of (`wasmIdentity`). */
interface PackIdentity {
	readonly key: string;
	readonly wasm: string;
}

/**
 * A pack's identity: its folder's name, made of its grammar and a hash of its
 * query, its rules' version, `TAGS_FORMAT`, and the bytes of the grammar's and
 * the runtime's WebAssembly the worker loads (`files`), so a grammar or
 * runtime updated, built again or moved to another version keys apart; with
 * the WebAssembly's identity, to compare with what the worker loaded.
 * Undefined while a file of it cannot be read.
 */
export async function packIdentity(
	pack: Pack,
	files: GrammarFiles
): Promise<PackIdentity | undefined> {
	const grammar = GRAMMARS.find((g) => g.name === pack.grammar);
	if (grammar === undefined) return undefined;
	const runtime = await readFile(files.runtime).catch(() => undefined);
	const bytes = await readFile(files.grammar(grammar)).catch(() => undefined);
	if (runtime === undefined || bytes === undefined) return undefined;
	const wasm = wasmIdentity(bytesHash(runtime), bytesHash(bytes));
	const hash = createHash('sha256').update(
		`${String(TAGS_FORMAT)}\n${String(pack.rules)}\n${pack.tags}\n${wasm}`
	);
	return { key: `${pack.grammar}-${hash.digest('hex').slice(0, 12)}`, wasm };
}

/** A pack's folder name (`packIdentity`). */
export async function packKey(pack: Pack, files: GrammarFiles): Promise<string | undefined> {
	return (await packIdentity(pack, files))?.key;
}

/** What is kept of a blob: its tags, or that the worker could not read it, and why. */
const KeptSchema = z.union([TagsMessageSchema, z.strictObject({ unreadable: z.string() })]);

/** The lines of a side to read, or undefined when it is not to be read: too large, or not text. */
export type LinesToRead<E> = () => Promise<Result<readonly LineText[] | undefined, E>>;

export type ShareColours = (
	blob: BlobId,
	language: Language,
	colours: Promise<PackedColours | undefined>
) => void;

export class KeptCode {
	readonly #folder: string;
	readonly #read: ReadCode;
	readonly #log: (line: string) => void;
	/** What is being read now, by its file, so a blob asked for twice at once is read once. */
	readonly #reading = new Map<string, Promise<Result<CodeTags | undefined, unknown>>>();
	/** Counts writes, for a temporary file's name. */
	#writes = 0;

	/**
	 * Each pack's identity, with what its WebAssembly files were when it was
	 * worked out, so it is worked out again when they change.
	 */
	readonly #identities = new Map<
		Pack,
		{ readonly files: string; readonly identity: Promise<PackIdentity | undefined> }
	>();
	readonly #files: GrammarFiles;
	/** Blobs that went wrong while they were parsed, by file, while this runs. */
	readonly #failed = new Map<string, string>();

	constructor(
		dataDirectory: AbsolutePath,
		read: ReadCode,
		log: (line: string) => void,
		/** The WebAssembly the worker loads: by default, that of the worker the daemon runs. */
		files: GrammarFiles = grammarFilesFor(CODE_WORKER.href)
	) {
		this.#folder = join(dataDirectory, CODE_FOLDER);
		this.#read = read;
		this.#log = log;
		this.#files = files;
	}

	/** A pack's identity, worked out again only when its files changed; undefined while one cannot be read. */
	async #identityOf(pack: Pack): Promise<PackIdentity | undefined> {
		const grammar = GRAMMARS.find((g) => g.name === pack.grammar);
		const paths = [
			this.#files.runtime,
			...(grammar === undefined ? [] : [this.#files.grammar(grammar)])
		];
		const stats = await Promise.all(paths.map((path) => stat(path).catch(() => undefined)));
		if (stats.some((each) => each === undefined)) return undefined;
		const files = stats
			.map((each) => `${String(each?.ino)}:${String(each?.size)}:${String(each?.mtimeMs)}`)
			.join(' ');
		const known = this.#identities.get(pack);
		if (known?.files === files) return known.identity;
		const identity = packIdentity(pack, this.#files);
		this.#identities.set(pack, { files, identity });
		// Only one worked out from files that could be read is kept.
		void identity.then((found) => {
			if (found === undefined && this.#identities.get(pack)?.identity === identity) {
				this.#identities.delete(pack);
			}
		});
		return identity;
	}

	#fileOf(identity: PackIdentity, blob: BlobId): string {
		return join(this.#folder, identity.key, blob.slice(0, 2), `${blob}.json`);
	}

	/**
	 * The tags of a blob in `language`, from what was kept or read now from
	 * `lines` and kept; undefined when the language has no pack, or `lines`
	 * gives none; a failure the worker gave it, kept, when it could not read it.
	 */
	async tagsOf<E>(
		blob: BlobId,
		language: Language,
		lines: LinesToRead<E>,
		share?: ShareColours
	): Promise<Result<CodeTags | undefined, E | CodeFailure>> {
		const grammar = grammarOf(language);
		const pack = grammar === undefined ? undefined : PACKS.get(grammar.name);
		if (pack === undefined) return ok(undefined);
		const identity = await this.#identityOf(pack);
		// Its WebAssembly cannot be read now: read without keeping, as the worker may still have it.
		if (identity === undefined) return this.#readNow(undefined, language, lines, blob, share);
		const file = this.#fileOf(identity, blob);
		const failed = this.#failed.get(file);
		if (failed !== undefined) return err({ kind: 'failed', why: failed });
		const kept = await this.#readKept(file);
		if (kept !== undefined) return kept;
		const known = this.#reading.get(file);
		// Read once however often it is asked for at the same time.
		if (known !== undefined) {
			const again = await known;
			if (again.ok) return ok(again.value);
			// A failure it remembered is the same failure for this one.
			const failedSince = this.#failed.get(file);
			if (failedSince !== undefined) return err({ kind: 'failed', why: failedSince });
			const keptSince = await this.#readKept(file);
			if (keptSince !== undefined) return keptSince;
		}
		const reading = this.#readNow({ file, wasm: identity.wasm }, language, lines, blob, share);
		this.#reading.set(file, reading);
		try {
			return await reading;
		} finally {
			this.#reading.delete(file);
		}
	}

	async #readKept(file: string): Promise<Result<CodeTags, CodeFailure> | undefined> {
		const text = await readFile(file, 'utf8').catch(() => undefined);
		if (text === undefined) return undefined;
		let json: unknown;
		try {
			json = JSON.parse(text);
		} catch {
			return undefined;
		}
		const kept = KeptSchema.safeParse(json);
		if (!kept.success) return undefined;
		if ('unreadable' in kept.data) return err({ kind: 'failed', why: kept.data.unreadable });
		const tags = tagsFromMessage(kept.data);
		return tags.ok ? ok(tags.value) : undefined;
	}

	/** Reads a blob now, and keeps what it found in `keep.file` when it was read with `keep.wasm`. */
	async #readNow<E>(
		keep: { readonly file: string; readonly wasm: string } | undefined,
		language: Language,
		lines: LinesToRead<E>,
		blob: BlobId,
		share?: ShareColours
	): Promise<Result<CodeTags | undefined, E | CodeFailure>> {
		const read = await lines();
		if (!read.ok) return read;
		if (read.value === undefined) return ok(undefined);
		// Only a declaration scan needs colours. Repository indexing stays tags-only.
		const both = hasTreeColours(language) && share !== undefined;
		const pending = this.#read(read.value, language, both ? 'both' : 'tags');
		if (both)
			share(
				blob,
				language,
				pending.then((result) => (result.ok ? result.value?.colours : undefined))
			);
		let parsed = await pending;
		// Colouring shares the worker deadline. Only a tags-only timeout can
		// establish that the blob itself is too expensive to index.
		if (both && !parsed.ok && parsed.error.kind === 'failed' && parsed.error.tooLong === true) {
			parsed = await this.#read(read.value, language, 'tags');
		}
		if (!parsed.ok) {
			const { error } = parsed;
			// The file's own failure is remembered; one that has nothing to do with it is not.
			if (keep !== undefined && error.kind === 'failed') {
				if (error.tooLong === true) await this.#keep(keep.file, { unreadable: error.why });
				else this.#failed.set(keep.file, error.why);
			}
			return parsed;
		}
		const tags = parsed.value?.tags;
		if (tags === undefined) return ok(undefined);
		// Read with other WebAssembly than it is keyed by, as by a worker started before a rebuild.
		if (keep !== undefined && parsed.value?.wasm === keep.wasm) {
			await this.#keep(keep.file, messageOf(tags));
		}
		return ok(tags);
	}

	async #keep(file: string, message: z.input<typeof KeptSchema>): Promise<void> {
		this.#writes += 1;
		const temporary = `${file}.${String(process.pid)}-${String(this.#writes)}.partial`;
		try {
			await mkdir(join(file, '..'), { recursive: true });
			await writeFile(temporary, JSON.stringify(message));
			await rename(temporary, file);
		} catch (error) {
			await rm(temporary, { force: true });
			this.#log(`diff delver could not keep what it read of a file: ${String(error)}`);
		}
	}

	/** What everything kept takes on disk. */
	async size(): Promise<ByteSize> {
		let total = 0;
		const walk = async (folder: string): Promise<void> => {
			const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
			for (const entry of entries) {
				const path = join(folder, entry.name);
				if (entry.isDirectory()) await walk(path);
				else total += (await stat(path).catch(() => undefined))?.size ?? 0;
			}
		};
		await walk(this.#folder);
		const size = parseByteSize(total);
		if (!size.ok) throw new Error('Files add up to no size');
		return size.value;
	}

	/**
	 * Removes what was kept of blobs that `held` says no store holds, and the
	 * folders of packs that are not the current ones, once every current one
	 * is known. Returns how many blobs' files it removed.
	 */
	async dropUnheld<E>(
		held: (blobs: readonly BlobId[]) => Promise<Result<ReadonlySet<BlobId>, E>>
	): Promise<Result<number, E>> {
		const identities = await Promise.all([...PACKS.values()].map((pack) => this.#identityOf(pack)));
		// While a pack's WebAssembly cannot be read, which folder is current is not known.
		const sure = identities.every((identity) => identity !== undefined);
		const current = new Set(identities.map((identity) => identity?.key));
		const packs = await readdir(this.#folder, { withFileTypes: true }).catch(() => []);
		const kept = new Map<BlobId, string[]>();
		for (const entry of packs) {
			const folder = join(this.#folder, entry.name);
			if (!entry.isDirectory() || !current.has(entry.name)) {
				if (sure) await rm(folder, { recursive: true, force: true });
				continue;
			}
			for (const prefix of await readdir(folder).catch(() => [])) {
				for (const name of await readdir(join(folder, prefix)).catch(() => [])) {
					const blob = parseBlobId(name.replace(/\.json$/, ''));
					const path = join(folder, prefix, name);
					if (!blob.ok || !name.endsWith('.json')) {
						// Left behind by a write that never finished.
						if (name.endsWith('.partial')) await rm(path, { force: true });
						continue;
					}
					kept.set(blob.value, [...(kept.get(blob.value) ?? []), path]);
				}
			}
		}
		if (kept.size === 0) return ok(0);
		const holding = await held([...kept.keys()]);
		if (!holding.ok) return err(holding.error);
		let dropped = 0;
		for (const [blob, files] of kept) {
			if (holding.value.has(blob)) continue;
			for (const file of files) await rm(file, { force: true });
			dropped += 1;
		}
		return ok(dropped);
	}
}

/** The plain data that tags are kept as, as the worker sent them. */
function messageOf(tags: CodeTags): TagsMessage {
	return {
		definitions: tags.definitions.map((d) => ({
			kind: d.kind,
			name: d.name,
			...(d.parent === undefined ? {} : { parent: d.parent }),
			local: d.local,
			first: d.first,
			last: d.last,
			...(d.scope === undefined ? {} : { scope: { first: d.scope.first, last: d.scope.last } }),
			...(d.value === undefined
				? {}
				: {
						value: {
							from: { line: d.value.from.line, column: d.value.from.column },
							to: { line: d.value.to.line, column: d.value.to.column }
						}
					}),
			header: d.header,
			headerAt: d.headerAt.map((at) => ({ line: at.line, column: at.column })),
			headerLead: d.headerLead,
			text: d.text,
			shape: d.shape
		})),
		references: tags.references.map((r) => ({ name: r.name, line: r.line, column: r.column })),
		imports: tags.imports.map(({ name, member }) => ({ name, member })),
		...(tags.package === undefined ? {} : { package: tags.package })
	};
}
