/**
 * What each Delve takes on disk in a store, and what deleting it frees
 * (DESIGN 9.1), pure. The objects of a store each belong to the Delves that
 * reach them, through their snapshots or, for a pull request, its kept
 * downloads. A Delve's own figure is the size of the objects it alone
 * reaches, which deleting it frees once the store is collected; its shared
 * figure is the size of those another Delve of the store reaches too, which
 * stay. An object no Delve reaches belongs to none: it is waiting to be
 * collected. Each object counts once per Delve however many of its snapshots
 * reach it.
 *
 * git lists the objects each Delve's snapshots reach, one Delve at a time,
 * and then gives the size on disk of each object any of them reaches
 * (`DelveReach`), so the work is about what each Delve reaches, never the
 * store's whole reach once per Delve.
 *
 * The sizes are git's own on disk, which depend on how the objects were
 * compressed against each other: an object stored as a delta against another
 * counts the delta's size, though deleting that other would leave it to be
 * stored whole. So the figures are estimates, said with "about"
 * (`disk-words.ts`).
 */
import { parseByteSize, type ByteSize } from '../byte-size.tiny.ts';
import type { ObjectId } from '../object-id.tiny.ts';

/** What one Delve takes on disk in a store. */
export interface DelveDiskUsage {
	/** What deleting it frees: what it alone reaches. */
	readonly own: ByteSize;
	/** What it reaches that another Delve of the store reaches too. */
	readonly shared: ByteSize;
}

function bytes(value: number): ByteSize {
	const parsed = parseByteSize(value);
	if (!parsed.ok) throw new Error(`Not a size in bytes: ${String(value)}`);
	return parsed.value;
}

/** No space at all. */
export const NO_DISK_USAGE: DelveDiskUsage = { own: bytes(0), shared: bytes(0) };

/**
 * Which Delves of a store reach each object, and, once each object's size
 * is counted, each Delve's figures. Objects reached by the same Delves share
 * one group, so it keeps one number per object reached however many Delves
 * reach it, and a store whose snapshots reach hundreds of thousands of
 * objects is held once, not once per Delve.
 */
export class DelveReach<Delve> {
	readonly #delves: readonly Delve[];
	readonly #indexOf: ReadonlyMap<Delve, number>;
	/** Each group's Delves, by index; group 0 is none. */
	readonly #groups: (readonly number[])[] = [[]];
	/** The group a group becomes when one more Delve reaches its objects, by `group:delve`. */
	readonly #joined = new Map<string, number>();
	/** What the objects of each group counted add up to. */
	readonly #counted: number[] = [0];
	/** Each object reached and not counted yet, with its group. */
	readonly #groupOf = new Map<ObjectId, number>();

	/** Every Delve of the store, so one that reaches nothing takes nothing. */
	constructor(delves: Iterable<Delve>) {
		this.#delves = [...new Set(delves)];
		this.#indexOf = new Map(this.#delves.map((delve, index) => [delve, index]));
	}

	/** Notes that `delve` reaches `object`; more than once counts once. */
	reaches(delve: Delve, object: ObjectId): void {
		const index = this.#indexOf.get(delve);
		if (index === undefined) throw new Error('Not a Delve of this store');
		const before = this.#groupOf.get(object) ?? 0;
		const after = this.#join(before, index);
		if (after !== before) this.#groupOf.set(object, after);
	}

	#join(group: number, delve: number): number {
		const members = this.#groups[group] ?? [];
		if (members.includes(delve)) return group;
		const key = `${String(group)}:${String(delve)}`;
		const known = this.#joined.get(key);
		if (known !== undefined) return known;
		const joined = this.#groups.length;
		this.#groups.push([...members, delve]);
		this.#counted.push(0);
		this.#joined.set(key, joined);
		return joined;
	}

	/** Every object some Delve reaches and not counted yet, each once. */
	objects(): IterableIterator<ObjectId> {
		return this.#groupOf.keys();
	}

	/**
	 * Counts an object's size on disk for the Delves that reach it: as its own
	 * for the one Delve that alone does, as shared for each of several. An
	 * object counts once, however often it is given, and one no Delve reaches
	 * counts nothing.
	 */
	count(object: ObjectId, size: ByteSize): void {
		const group = this.#groupOf.get(object);
		if (group === undefined) return;
		this.#groupOf.delete(object);
		this.#counted[group] = (this.#counted[group] ?? 0) + size;
	}

	/**
	 * Each Delve's figures from what was counted; an object never counted, as
	 * one missing from the store, counts nothing.
	 */
	figures(): ReadonlyMap<Delve, DelveDiskUsage> {
		const own = this.#delves.map(() => 0);
		const shared = this.#delves.map(() => 0);
		this.#groups.forEach((members, group) => {
			const size = this.#counted[group] ?? 0;
			const [only] = members;
			if (members.length === 1 && only !== undefined) own[only] = (own[only] ?? 0) + size;
			else for (const member of members) shared[member] = (shared[member] ?? 0) + size;
		});
		return new Map(
			this.#delves.map((delve, index) => [
				delve,
				{ own: bytes(own[index] ?? 0), shared: bytes(shared[index] ?? 0) }
			])
		);
	}
}

/** A Delve's figures over every store it is in, added up. */
export function totalDiskUsage(parts: readonly DelveDiskUsage[]): DelveDiskUsage {
	return parts.reduce(
		(total, part) => ({
			own: bytes(total.own + part.own),
			shared: bytes(total.shared + part.shared)
		}),
		NO_DISK_USAGE
	);
}
