# diff delver: design

Status: draft for discussion. Nothing here is built yet.

This document covers what the tool does and why. How the code is written, tested
and committed is in the [developer guidance](DEVELOPING.md) and is not repeated here.

## 1. What it is

diff delver helps a human review a diff. An LLM agent sorts the diff into logical
sections and explains each one. The human reads, ticks off what they have reviewed,
comments, flags lines, and hands the review back to an LLM.

The agent organises and annotates the diff. The human does the reviewing.

### 1.1 The first principle: it must be easy

User experience comes before everything else in this document. diff delver has to
be intuitive, easy to use, and quick for anyone to pick up, including someone who
has never seen it and has not read any documentation.

When ease of use conflicts with a feature, with implementation convenience or with
the purity of the model, ease of use wins. A feature that cannot be made obvious is
cut or postponed.

What this commits us to:

1. **One step to start.** One command in a repository opens the browser on the
   current changes, with no arguments and no configuration. The package is not
   published to npm, so that command runs the newest release from GitHub, a small
   download with nothing to build; a local clone works too. With an agent, the
   user asks in their own words and gets a link back as the first thing.
2. **Nothing to learn twice.** Where GitHub's diff view already has a convention
   (colours, the `+` button on a line, the tick on a file), we use it.
3. **Plain words.** The screen never shows our internal terms. Section 8.5 lists
   what the reviewer sees instead.
4. **Always a next step.** Every screen shows where you are, how much is left and
   one obvious thing to do next. "Next unread" is always one click or one key away.
5. **Nothing hidden.** Every action has a visible control. Keyboard shortcuts and
   drag gestures are faster paths to something a button also does.
6. **Usable at once, never blocked.** The page opens immediately and works while
   the agent is still sorting, while sizes are being measured and with no agent at
   all. Waiting states say what is happening and how far along it is.
7. **No lost work, no ceremony.** Everything saves as you go. A review starts by
   itself when you write the first comment. Ticks, dismissals and resolutions can
   be undone. The only confirmations are for deleting.
8. **Errors that help.** Every error says what happened and what to do next, in a
   sentence a newcomer can act on.
9. **Sensible defaults, few settings.** The default view is right for most people.
   Options sit out of the way and are remembered.
10. **For everyone.** Fully usable by keyboard and screen reader, never colour
    alone to carry meaning, light and dark themes, readable on a laptop screen.

