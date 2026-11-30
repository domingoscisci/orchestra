# 0007: Persist TeamRuns with serialized SQLite transactions

Status: Accepted for SQLite; migration decision amended by ADR-0008
Date: 2026-11-28
Decision owners: Domingo Scisci
Supersedes: [ADR-0005](0005-task-board-persistence.md) for storage, capacity,
migration, and concurrency
Related: [plan 0006](../planning/0006-approved-task-board-api-and-panel.md),
[team data model](../model/team-data-model.md),
[no-migration decision](0008-new-team-runs-without-kv-migration.md)

## Context

ADR-0005 placed the optional board inside the existing
`team:<rootSessionID>` value in OpenCode plugin storage. That API supports
`get`, `set`, `remove`, and `scan`, but not transactions, compare-and-set, or
leases. Separate OpenCode processes can access the same plugin key, so an
in-process queue and monotonic revision cannot prevent cross-process lost
updates or serialize concurrent authorized mutations.

A design-only runtime spike on OpenCode 2.2.6 verified `node:sqlite` inside
the plugin process: Bun 1.4.4, Node compatibility 26.3.0, SQLite 3.54.0.
Two independent processes opened a shared temporary database, observed
SQLite writer contention, and recovered after an uncommitted writer was
terminated. The production app-data path and ACL inheritance were not tested.

## Decision

### Source of truth and path

- Store one serialized `TeamDocument` per run in a SQLite `team_run` row
  keyed by `rootSessionID`. Keep the board optional in the document for
  migration compatibility. The plugin remains the source of truth; the
  service remains a read-only projection.
- Use `<orchestraDataDirectory()>/team-runs.sqlite`, where
  `orchestraDataDirectory()` is a single shared resolver used by the plugin
  and service. This ADR does not establish the resolver's actual defaults or
  whether `ORCHESTRA_DATA_DIRECTORY` already exists; verify those against
  current code and host packaging before implementation.
- The path must be absolute, canonical, stable across processes, owned by the
  current user, and on a local filesystem. Reject unresolved, symlinked,
  network, or cloud-synchronized locations. Do not put the database in a
  session, repository, worktree, cache, or temporary directory.
- Create the directory with user-only permissions (`0700`) and the database,
  journal, and backup files with user-only permissions (`0600`); verify
  equivalent owner-only ACLs on Windows. All OpenCode processes for this
  installation must resolve the same path.

### Runtime and SQLite configuration

- The verified initial runtime is OpenCode 2.2.6 with Bun 1.4.4,
  Node compatibility 26.3.0, and SQLite 3.54.0. Treat this as the initial
  tested support point, not a guarantee for every OpenCode or OpenChamber
  version.
- At startup, dynamically import `node:sqlite`, verify `DatabaseSync`, query
  `sqlite_version()`, and verify database open/configuration and a local
  transaction. Cross-process lock checks are release tests, not startup work.
  If the runtime or database path is unsupported, fail closed before any
  mutation. Never fall back to plugin KV writes.
- Begin with rollback-journal mode, `synchronous=FULL`, `foreign_keys=ON`,
  and an explicit 600 ms `busy_timeout`. The spike tested the default journal
  and 600 ms busy timeout; verify all production PRAGMAs in the release suite.
  Bound application retries; after the retry budget, return a typed
  `storage_busy` error without partial writes.
- Keep transactions short. The database is local to one user installation;
  SQLite's single-writer serialization across all runs is acceptable for the
  board's low write rate. Do not use this file on a network filesystem.

### Data and mutation model

```sql
CREATE TABLE team_run (
  run_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  document_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

```

- `run_id` is the Team Lead/root session ID. `document_json` contains the
  complete `TeamDocument`; keep the current domain schema and `/team`
  contract. Add a schema version and a migration marker in database metadata.
- Do not require persistent per-run ownership, a lease, or a fencing
  generation. Different authorized members/processes may mutate the same run.
- Every mutation runs in one `BEGIN IMMEDIATE` transaction. It must verify
  authorization, read the current document and revision, validate and apply
  the operation, enforce byte limits, and update the document and revision
  (`revision + 1`) before commit. SQLite serializes competing writers; every
  later transaction sees committed state. Revision checks and updates remain
  inside that same transaction, and stale expected revisions are rejected
  atomically when supplied.
- The current in-process queue may remain as a contention optimization, never
  as the correctness boundary. Keep dispatch outside the database transaction:
  persist its intent first, send once, and preserve uncertain attempts for
  authorized reconciliation; SQLite does not make prompt delivery atomic.

