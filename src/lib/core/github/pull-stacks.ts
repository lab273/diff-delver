/** Review dependencies first, keeping a stack at its most recently active member. */
export interface StackPull {
	readonly repository: string;
	readonly number: number;
	readonly base: string;
	readonly head: string | null;
}

interface Place<T> {
	readonly root: T;
	readonly position: number;
	readonly total: number;
	readonly parent: number | undefined;
}

export function inReviewOrder<T>(items: readonly T[], pullOf: (item: T) => StackPull | undefined) {
	const heads = new Map<string, T | null>();
	const pulls = new Map<T, StackPull>();
	const key = (pull: StackPull, branch: string) =>
		JSON.stringify([pull.repository.toLowerCase(), branch]);
	for (const item of items) {
		const pull = pullOf(item);
		if (!pull) continue;
		pulls.set(item, pull);
		if (pull.head === null) continue;
		const name = key(pull, pull.head);
		// Never guess between two PRs opened from the same branch.
		heads.set(name, heads.has(name) ? null : item);
	}
	const children = new Map<T, T[]>();
	const parents = new Map<T, number>();
	for (const [item, pull] of pulls) {
		const parent = heads.get(key(pull, pull.base));
		if (parent === null || parent === undefined) continue;
		const base = pulls.get(parent);
		if (!base) continue;
		parents.set(item, base.number);
		const group = children.get(parent) ?? [];
		group.push(item);
		children.set(parent, group);
	}
	type Row = { diff: T; stack?: Place<T> };
	const groups = new Map<T, Row[]>();
	for (const root of children.keys()) {
		// Cycles have no root. Their members keep their ordinary list positions.
		if (parents.has(root)) continue;
		const ordered = [root];
		const ready: T[] = [];
		for (const item of ordered) {
			const added = children.get(item);
			if (added) {
				ready.push(...added);
				// Among PRs ready to review, the lowest GitHub number was opened first.
				ready.sort((a, b) => (pulls.get(b)?.number ?? 0) - (pulls.get(a)?.number ?? 0));
			}
			const next = ready.pop();
			if (next !== undefined) ordered.push(next);
		}
		const rows = ordered.map((diff, i) => ({
			diff,
			stack: { root, position: i + 1, total: ordered.length, parent: parents.get(diff) }
		}));
		for (const item of ordered) groups.set(item, rows);
	}
	const result: Row[] = [];
	const seen = new Set<Row[]>();
	for (const diff of items) {
		const group = groups.get(diff);
		if (!group) result.push({ diff });
		else if (!seen.has(group)) {
			seen.add(group);
			result.push(...group);
		}
	}
	return result;
}
