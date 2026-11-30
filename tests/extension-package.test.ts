import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"

const packageJson = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8"),
)

test("extension manages YAML teams and prompts the plugin to activate them", async () => {
  const contributes = packageJson.openchamber.contributes
  const panel = await readFile(new URL("../panel/main.ts", import.meta.url), "utf8")
  const service = await readFile(new URL("../service/main.ts", import.meta.url), "utf8")

  expect(contributes.opencodePlugin).toBe("plugin")
  expect(contributes.panel).toMatchObject({
    entry: "panel/index.html",
  })
  expect(contributes.panel.mobile).toBeUndefined()
  expect(contributes.service).toEqual({
    entry: "service/main.js",
    runtime: "host",
  })
  expect(contributes.commands).toBeUndefined()
  expect(contributes.capabilities).toEqual(["files", "prompt"])
  expect(packageJson.dependencies.yaml).toBeDefined()
  expect(panel).toContain('const TEAM_FILE = ".team.yml"')
  expect(panel).toContain("parseYaml(content)")
  expect(panel).toContain("stringifyYaml(teamStore")
  expect(panel).toContain('host.prompt({ text: request, send: true })')
  expect(panel).toContain("host.serviceRequest")
  expect(panel).toContain('path: `/v1/sessions/${encodeURIComponent(sessionId)}/team`')
  expect(panel).toContain("await readActiveTeam(readySessionId, generation)")
  expect(panel).toContain('document.addEventListener("visibilitychange"')
  expect(panel).toContain("context.session?.id")
  expect(panel).toContain("generation !== contextGeneration")
  expect(panel).toContain("createActivationRequestId()")
  expect(service).toContain('from "./policy"')
  expect(service).toContain("allowedPath(request.method, request.url)")
  expect(service).toContain('endpoint.hostname !== "127.0.0.1"')
  expect(panel).toContain('await walk(".opencode/agents")')
  expect(panel).toContain('agent.id.includes("/") ? agent.id : agent.name')
  expect(panel).toContain('data-lead-role')
  expect(panel).toContain('agentOptions("roster"')
  expect(panel).toContain('agent.id !== "explore"')
})

test("distribution bundles include the current persistence, panel, and path guards", async () => {
  const [plugin, panel, service] = await Promise.all([
    readFile(new URL("../plugin/index.js", import.meta.url), "utf8"),
    readFile(new URL("../panel/main.js", import.meta.url), "utf8"),
    readFile(new URL("../service/main.js", import.meta.url), "utf8"),
  ])

  expect(plugin).toContain("team-runs.sqlite")
  expect(plugin).toContain("filesystem root")
  expect(plugin).toContain("earlier version")
  expect(panel).toContain("saved by an earlier version")
  expect(panel).toContain("task-runtime-value")
  expect(service).toContain("filesystem root")
})
