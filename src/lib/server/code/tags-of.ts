/**
 * Running a pack's tag query over a file's tree, in the code worker (DESIGN
 * 8.7): its definitions, each with its kind, name, container, lines, header
 * and the hashes its text is compared by; the names it uses; its imports and
 * its package. What it finds crosses to the daemon as plain data
 * (`TagsMessage`).
 *
 * A definition's header is its text up to its body (`@body`), comments taken
 * out. Its text is compared by its tokens, comments aside, so white space
 * never counts. `text` hashes its own tokens, those of the definitions it
 * holds (its members, not its locals) taken out, so a class is not changed
 * when only a member is; `shape` hashes all of them with each token that is
 * its name taken out, so a definition renamed and otherwise the same keeps
 * its shape.
 */
import { createHash } from 'node:crypto';
import type { Node, Query, QueryMatch } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import type { Pack } from './packs/packs.ts';
import type { DefinitionMessage, TagsMessage } from './code-messages.ts';

interface Found {
	readonly node: Node;
	readonly kind: DefinitionKind;
	readonly name: string;
	readonly nameNode: Node | undefined;
	readonly body: Node | undefined;
}

/** The definition a match is, if it is one. */
function definitionOf(match: QueryMatch, pack: Pack): Found | undefined {
	let node: Node | undefined;
	let captured = '';
	let nameNode: Node | undefined;
	let body: Node | undefined;
	for (const capture of match.captures) {
		if (capture.name.startsWith('definition.')) {
			node = capture.node;
			captured = capture.name.slice('definition.'.length);
		} else if (capture.name === 'name') {
			nameNode = capture.node;
		} else if (capture.name === 'body') {
			if (body === undefined || capture.node.startIndex < body.startIndex) body = capture.node;
		}
	}
	if (node === undefined) return undefined;
	const kind = pack.kindOf(captured, node);
	if (kind === undefined) return undefined;
	const name = nameNode?.text ?? pack.unnamed(kind, node);
	if (name === undefined || name === '' || name.includes('\n')) return undefined;
	return { node, kind, name, nameNode, body };
}

/** The 1-based lines a node is on: one that ends at the start of a line is not on it. */
function linesOf(node: Node): { first: number; last: number } {
	const { startPosition: start, endPosition: end } = node;
	const last = end.row > start.row && end.column === 0 ? end.row - 1 : end.row;
	return { first: start.row + 1, last: last + 1 };
}

/** The comments under a node, in order. */
function commentsIn(node: Node, pack: Pack): readonly Node[] {
	const found: Node[] = [];
	const visit = (at: Node): void => {
		if (pack.comment(at.type)) {
			found.push(at);
			return;
		}
		for (const child of at.children) visit(child);
	};
	visit(node);
	return found;
}

/** A definition's text up to its body, with its comments taken out and its ends trimmed. */
function headerOf(found: Found, source: string, pack: Pack): string {
	const { node, body } = found;
	const end = body === undefined ? node.endIndex : body.startIndex;
	let text = '';
	let at = node.startIndex;
	for (const comment of commentsIn(node, pack)) {
		if (comment.startIndex >= end) break;
		text += source.slice(at, comment.startIndex);
		at = Math.min(comment.endIndex, end);
	}
	text += source.slice(at, end);
	return text
		.split('\n')
		.map((line) => line.trimEnd())
		.filter((line) => line.trim() !== '')
		.join('\n')
		.trim();
}

/** A node's tokens, its leaves but comments, leaving out the nodes in `skip`. */
function tokensOf(node: Node, pack: Pack, skip: ReadonlySet<number> = new Set()): readonly Node[] {
	const tokens: Node[] = [];
	const visit = (at: Node): void => {
		if (pack.comment(at.type) || (at.id !== node.id && skip.has(at.id))) return;
		if (at.childCount === 0) {
			if (at.text !== '') tokens.push(at);
			return;
		}
		for (const child of at.children) visit(child);
	};
	visit(node);
	return tokens;
}

function hashOf(parts: readonly string[]): string {
	return createHash('sha256').update(parts.join('\u0001')).digest('hex').slice(0, 32);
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
		if (scope === undefined && pack.localScope(at.type)) scope = at;
	}
	return { parent: undefined, local: scope !== undefined, scope };
}

/** What a pack's query finds in a file's tree. */
export function tagsOf(root: Node, source: string, query: Query, pack: Pack): TagsMessage {
	const definitions: DefinitionMessage[] = [];
	const found: Found[] = [];
	const seen = new Set<number>();
	const nameNodes = new Set<number>();
	const references: Node[] = [];
	const imports: string[] = [];
	let packageName: string | undefined;
	for (const match of query.matches(root)) {
		const definition = definitionOf(match, pack);
		if (definition !== undefined) {
			if (seen.has(definition.node.id)) continue;
			seen.add(definition.node.id);
			found.push(definition);
			if (definition.nameNode !== undefined) nameNodes.add(definition.nameNode.id);
			continue;
		}
		const named = (name: string): Node | undefined =>
			match.captures.find((capture) => capture.name === name)?.node;
		const reference = named('reference');
		if (reference !== undefined) references.push(reference);
		const imported = named('import');
		if (imported !== undefined) {
			imports.push(named('import.wildcard') === undefined ? imported.text : `${imported.text}.*`);
		}
		const declared = named('package');
		if (declared !== undefined) packageName = declared.text;
	}
	found.sort((a, b) => a.node.startIndex - b.node.startIndex || b.node.endIndex - a.node.endIndex);
	const byNode = new Map<number, number>();
	const kinds: DefinitionKind[] = [];
	const locals: boolean[] = [];
	const kept: { readonly definition: Found; readonly message: Omit<DefinitionMessage, 'text'> }[] =
		[];
	for (const definition of found) {
		const header = headerOf(definition, source, pack);
		if (header === '') continue;
		const place = placeOf(definition.node, byNode, kinds, locals, pack);
		const { parent, scope } = place;
		// A parameter is local to what it is a parameter of.
		const local = place.local || definition.kind === 'parameter';
		const scoped = local && scope !== undefined ? { scope: linesOf(scope) } : {};
		const tokens = tokensOf(definition.node, pack);
		byNode.set(definition.node.id, kept.length);
		kinds.push(definition.kind);
		locals.push(local);
		kept.push({
			definition,
			message: {
				kind: definition.kind,
				name: definition.name,
				parent,
				local,
				...linesOf(definition.node),
				...scoped,
				header,
				shape: hashOf(
					tokens.map((token) => (token.text === definition.name ? '\u0000' : token.text))
				)
			}
		});
	}
	// Its own text: what it holds that is not local is not its own.
	const members = new Set(kept.flatMap((k) => (k.message.local ? [] : [k.definition.node.id])));
	for (const { definition, message } of kept) {
		const own = tokensOf(definition.node, pack, members);
		definitions.push({ ...message, text: hashOf(own.map((token) => token.text)) });
	}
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
