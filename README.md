# Night Crew

An overnight tech-debt crew, built for the WeMakeDevs Night Shift hackathon.

While the team sleeps, Night Crew works through SonarQube issues: Omega agents
queue them, Tirion writes patches, and **nothing is marked merge-ready unless
SonarQube's quality gate passes**.

## Pipeline

```
scout -> fixer -> verifier
```

## Agent roles

### Scout
An Omega agent that pulls open issues from SonarQube, ranks them, and queues
the ones worth fixing tonight.

### Fixer
Tirion takes each queued issue and writes a patch for it.

### Verifier
Re-runs SonarQube analysis on each patch. A patch is marked merge-ready only
when the quality gate passes; anything else stays unmerged for a human to
review in the morning.

## Requirements

- Node.js >= 22.18

## Run

```sh
node src/index.mjs
```

## Licence

Released under the MIT License. See [LICENSE](LICENSE).
