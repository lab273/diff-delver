<!--
	How to have a coding agent sort this Delve, offered where the page lists
	what is not sorted yet: one button that opens three steps in place, each with
	something to copy that is for this copy of diff delver, this Delve's
	repository and this Delve (`#lib/core/agent-setup/`).

	What the steps need is asked of the daemon when they are opened, not with
	the page, and again when the person comes back to the page, as from the
	terminal they pasted into, so the page says when an agent has connected.
	When they first come, the page moves just far enough to show all three,
	unless the reader has moved on meanwhile: scrolled, pressed a key, touched
	or pressed the page since they asked for them or last pressed Try again.
	Their move is left where it took them, however long the answer took. Try
	again, gone once they come, hands the keyboard back to the button when
	Try again had it.

	Whether it is open belongs to the Delve's page, which draws this again when
	the sections change and puts it away when an agent's first sections arrive.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { describeApiError } from '#lib/api/client.ts';
	import type { AgentSorting } from '#lib/api/schemas.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import CopyText from '#lib/ui/CopyText.svelte';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import { pageClient } from '#lib/ui/client.ts';
	import { focusLost, handFocusTo } from './hand-focus.ts';
	import { reveal } from './page-reveal.ts';
	import { whenReaderMoves } from './reader-input.ts';

	let {
		id,
		open = $bindable(),
		started
	}: {
		id: ReportId;
		open: boolean;
		/** An agent's sections arrived while this page was open. */
		started: boolean;
	} = $props();

	/** Where the README says how to give an agent the project's skill. */
	const README_ADDRESS = 'https://github.com/lab273/diff-delver#have-a-coding-agent-sort-the-diff';

	type Agent = 'claudeCode' | 'codex' | 'other';
	const AGENTS: readonly { readonly agent: Agent; readonly name: string }[] = [
		{ agent: 'claudeCode', name: 'Claude Code' },
		{ agent: 'codex', name: 'Codex' },
		{ agent: 'other', name: 'Another agent' }
	];
	let agent = $state<Agent>('claudeCode');

	let found = $state<AgentSorting>();
	let problem = $state<string>();

	// Svelte lets go of each with null once its element is gone.
	let opener = $state<HTMLElement | null>();
	let steps = $state<HTMLElement | null>();
	let again = $state<HTMLElement | null>();

	/**
	 * Brings the button, which keeps the focus, and the steps under it into
	 * view, as one, when they would end out of it: all of them, or their start,
	 * clear of the bar and the dock, as a move the page makes
	 * (`page-reveal.ts`).
	 */
	function show(): void {
		if (!open || opener === undefined || opener === null || steps === undefined || steps === null) {
			return;
		}
		if (opener.isConnected && steps.isConnected) reveal([opener, steps]);
	}

	/** Whether the reader has moved on since asking for the steps, before they first came. */
	let movedOn = false;
	/** Stops listening for the reader moving on. */
	let stopWatching = (): void => {};

	/** Listens, from now until the steps first come, for the reader moving on. */
	function watchForMovingOn(): void {
		stopWatching();
		movedOn = false;
		stopWatching = whenReaderMoves(window, () => {
			movedOn = true;
		});
	}

	/** Asks again after asking failed: a new asking, so the press of Try again is no moving on. */
	function tryAgain(): void {
		watchForMovingOn();
		void ask();
	}

	/**
	 * Which asking is the newest. Focus and visibilitychange come together, and
	 * answers may come back in another order, so only the newest one is used.
	 */
	let asked = 0;

	async function ask(): Promise<void> {
		asked += 1;
		const mine = asked;
		const answer = await pageClient().agentSorting(id);
		if (mine !== asked) return;
		if (answer.ok) {
			const first = found === undefined;
			// Whether Try again has the keyboard, before it goes.
			const hadKeyboard = again?.contains(document.activeElement) ?? false;
			found = answer.value;
			problem = undefined;
			if (first) {
				stopWatching();
				await tick();
				// Try again, which had the keyboard, is gone: the button takes it back, where it was.
				if (
					hadKeyboard &&
					focusLost() &&
					opener !== undefined &&
					opener !== null &&
					opener.isConnected
				) {
					handFocusTo(opener, { preventScroll: true });
				}
				if (!movedOn) show();
			}
		} else if (found === undefined) {
			// What is already shown stays when asking again fails.
			problem = describeApiError(answer.error);
		}
	}

	$effect(() => {
		if (!open) return;
		// Read untracked, so the steps coming does not ask again.
		if (untrack(() => found === undefined)) watchForMovingOn();
		void ask();
		const back = (): void => {
			if (document.visibilityState === 'visible') void ask();
		};
		window.addEventListener('focus', back);
		document.addEventListener('visibilitychange', back);
		return () => {
			stopWatching();
			window.removeEventListener('focus', back);
			document.removeEventListener('visibilitychange', back);
		};
	});
</script>

