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
 * current one's; and `<aa>` is the blob id's first two characters. A file is
 * written whole, by renaming, so it is never read half written; one that
 * cannot be read is read again from its blob. A blob the worker could not
 * read, as when reading it went wrong or took longer than the time limit, is
 * kept as such, so it is not tried again, and ends the worker again, every
 * time it is asked for; a blob the worker was not there for is not kept.
 *
 * `size` is what they take, shown on the Storage page beside the database's.
 * `dropUnheld`, run after a store is collected, removes the files of blobs no
 * store holds any more, and the folders of packs that are no longer the
 * current ones.
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { GRAMMARS, grammarOf } from '#lib/core/code/grammars.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { Language } from '#lib/core/highlight/language.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { TagsMessageSchema, type TagsMessage } from './code-messages.ts';
import { z } from 'zod';
import { CODE_WORKER, tagsFromMessage, type CodeFailure, type ReadCode } from './code-reader.ts';
import { grammarFilesFor, type GrammarFiles } from './grammar-files.ts';
import { PACKS, type Pack } from './packs/packs.ts';

/** The folder of the data folder that holds what was found. */
export const CODE_FOLDER = 'code';

/**
 * The form of what the worker sends and what is kept: raise it whenever
 * `tags-of.ts` or `TagsMessage` changes what a file yields.
 */
export const TAGS_FORMAT = 1;

/**
 * The name of a pack's folder: its grammar, and a hash of its query, its
 * rules' version, `TAGS_FORMAT`, and the bytes of the grammar's and the
 * runtime's WebAssembly the worker loads (`files`), so a grammar or runtime
 * updated, built again or moved to another version keys apart.
 */
export async function packKey(pack: Pack, files: GrammarFiles): Promise<string> {
	const grammar = GRAMMARS.find((g) => g.name === pack.grammar);
	const hash = createHash('sha256').update(
		`${String(TAGS_FORMAT)}\n${String(pack.rules)}\n${pack.tags}\n`
	);
	for (const file of [files.runtime, ...(grammar === undefined ? [] : [files.grammar(grammar)])]) {
		// A file not there is one the worker cannot load either: it keys apart from any that is.
		const bytes = await readFile(file).catch(() => undefined);
		hash.update(
			bytes === undefined ? `missing ${file}\n` : createHash('sha256').update(bytes).digest('hex')
		);
	}
	return `${pack.grammar}-${hash.digest('hex').slice(0, 12)}`;
}

/** What is kept of a blob: its tags, or that the worker could not read it, and why. */
const KeptSchema = z.union([TagsMessageSchema, z.strictObject({ unreadable: z.string() })]);

/** The lines of a side to read, or undefined when it is not to be read: too large, or not text. */
export type LinesToRead<E> = () => Promise<Result<readonly LineText[] | undefined, E>>;

export class KeptCode {
	readonly #folder: string;
	readonly #read: ReadCode;
	readonly #log: (line: string) => void;
	/** What is being read now, by its file, so a blob asked for twice at once is read once. */
	readonly #reading = new Map<string, Promise<Result<CodeTags | undefined, unknown>>>();
	/** Counts writes, for a temporary file's name. */
	#writes = 0;

	/** Each pack's folder name, worked out once (`packKey`). */
	readonly #keys = new Map<Pack, Promise<string>>();
	readonly #files: GrammarFiles;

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

	#keyOf(pack: Pack): Promise<string> {
		let key = this.#keys.get(pack);
		if (key === undefined) {
			key = packKey(pack, this.#files);
			this.#keys.set(pack, key);
		}
		return key;
	}

	async #fileOf(pack: Pack, blob: BlobId): Promise<string> {
		return join(this.#folder, await this.#keyOf(pack), blob.slice(0, 2), `${blob}.json`);
	}

	/**
	 * The tags of a blob in `language`, from what was kept or read now from
	 * `lines` and kept; undefined when the language has no pack, or `lines`
	 * gives none; a failure the worker gave it, kept, when it could not read it.
	 */
	async tagsOf<E>(
		blob: BlobId,
		language: Language,
		lines: LinesToRead<E>
	): Promise<Result<CodeTags | undefined, E | CodeFailure>> {
		const grammar = grammarOf(language);
		const pack = grammar === undefined ? undefined : PACKS.get(grammar.name);
		if (pack === undefined) return ok(undefined);
		const file = await this.#fileOf(pack, blob);
		const kept = await this.#readKept(file);
		if (kept !== undefined) return kept;
		const known = this.#reading.get(file);
		// Read once however often it is asked for at the same time.
		if (known !== undefined) {
			const again = await known;
			if (again.ok) return ok(again.value);
			// A failure it kept is the same failure for this one.
			const keptSince = await this.#readKept(file);
			if (keptSince !== undefined) return keptSince;
		}
		const reading = this.#readNow(file, language, lines);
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

	async #readNow<E>(
		file: string,
		language: Language,
		lines: LinesToRead<E>
	): Promise<Result<CodeTags | undefined, E | CodeFailure>> {
		const read = await lines();
		if (!read.ok) return read;
		if (read.value === undefined) return ok(undefined);
		const parsed = await this.#read(read.value, language);
		if (!parsed.ok) {
			// The file's own failure is kept; the worker not being there is not.
			if (parsed.error.kind === 'failed') await this.#keep(file, { unreadable: parsed.error.why });
			return parsed;
		}
		const tags = parsed.value?.tags;
		if (tags === undefined) return ok(undefined);
		await this.#keep(file, messageOf(tags));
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
	 * folders of packs that are not the current ones. Returns how many blobs'
	 * files it removed.
	 */
	async dropUnheld<E>(
		held: (blobs: readonly BlobId[]) => Promise<Result<ReadonlySet<BlobId>, E>>
	): Promise<Result<number, E>> {
		const current = new Set(
			await Promise.all([...PACKS.values()].map((pack) => this.#keyOf(pack)))
		);
		const packs = await readdir(this.#folder, { withFileTypes: true }).catch(() => []);
		const kept = new Map<BlobId, string[]>();
		for (const entry of packs) {
			const folder = join(this.#folder, entry.name);
			if (!entry.isDirectory() || !current.has(entry.name)) {
				await rm(folder, { recursive: true, force: true });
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
			header: d.header,
			text: d.text,
			shape: d.shape
		})),
		references: tags.references.map((r) => ({ name: r.name, line: r.line, column: r.column })),
		imports: [...tags.imports],
		...(tags.package === undefined ? {} : { package: tags.package })
	};
}
