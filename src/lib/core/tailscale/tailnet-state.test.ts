import { describe, expect, it } from 'vitest';
import { parseTailnetAddress } from '../daemon/tailnet-address.tiny.ts';
import { reviewerMessage } from '../reviewer-message.tiny.ts';
import {
	describeNotServing,
	describeTailnetChange,
	describeTailnetState,
	FIRST_PAGE_SLOWER,
	STARTING_TO_SERVE,
	tailnetBarWords,
	WHO_CAN_REACH
} from './tailnet-state.ts';

const parsedAddress = parseTailnetAddress('https://laptop.example-tailnet.ts.net:12321');
if (!parsedAddress.ok) throw new Error('bad address');
const ADDRESS = parsedAddress.value;
const REASON = reviewerMessage(
	'Tailscale is not running on this computer. Start it with tailscale up.'
);

describe('what the command says of the tailnet', () => {
	it('gives the address when it turns on, and says once who can reach it', () => {
		const lines = describeTailnetChange({ kind: 'serving', address: ADDRESS, newly: true });
		expect(lines[0]).toBe(`diff delver is on your tailnet too, at ${ADDRESS}`);
		expect(lines).toContain(WHO_CAN_REACH);
		expect(lines).toContain(FIRST_PAGE_SLOWER);
		const again = describeTailnetChange({ kind: 'serving', address: ADDRESS, newly: false });
		expect(again).toEqual([`diff delver is on your tailnet, at ${ADDRESS}`]);
		expect(again).not.toContain(WHO_CAN_REACH);
	});

	it('says why it could not, and whether it stays on', () => {
		const refused = describeTailnetChange({ kind: 'refused', reason: REASON, stillOn: false });
		expect(refused[0]).toBe(REASON);
		expect(refused[1]).toContain('run diff-delver --tailscale again');
		const kept = describeTailnetChange({ kind: 'refused', reason: REASON, stillOn: true });
		expect(kept[1]).toContain('tries again every minute');
		expect(describeTailnetChange({ kind: 'off', wasOn: true })).toEqual([
			'diff delver is no longer on your tailnet.'
		]);
		expect(describeTailnetChange({ kind: 'off', wasOn: false })).toEqual([
			'diff delver was not on your tailnet.'
		]);
	});

	it('says where it stands', () => {
		expect(describeTailnetState({ kind: 'off' })[0]).toContain('diff-delver --tailscale');
		expect(describeTailnetState({ kind: 'starting' })).toEqual([
			'diff delver is starting to serve on your tailnet. Run diff-delver tailscale again in a moment for its address.'
		]);
		expect(describeTailnetState({ kind: 'serving', address: ADDRESS })[0]).toContain(ADDRESS);
		expect(describeTailnetState({ kind: 'not-serving', reason: REASON })).toContain(REASON);
		expect(describeNotServing(REASON)).toContain('tries again every minute');
	});
});

describe('what a page says of the tailnet beside the build', () => {
	it('says nothing while it is off, and each other state quietly, with more in its tooltip', () => {
		expect(tailnetBarWords({ kind: 'off' })).toBeUndefined();
		expect(tailnetBarWords({ kind: 'starting' })).toEqual({
			words: 'Starting on your tailnet…',
			more: STARTING_TO_SERVE
		});
		expect(tailnetBarWords({ kind: 'serving', address: ADDRESS })).toEqual({
			words: 'On your tailnet',
			more: `At ${ADDRESS}`
		});
		expect(tailnetBarWords({ kind: 'not-serving', reason: REASON })).toEqual({
			words: 'Not on your tailnet',
			more: REASON
		});
	});
});
