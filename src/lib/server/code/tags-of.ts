/**
 * Running a pack's tag query over a file's tree, in the code worker (DESIGN
 * 8.7): its definitions, each with its kind, name, container, lines, header
 * and the hashes its text is compared by; the names it uses; its imports and
 * its package. What it finds crosses to the daemon as plain data
 * (`TagsMessage`).
 *
 * A definition's header is its text up to its body (`@body`), or else up
 * to its value (`@value`), comments taken out. Its text starts with the
 * attributes before it and the wrapper around it that its pack names, such
 * as `#[derive(…)]` or `export`; one of a declaration's several
 * declarators (`@declaration`), as in `int a = 1, b = 2;`, starts with the
 * declaration's text before its first declarator and goes on with its own,
 * so `b`'s header is `int b`. Its text is compared by its tokens, comments aside, so white space
 * never counts. `text` hashes its own tokens, those of the definitions it
 * holds (its members, not its locals) taken out, so a class is not changed
 * when only a member is; `shape` hashes all of them with each token that is
 * its name taken out, so a definition renamed and otherwise the same keeps
 * its shape.
 */
import { createHash } from 'node:crypto';
import type { Node, Query, QueryMatch } from 'web-tree-sitter';
import { lineLeadOf } from '#lib/core/code/line-lead.tiny.ts';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import type { ImportFound, Pack } from './packs/packs.ts';
import type { DefinitionMessage, TagsMessage } from './code-messages.ts';

interface Found {
	readonly node: Node;
	readonly kind: DefinitionKind;
	readonly name: string;
	readonly nameNode: Node | undefined;
	/** Where its header stops: its body, or else its value. */
	readonly body: Node | undefined;
	/** Where its text starts: its leading attributes, the wrapper around it, or its declaration. */
	readonly start: Node;
	/** Where its text ends. */
	readonly end: Node;
	/**
	 * For one of a declaration's several declarators, as in `int a = 1, b = 2;`,
	 * where the declaration's own text before its first declarator ends: its
	 * text is that and then its own declarator.
	 */
	readonly prefixEnd: number | undefined;
	/** A node that holds all of its text, to look for its tokens and comments in. */
	readonly root: Node;
	/** Where the pack places it, when not where it is written: its container is looked for above this. */
	readonly placed: Node | undefined;
}

/** The start and end, as indexes, of each run of a definition's own text. */
type Span = readonly [number, number];

function spansOf(found: Found): readonly Span[] {
	const { start, end, node, prefixEnd } = found;
	if (prefixEnd === undefined || prefixEnd >= node.startIndex) {
		return [[start.startIndex, end.endIndex]];
	}
	return [
		[start.startIndex, prefixEnd],
		[node.startIndex, end.endIndex]
	];
}

/**
 * Where a definition's text starts and ends: a declaration that holds it
 * (`@declaration`) starts it, as do a wrapper such as `export`, which the
 * pack names, and the attributes before it, which the pack names too.
 */
function extentOf(
	node: Node,
	declaration: Node | undefined,
	pack: Pack
): Pick<Found, 'start' | 'end' | 'prefixEnd' | 'root'> {
	let outer = declaration ?? node;
	const prefixEnd =
		declaration === undefined
			? undefined
			: (declaration.namedChildren.find((child) => child.type === node.type)?.startIndex ??
				node.startIndex);
	while (outer.parent !== null && pack.wraps(outer.parent.type)) outer = outer.parent;
	let start = outer;
	for (let at = outer.previousSibling; at !== null; at = at.previousSibling) {
		if (pack.leads(at.type)) start = at;
		else if (!pack.comment(at.type)) break;
	}
	// One of a declaration's declarators ends with its own text, before the next.
	const end = declaration === undefined ? outer : node;
	const root = start === outer ? outer : (outer.parent ?? outer);
	return { start, end, prefixEnd, root };
}