### Size and write limits

- Keep `BOARD_MAX_BYTES = 512 * 1024`, measured as UTF-8 bytes of the final
  serialized board.
- Add `TEAM_DOCUMENT_MAX_BYTES = 768 * 1024`, measured as UTF-8 bytes of the
  final serialized complete document, including wrapper and roster. Enforce
  both limits before commit on every TeamDocument write, including legacy
  assignment/session updates. A board may use the full 512 KiB only when the
  enclosing document remains within its total cap.
- Reject an over-limit mutation atomically with the existing document
  unchanged. Preserve oversized legacy values; do not truncate or auto-prune.
- Before migration, prove the supported runtime can store, read, and verify a
  valid maximum-size TeamDocument and a 960 KiB synthetic SQLite value,
  providing 25% headroom over the 768 KiB document cap.
- **TASK-2028c9 verification (macOS, 2026-11-28):** An isolated local plugin
  ran on OpenCode 2.2.6 / Bun 1.4.4 / Node compatibility 26.3.0 / SQLite
  3.54.0. A valid TeamDocument round-tripped at exactly 786,432 UTF-8 bytes;
  its write/read SHA-256 matched
  (`c948bcfd2e9e585fa8351d883c18e2f2d903f504cebca228007acb8ed53d6c6d`).
  A separate synthetic SQLite value round-tripped at 983,040 bytes with
  matching SHA-256
  (`b1126a60d31aa8430ad4a0713b36e99d60fa4538e198069a70c799068567146f`),
  196,608 bytes (25%) above the document cap. Config, marker, and databases
  were under a canonical temporary root; the root and marker realpaths were
  verified, then the root was removed. No TeamRun data was accessed.
- This verifies the size gate only on the stated macOS host/runtime; Linux and
  Windows remain unverified.

### Migration, backup, and rollback

**Historical cutover design:** ADR-0008 supersedes the migration and
old-bundle release requirements below. They apply only if migration is
separately proposed again; new teams use the per-root legacy check instead.

The operator procedure and no-go checklist are in
`_docs/runbooks/team-run-cutover.md`. **Migration decision: NO-GO.** The
host-managed gate preventing KV-only bundles from starting has not been
demonstrated. Do not access real `team:` values, migrate, or promote until
every precondition in that runbook has evidence and approval.

### Atomic promotion contract (TASK-722ce9)

**No file-level promotion protocol is approved or currently supported on
macOS, Linux, or Windows.** `fs.rename()` alone is not an adequate portable
contract for replacing the canonical database. A same-filesystem POSIX rename
can provide atomic namespace replacement, but that is not the same as durable
publication after power loss. Existing SQLite connections also retain access
to the old file object after its pathname is replaced; old and new processes
can therefore write different database instances. Windows replacement uses
different APIs and handle-sharing rules, and Node's generic rename API does
not express the complete platform-specific durability contract.

SQLite sidecars make raw file swaps unsafe unless all connections are stopped,
the staging database is closed and verified, and no journal/WAL/SHM state is
left behind. This store currently requests `journal_mode=DELETE` and
`synchronous=FULL`; do not manually delete sidecars or infer that these
settings make pathname replacement atomic.

**Recommended architecture:** keep one canonical SQLite pathname and import
the validated staging rows into that database in one SQLite transaction,
including the migration source hash/status in the same commit. Preserve the
verified KV backup and leave KV untouched. This avoids replacing a live
database file and lets SQLite provide the transaction boundary.
`TeamRunStore.importBatch()` now implements this narrow importer separately
from per-run `mutate()`. Its synthetic transaction and interruption evidence
are recorded below. The importer is not wired to real KV reads or the canonical
production activation path; until host enforcement, quiescence, path/ACL, and
operator recovery gates are independently cleared, cutover remains NO-GO.

An alternate file-generation/rename design would require platform-specific
native adapters or an immutable-generation pointer protocol, explicit handling
of old open handles, a consistent SQLite backup, directory/volume durability,
and failure recovery. It is not selected. There is no claim of promotion
support on any OS or filesystem today.

Synthetic evidence covers page ordering/cursor semantics in a separate isolated
OpenCode 2.2.6 probe. The fixture test separately simulates `team:`-only
exclusive-cursor pagination, owner-only backup, validation, staging,
hash/count/schema/integrity checks, and failure cleanup in
`tests/team-run-migration-node.mjs`. It verifies a retained backup against its
entry hashes and a re-scanned synthetic source, detects a changed fixture, then
rebuilds into fresh paths and asserts identical source hash and rows.

