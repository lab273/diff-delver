/**
 * Footnotes as GitHub reads them (DESIGN 8.4), a small extension of `marked`'s
 * lexer: a reference, `[^label]`, and a definition, `[^label]: text`, whose
 * further lines are indented, or carry its paragraph on, as a list item's do.
 *
 * Once a file is read, its footnotes are numbered as GitHub numbers them, in
 * the order they are first referred to: each reference gets its footnote's
 * number and which reference to it it is, and each definition its number
 * and how many references it has. A reference to a label no definition has
 * is its own text, as on GitHub, and so is a second definition of a label.
 * Labels are matched in any case.
 */
import { Marked, type MarkedExtension, type Token, type Tokens } from 'marked';

/** The token of a footnote's definition, whose `tokens` are its blocks. */
export const FOOTNOTE = 'footnote';
/** The token of a reference to a footnote. */
export const FOOTNOTE_REFERENCE = 'footnoteRef';

/** A definition's first line: up to three spaces, the label and a colon. */
const DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:[ \t]?/;
/** A line that starts a block of its own, which carries no paragraph on. */
const STARTS_BLOCK =
	/^ {0,3}(?:\[\^[^\]\s]+\]:|#{1,6}(?:[ \t]|$)|```|~~~|>|[-*+][ \t]|\d{1,9}[.)][ \t]|<|[-*_](?:[ \t]*[-*_]){2,}[ \t]*$)/;
const REFERENCE = /^\[\^([^\]\s]+)\]/;

/** A line indented as a definition's further lines are, with that indent taken out; undefined when it is not. */
function indented(line: string): string | undefined {
	if (line.startsWith('\t')) return line.slice(1);
	if (line.startsWith('    ')) return line.slice(4);
	return undefined;
}

/** A label as definitions and references are matched: in lower case. */
export function footnoteKey(label: string): string {
	return label.toLowerCase();
}

/** The tokens `marked`'s lexer makes of footnotes, before they are numbered. */
export function footnoteExtension(): MarkedExtension {
	return {
		extensions: [
			{
				name: FOOTNOTE,
				level: 'block',
				start(src: string): number | undefined {
					const found = /(?:^|\n) {0,3}\[\^[^\]\s]+\]:/.exec(src);
					if (found === null) return undefined;
					return found.index + (found[0].startsWith('\n') ? 1 : 0);
				},
				tokenizer(src: string): Tokens.Generic | undefined {
					const first = DEFINITION.exec(src);
					if (first === null) return undefined;
					const label = first[1] ?? '';
					const lines = src.split('\n');
					const body: string[] = [(lines[0] ?? '').slice(first[0].length)];
					/** How many of the source's lines the definition takes. */
					let taken = 1;
					/** Blank lines read, kept only if indented lines follow them. */
					let blanks = 0;
					/** Whether the line before is text that a further line may carry on. */
					let open = (body[0] ?? '').trim() !== '';
					for (let at = 1; at < lines.length; at += 1) {
						const line = lines[at] ?? '';
						if (line.trim() === '') {
							blanks += 1;
							open = false;
							continue;
						}
						const inside = indented(line);
						if (inside !== undefined) {
							for (; blanks > 0; blanks -= 1) body.push('');
							body.push(inside);
						} else if (blanks === 0 && open && !STARTS_BLOCK.test(line)) {
							body.push(line);
						} else break;
						taken = at + 1;
						open = true;
					}
					// Its own lines, with the newline after the last, as marked's blocks have.
					const ownLines = lines.slice(0, taken).join('\n');
					const raw = src.length > ownLines.length ? `${ownLines}\n` : ownLines;
					return {
						type: FOOTNOTE,
						raw,
						label,
						tokens: this.lexer.blockTokens(body.join('\n'))
					};
				}
			},
			{
				name: FOOTNOTE_REFERENCE,
				level: 'inline',
				start(src: string): number | undefined {
					const at = src.indexOf('[^');
					return at < 0 ? undefined : at;
				},
				tokenizer(src: string): Tokens.Generic | undefined {
					const found = REFERENCE.exec(src);
					if (found === null) return undefined;
					return { type: FOOTNOTE_REFERENCE, raw: found[0], label: found[1] ?? '' };
				}
			}
		]
	};
}

/** A reference as numbered: its label, its footnote's number and which reference to it it is, from 1. */
export interface FootnoteReference {
	readonly key: string;
	readonly number: number;
	readonly occurrence: number;
}

/** A definition as numbered: its label, and its number and references, or none when nothing refers to it. */
export interface FootnoteDefinition {
	readonly key: string;
	readonly number: number | undefined;
	readonly references: number;
}

/** A token's own field, read without trusting its type. */
function field(token: Token, name: string): unknown {
	const value: unknown = Reflect.get(token, name);
	return value;
}

/** What a reference's token says, or undefined for any other token. */
export function footnoteReferenceOf(token: Token): FootnoteReference | undefined {
	if (token.type !== FOOTNOTE_REFERENCE) return undefined;
	const key = field(token, 'key');
	const number = field(token, 'number');
	const occurrence = field(token, 'occurrence');
	if (typeof key !== 'string' || typeof number !== 'number' || typeof occurrence !== 'number')
		return undefined;
	return { key, number, occurrence };
}

/** What a definition's token says, or undefined for any other token. */
export function footnoteDefinitionOf(token: Token): FootnoteDefinition | undefined {
	if (token.type !== FOOTNOTE) return undefined;
	const key = field(token, 'key');
	const number = field(token, 'number');
	const references = field(token, 'references');
	if (typeof key !== 'string' || typeof references !== 'number') return undefined;
	return { key, number: typeof number === 'number' ? number : undefined, references };
}

const walker = new Marked();

/**
 * Numbers the footnotes of tokens read whole, in place, given every token in
 * the order a reader meets it (`marked`'s `walkTokens`): references to labels
 * no definition has, and definitions after the first of a label, are made
 * their own text.
 */
export function numberFootnotes(all: readonly Token[]): void {
	const defined = new Map<string, Token>();
	/** The tokens read inside a second definition, which is its own text and refers to nothing. */
	const inSecond = new Set<Token>();
	for (const token of all) {
		if (token.type !== FOOTNOTE) continue;
		const key = footnoteKey(String(field(token, 'label')));
		if (defined.has(key)) {
			// A second definition of a label is a paragraph of its own text, as on GitHub.
			const text = token.raw.replace(/\n+$/, '');
			void walker.walkTokens([token], (inside) => {
				if (inside !== token) inSecond.add(inside);
			});
			Object.assign(token, {
				type: 'paragraph',
				text,
				tokens: [{ type: 'text', raw: text, text }]
			});
		} else {
			defined.set(key, token);
			Object.assign(token, { key, references: 0 });
		}
	}
	const numbers = new Map<string, number>();
	for (const token of all) {
		if (token.type !== FOOTNOTE_REFERENCE || inSecond.has(token)) continue;
		const key = footnoteKey(String(field(token, 'label')));
		const definition = defined.get(key);
		if (definition === undefined) {
			Object.assign(token, { type: 'text', text: token.raw });
			continue;
		}
		let number = numbers.get(key);
		if (number === undefined) {
			number = numbers.size + 1;
			numbers.set(key, number);
		}
		const occurrence = Number(field(definition, 'references')) + 1;
		Object.assign(definition, { number, references: occurrence });
		Object.assign(token, { key, number, occurrence });
	}
}