/** The definition a match is, if it is one. */
function definitionOf(match: QueryMatch, pack: Pack): Found | undefined {
	let node: Node | undefined;
	let captured = '';
	let nameNode: Node | undefined;
	let body: Node | undefined;
	let value: Node | undefined;
	let declaration: Node | undefined;
	const earliest = (a: Node | undefined, b: Node): Node =>
		a === undefined || b.startIndex < a.startIndex ? b : a;
	for (const capture of match.captures) {
		if (capture.name.startsWith('definition.')) {
			node = capture.node;
			captured = capture.name.slice('definition.'.length);
		} else if (capture.name === 'name') {
			nameNode = capture.node;
		} else if (capture.name === 'body') {
			body = earliest(body, capture.node);
		} else if (capture.name === 'value') {
			value = earliest(value, capture.node);
		} else if (capture.name === 'declaration') {
			declaration = capture.node;
		}
	}
	if (node === undefined) return undefined;
	const stop = pack.bodyOf?.(captured, node);
	if (stop !== undefined) body = earliest(body, stop);
	const kind = pack.kindOf(captured, node);
	if (kind === undefined) return undefined;
	const name = nameNode?.text ?? pack.unnamed(kind, node);
	if (name === undefined || name === '' || name.includes('\n')) return undefined;
	return {
		node,
		kind,
		name,
		nameNode,
		body: body ?? value,
		...extentOf(node, declaration ?? pack.declarationOf?.(node), pack),
		placed: pack.placedAt?.(captured, node)
	};
}

/** The 1-based lines from the start of one node to the end of another: one that ends at the start of a line is not on it. */
function linesOf(node: Node, last: Node = node): { first: number; last: number } {
	const { startPosition: start } = node;
	const { endPosition: end } = last;
	const lastRow = end.row > start.row && end.column === 0 ? end.row - 1 : end.row;
	return { first: start.row + 1, last: lastRow + 1 };
}

function within(at: Node, spans: readonly Span[]): boolean {
	return spans.some(([from, to]) => at.startIndex >= from && at.endIndex <= to);
}

function overlaps(at: Node, spans: readonly Span[]): boolean {
	return spans.some(([from, to]) => at.startIndex < to && at.endIndex > from);
}

/** The comments under a node within the spans, in order. */
function commentsIn(node: Node, spans: readonly Span[], pack: Pack): readonly Node[] {
	const found: Node[] = [];
	const visit = (at: Node): void => {
		if (!overlaps(at, spans)) return;
		if (pack.comment(at.type)) {
			found.push(at);
			return;
		}
		for (const child of at.children) visit(child);
	};
	visit(node);
	return found;
}

/** Where each line of a file starts, as an index into its text. */
function lineStartsOf(source: string): readonly number[] {
	const starts = [0];
	for (let at = source.indexOf('\n'); at >= 0; at = source.indexOf('\n', at + 1))
		starts.push(at + 1);
	return starts;
}

/** Where an index into a file's text is written: its line from 1 and its column from 0. */
function placeAt(index: number, starts: readonly number[]): { line: number; column: number } {
	let low = 0;
	let high = starts.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if ((starts[middle] ?? 0) <= index) low = middle;
		else high = middle - 1;
	}
	return { line: low + 1, column: index - (starts[low] ?? 0) };
}

/**
 * A definition's text up to its body, with its comments taken out and its
 * ends trimmed, where each of its lines starts in the file, and what its
 * first line has before it there, as white space: its tabs and spaces, and a
 * space for any other character.
 */
function headerOf(
	found: Found,
	source: string,
	pack: Pack,
	starts: readonly number[]
): { text: string; at: { line: number; column: number }[]; lead: string } {
	const stop = found.body === undefined ? found.end.endIndex : found.body.startIndex;
	const spans: Span[] = spansOf(found).flatMap(([from, to]): Span[] =>
		from < stop ? [[from, Math.min(to, stop)]] : []
	);
	const comments = commentsIn(found.root, spans, pack);
	// Each piece of its text kept, as where it starts and ends in the file.
	const pieces: Span[] = [];
	for (const [from, to] of spans) {
		let at = from;
		for (const comment of comments) {
			if (comment.endIndex <= at || comment.startIndex >= to) continue;
			if (comment.startIndex > at) pieces.push([at, comment.startIndex]);
			at = Math.min(comment.endIndex, to);
		}
		if (to > at) pieces.push([at, to]);
	}
	// Its lines, each with where its first character is in the file.
	const lines: { text: string; start: number }[] = [];
	let line = { text: '', start: -1 };
	for (const [from, to] of pieces) {
		for (let at = from; at < to; at += 1) {
			const c = source.charAt(at);
			if (c === '\n') {
				lines.push(line);
				line = { text: '', start: -1 };
				continue;
			}
			if (line.start < 0) line.start = at;
			line.text += c;
		}
	}
	lines.push(line);
	const kept: { text: string; start: number }[] = [];
	for (const each of lines) {
		const text = each.text.trimEnd();
		if (text.trim() === '') continue;
		if (kept.length === 0) {
			// The first line starts at its first character, past the white space before it.
			const lead = text.length - text.trimStart().length;
			kept.push({ text: text.slice(lead), start: each.start + lead });
		} else kept.push({ text, start: each.start });
	}
	const at = kept.map((each) => placeAt(each.start, starts));
	const first = kept[0];
	const lineStart = starts[(at[0]?.line ?? 1) - 1] ?? 0;
	return {
		text: kept.map((each) => each.text).join('\n'),
		at,
		lead: first === undefined ? '' : lineLeadOf(source.slice(lineStart, first.start))
	};
}

