import assert from "node:assert/strict"
import { lstat, mkdtemp, realpath, rm } from "node:fs/promises"
import { execFile, spawn, spawnSync } from "node:child_process"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { DatabaseSync } from "node:sqlite"
import { openTeamRunStore, PersistenceError } from "../src/sqlite-persistence.ts"

const execFileAsync = promisify(execFile)
if (process.argv[2] === "--writer") {
  const writer = await openTeamRunStore(process.argv[3])
  try {
    writer.mutate("run-1", (current) => ({
      ...current,
      counter: (current.counter ?? 0) + 1,
    }))
  } finally {
    writer.close()
  }
  process.exit(0)
}
if (process.argv[2] === "--lock") {
  const lock = new DatabaseSync(process.argv[3])
  lock.exec("BEGIN IMMEDIATE")
  lock.prepare(
    "UPDATE team_run SET revision = revision + 100 WHERE run_id = ?",
  ).run("run-1")
  process.stdout.write("ready\n")
  setTimeout(() => {
    lock.exec("ROLLBACK")
    lock.close()
    process.exit(0)
  }, Number(process.argv[4]))
  await new Promise(() => {})
}
if (process.argv[2] === "--crash") {
  const crashed = new DatabaseSync(process.argv[3])
  crashed.exec("BEGIN IMMEDIATE")
  crashed.prepare(
    "UPDATE team_run SET revision = 99, document_json = 'not-json' WHERE run_id = ?",
  ).run("run-1")
  process.exit(7)
}

const directory = await realpath(await mkdtemp(join(homedir(), "orchestra-sqlite-node-")))
const path = join(directory, "runs.sqlite")
const store = await openTeamRunStore(path)
const document = (note = "") => ({
  teamRun: {
    id: "run-1",
    leadMemberId: "lead",
    createdAt: "2026-11-28T00:00:00.000Z",
    originalAgent: "build",
  },
  teamMembers: [{
    id: "lead",
    runId: "run-1",
    name: "Team Lead",
    acronym: "TL",
    role: "lead",
    session: { id: "session", status: "started", updatedAt: "2026-11-28T00:00:00.000Z" },
  }],
  domains: [],
  note,
})

try {
  assert.equal(store.mutate("run-1", () => document()).revision, 1)
  const pragmas = new DatabaseSync(path)
  try {
    assert.equal(pragmas.prepare("PRAGMA journal_mode").get().journal_mode, "delete")
  } finally {
    pragmas.close()
  }
  await Promise.all([1, 2].map(() => execFileAsync(
    process.execPath,
    ["--experimental-strip-types", process.argv[1], "--writer", path],
  )))
  assert.equal(store.get("run-1").revision, 3)
  assert.equal(store.get("run-1").document.counter, 2)
  const lockProcess = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [
      "--experimental-strip-types",
      process.argv[1],
      "--lock",
      path,
      "800",
    ], { stdio: ["ignore", "pipe", "inherit"] })
    let output = ""
    child.stdout.on("data", (chunk) => {
      output += chunk
      if (output.includes("ready")) resolve(child)
    })
    child.once("error", reject)
    child.once("exit", (code) => {
      if (code !== 0) reject(new Error(`SQLite lock child exited ${code}`))
    })
  })
  const journal = await lstat(`${path}-journal`)
  if (process.platform !== "win32") {
    assert.equal(journal.mode & 0o777, 0o600)
  }
  const retried = store.mutate(
    "run-1",
    (current) => ({ ...current, note: "retried" }),
    3,
  )
  assert.equal(retried.revision, 4)
  await new Promise((resolve, reject) => {
    lockProcess.once("exit", (code) => code === 0
      ? resolve()
      : reject(new Error(`SQLite lock child exited ${code}`)))
  })
  const crash = spawnSync(process.execPath, [
    "--experimental-strip-types",
    process.argv[1],
    "--crash",
    path,
  ], { encoding: "utf8" })
  assert.equal(crash.status, 7)
  assert.equal(store.get("run-1").revision, 4)
  assert.equal(store.get("run-1").document.note, "retried")
  const updated = store.mutate(
    "run-1",
    (current) => ({ ...current, note: "updated" }),
    4,
  )
  assert.equal(updated.revision, 5)
  assert.throws(
    () => store.mutate("run-1", () => document("stale"), 1),
    (error) => error instanceof PersistenceError &&
      error.code === "revision_conflict",
  )
  assert.throws(() => store.mutate("run-1", () => {
    throw new Error("rollback")
  }), /rollback/)
  assert.throws(
    () => store.mutate("run-1", () => document("é".repeat(400_000))),
    (error) => error instanceof PersistenceError &&
      error.code === "document_too_large",
  )
  assert.throws(
    () => store.mutate("run-1", () => ({
      ...document(),
      board: "é".repeat(300_000),
    })),
    (error) => error instanceof PersistenceError &&
      error.code === "board_too_large",
  )
  assert.equal(store.get("run-1").document.note, "updated")
  assert.equal(store.get("run-1").revision, 5)

  const corrupt = new DatabaseSync(path)
  try {
    const corruptDocument = document()
    corruptDocument.teamRun.id = ""
    corrupt.prepare(
      "UPDATE team_run SET document_json = ? WHERE run_id = ?",
    ).run(JSON.stringify(corruptDocument), "run-1")
    assert.throws(() => store.get("run-1"), /teamRun.id is missing/)
    assert.throws(
      () => store.mutate("run-1", () => document("overwrite")),
      /teamRun.id is missing/,
    )
    assert.equal(
      corrupt.prepare("SELECT document_json FROM team_run WHERE run_id = ?")
        .get("run-1").document_json,
      JSON.stringify(corruptDocument),
    )
  } finally {
    corrupt.close()
  }
  store.close()
  assert.throws(() => store.get("run-1"), /closed/)
} finally {
  store.close()
  await rm(directory, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 100,
  })
}
