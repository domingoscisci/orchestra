import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { openTeamRunStore } from "../src/sqlite-persistence"

describe("SQLite TeamRun persistence primitive", () => {
  test("exercises real node:sqlite using Node's type stripper", () => {
    const result = spawnSync("node", [
      "--experimental-strip-types",
      fileURLToPath(new URL("./sqlite-persistence-node.mjs", import.meta.url)),
    ], { encoding: "utf8", timeout: 30_000 })
    if (result.status !== 0) {
      throw new Error(`${result.stdout}\n${result.stderr}`)
    }
    expect(result.stderr).not.toContain("Error")
  }, 30_000)

  test("converts Windows file URLs and paths containing spaces", () => {
    const result = spawnSync("node", [
      "--input-type=module",
      "-e",
      "import { fileURLToPath } from 'node:url'; process.stdout.write(fileURLToPath('file:///C:/Program%20Files/Orchestra/test.mjs', { windows: true }))",
    ], { encoding: "utf8" })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe("C:\\Program Files\\Orchestra\\test.mjs")
    expect(fileURLToPath(new URL("./test file.mjs", import.meta.url)))
      .toContain("test file.mjs")
  })

  test("fails closed for unsupported paths and unavailable SQLite modules", async () => {
    await expect(openTeamRunStore("relative.sqlite"))
      .rejects.toMatchObject({ code: "runtime_unsupported" })
    await expect(openTeamRunStore("/unused.sqlite", {
      loadSQLite: async () => ({}),
    })).rejects.toMatchObject({ code: "runtime_unsupported" })
  })
})