/** Spans sorted by where they start, those that overlap or touch joined into one. */
function joined(spans: readonly Span[]): readonly Span[] {
	const sorted = [...spans].sort((a, b) => a[0] - b[0]);
	const out: [number, number][] = [];
	for (const [from, to] of sorted) {
		const last = out.at(-1);
		if (last !== undefined && from <= last[1]) last[1] = Math.max(last[1], to);
		else out.push([from, to]);
	}
	return out;
}

/** Whether a node lies wholly within one of `spans`, sorted and joined: by binary search. */
function withinJoined(at: Node, spans: readonly Span[]): boolean {
	let low = 0;
	let high = spans.length - 1;
	// The last span that starts at or before the node.
	let found = -1;
	while (low <= high) {
		const middle = (low + high) >> 1;
		const span = spans[middle];
		if (span !== undefined && span[0] <= at.startIndex) {
			found = middle;
			low = middle + 1;
		} else {
			high = middle - 1;
		}
	}
	const span = spans[found];
	return span !== undefined && at.endIndex <= span[1];
}

/**
 * A definition's tokens, the leaves of its text but comments, leaving out
 * those in `skip`, sorted and joined: a subtree wholly within it is not
 * walked at all.
 */
function tokensOf(found: Found, pack: Pack, skip: readonly Span[] = []): readonly Node[] {
	const spans = spansOf(found);
	const tokens: Node[] = [];
	const visit = (at: Node): void => {
		if (pack.comment(at.type) || !overlaps(at, spans) || withinJoined(at, skip)) return;
		if (at.childCount === 0) {
			if (at.text !== '' && within(at, spans)) tokens.push(at);
			return;
		}
		for (const child of at.children) visit(child);
	};
	visit(found.root);
	return tokens;
}

function hashOf(parts: readonly string[]): string {
	return createHash('sha256').update(parts.join('\u0001')).digest('hex').slice(0, 32);
}

/** Where a node's text starts and ends, as lines from 1 and columns from 0. */
function spanOf(node: Node): NonNullable<DefinitionMessage['value']> {
	const { startPosition: from, endPosition: to } = node;
	return {
		from: { line: from.row + 1, column: from.column },
		to: { line: to.row + 1, column: to.column }
	};
}

/**
 * The definition that holds a node, among those found; whether it is local;
 * and the innermost local scope between them, such as the lambda a
 * lambda's parameter belongs to, which is all the code it is local to.
 */
function placeOf(
	node: Node,
	byNode: ReadonlyMap<number, number>,
	kinds: readonly DefinitionKind[],
	locals: readonly boolean[],
	pack: Pack
): { parent: number | undefined; local: boolean; scope: Node | undefined } {
	let scope: Node | undefined;
	for (let at = node.parent; at !== null; at = at.parent) {
		const index = byNode.get(at.id);
		if (index !== undefined) {
			const kind = kinds[index];
			const local =
				scope !== undefined ||
				locals[index] === true ||
				(kind !== undefined && pack.holdsLocals(kind));
			return { parent: index, local, scope };
		}
		if (scope === undefined && pack.localScope(at, node)) scope = at;
	}
	return { parent: undefined, local: scope !== undefined, scope };
}

