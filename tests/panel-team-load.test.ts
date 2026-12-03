import { expect, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"

async function buildPanel() {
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
  return build.outputs[0].text()
}

test("Team handles failed reads on startup and refresh without overwriting the file", async () => {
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
  runInNewContext(await buildPanel(), {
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

const emptyStore = { content: "version: 1\nteams: []\n" }
const roles = (name: string) => ({ entries: [{ kind: "file", name: `${name}.md` }] })

async function openPanel(host: {
  listDir(path: string): unknown
  readFile(path: string): unknown
  serviceRequest?(request: { path: string }): unknown
}) {
  const noop = () => {}
  const clicks = new Map<string, () => Promise<void>>()
  const timers = new Map<number, () => Promise<void>>()
  let nextTimer = 0
  let ready!: (directory: string, session?: string) => Promise<void>
  const board = { innerHTML: "", querySelectorAll: () => [] }
  const form = { innerHTML: "", querySelector: () => ({ addEventListener: noop }) }
  const root = {
    innerHTML: "", addEventListener: noop, querySelectorAll: () => [],
    querySelector(selector: string) {
      if (!this.innerHTML.includes(selector.slice(1, -1))) return null
      if (selector === "[data-assignments]") return board
      if (selector === "[data-form]") return form
      if (["[data-refresh]", "[data-new]", "[data-back]", "[data-cancel]", "[data-next]"].includes(selector)) {
        return { addEventListener: (_: string, fn: () => Promise<void>) => clicks.set(selector, fn) }
      }
      return null
    },
  }
  runInNewContext(await buildPanel(), {
    document: {
      querySelector: () => root, addEventListener: noop,
      documentElement: { style: { setProperty: noop } },
    },
    window: { addEventListener: noop }, setInterval: noop,
    setTimeout(fn: () => Promise<void>) { timers.set(++nextTimer, fn); return nextTimer },
    clearTimeout(id: number) { timers.delete(id) },
    testHost: {
      ...host, onBlock: noop,
      onReady(handler: (ctx: unknown) => Promise<void>) {
        ready = (directory, session) => handler({ directory, session: { id: session }, theme: { tokens: {} } })
      },
    },
  })
  return {
    ready, root, board, refresh: () => clicks.get("[data-refresh]")!(),
    leadOptions() {
      clicks.get("[data-new]")!()
      clicks.get("[data-back]")!()
      return form.innerHTML
    },
    async poll() {
      expect(timers.size).toBe(1)
      const [id, fn] = [...timers][0]
      timers.delete(id)
      await fn()
    },
  }
}

test("a pending team store does not delay scanning roles or reset the next project's roles", async () => {
  const slowStore = Promise.withResolvers<typeof emptyStore>()
  let project = "A"
  const scans: string[] = []
  const panel = await openPanel({
    listDir() { scans.push(project); return roles(project) },
    readFile(path) {
      if (path.endsWith(".md")) return { content: "" }
      return project === "A" ? slowStore.promise : emptyStore
    },
  })
  const old = panel.ready("/A")
  expect(scans).toEqual(["A"])
  project = "B"
  await panel.ready("/B")
  slowStore.resolve(emptyStore)
  await old
  expect(scans).toEqual(["A", "B"])
  expect(panel.leadOptions()).toContain('value="B"')
})

for (const overlap of ["project change", "same-project refresh"]) {
  test(`late role scan cannot replace newer role options: ${overlap}`, async () => {
    const pending = Promise.withResolvers<ReturnType<typeof roles>>()
    let scan = 0
    const panel = await openPanel({
      listDir: () => ++scan === 2 ? pending.promise : roles(`role-${scan}`),
      readFile: path => path.endsWith(".md") ? { content: "" } : emptyStore,
    })
    await panel.ready("/A")
    const old = panel.refresh()
    await new Promise(resolve => setImmediate(resolve))
    expect(scan).toBe(2)
    if (overlap === "project change") await panel.ready("/B")
    else await panel.refresh()
    pending.resolve(roles("obsolete"))
    await old
    const options = panel.leadOptions()
    expect(options).toContain('value="role-3"')
    expect(options).not.toContain('value="obsolete"')
  })
}

test("agent directory failures leave the active board readable and polling through Refresh", async () => {
  let denied = true
  const requests: string[] = []
  const panel = await openPanel({
    listDir(path) {
      if (denied && path === ".opencode/agents") throw new Error("Agent directory denied")
      return roles("recovered")
    },
    readFile: path => path.endsWith(".md") ? { content: "" } : emptyStore,
    serviceRequest({ path }) {
      requests.push(path)
      const body = path.endsWith("/board")
        ? { active: true, run: "active-run", schemaVersion: 1, members: [], tasks: [] }
        : path.endsWith("/team") ? { active: true } : []
      return { status: 200, body: JSON.stringify(body) }
    },
  })
  await panel.ready("/A", "s")
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) await panel.refresh()
    expect(panel.root.innerHTML.split('id="panel-tasks"')[0]).toContain("Agent directory denied")
    expect(requests).toContain("/v1/sessions/s/team")
    expect(requests).toContain("/v1/sessions/s/board")
    expect(panel.board.innerHTML).toContain("No tasks yet")
    expect(panel.board.innerHTML).not.toContain("No active team")
    requests.length = 0
    await panel.poll()
    expect(requests).toEqual(["/v1/sessions/s/board"])
    requests.length = 0
  }
  denied = false
  await panel.refresh()
  expect(panel.root.innerHTML).not.toContain("Agent directory denied")
  expect(panel.leadOptions()).toContain('value="recovered"')
})

test("Tasks waits for the current board before reporting no active team", async () => {
  const first = Promise.withResolvers<{ status: number; body: string }>()
  const next = Promise.withResolvers<{ status: number; body: string }>()
  const panel = await openPanel({
    listDir: () => ({ entries: [] }), readFile: () => emptyStore,
    serviceRequest({ path }) {
      if (path.endsWith("/a/board")) return first.promise
      if (path.endsWith("/b/board")) return next.promise
      return { status: 503, body: "" }
    },
  })
  const old = panel.ready("/A", "a")
  await new Promise(resolve => setImmediate(resolve))
  await panel.ready("/B", "b")
  expect(panel.board.innerHTML).toContain("Loading the board")
  first.resolve({ status: 200, body: '{"active":false}' })
  await old
  expect(panel.board.innerHTML).not.toContain("No active team")
  next.resolve({ status: 200, body: '{"active":false}' })
  await new Promise(resolve => setImmediate(resolve))
  expect(panel.board.innerHTML).toContain("No active team")
})
