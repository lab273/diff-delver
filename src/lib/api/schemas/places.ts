/** Where a change is read on the page: its group, and in a section with a reading order its step. */
import { z } from 'zod';
import { parseSectionId } from '#lib/core/section-id.tiny.ts';
import { parseOrderStep } from '#lib/core/order-step.tiny.ts';
import { parsed } from './fields.ts';

export const sectionId = parsed(z.string(), parseSectionId);

/** A group of the page: a section, the tests of a section, Ignored or Not sorted yet. */
export const GroupKeySchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('section'), section: sectionId }),
	z.object({ kind: z.literal('tests'), section: sectionId }),
	z.object({ kind: z.literal('ignored') }),
	z.object({ kind: z.literal('uncategorised') })
]);
export type GroupKeyView = z.output<typeof GroupKeySchema>;

/** A step of a section's reading order (DESIGN 4.3.1), counted from 1. */
export const OrderStepSchema = parsed(z.number(), parseOrderStep);
export const orderStep = OrderStepSchema;

/** Where a change is read: a group, and in a section with a reading order its step, or null after the steps. */
export const PlaceSchema = z.object({ group: GroupKeySchema, step: orderStep.nullable() });
export type PlaceView = z.output<typeof PlaceSchema>;
