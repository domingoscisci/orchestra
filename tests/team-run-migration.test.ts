import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

describe("synthetic TeamRun migration", () => {
  test("backs up, imports, hashes, and verifies a staged SQLite copy", () => {
    const result = spawnSync("node", [
      "--experimental-strip-types",
      fileURLToPath(new URL("./team-run-migration-node.mjs", import.meta.url)),
    ], { encoding: "utf8", timeout: 120_000 })
    if (result.status !== 0) {
      throw new Error(
        `Node migration exited ${result.status}:\n${result.stderr || result.stdout}`,
      )
    }
    expect(result.stderr).not.toContain("Error")
  }, 120_000)
})
