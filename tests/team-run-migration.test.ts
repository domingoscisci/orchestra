import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

describe("synthetic TeamRun migration", () => {
  test("backs up, imports, hashes, and verifies a staged SQLite copy", () => {
    const result = spawnSync("node", [
      "--experimental-strip-types",
      fileURLToPath(new URL("./team-run-migration-node.mjs", import.meta.url)),
    ], { encoding: "utf8" })
    expect(result.status).toBe(0, result.stderr || result.stdout)
    expect(result.stderr).not.toContain("Error")
  })
})
