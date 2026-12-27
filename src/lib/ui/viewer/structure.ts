/** Beta outline. A file appearing in two steps has two independent review targets.
 * A section and its separate tests share a root, never a similarly named section. */
import type { StructureView } from '#lib/api/schemas/structure.ts';
import type { PartState } from './part-state.ts';
import type { GroupInfo } from './viewer.svelte.ts';
import { shownPath } from '#lib/core/shown-path.tiny.ts';

export interface Branch {
	key: string;
	name: string;
	kind: 'section' | 'module' | 'package' | 'folder' | 'file';
	children: Branch[];
	parts: PartState[];
}
export function outline(
	groups: readonly GroupInfo[],
	parts: readonly PartState[],
	packages: StructureView['packages']
): Branch[] {
	const byPath = new Map(packages.map((f) => [f.path, f.name]));
	const roots: Branch[] = [];
	const nodes = new Map<string, Branch>();
	const modules = new Set<string>();
	for (const entry of packages) {
		const path = shownPath(entry.path);
		const split = path.indexOf('/src/');
		if (split > 0) modules.add(path.slice(0, split));
	}
	function node(
		parent: Branch | undefined,
		kind: Branch['kind'],
		id: string,
		name: string
	): Branch {
		const key = JSON.stringify([kind, id]);
		const path = (parent?.key ?? '') + key;
		let item = nodes.get(path);
		if (item === undefined) {
			item = { name, kind, key: path, children: [], parts: [] };
			nodes.set(path, item);
			(parent?.children ?? roots).push(item);
		}
		return item;
	}
	for (const group of groups) {
		const g = group.key;
		if (g.kind === 'ignored' || group.count === 0) continue;
		const top = node(
			undefined,
			'section',
			g.kind === 'uncategorised' ? 'unsorted' : 'section:' + g.section,
			group.name
		);
		for (const p of parts.slice(group.first, group.first + group.count)) {
			let branch = top;
			const path = shownPath(p.part.path);
			const name = byPath.get(p.part.path);
			const dirs = path.split('/');
			const file = dirs.pop() ?? path;
			const moduleName = dirs
				.slice(0, 32)
				.map((_, i) => dirs.slice(0, i + 1).join('/'))
				.findLast((prefix) => modules.has(prefix));
			const segments =
				name !== undefined
					? name.split('.')
					: moduleName === undefined
						? dirs
						: dirs.slice(moduleName.split('/').length);
			const push = (kind: Branch['kind'], id: string, title: string): void => {
				branch.parts.push(p);
				branch = node(branch, kind, id, title);
			};
			if (moduleName !== undefined) push('module', moduleName, moduleName);
			for (const segment of segments.slice(0, 32))
				push(name === undefined ? 'folder' : 'package', segment, segment);
			push('file', p.key, file + (p.part.steps > 0 ? ' · ' + (p.part.step ?? 'Other') : ''));
			branch.parts.push(p);
		}
	}
	// Collapse single-child package and folder prefixes without moving the review boundary.
	for (const item of nodes.values()) {
		if (item.kind !== 'package' && item.kind !== 'folder') continue;
		while (item.children.length === 1 && item.children[0]?.kind === item.kind) {
			const child = item.children[0];
			item.name += (item.kind === 'package' ? '.' : '/') + child.name;
			item.children = child.children;
		}
	}
	for (const branch of nodes.values())
		branch.children.sort(
			(a, b) =>
				Number(a.kind === 'file') - Number(b.kind === 'file') ||
				Number(a.kind === 'folder') - Number(b.kind === 'folder')
		);
	return roots;
}

export function totals(node: Branch) {
	let units = 0,
		reviewed = 0,
		added = 0,
		removed = 0,
		tests = 0;
	for (const { part: p } of node.parts) {
		units += p.tally.units;
		reviewed += p.tally.reviewed;
		added += p.added;
		removed += p.removed;
		if (p.tests !== null) tests++;
	}
	return { units, reviewed, added, removed, tests };
}

/** Group evidence by direction. An outside caller is a link, never part of a mark. */
export function connections(scope: Branch, info: StructureView) {
	const files = new Set(scope.parts.map((p) => p.part.path));
	const names = new Map(info.packages.map((p) => [p.path, p.name]));
	const edges = new Map<string, StructureView['analysis']['links']>();
	for (const link of info.analysis.links) {
		if (!files.has(link.from) && !files.has(link.to)) continue;
		const from = names.get(link.from);
		const to = names.get(link.to);
		const fileNames = scope.kind === 'file' || !from || !to || from === to;
		const label =
			(fileNames ? (shownPath(link.from).split('/').at(-1) ?? '') : from) +
			' → ' +
			(fileNames ? (shownPath(link.to).split('/').at(-1) ?? '') : to);
		const group = edges.get(label) ?? [];
		group.push(link);
		edges.set(label, group);
	}
	return Array.from(edges, ([label, uses]) => ({ label, uses })).sort(
		(a, b) => b.uses.length - a.uses.length
	);
}
