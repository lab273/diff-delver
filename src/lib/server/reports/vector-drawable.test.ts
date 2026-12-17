import { describe, expect, it } from 'vitest';
import { drawable, VECTOR_BYTES } from './vector-drawable.ts';

const bytes = (s: string) => new TextEncoder().encode(s);
const vector = (body: string) =>
	bytes(`<?xml version="1.0"?>
<!-- icon -->
<vector xmlns:a="http://schemas.android.com/apk/res/android"
 a:width="24dp" a:height="16dp" a:viewportWidth="48" a:viewportHeight="32">
 ${body}
</vector>`);
const path = '<path a:fillColor="#8abc" a:fillType="evenOdd" a:pathData="M1 2L3 4Z"/>';

describe('static vector drawables', () => {
	it('reads the namespace, strips names and converts paint and pivot transforms', () => {
		const result = drawable(
			vector(`<group a:name="ignored" a:pivotX="4" a:scaleX="2" a:rotation="90">${path}</group>`)
		);
		if (!result || !('svg' in result)) throw new Error('Expected a picture');
		const svg = new TextDecoder().decode(result.svg);
		expect(svg).toContain('width="24" height="16" viewBox="0 0 48 32"');
		expect(svg).toContain('translate(4 0) rotate(90) scale(2 1) translate(-4 0)');
		expect(svg).toContain('fill-rule="evenodd" fill="#abc8"');
		expect(svg).not.toContain('ignored');
	});
	it('does not treat other XML, comments, nested vectors or document types as pictures', () => {
		for (const source of [
			'<resources><!-- <vector/> --></resources>',
			'<animated-vector><vector/></animated-vector>',
			'<vector xmlns:a="other" a:width="24dp"/>',
			'<!DOCTYPE vector><vector/>'
		]) {
			expect(drawable(bytes(source))).toBeUndefined();
		}
	});
	it('refuses partial or unsafe previews even after drawing a valid path', () => {
		for (const body of [
			'<gradient/>',
			'<script/>',
			'<path a:pathData="M0,0L"/>',
			'<path a:pathData="M1 2" a:fillColor="url(#id)"/>',
			'<path a:pathData="M1 2" a:fillColor="@color/logo"/>',
			'<path a:pathData="M1 2" a:trimPathEnd="0.4"/>',
			'<group>',
			'<path a:pathData="M1 2&quot; onload=&quot;"/>'
		]) {
			expect(drawable(vector(path + body))).toHaveProperty('problem');
		}
		expect(drawable(vector(path), VECTOR_BYTES + 1)).toHaveProperty('problem');
	});
});
