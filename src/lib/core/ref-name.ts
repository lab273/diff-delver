/** A control character, a space, or one of the characters git refuses in a ref name. */
function hasForbiddenCharacter(value: string): boolean {
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (code <= 0x20 || code === 0x7f || '~^:?*[\\'.includes(value.charAt(i))) return true;
	}
	return false;
}

/**
 * Whether text is a full ref name as git prints it, under one of `prefixes`
 * with a name after it: no control character, space, `..`, `@{`, `//`, or any
 * character git does not allow in a ref (`~ ^ : ? * [ \`), not ending in `/`
 * or `.lock`, and well-formed text.
 */
export function isFullRefName(value: string, prefixes: readonly string[]): boolean {
	const prefix = prefixes.find((p) => value.startsWith(p));
	const name = prefix === undefined ? '' : value.slice(prefix.length);
	return (
		name !== '' &&
		value.isWellFormed() &&
		!value.includes('..') &&
		!value.includes('@{') &&
		!value.endsWith('/') &&
		!value.endsWith('.lock') &&
		!value.includes('//') &&
		!hasForbiddenCharacter(value)
	);
}
