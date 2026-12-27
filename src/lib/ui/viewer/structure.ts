/** Beta outline. A file appearing in two steps has two independent review targets.
 * A section and its separate tests share a root, never a similarly named section. */
import type { StructureView } from '#lib/api/schemas/structure.ts';
import type { PartState } from './part-state.ts';
import type { DeclarationRowView } from '#lib/api/schemas.ts';
import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
import type { DeclaredRows, GroupInfo } from './viewer.svelte.ts';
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
			// Declarations belong to the whole file in this section, even across reading steps.
			push('file', p.part.path, file);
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

export function totals(node: Pick<Branch, 'parts'>) {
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

/** Within a section, compare files in their own package. Descendants get their
 * own entries so expanding a parent never duplicates a subpackage's changes. */
export function packageList(root: Branch) {
	const list: { branch: Branch; label: string; module: string; files: Branch[] }[] = [];
	function visit(branch: Branch, parent: string, module: string): void {
		const name =
			branch.kind === 'module' || branch.kind === 'section'
				? ''
				: parent + (parent ? (branch.kind === 'package' ? '.' : '/') : '') + branch.name;
		const owner = branch.kind === 'module' ? branch.name : module;
		const files = branch.children.filter((c) => c.kind === 'file');
		if (files.length) list.push({ branch, label: name || 'Top level', module: owner, files });
		for (const child of branch.children) if (child.kind !== 'file') visit(child, name, owner);
	}
	visit(root, '', '');
	return list;
}

export function declarationIndex(
	groups: readonly GroupInfo[],
	rows: (group: GroupInfo) => DeclaredRows
) {
	const byFile = new Map<string, DeclarationRowView[]>();
	for (const group of groups) {
		for (const { path, row } of rows(group)) {
			const key = group.id + ' ' + path;
			const found = byFile.get(key);
			if (found) found.push(row);
			else byFile.set(key, [row]);
		}
	}
	return (parts: readonly PartState[]) => {
		const seen = new Set<string>();
		const result: DeclarationRowView[] = [];
		for (const { part } of parts) {
			const entries = byFile.get(groupKeyId(part.group) + ' ' + part.path);
			if (!entries) continue;
			for (const row of entries) {
				const id = String(row.number) + ' ' + part.path;
				if (seen.has(id)) continue;
				result.push(row);
				seen.add(id);
			}
		}
		return result;
	};
}

const typeKinds = new Set([
	'class',
	'interface',
	'enum',
	'annotation',
	'object',
	'record',
	'struct',
	'trait',
	'type',
	'type alias'
]);
const functionKinds = new Set(['function', 'method', 'constructor', 'macro']);

/** The same unit as Declarations changed. A newly added type includes its members. */
export function summaryOf(rows: readonly DeclarationRowView[]) {
	const counts = { type: 0, fn: 0, other: 0, edited: 0, renamed: 0, moved: 0, removed: 0 };
	for (const row of rows) {
		switch (row.state.kind) {
			case 'added':
				if (typeKinds.has(row.kind)) counts.type++;
				else if (functionKinds.has(row.kind)) counts.fn++;
				else counts.other++;
				break;
			case 'signature changed':
			case 'changed':
				counts.edited++;
				break;
			case 'moved':
			case 'removed':
			case 'renamed':
				counts[row.state.kind]++;
		}
	}
	return counts;
}

/** Show changed members together even when other classes in the same file also changed. */
export function memberGroups(rows: readonly DeclarationRowView[]) {
	const groups = new Map<string, { id: string; title: string; rows: DeclarationRowView[] }>();
	for (const row of rows) {
		const last = row.containers.at(-1);
		const title = last ? last.kind + ' ' + row.containers.map((c) => c.name).join('.') : '';
		const id = JSON.stringify(row.containers.map((c) => [c.kind, c.name, c.old, c.new]));
		const group = groups.get(id) ?? { id, title, rows: [] };
		group.rows.push(row);
		groups.set(id, group);
	}
	return Array.from(groups.values());
}
