# 0008: Create new TeamRuns without migrating legacy KV data

Status: Accepted
Date: 2026-11-29
Decision owner: Domingo Scisci
Amends: [ADR-0007](0007-sqlite-team-run-persistence.md) for migration,
rollback, and the old-bundle release gate
Related: [plan 0006](../planning/0006-approved-task-board-api-and-panel.md)

## Context

ADR-0007 selected SQLite transactions for concurrent writes to new TeamRuns.
Its proposed offline migration of existing `team:` KV values required a
host-enforced old-bundle deny and global writer quiescence. Those controls
were not demonstrated, and the user does not require legacy teams in SQLite.

## Decision

- Do not migrate existing TeamRuns. Do not scan, copy, delete, or dual-write
  legacy `team:` values.
- On activation, when the current root has no SQLite team, read only
  `team:<rootSessionID>` in legacy plugin storage. A present value, including
  malformed data, blocks activation and tells the user to open the team with
  the earlier version or create a new team in a new root session. A KV read
  error fails closed. Recheck before the SQLite write after permission.
- When that key is absent and no SQLite team exists for the root, create a
  new team in SQLite. A legacy team under a different root does not block it.
- Accept that using old and new bundles on the same root can create separate
  KV and SQLite teams. The new bundle cannot stop an old bundle from writing
  KV; the warning and per-root check are not a cross-version lock.
- Retire the offline migration and reverse-migration release gates for this
  no-migration workflow. Do not interpret this as approval to migrate real KV
  data later; that would need a new decision and the cutover safeguards.
  SQLite runtime, path, permissions, and feature regression checks still
  apply independently before any release.

## Alternatives

- Migrate KV to SQLite: preserves legacy teams in the new bundle, but needs
  stronger operational controls and an approved cutover; not required now.
- Keep all teams in KV: avoids split storage but retains cross-process lost
  update risks for the board; rejected by ADR-0007.

## Consequences

Legacy teams remain in KV and are not visible as active SQLite teams. Users
must use an earlier version to access them; new roots start fresh in SQLite.
There is no automatic reconciliation if both versions write the same root.
No real TeamRun data was accessed or migrated by this decision.