`TeamRunStore.importBatch()` performs batch row inserts and writes migration
hash/status/count in one `BEGIN IMMEDIATE` transaction. It rejects existing
run IDs and different source hashes without overwriting data; a retry of the
same hash is idempotent only if the recorded count and every imported row
match. Synthetic tests inject a pre-commit failure, kill a child during the
transaction, kill a child after commit before response, and retry. They verify
rollback or committed rows/markers as appropriate and `integrity_check`.

This is fixture-only evidence, not filesystem-fault recovery or a production
resume protocol. The test double does not call host `storage.scan`. The
importer has no production path or KV integration and does not prove process
quiescence, canonical path/ACLs, host enforcement against restart/downgrade, or
cross-platform runtime support. No file-replacement promotion protocol is
implemented or simulated. The migration helper remains offline-only and is not
an automatic startup migration.

Before authorizing any migration, synthetically test the recommended
transactional-import protocol: fail before commit and prove no rows or migration
marker are visible; fail after commit-before-response and prove the full import
and marker are visible; retry with the same source hash without duplication;
reject a different source hash; kill the importer during the transaction and
check rollback plus `integrity_check`; preserve prior canonical rows; verify
backup recovery and private ACLs. Run this matrix on every declared runtime
and OS. If a filename-swap design is chosen instead, separately test rename
failure before/after publication, open-handle behavior, sidecar absence, and
power-loss durability on each supported filesystem using native APIs.

### Release gates

- Verify identical production path resolution and private file permissions from
  two independent plugin processes. The isolated scan probe is not this proof.
- Verify the actual data-directory helper, environment override, and platform
  defaults against source and packaged runtime. `storage.scan` shape, ordering,
  and exclusive cursor behavior are verified only on isolated OpenCode 2.2.6;
  this does not verify the production path, maximum `limit`, or other host
  versions.
- Verify the runtime guard on every supported OpenCode/Bun combination.
- Test two independently authorized writers/processes mutating the same run:
  both operations complete, revisions advance, and neither update is lost.
  Include conflicting transitions and verify the second transaction validates
  against the first transaction's committed document.
- Kill a writer before commit and after commit-before-response; verify
  rollback/commit boundaries, integrity, and idempotent retry behavior. Keep
  uncertain prompt delivery pending; never blindly resend.
- Measure the maximum valid serialized `TeamDocument`, enforce the 768 KiB
  cap, and pass the 960 KiB write/read test before migrating real data.
- Test migration backup, interruption, resume, promotion, old-bundle blocking,
  and rollback using synthetic data before any real `team:` value is migrated.

## Options considered

- **Keep plugin KV plus an in-process queue:** least change, but no atomic
  read-modify-write or cross-process serialization; rejected.
- **Add host CAS/transaction APIs:** best abstraction if the platform
  provides them, but none are present in the verified host contract; deferred
  unless SQLite path/runtime gates fail.
- **SQLite at the app-owned local path:** selected. It provides process-shared
  transactions and recovery on the tested host. Costs include a new source of
  truth, migration/downgrade complexity, global writer contention, and a
  required host bundle gate.
- **A lockfile around KV operations:** rejected. It is not a portable,
  transactionally coupled storage primitive and creates stale-lock hazards.

## Consequences

- SQLite transactions replace KV writes as the persistence commit point.
  Every authorized writer must update the document and revision in the same
  transaction.
- The TeamDocument remains a single JSON record, limiting schema migration
  and preserving the existing domain model.
- The production path, host version gate, maximum-document fixture, and
  bundle parity remain release blockers until independently tested.
  Migration is not part of the release path under ADR-0008.
- No live TeamRun data is migrated by this decision or ADR update.

## Path and ACL verification (TASK-8041ed)

Initial source and packaged-bundle inspection on 2026-11-28 found:

- The plugin and service resolve the same configured path in
  `src/index.ts` and `service/main.ts`. The committed `plugin/index.js` and
  `service/main.js` contain equivalent logic. The development bundle uses
  `Orchestra Dev` in both components.
