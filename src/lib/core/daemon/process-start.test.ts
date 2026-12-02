import { describe, expect, it } from 'vitest';
import { parseTimestamp, type Timestamp } from '../timestamp.tiny.ts';
import { processStartOf, startedAfterLock } from './process-start.ts';

function at(ms: number): Timestamp {
	const parsed = parseTimestamp(ms);
	if (!parsed.ok) throw new Error('not a time');
	return parsed.value;
}

/** A `/proc/<pid>/stat` line with `name` and a start of `ticks`. */
function statLine(name: string, ticks: number): string {
	const after = [
		'S',
		'1',
		'2',
		'2',
		'0',
		'-1',
		'4194560',
		'100',
		'0',
		'0',
		'0',
		'5',
		'3',
		'0',
		'0'
	];
	return `4242 (${name}) ${after.join(' ')} 20 0 1 0 ${String(ticks)} 123456 789\n`;
}

const SYSTEM = 'cpu  1 2 3\nintr 5\nbtime 1796000000\nprocesses 99\n';

describe('when a process started', () => {
	it('is the boot time and its start in ticks of a hundredth of a second', () => {
		expect(processStartOf(statLine('node', 12_345), SYSTEM)).toBe(1_796_000_123_450);
	});

	it('reads past a name with spaces and brackets of its own', () => {
		expect(processStartOf(statLine('a) b (c', 100), SYSTEM)).toBe(1_796_000_001_000);
	});

	it('is not known from text Linux does not write', () => {
		expect(processStartOf(statLine('node', 100), 'cpu 1\n')).toBeUndefined();
		expect(processStartOf('4242 (node) S 1', SYSTEM)).toBeUndefined();
		expect(processStartOf('', '')).toBeUndefined();
	});
});

describe('a process that started after a lockfile was written', () => {
	it('cannot have written it, beyond the second the boot time is known to', () => {
		const written = at(1_796_000_100_000);
		expect(startedAfterLock(at(1_796_000_099_000), written)).toBe(false);
		expect(startedAfterLock(at(1_796_000_101_500), written)).toBe(false);
		expect(startedAfterLock(at(1_796_000_103_000), written)).toBe(true);
	});
});
