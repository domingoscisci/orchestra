import { expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"

test("Team handles failed reads on startup and refresh without overwriting the file", async () => {
  // Run the panel entry point with an in-memory project and only the controls
  // exercised here. No host requests can reach a Desktop project.
  const build = await Bun.build({
    entrypoints: [fileURLToPath(new URL("../panel/main.ts", import.meta.url))],
    format: "iife",
    plugins: [{
      name: "test-host",
      setup(builder) {
        builder.onResolve({ filter: /^@openchamber\/sdk$/ }, () => ({
          path: "host", namespace: "fixture",
        }))
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
          contents: "export const connectHost = () => globalThis.testHost",
        }))
      },
    }],
  })
  expect(build.success).toBe(true)
  const legacy = "lead: build\nroster: []\ndomains: []\n"
  let file: string | null = legacy
  let writes = 0
  let ready!: () => Promise<void>
  let refresh!: () => Promise<void>
  let deleteTeam!: () => Promise<void>
  const noop = () => {}
  const root = {
    innerHTML: "",
    addEventListener: noop,
    querySelector(selector: string) {
      if (selector === "[data-refresh]") return {
        addEventListener: (_: string, handler: typeof refresh) => { refresh = handler },
      }
      return null
    },
    querySelectorAll(selector: string) {
      if (selector === "[data-delete]" && this.innerHTML.includes('data-delete="sample"')) return [{
        dataset: { delete: "sample" },
        addEventListener: (_: string, handler: typeof deleteTeam) => { deleteTeam = handler },
      }]
      return []
    },
  }
  runInNewContext(await build.outputs[0].text(), {
    document: {
      querySelector: () => root, addEventListener: noop,
      documentElement: { style: { setProperty: noop } },
    },
    window: { addEventListener: noop }, setInterval: noop, setTimeout: noop,
    confirm: () => true,
    testHost: {
      onBlock: noop,
      onReady(handler: (ctx: unknown) => Promise<void>) {
        ready = () => handler({ directory: "/fixture", theme: { tokens: {} } })
      },
      listDir: () => ({ entries: [] }),
      readFile() {
        if (file === null) throw Object.assign(new Error("Missing"), { code: "NOT_FOUND" })
        return { content: file }
      },
      writeFile(_: string, content: string) { writes++; file = content },
    },
  })

  function expectLoadError() {
    expect(root.innerHTML).toContain("unsupported format")
    expect(root.innerHTML).toContain('role="alert"')
    expect(root.innerHTML).toContain("data-refresh")
    expect(root.innerHTML).not.toMatch(/data-new|data-delete|No saved teams|\(\d+\)|Configurations and roles refreshed/)
  }
  await ready()
  expectLoadError()
  expect(file).toBe(legacy)

  for (const empty of [null, "version: 1\nteams: []\n"]) {
    file = empty
    await refresh()
    expect(root.innerHTML).toContain("No saved teams")
    expect(root.innerHTML).toContain("data-new")
    expect(root.innerHTML).not.toContain("unsupported format")
  }

  file = "version: 1\nteams:\n  - {id: sample, name: Sample, lead: {name: Lead, agent: build}, roster: [], domains: []}\n"
  await refresh()
  expect(root.innerHTML).toContain('data-delete="sample"')
  const staleDelete = deleteTeam
  file = legacy
  await refresh()
  expectLoadError()
  await staleDelete() // Force an earlier action past the UI to the shared write guard.
  expect(file).toBe(legacy)
  expect(writes).toBe(0)
})
