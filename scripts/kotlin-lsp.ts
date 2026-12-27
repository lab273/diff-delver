/** Minimal stdio client for the optional local JetBrains Kotlin experiment.
 * No edits, commands, IDE integration or access from the HTTP service. */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';

const rpc = z.object({
	id: z.union([z.number(), z.string()]).optional(),
	method: z.string().optional(),
	params: z.unknown().optional(),
	result: z.unknown().optional(),
	error: z.unknown().optional()
});
const progress = z.object({
	token: z.union([z.number(), z.string()]),
	value: z.object({
		kind: z.string(),
		title: z.string().optional(),
		percentage: z.number().optional()
	})
});
const range = z.object({ start: z.object({ line: z.int().nonnegative() }) });
const location = z.union([
	z.object({ targetUri: z.string(), targetSelectionRange: range }),
	z.object({ uri: z.string(), range })
]);

export async function withKotlinServer(
	binary: string,
	work: string,
	project: string,
	signal: AbortSignal,
	update: (phase: 'importing' | 'indexing', percent: number | null) => void,
	query: (
		lookup: (
			uri: string,
			line: number,
			column: number
		) => Promise<{ uri: string; line: number } | undefined>
	) => Promise<void>
): Promise<boolean> {
	signal.throwIfAborted();
	const proc = spawn(binary, ['--stdio', '--system-path=' + join(work, 'server')], {
		cwd: project,
		stdio: ['pipe', 'pipe', 'inherit']
	});
	const uri = pathToFileURL(project).href;
	const folders = [{ uri, name: 'review' }];
	let id = 0,
		partial = false;
	const pending = new Map<number, (r: unknown) => void>();
	const active = new Set<number | string>();
	const ready = Promise.withResolvers<undefined>();
	const failure = Promise.withResolvers<never>();
	const exit = Promise.withResolvers<undefined>();
	let closed = false;
	function send(msg: object): void {
		const body = JSON.stringify({ jsonrpc: '2.0', ...msg });
		proc.stdin.write('Content-Length: ' + String(Buffer.byteLength(body)) + '\r\n\r\n' + body);
	}
	function call(method: string, params: unknown): Promise<unknown> {
		return new Promise((resolve) => {
			pending.set(++id, resolve);
			send({ id, method, params });
		});
	}
	let indexed = false;
	function receive(message: unknown): void {
		const m = rpc.parse(message);
		if (m.method === undefined && typeof m.id === 'number') {
			if (m.error !== undefined) partial = true;
			pending.get(m.id)?.(m.result);
			pending.delete(m.id);
		} else if (m.id !== undefined) {
			const items = z.object({ items: z.array(z.unknown().optional()) }).safeParse(m.params);
			const result =
				m.method === 'workspace/workspaceFolders'
					? folders
					: m.method === 'workspace/configuration' && items.success
						? items.data.items.map(() => null)
						: null;
			send({ id: m.id, result });
		} else if (m.method === '$/progress') {
			const p = progress.safeParse(m.params);
			if (!p.success) return;
			const { token, value } = p.data;
			if (value.kind === 'begin') {
				active.add(token);
				if (value.title === 'Indexing') indexed = true;
			}
			if (value.kind === 'end') active.delete(token);
			if (indexed && active.size === 0) ready.resolve(undefined);
			else if (indexed) update('indexing', value.percentage ?? null);
		} else if (m.method === 'window/showMessage' || m.method === 'window/logMessage') {
			const msg = z.object({ type: z.number(), message: z.string() }).safeParse(m.params);
			if (msg.success && msg.data.type <= 2) {
				partial = true;
				console.warn(msg.data.message.slice(0, 500));
			}
		}
	}
	let buffer: Buffer = Buffer.alloc(0);
	proc.stdout.on('data', (chunk: Buffer) => {
		try {
			buffer = Buffer.concat([buffer, chunk]);
			if (buffer.length > 16 * 1024 * 1024) throw Error('Oversized LSP response');
			for (;;) {
				const i = buffer.indexOf('\r\n\r\n');
				if (i < 0) return;
				const size = Number(/Content-Length: *(\d+)/i.exec(buffer.toString('ascii', 0, i))?.[1]);
				if (!Number.isSafeInteger(size)) throw Error('Invalid LSP message length');
				if (buffer.length < i + 4 + size) return;
				const data: unknown = JSON.parse(buffer.toString('utf8', i + 4, i + 4 + size));
				buffer = buffer.subarray(i + 4 + size);
				receive(data);
			}
		} catch (error) {
			failure.reject(error);
		}
	});
	const cancel = (): void => {
		failure.reject(Error('Kotlin analysis cancelled'));
	};
	signal.addEventListener('abort', cancel, { once: true });
	proc.once('error', failure.reject);
	proc.stdin.on('error', failure.reject);
	proc.once('close', () => {
		exit.resolve(undefined);
		if (!closed) failure.reject(Error('Kotlin server stopped'));
	});
	const timeout = setTimeout(
		() => {
			failure.reject(Error('Kotlin analysis timed out'));
		},
		10 * 60 * 1000
	);
	async function run(): Promise<void> {
		update('importing', null);
		await call('initialize', {
			processId: process.pid,
			rootUri: uri,
			workspaceFolders: folders,
			capabilities: {
				window: { workDoneProgress: true },
				workspace: { workspaceFolders: true },
				textDocument: { definition: { linkSupport: true } }
			},
			initializationOptions: { indexDir: join(work, 'index') }
		});
		send({ method: 'initialized', params: {} });
		await ready.promise;
		await query(async (file, line, column) => {
			const result = await call('textDocument/definition', {
				textDocument: { uri: file },
				position: { line: line - 1, character: column }
			});
			const single = location.safeParse(
				Array.isArray(result) && result.length === 1 ? result[0] : result
			);
			if (!single.success) return undefined;
			const l = single.data;
			return 'targetUri' in l
				? { uri: l.targetUri, line: l.targetSelectionRange.start.line + 1 }
				: { uri: l.uri, line: l.range.start.line + 1 };
		});
		await call('shutdown', null);
		closed = true;
		send({ method: 'exit' });
		proc.stdin.end();
		await exit.promise;
	}
	try {
		await Promise.race([failure.promise, run()]);
		return partial;
	} finally {
		signal.removeEventListener('abort', cancel);
		clearTimeout(timeout);
		if (proc.exitCode === null && proc.signalCode === null) {
			proc.kill();
			const force = setTimeout(() => {
				proc.kill('SIGKILL');
			}, 3000);
			await exit.promise;
			clearTimeout(force);
		}
	}
}
