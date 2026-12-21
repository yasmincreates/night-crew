# Night Crew

An overnight tech-debt crew, built for the WeMakeDevs Night Shift hackathon.

While the team sleeps, Night Crew works through SonarQube issues: Omega agents
queue them, Tirion writes patches, and **nothing is marked merge-ready unless
SonarQube's quality gate passes**.

> **Demo target.** The default target, `night-crew-target` (SonarQube Cloud
> project `yasmincreates_night-crew-target`), is a demo repository seeded with
> deliberate tech debt. It is not a production codebase.

## Architecture

`shift.mjs` is one Omega Core workflow (`@future-agi/omega-core` 1.0.1):

```
input -> scout -> fixer -> verifier -> report
```

Each stage is an Omega agent with a single tool. By default the agents run on
scripted fixture models (no key, no network for the model); set `NIGHT_MODEL`
to run them on a live Omega provider instead.

After every node the runner emits `workflow.checkpointed`. Night Crew writes the
checkpoint atomically to `runs/<run-id>.checkpoint.json` and logs a timestamped
line to `runs/<run-id>.jsonl`. The data each agent hands to the next is kept in
`runs/<run-id>.data.json`, so a resumed shift continues from the next node
without redoing finished work.

### Scout
Fetches open issues for `SONAR_PROJECT_KEY` from the public SonarCloud API
(`/api/issues/search`), records the issue count and the project's current
quality gate status, and queues issues by severity (BLOCKER > CRITICAL > MAJOR
> MINOR > INFO). The identical-branches issue (rule S3923) in `src/pricing.js`
is classified **needs-human**: both refund-rounding branches are the same, and
only a human can say what refunds should do. Everything else is **fixable**.

### Fixer
Takes fixable issues one at a time, up to `MAX_FIXES` (default 1), and runs
Tirion headlessly in `TARGET_REPO`:

```
tirion -C <target> --access workspace --prompt-permission-mode fail-on-ask \
  --timeout 600 --format result-json \
  --prompt "Fix only this SonarQube issue: <message> in <file> line <line>. ..."
```

It records Tirion's exit code, the files the fix touched and `git diff --stat`.
It refuses to start a fix in a target with uncommitted changes. With
`DRY_RUN=1` it only logs the command it would run and calls nothing.

### Verifier
For each attempt it checks that Tirion exited 0, that the diff is non-empty and
touches only the issue's file, and that every changed file still loads with a
`node` import. It then labels each attempt, with a reason (see the
refuse-to-merge rule below). It never commits, pushes or merges.

### Morning report
`runs/<run-id>.md` lists the issue count before the shift, the queue, the
Candidates, Merge-ready and Needs human sections (with reasons), diff stats and
run timestamps.

## The refuse-to-merge rule

Night Crew never commits, pushes or merges. The Verifier uses two tiers:

- **candidate**: "local checks passed, awaiting quality gate". Tirion exited 0,
  the diff is non-empty, touches only the issue's file, and the file still
  loads with `node`. Not merge-ready, and not needs-human.
- **merge-ready**: reserved for a patch whose pushed branch/PR passes a
  SonarCloud quality gate check. Nothing reaches it today.
- **needs-human**: ambiguous issues (Scout) and failed patches (non-zero exit,
  empty diff, stray files, file no longer loads), each with a reason.

**Next step:** pushing each candidate to its own branch and opening a PR, then
reading SonarCloud's quality gate for that branch/PR, is what will earn
merge-ready. It is not implemented yet.

## Requirements

- Node.js >= 22.18
- `tirion` on `PATH` (only for live fixes)
- A clean git worktree in `TARGET_REPO`

```sh
npm ci
```

Copy `.env.example` to `.env` to set `TARGET_REPO`, `SONAR_PROJECT_KEY`,
`MAX_FIXES`, `DRY_RUN` and `NIGHT_MODEL`; variables set in the shell win.

## Run

Run IDs are letters, digits, `-` and `_`; each `start` needs a fresh one.

Dry run (PowerShell):

```powershell
$env:DRY_RUN='1'; node shift.mjs start dry-run-1
Get-Content runs/dry-run-1.md
```

POSIX shells: `DRY_RUN=1 node shift.mjs start dry-run-1`.

Live fix (changes files in the target, never commits):

```powershell
$env:DRY_RUN='0'; $env:MAX_FIXES='1'; node shift.mjs start night-1
```

Resume an unfinished shift with the same settings it started with:

```powershell
node shift.mjs resume night-1
```

### Recovery drill

`PAUSE_FOR_DRILL=1` makes `start` wait 30 seconds after the Scout checkpoint.
Stop the process during the pause (Ctrl+C), then resume:

```powershell
$env:DRY_RUN='1'; $env:PAUSE_FOR_DRILL='1'; node shift.mjs start drill-1
# wait for drill_pause, press Ctrl+C
$env:PAUSE_FOR_DRILL=''; node shift.mjs resume drill-1
Get-Content runs/drill-1.jsonl
```

The log shows `resuming` with `fixer` as the next node; Scout does not run again.

## Credits

The workflow runner, checkpoint-on-every-node pattern, JSONL log, drill and
start/resume CLI are adapted from the WeMakeDevs
[Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift)
starter (`night-shift-starter/shift.mjs`), built on
[Omega](https://docs.futureagi.com/docs/omega/get-started/quickstart).

## Licence

Released under the MIT License. See [LICENSE](LICENSE).