Section 8.1 says how this is designed in. The developer guidance says
[how it is checked](DEVELOPING.md#checking-the-experience).

### 1.2 Three rules of the model

Three rules shape the data model and the agent interface:

1. **The server owns the diff.** It reads the diff from the source itself. The agent
   never supplies diff content, only labels for it.
2. **Coverage is arithmetic, not trust.** Every changed line sits in exactly one
   bucket: a section, `Ignored`, or `Uncategorised`. The server computes what is left
   over, so an agent that skips something cannot hide it.
3. **Pointers, not content.** Whenever the agent refers to code (a note, an answer,
   extra context), it gives a path and line range. The server fetches and renders the
   code. Agent-written text is always shown as agent-written.

### 1.3 Design principles

How 1.1 is designed, on every screen. Each principle is followed by rules concrete
enough to check a change against. When two pull apart, the earlier one wins.

1. **Code first.** What surrounds the code is thin, stays put and never pushes it
   down.
   - On a Delve opened at the top, code or the agent's summary of it starts within
     the first third of a laptop's window and within the first screen of a phone's.
   - Around the code there are only the top bar, the outline and the dock (8.2).
2. **One next step.** A screen has at most one primary (green) button, and it is
   the next thing to do.
   - While anything is left to review it is the way to the next of it; when nothing
     is, it is finishing the review. It never goes away without a successor, except
     on a screen with nothing left to do.
   - A box being written in, a dialog or an open menu is a screen of its own for
     this rule. A click or tap outside a modal asks only the topmost dialog to
     close, just like Escape. It never confirms an action.
3. **One place for each job.** The top bar says which Delve this is and holds the
   tools; the outline says where you are and what is left; the dock holds what you
   have said. A thing is in one of them, not two.
4. **Say only what is unusual.** Normal states are silent: no "Open", "No changes"
   or "0 comments". An explanation appears where it is first needed, once. Settings
   are one press away, behind a control that names them.
5. **Three voices.** You, the agent and diff delver each look the same everywhere,
   so it is always clear who is speaking: yours in blue and headed "You", the
   agent's in violet and headed "Agent", diff delver's plain. Never by colour alone.
6. **One way for each thing.** One word for each idea (8.5), one component for each
   job, and one small scale of sizes, spaces, corners and colours.
   - The scale is in `src/app.css` and nothing outside it sets its own. Sizes: 12,
     13 (code), 14, 16 and 20 px. Spaces: 2, 4, 8, 12, 16, 24 and 32 px. Corners: 4
     px, 6 px and round. Weights: regular and semibold, semibold only for headings,
     a control's label and what a person must not miss.
   - A colour means one thing: green the next step, progress and added lines; red
     deleting and removed lines; blue you, links, focus and what is chosen; violet
     the agent; yellow what needs attention, and what is new since the last version.
     What only informs, and what divides, is neutral.
   - Buttons are of three kinds: primary (2) and plain, with an edge and a semibold
     label, and quiet, with neither. Among content a quiet button's label has the
     links' colour, so it never reads as plain text. A row of actions has at most one that is not quiet, beside the
     primary.
7. **Nothing moves, nothing is lost.** What arrives later takes no space from what
   is being read. Work saves as you go. Undoing is offered before asking; only
   deleting asks (1.1, point 7).
8. **Equal by pointer, keyboard and touch.** Everything works with each, from 390 px
   wide up. With a coarse pointer a control is at least 40 px tall, and the next
   step is within the thumb's reach. A key's hint is shown on the next step and in
   menus and the list of keys, not on every button.

## 2. Decisions so far

| Topic | Decision |
|---|---|
| Deployment | Local-first. One daemon on the reviewer's machine, no accounts. |
| Stack | SvelteKit (Svelte 5, TypeScript, `adapter-node`), as one package. |
| Distribution | Not published to npm. It is run from a built package attached to a GitHub release, or from a local clone. A release is made only by a workflow a person starts by hand, which runs every test before it packages anything. |
| Upgrades | Nothing upgrades by itself. A release asks GitHub at most once a day whether a newer release exists, anonymously and only while a setting allows it, and the pages and the command then say so with the one command that upgrades, `diff-delver upgrade`, which replaces the copy npx keeps with the newest release. |
| Sources in v1 | Local git and GitHub pull requests. A repository used with jj is read as the git repository it keeps. |
| Agent access | An MCP server plus an Agent Skill. Works with subscription models because the agent calls in; the server never calls an LLM. |
| Agent loop | Live queue: reviewer requests wait for an attached agent. If none is attached, the request can be copied to the clipboard. |
| Breakdown editing | Read-only in the UI. Reviewer-requested regrouping is out of scope for now. |
| Reviewed unit | A file's part within a section (a "slice"). |
| Tests | The agent records which lines are tests and which section they cover. The reviewer toggles between "with their section" and "separate". |
| Agent findings | Allowed as labelled notes, separate from human comments. |
| Diff updates | Carry over: unchanged lines keep their section, review state and comments. |
| Visual diffs in v1 | Image file diffs and snapshot-test images. |
| Review output | Clipboard, MCP tool, GitHub PR review, file. |
| A single review | One submitted batch of feedback against one revision. A report collects many. |
| Handing over | Submitting is the only way to copy or send a review, so every hand-over is recorded. No "copy draft". |
| Drafts | Private. No MCP tool returns an unsubmitted review. |
| Retention | Reports, reviews and snapshots are kept indefinitely for now. |
| Snapshot storage | diff delver's own git object store, one per repository. Nothing is written to the reviewed repo. |
| Line sharing | A changed line belongs to exactly one section. Other sections can cross-reference it. |
| Agent notes | Secondary: labelled, dismissible, hideable, and left out of exports unless promoted. |
| SQLite | Node's built-in `node:sqlite`. No native dependency. |
| Node | Reviewers need the current LTS line (Node 26 at the time of writing). The built-in SQLite module was checked on 26.13.1. |
| User experience | The first principle. Ease of use wins over features, convenience and model purity (1.1). |
| Disk usage | The UI shows roughly how much space each report takes, and what deleting it frees. |
| Codebase exploration | Declarations changed, go to definition and find references, by name, from tree-sitter's tags in the daemon, for the languages with a pack. No compiler, language server or build (8.7). |

## 3. Architecture

```
  agent (Claude Code, Codex, Cursor, ...)            reviewer's browser
        │ stdio                                            │ HTTP + SSE
        ▼                                                  ▼
  diff-delver mcp  ── HTTP ──►  diff-delver daemon (SvelteKit, 127.0.0.1)
  (thin stdio shim)             ├─ /mcp        MCP over streamable HTTP
                                ├─ /api, SSE   UI data and live updates
                                ├─ web UI      SvelteKit pages
                                ├─ core        snapshots, lines, coverage, review
                                ├─ sources     git │ github
                                └─ store       SQLite
                                       │
                                       ▼
                  diff delver's own git object store, one per repository
```

One daemon per data directory serves every report of it. It writes a lockfile
with its port and a random token. By default that means one per person; several
instances of diff delver can run side by side, each with its own (3.3).

Commands:

- `diff-delver` with no arguments opens the browser on the most likely diff: the
  uncommitted changes if there are any, otherwise the current branch
  compared with the main branch. If more than one is plausible, the browser shows
  a short choice instead of the command line asking questions.
- `diff-delver open <source>` opens a specific source: a range or a pull request
  URL.
- `diff-delver choose` opens a page for the repository it is run in, to choose
  commits or a whole branch to review (3.1). The start page links to it too, and
  so do a Delve's page and the list of Delves, for every repository a Delve was
  opened in (8.2).
- `diff-delver setup` connects the MCP server and the skill to the coding agents
  it finds on the machine and says what it did. One command, run once. Claude Code
  is given the server through its own CLI, at user scope, and the skill as a user
  skill; Codex a `[mcp_servers.diff-delver]` table in its `config.toml`, keeping
  every other byte and any settings the person added to the table, and the skill
  in its skills folder. An existing entry named `diff-delver` that runs something
  else is replaced, and what it ran is printed in full; a skill file setup did not
  write is never touched. `diff-delver setup --undo` takes out exactly what setup
  put in.
- `diff-delver mcp` is what agents launch. It starts the daemon if needed and
  proxies stdio MCP to `/mcp`, telling the daemon which folder it was started in.
  `/mcp` keeps no session, so when the daemon stops or is replaced the shim finds
  or starts it again and sends the message again; the agent never notices. Clients
  that speak HTTP MCP can connect directly.
- `diff-delver serve` runs the daemon in the foreground.
- `diff-delver --tailscale` serves the website on the person's tailnet too, from
  then on, and `diff-delver tailscale off` stops it (9.2).

### 3.1 Every source becomes two git trees

The core handles one shape of input: a base tree and a head tree in a git object
store that diff delver owns. Each source adapter reduces its input to that.

| Source | How it becomes two trees |
|---|---|
| git range or commit | Resolve the merge base and head commit. |
| git working tree or staged | Write a tree from a temporary index, so untracked files are included and `.gitignore` is respected. The new objects are written to diff delver's store, not the repo. |
| GitHub PR | Fetch the PR head and the base branch into diff delver's store, borrowing a local clone of the same repo, when it is a whole clone, so only what it lacks is downloaded. Base is the merge base, as GitHub shows it. Auth comes from `gh` or `GITHUB_TOKEN`. |

**Pull requests, as built.** A repository whose remote is on GitHub offers its
open pull requests on the choose page, asked of GitHub only when the person
presses the button, and `diff-delver open <pull request address>` opens one. The
pull request is fetched into diff delver's own store, borrowing the local clone's
objects so only what it lacks is downloaded, and nothing is written to the clone.
The sign-in is `gh`'s, or `GITHUB_TOKEN`, and is kept nowhere. A pull request
opens from any clone with a remote on its repository, and a clone of a fork lists
the pull requests of its `upstream` first. Opening it again, from any clone,
resumes the same Delve, whose versions all live in one store, and a push to it,
or a change of its base, is the Delve's next version, offered as any update is.
What it downloaded is kept in the store while its Delve exists, so an update asks
GitHub only for what is new, even from a clone that is out of date, partial or
shallow; a first open from a partial or shallow clone still downloads the history
it needs, once.
The page asks GitHub about that at most once a minute, or every five minutes
without a sign-in, and when GitHub says to wait, everything waits until it says.
A merged or closed pull request has nothing left to review, and the command says
so, or why one could not be opened, without opening a page. For now a pull
request opens only from a local clone of its repository; with no clone, and on
GitHub Enterprise, it does not yet. The agent reads its title and description as
quoted text. A pull request's Delve links back to it, "Pull request #7 on GitHub",
beside its repository's name on its page, in Your Delves and in Open another
Delve, by an address made from the pull request's
identity, never taken from GitHub's answers, which opens in a new tab.
Beside that link, a badge shows the last state GitHub reported, even when the
files have not changed. Draft is grey, Open green, Closed red and Merged purple,
each with its own icon and name. The choose page shows Draft and Open. Closing
a Delve and closing its pull request are separate actions.

**Linking a local Delve.** A reviewer who started locally can choose **More →
Link pull request…** and paste a GitHub address. The local repository must have a
remote for that repository. The pull request must be open (a draft is fine) and
have no other open Delve. Its merge base and head must have exactly the two file
trees of the current version, even if those changes were uncommitted when it was
saved. A mismatch leaves the Delve alone and says which side differs. Linking
keeps its address, version, sorting, ticks, draft and history. It posts nothing.
From then on the Delve follows the pull request, and opening the local changes
again starts a separate Delve.

**PR comments.** A pull request’s Delve counts posted comments in its header
and names Codex and Claude when their GitHub bot accounts have written. The
count opens a read-only list, newest first, of conversation, reviews with text
and comments on code. It stays separate from the reviewer’s draft. A comment on
a line goes to it only when GitHub still places it on the commit of the current
version and the reader is on that version. Current line comments also expand below the last line of their range in the diff.
Both views format Markdown, including lists, emphasis, quotations and code. Raw
HTML stays text, images keep their descriptions, and links within the body stay
inert. Every comment links back to GitHub.
The list loads once on opening a version and again on **Refresh**, never while
reading the Delve as of a finished review. It checks up to 300 entries of each
kind and says when there are more or GitHub could not answer.

**Choosing commits.** The choose page lists a repository's branches and, for the
one chosen, its commits, newest first, each with when it was made and how many
lines and files it changes. What a person picks there is always one of the sources
above, because a diff is between two points in history:

- One commit ticked is the `commit` source, named in the report by its short id and
  subject.
- Two or more are always one unbroken run of commits next to each other: ticking a
  second commit takes in every commit between the two, and unticking one in the
  middle keeps the newer part and says why. A run is a `range` from the parent of
  its oldest commit to its newest, written as commit ids, so it never moves. From
  the repository's first commit, the range starts at git's empty tree. Its name,
  how many commits it is and the subjects of its oldest and newest (8.5), is read
  once when it is opened and kept with the report. Commits that are not next to
  each other are not offered as one diff.
- A whole branch is the branch compared with the main branch, the same `range` the
  no-argument start opens.

The list is the branch's first-parent history, so it is one line and any run in it
is a valid pair of points; a merge is one row, with its size against its first
parent. One branch is the main branch, the one every count and comparison names
(`origin/main` when the remote has one), and the list marks where the chosen branch
left it. History is read a page at a time, never whole.

Whether the local copy is out of date is known offline only as when it last fetched,
which the page always shows. What the remote has now needs the network, so it is a
button: it asks the remote which commits its branches are at (`git ls-remote`) and
says which branches have commits this copy has not fetched, with the command to
fetch them. diff delver never fetches, because a fetch writes to the repository,
and it makes no network call the person did not ask for.

This buys three things:

- A snapshot is immutable. A working-tree review does not shift while files are
  edited underneath it.
- One diff command for all sources, so line identity is consistent: git's
  plumbing (`diff-tree`) with every option pinned (histogram algorithm, rename
  and copy detection, full object ids), so the result does not depend on the
  reviewer's git configuration.
- Any file in either tree is readable, which is what makes exploring non-diff code
  work the same way everywhere, including for a PR with no local checkout.

### 3.2 The snapshot store

Snapshots must outlive the reviewed repository's garbage collection, and reports
are kept indefinitely. So diff delver keeps its own bare git store per repository
in its data directory and never writes to the repo being reviewed. The one
exception is the person's own filters: a snapshot of uncommitted changes runs
`git add` with their settings, so a clean filter that keeps its own copy in the
repository, as Git LFS does under `.git/lfs`, writes it there, as it would when
they add the file themselves.

diff delver's own data folder may be inside the repository being reviewed. A
snapshot of uncommitted or staged changes then treats it as if nothing in it had
changed since the last commit: untracked files, changes and deletions there are
never part of a diff, so what diff delver writes there is never a change, and the
files a commit put in it stay as the commit has them. A data folder that is the top
of the working tree is refused for uncommitted changes, since nothing in the working
tree could then be a change; commits and branches still open, and the start page
offers them.

- For a local source, the objects reachable from the two trees are copied into the
  store. History is not copied.
- Each snapshot is pinned by a ref inside the store. Deleting a report removes its
  refs and lets the store collect the objects.
- Git stores content by hash, so successive snapshots of one repository share
  everything that did not change.

The cost is disk space and a copy step that takes longer on large repositories.
Both trees are whole, so opening any file and searching the tree keep working for
as long as the report exists.

Every source offers the same three things:

- **A fingerprint**, cheap to compute, for noticing that the diff may have changed.
  It is not the trees themselves: for a working tree those cannot be known without
  taking a snapshot. It may raise a false alarm, so a new snapshot's trees are
  compared with the old ones before the reviewer is told anything changed.
- **A snapshot**: the base and head trees written into diff delver's store.
- **A description**: the source in plain words, plus what is specific to it (a pull
  request's title and description, commit messages), and anything
  that could not be included, which the reviewer is shown.

A patch-file source does not fit this shape (no surrounding content). It is out of
v1.

### 3.3 Instances

Several diff delvers can run on one machine at once, each apart from the others:
the person's everyday one, and one for each copy of diff delver being worked on.
Each is an instance, with a data folder, a daemon and a port of its own,
and none ever stops, replaces or reads another.

- **The default instance** is what `diff-delver` gives with no name: the
  machine's default data folder, port 12321 and, when it is turned on, the
  tailnet (9.2).
- **A named instance** is asked for with `--instance <name>` on any command, or
  `DIFF_DELVER_INSTANCE`: lower-case letters, digits and hyphens, at most 32. Its
  data folder is `instances/<name>` in the default one, and its port is its own,
  worked out from its name between 12322 and 12999, so its links keep working
  across restarts; when that port is taken it takes a free one for that run and
  says which, as the default instance does. `diff-delver setup --instance <name>`
  gives agents its MCP server as `diff-delver-<name>`, and writes the skill only
  where there is none, since every instance's agents share it.
  `--data-directory` still names any folder, as an instance with no name and a
  free port, and is refused beside `--instance`; given the default data folder,
  or a named instance's, it is that instance.
- **A copy being worked on gets one by itself.** A build that is not a release,
  made in a linked git worktree or a secondary jj workspace of diff delver,
  defaults to an instance named after its folder (a folder named `default`
  gives `default-copy`), so trying a change never touches the person's own diff
  delver; the main checkout's build, and every release, default to the default
  instance. `--instance default` asks for the default instance anyway. Such an
  instance runs until stopped: `diff-delver stop` from its build stops it.
- **Instances are listed and removed by the command.** `diff-delver instances`
  lists every instance, the default one first, with whether its daemon runs and
  on which port, about what its folder takes on disk and, for a named one, the
  copy of diff delver that last ran it, which its daemon records when it starts
  for a build that is no release, and whether that copy's folder is still
  there. An instance with no record says so and is never called gone, and the
  list ends with the one command that removes those whose copy is gone.
  `diff-delver instances remove <name>...` stops each one's daemon as
  `diff-delver stop` does, its service with it, then deletes its folder. It
  never removes the default instance or anything outside `instances/<name>`,
  and leaves a folder whose daemon will not stop, or is there but does not
  answer, as it is.
- **Each says which it is.** The command names a named instance in what it
  prints, the header and a Delve's bar name it beside the build, and its log
  says it when the daemon starts.
- **A daemon outlives whatever started it.** Where the person's session has
  systemd, the command starts the daemon as a user service of its own, named
  after its instance, not as a process of the command, the agent or the
  terminal that ran it, so a coding agent's session or a terminal that ends,
  however its tools end it, leaves the daemon running. Elsewhere it is started
  in the background as before. Two commands starting the same instance at once
  end up with one daemon, which both use. The command only ever stops, or waits
  for, a service it started itself for the same data folder; one of the same
  name that is not diff delver's, or is diff delver's for another data folder,
  is reported, never touched, and the daemon is then started in the background
  as elsewhere. A browser the daemon opens is started in a scope of its own,
  apart from its service, so stopping or replacing the daemon does not close
  it; where systemd will not make that scope, the browser is started as it is,
  and may then end with the service.

## 4. The diff model

### 4.1 Lines are the unit

The smallest unit is a changed line: one added line or one deleted line. Context
lines belong to nobody. A file whose change has no lines (pure rename, mode change,
binary file, image, empty file) has a single file-level unit instead.

A file also has a file-level unit, beside its lines, whenever something about the
file itself changed: its name, its mode (such as becoming executable) or its kind
(a file becoming a link). Those changes matter, a line-by-line reading cannot show
them, and so they are sorted, shown and ticked like any other change.

Call these units **change lines**. Each one is addressed by file, side and line
number, which is stable within a snapshot:

```
src/auth/session.ts  +40..+62     added lines 40 to 62 of the new file
src/auth/session.ts  -38..-45     deleted lines 38 to 45 of the old file
assets/logo.png      file         the file-level unit
```

Each change line has:

- a **bucket**: one section, `Ignored`, or `Uncategorised`. Exactly one.
- a **role**: `code`, `test` or `snapshot`.
- a **reviewed** mark, set only by the human.

Assignments are stored as line ranges, not as a row per line.

One diff is read whole, up to 256 MiB of git's output, which is millions of
changed lines, far more than anyone reviews at once. Changes larger than that
are refused when they are opened, with what to do instead: review them in
smaller parts, such as one commit or a few at a time. An update, the changes
since a review or a comment's change that would need more says so, and the
Delve keeps the version it has; to review the changes as they are now, the
reviewer deletes the Delve and opens them again as a new one. Comparing two
versions reads the lines of only the files their diffs touch, so a large change
elsewhere in the repository costs only git's list of the files it changed.

### 4.2 Buckets

- **Sections** are created by the agent. Each has a title, a Markdown summary, a
  position in the reading order and, seldom, what to look for in it (7.4).
- **Ignored** holds everything that is deliberately not reviewed. Each entry records
  who put it there and why: a built-in rule (lockfile, `linguist-generated` in
  `.gitattributes`, vendored path, minified file), a project pattern from
  `.diff-delver.toml`, or the agent with a written reason. `linguist-generated`
  cannot be told from a path, so the server reads the attributes of the head tree
  and passes the matching paths to the model.
- **Uncategorised** is owned by the server. It holds whatever nobody has assigned.
  It is always visible in the UI when non-empty.

With no agent at all, everything sits in `Uncategorised` and the tool is still a
working diff viewer with review tracking.

### 4.3 Slices

A **slice** is one file's change lines within one section. A file split across
three sections has three slices. Slices are what the reviewer sees and ticks.

When a slice is drawn, a hunk may contain change lines that belong to a different
section. The slice shows its own lines with up to three unchanged lines around each;
the rest of the hunk, other sections' lines and the unchanged lines between them, is
folded into one row that says how many changed lines it holds and where they are
shown, as a link, with **Show them here**, which draws them in place, muted, and
**Hide them here** again. A short run, at most two changed lines with nothing
unchanged between them and the slice's own, is not folded: it is drawn muted, with
its section's name as a small, quiet link at the end of its first line. Rows that
hold only unchanged lines fold as any others do (8.3). A search match, a go-to or a
comment on a folded line opens its fold. Other sections' lines never count towards
this slice.

Every other line of another section that does not touch the slice's own is folded,
however few there are. Folds next to each other become one: what lies between two
runs of the slice's own lines, or above its first or below its last, whether other
sections' lines, whole hunks of theirs or unchanged lines, is at most one row, which
says how many lines it holds, how many of them are changed and where those are
shown. Opening it shows what it holds, with the folds inside it as they would be on
their own. A stretch of only unchanged lines stays the row of unchanged lines (8.3).

A changed line has one home. When it also matters to another section, the agent
adds a cross-reference there: a path and line range that the UI shows as a link to
the line in its home section. A section's cross-references are listed under its
summary, under "See also", each naming the file, its lines and the section they
live in, and each goes to those lines there as the link on muted lines does.
Cross-references do not affect coverage or ticks.

The agent may split a run of adjacent `-`/`+` lines between sections. The server
allows it and reports it as a coverage warning, because it usually reads badly.

### 4.3.1 Reading order within a section

By default a section's slices are read in path order. The agent may instead give a
section a **reading order**: a list of steps, each a file, or some of a file's
change lines in that section, so the order follows the code rather than the
alphabet: a class's definition before its first use, a type before the function
that takes it, the change before its test. A file's lines in one section may be
spread over several steps, as the reading needs; each step is drawn as a part of
its own and ticked on its own, and the file's other lines in the section are folded
or muted, as another section's are, with a link to their step.

Each step may carry a short note from the agent, a sentence or two that says what
it holds and why it comes here. Notes are agent-written and shown as such,
quieter than the section's summary; they guide the reading and never judge the
code.

Lines of the section that no step names follow the steps, in path order, so
nothing is ever left out of the reading. A reading order is part of the sorting:
it is set on the version the agent read and carried to the next version with the
lines it names, as cross-references are; a step whose lines are all gone is
dropped, and new lines go after the steps until the agent orders them.

### 4.4 Tests

The server guesses `role: test` from path conventions and project patterns. The
agent can correct it per file or per line range, which covers in-file tests such
as a Rust `#[cfg(test)]` module.

The agent assigns test lines to the section they cover, like any other line. Tests
that cover nothing in particular go in a section of their own.

A part whose changes are all tests carries a **Test** chip by its path, or
**Snapshot** when they are all snapshots, in every view, so a test is never taken for code.

The reviewer's choice, in **View** and on `T`, is then a pure view change, remembered
as the other view settings are:

- **Tests with their section** (the default): slices appear where they were assigned.
- **Tests apart**: every `test` and `snapshot` line that sits in a section is lifted
  into a `Tests` group after the sections, sub-grouped by the section it came from, in
  the same order. In the outline `Tests` is a heading over those sections; in the main
  pane each is headed "Tests: *Session expiry*", and links to its section. A section's
  summary, and what to look for in it, are shown once: with its code, or with its
  tests when it has no code, and a section whose tests were all it had is not listed
  by itself. Both wait to be read while its code or its tests do, and your questions
  about a section go with them. Test lines
  that are ignored stay where they are. So do those not sorted yet, so "not sorted
  yet" always means the same thing, but its files that are all tests come last in it,
  which makes the choice useful on a diff no agent has sorted.

The underlying assignment does not change, and neither does review state: switching
keeps every tick, comment and flag, and the reader's place. The choice is offered only
when the diff has tests.

**A diff's size counts tests apart.** Wherever a diff's size is shown in lines,
the lines with the role `test` or `snapshot` are counted beside the rest and not
in it, so the main count is the code to read and the two add up to the whole.
On a Delve the stored role counts, so an agent's correction changes it; before
there is a Delve, as on the choose page, the same path rule the first version
uses decides. Binary files have no lines, so the size also says how many binary
files are added, removed and changed, with their sizes in bytes, on a Delve's
page, in the list of Delves, from the command and for each commit and run on the
choose page. A file counts as binary by its bytes alone, never by the
repository's attributes, so the choose page and the Delve opened from it agree;
where a size could only be had by downloading, the choose page leaves the binary
files unsaid.

## 5. Review state

All of it belongs to the human. No MCP tool can write it. Section 6.3 covers how
this state is grouped into reviews.

- **Reviewed.** The UI ticks a slice. Underneath, the mark is stored on each change
  line. A slice is ticked when all its lines are marked; a file when all its slices
  are; a section likewise. Storing it per line means a diff update moves review
  progress with the lines instead of discarding it.
- **Threads.** Anchored to a line range on either side of a file, or to a file, a
  section or the whole report. The anchor may be a line outside the diff, in any text file of either tree (8.7).
  Kinds:
  - `comment`: human text on a range.
  - `flag`: a one-click "look at this again" marker, with optional text.
  - `note`: agent-authored, with a label of `possible bug`, `risk`, `question` or
    `info`. Notes are secondary to the human's own reading. They are visibly
    marked as agent-written, can be dismissed one by one or hidden all at once,
    and are left out of a submitted review unless the reviewer promotes them.
    As built, notes are kept apart from the draft and belong to the version
    they were written on. An update carries a note to the new version, as the
    reviewer left it (waiting, dismissed or promoted), only when its lines are
    kept as a reviewed mark would be (6.2, step 3); a note on code that changed,
    or that has changes beside it, stays with its own version, since the
    agent's reading of that code may no longer hold. A version made by an
    update says how many notes the reviewer left waiting on the version before
    that it did not carry, since their code changed. Promoting one makes a
    draft comment of the reviewer's that quotes the agent's words and says
    they came from a note, which the reviewer can then edit. Dismissed notes
    come back all at once.
  - `request`: a question or instruction for the agent (section 7).
- **Progress** counts slices and lines reviewed, per section and overall. `Ignored`
  is excluded from the total and shown beside it.

## 6. Reports, revisions and reviews

Three things nest inside each other:

- A **Delve** follows one source over time, such as a pull request. The data
  model and MCP API call it a **report**.
- A **revision** is one frozen state of that report: a snapshot of the diff plus
  the breakdown of it into sections.
- A **review** is one round of human feedback, submitted as a batch against one
  revision. A report collects many reviews, the way a pull request does.

```
report  owner/repo#123
├─ revision 1 ── review 1 (submitted: 5 comments, 2 flags, 14 of 20 slices)
├─ revision 2 ── review 2 (submitted: 1 reply, 3 resolved)
└─ revision 3 ── review 3 (draft)
```

### 6.1 Reports

A report's identity comes from its source:

| Source | Identity |
|---|---|
| GitHub PR | host, owner, repo, number |
| git range | repo and the two ends as written, e.g. `main...feature-x` |
| a single commit | repo and the commit as written |
| git working tree or staged | repo and worktree path |

An end written relative to where a worktree is, such as `HEAD`, means a different
commit in each worktree, so the worktree is then part of the identity too.

A report is **open** or **closed**. `create_report` on a source with an open report
resumes it. On a source whose last report is closed, it starts a new one. This
matters most for working-tree reports, where the same source holds unrelated work
from one day to the next.

A report never closes under the person reading it. When its source has nothing left
to review (the changes were committed, merged or discarded, or the PR was merged or
closed), the page says so in a banner, keeps showing what was being read, and
offers the next step: close it, or open what the changes became, such as the commit
they went into. It closes when the reviewer closes it, or when its source is next
opened and has nothing to review.

Closed reports stay in the list and stay readable.

### 6.2 Revisions

When the source changes (new commit, amended commit, force-push, edited working
tree), the UI shows a banner. The update is applied when the reviewer asks for it,
never under them while they read: either they press **Update** on the banner, or
they run the command for that source again, which is itself a request to see the
files as they are now. Either way the page then says what the update changed: how
many files changed, how many lines are new to review, and that ticks and comments
on unchanged lines were kept.

A revision can be edited by the agent until a review is submitted against it. After
that it is frozen. If the agent changes the breakdown afterwards, for example to
sort lines that were still uncategorised, the server makes a new revision on the
same snapshot. A submitted review always points at the breakdown the reviewer saw.

Applying an update creates a new revision:

1. Take a new snapshot.
2. Decide which lines are the same line as before. A line is the same when git's
   own comparison of the two versions leaves it unchanged: the two heads for added
   lines, the two bases for deleted lines, following renames. Only edits elsewhere
   may have moved its number. A line made only of punctuation or white space, such
   as a lone brace, keeps its state only when a line with real content beside it in
   the same change kept its state too, so such lines are never matched across
   unrelated code. When in doubt a line counts as new: a wrong "reviewed" would
   hide code from the reviewer, and a wrong "new" only costs a second look.
3. Matched lines keep their bucket, role and thread anchors. A matched line keeps
   its reviewed mark only when nothing within three lines of it, in the diff as
   the reviewer reads it, changed between the two versions: a line added, a line
   removed, or an edit to the unchanged lines shown around it. Familiar lines that now sit
   inside changed code, such as an unchanged error check under a replaced call,
   are read again in their new surroundings. The agent's notes are carried by
   the same rule, all of a note's lines, and every change line shown between
   its first and last, or none, keeping the state the reviewer
   gave them, so a note dismissed once is not brought back by an update or by
   the agent writing it again.
4. Unmatched new lines go to `Uncategorised`, marked "new since revision N". An
   attached agent is told there is work to sort.
5. Threads whose lines disappeared are kept and marked outdated, with the old code
   quoted.

A slice with a mix of reviewed and new lines shows as partly reviewed, with a
filter for "only what changed since I reviewed". What changed since a review, as
code before and after, is the comparison in 6.5.

### 6.3 Reviews

A review is a draft until it is submitted. A report has at most one draft. It
starts on its own with the first comment, flag or resolution after the previous
submission. Submitting freezes it and the next action starts the next one.

A review can be submitted at any point, including with slices unread. Small,
frequent reviews are the expected way to work with an agent that is fixing things
as you go.

A review can also be submitted with nothing in it, as a mark of where the reviewer
got to: it records the revision it was submitted against and a copy of the
reviewed marks like any other, so the next round can read only what changed since
it (6.5).

What belongs to a review:

- comments written during it, including replies on threads from earlier reviews
- flags raised and flags cleared
- threads resolved
- agent notes promoted
- an optional summary and verdict

What does not:

- **Reviewed marks.** These accumulate on the report: they are stored with each
  revision and carried forward to the next, so the report's progress is that of
  its current revision. The review records a copy of them at the moment of
  submission.
- **Requests to the agent and its answers.** These are conversation, not feedback
  to the author. They stay on the report unless the reviewer promotes one.

A submitted review is a self-contained record:

- the revision it was submitted against
- each item with its anchor and the quoted code, captured at submission
- coverage at submission: reviewed ranges, unread slices, uncategorised count
- the exact export text that was handed over
- a delivery log: copied, saved to a path, posted to GitHub (with the review URL),
  fetched by an agent

Threads outlive reviews. A thread belongs to the report and is re-anchored across
revisions; each message in it belongs to the review it was written in. In a later
review an earlier thread is **open**, **changed since** (its lines changed in a
newer revision, so it may have been addressed) or **resolved**. The reviewer
resolves it or replies, and that action is part of the current review.

**Threads, as built.** A finished review's comments and flags become threads of
the Delve. Each is followed to every later version when that version is made,
through git's diff of its side: unchanged lines move to their new numbers, a
rewritten line moves to the line that replaced it and counts as changed, lines
inserted inside its range join it, and a thread whose lines are all gone, or whose
file is, or that cannot be followed, is kept and shows the code it was on; a
thread is never hidden. A thread on removed lines also
counts as changed when the later version no longer removes them. In a later
version a thread is **Resolved** if the last review to resolve or reopen it
resolved it, else **Code changed since** if its lines changed after anything was
last said or done on it, else **Open**. Replies and resolutions count from the
version they were made on. A reply is a draft comment on its thread, one per
thread; resolving, reopening and taking either back belong to the draft and are
checked at finish as comments are. Threads are drawn at their lines, apart from
the draft's comments; the list above the diff counts them ("From earlier reviews:
1 open, 1 code changed since"), goes to each, and draws in full those whose lines
or whole file are no longer in the version shown, with Reply and Resolve; `p` goes
to the next open one. Only a browser that may read reviews is shown them.

Drafts are private. No MCP tool returns an unsubmitted review, so an agent never
acts on half-written comments. For now, draft comments stay at their original
file, side and line range when a Delve is updated, until they are finished. The draft lists them with
the version they were written on. A saved comment's lines never change; its words
can be edited, and it can be deleted, from a page that shows the current version.
A comment's id is never given to another, and a change or deletion says which
edit of the comment the page saw, so a second tab cannot overwrite the first
unseen.
If the Delve changes before a comment is saved, its words stay in the open page
and wait for the next line the reviewer presses, or until the reviewer discards
them. Nothing typed is lost to a refused save, an update, or an agent sorting the
diff again.

### 6.4 History

- **Reports list** (`/`): every report with its source, state, last activity,
  review count and approximate size, filterable by repository.
- **Report timeline**: revisions and reviews in order, as in the diagram above,
  with each snapshot's approximate size.
- **A past review** opens read-only and shows the export text, each item against
  the revision it was written on, each thread's status today, and the delivery log.
  Any destination can be used again from here.
- **As of this review**: the report as it stood at submission, with that revision's
  diff, breakdown and reviewed marks.

**As built.** A Delve's history is a page of its own, linked from its rail once it
has a second version or a finished review: versions and reviews oldest first, each
version with when it arrived and what its update did, each review with what it
held, how far it had got, how it was handed over and its threads' status today.
Snapshot sizes are not shown yet. A past review's page has the text handed over
with Copy again, each comment, flag, reply and resolution against the version it
was written on, and links to the reviews either side. "As of review N" is the
Delve's page on that review's version with the marks it copied, its own comments
and the earlier threads as they stood when it was finished, and nothing that can
be changed; the agent's notes and questions are those it had by then, while the
sorting, the overview and the summaries are as they are today, which the page
says. The delivery log keeps each way a review was handed over, posted to GitHub
with its link, copied and read by an agent through `get_review`, with the first
and latest time and how many times; saving to a file is not built.

Reports, reviews and their snapshots are kept indefinitely for now. Nothing is
removed until the reviewer deletes a report.

Because a review stores its quoted code and export text, it would stay readable
even without its snapshot. That leaves room for a retention rule later (drop the
snapshots of old closed reports, keep every review) without changing the model.

### 6.5 Changes since a review

A second round of review asks one question first: what did the author change
since I last looked, and in answer to what I said? A version's own diff cannot
answer it. It shows the whole change against the main branch again, marks lines
new only since the version before, and never shows what a line was. So a Delve
can be read as **the changes since a review**: the code as it was in that
review's version against the code as it is now, the author's changes alone.

**What the reviewer sees.** When a Delve has a finished review and has been
updated since, a line under the bar says what happened since it, in words, and
offers the comparison: "Since your review 1: rebased onto main, then changed. 3
files changed; the code of 2 of your comments changed." with **Show changes since
review 1**. How the source moved is said where it can be told: rebased onto a
newer main when the base moved, new commits when the earlier version's head is
in the new one's history, and otherwise only that it changed. The base is named
where the Delve knows it, a pull request's base branch or the main branch a branch
is compared with ("rebased onto main"), and is otherwise "a newer base". When the
earlier head is in the new history and the base moved too, as when the main
branch is merged into the branch, it says both: "main merged in, then changed".
Uncommitted changes whose commit moved on, as when some of them were committed,
say "on a newer commit, then changed". When the review was finished before the
last update, the line takes the update's place: it keeps saying, after its own
sentence, what that update brought and what became of the reviewer's ticks
("In this update: 1 change new to review. All 5 changes you had marked as
reviewed are still marked."). How many of the reviewer's comments' code changed,
and the way to the first of them, are said only from the latest review, from
which a thread's status is measured. The line, and **Compare with**, are offered
only on the current version, where the changes since can be shown. The same is
in the View menu, with `C`, as long as the Delve has an earlier version.

**The comparison is a view of the Delve**, as putting tests apart is, not a page
of its own. Its sections, reading order, summaries, comments, threads and dock
stay as they are; what changes is what each part draws:

- Only files the author changed since the review, in the sections and order of
  the current version. A file the author changed back to what it was is listed
  too, since a reviewer who asked for a change may be looking for it.
- Each part draws the file as it was in the review's version against the file as
  it is now, unified or side by side as the reviewer reads code, coloured, with
  the unchanged lines between folded away as they are in a diff. The two sides
  are named by where they start, "Review 1" or "Version 2", and "Now", in an
  image's captions, a binary file's sizes and everything read out about the
  lines; a comment's lines are still named by its version's own sides, since
  they are in its diff.
- The threads of earlier reviews are drawn at their lines in the current code,
  on the side that is now, so a comment and the change made in answer to it read
  together. After a rebase the earlier side is the merged code (see **The
  author's changes alone** below), whose line numbers are no version's. A thread
  whose code changed is among the first things shown, and one on lines the
  current code no longer has is in the dock's list, as in the whole diff.
- Files of the change that changed only because the base moved are not among
  them. They are folded under one line that says how, as the line under the bar does ("Changed
  only by the rebase onto main (4 files)", "Changed only by merging main in",
  "Changed only by the commits under the changes"), closed to start with, which
  opens them. These, and a file the author put back as it was, listed after
  the sections, are drawn as a part is but read only: coloured, an image as
  pictures and a binary file by its sizes. A file the base changed that is in
  neither version's diff is not
  the author's and not the reviewer's, and is not shown.
- A change to a file's name, mode or kind, and a binary file or an image, is
  shown as it is in the diff, in words or as pictures, earlier against now; its
  tick is the current version's tick for that file's change, when it has one.
- The outline and the progress count only what changed since: "4 of 9 changes
  since review 1 reviewed".
- **Show the whole diff** goes back to the current version's diff, keeping the
  part the reader is in, as putting tests back does.

**Since when.** The comparison starts from the last finished review, since that
is what the author was answering. **Compare with** in the view's line and in the
View menu offers every earlier version and finished review, newest first, each
with when, but a review finished on the current version, which has nothing since, and the History page gives each earlier version and review **Compare
with now**. Before the first review, the previous version is the default. The address
includes the active comparison, so a reload, Back and a copied link keep it.

**Switching while reading.** When there is an earlier version, **Whole diff**
and **Since review 2** (or **Since version 1**) stay beside the review progress,
in the Sections row on a phone. The selected side is highlighted. The arrow
opens the other available starting points with their dates. Choosing one shows
that comparison immediately. The switch, the View menu and `C` all use the same
choice, remembered in this tab for this version of the Delve.

On first switching, keep the same current line in view where possible, then
the nearest visible change in that file. The earlier side can refer to different
code in each view. If the file is absent, move to a nearby file. Keep the place
in each range independently while the page is open, so switching back returns
to the file and offset the reviewer left.

**The author's changes alone.** When the branch was not rebased, the two
versions' bases are the same tree and the comparison is the diff between their
heads. When it was, that diff also holds everything the main branch gained in
between. So the daemon first applies the base's change to the earlier version's
head, as git would merge it, in the store and never in the repository, and
compares the result with the new head: what is left is what the author did,
including how they resolved conflicts. Where that merge does not apply cleanly to
a file, that file is compared head to head instead and says so ("Compared as it
was and is: the rebase changed lines close to the author's"). Nothing of the
author's is hidden: a file of the change is either among the author's changes or
under the rebase's line, except one the merge did not apply to whose code is as
it was in the review. There is nothing in it to compare, and what the author kept
out of the base's change to it is in the whole diff, as a change of theirs.

**Ticking.** Ticking a change in the comparison marks it reviewed in the current
version: a changed line there that is a change of the current version's diff is
that change, and its tick is the same tick, so a second round can be finished in
the comparison alone and the whole diff agrees with it. A line the author put
back as it was on the main branch is no change of the current version and has
nothing to tick; it says so. Comments are written on the current code, as
anywhere else; the earlier code is read only.

**A thread's change.** Wherever a thread of an earlier review says "Code changed
since", in the comparison or in the whole diff, **Show the change** draws its
lines as they were when it was written against what replaced them. A thread on
lines the change removes is about whether the change still removes them, so it is
drawn against what now stands there: its lines as they were before the change,
against the code of the version shown at their place, with what became of them
("In this version: 1 line no longer removed, 2 still removed."), or, when none is
removed any more and nothing near them changed, only that. Only when the main
branch changed those lines is it drawn as the code before the change, then and
now, saying whether this version still removes them or the main branch has
removed them itself.

Not in this round: comparing commit by commit, as `git range-diff` does, since only
a pull request's commits are kept in the store; keeping a mark when the only edit
near it came from the rebase; and telling the agent what changed since the review
it acted on.

## 7. The agent interface

### 7.1 MCP tools

Reading:

| Tool | Purpose |
|---|---|
| `create_report(source?)` | Snapshot a source of the repository the agent was started in and return the report id, an address for the person, file counts and what was auto-ignored. Calling it again for the same source returns the same report, brought up to date. With no source it opens what the no-argument command would, or lists the choices. |
| `list_reports()` | Find reports to resume. |
| `get_manifest(report, cursor?)` | A summary, the sections in reading order, then every file with status, line counts, hunk ids, guessed role and current buckets, paged. Read first. |
| `get_diff(report, files?, only_uncategorised?, cursor?)` | The diff as labelled text (`+40`, `-38`, hunk ids), paged by size, each file starting with its declarations changed (8.7). |
| `get_file(report, path, side?, lines?)` | Lines of any file from either tree, for context, a thousand at a time; a folder's path (`.` for the root) lists what is in it. No file larger than 8 MiB is read. |

Writing:

| Tool | Purpose |
|---|---|
| `set_overview(report, version, markdown)` | What the change does, in reading order. |
| `upsert_sections(report, version, sections[], order?, remove?)` | Create, retitle, summarise and reorder sections, set what to look for in one (7.4), set each section's cross-references to lines that live elsewhere, and remove sections that hold nothing. A report has at most 50 sections. All or nothing. |
| `assign(report, version, items[])` | Put change lines in a section or in `ignored` (with a reason), and optionally set a role. An item names a file, a glob, hunk ids or line ranges. Returns what each item took, what it moved out of another place, what was rejected and how many lines remain. |
| `set_reading_order(report, version, section, steps[])` | A section's reading order (4.3.1): each step a file, or line ranges of a file, already in that section, with an optional short note. Replaces the section's order; an empty list goes back to path order. All or nothing. |
| `get_coverage(report)` | What is still uncategorised, plus warnings: empty sections, oversized sections, split change runs, tests with no section. |
| `add_notes(report, version, notes[], replace?)` | Labelled agent notes on changed line ranges, at most 50 a call and 100 waiting on a version (those the reviewer dismissed or promoted do not count). A note the version already holds is passed over, so a retry adds nothing and a dismissed note stays dismissed; `replace` removes the version's notes the reviewer has not dismissed or promoted. An update carries notes to the new version, as the reviewer left them, while their lines and those beside them are unchanged (6.2). |

Live loop and review:

| Tool | Purpose |
|---|---|
| `wait_for_requests(report, timeout?)` | Long-poll. Returns reviewer requests, or an idle status when the timeout passes. Also reports "diff updated" and "review submitted". |
| `answer_request(request, body, references?, version?)` | Reply in the thread. `references` are path and line ranges that the server renders as code excerpts, at most ten of forty lines each, read from the Delve's current version, as `get_file` and `get_diff` read it; `version` is the one the agent read, the version the question was asked on when left out, and the call is refused when it is not the current one. |
| `get_review(report, review?)` | A submitted review by number, the latest by default: comments, flags, promoted notes and threads still open from earlier reviews. Same content as the clipboard export. |

`assign` example:

```json
{ "report": "r_7f3", "items": [
  { "section": "session-expiry", "file": "src/auth/session.ts", "lines": "+40..+62,-38..-45" },
  { "section": "session-expiry", "file": "src/auth/session.test.ts", "role": "test" },
  { "section": "ignored", "glob": "fixtures/recorded/**", "reason": "Re-recorded HTTP fixtures" }
] }
```

The daemon remembers, in memory only, when a server started in each folder last
sent a message and when a tool call last named each report. That is all a Delve's
page is told about agents (8.2): when one was last heard from, and where. A tool
call is never refused or slowed by it, and a restart forgets it.

An item with only a file or glob takes whatever in it is still uncategorised, which
keeps large diffs cheap: assign whole files where that is right, and spend line
ranges on the mixed ones.

A line range takes the changed lines inside it. It may span unchanged lines, so
`+40..+62` works when a few of those lines are context. An item is refused only
when all its ranges together contain no changed line, and the refusal names the
nearest changed lines. A range that matches nothing inside an item that otherwise
takes something is reported back but does not refuse the item, so an agent that
copies both sides of a hunk heading for an addition-only hunk still succeeds.
Every answer says how many lines each item took and, when it took none, why.

If a changed path on either side is not valid UTF-8, diff delver stops and
names the path with its invalid bytes escaped. The reviewer can rename it or
choose another comparison. A path read from an existing snapshot is still
shown with its odd bytes escaped, and with characters that cannot be seen written
as escapes, as on the page; an agent is shown it as a JSON string whenever it
holds one. Every tool that takes a path accepts any form it is shown in, and the
path's own characters. A path with a backslash of its own is shown with its
backslashes doubled; written once, a backslash and what follows it are read as
the escape they spell, if they spell one. An agent may send the JSON string it is
shown, quotes included, or what that string holds; either, or the text between
the quotes sent without them, can also read as another path. A tool reads what it
is sent each way it can be read, and acts only when exactly one reading names a
file it can act on: for the tools that sort and note the diff, a file the diff
changes, with any other file of either version counting against it;
for reading a file, anything on the side asked for. When more than one reading
does, it refuses, names each, and says to send the path exactly as shown, so it
never acts on a different file than the one meant.

A file's lines are read by the same rule: a line that is not valid UTF-8 keeps
its bytes, so two lines that differ only in such a byte are two lines, and each
such byte is shown as `\xHH`, as in a path, on the page, to an agent and in a
review.

The report is a draft until `get_coverage` shows nothing uncategorised. The UI can
be opened at any time and shows the draft state.

**Versions.** Every reading answer starts with the report and its version, and
every write carries the version the agent read. A write on a version that is no
longer the newest is refused, saying the diff changed and to read the manifest
again, so an agent never sorts lines it has not seen. Paging cursors carry the
version too.

**Which repository.** `create_report` takes no folder. It opens the repository of
the folder the agent was started in, which `diff-delver mcp` names to the daemon
and the agent cannot change. An agent never makes diff delver run git anywhere
else. For another repository, the person starts the agent there, or runs
`diff-delver` there themselves. Reports already in the data folder can be read and
sorted from their stored snapshots, which runs nothing in their working folders.

**Answers.** The reader is a model that has read nothing else, so every answer
says what happened and what to do next, and every refusal says what was wrong with
the call, in terms of the call, and what to send instead. No answer is longer than
about 60,000 characters whatever the diff's size: the manifest and the diff come in
pages with a cursor that names a place in the whole diff, so sorting between pages
never skips a file, and every list stops short of the page and says how many more
there are, so the cursor and the next step are never the part cut off. Text from
the repository or from an agent that an answer repeats (paths, titles, reasons,
code) is escaped or quoted so it stays on its line and cannot pass for diff
delver's own words; characters that cannot be seen or that turn text round are
written as escapes, as on the page.

**Sent twice.** Agents retry, and the shim sends a message again when the daemon
was replaced, so every write sent twice is harmless and answers as a success.

**The browser.** When an agent first creates a report, diff delver opens it in the
person's browser, as the command does, at most one window for a session of
`diff-delver mcp` (none when it was started with `--no-open`). Every `create_report`
answer also carries the Delve's address, which works for as long as the Delve
exists.

### 7.2 Reviewer requests

From any line range, file or section the reviewer can ask the agent something.
There is one **Ask** box. It takes free text and offers two ready-made questions,
"Explain this" and "Show me related code", so nobody has to choose a request type
first.

The UI shows whether an agent is attached, meaning a `wait_for_requests` call is
open or was recently. If so, the request is delivered and the answer appears in the
thread. If not, the request has a "Copy as prompt" button producing a
self-contained prompt, including the report id, that any agent with the MCP server
can act on.

The long-poll timeout stays below typical client tool timeouts, at most 45
seconds. A wait is tied to the call it answers, so nothing is handed over to an
agent that has gone, and a question handed over and not yet answered comes back in
full with the next wait. "Agent connected" means a wait is open or ended in the
last two minutes. "Copy as prompt" is offered whenever no agent is connected and
the question is unanswered.

Listening costs the person's agent a turn for every wait, so an agent never
listens on its own: after sorting it says the Delve is ready and how to have
questions answered live, and it calls `wait_for_requests` only when the person
asks it to listen, until they stop it, the review is finished or the Delve is
closed. A question asked while no agent listens waits on the page, with "Copy as
prompt".

### 7.3 The skill

`skills/diff-delver/SKILL.md`, in the Agent Skills format. Its one copy lives in
the Claude Code plugin (`plugins/claude-code/`), which packages it together with the
MCP configuration; `skills/diff-delver` is a link to it. It is shipped inside the
build, and `diff-delver setup` installs it. It describes only the tools
that exist, and grows with them. Outline:

1. Work out the source from the user's request and call `create_report`. Give the
   user the URL straight away.
2. Read the manifest, then the diff. Read the PR description or commit messages.
3. Plan sections as a reading order: what a reviewer should understand first.
   Aim for sections a person can hold in their head.
4. Assign whole files first, then line ranges in mixed files. Put each test with
   the section it covers. Give a reason for anything ignored.
5. Call `get_coverage` and repeat until nothing is uncategorised.
6. Write the overview and section summaries, as 7.4 says. Add what to look for, and
   notes, only where there is something to say.
7. Say the Delve is ready, and that questions from the page are answered live if
   the person asks the agent to listen. Listen with `wait_for_requests` only when
   asked; when the person says the review is done, fetch it with `get_review`.

It also says what not to do: do not paste diff content back, do not invent line
numbers, do not describe code you have not read.

### 7.4 What the agent writes

**Two kinds of writing, kept apart.**

| | What the code does | What to look for |
|---|---|---|
| Where | The overview, and each section's summary | A section's own `look_for`, beside its summary |
| Says | What changed and why, as fact | Why one part is hard to follow, and what a reviewer needs to know or check to judge it |
| When | Always | Seldom: only where the code is complex or tricky enough that reading it in order is not enough. Most sections, and most diffs, have none |
| On screen | "Agent summary" | "Agent: what to look for", under the summary and set apart from it, with the mark for attention |

A summary never points, warns or advises; what to look for never retells the change.
Something wrong or open on particular lines is neither: it is a note (5). Nothing is
shown where there is none. A summary the agent rewrites is unread again (8.1), and so
is a section whose `look_for` is added or changed; taking one away leaves what was
read as read. Both are carried to the next version, and the manifest quotes both, so
an agent that takes the sorting up again can correct them.

`upsert_sections` takes `look_for` beside `summary`: left out, it is kept; an empty
one removes it. It is at most 1,000 characters. When more than two sections, and more
than a third of them, have one, the answer says so and asks whether each is needed;
it refuses nothing.

**Written as a technical writer would.** The server's instructions, each tool that
takes prose, and the skill ask for the same thing, so that every agent writes alike:

- Say what the code does now, in the present tense, with the thing that does it as
  the subject. Lead with the behaviour that changed, then how.
- Short sentences in plain words, one idea each, in the active voice. One name for
  one thing, the code's own. Explain a term the reader may not know.
- Only what was read in the diff. Say what is not known, once, instead of hedging.
- No praise, filler, first person or account of the agent's own work, and nothing the
  diff or the title already says. An overview and a summary also hold no opinion,
  advice or warning; a note says what is wrong or open and what shows it.
- The overview leads with what changed and why. Use a short paragraph for one
  change. For several, follow the opening sentence with a Markdown bullet list
  in reading order. Keep the overview and section summaries concise and technical.
  File paths and line numbers are optional. A summary takes one to three sentences.
  A title states the change in one line.

## 8. The reviewer interface

### 8.1 How it should feel

This is principle 1.1 applied to the screen.

**The first minute.** A new reviewer lands on the overview of
what the change does, a progress bar, the list of sections and a
**Start reviewing** button. Nothing else needs to be understood to begin.

**The loop.** Read a section's summary, declarations and files. Once reading
starts, **Next unread** (`n`) takes the reviewer to the next unread item.
The outline marks the current file or declaration list with a tinted row and a
bar at its edge. The progress bar counts changes. When all changes are ticked,
the page offers **Finish review**. If a declaration list is still unread,
**Review declarations** goes to the first such list without requiring the
reviewer to read it before finishing.

The agent's writing is part of what there is to read. The overview and each
section's summary count as unread until the reader has been to them, and the
next thing unread may be one: ticking a file whose next unread file is in a new
section goes to that section's summary first, and every other way of going to
the next unread thing (`n`, `r`, finishing a section) does the same. Moving on
from a summary marks it read. What is left to read is counted with the
summaries among it, apart from the changes, so the bar of changes reviewed
stays a count of changes. A summary the agent rewrites is unread again.

Moving around the page eases into place, a short and quiet scroll instead of a
jump, so the reader sees where they went; with reduced motion it jumps.

**Three things you can do to code.** Click or tap the `+` on a line number
to start typing a comment immediately. **Flag** and **Ask** remain in the box.
Choosing either puts an empty comment away and keeps any text already typed.
Shift-click or drag to take several lines and choose an action from the menu.
With the keyboard, move between lines with the arrow keys, hold Shift to extend
the selection and press Enter to open the menu.

`q` on a line opens the Ask box at once, which asks about the lines,
or their whole file or section. `c` and `f` skip the menu:
`c` goes from a file to its lines and, on a line, opens the comment box; `f` flags
the line or the lines taken at once. A saved comment is drawn under the last of its
lines, as plain text, with **Edit** and **Delete**. A flag is drawn there too,
"Flagged to look at again", with **Add words** and **Clear**: its words are
optional, flagging the same lines again makes no second flag, and Clear takes it
off in one press, since raising it again is one press too. The draft review at the
foot of the page lists every comment and flag and goes to each, and `F` goes to the
next flag. A
flag is stored as a comment of kind `flag`, so it carries over to a new version as
comments do. The agent's notes are drawn at their lines after the reviewer's own,
labelled "Agent note" with their kind, with **Dismiss** and **Promote to review**;
they are counted above the diff and in the draft review apart from the
reviewer's comments, and `a` hides or shows them all.

**States explained in place.** Wherever something could puzzle a newcomer, the
page says what it is, once and briefly:

| Situation | What the page says |
|---|---|
| The agent is still working | "Sorting the diff: 340 of 1,200 lines placed. You can start reading." |
| Lines nobody sorted | "Not sorted yet: 3 files. The agent did not place these, so they are listed here." |
| No agent connected | "No agent connected. Copy this request and paste it into your agent." with a copy button |
| The diff changed | "This diff has changed since you opened it. Update to see 3 changed files. Lines you marked as reviewed stay marked, unless they or the lines close to them changed." (and, once comments exist, that they are kept too) |
| Lines from another section | "5 changed lines here are shown in *Session expiry*", as a link, with **Show them here**; on a short run, *Session expiry* at the end of its first line, small and quiet |
| A cross-reference | Under "See also": "src/auth/token.ts, lines 40–52, in *Token store*", as a link |
| Ignored file | The reason beside the file, e.g. "Lockfile" or "Agent: re-recorded fixtures" |

**Speed.** Opening a diff, moving between files and ticking feel instant. Long
diffs are drawn as you scroll. Background work never freezes the page.

**Not shown unless wanted.** Side by side, whitespace hiding, the tests toggle,
agent notes on or off, history and storage are each one click away and none is
needed for a first review.

### 8.2 Layout

**Dialogs.** Keep the title at the top left and the way out visible as the
content scrolls. Give focus back to the opener on dismissal, or to a nearby
control if the opener has gone.

| Dialog | Header and initial focus | Actions |
|---|---|---|
| Details, Keyboard shortcuts | Focus the title. Close on the right. | Scroll the details or list of keys. |
| Open on another device, release notice | Focus the title. Close on the right. | Keep Copy beside the address or command. A status update keeps focus in place. |
| Sections, Open another Delve | Close on the right. Show the current section or focus the Delve filter when available. | Select a destination in the list. All Delves stays beside Close in the switcher. |
| GitHub comments | Focus the title. Refresh beside Close. | Keep line and GitHub links with the comment. |
| Open a file | Focus the search field. Cancel on the right. | Choose a result or press Enter to open the selection. |
| Link a GitHub pull request | Focus the address field. | Cancel then Link pull request at the bottom right. During linking, Close leaves the request running. |
| Destructive confirmation | Describe the effect and focus Cancel. | Cancel then the destructive action at the bottom right. |
| Definition or references, file reader | Name the way back to the file or review in the header. | Keep code navigation with the code. In a definition, Find references precedes Open at the bottom right. |

- **Top bar**: kept at the top as the page scrolls, in place of the header other
  pages have. The name, which goes to all your Delves; the Delve's title, which opens
  the panel of other Delves (below); its repository, its size and, for a pull
  request, the link to it on GitHub; and the tools: **Search**, **Open file**,
  **View** and **More**; and, quietly at its right end, which build this is and how
  long ago it was made, in More when there is no room.
  - **The tools are never cut off.** However long the title, the tools and any
    notice keep their place; the title gives way, cut short with an ellipsis, and
    the whole of it is in its tooltip and in the panel it opens.
  - **Full, then compact.** At the top of the page, and whenever the reader scrolls
    up, the bar is full: the title has a line of its own under the name and the
    tools, wrapping onto a second line before it is cut short, with the
    repository, size and GitHub link beside or under it. Once the reader scrolls
    down past it on a wide screen, the bar draws in to one compact line: the title, cut short, any
    notice and the tools. The name, the repository line and the build wait in the
    full bar. A move the page makes on its own (to a part, a match, the next
    section) draws it in when it goes down the page and leaves it as it is
    otherwise; keeping the reader's place, as a regroup does, changes nothing.
  - It stays full while the keyboard is in it or one of its menus or the Delve
    switcher is open, so nothing the reader is using moves away. What the compact
    bar leaves out can still be reached with Tab, which opens the bar out.
  - Drawing in or opening out never moves what is being read: the code stays where
    it is on the screen, and what the page brings into view clears the bar at the
    height it has then. With reduced motion it changes at once, without sliding.
  - What needs attention (the files or the pull request changed, a newer version, a
    closed Delve, comments off in this browser) is a short notice in the bar with
    its one action; pressing its words says the rest. What an update brought is said
    once, under the bar, and can be put away.
  - **View** holds how the diff is shown: by section or by file, tests with their
    section or apart, only what is not reviewed, unified or side by side, white-space changes, colours, agent notes, Declarations changed (8.7) and
    the code's typeface: JetBrains Mono, or Iosevka, which is narrower and has more
    characters, so more of a line fits on a phone. Until the person chooses one, code is
    in Iosevka on a narrow window and in JetBrains Mono on a wide one; once chosen, it is
    used at every width. Code never joins characters into ligatures, in either, since a
    ligature hides which characters are there. View also holds the letter spacing of code:
    a little tighter (letters 0.06em closer, so about an eighth more of a line fits) or as
    the typeface draws it. Automatic spacing on a narrow window uses half that adjustment
    (0.03em) so punctuation stays distinct. Wide windows use the original spacing.
    An explicit choice applies at every width, in either typeface.
    And it holds whether lines show their numbers, in the diff and the file reader
    (Declarations changed has none). Until the person chooses, numbers are hidden on
    a narrow window, where the code needs the width, and shown on a wide one; once chosen, it is
    used at every width. With numbers hidden, each line normally keeps its marker
    (`+`, `−`, or blank on an unchanged line), and the marker takes the number's place:
    a tap, a click or the keyboard takes it to choose the line and open its menu, it
    carries a line's mark as new since the last version, and what is read out for it
    still says the line's number. On a narrow window **Show + and −** lets
    the reader hide the signs separately. It starts on. With both numbers
    and signs hidden, the code takes the full width, with no left gutter.
    Colour and position distinguish the old and new lines. Tap a name to
    look it up or elsewhere on the line to open its menu. Keyboard actions
    and the line number and side read aloud stay the same.
  - **More** holds the rest: the bookmark, the Delve's history, its details (exact
    sizes, version, last activity, what one change is), the keyboard shortcuts and all
    your Delves.
- **Outline**, on the left: how much is reviewed, the next step, the agent's
  overview, then sections in reading order with how far each has got, then `Tests`
  (when they are apart), what is not sorted yet, if anything, and `Ignored`. The section
  being read is marked and its files are listed under it; another section's open on
  request. Nothing else is in it.
- **Main pane**: the section's name and summary, then its slices. Each slice has a
  tick, the file path, where else the file's lines are, and the diff. Where else is
  one small, quiet link, "Also in *Token store*", to the file's part there; a file in
  more than one other place says "Also in 3 places", which opens a list of them. How
  many parts the file has is in the outline, not the slice's header.
- **Dock**: the draft review, the full width of the window along its foot (on a
  narrow window, under the bar), everything the reviewer has written in the draft and finishing it (8.6). Put away
  it is one line: "Your review", what it holds, and **Finish review** when there
  is a draft to finish; open, finishing is in it with the overall review, and the line offers it again once that is scrolled out of view.
- **History**: the report's timeline of revisions and reviews (6.4).
- **By file**: an alternative to the guided view that lists every file once with
  chips showing where its parts live. This is the direct answer to "is every file
  accounted for".

On a narrow window the outline is put away behind **Sections**, under the bar, with
the progress beside it, and opens over the page; Search and the menus stay in the
bar; and the next step is in the dock, which is under them, not at the foot of the
window, and opens down over the page. A phone's browser may hide and show its own
toolbar at the foot of the window as the reader scrolls, and Firefox for Android
then draws what is held at the foot away from it, with the code showing between;
nothing at the top moves with it. On a phone, scrolling down puts the title and
tools away. Notices stay visible, along with Sections, progress, the range
switch when available, Your review and the next step. Tap the menu beside
Sections, scroll up or Tab into the header to bring back the title and tools
without losing your place. Line numbers are hidden there unless the person
shows them, and shown, they give up the side that says least,
so the code keeps most of the width. For the same reason each file's lines run the
window's full width, edge to edge, the page's margins and a file's padding are as narrow as
still keeps them apart, and a line new since the last
version, or put back as before, is marked on its line number, its marker or the line itself when both are hidden, in the colour for attention and
in what is read out, instead of in a column of its own that most lines leave empty.

**Moving between Delves.** Every page's header has a link to the list of Delves.
A Delve's page has one control, its title in the top bar, also on `d`, that
opens a panel without leaving the page: the other Delves, most recently active
first, described as the list describes them (with the folder, when two
repositories share a name), with a box to find one by name when there are more
than a few; **Choose commits or a branch** for this Delve's repository (3.1); and
the list of all Delves. Each is a link. The list of Delves offers the
same choice for every repository a Delve was opened in, so a terminal is needed
only for a repository diff delver has not seen. When a repository's folder is no
longer there, the page says so in place of the link. A comment being written is
kept by the tab through every one of these ways out, and the Delve it belongs to
is marked wherever it is listed. A pull request, when it is a source (build step
6), is opened from the same place as commits and branches.

Your Delves and Open another Delve share the same list. Both offer search by
title or repository when there are more than five Delves. **Show closed**
includes closed Delves, hidden by default even in search. The filter flags
unsaved drafts among them. Closing or merging a pull request alone does not
hide its Delve. After four days without recorded activity, an open Delve says
**Possibly stale** beside its last activity. This is a reminder to check for
updates, not a claim that the source changed.

Open and draft PRs form a stack when one targets another’s branch in the
same GitHub repository. Both lists keep the stack at its most recent activity.
The base PR comes first, then each dependent PR names its parent. When several
are ready, the earliest PR number goes first. Search and the switcher preserve
the step numbers even when some steps are hidden. Branches come from the last
GitHub check. Unknown or ambiguous links stay separate.

**Asking an agent from the page.** A Delve with anything not sorted offers,
under "Not sorted yet", **Sort with agent**. It opens three steps in
place, each with something to copy: the command that connects a coding agent to
this copy of diff delver once, for every folder (for Claude Code, for Codex, or
the plain command for any other agent), the folder to start the agent in, and a
sentence to ask it that names this Delve, so the agent sorts the Delve on screen
and does not make another. The command is for the copy that is running: a
release's address for a release, the file that started the daemon for a build of
the repository, with the data folder when it is not the default. Step 1 says
when an agent connected and where it was started, as something that happened,
never as "connected now", and when that agent was started in another folder,
that it is set up and should be started in this one. When the agent's first
sections arrive, the steps give way to them and the page says an agent has
started sorting. The README says the same for a person who has not opened a page
yet.

### 8.3 Reading the diff

- Unified or split, syntax highlighted, optional whitespace hiding.
- **Words changed within a line.** A removed line and the added line beside it
  (side by side pairs them, the first removed beside the first added) mark the
  words removed and added, in a deeper red and green over the code's colours, in
  the unified view as in the split one, as a changed paragraph of rendered
  Markdown does (8.4). Two lines that share too little are left marked as whole
  lines, as is a line too long to colour; with white space hidden, a change of
  white space alone is not marked.
- The file path and Reviewed checkbox stay below search while its changes scroll.
  Marking a file or section as reviewed briefly folds away its visible changes,
  with an immediate close when reduced motion is enabled.
- **Bookmark this spot** saves one place per Delve in the current browser tab and
  keeps it across reloads. Reloading a Delve's page, or going Back or Forward to
  it from another of diff delver's pages, returns quietly to the file and line
  the reader was on, as the bookmark does, once the lines it needs have arrived,
  never by the window's old offset, which would land on a page whose parts are
  still arriving. The reader's own scrolling or keys meanwhile stop it. A link to
  the Delve opens it at its top, and closing the file reader leaves the page
  where it was or goes where the reader jumped. On narrow screens the controls stay at the bottom of
  the screen while you read. **Return to bookmark** names the file and goes back
  to the saved line, even if the agent moved it to another section in the same
  version. For a line in expanded context, it opens a small window around it.
  If the line is unavailable or the version changed, it explains why it is
  showing the start of the file. If a filter hides the destination, it asks
  you to show everything before returning.
- Expand context above or below a hunk, or expand to the whole file, from the
  file's header.
- **Open file** (`t`) finds files by name or path in the Delve’s snapshot, with
  changed files first. Read a file before or after the changes (those words, as on
  every line), jump from a
  marked line to its change in the diff, or use Back to resume reading.
- **Search in** under the search box chooses This diff or Whole repository. The
  whole repository is the version shown as diff delver saved it: every file of
  its head, and the files the diff deletes. It is plain text, matching case only
  when asked. The lines found are listed by file, each line shortened to about
  200 characters around its match, with the match marked. Choosing one opens the
  file at that line, as Open file does, with what was searched for marked in its
  lines, on a line too long to colour its first 100 matches, and the line's first
  match brought into view sideways, with its number kept in sight. Back returns
  to the list. It shows at
  most 500 matching lines and stops after 5 seconds, and says so when either
  happens. Going to a definition and finding references are codebase
  exploration (8.7).
- Non-diff lines can be selected, commented on and flagged like any other.
- Drag in the gutter to select a range, then comment, flag or raise a request.
- Keyboard: next and previous slice, tick, comment, flag, expand, toggle tests,
  and selecting a range of lines (arrow keys to move, Shift with them to extend,
  Enter for the menu). Every line of a diff, on either side, can be reached and
  selected without a pointer.
- The tick key works through the diff: it marks the file the reader is on as
  reviewed and goes on to the next one waiting, so pressing it again and again
  reviews the diff in reading order. It never takes a mark off (the file's tick
  box does that); on a file already reviewed, or ignored, it says so and only
  moves on. A tick that is refused leaves the reader on the file, where the
  refusal is shown, and a key held down marks one file, not one for each repeat.

### 8.4 Visual diffs

- **Image files** (PNG, JPEG, GIF, WebP, SVG): side by side, swipe, onion skin and
  pixel difference, with dimensions and file size. SVG also has its text diff.
- **Android and Compose vector drawables**: a static XML `<vector>` with Android
  attributes has a collapsible picture above its text diff. Each side is drawn
  from its own snapshot, including in changes since a review. One dp is one
  CSS pixel before zoom. Solid colours, alpha, strokes, transformed groups and
  clipping paths are supported. When a side needs a theme, custom resources,
  gradients or other unsupported features, the preview explains why that side
  is unavailable. Ordinary XML and animated drawables stay text.
  The daemon accepts up to 256 KiB per vector and builds a fresh SVG from
  validated geometry and paint values. It never forwards XML markup.
- **Snapshot-test images**: recognised by path convention (Playwright
  `*-snapshots/`, `__image_snapshots__/`, Paparazzi, and project patterns), given
  `role: snapshot`, and shown next to the test that owns them. They follow the
  tests toggle.

An image is one file-level unit, assigned and ticked like any slice.

**What is built.** Image files, without snapshot-test pairing. The modes are
**Side by side**, **Slider** (the swipe: the two images stacked, with a slider
that shows more of either), **Onion skin** and **Pixel difference**, which shows
the pixels that changed in magenta over a copy of the image after faded toward
white, with how many changed, its place kept at its size while it is worked
out. A raster image's pixels are compared at its own size and drawn larger; when
either side is an SVG, which has no pixels of its own, both are compared as the
page draws them, at the screen's resolution, so the picture is as crisp as in
the other modes, and the count says how many times their size that was
("compared at 6 times their size"). Buttons above the image choose one and `i` steps
through them; one mode holds for every image on the page. Each side says its
format, its size in pixels and its size in bytes, the first read from its header
so the picture keeps its place while it loads; when the sizes differ the page
says so and lines the two up at their top left. A file counts as an image only
when its name and its bytes agree (an SVG's `<svg` within its first 64 KiB); a
side that is not one is described as what it is, with its size, and an image is
read from the snapshot store, never the repository, and served so that an SVG
can run nothing. Images over 16 MiB are not shown, and pixel difference compares
at most 4,096 by 4,096 pixels and only the first frame of an animation; the page
says so in each case. An SVG that would be larger than that as drawn is compared
at its own size instead. The chosen mode is the person's setting, remembered across
Delves and restarts (1.1, point 9).

For SVG and vector drawable previews, choose a transparent checkerboard (the
default), white, black or magenta behind both sides of that file. The background
stays while switching modes. Pixel difference always uses its own light ground
and compares the original pixels. SVG files are served unchanged as images,
never inserted into the page as markup. A sandboxed content security policy
blocks scripts and external resources even when the image URL is opened directly.

**Markdown files** (`.md` and `.markdown`, in any case) can be read as GitHub
shows them. Above a changed Markdown file's lines, **Source** and **Rendered**
choose how it is drawn; `m` switches, and one choice holds for every Markdown file
on the page, remembered as the person's setting, as the image modes are. Source is
the default, since ticks, comments and flags are on lines.

- **Rendered** draws the file as GitHub-flavoured Markdown: headings, lists, task
  lists, tables, footnotes, block quotes and fenced code, coloured as the diff's
  code is. It is a rich diff: the new side is drawn, a block with an added line has
  a green bar beside it, and a block the change removed is drawn where it was,
  struck through on red; a changed paragraph marks the words added and removed. A
  file added is drawn whole, and a file deleted is drawn whole and struck through.
- Each rendered block leads to its source: pressing it shows Source at its first
  line, with the keyboard on that line's number, where it is commented on or
  flagged as any line is. A block with a comment, a flag, an agent note or an
  earlier thread on its lines shows a marker that goes there the same way.
  Comments are never written in the rendered view, as on GitHub.
- **Raw HTML** in the file is drawn only within a safe subset, as GitHub draws it
  (`details`, `summary`, `img`, `picture`, `br`, `hr`, `sub`, `sup`,
  `kbd`, `ins`, `del`, `mark`, `abbr`, tables, headings, lists and the like), with
  every other tag and attribute removed: no `style`, no event handlers, no `id` or
  `class`, and no address but those below. The page's Content-Security-Policy
  still lets no script run.
- **Images** with a relative address, in Markdown or in an `<img>`, are read from
  the same side of the same version, by their path from the file's folder, through
  the route that serves an image's sides, so an SVG runs nothing; one that is not
  there, or is not an image, is drawn as its alt text with why. An image elsewhere
  on the web is never loaded, since the page loads nothing from outside diff
  delver: it is drawn as a small box with its alt text and its host, a link that
  opens it in a new tab.
- **Links** to a file of the repository open it in the file reader at that
  version; a link to a heading of the file scrolls to it within the rendered
  file; any other link opens in a new tab.
- A side larger than 1 MiB is not rendered: the page says so and shows Source.

### 8.5 Words the reviewer sees

Use short, specific phrases for labels and statuses. Start actions with a
verb and name their target. Reserve sentences for consequences, recovery
steps and instructions that a label alone cannot convey. Keep internal
terms out of the interface.

| Internal term | On screen |
|---|---|
| report | A Delve is a saved review, named by its source: "Pull request #123", "Uncommitted changes", "feature-x compared with main" |
| a run of commits | One commit by its short id and subject: "Commit abc1234: “Add prices”", so Delves of one repository read apart. More than one by how many commits it is and their subjects: "3 commits: “Add a discount rate” to “Say which code was used”", "2 commits: “A” and “B”", "The first 5 commits: …" from a repository's first commit, never by commit ids |
| the main branch, a remote-tracking branch | "Main branch" on the one branch that counts and comparisons name; "On origin" on a branch that is the remote's, not a local one |
| revision | "Version 2", with when it arrived and what changed |
| snapshot | Not shown. Its size appears on the update |
| slice | Not named. A split file shows "part 2 of 3" |
| step of a reading order (4.3.1) | "Step 2 of 3" on its part, "After the steps" on the lines no step names; in the Tests group, "Step 2 of *Session expiry*". Its note is headed "From the agent, on this step", apart from agent notes |
| change line, file-level unit | "a change": one added line, one removed line, or one change to a file itself such as a rename. The page says so once, and every count is in changes |
| bucket | Not shown |
| `Uncategorised` | "Not sorted yet" |
| `Ignored` | "Ignored", always with the reason |
| role `test`, `snapshot` | "Tests" |
| guided view, file tree view | "By section", "By file" |
| note | "Agent note" |
| a section's `look_for` (7.4) | "What to look for" |
| request | "Question for the agent" |
| agent attached | "Agent connected" |
| thread status | "Open", "Code changed since", "Resolved" |
| submit | "Finish review" |
| a review submitted with nothing in it | "no comments" where reviews are listed; "No comments." in its text |
| an empty draft, the newest review on the version shown | "Review 2 complete. No pending comments." |
| finishing an empty draft as an approval of a pull request | "Finish and approve on GitHub" |
| no approval offered on one's own pull request | "GitHub does not let you approve your own pull request." |
| own size | "About 40 MB on disk"; before deleting, "Deleting it frees about 40 MB on disk within about an hour" |
| the structure summary (8.7) | "Declarations changed", "Review order", "Tap a badge to comment" or "Click a badge to comment", "On the lines of …" over a row's comment box, "14 declarations" at the heading's right, each file's name over its rows, each row a declaration's header, then "Added", "Removed", "Changed", "Signature changed", "Renamed" or "Moved", once for a run of rows with the same state, with "from *x*" under it; counted in what is left to read as "lists of declarations" |
| lookup by name (8.7) | "Peek definition", "Go to definition", "Find references", "Names on this line", and "Found by name" on every answer but a local variable's or parameter's |
| a list of references (8.7) | "References to *x*", grouped under "In the lines this Delve changes", "Elsewhere in the files this Delve changes" and "In the rest of the repository" |
| the way out of the file reader | "Back to the review" |

### 8.6 Finishing a review

The review panel previews the export text. The main button is **Finish and copy**:
one click submits the review (6.3) and puts it on the clipboard, which is the
common case. A menu beside it offers the other destinations. A finished review can
be sent to any of them again from the history.

When the draft is empty, the button is **Finish review**, with nothing to copy,
and it is not the main one: a first-time reader's next step is reading, not
finishing. The review is listed with the others as having no comments, and is a
review the changes since (6.5) can start from. Sent later to the clipboard or a
file, it gives its heading and "No comments." When the newest finished review is
already on the version shown, finishing an empty draft there would add nothing,
so it is not offered: the panel says that review marks this version instead. On a
pull request's Delve an empty draft can also be finished as an approval on
GitHub, which adds something there, so that is still offered on such a version,
unless the newest review approved it. It is not offered while the newest review,
on any version, was posted as a draft, whose kind is chosen when it is submitted
on GitHub, which takes no other review until then.
GitHub does not let anyone approve their own pull request, or request changes
on it, and the pull requests reviewed most are an agent's, opened with the
reviewer's own sign-in. So where the account signed in to GitHub opened the pull
request, the panel offers neither: a written review is posted as a comment, an
empty draft is finished only as a mark, and the panel says once why. Whether it
did is asked again each time the person comes back to the page, so signing in
as someone else is seen. While it cannot be known, as when they are signed out
or GitHub cannot be reached, both are offered, and GitHub's refusal says why.
Finishing names the review it means, the next the page shows, so two presses, or
two tabs, make one review: the other is told that review was finished since.

- **Clipboard**: Markdown written for an LLM.
- **MCP**: `get_review`.
- **File**: Markdown or JSON at a chosen path.
- **GitHub**: a pull request review under the reviewer's own identity, published
  when the review is finished, as a comment, an approval or a request for changes;
  a tick box posts it as a draft instead, a pending review only the reviewer sees
  until they submit it on GitHub. Comments on lines GitHub cannot anchor (non-diff lines) go
  in the review body, with a link to those lines at the commit they were read
  from (8.7).

Clipboard format:

````markdown
# Review 2 of owner/repo#123 (revision 2, head 4c1d9ae)

## Still open from earlier reviews

### src/auth/tokens.ts:88-90 (new), from review 1, unchanged
Refresh tokens are logged here.

## Comments

### src/auth/session.ts:40-46 (new)
```ts
if (session.expiresAt < now) {
  ...
```
This drops the grace period. Was that intended?

## Flagged for another look
- src/auth/tokens.ts:112 (new)
````

The quoted code is inserted by the server from the snapshot. The text holds only
what the reviewer said, never which files were not reviewed: how far the review
got is kept with it (6.3), but an agent acting on the review is not handed a
list of files it might take as something to do.

**What is built.** Finish and copy, the preview and the list of finished
reviews, with comments and flags, threads from earlier reviews, and `get_review`.
The text lists every earlier thread still open or changed under "Still open from
earlier reviews", each headed as in `src/discount.ts:4 (new), from review 1,
changed since` with this review's reply under it, then "Resolved in this review"
and "Replies on resolved comments". A review posted to a pull request carries only
the threads it replied to, resolved or reopened, in its text, never on lines. Flags are listed under
"Flagged for another look" with their words quoted, and no code; on a pull
request they go in the review's text, never on lines. The panel sits under the draft
comments on a Delve's page. The text differs from the example above in these ways, on
purpose:

- The heading names the Delve as its title does, and the text then names the
  report, its version and, when its new side is a commit, that commit.
- The reviewer's words are a block quote under the quoted code, so nothing typed
  in a comment can open a heading or a code block of the review's own.
- At most the first 40 lines of a comment's lines are quoted, and the text says
  when it stops short.
- `get_review` gives the text between a line that marks its start and one that
  marks its end, and a review too long for one answer in parts (`part`).

A finish is refused, saying why, when the Delve's version or the draft changed
since the page showed it, including when another tab finished the same comments,
and a comment finished in another tab and then edited says which review it is
in. A closed Delve must be reopened to finish.

**Posting to a pull request, as built.** On a pull request's Delve, finishing
posts the review to the pull request as one GitHub review, as a comment, an
approval or a request for changes, comment chosen to start with, or, with the
tick box, as a draft only the reviewer sees until they submit it on GitHub. The
overall review is its text and each comment goes on its lines; a comment GitHub
cannot place there, on lines outside its diff, on an earlier version or on a
binary file, goes into the text with its file, lines and code, and if GitHub
still refuses the lines the review is posted once more with every comment in the
text, and the page says so. Before posting, "Preview GitHub review" shows the review's
text and which comments go on their lines, and the page says how many will go in
the text. Nothing is finished unless the post was taken: a refusal keeps the
draft and says why and what to do. A post is never made twice: one that may
have reached GitHub without its answer is looked for there, by a mark with a
secret part and by the signed-in account as its author, before anything else is
finished; for a minute after it was sent nothing is, since GitHub may still be
making it; and a review GitHub took is recorded as it was sent, while anything
written since stays in the draft. When GitHub cannot be asked about such a post,
the reviewer may still finish and copy, knowing it may be on GitHub. GitHub
offers no way to make a post safe to send twice, so this is the guard. Each
finished review shows where it was posted, with a link to it; that, and only
that, is kept of the delivery log (6.3) so far. A finished review cannot be
posted again from the list yet. "Finish and copy only" posts nothing.
A review with no comments, no overall review and no earlier comment resolved or
reopened is posted only as an approval: GitHub needs words for a comment review or
a request for changes, and a draft review with nothing in it has nothing to
submit. Posting it as one of those is refused, saying which in plain words. An
empty approval's text is the review's mark alone, which GitHub does not show, so
it reads there as an approval with no words, and it is never posted twice, as any
other post. On a pull request's Delve an empty draft offers **Finish review**,
which posts nothing, and **Finish and approve on GitHub**, both plain buttons;
when the newest review is on the version shown, only the second, and none when
that review approved it; the second never while the newest review was posted as
a draft. A refusal names only what the panel offers instead: for an empty draft,
**Finish review** rather than "Finish and copy only" or Comment, and on a version
the newest review marks, which review that is. Approving one's own pull request
is refused, as GitHub refuses it.

**The draft review.** Everything the reviewer has written in the draft, and
finishing it, is in the "Your review" panel, pinned to the foot of a
Delve's page, or on a narrow window under its bar, so it is at hand wherever they are in the diff. Put away, it is one
line: the overall review's first words, or that there is none, whether something
typed there is not saved, what the draft holds ("3 comments, 1 flag and 1 reply",
and any being written), the agent notes waiting, and "Finish review". On a
narrow window that line stays one row: what it counts gives way first, said more
shortly and then left for the open dock, so the way to finish is never pushed onto
a row of its own and the bars take as little of the screen as they can. Open,
never more than about 60% of the window and scrolling within itself, it holds
first the overall review's box and finishing it: Finish and copy, and for a pull
request posting it, with what will be handed over and the reviews finished
before; then the draft's comments, flags, replies and questions not yet asked,
each a way back to its lines, the comments of earlier reviews and the agent's
notes. On a wide window the two stand side by side as columns of one width; on a
narrow one they are one column in that order. A shortcut in the open bar jumps
between comments and the editor without moving the diff. The editor shows its
save status beside the heading so typing never pushes the actions away.
While it is open its line offers
Finish review only once finishing is scrolled out of view. Hints that name keys or a drag
are shown only with a fine pointer; a touch screen is told to tap a line's
number, beside the line when only the marker shows, or on the line outside
a name when both are hidden. Putting it away keeps
everything in it as it was, a post under way too.
`v` opens it at the overall review and Escape puts it away; whether it is open is
the person's setting, for every Delve. Going to a comment from it shows the
comment whatever hid it: its part is opened, unchanged lines around it unfolded,
"By file" goes back to sections and "Unreviewed only" is turned off;
nothing else the person chose is changed.

**When the connection falters.** A slow review tick or comment save shows a
spinner in place. Ticking folds the changes immediately. A refusal reopens
them. Acknowledgement leaves anything the reader reopened alone. A bar at the foot of the page counts the actions still
waiting for an answer across this tab's Delves. After a connection failure
it counts down to another try in 30 seconds. The reviewer can retry sooner,
and the tab tries when the browser comes back online. A refusal such as a
conflicting edit goes straight to the reviewer. Retrying a saved comment
whose answer was lost cannot add it twice. The bar says “Sync successful”
briefly after a quiet second with no further calls or typing.

The tab keeps pending saves in memory across page changes. It asks the
browser to warn before reloading or leaving while they are outstanding.
Every browser API call counts while it is outstanding. Reads and safe
writes retry automatically. A retry of Finish or Post joins the original
request or retrieves its saved result. If the daemon lost GitHub's answer,
it checks the review's mark on GitHub before posting again.

Unfinished line comments autosave privately after a pause, including edits
to existing comments. They reopen with the Delve. Save comment or Save
changes includes the words in the review. Discard removes the unfinished
version. A retry uses the latest typing, and a delayed autosave cannot bring
back a discarded or submitted comment.

**The overall review.** The reviewer writes the review's summary (6.3) in the
draft review's box. It saves after a pause in typing and keeps any words typed
while a save is in flight. When another tab changed the saved words first, the
box shows both and asks which to keep. It is part of the draft: a review can be
finished with it and no comments, finishing empties it, and a finish is refused
when it changed since the page showed it, as for comments. It belongs to the whole
Delve, not to a version, so it can be saved on any version while the Delve is open.
In the text handed over it comes first, under its own heading, quoted as comments'
words are. The verdict (6.3) is not built yet.

### 8.7 Codebase exploration

A reviewer reads a change better when they can read the code around it. Codebase
exploration lets them read a Delve's code as a read-only IDE would show it, in
the languages diff delver reads, at the Delve's pinned version, on either side
of the diff. It has four parts:

- **Declarations changed.** Each section shows how its declarations change
  before its lines.
- **Go to definition.** Choosing a name in the code shows where it is defined.
- **Find references.** From a definition, a list of where its name is used.
- **Comments anywhere.** A comment can go on any line of a text file of either
  side, not only the diff's lines.

**How the code is read.** diff delver parses code with tree-sitter, compiled to
WebAssembly, in a worker thread of the daemon. Syntax highlighting (8.3) uses
the same tree as declarations when a language has a pack. For other languages,
the highlighting worker parses the file on demand. Incomplete code keeps
colours wherever the parser recovers enough structure.

- **Structural review (beta).** The View menu remembers the choice in this
  browser. Within each agent section the outline groups files by module,
  package and folder. A phone shows one level at a time. Wider windows keep
  the tree beside it. Reviewing a branch marks its file parts in this section,
  including separate tests. Following a link never extends that scope.
  Browse counts the declarations in each branch, including its descendants.
  Compare packages lists each package’s own files and lets the reviewer keep
  several packages expanded together or hide the rest. Both views count the
  rows of Declarations changed once per section and file. When a file spans
  several reading steps, it lists its declarations once and keeps a link and
  review checkbox for each step. A new type includes
  its members. Changes within existing classes are grouped under their class.
- **Optional Kotlin analysis.** Ordinary review needs no JVM or build. A separate
  local command can import a trusted Gradle build and resolve Kotlin uses on
  changed lines in the new version. It can run project code and download
  dependencies. The page offers a command for the exact saved snapshot. Only
  a local terminal can start it. The outline is usable during
  import, indexing and reference lookup. Links are between changed files and
  belong to one pair of saved trees. A partial result can omit dependencies.
- **Results only.** Grammars stay in the daemon. The page receives results, never
  a grammar.
- **What the worker finds.** It runs each language's tag query over a file and
  finds the file's definitions (kind, name, lines and header) and its references
  (name and place). It also finds imports and the package where a language has
  them.
- **Where the work is kept.** What a file yields belongs to its blob, so the base
  and the head, and a Delve's versions, share the work for every file they share.
  It is kept on disk and counted on the Storage page (9.1).
- **Too large or generated.** A file shown plain because it is too large or looks
  generated or minified (8.3) is not parsed either.

**Languages are packs.** A pack is a grammar, a tag query, and optionally:
- rules for the language's imports and package;
- small rules, such as telling an interface from a class by its keyword;
- the names of kinds the standard list lacks.

The packs are Go, Kotlin, Java, TypeScript (with TSX), JavaScript, Python and
Rust. A pack's import rules come only where they improve lookup. Go searches
by name and ranks files by directory proximity. Its package declarations
give short names, so lookup does not use them to resolve module imports.
- **Which grammar.** A pack takes the newest grammar that parses current code,
  pinned, and ships it with diff delver. No released Kotlin grammar parses
  Kotlin 2.x syntax, so Kotlin's comes from a pinned commit of the grammar's
  main branch. Newer grammars are proposed each week, and reach `main` only
  once reviewed. How grammars are built and updated is in the developer
  guidance.
- **No size limit.** There is no ceiling on the packs' size, since none reaches
  the browser.
- **Files with no pack** behave as every file does without this feature.

**What it gets wrong.** Nothing here knows types: a definition is found by its
name, ranked by nearness.
- **Ranking.** A local variable or parameter comes first, then the same file,
  then what the file imports where the pack has import rules, then the same
  package, then the same folder, then the rest of the repository, nearer
  folders first. Equally near definitions that the Delve changes come first.
- **Locals.** A local is one only within its function, lambda, block, loop or
  `catch`: outside those lines the same name is looked up as any other. Where a
  name is defined again, as a parameter reassigned or a variable shadowed, the
  nearest definition before the use wins, and a variable's own line uses the
  one before it: in `x = x + 1` the second `x` is the earlier one.
- **Ambiguous cases.** The following can give more than one candidate, or the
  wrong one first:
  - a member call such as `x.apply()`;
  - an overload;
  - an extension function;
  - an inherited member;
  - an implicit receiver;
  - a name as common as `get`.
- **Saying so.** Every answer other than a local one says **Found by name**. A
  candidate's code is shown first only when it is the only one, or when it is
  local, in the same file or imported and no other is as near; otherwise the
  list is shown instead of code, since a wrong answer that looks sure costs the
  reviewer more than a short list.
- **Names with no definition here.** A name defined in a library, in generated
  code or in a language with no pack has no definition in the repository's
  files, and the page says which of these it can tell. It calls a name a
  library's only when the file imports it from outside the repository: an
  import whose first part is a folder or module of the repository is not one.

**Declarations changed.** Reviewing how a program's structure changes is a
step of its own, apart from reading its lines. At the head of each group, under
its summary and before its first file, a panel lists the declarations the group
changes, in the order the reader will meet their changes, so the reviewer sees
what is added, removed and reshaped before reading how.
- **How rows are found.**
  - Definitions on the two sides of a file are matched by kind, name and the
    definitions that contain them, with overloads paired by header and then by
    order.
  - A matched pair whose header differs, white space aside, is **Signature
    changed**. The header is the declaration's own text up to its body, so
    parameters, return types, modifiers, supertypes and annotations all count.
  - A pair whose body alone differs is **Changed**. A declaration's own text
    leaves out the declarations it holds, so a class is not listed when only a
    member changed, and white space alone lists nothing.
  - Inside an added or removed declaration, only the outermost is listed.
  - What is left unmatched is **Added** or **Removed**, except that a removed
    and an added definition of the same kind with the same text, name aside, are
    one definition. It is **Renamed from *x*** when its name differs, *x* the old
    name, and otherwise **Moved from *x*** when its file or containing
    declaration differs, *x* the old file or container, even a container the
    change adds.
- **A panel drawn as a file is.** The panel stands among the section's files
  as one more of them: the same border, corners and gap as a file's part, and
  a heading drawn as a file's header is, of the same height, ground and type,
  with the rule under it. Where a file's header has its chevron, its path and
  its state, the panel's has its chevron, "Declarations changed", in the
  weight of a path but the text typeface, since it is no path, and, quiet,
  "Review order" and how to comment; where a file's header
  has its counts, at the right, the panel's says how many rows it holds, "14
  declarations". A panel that counts as a reading step has the same
  **Reviewed** checkbox as a file, after its count. On a phone, the count
  beside the checkbox is shortened to "(14)". Its rows keep a quietly
  tinted ground under the heading, so
  they are not taken for lines of a file. Inside, each row is one declaration:
  - **The header first, as code.** The declaration's header in the language's
    own syntax, in the code typeface, coloured as the same code is in the diff,
    plain until its colours are ready and without moving when they come. A
    header shown alone is shortened only where it runs past a few lines.
  - **A signature change or a rename** is a small diff of its own: the old
    header as a removed line, `−`, over the new as an added line, `+`, lined up
    character for character, with the words changed marked as on a changed
    line. Both headers are shown in full so even a change to the last
    parameter is visible.
  - **The state at the right.** Each row ends with its state, a word on a
    small tinted chip: **Added**, **Removed**, **Signature changed**,
    **Changed**, **Renamed** or **Moved**, never colour alone. The chips
    stand in one column at the panel's right, level with the first line of
    their headers, so the eye can run down the states. On a wide window the
    column has one width in every panel, the width "Signature changed"
    needs, and every chip fills it, its word centred, so the chips stand as
    one even column. What a rename or a move was from is written under its
    chip, quiet, wrapping within the column: "from *x*", *x* the old name, or
    the old file or container; the chip is said as "Renamed from *x*" or
    "Moved from *x*" to a screen reader.
  - **One tag for a run.** Rows next to each other in one file with the same
    state are tagged together: one chip for the run, level with its first
    row, and from under the chip a thin line in the chip's colour, a bracket,
    running down the column's side nearest the headers to the foot of the
    last row's first line, where it turns towards the headers, so seven
    declarations added read as one at a glance without a block of colour
    beside them. Each row's stretch of the column is still that row's own
    state: the row's control (below), said to a screen reader as the row's
    state, drawn as no more than the line until it is pointed at or has the
    keyboard, when it alone is lit with the chip's tint, so a declaration in
    a run is commented on alone as any other. A renamed or moved row's "from
    *x*" is written in its own stretch, beside the line. A container's row,
    another file or anything drawn under a row ends a run, and the row after
    it starts another, its chip shown again.
  - **New since the last review.** A declaration added or changed since the
    last finished review carries **New** on its own row, even when several
    rows share a state. For example, a function added before review 1 can
    still say **Added** and gain **New** when its body changes afterwards.
    Another update keeps the comparison with review 1 until the reviewer
    finishes another review. Ticking the panel does not move that point.
    Before the first review there are no **New** labels.
  - **No line numbers.** The panel is about declarations, not lines; a row goes
    to its lines instead.
- **In reading order, by file, by what holds what.** Rows are ordered by
  where the first change of each comes as the group is read: its files in the
  group's reading order, and within a file, line by line.
  - **Gathered by file.** A file's rows stand together under its path from
    the root of the repository, on a quiet line in the code typeface. When
    the path is too long for one line, an ellipsis takes the place of its
    middle. Pointing at it or reading it with a screen reader gives the
    whole path. A thin rule sets one file's rows apart from the next's.
    A row names no file of its own. Nothing in the panel runs past its edge.
  - **By what holds what.** Within a file, rows next to each other that a
    container holds sit under one muted row for the container, indented
    beneath it with a quiet guide line; a container met again further on is
    shown again there.
- **Using rows.**
  - **Going to a row's lines.** The declaration's own name in its header goes
    to the declaration's first changed line in the diff, by pointer, tap or
    Enter, and says so when pointed at and to a screen reader. A container's
    row goes to the container's lines.
  - **The state is the row's control**, as a line's number is a line's: pressing
    the row's state, its chip or its stretch of a run's bar, by pointer, tap,
    Enter or Space, opens the same small menu
    under the row, **Comment**, **Flag**, **Ask**, with **Show the change**
    after them, which goes to the lines as the name does; the chip is named for
    that, as a line's number is. A container's row has no menu. Where nothing
    can be written, on a Delve that is closed or a version that is not the
    current one, the chip goes to the lines instead and the heading says
    nothing of commenting.
  - **Commenting on a declaration.** A comment or a flag on a row is a comment
    on the lines its header is on: in the head for a declaration the change
    keeps, adds, renames or moves, in the base for one it removes. It is
    written in a box under the row, drawn there once saved, with **Edit** and
    **Delete** or **Add words** and **Clear**, and is the same comment drawn
    under those lines in the diff and the file reader, listed in the draft
    review and finished as any comment on lines is: on an unchanged line of a
    changed file when only the declaration's body changed (8.6). A comment or
    flag the reviewer wrote on those very lines in the diff is drawn under the
    row too. The page says so where it is written: "On the lines of
    `fun total(…)`", the declaration's header shortened. The panel's heading
    says how, after "Review order": "Tap a badge to
    comment" on a touch screen and "Click a badge to comment" with a pointer.
    On phones the dismissible tip above the diff explains tapping a badge
    once, so the pinned heading only needs the title, count and review tick.
  - **Browsing the names.** Every other name in a header, a container's
    included, a parameter's type, a supertype, a return type, is code as in the
    diff: chosen with a click or a tap it peeks at its definition, looked up on
    the header's side, the old header in the base and the new in the head.
  - **The keyboard.** The panel's rows take one Tab stop, which remembers the
    last one used; the arrow keys move between rows. Enter opens the row's
    menu, as on a line, or goes to the lines where nothing can be written;
    `g` lists the row's names, `c` and `f` comment on and flag the row in the
    panel, and `q` goes to the row's first line in the diff and asks there.
- **A step to read.** The panel is part of what there is to read, as a
  summary is (8.1). It counts as unread until the reader has been to it, the
  next unread thing may be it, so `n`, "Next unread" and finishing a section stop
  on it before the group's lines, and moving on from it marks it read. The
  outline lists it under its group, before the files, and what is left to read
  counts the panels apart from the changes, beside the summaries: "41 changes,
  3 summaries, 2 lists of declarations". A list whose rows change in a new
  version is unread again. The checkbox shows a partial tick when only some
  rows have been read. Tick it to mark the list read and fold it immediately,
  or untick to reopen it and put it back in the reading order. Neither
  action changes the files’ review marks. From eight declarations onward,
  **Skip to files** (**Files ↓** on phones) in the pinned header goes to the
  first visible file without marking the list read. Its link in Sections
  returns to the list. Click a file path or empty space in
  the panel to make it the current step. Press `r` or `n` to mark it read and
  move to the next unread step. Moving on folds the list immediately, just
  like ticking it. Using a row also marks it read but keeps the list open
  for the row's menu, comments and return from the code. A panel joins the
  reading order when it arrives. The page never waits for it.
- **Rows in more than one section.** A declaration whose changed lines are split
  between sections is listed in each. The row names no other section: its
  file's part, below, already says where the file's other lines are (4.3). A
  removed declaration is listed where its removed lines are, and a renamed or
  moved one where its added lines are.
- **Open or folded.**
  - Every section with declarations has a separate review step, including a
    section with just one file. Unread panels start open and reviewed panels
    start folded. The sticky heading, checkbox and collapse animation are the
    same as for a file. Reduced motion skips the animation, and a slow save
    never delays the fold.
  - Past about twelve rows it shows the first few and "and 23 more".
  - On a phone the panel runs the page's full width, edge to edge as a file's
    lines do, with its ground and its rules above and below but no border at
    the sides or rounded corners. Inside, its heading and its rows start at
    one small margin, lined up with the file headers below it, and keep the
    same margin at the right. Each row is the header with its state at its
    right, the chip as wide as its word. **Signature changed** sits above
    the code at the right so both headers have the full width. When several
    signatures change together, only a narrow gutter for the bracket stays
    beside the code. Tap the bracket beside a signature to comment on it.
    "From *x*" wraps under the header, with room for a long path. Consecutive
    rows in a run with the same origin show it once, under the first header.
    Each chip still names its own origin to a screen reader.
    An added, removed, changed or moved row, and a container, has its
    parameters shortened to `(…)`; a signature change or a rename is shown
    whole, wrapping as the diff's lines do, since what changed is the point.
- **Other views.** "Not sorted yet" and each Tests group have a panel as a
  section has, in their own reading order. In "By file", the accounting view,
  each file shows its own rows, folded and no step, and they take comments as
  anywhere else. Ignored files show none.
- **A setting.** View holds whether Declarations changed is shown. Shown, as
  it is to begin with, the panels are steps as above; hidden, there is no panel
  and no step, and nothing counts them. `get_diff` gives the agent the
  declarations either way.
- **The panel is diff delver's own words.** The agent does not write it and
  cannot change it.
- **No row means no panel.** A group with no file in a language with a pack
  shows none, and has no such step.
- **Not read yet.** The page never waits for the panel: the diff is shown at
  once and the panel arrives after it, without moving the reader. Files whose
  code is not read yet are named in one quiet line, and the page asks again a
  few times; a file whose code could not be read, or took too long, is named
  too. A file that took too long is not read again until diff delver or its
  grammar changes.
- **Not exhaustive.** A declaration the tag query does not tag is not listed, so
  the panel's heading says what it lists, never that it is complete. Its lines
  are in the diff as always.

**Going to a definition, and back.** There are three steps, each further from
the review.
1. **Peek definition.** A panel over the review shows where a name is defined:
   - the definition's header, its file, line and side;
   - a scrollable page of code around it, with its first line highlighted,
     controls to read above and below, and a button to return to that line;
   - **See change** when the definition's own lines are under review. The
     button names the section when the file belongs to just one named section.
     The peek shows the lookup side separately only when it differs from the
     displayed code or no definition is selected.
   - the other candidates, one press away.

   Click or tap outside the panel, press Escape or choose Close to return to
   the line that opened it. Nothing behind the panel moves. A
   name on a removed line, or in a file read before the changes, is looked up
   in the base; any other in the head. The panel says which, in the words every
   line uses, and offers the other side when the definition is on both.
2. **Open.** The file reader (8.3) opens at the definition. Its names can be
   chosen too, so reading goes on from file to file. Each step is an entry in
   the browser's history, so Back and Forward walk the trail.
3. **Find references.** A list, as the repository search's results are, of the
   places that use the name, ranked by the same nearness and grouped as follows:
   - the diff's changed lines;
   - other lines of the diff's files;
   - the rest of the repository, by file.

   It has the search's limits and says when it stops.

Getting back:
- **The way out is always in the same place.** The file reader and every peek show
  **Back to the review**, which returns to the Delve at the place the reader left
  it in one press, however deep the trail. In a peek over a file, **Back to file**
  closes only the peek, as Escape does. Closing the reader with Escape and
  going from it to a change in the diff leave it the same way; Back steps along
  the trail.
- **The trail.** A separate Back button names the previous file and line.
  Earlier stops in the trail are links. On a phone the trail folds to its
  last step and a count, with the Back button still in reach.
- **The peek and Back.** The peek is an entry in the history too, so a phone's
  back gesture closes it.

Choosing a name:
- **On a desktop.** A name is underlined only while the pointer is over it, so
  the code stays clean, and a click opens the peek.
- **With the keyboard.** With a line selected, `g` opens a menu of the line's
  names, and Enter peeks at one; Escape closes the peek and returns to the line.
  Every journey reaches the feature this way.
- **On a phone.**
  - A tap on a name opens the peek as a sheet from the bottom, at most 60% of
    the window. It takes the draft review's place while it is open.
  - A tap takes the nearest name on the line, and the sheet lists the line's
    other names as buttons of full size, so a near miss is corrected with one
    tap on a proper target.
  - The line's menu, which opens from its number, has **Names on this line**,
    so the feature needs no precise tap at all.
  - A long press stays the browser's, for selecting text.
- **The first time.** The first time a file in a language with a pack is on
  screen, one quiet line says that names in the code can be chosen. It can be
  put away.

**The size of a repository.**
- **The limit.** A tree with more than 100,000 files in languages with packs is
  not indexed for definitions and references. The limit is an option the daemon
  is started with, shown on no page, so a test can lower it to 10.
- **What the page says.** When a peek or a list needs the index of such a tree,
  it says so in plain words: the repository has more files than diff delver
  indexes, and Declarations changed, the peek within the diff's own files and
  Search still work.
- **The first index.** A tree's first index is built in the background when it
  is first needed. Meanwhile the page says how far it has got, and the peek
  answers from the diff's own files.

**Comments anywhere.**
- **Anchors.**
  - A comment can be anchored to lines of any text file of either side of the
    Delve's version, not only the files the diff changes.
  - A file the diff does not change is the same on both sides, so its lines are
    always anchored on the new side.
  - The anchor is lines, never a symbol, so every language works the same way.
- **Writing them.** The file reader's lines are selected as the diff's are, with
  the pointer, a touch or the keyboard, and take a comment or a flag, shown
  under their lines. A file outside the diff has nothing to mark reviewed, and a
  question for the agent stays on the diff's lines.
- **Finding them.** In the draft review's list, going to such a comment opens the
  reader at its lines.
- **Updates.** A file unchanged between two versions keeps its comments in place,
  at no cost. Once a later version changes the file, its comments follow their
  lines as any comment's do (6.2), and a comment whose lines or file are gone is
  kept and marked outdated, with its code quoted (6.2, step 5).
- **The review's text.** Such a comment is written as any other. A comment on a
  file the diff does not change says so in its heading, as
  `### src/pricing/Money.kt:7-9 (new, file not in the diff)`, so an agent acting
  on the review knows it is pointed at code outside the change; the text's
  opening sentence explains this beside "(new)" and "(old)". A comment on an
  unchanged line of a changed file keeps its heading as today.
- **On GitHub.** GitHub takes no comment on a line outside the pull request's
  diff. Such a comment goes into the review's text with its file, lines and
  code, and a link to those lines at the commit they were read from: the
  version's head for the new side, its base for the old. The same link is
  added to every other comment GitHub cannot place (8.6).

**The agent sees the declarations.** `get_diff` starts each file with its
declarations changed, one line each with its state, so an agent can sort by what
the change does to the code's structure, with the change lines each covers in
the form `assign` takes. They are labels the server computed, like the diff's
own. A file lists at most 40, then says how many more; a file whose code is not
read within a few seconds says so, and the diff follows without waiting.

## 9. Storage and safety

- SQLite in the data directory, beside the stores, so there is one place to find, back up or delete. Reports, revisions, sections, assignments
  (as ranges), reviewed ranges, threads, messages, reviews with their frozen items
  and export text, and an append-only event log that feeds live updates.
- One git object store per reviewed repository in the data directory (3.2).
- Review state is personal and never written into the repository.
- The daemon of the machine's default data folder is always at
  `http://127.0.0.1:12321`, so links and pages left open still reach it after a
  restart, or after a newer diff delver replaces it; a page served by an earlier
  version says so and offers to reload.
  A named instance has a port of its own in the same way (3.3), a daemon of any
  other data folder takes a free port, and when its port is taken a daemon takes
  another for that run and says which.
- The daemon binds to `127.0.0.1`, and reaches the person's tailnet only when
  they turn that on, through Tailscale, by the rules of 9.2. Anyone who can reach
  its port gets in, with no code, token or cookie: reading, ticking, writing
  drafts, finishing and posting a review and deleting a Delve. Whoever reaches it
  is the one reviewer diff delver has. An address works as often and for as long
  as what it shows exists, so a link from the command, from an agent or from the
  browser's history always opens its page. Three checks remain, and no person sees
  them: the daemon answers only a request whose `Host` names the machine itself
  (`127.0.0.1`, `localhost` or `[::1]`, at any port, so a forwarded port works), so
  a web page cannot reach it through a name of its own; and it refuses every
  change whose `Origin` is not the address the request came to, so another site's
  page open in the person's browser cannot make changes; and it serves another
  site's request only when it opens one of its pages in the tab, never an API
  call, an image or a script, and never a page whose address names a folder for
  it to look at, so another site cannot have it run git in a folder of its
  choosing. A link to a Delve from anywhere still opens it. Pages cannot be framed by
  another site, and load only the daemon's own resources and scripts. Accepted:
  any program the person runs, an agent among them, and anyone who can reach the
  port, through a forwarded port or another account on the machine, can read and
  change everything diff delver holds; and a browser too old to say where a
  request came from (`Sec-Fetch-Site`) is treated as one of diff delver's own
  pages, so with one another site can still have the daemon look at a folder it
  names, though not change anything or read what it finds.
- A release asks GitHub for its newest release at most once a day, with no token and nothing about the person, and not at all once the person turns that off.
- While the tailnet is served (9.2), anyone the tailnet lets reach the machine
  from another device gets in. Where the second listener cannot tell
  `tailscaled` from the person's own programs, because `tailscaled` runs as the
  person, as it does with userspace networking, a program running as the person,
  an agent among them, can connect to it and pass as another device. That is
  accepted, as such a program can already reach the daemon on the machine. Where the system does not say which account made a
  connection at all, the tailnet is not served, since any account on the
  machine could then pass as another device.
- Agent Markdown is sanitised. Raw HTML is not rendered.
- Diff content is untrusted input to the agent. The skill says to treat it as data.
- Human-only state (reviewed marks, comments, flags, the review) has no MCP write
  path. An agent cannot close or delete a report either.
- `/mcp` requires its own bearer token, which `diff-delver mcp` reads from the
  data folder, so no person handles it. That token grants access only to MCP.
  The command's separate bearer token alone turns serving on the tailnet on or
  off and stops the daemon; no page can do either.
- The daemon runs git in the repository being opened with that repository's own
  settings, as the person's own git does there, so opening it can run commands those
  settings name, such as a clean filter. For the command, that is the folder the
  person ran it in. For an agent, it is only the folder the agent was started in,
  never one the agent names. An agent that can write that repository's git settings
  can therefore have commands run when a report is opened. That is accepted for now:
  such an agent can already have them run by the person's own git.
- An agent reads files only from the snapshot, never from the working folder, and
  never one larger than 8 MiB.
- For a local repository the daemon makes one kind of network call, and only when
  the person presses the button for it: asking the repository's remotes which
  commits their branches are at (3.1). It runs the person's git with that
  repository's settings, as `git fetch` there would, so it can run what those
  settings name for reaching a remote: an ssh command, a credential helper, a
  remote's own upload command or transport. That is the same exposure as the
  bullet above, reached by a button on the page and never by an agent or by
  loading a page. It never asks for a password or passphrase, stops after a time
  limit with everything it started, and never shows or logs a password that a
  remote's address holds.

### 9.1 Disk usage

Reports are kept indefinitely and each repository's store holds whole trees, so
the UI has to show where the space goes.

Snapshots of one repository share objects, so sizes do not simply add up. Each
report therefore gets two figures:

- **Own**: what deleting it would free. These are the objects nothing else in the
  store refers to.
- **Shared**: what it uses in common with other reports of the same repository.

A pull request's report counts the downloads kept for it (3.1) as its own, by the
size of the pack each one is. Its rows in SQLite are small and are not
counted.

Where it is shown:

- both Delve lists, by expanding the file count ("About 40 MB on disk", own,
  with shared on hover)
- a **Storage** page, linked from the reports list: each repository's store with
  its size on disk, the database's size, each with when it was measured, the
  reports inside each store, largest first, and delete
- the delete confirmation, as "Deleting it frees about 40 MB on disk within about an hour"

A report not measured yet says so, or nothing in the list. Per-snapshot figures on
the report's history are not built: a snapshot is not deleted on its own.

How it is measured:

- Git lists the objects reachable from what each report holds, one report at a
  time, and gives each object's size on disk (`git cat-file --batch-check`): a
  report's own figure is the objects only it reaches, and its shared figure those
  another report of the store reaches too. A report alone in its store has git add
  up its reach itself (`git rev-list --disk-usage`). Git compresses objects against
  each other, and a delta counts by its own size, so these are estimates and are
  labelled "about".
- A store's size comes from git's count of its objects, and the database's from
  its file, at the same time.
- A store is measured in the background a minute after it last changed (a report
  opened, updated or deleted, or the store collected), and its figures are kept in
  the database. They never block opening a report, and the Storage page only reads
  them. Measuring stops when the daemon stops, and what it did not finish is
  measured next time.
- Space is returned to the disk when the store is collected, which deleting a
  report triggers. Objects written within the last hour are kept through a
  collection, so the store is collected again once that hour has passed, and a
  daemon that starts collects again any store with a pack younger than that, once
  it is old enough. The confirmation therefore always says "within about an hour".

What codebase exploration (8.7) has read of each file is kept per blob in the
data folder, apart from the stores, since one blob's results serve every store
that holds it. The Storage page shows its size beside the database's. It is not
part of any Delve's own figure, and a collection drops the results of blobs no
store holds any more. The index of a whole tree is kept in memory only, and made
again from the per-blob results when needed.

### 9.2 Reviewing from another device, over Tailscale

The person can read and review on their tablet or another computer, through
their [Tailscale](https://tailscale.com) network, their tailnet. The website is
served there; `/mcp` never is, since agents run beside the daemon. This works on
Linux and macOS. On macOS the daemon looks for `tailscale` on the path first,
then uses the command inside /Applications/Tailscale.app.

**Turning it on.** `--tailscale`, given to `diff-delver` alone or to any command
that opens something, turns it on and does what the command would do besides.
`diff-delver mcp` never takes it. It is remembered in the data folder: the
running daemon starts serving on the tailnet at once, as every later start of
the daemon does, until `diff-delver tailscale off`, which stops it at once too,
even while it is starting, and never starts a daemon to do so; when a daemon
is running but has not answered for half a minute, it says so and changes
nothing.
`diff-delver tailscale` says whether it is on and gives the address. Only the
daemon of the machine's default data folder can serve on the tailnet, as only it
has the stable port; for any other data folder the command says so and carries
on without it.

When it turns it on, the command prints the address, such as
`https://laptop.example-tailnet.ts.net:12321`, which names the machine as the
tailnet does and always uses port 12321, and says once, plainly: "Anyone who can
reach this computer on your tailnet can read and review your Delves." The first
page opened there can take a few seconds more, while Tailscale fetches the
machine's certificate.

Before remembering anything, the command checks what Tailscale needs and, if
something is missing, says what it is and the one thing to do about it, turns
nothing on and otherwise carries on as it would without the flag:

- the `tailscale` command is not installed;
- Tailscale is not running, or this machine is not signed in to a tailnet;
- the tailnet has HTTPS certificates turned off: it names the page of Tailscale's
  admin console where they are turned on, and says, as Tailscale does, that the
  machine's name is then published in the public log of certificates;
- on Linux, this account may not change Tailscale's settings without `sudo`, for
  which it gives the one command, `sudo tailscale set --operator=$USER`; diff
  delver never runs `sudo` itself;
- port 12321 on the tailnet is already served by something that is not this
  data folder's diff delver.

Once it is on, a daemon that cannot serve on the tailnet, when it starts or
later, because Tailscale is stopped for instance, serves on the machine as
usual, says why in its log, and tries again every minute, reading the machine's
tailnet name again each time, since it can change. The list of Delves and a
Delve's More menu say "Not on your tailnet" with the reason until it works.

**How it is served.** The daemon runs `tailscale serve --https=12321` in the
foreground, as a process of its own, pointed at a second listener of the daemon
on `127.0.0.1` with a free port. Tailscale ends HTTPS on the tailnet with the
machine's certificate and passes each request on. Tailscale removes what a
foreground `serve` set up when it stops, however it stops. It is never served
through Funnel, which would put it on the internet. The second listener
compresses its answers, with brotli or gzip, for a device that takes them, since
a large diff's page is megabytes; the machine's own listener compresses nothing.

The daemon keeps the process id of its `serve` and its second listener's port in
the data folder from the moment it starts it. A daemon that stops, or is
replaced, stops its `serve`, even one still starting, and waits a moment for
Tailscale to stop listing it before it lets its lockfile go, as it does with its
server, so the next daemon finds the port free; one Tailscale still lists, the
next daemon knows as its own. On Linux, where the system's `setpriv` can ask
for it, the system ends the `serve` of a daemon that dies, however it dies.
Where it cannot, the `serve` of a killed daemon is left passing the tailnet's
requests to a port of the machine that another program might take: the next
daemon, before anything else, and `diff-delver tailscale off`, stop the recorded
process if it is still that `tailscale serve`, or else have Tailscale stop
serving the port, and forget it only once it is gone. Only something it has no
record of counts as served by something else. A page open on another device
meanwhile says the daemon was replaced and offers to reload, as on the machine.

**Who gets in.** Anyone who reaches the machine on the tailnet from another
device gets in as anyone on the machine does, with no code, token or cookie: reading,
ticking, writing drafts, finishing a review, posting it to GitHub and deleting a
Delve, and opening something new to review in any repository the person's
account can read, as the person can on the machine. They act as the same
reviewer as the person on the machine, since diff delver has one. Tailscale has
already decided who they are; the tailnet's own access rules, and whom the
person shares the machine with, decide who may reach it. The second listener:

- answers only requests whose `Host` is the machine's tailnet name with port
  12321, as Tailscale sends it, and refuses any other, so a page elsewhere cannot
  reach it through a name of its own;
- answers only a request that comes from another device of the tailnet: the
  last address in `X-Forwarded-For`, which Tailscale sets to where the request
  came from, must be a tailnet address (in `100.64.0.0/10` or
  `fd7a:115c:a1e0::/48`) and not one of the machine's own. Any other request is
  refused with a page that says to use `http://127.0.0.1:12321` on this
  computer: a program on the machine, an agent among them, reaching the tailnet
  address from its own tailnet address, from `127.0.0.1` or from the local
  network would otherwise come in as another device;
- refuses every change whose `Origin` is not exactly
  `https://<the machine's tailnet name>:12321`, one with no `Origin` too, since
  the origin is all that stops another site's page from making changes; pages
  still cannot be framed by another site;
- serves another site's request, another device's page among them, only when it
  opens one of its pages that names no folder, as on the machine (9);
- serves the website and its API, never `/mcp`, and never what stops the daemon
  or turns serving on the tailnet on or off, which it refuses rather than hides,
  by the route the request reaches however its path is written; a token in a
  request is ignored there;
- refuses a connection unless it belongs to the account running Tailscale's
  service. Linux gives the account in its connection tables. On macOS the
  daemon looks up the connecting process with `netstat` and its account with
  `ps`. If the table is empty it checks visible sockets with `lsof`. The account
  must match the network extension or `tailscaled`, so another account on the
  machine cannot pose as the tailnet by connecting to the listener itself. Where
  that cannot tell anything apart, because `tailscaled` runs as the person's own
  account, as it does with userspace networking, the daemon says so in its log
  and only the other checks apply (see 9).

Links in an agent's answers stay addresses on the machine.

**Where the address is shown.** While it is on, the list of Delves, on a line
of its own, and a Delve's More menu have **Open on another device**, which shows
the address of the page being read, to type on the other device, and copies it.
The header, and a Delve's bar, say "On your tailnet" quietly beside the build,
or "Not on your tailnet" when it is on but cannot serve there; either opens the
same dialog, which gives the address, or why it cannot serve and how to turn it
off, so the reason is never only in a tooltip. On a phone the header keeps this
and puts away the build; a Delve's bar puts both away, and its More menu says
it instead.

While it is starting to serve there, as just after `diff-delver --tailscale`
or a restart, the same places say "Starting on your tailnet…", and the dialog
says it is starting instead of giving an address that does not answer yet. The
page asks again every few seconds while it is starting, for a minute at most,
so the address appears without a reload; otherwise it asks only when the person
comes back to the page. Turning it off while it starts counts as turning it off.

## 10. User journeys

Each journey is a named scenario, written from the reviewer's side. The developer
guidance says [how journeys are tested](DEVELOPING.md#testing). J3 and J12 were
dropped, and their numbers are not used again.

| # | Journey | The reviewer can |
|---|---|---|
| J0 | First run | start from a machine with only Node and git, run one command, and finish a first review using nothing but what the page shows |
| J1 | Review local changes with an agent | ask an agent for a report, open it, read section by section, tick slices, comment, submit and paste the review back |
| J2 | Open a diff with no agent | run `diff-delver`, see everything under "Not sorted yet", and still tick, comment and submit |
| J4 | One file, several sections | read a file's slices in different sections, see the other sections' lines folded and open them in place, and follow a cross-reference |
| J5 | Tests with or apart | switch tests between their sections and a separate group without losing ticks |
| J6 | Comment and flag | comment on a range, flag a line, and do both on a non-diff line reached by expanding context or opening the whole file |
| J7 | Ask for more context | get an answer with code excerpts from an attached agent, and copy the request as a prompt when none is attached |
| J8 | The diff changes mid-review | apply an update, keep ticks and comments on unchanged lines, and see new lines waiting to be sorted |
| J9 | A second round | see earlier threads as open, changed or resolved, reply and resolve, and submit review 2 |
| J10 | Look back | open a past review, read exactly what was handed over, and see the report as of that review |
| J11 | Review a GitHub PR | open a repository's open PRs, open one, see a push as its next version, and post the finished review to it, published or as a draft, with a comment GitHub cannot place in its text with a link to its lines |
| J13 | Visual changes | compare a changed image in each mode and see a snapshot image beside its test |
| J14 | Agent notes | hide all notes, dismiss one, promote one into the review; after an update, the notes whose lines did not change are still there as the reviewer left them |
| J15 | Disk space | see what each report takes and what the Storage page holds, delete a report and be told when its space is freed |
| J16 | Reading code | read code coloured by language or plain, in one column or side by side, and with white-space changes hidden, which are still changes they tick |
| J17 | Choose commits to review | open the choose page for a repository, see its branches and commits with their times and sizes, pick a run of commits or a whole branch with the keyboard, open it, and see when the repository last fetched and whether origin has moved on |
| J18 | Draft comments | open a Delve from an agent's link, comment on a line or a run of lines from the line itself, see each comment at its lines and in a list that goes to it, edit and delete one, and keep what was typed through a refused save and an update |
| J19 | Move between Delves | go from a Delve to another through the panel that lists the others, open the choose page for the Delve's repository from the panel and open a branch there, and reach the list from the header, where each repository offers the same way to open something new, with no terminal |
| J20 | Have an agent sort this Delve | on a Delve no agent has sorted, open the steps under "Not sorted yet", copy the command for an agent, the folder and the sentence that names this Delve, see the page say an agent connected, and see the steps give way to the agent's sections |
| J21 | The overall review | write an overall review in the draft review pinned to the bottom of a Delve, put it away and see its first words and how many comments there are, change it, and find it at the top of the finished review |
| J22 | Read a section in the agent's order | open a section the agent ordered, read its steps in order with the agent's note on each, a file split over two steps among them, tick each step and move on with `r`, and see lines no step names come last |
| J23 | Review on a phone | open an unsorted diff at 390 px, see code and the next step, open Sections over the diff, close it with Escape, choose a file from it, and start reviewing from the expanded dock; a long title on two lines in the full bar and the tools tucked away once they scroll down |
| J24 | Review from another device | turn on serving over Tailscale with one command, see the tailnet address and be told who can reach it, type it on another device, open a Delve there and tick and comment with no code to enter, see it on the machine's own page, and turn it off |
| J25 | What changed since my review | come back to a Delve after the author answered review 1 with new commits and then a rebase onto a newer main, see what happened since in one line, show the changes since review 1, read each comment beside the change made in answer to it with the rebase's own changes folded away, tick what changed, compare with an earlier version instead, and go back to the whole diff |
| J26 | Searching the diff | search the whole diff, move from match to match with its options, into a closed file and side by side, keep the search through an update, and come back to where they were and to a bookmark, also after opening the page again |
| J27 | Opening files | open changed and unchanged files by name, see a changed file before its change and go from its margin to the change, and search the whole repository and open a line found there |
| J28 | Marking as they read | mark each file reviewed with `r` as they finish it, and move on or go back while diff delver is slow to answer, with nothing marked where they did not mean |
| J29 | A long title | see a long title cut short in the full bar, which draws in to one line as they scroll down or move to the next file and opens out as they scroll up or open the panel of other Delves |
| J30 | A newer release | see beside the build that a newer release of diff delver is out, read which one and the one command that upgrades, turn checking for new releases off, and turn it back on from the list of Delves |
| J31 | A second round on a phone | at 390 px, come back to a Delve the author updated after review 1, see the lines new since the version before marked on their numbers, show the changes since review 1 with a line put back as it was, and reply to an earlier comment |
| J32 | Rendered Markdown | read a changed README as GitHub shows it, with the blocks added and removed marked and the words a reworded block changed marked, a picture from the repository and a box in place of one from the web, fenced code coloured by its language, go from a footnote's reference to the footnote and back, go from a block to its source lines and comment there, see the block's marker for the comment and go from it to the comment, and switch back to the source |
| J33 | Declarations changed | press Start reviewing on a Kotlin change and land, after the section's summary, on its declarations changed, a panel drawn as a file is, its heading like a file's header: the classes and functions it adds, removes, changes, renames and moves, gathered by file, each with its header first and its state at the right, a run of the same state tagged once, in the order the section reads, under what holds them; a signature change as its old header removed over its new one added, lined up; go from a row to its lines, peek at a type named in a header, comment on a declaration from its state and find the comment under its header's lines in the diff, press `n` from the panel to the section's lines and see it counted as read; see a declaration split between two sections listed in both, the panel open with its own checkbox in a section of one file, the panel and its step gone when View hides Declarations changed, and on a phone the panel edge to edge, its rows with a signature change whole, a long list folded to its first rows |
| J34 | Exploring the code | see the one-time hint, peek with the keyboard at the definition of a name on a changed line while the first index is built and see how far it has got, see it is changed in this Delve and go there, look up a name on a removed line before the changes and switch to the other side, open another definition in the file reader, go on from name to name, walk back along the trail, return to the review in one press, find a definition's references, comment on a line of a file the diff does not change, find that comment from the draft review's list and in the finished review's text, and see what the page says when a name has several candidates, none, or a repository past the limit |
| J35 | Exploring on a phone | at 390 px, tap a name to peek at its definition in a sheet, correct a near miss from the line's names, choose a name from Names on this line in the line number's menu, open the definition, go on to two more, see the trail folded to its last step and a count, close a sheet with the back gesture, and get back to the review from the reader's bar |

The agent interface is also tried with real coding agents. Recorded sessions of
Claude Code and Codex sorting fixture diffs through the MCP server are kept in the
repository; the tests replay them, and what a replay leaves on the page is checked
like a journey, with committed screenshots. The developer guidance says
[how trials are run](DEVELOPING.md#agent-trials).

## 11. Build order

All of this is v1; the order is chosen so each step is usable. Each step ends with
its journeys passing.

1. **Core and viewer.** Snapshots from local git, the line model,
   coverage, SQLite, the no-argument start, the overview, file view, context
   expansion, ticks. J0 as far as ticking; part of J2.
2. **Agent categorisation.** MCP server, stdio shim, `setup`, skill, sections, `assign`,
   coverage, guided view, `Ignored`, tests toggle. J4, J5.
3. **Review.** Comments, flags, agent notes, draft and submit, clipboard and file
   export, `get_review`, reports list, past reviews, sizes and the Storage page.
   J0, J1, J2, J6, J14, J15.
4. **Live loop.** Request queue, agent presence, "Copy as prompt". J7.
5. **Revisions.** Change detection, carry-over, thread status across reviews,
   report timeline and "as of this review". J8, J9, J10.
6. **More sources.** GitHub PRs, posting a GitHub review. J11.
7. **Visual diffs.** Image viewer, snapshot-image pairing and rendered Markdown. J13, J32.
8. **Codebase exploration.** Comments anywhere, the code worker and the first
   packs, declarations changed, go to definition and the reader's trail, find
   references, then the other packs. J33, J34, J35.

The order is a plan, not a rule: the project owner moves work ahead when it is
wanted sooner. Finishing a review with comments (step 3) and the image viewer
(step 7) were built before the rest of steps 3 to 6.

## 12. Requirements check

| # | Requirement | Where |
|---|---|---|
| 1 | Every file accounted for | Three buckets, server-computed coverage, file tree view (4.2, 8.2) |
| 2 | A file in several sections, by line | Change lines and slices (4.1, 4.3) |
| 3 | Subscription LLMs via skill and MCP | Section 7 |
| 4 | Track reviewed files | Slice ticks stored per line (5) |
| 5 | Flag or comment on lines | Threads (5, 8.3) |
| 6 | Explore adjacent non-diff lines | Context expansion, whole-tree file viewer, codebase exploration (3.1, 8.3, 8.7) |
| 7 | More context on demand | Requests and `references` (7.2) |
| 8 | Copy review for an LLM | Reviews and finishing (6.3, 8.6) |
| 9 | Visual diffs | Section 8.4 |
| 10 | Tests with sections or separate | Roles and the toggle (4.4) |

## 13. Out of scope for now

- **Regrouping at the reviewer's request.** The breakdown is read-only in the UI
  and there is no "regroup" request. The agent sets the breakdown when it builds
  the report and when it sorts new lines after a diff update.
- **Patch-file sources.** They have no surrounding content.
- **Navigation that knows types.** Codebase exploration (8.7) finds definitions
  by name. Compiling the code, or running a language server, which would know
  types, is out of scope. A language without a pack gets none of this.
- **Sharing and multiple reviewers.** One reviewer, on one machine or, through
  their tailnet, their other devices (9.2). Anyone else the tailnet lets in acts
  as that same reviewer.
- **Retention rules.** Everything is kept until a report is deleted.

## 14. To verify before building

- Copy time and disk use of the snapshot store on a large repository.
- How close the per-snapshot size estimates are to the space actually freed.
- Serving over Tailscale (9.2): that a request reaching `serve` arrives with
  where it came from last in `X-Forwarded-For`, whether from another device,
  from the machine's own tailnet address, from `127.0.0.1` or from the local
  network. Also whether the App
  Store's Tailscale, which is sandboxed, can pass requests to `127.0.0.1`.
