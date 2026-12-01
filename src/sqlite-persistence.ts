import { isAbsolute } from "node:path"
import { createRequire } from "node:module"
import {
  BOARD_MAX_BYTES,
  validateTeamDocument,
  type TeamDocument,
} from "./core.ts"
import { ensurePrivateDatabaseFile } from "./data-directory.ts"

export const TEAM_DOCUMENT_MAX_BYTES = 768 * 1024
const require = createRequire(import.meta.url)

export type StoredTeamRun = {
  runId: string
  revision: number
  document: TeamDocument
}

export type TeamRunImport = {
  runId: string
  document: TeamDocument
}

export type TeamRunStore = {
  get(runId: string): StoredTeamRun | undefined
  mutate(
    runId: string,
    mutate: (current: TeamDocument | undefined) => TeamDocument,
    expectedRevision?: number,
  ): StoredTeamRun
  importBatch(
    entries: TeamRunImport[],
    sourceHash: string,
  ): { sourceHash: string; imported: number; idempotent: boolean }
  remove(runId: string, expectedRevision?: number): boolean
  close(): void
}

export class PersistenceError extends Error {
  readonly code: "storage_busy" | "revision_conflict" | "not_found" |
    "document_too_large" | "board_too_large" | "runtime_unsupported" |
    "migration_conflict"

  constructor(
    code: PersistenceError["code"],
    message: string,
  ) {
    super(message)
    this.name = "PersistenceError"
    this.code = code
  }
}

type SQLiteDatabase = {
  exec(sql: string): void
  prepare(sql: string): {
    get(...args: unknown[]): unknown
    run(...args: unknown[]): unknown
  }
  close(): void
}

type SQLiteModule = {
  DatabaseSync?: new (path: string, options?: { timeout?: number }) => SQLiteDatabase
}

function byteLength(value: unknown) {
  return new TextEncoder().encode(JSON.stringify(value)).length
}

function isBusy(error: unknown) {
  const candidate = error as { code?: string; errcode?: number }
  return candidate?.code === "SQLITE_BUSY" || candidate?.errcode === 5 ||
    candidate?.errcode === 261
}

function parseDocument(documentJson: string): TeamDocument {
  const document = JSON.parse(documentJson) as TeamDocument
  validateTeamDocument(document)
  return document
}

