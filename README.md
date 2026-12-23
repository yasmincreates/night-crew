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
Before each fix it checks the target worktree and logs `worktree_check` with
the case: `clean`, `own-candidate-patches` (every uncommitted change is in a
file belonging to an issue in `runs/attempted-issues.json`, i.e. our own
earlier candidate patches, so the fix goes ahead on top of them) or
`foreign-changes` (other files are changed; the fix is refused and the reason
names those files). With
`DRY_RUN=1` it only logs the command it would run and calls nothing.

**Skip-attempted rule.** `runs/attempted-issues.json` lists every issue key a
real (non-dry-run) Fixer attempt has sent to Tirion, whatever the outcome.
Fixer picks the first fixable issues whose keys are not in that file, and
records each key there right after Tirion returns. Dry runs never record
attempts, and a fix skipped because the target was dirty is not recorded
either. If every fixable issue has already been attempted, Fixer logs
`no_new_fixable_work` and the Verifier and morning report say there is no new
fixable work. Delete an entry (or the file) to let Night Crew retry an issue.

### Verifier
For each attempt it checks that Tirion exited 0, that the diff is non-empty and
touches only the issue's file, and that every changed file still loads with a
`node` import. It then labels each attempt, with a reason (see the
refuse-to-merge rule below). It never commits, pushes or merges.

### Morning report
`runs/<run-id>.md` lists the issue count before the shift, the queue, the
Candidates, Merge-ready and Needs human sections (with reasons), the
Already attempted (skipped) issues with file and line, diff stats and run
timestamps.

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
- A git worktree in `TARGET_REPO` with no uncommitted changes other than
  Night Crew's own candidate patches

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

### Voice handover

Before bed, leave the crew a note:

```powershell
node voice.mjs   # prints http://localhost:4317
```

Open the page, tap the mic and speak (or type), edit the text if needed, then
tap **hand over**. It is saved with a timestamp to `runs/handover.json`. Start
the shift as usual; each run that starts while the file exists puts the text
at the top of its markdown and HTML morning reports under "Your handover".
Speech recognition needs Chrome or Edge; typing works in any browser.

Live interface (demo): https://yasmincreates.github.io/night-crew/ . It goes
live once GitHub Pages is enabled for this repository from the `docs` folder.
That page (`docs/index.html`) is a static copy: the status tiles are a
hard-coded snapshot from a real overnight pass, and a handover is kept in your
browser only. Nothing is sent anywhere.

### Console output

The console shows an ASCII-art start banner, one labelled line per step (`[Scout]`,
`[Fixer]`, `[Verifier]`, `[Report]`, plus `[Checkpoint]`, `[Resume]` and
`[Drill]`) and a closing summary box. Colours are used on a terminal, or when piped
if `FORCE_COLOR` is set (`FORCE_COLOR=0` turns them off); `NO_COLOR=1` always
turns them off. `overnight.ps1` sets `FORCE_COLOR=1` for a coloured console
and strips the colour codes from `runs/overnight-master.log`. The raw JSON events are still written to `runs/<run-id>.jsonl`.

### Overnight launcher

`overnight.ps1` sets `DRY_RUN=0` and `MAX_FIXES=1`, then runs one live pass
(`node shift.mjs start night-yyyyMMdd-HHmm-<pass>`) every `-SleepSeconds`
(default 900) until `-Hours` (default 6.5) have passed. Pass start/finish
lines and all shift output are appended to `runs/overnight-master.log`; a
failed pass is logged and the loop carries on. Thanks to the skip-attempted
rule each pass moves on to the next unattempted issue.

```powershell
.\overnight.ps1                              # full night
.\overnight.ps1 -Hours 0.05 -SleepSeconds 60  # short test, about 3 passes
Get-Content runs/overnight-master.log -Tail 40
```

If script execution is blocked, run it with
`powershell -ExecutionPolicy Bypass -File .\overnight.ps1`. Fixes are never
committed, so candidate patches pile up in the target overnight; later passes
still fix because those files belong to attempted issues. Any other
uncommitted change makes a pass refuse (logged as `fix_skipped`).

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