/** What a pack's query finds in a file's tree. */
export function tagsOf(root: Node, source: string, query: Query, pack: Pack): TagsMessage {
	const definitions: DefinitionMessage[] = [];
	const found: Found[] = [];
	const seen = new Map<string, number>();
	const nameNodes = new Set<number>();
	const references: Node[] = [];
	const imports: ImportFound[] = [];
	let packageName: string | undefined;
	for (const match of query.matches(root)) {
		const definition = definitionOf(match, pack);
		if (definition !== undefined) {
			// Usually a node is one definition. A Go spec can bind several names at once.
			const binding = pack.multipleNames ? definition.nameNode?.id : undefined;
			const key = `${definition.node.id} ${definition.placed?.id ?? ''} ${binding ?? ''}`;
			const index = seen.get(key);
			if (index !== undefined) {
				// Each of a query's alternatives is a match of its own: the header stops at the earliest body any found.
				const earlier = found[index];
				const body = definition.body;
				if (
					earlier !== undefined &&
					body !== undefined &&
					(earlier.body === undefined || body.startIndex < earlier.body.startIndex)
				) {
					found[index] = { ...earlier, body };
				}
				continue;
			}
			seen.set(key, found.length);
			found.push(definition);
			if (definition.nameNode !== undefined) nameNodes.add(definition.nameNode.id);
			continue;
		}
		const named = (name: string): Node | undefined =>
			match.captures.find((capture) => capture.name === name)?.node;
		const reference = named('reference');
		if (reference !== undefined && (pack.uses?.(reference) ?? true)) references.push(reference);
		const imported = named('import');
		if (imported !== undefined) imports.push(...pack.imports(imported, named('import.wildcard')));
		const declared = named('package');
		if (declared !== undefined) packageName = declared.text;
	}
	// In the order they start, a container before what it holds, and each of
	// a declaration's declarators in its own order.
	found.sort(
		(a, b) =>
			a.start.startIndex - b.start.startIndex ||
			a.node.startIndex - b.node.startIndex ||
			b.end.endIndex - a.end.endIndex
	);
	const byNode = new Map<number, number>();
	const kinds: DefinitionKind[] = [];
	const locals: boolean[] = [];
	const kept: { readonly definition: Found; readonly message: Omit<DefinitionMessage, 'text'> }[] =
		[];
	const starts = lineStartsOf(source);
	for (const definition of found) {
		const {
			text: header,
			at: headerAt,
			lead: headerLead
		} = headerOf(definition, source, pack, starts);
		if (header === '') continue;
		const place = placeOf(definition.placed ?? definition.node, byNode, kinds, locals, pack);
		const { parent, scope } = place;
		// A parameter is local to what it is a parameter of.
		const local = place.local || definition.kind === 'parameter';
		const scoped = local && scope !== undefined ? { scope: linesOf(scope) } : {};
		const value = local ? pack.definedFrom?.(definition.node) : undefined;
		const valued = value === undefined ? {} : { value: spanOf(value) };
		const tokens = tokensOf(definition, pack);
		// What is inside its node is inside the definition written there, not the one placed elsewhere.
		if (definition.placed === undefined) byNode.set(definition.node.id, kept.length);
		kinds.push(definition.kind);
		locals.push(local);
		kept.push({
			definition,
			message: {
				kind: definition.kind,
				name: definition.name,
				parent,
				local,
				...linesOf(definition.start, definition.end),
				...scoped,
				...valued,
				header,
				headerAt,
				headerLead,
				shape: hashOf(
					tokens.map((token) => (token.text === definition.name ? '\u0000' : token.text))
				)
			}
		});
	}
	// Its own text: what it holds that is not local is not its own. The members
	// it holds itself cover those they hold, so only theirs are left out.
	const held: Span[][] = kept.map(() => []);
	for (const { definition, message } of kept) {
		if (message.local || message.parent === undefined) continue;
		held[message.parent]?.push(...spansOf(definition));
	}
	kept.forEach(({ definition, message }, index) => {
		const own = tokensOf(definition, pack, joined(held[index] ?? []));
		definitions.push({ ...message, text: hashOf(own.map((token) => token.text)) });
	});
	return {
		definitions,
		references: references
			.filter((node) => !nameNodes.has(node.id) && node.text !== '' && !node.text.includes('\n'))
			.sort((a, b) => a.startIndex - b.startIndex)
			.map((node) => ({
				name: node.text,
				line: node.startPosition.row + 1,
				column: node.startPosition.column
			})),
		imports,
		package: packageName
	};
}
