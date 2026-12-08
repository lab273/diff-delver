/**
 * Where an address in a rendered Markdown file leads (DESIGN 8.4), worked out
 * from the address as written and the path of the file it is in, on that
 * file's side: a file of the repository, by its path from the file's folder
 * or, starting with `/`, from the top of the repository; a heading of the
 * same file; somewhere on the web; a picture held in the address itself; or
 * nowhere diff delver will go, with why.
 *
 * Nothing here loads anything: the page loads a picture only from the
 * repository, through diff delver, and opens any other address only when the
 * reader follows a link.
 */
import { parseRepoPath, type RepoPath } from '../repo-path.tiny.ts';
import { parseLineNumber, type LineNumber } from '../line-number.tiny.ts';

/** Why an address leads nowhere diff delver goes. */
export type RefusedAddress =
	/** A path from the file's folder that climbs out of the repository. */
	| 'outside'
	/** A kind of address other than the web's, such as `javascript:` or `file:`. */
	| 'scheme'
	/** A folder, or no path at all. */
	| 'folder'
	/** An address whose escapes or path cannot be read. */
	| 'unreadable';

export type MarkdownTarget =
	| { readonly kind: 'repository'; readonly path: RepoPath; readonly line: LineNumber | undefined }
	| { readonly kind: 'heading'; readonly slug: string }
	| { readonly kind: 'web'; readonly address: string; readonly host: string }
	| { readonly kind: 'embedded' }
	| { readonly kind: 'refused'; readonly why: RefusedAddress };

const WEB_SCHEMES: ReadonlySet<string> = new Set(['http', 'https', 'mailto']);

/** The host an address on the web names, without who signs in or the port: `example.com`. */
function hostOf(address: string): string {
	const afterScheme = address.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:/, '');
	if (!afterScheme.startsWith('//')) {
		// mailto:someone@example.com
		const at = afterScheme.lastIndexOf('@');
		return at < 0 ? '' : afterScheme.slice(at + 1).replace(/[?#].*$/, '');
	}
	const authority = afterScheme.slice(2).replace(/[/?#\\].*$/, '');
	const host = authority.slice(authority.lastIndexOf('@') + 1);
	return host.startsWith('[') ? host.replace(/\]:\d*$/, ']') : host.replace(/:\d*$/, '');
}

function decoded(text: string): string | undefined {
	try {
		return decodeURIComponent(text);
	} catch {
		return undefined;
	}
}

/** The line a fragment such as `#L12` names, as GitHub's addresses of a file's lines do. */
function lineOf(fragment: string): LineNumber | undefined {
	const match = /^L(\d+)/.exec(fragment);
	if (match?.[1] === undefined) return undefined;
	const line = parseLineNumber(Number(match[1]));
	return line.ok ? line.value : undefined;
}

/** Where an address written in the file at `filePath` leads. */
export function resolveMarkdownUrl(written: string, filePath: RepoPath): MarkdownTarget {
	const address = written.trim();
	const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(address)?.[1]?.toLowerCase();
	if (scheme !== undefined) {
		if (scheme === 'data') return { kind: 'embedded' };
		if (!WEB_SCHEMES.has(scheme)) return { kind: 'refused', why: 'scheme' };
		return { kind: 'web', address, host: hostOf(address) };
	}
	if (address.startsWith('//') || address.startsWith('\\\\')) {
		const web = `https:${address.replaceAll('\\', '/')}`;
		return { kind: 'web', address: web, host: hostOf(web) };
	}
	const hash = address.indexOf('#');
	const fragmentText = hash < 0 ? '' : address.slice(hash + 1);
	const beforeHash = hash < 0 ? address : address.slice(0, hash);
	const pathText = beforeHash.replace(/\?.*$/, '');
	const fragment = decoded(fragmentText);
	const path = decoded(pathText);
	if (fragment === undefined || path === undefined) return { kind: 'refused', why: 'unreadable' };
	if (path === '') {
		return fragment === ''
			? { kind: 'refused', why: 'folder' }
			: { kind: 'heading', slug: fragment.toLowerCase() };
	}
	const resolved = resolvePath(path, filePath);
	if (typeof resolved !== 'string') return { kind: 'refused', why: resolved.why };
	const repoPath = parseRepoPath(resolved);
	if (!repoPath.ok) return { kind: 'refused', why: 'unreadable' };
	if (repoPath.value === filePath && fragment !== '' && lineOf(fragment) === undefined) {
		return { kind: 'heading', slug: fragment.toLowerCase() };
	}
	return { kind: 'repository', path: repoPath.value, line: lineOf(fragment) };
}

/** A path from the file's folder, or from the top with `/`, as one from the top. */
function resolvePath(path: string, filePath: RepoPath): string | { readonly why: RefusedAddress } {
	if (path.endsWith('/') || path.endsWith('/.') || path.endsWith('/..') || path === '.') {
		return { why: 'folder' };
	}
	const folder = filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '';
	const start = path.startsWith('/') || folder === '' ? [] : folder.split('/');
	const segments = [...start];
	for (const segment of path.split('/')) {
		if (segment === '' || segment === '.') continue;
		if (segment === '..') {
			if (segments.length === 0) return { why: 'outside' };
			segments.pop();
			continue;
		}
		segments.push(segment);
	}
	if (segments.length === 0) return { why: 'folder' };
	return segments.join('/');
}

/**
 * The words that say why a picture of the repository is not shown, from the
 * kind of refusal: diff delver's for the picture's address (`RefusedAddress`), or the daemon's
 * for the picture itself.
 */
export function pictureProblem(kind: string): string {
	switch (kind) {
		case 'outside':
			return 'its path leads out of the repository';
		case 'scheme':
		case 'unreadable':
			return 'its address cannot be read as a file of the repository';
		case 'folder':
			return 'its address is a folder, not a file';
		case 'PathNotFound':
		case 'PathIsDirectory':
			return 'there is no such file in this version';
		case 'NotAnImage':
		case 'PathIsSubmodule':
			return 'that file is not a picture diff delver shows';
		case 'ImageTooLarge':
			return 'that picture is too large to show';
		default:
			return 'diff delver could not read it';
	}
}

/**
 * Ids for a file's headings as GitHub gives them: in lower case, with
 * punctuation taken out and spaces as hyphens, and `-1`, `-2` after a heading
 * that reads the same as one before it.
 */
export class HeadingSlugs {
	readonly #seen = new Map<string, number>();

	slug(text: string): string {
		const base = text
			.trim()
			.toLowerCase()
			.replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
			.replaceAll(' ', '-');
		let slug = base;
		while (this.#seen.has(slug)) {
			const count = (this.#seen.get(base) ?? 0) + 1;
			this.#seen.set(base, count);
			slug = `${base}-${String(count)}`;
		}
		this.#seen.set(slug, 0);
		return slug;
	}

	/** A copy that goes on from here on its own, to try drawing a block without counting its headings. */
	copy(): HeadingSlugs {
		const made = new HeadingSlugs();
		for (const [slug, count] of this.#seen) made.#seen.set(slug, count);
		return made;
	}
}
