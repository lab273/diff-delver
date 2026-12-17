/** A part's lines, their colours and an image's sides as the API gives them. */
import type { LineHome, ShownLine, PartBlock } from '#lib/core/viewer/part-lines.ts';
import type {
	ShownLineView,
	SideColoursView,
	ColoursView,
	SincePartLines,
	PartBlockView,
	PartLines,
	ImageSideView
} from '#lib/api/schemas.ts';
import type {
	SideColours,
	PartColours,
	SincePartContent,
	PartContent,
	ImageSide
} from '../../reports/index.ts';

function homeView(home: LineHome): Extract<ShownLineView, { kind: 'added' }>['home'] {
	return home.kind === 'here'
		? home
		: { kind: 'elsewhere', group: home.group, step: home.step ?? null };
}

function lineView(line: ShownLine): ShownLineView {
	switch (line.kind) {
		case 'context':
			return {
				kind: 'context',
				old: line.line.old,
				new: line.line.new,
				text: line.line.text,
				noNewlineAtEnd: line.line.noNewlineAtEnd
			};
		case 'deleted':
			return {
				kind: 'deleted',
				old: line.line.old,
				text: line.line.text,
				noNewlineAtEnd: line.line.noNewlineAtEnd,
				home: homeView(line.home)
			};
		case 'added':
			return {
				kind: 'added',
				new: line.line.new,
				text: line.line.text,
				noNewlineAtEnd: line.line.noNewlineAtEnd,
				home: homeView(line.home)
			};
	}
}

export function sideColoursView(side: SideColours | undefined): SideColoursView {
	if (side === undefined) return null;
	switch (side.kind) {
		case 'plain':
			return side;
		case 'coloured':
			return {
				kind: 'coloured',
				lines: side.lines.map((l) => ({ number: l.number, runs: [...l.runs] }))
			};
	}
}

export function coloursView(colours: PartColours): ColoursView {
	return { old: sideColoursView(colours.old), new: sideColoursView(colours.new) };
}

/** One part's lines in the changes since a review, as the API gives them. */
export function sincePartLinesView(content: SincePartContent): SincePartLines {
	const { sizes, image } = sidesView(content);
	return {
		blocks: blocksView(content.blocks),
		sizes,
		image,
		tooLarge: content.tooLarge ?? null,
		language: content.language ?? null,
		nothingToTick: content.nothingToTick
	};
}

function blocksView(blocks: readonly PartBlock[]): PartBlockView[] {
	return blocks.map((block): PartBlockView => {
		switch (block.kind) {
			case 'hidden':
				return { kind: 'hidden', old: block.old, new: block.new };
			case 'hunk':
				return { kind: 'hunk', heading: block.heading, lines: block.lines.map(lineView) };
			case 'elsewhere':
				return {
					kind: 'elsewhere',
					heading: block.heading,
					places: block.places.map((p) => ({ group: p.group, step: p.step ?? null })),
					lines: block.lines.map(lineView),
					within: block.within
				};
		}
	});
}

/** A binary file's sizes and an image's sides, as a part's lines give them. */
export function sidesView(
	content: Pick<PartContent, 'sizes' | 'image'>
): Pick<PartLines, 'sizes' | 'image'> {
	return {
		sizes:
			content.sizes === undefined
				? null
				: { old: content.sizes.old ?? null, new: content.sizes.new ?? null },
		image:
			content.image === undefined
				? null
				: {
						old: imageSideView(content.image.old),
						new: imageSideView(content.image.new),
						sameBytes: content.image.sameBytes,
						change: content.image.change ?? null
					}
	};
}

export function partLinesView(content: PartContent): PartLines {
	return {
		blocks: blocksView(content.blocks),
		...sidesView(content),
		tooLarge: content.tooLarge ?? null,
		language: content.language ?? null
	};
}

/** One side of an image as the API gives it: its width and height null when unknown. */
function imageSideView(side: ImageSide | undefined): ImageSideView | null {
	if (side === undefined) return null;
	switch (side.kind) {
		case 'image':
		case 'too-large':
			return { ...side, dimensions: side.dimensions ?? null };
		case 'unavailable-vector':
		case 'other':
			return side;
	}
}