<div class="agent" data-agent-help>
	<button
		bind:this={opener}
		type="button"
		class="quiet"
		aria-expanded={open}
		aria-controls="agent-help-steps"
		onclick={() => (open = !open)}
	>
		<span class="wide">Have an agent sort this</span>
		<span class="narrow">Sort with agent</span>
	</button>
	{#if started && !open}
		<p class="started" role="status">
			An agent has started sorting this Delve. Its sections appear on this page as it makes them.
		</p>
	{/if}
	{#if open}
		<section
			id="agent-help-steps"
			bind:this={steps}
			class="steps card"
			aria-labelledby="agent-help-heading"
			aria-busy={found === undefined && problem === undefined}
		>
			<h3 id="agent-help-heading">Have a coding agent sort this Delve</h3>
			{#if problem !== undefined}
				<p class="problem" role="alert">{problem}</p>
				<button type="button" bind:this={again} onclick={tryAgain}>Try again</button>
			{:else if found !== undefined}
				{#if found.worked !== null}
					<p class="heard" role="status"><VisibleText text={found.worked} /></p>
				{/if}
				<ol>
					<li>
						<h4>Connect your agent to this diff delver, once</h4>
						<div role="status">
							{#if found.heard !== null}
								<p class="heard">
									<VisibleText text={found.heard.text} />
									{found.heard.here
										? 'That is this Delve’s repository, so you can go straight to step 3.'
										: 'It is set up, so start it in the folder of step 2 and paste it the sentence of step 3.'}
								</p>
							{/if}
						</div>
						<p>
							Run this in a terminal, in any folder. It connects Claude Code and Codex, whichever
							you have, with the project’s skill, and says what it did:
						</p>
						<CopyText
							text={found.connect.setup}
							label="Copy the setup command"
							copied="Copied. Paste it into a terminal, in any folder."
						/>
						<p>Or connect your agent by hand:</p>
						<fieldset>
							<legend>Your agent</legend>
							{#each AGENTS as choice (choice.agent)}
								<label class="tick">
									<input
										type="radio"
										name="agent-help-agent"
										value={choice.agent}
										bind:group={agent}
									/>
									{choice.name}
								</label>
							{/each}
						</fieldset>
						{#if agent === 'claudeCode'}
							<p>
								Run this in a terminal, in any folder. It adds diff delver for every folder you
								start Claude Code in:
							</p>
							<CopyText
								text={found.connect.claudeCode}
								label="Copy the command"
								copied="Copied. Paste it into a terminal, in any folder."
							/>
						{:else if agent === 'codex'}
							<p>Add this to Codex’s settings file, <code>~/.codex/config.toml</code>:</p>
							<CopyText
								text={found.connect.codex}
								label="Copy the entry"
								copied="Copied. Paste it into Codex’s config.toml."
							/>
						{:else}
							<p>Add an MCP server to your agent that runs this command:</p>
							<CopyText
								text={found.connect.other}
								label="Copy the command"
								copied="Copied. Paste it where your agent keeps its MCP servers."
							/>
						{/if}
					</li>
					<li>
						<h4>Start the agent in this Delve’s repository</h4>
						{#if found.folder.there}
							<p>The agent reads the code there. In a terminal, go to the folder and start it:</p>
							<CopyText
								text={found.folder.command}
								label="Copy the folder"
								copied="Copied. Paste it into a terminal, then start your agent."
							/>
						{:else}
							<p>
								Its folder, <code><VisibleText text={found.folder.shown} /></code>, is no longer
								there. If the repository has moved, start the agent where it is now: the sentence in
								step 3 finds this Delve from any folder.
							</p>
						{/if}
					</li>
					<li>
						<h4>Ask it</h4>
						<p>Paste this to the agent. It names this Delve, so the agent sorts this one:</p>
						<CopyText
							text={found.request}
							label="Copy the sentence"
							copied="Copied. Paste it to your agent."
						/>
					</li>
				</ol>
				<p class="muted">
					The sections appear here as the agent makes them. It sorts better with the project’s
					skill, which setup gives Claude Code and Codex; for another agent,
					<a href={README_ADDRESS} target="_blank" rel="noopener noreferrer">
						the README explains it
					</a>.
				</p>
			{:else}
				<p>Working out the commands for this Delve…</p>
			{/if}
		</section>
	{/if}
</div>

<style>
	.agent {
		scroll-margin: var(--space-16);
	}

	/* Open, the steps are under the sentence, across the page. */
	.agent:has(.steps) {
		flex-basis: 100%;
	}

	.agent > button {
		padding-inline: var(--space-4);
	}

	.agent:has(.steps) > button {
		margin-left: calc(-1 * var(--space-4));
	}

	.narrow {
		display: none;
	}

	@media (max-width: 40rem) {
		.wide {
			display: none;
		}
		.narrow {
			display: inline;
		}
		.agent > button {
			font-size: var(--size-small);
			min-height: var(--space-32);
		}
	}

	.started {
		margin: var(--space-4) 0 0;
	}

	/* Close under the button, so the two fit together on a laptop's window. */
	.steps {
		max-width: var(--measure);
		margin-top: var(--space-4);
		padding: var(--space-8) var(--space-16) var(--space-4);
	}

	h3 {
		margin-bottom: var(--space-8);
		font-size: var(--size-large);
	}

	ol {
		margin: 0;
		padding-left: var(--space-24);
	}

	li {
		margin-bottom: var(--space-12);
	}

	li::marker {
		font-weight: var(--weight-semibold);
	}

	fieldset {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-16);
		margin: 0 0 var(--space-8);
		border: 0;
		padding: 0;
	}

	legend {
		float: left;
		margin-right: var(--space-16);
		padding: 0;
		color: var(--color-muted);
	}

	.heard {
		border-left: 3px solid var(--color-border);
		padding-left: var(--space-12);
	}
</style>
