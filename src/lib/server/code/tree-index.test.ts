/**
 * The index of a tree's definitions (`tree-index.ts`), on real snapshots read
 * by the real code worker: a tree asked for twice at once is built once, and
 * finds the files that define a name and those that use one; a
 * tree dropped from those kept while it is built stops, and what it read is
 * let go once it has, names and all; and closing stops a build part way.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Snapshot } from '../store/index.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { take, value } from '../../../../tests/support/git-source-helpers.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import type { GitRepo } from '../../../../tests/support/git-repo.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { CodeReader } from './code-reader.ts';
import { sourceGrammarFiles } from './grammar-files.ts';
import { KeptCode } from './kept-code.ts';
import { TreeIndexes } from './tree-index.ts';

const readers: CodeReader[] = [];
afterEach(async () => {
	await Promise.all(readers.splice(0).map((each) => each.close()));
});

/** A repository whose working tree is taken as a snapshot after each `write`. */
async function snapshots(): Promise<{
	repo: GitRepo;
	data: AbsolutePath;
	snapshot: (
		files: Readonly<Record<string, string>>,
		removed?: readonly string[]
	) => Promise<Snapshot>;
}> {
	const repo = await emptyRepo();
	await repo.write('README.md', 'A shop\n');
	await repo.commit('Start');
	const data = await tempDirectory();
	const who = await reviewer();
	return {
		repo,
		data,
		snapshot: async (files, removed = []) => {
			for (const path of removed) await repo.remove(path);
			for (const [path, text] of Object.entries(files)) await repo.write(path, text);
			return value(await take(repo.dir, 'working-tree', who, { dataDirectory: data })).snapshot;
		}
	};
}

/** Kotlin files each defining one class, `Name1.kt` to `NameN.kt`. */
function classes(name: string, count: number): Record<string, string> {
	const files: Record<string, string> = {};
	for (let n = 1; n <= count; n += 1) {
		files[`src/${name}${String(n)}.kt`] = `package shop\n\nclass ${name}${String(n)}\n`;
	}
	return files;
}

/** Tree indexes over `data`, with a gate each file waits at while `held` is, and a count of the files begun. */
function indexes(data: AbsolutePath): {
	trees: TreeIndexes;
	hold: () => void;
	release: () => void;
	begun: () => number;
} {
	const reader = new CodeReader(() => undefined);
	readers.push(reader);
	const kept = new KeptCode(data, reader.read, () => undefined, sourceGrammarFiles());
	let gate: PromiseWithResolvers<undefined> | undefined;
	let begun = 0;
	const trees = new TreeIndexes(kept, () => undefined, {
		beforeFile: () => {
			begun += 1;
			return gate?.promise ?? Promise.resolve(undefined);
		}
	});
	return {
		trees,
		hold: () => {
			gate = Promise.withResolvers<undefined>();
		},
		release: () => {
			gate?.resolve(undefined);
			gate = undefined;
		},
		begun: () => begun
	};
}

describe('the index of a tree’s definitions', () => {
	it('builds a tree asked for twice at once only once', async () => {
		const { data, snapshot } = await snapshots();
		const shot = await snapshot(classes('Item', 3));
		const { trees, begun } = indexes(data);
		const [a, b] = await Promise.all([trees.stateOf(shot, 'new'), trees.stateOf(shot, 'new')]);
		expect(value(a).kind).toBe('building');
		expect(value(b).kind).toBe('building');
		await trees.settled();
		expect(begun()).toBe(3);
		// The three names they define, and the one they use, their package's.
		expect(trees.holding()).toEqual({ trees: 1, blobs: 3, names: 4 });
		const ready = value(await trees.stateOf(shot, 'new'));
		if (ready.kind !== 'ready') throw new Error(`expected ready, got ${ready.kind}`);
		expect(
			ready.index.definitionsOf(value(parseCodeName('Item2'))).map((d) => d.file.path)
		).toEqual(['src/Item2.kt']);
		expect(ready.index.filesUsing(value(parseCodeName('shop'))).map((f) => f.path)).toEqual([
			'src/Item1.kt',
			'src/Item2.kt',
			'src/Item3.kt'
		]);
		expect(ready.index.filesUsing(value(parseCodeName('Item2')))).toEqual([]);
		trees.close();
	});

	it('stops building a tree dropped from those kept, and lets go of what it read', async () => {
		const { data, snapshot } = await snapshots();
		const fillers = classes('Filler', 10);
		const first = await snapshot(fillers);
		const { trees, hold, release, begun } = indexes(data);
		hold();
		expect(value(await trees.stateOf(first, 'new')).kind).toBe('building');
		// Four files are begun at once, and wait.
		await expect.poll(begun).toBe(4);
		const waiting = release;
		// Four more trees, without the fillers and each with a file more, are built meanwhile.
		for (let n = 1; n <= 4; n += 1) {
			const later = await snapshot(
				{ [`src/Own${String(n)}.kt`]: `class Own${String(n)}\n` },
				n === 1 ? Object.keys(fillers) : []
			);
			expect(value(await trees.stateOf(later, 'new')).kind).toBe('building');
		}
		waiting();
		await trees.settled();
		// The first tree read no more than the four it had begun; the others, all of theirs.
		expect(begun()).toBe(4 + 1 + 2 + 3 + 4);
		// What it read is let go, names and all: the four kept hold Own1 to Own4.
		expect(trees.holding()).toEqual({ trees: 4, blobs: 4, names: 4 });
		// Asked for again, it is built again, whole, and the oldest of the others is dropped.
		expect(value(await trees.stateOf(first, 'new')).kind).toBe('building');
		await trees.settled();
		expect(begun()).toBe(14 + 10);
		expect(trees.holding()).toEqual({ trees: 4, blobs: 14, names: 14 + 1 });
		expect(value(await trees.stateOf(first, 'new')).kind).toBe('ready');
		trees.close();
	});

	it('stops a build part way when closed', async () => {
		const { data, snapshot } = await snapshots();
		const shot = await snapshot(classes('Item', 10));
		const { trees, hold, release, begun } = indexes(data);
		hold();
		expect(value(await trees.stateOf(shot, 'new')).kind).toBe('building');
		await expect.poll(begun).toBe(4);
		trees.close();
		release();
		await trees.settled();
		expect(begun()).toBe(4);
		expect(value(await trees.stateOf(shot, 'new')).kind).toBe('building');
	});
});
