/**
 * Shiki's grammars left out of the build, and the grammars that embed one,
 * taken without it. GLSL is left out: its project
 * (https://github.com/polym0rph/GLSL.tmbundle/) states no licence, and
 * diff delver colours no GLSL file (`languageOf`). It came in only because
 * Shiki's C++ grammar embeds it, for raw strings delimited `glsl`
 * (`R"glsl( … )glsl"`), which without it are coloured as any other raw string.
 *
 * It is left out in two halves. The command's build gives each one's file of
 * `@shikijs/langs` as `no-grammar.ts`, which defines none
 * (`scripts/left-out-grammars.ts`), so nothing of it is bundled. And the
 * highlighter takes the grammars that embed one without it
 * (`withoutLeftOutGrammars`): in the build, Shiki would otherwise refuse C++
 * for naming a grammar it does not have, and in the tests, which load Shiki as
 * Node does with the grammar still there, the colours are the same as in the
 * build. Both work on Shiki's own files as an upgrade brings them, rather than
 * on a copy of the C++ grammar that would fall behind.
 */
import type { LanguageRegistration } from 'shiki/core';

/** A grammar left out: its name, which is its file's in `@shikijs/langs`, and its scope. */
export interface LeftOutGrammar {
	readonly name: string;
	readonly scopeName: string;
}

export const LEFT_OUT_GRAMMARS: readonly LeftOutGrammar[] = [
	{ name: 'glsl', scopeName: 'source.glsl' }
];

type Rule = LanguageRegistration['patterns'][number];
type RuleMap = NonNullable<Rule['captures']>;

const NAMES = new Set(LEFT_OUT_GRAMMARS.map((grammar) => grammar.name));
const SCOPES = LEFT_OUT_GRAMMARS.map((grammar) => grammar.scopeName);

function includesLeftOut(include: string | undefined): boolean {
	return (
		include !== undefined &&
		SCOPES.some((scope) => include === scope || include.startsWith(`${scope}#`))
	);
}

/**
 * A list of rules without those that include a grammar left out, and without
 * a rule all of whose own rules did: such a rule is only the way in to the
 * grammar left out, so without it the text falls to the rules after it.
 */
function keptRules(rules: readonly Rule[]): Rule[] {
	return rules.flatMap((rule) => {
		if (includesLeftOut(rule.include)) return [];
		const patterns = rule.patterns === undefined ? undefined : keptRules(rule.patterns);
		if (patterns !== undefined && patterns.length === 0 && rule.patterns?.length !== 0) return [];
		return [
			{
				...rule,
				...(patterns === undefined ? {} : { patterns }),
				...(rule.captures === undefined ? {} : { captures: keptMap(rule.captures) }),
				...(rule.beginCaptures === undefined ? {} : { beginCaptures: keptMap(rule.beginCaptures) }),
				...(rule.endCaptures === undefined ? {} : { endCaptures: keptMap(rule.endCaptures) }),
				...(rule.whileCaptures === undefined ? {} : { whileCaptures: keptMap(rule.whileCaptures) }),
				...(rule.repository === undefined ? {} : { repository: keptMap(rule.repository) })
			}
		];
	});
}

/**
 * A map of rules, such as a repository or a rule's captures, each rule kept as
 * above, or left empty. A capture left empty loses its name too, and a
 * registration's `injections` are not looked at; no grammar of Shiki's that
 * embeds one left out has either, and the highlighter's tests would see the
 * colours change if one did.
 */
function keptMap(map: RuleMap): RuleMap {
	return Object.fromEntries(
		Object.entries(map).map(([key, rule]) => [key, keptRules([rule])[0] ?? {}])
	);
}

/**
 * The registrations of one language, with any grammar left out taken out, and
 * any grammar that embeds one without it: its rules that only lead into it are
 * gone, and it no longer names it among the grammars it embeds.
 */
export function withoutLeftOutGrammars(
	registrations: readonly LanguageRegistration[]
): LanguageRegistration[] {
	return registrations
		.filter((registration) => !NAMES.has(registration.name))
		.map((registration) => {
			const embedded = registration.embeddedLangs ?? [];
			if (!embedded.some((name) => NAMES.has(name))) return registration;
			return {
				...registration,
				patterns: keptRules(registration.patterns),
				repository: keptMap(registration.repository),
				embeddedLangs: embedded.filter((name) => !NAMES.has(name))
			};
		});
}
