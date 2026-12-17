/** Static Android and Compose vector drawables (DESIGN 8.4). Only emit our
 * own SVG elements and validated values. Never copy XML markup, URLs or ids. */
import sax, { type QualifiedTag } from 'sax';
import paths from 'svg-path-parser';

export const VECTOR_BYTES = 256 * 1024;
const android = 'http://schemas.android.com/apk/res/android';

type Preview = { svg: Uint8Array } | { problem: string };

class Unsupported extends Error {}

function check(valid: boolean): asserts valid {
	if (!valid) throw new Unsupported('Invalid or unsupported vector drawing.');
}

function attributes(tag: QualifiedTag, allowed: string): Map<string, string> {
	const names = new Set(allowed.split(' '));
	const values = new Map<string, string>();
	for (const { uri, local, value } of Object.values(tag.attributes)) {
		if (uri === 'http://www.w3.org/2000/xmlns/' || uri === 'http://schemas.android.com/tools')
			continue;
		if (uri === android && local === 'name') continue;
		if (uri !== android || !names.has(local))
			throw new Unsupported('This vector uses unsupported drawing attributes.');
		if (/^[@?]/.test(value) && value !== '@android:color/transparent')
			throw new Unsupported('This vector needs an app resource or theme.');
		check(!values.has(local));
		values.set(local, value);
	}
	return values;
}

function numeric(value: string, min = -1e6, max = 1e6): number {
	const n = Number(value);
	check(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) && n >= min && n <= max);
	return n;
}

function size(value = ''): number {
	check(value.endsWith('dp'));
	return numeric(value.slice(0, -2), 0.01, 8192);
}

function vector(tag: QualifiedTag): string {
	const a = attributes(tag, 'width height viewportWidth viewportHeight alpha autoMirrored');
	check((a.get('autoMirrored') ?? 'false') === 'false');
	const w = numeric(a.get('viewportWidth') ?? '', 0.001);
	const h = numeric(a.get('viewportHeight') ?? '', 0.001);
	const alpha = numeric(a.get('alpha') ?? '1', 0, 1);
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size(a.get('width'))}" height="${size(a.get('height'))}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" opacity="${alpha}">`;
}

function group(tag: QualifiedTag): string {
	const a = attributes(tag, 'pivotX pivotY translateX translateY rotation scaleX scaleY');
	const n = (key: string, fallback = '0') => numeric(a.get(key) ?? fallback);
	const x = n('pivotX');
	const y = n('pivotY');
	const sx = n('scaleX', '1');
	const sy = n('scaleY', '1');
	return `<g transform="translate(${x + n('translateX')} ${y + n('translateY')}) rotate(${n('rotation')}) scale(${sx} ${sy}) translate(${-x} ${-y})">`;
}

/** Android puts alpha first. SVG puts it last. Both accept short hex forms. */
function colour(value?: string): string {
	if (value === undefined) return 'none';
	if (value === '@android:color/transparent') return 'transparent';
	check(/^#[a-f\d]{3,4}$|^#[a-f\d]{6}(?:[a-f\d]{2})?$/i.test(value));
	const count = value.length === 5 ? 1 : value.length === 9 ? 2 : 0;
	return '#' + value.slice(count + 1) + value.slice(1, count + 1);
}

function path(tag: QualifiedTag, clip: boolean): string {
	const a = attributes(
		tag,
		clip
			? 'pathData fillType'
			: 'pathData fillType fillColor fillAlpha strokeColor strokeAlpha strokeWidth strokeLineCap strokeLineJoin strokeMiterLimit'
	);
	const d = a.get('pathData') ?? '';
	check(/^[MmZzLlHhVvCcSsQqTtAa0-9eE.,+\s-]+$/.test(d) && paths.parseSVG(d).length > 0);
	const rule = a.get('fillType') ?? 'nonZero';
	check(rule === 'nonZero' || rule === 'evenOdd');
	if (clip) return `<path d="${d}" clip-rule="${rule.toLowerCase()}"/>`;
	const cap = a.get('strokeLineCap') ?? 'butt';
	const join = a.get('strokeLineJoin') ?? 'miter';
	check(['butt', 'round', 'square'].includes(cap) && ['miter', 'round', 'bevel'].includes(join));
	return `<path d="${d}" fill-rule="${rule.toLowerCase()}" fill="${colour(a.get('fillColor'))}" fill-opacity="${numeric(a.get('fillAlpha') ?? '1', 0, 1)}" stroke="${colour(a.get('strokeColor'))}" stroke-width="${numeric(a.get('strokeWidth') ?? '0', 0)}" stroke-opacity="${numeric(a.get('strokeAlpha') ?? '1', 0, 1)}" stroke-linecap="${cap}" stroke-linejoin="${join}" stroke-miterlimit="${numeric(a.get('strokeMiterLimit') ?? '4', 1)}"/>`;
}

/** Ordinary XML has no preview. A recognised but unsupported vector gets a
 * reason beside its source, never a partial drawing. Clips apply only to
 * following siblings and expire at the end of the enclosing group. */
export function drawable(bytes: Uint8Array, sizeInBytes = bytes.length): Preview | undefined {
	const root = { recognised: false, hasPath: false };
	try {
		const options = { xmlns: true, strictEntities: true };
		const parser = sax.parser(true, options);
		parser.onerror = (error) => {
			throw error;
		};
		const output: string[] = [];
		const ends: string[] = [];
		let clips = 0;
		let elements = 0;
		parser.ondoctype = () => {
			throw new Unsupported('Document types are not supported.');
		};
		parser.ontext = (text) => {
			check(text.trim() === '');
		};
		parser.oncdata = () => {
			check(false);
		};
		parser.onopentag = (tag) => {
			check('uri' in tag);
			if (elements++ === 0) {
				if (
					tag.name !== 'vector' ||
					tag.uri !== '' ||
					!Object.values(tag.attributes).some((a) => a.uri === android)
				)
					throw new Unsupported('Not a vector.');
				root.recognised = true;
				if (sizeInBytes > VECTOR_BYTES)
					throw new Unsupported('This vector exceeds the 256 KiB preview limit.');
				output.push(vector(tag));
				ends.push('</svg>');
				return;
			}
			check(elements <= 2048 && ends.length < 48 && tag.uri === '' && !!ends.at(-1));
			switch (tag.name) {
				case 'group':
					output.push(group(tag));
					ends.push('</g>');
					break;
				case 'path':
					output.push(path(tag, false));
					ends.push('');
					root.hasPath = true;
					break;
				case 'clip-path': {
					check(++clips <= 64);
					const id = 'clip' + String(clips);
					output.push(
						`<clipPath id="${id}">${path(tag, true)}</clipPath><g clip-path="url(#${id})">`
					);
					ends.push('</g>' + (ends.pop() ?? ''));
					ends.push('');
					break;
				}
				default:
					throw new Unsupported('This vector uses unsupported drawing elements.');
			}
		};
		parser.onclosetag = () => {
			output.push(ends.pop() ?? '');
		};
		parser
			.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, VECTOR_BYTES)))
			.close();
		check(root.hasPath && ends.length === 0);
		return { svg: new TextEncoder().encode(output.join('')) };
	} catch (error) {
		return root.recognised
			? {
					problem: error instanceof Unsupported ? error.message : 'Invalid vector XML or path data.'
				}
			: undefined;
	}
}