- Defaults are `~/Library/Application Support/Orchestra` on macOS,
  `%APPDATA%/Orchestra` (or `~/AppData/Roaming/Orchestra`) on Windows, and
  `$XDG_DATA_HOME/orchestra` (or `~/.local/share/orchestra`) elsewhere.
  `ORCHESTRA_DATA_DIRECTORY` replaces the production directory; the dev build
  appends `Orchestra Dev`.
- The original resolver did not require an absolute path, canonicalize with
  `realpath`, reject symlinks, or verify a local filesystem.
- Original plugin directory mode operations did not verify effective ACLs.
- The original SQLite primitive did not secure or verify its injected path.

`src/data-directory.ts` now provides the shared plugin/service path resolver.
It requires absolute non-root overrides, rejects common cloud-sync path markers,
rejects symlink components, canonicalizes the directory, checks its owner,
and creates/verifies POSIX `0700` directories and `0600` database files.
Windows handling uses PowerShell to apply and verify a protected ACL with only
the current user SID; local-volume checks reject unsupported filesystems.
Both TypeScript sources use the shared resolver, and the SQLite primitive
secures its injected path before opening the database. The source plugin and
service use the shared resolver; the plugin uses the SQLite store.
On 2026-11-29 the checked-in plugin, panel, and service bundles were regenerated
from source and package marker tests were added. This is static bundle-parity
evidence, not a release or installed-extension smoke.

Isolated temporary-root path, symlink, directory/file mode, service resolver,
and SQLite tests pass on macOS. Linux and Windows were not available and remain
unverified. In particular, the Windows PowerShell ACL implementation and local
volume check have not been exercised. Cloud-sync rejection uses known path
markers and cannot identify an arbitrarily renamed or custom sync root.
No production path was accessed and no live data was read or changed.

**Gate: source integration present; cross-platform verification blocked.**
Do not release SQLite writes until supported host/runtime environments verify
canonical shared paths and effective permissions. Treat unknown filesystems,
paths, or ACL states as unsupported and fail closed. Repeat isolated
two-process path/permission checks before release.

## Legacy bundle and writer-quiescence gate (TASK-c974f5)

The installed host reports OpenCode `v2.2.6`. The pinned source provides a
potential startup gate: `PluginModule.make().load()` checks `plugin.use` against
the configured target before calling the module loader. For versioned package
targets it strips the version suffix first, so a package policy blocks all
versions of that package; local plugins are checked by absolute path. The
policy schema in this release includes `plugin.use`.

References:

- [v2.2.6 plugin module](https://github.com/anomalyco/opencode/blob/v2.2.6/packages/core/src/plugin/module.ts)
- [v2.2.6 plugin policy schema](https://github.com/anomalyco/opencode/blob/v2.2.6/packages/schema/src/config/policy.ts)
- [v2.2.6 config discovery](https://github.com/anomalyco/opencode/blob/v2.2.6/packages/core/src/config/discovery.ts)

An isolated CLI probe used a temporary HOME/XDG tree, temporary project, and a
synthetic auto-discovered plugin whose module import wrote only a sentinel file.
The baseline process imported it. A second process with a user-config
`plugin.use` deny still left the sentinel, so the experiment did not establish
that the intended deny was enforced. The probe did not access Orchestra storage
or any TeamRun key. OpenCode also loads fixed system/managed policy sources
outside the temporary HOME, so this result cannot distinguish a test-policy
loading problem from higher-precedence host configuration. `debug config` did
not return within the isolated command timeout.

More importantly, a policy that blocks future plugin loads does not prove that
already-running OpenCode processes have unloaded an older plugin or stopped
writing KV. The shared background service and `--standalone` processes are
separate process lifetimes; a config change is not a quiescence acknowledgment.
The source-level policy gate is therefore a candidate control, not proof of a
global writer barrier.

**Gate: not demonstrated; do not migrate or cut over.** Before migration,
require a host-managed deny for every legacy plugin target, validated on
OpenCode 2.2.6 in an isolated host with the policy source and precedence
explicitly observed. Then stop all OpenCode server processes, including
standalone instances, and verify process exit before taking the KV snapshot.
If the deployment cannot enforce the deny and account for every writer, fail
closed and keep migration disabled. Never treat the SQLite database marker or
plugin config reload as a lock against KV-only bundles.

The offline cutover sequence, synthetic fixture evidence, recovery limits, and
operator no-go checklist are in the
[TeamRun cutover runbook](../runbooks/team-run-cutover.md). It remains
design-only: production KV access, startup migration, promotion, and cutover
are prohibited until the host-enforcement and process-quiescence evidence above
is recorded and reviewed.
