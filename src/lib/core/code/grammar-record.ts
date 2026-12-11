/**
 * The record committed beside a grammar diff delver builds itself, Kotlin's
 * (`src/lib/server/code/grammars/kotlin/grammar.json`): the grammar's
 * repository, the branch it follows and the commit it was built from, the
 * licence that repository declares, the tree-sitter CLI that built it (its
 * version, the release file it came in and that file's sha256), and the built
 * file's name and sha256. `pnpm grammars:build` builds the file again from
 * the record and checks it against the sha256; a test checks the committed
 * file against it; the notices name the grammar from it
 * (`scripts/third-party-notices.ts`).
 *
 * Read here, pure, with every field checked, and written back in one form,
 * so a rewritten record differs from the old only where a pin moved.
 */
import { parseCommitId, type CommitId } from '../commit-id.tiny.ts';
import { err, ok, type Result } from '../result.ts';
import type { GrammarName } from './grammars.ts';

/** The tree-sitter CLI that built a grammar. */
export interface CliPin {
	/** The release, as `0.27.2`. */
	readonly version: string;
	/** The file of the release the CLI came in, as `tree-sitter-linux-x64.gz`. */
	readonly asset: string;
	/** That file's sha256. */
	readonly sha256: string;
}

export interface GrammarRecord {
	readonly grammar: GrammarName;
	/** The grammar's repository, as an https address git can fetch. */
	readonly repository: string;
	/** The branch the update follows. */
	readonly branch: string;
	readonly commit: CommitId;
	/** The licence the grammar's repository declares, as SPDX names it. */
	readonly licence: string;
	readonly cli: CliPin;
	/** The built file's name. */
	readonly file: string;
	/** The built file's sha256. */
	readonly sha256: string;
}

const SHA256 = /^[0-9a-f]{64}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const REPOSITORY = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._/-]+$/;

function fieldOf(value: unknown, name: string): unknown {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return new Map(Object.entries(value)).get(name);
}

function text(value: unknown, name: string, pattern: RegExp): Result<string, string> {
	const field = fieldOf(value, name);
	if (typeof field !== 'string') return err(`it has no ${name}`);
	if (!pattern.test(field)) return err(`its ${name}, ${JSON.stringify(field)}, is not one`);
	return ok(field);
}

/** The record read from its JSON text, or what is wrong with it. */
export function parseGrammarRecord(json: string): Result<GrammarRecord, string> {
	let value: unknown;
	try {
		value = JSON.parse(json);
	} catch {
		return err('it is not JSON');
	}
	const grammar = fieldOf(value, 'grammar');
	if (grammar !== 'kotlin') return err(`its grammar, ${JSON.stringify(grammar)}, is not built`);
	const cli = fieldOf(value, 'cli');
	const fields = {
		repository: text(value, 'repository', REPOSITORY),
		branch: text(value, 'branch', BRANCH),
		commit: text(value, 'commit', /^[0-9a-f]{40}$/),
		licence: text(value, 'licence', /^[A-Za-z0-9.+-]+( (OR|AND) [A-Za-z0-9.+-]+)*$/),
		cliVersion: text(cli, 'version', VERSION),
		cliAsset: text(cli, 'asset', FILE_NAME),
		cliSha256: text(cli, 'sha256', SHA256),
		file: text(value, 'file', FILE_NAME),
		sha256: text(value, 'sha256', SHA256)
	};
	for (const [name, field] of Object.entries(fields)) {
		if (!field.ok) return err(name.startsWith('cli') ? `its cli: ${field.error}` : field.error);
	}
	const read = (field: Result<string, string>): string => (field.ok ? field.value : '');
	const commit = parseCommitId(read(fields.commit));
	if (!commit.ok) return err('its commit is not one');
	return ok({
		grammar,
		repository: read(fields.repository),
		branch: read(fields.branch),
		commit: commit.value,
		licence: read(fields.licence),
		cli: {
			version: read(fields.cliVersion),
			asset: read(fields.cliAsset),
			sha256: read(fields.cliSha256)
		},
		file: read(fields.file),
		sha256: read(fields.sha256)
	});
}

/** The record as it is committed: JSON, its fields in one order, indented with tabs as Prettier keeps it. */
export function grammarRecordText(record: GrammarRecord): string {
	const ordered = {
		grammar: record.grammar,
		repository: record.repository,
		branch: record.branch,
		commit: record.commit,
		licence: record.licence,
		cli: { version: record.cli.version, asset: record.cli.asset, sha256: record.cli.sha256 },
		file: record.file,
		sha256: record.sha256
	};
	return `${JSON.stringify(ordered, null, '\t')}\n`;
}