export async function openTeamRunStore(
  databasePath: string,
  options: {
    retries?: number
    loadSQLite?: () => Promise<SQLiteModule>
    testHooks?: { beforeImportCommit?: () => void }
  } = {},
) {
  if (!isAbsolute(databasePath) || databasePath === ":memory:") {
    throw new PersistenceError("runtime_unsupported", "An absolute injected file path is required")
  }
  try {
    databasePath = await ensurePrivateDatabaseFile(databasePath)
  } catch {
    throw new PersistenceError("runtime_unsupported", "SQLite path security checks failed")
  }
  const retries = options.retries ?? 2
  if (!Number.isInteger(retries) || retries < 0 || retries > 5) {
    throw new RangeError("retries must be an integer from 0 to 5")
  }

  let sqlite: SQLiteModule
  try {
    sqlite = await (options.loadSQLite ?? (async () => require("node:sqlite")))()
  } catch {
    throw new PersistenceError("runtime_unsupported", "node:sqlite is unavailable")
  }
  if (typeof sqlite.DatabaseSync !== "function") {
    throw new PersistenceError("runtime_unsupported", "DatabaseSync is unavailable")
  }

  let db: SQLiteDatabase | undefined
  try {
    db = new sqlite.DatabaseSync(databasePath, { timeout: 600 })
    const version = db.prepare("SELECT sqlite_version() AS version").get() as
      { version?: string } | undefined
    if (!version?.version) throw new Error("SQLite version unavailable")
    db.exec("PRAGMA busy_timeout = 600; PRAGMA journal_mode = DELETE")
    db.exec("PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON")
    const journalMode = db.prepare("PRAGMA journal_mode").get() as
      { journal_mode?: string } | undefined
    const busyTimeout = db.prepare("PRAGMA busy_timeout").get() as
      { timeout?: number } | undefined
    const synchronous = db.prepare("PRAGMA synchronous").get() as
      { synchronous?: number } | undefined
    const foreignKeys = db.prepare("PRAGMA foreign_keys").get() as
      { foreign_keys?: number } | undefined
    if (
      journalMode?.journal_mode?.toLowerCase() !== "delete" ||
      busyTimeout?.timeout !== 600 ||
      synchronous?.synchronous !== 2 ||
      foreignKeys?.foreign_keys !== 1
    ) {
      throw new Error("SQLite configuration did not match required PRAGMAs")
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS team_run (
        run_id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL CHECK (revision >= 0),
        document_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
      INSERT OR IGNORE INTO metadata(key, value) VALUES ('schema_version', '1');
    `)
    db.exec("BEGIN IMMEDIATE; ROLLBACK;")
  } catch {
    try { db?.close() } catch {}
    throw new PersistenceError("runtime_unsupported", "SQLite initialization failed")
  }
  if (!db) {
    throw new PersistenceError("runtime_unsupported", "SQLite database did not open")
  }
  const database = db

  let closed = false
  function assertOpen() {
    if (closed) throw new Error("SQLite store is closed")
  }
  function runWithRetry<T>(operation: () => T): T {
    for (let attempt = 0; ; attempt++) {
      try {
        return operation()
      } catch (error) {
        if (!isBusy(error) || attempt >= retries) {
          if (isBusy(error)) {
            throw new PersistenceError("storage_busy", "SQLite remained busy")
          }
          throw error
        }
      }
    }
  }

  return {
    get(runId: string): StoredTeamRun | undefined {
      assertOpen()
      const row = database.prepare(
        "SELECT revision, document_json FROM team_run WHERE run_id = ?",
      ).get(runId) as { revision: number; document_json: string } | undefined
      if (!row) return undefined
      const document = parseDocument(row.document_json)
      return { runId, revision: row.revision, document }
    },

    mutate(
      runId: string,
      mutate: (current: TeamDocument | undefined) => TeamDocument,
      expectedRevision?: number,
    ): StoredTeamRun {
      assertOpen()
      return runWithRetry(() => {
        database.exec("BEGIN IMMEDIATE")
        try {
          const row = database.prepare(
            "SELECT revision, document_json FROM team_run WHERE run_id = ?",
          ).get(runId) as { revision: number; document_json: string } | undefined
          const revision = row?.revision ?? 0
          if (expectedRevision !== undefined && expectedRevision !== revision) {
            throw new PersistenceError("revision_conflict", "Revision does not match")
          }
          const current = row
          ? parseDocument(row.document_json)
            : undefined
          const document = mutate(current)
          validateTeamDocument(document)
          const documentBytes = byteLength(document)
          if (documentBytes > TEAM_DOCUMENT_MAX_BYTES) {
            throw new PersistenceError("document_too_large", "TeamDocument exceeds byte cap")
          }
          if (document.board !== undefined && byteLength(document.board) > BOARD_MAX_BYTES) {
            throw new PersistenceError("board_too_large", "Board exceeds byte cap")
          }
          const nextRevision = revision + 1
          const serialized = JSON.stringify(document)
          database.prepare(`
            INSERT INTO team_run(run_id, revision, document_json, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(run_id) DO UPDATE SET
              revision = excluded.revision,
              document_json = excluded.document_json,
              updated_at = excluded.updated_at
          `).run(runId, nextRevision, serialized, new Date().toISOString())
          database.exec("COMMIT")
          return { runId, revision: nextRevision, document }
        } catch (error) {
          try { database.exec("ROLLBACK") } catch {}
          throw error
        }
      })
    },

    importBatch(entries: TeamRunImport[], sourceHash: string) {
      assertOpen()
      if (!/^[0-9a-f]{64}$/.test(sourceHash) || entries.length === 0) {
        throw new TypeError("A non-empty batch and lowercase SHA-256 are required")
      }
      const runIds = new Set<string>()
      const serializedEntries = entries.map(({ runId, document }) => {
        if (!runId || runIds.has(runId)) {
          throw new PersistenceError("migration_conflict", "Duplicate or empty run ID")
        }
        runIds.add(runId)
        validateTeamDocument(document)
        const lead = document.teamMembers.find(
          (member) => member.id === document.teamRun.leadMemberId,
        )
        if (lead?.session.id !== runId) {
          throw new PersistenceError("migration_conflict", "Run ID does not match lead session")
        }
        if (byteLength(document) > TEAM_DOCUMENT_MAX_BYTES) {
          throw new PersistenceError("document_too_large", "TeamDocument exceeds byte cap")
        }
        if (document.board !== undefined && byteLength(document.board) > BOARD_MAX_BYTES) {
          throw new PersistenceError("board_too_large", "Board exceeds byte cap")
        }
        return { runId, document, json: JSON.stringify(document) }
      })
      return runWithRetry(() => {
        database.exec("BEGIN IMMEDIATE")
        try {
          const marker = database.prepare(
            "SELECT value FROM metadata WHERE key = 'migration'",
          ).get() as { value: string } | undefined
          const status = database.prepare(
            "SELECT value FROM metadata WHERE key = 'migration_status'",
          ).get() as { value: string } | undefined
          const count = database.prepare(
            "SELECT value FROM metadata WHERE key = 'migration_count'",
          ).get() as { value: string } | undefined
          if (marker || status || count) {
            if (
              marker?.value !== sourceHash ||
              status?.value !== "complete" ||
              count?.value !== String(serializedEntries.length)
            ) {
              throw new PersistenceError("migration_conflict", "Migration marker conflicts")
            }
            for (const entry of serializedEntries) {
              const row = database.prepare(
                "SELECT document_json FROM team_run WHERE run_id = ?",
              ).get(entry.runId) as { document_json: string } | undefined
              if (row?.document_json !== entry.json) {
                throw new PersistenceError("migration_conflict", "Imported row differs")
              }
            }
            database.exec("COMMIT")
            return { sourceHash, imported: serializedEntries.length, idempotent: true }
          }
          for (const entry of serializedEntries) {
            const exists = database.prepare(
              "SELECT 1 AS present FROM team_run WHERE run_id = ?",
            ).get(entry.runId)
            if (exists) {
              throw new PersistenceError("migration_conflict", "TeamRun already exists")
            }
            database.prepare(`
              INSERT INTO team_run(run_id, revision, document_json, updated_at)
              VALUES (?, 1, ?, ?)
            `).run(entry.runId, entry.json, new Date().toISOString())
          }
          database.prepare(
            "INSERT INTO metadata(key, value) VALUES ('migration', ?)",
          ).run(sourceHash)
          database.prepare(
            "INSERT INTO metadata(key, value) VALUES ('migration_status', 'complete')",
          ).run()
          database.prepare(
            "INSERT INTO metadata(key, value) VALUES ('migration_count', ?)",
          ).run(String(serializedEntries.length))
          options.testHooks?.beforeImportCommit?.()
          database.exec("COMMIT")
          return { sourceHash, imported: serializedEntries.length, idempotent: false }
        } catch (error) {
          try { database.exec("ROLLBACK") } catch {}
          throw error
        }
      })
    },

    remove(runId: string, expectedRevision?: number): boolean {
      assertOpen()
      return runWithRetry(() => {
        database.exec("BEGIN IMMEDIATE")
        try {
          const row = database.prepare(
            "SELECT revision FROM team_run WHERE run_id = ?",
          ).get(runId) as { revision: number } | undefined
          if (!row) {
            database.exec("COMMIT")
            return false
          }
          if (expectedRevision !== undefined && expectedRevision !== row.revision) {
            throw new PersistenceError("revision_conflict", "Revision does not match")
          }
          database.prepare("DELETE FROM team_run WHERE run_id = ?").run(runId)
          database.exec("COMMIT")
          return true
        } catch (error) {
          try { database.exec("ROLLBACK") } catch {}
          throw error
        }
      })
    },

    close() {
      if (!closed) {
        closed = true
        database.close()
      }
    },
  }
}
