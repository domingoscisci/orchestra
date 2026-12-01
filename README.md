<div align="center">

<img src="assets/readme/logo.svg" alt="Orchestra logo" width="96" />

# Orchestra

**Build your team. Coordinate its work. Follow every task.**

An OpenChamber extension that turns an OpenCode session into a structured team of AI agents, with reusable team configurations, dedicated sessions, and a live task board.

[![Release](https://img.shields.io/badge/release-v0.0.2-E87832)](https://github.com/domingoscisci/orchestra/releases) [![OpenChamber](https://img.shields.io/badge/OpenChamber-2.8%2B-242424)](https://github.com/openchamber/openchamber) [![License: MIT](https://img.shields.io/badge/license-MIT-8CA34E)](LICENSE)

[What's new](#whats-new-in-v002) · [Install](#installation) · [Quick start](#quick-start) · [Task board](#the-task-board) · [Documentation](#documentation)

<a href="assets/readme/team-manager.png"><img src="assets/readme/team-manager.png" alt="Orchestra Team tab with reusable team configurations and recent permission decisions" width="42%" /></a>
<a href="assets/readme/task-board.png"><img src="assets/readme/task-board.png" alt="Orchestra Tasks tab showing an active task and a completed task in a real Team Run" width="42%" /></a>

<sub>Save and activate teams · Monitor their work as it progresses</sub>

</div>

## Why Orchestra?

A collection of subagents is not necessarily a team. Orchestra gives agents an explicit structure in which they can collaborate: a Team Lead, specialized members, optional domains, and clear responsibility for each piece of work.

Instead of creating an ad hoc set of agents for every task, define a team once, reuse its configuration across sessions in a project, and activate it whenever you need it. Each activation creates a **Team Run** with a fixed roster and its own task board.

| | What you can do |
| --- | --- |
| **Reusable teams** | Create, edit, save and activate different teams in the same project. |
| **Specialized agents** | Assign existing OpenCode roles to team members and organize them into domains. |
| **Structured delegation** | Let authorized leads assign work to dedicated agent sessions and receive execution reports. |
| **Live task board** | Follow tasks from planning through execution, review and completion. |
| **Dependencies and review** | Define prerequisites, hand work to a reviewer and request rework before acceptance. |
| **Local run state** | Keep team configurations in the project and persist new Team Runs locally in SQLite. |

## What's new in v0.0.2

The **Task Board** is the centerpiece of this release. Orchestra now tracks the work itself, not just individual assignments.

- A four-stage board: **To do**, **In progress**, **In review**, and **Done**.
- Stable task IDs, explicit dependencies and separate execution attempts.
- Acknowledgments, structured execution reports, review handoffs and rework.
- A read-only live panel with assignees, execution times, task details and completion indicators.
- Transactional SQLite persistence for new Team Runs.

<details>
<summary><strong>Watch a real Team Run in action</strong> — animated demo</summary>
<br />
<p align="center">
  <img src="assets/readme/task-board-demo.gif" width="440" alt="Accelerated screen recording of tasks moving through the Orchestra task board" />
</p>
<p align="center"><sub>Real screen recording, accelerated 12× for the README.</sub></p>
</details>

> [!IMPORTANT]
> **Upgrading from v0.0.1?** Saved team configurations can be reused, but existing Team Runs are not migrated from legacy storage. Start a new root session for a new run. See [Upgrading](#upgrading-from-v001).

## Installation

### Requirements

- **OpenChamber desktop 2.8.0 or later**, with OpenCode provided by the host. The plugin targets `@opencode/plugin` 2.2.6 and later compatible 2.x versions.
- A host plugin runtime with `node:sqlite` support (`DatabaseSync`) and a private, local application data directory for run persistence.
- No separate server, npm installation or build step is required for the packaged extension.

### Install from GitHub (recommended)

1. In OpenChamber, open **Settings → Extensions**.
2. Paste the following address into the **Folder, ZIP, or URL** field:

   ```text
   https://github.com/domingoscisci/orchestra
   ```

3. Click **Add**, review the requested capabilities and choose **Allow and enable**.
4. Open **Orchestra** from the extension rail in your project.

Without a `#ref`, OpenChamber follows the repository’s default branch. It checks
the remote `package.json` version and offers **Update** in Settings → Extensions
when it is newer; updates are not installed automatically. Existing installs
pinned to a release tag stay on that tag.

<details>
<summary><strong>Alternative installation methods</strong></summary>
<br />

**From a ZIP archive**

Download the v0.0.2 source archive from [GitHub Releases](https://github.com/domingoscisci/orchestra/releases/tag/v0.0.2). In **Settings → Extensions**, select or drop the ZIP, click **Add** if prompted, and approve the requested capabilities. You can also extract it and select the extension folder.

**From a local Git clone**

```bash
git clone --branch v0.0.2 https://github.com/domingoscisci/orchestra.git
```

In **Settings → Extensions**, select the cloned `orchestra` folder, click **Add** and approve the requested capabilities. Folder installs are useful for local development.

</details>

The repository includes the built panel, OpenCode plugin and host service bundles, so no build step is required. See the [OpenChamber extension installation guide](https://github.com/openchamber/openchamber/blob/v2.8.0/packages/docs/content/docs/extensions.mdx) for supported installation sources.

## Quick start

### 1. Prepare your agent roles

Orchestra uses the OpenCode roles available to your project. You can start with the built-in agents or define specialized roles as Markdown files in `.opencode/agents/`.

A Team Lead must use a role with `mode: primary` or `mode: all`. Other members use `mode: subagent` or `mode: all`. Role files defined only in your global OpenCode configuration are not listed by the panel.

For examples and the complete role format, see [Create agent roles](_docs/guides/create-agent-roles.md).

### 2. Build your team

Open the **Team** tab and select **+ New team**. The setup wizard guides you through four steps:

| Step | What to configure |
| --- | --- |
| **1. Team Lead** | Choose the agent that will coordinate the run. Enable Solo team if it will work alone. |
| **2. Members** | Add named team members and assign an agent role to each. |
| **3. Domains** | Optionally group members by responsibility and select a Domain Lead for each domain. |
| **4. Review** | Review the hierarchy, name the team and save its configuration. |

<p align="center">
  <a href="assets/readme/team-setup.png"><img src="assets/readme/team-setup.png" width="420" alt="Team setup wizard at step two, with named team members and role selectors" /></a>
</p>
<p align="center"><sub>Build a roster from your existing agent roles.</sub></p>

You can save multiple configurations for the same project in `.team.yml` — for example, a small design team and a full development team. Saving a configuration does not start any agent sessions.

### 3. Activate the team

Open a new root OpenCode session in your project, select a saved configuration and click **Activate team**. Follow the native OpenCode permission prompt and, if requested, choose how to handle an existing `TEAM.md`.

On successful activation, Orchestra creates the team sessions, writes `TEAM.md` and adds an Orchestra guidance block to `AGENTS.md`. The team is now ready to work. Its roster and hierarchy remain fixed for this run.

### 4. Give the team an objective

Talk to the Team Lead in your OpenCode chat as you normally would. You do not need to call the Orchestra tools manually.

For example:

> Review the component's dependency handling. Break the work into tasks with clear acceptance criteria, identify prerequisites, assign independent tasks to the appropriate team members, and review their reports before accepting the results. Keep the task board up to date.

The Lead can create tasks, assign work and coordinate handoffs. Team members acknowledge their assignments and submit reports through the Orchestra tools. Open the **Tasks** tab to follow their progress.

## The task board

The board belongs to the active Team Run. It updates automatically, normally every five seconds while the relevant panel is visible, and shows work in four stages.

| Stage | Meaning |
| --- | --- |
| 🔵 **To do** | A task has been created but has not yet been dispatched for execution. |
| 🟠 **In progress** | The task has been dispatched or requires further work. An acknowledgment confirms the execution has started. |
| 🟡 **In review** | A report has been submitted. The task is waiting for a review decision or is being reviewed by an assigned reviewer. |
| 🟢 **Done** | An authorized task manager has accepted the result. A completed execution alone does not mark a task as done. |

<p align="center">
  <a href="assets/readme/task-board-active.png"><img src="assets/readme/task-board-active.png" width="440" alt="Live task board with queued and in-progress tasks, agent colors, dependency indicators and execution times" /></a>
</p>
<p align="center"><sub>Follow task assignments, timestamps and execution durations in the same panel.</sub></p>

### How a task moves through the board

```mermaid
flowchart LR
    A[To do] -->|Assign| B[In progress]
    B -->|Submit report| C[In review]
    C -->|Accept| D[Done]
    C -->|Request rework| B
```

A task describes an objective independently of its assignee. Each dispatch creates a distinct execution attempt; the task retains its ID even if the work is reassigned or repeated.

- **Dependencies:** a task cannot be dispatched until its prerequisites have been accepted as done with a completed report. Independent ready tasks may be dispatched to different available agents.
- **Execution reports:** members submit an outcome (`completed`, `partial` or `blocked`), a summary and, where relevant, modified files, test results and references.
- **Review:** an authorized lead can hand a task to a separate reviewer while it remains in review, then accept the result or request rework. Review handoff does not itself accept the task.
- **Inspection:** open a task card to see its description, dependencies, assignee, execution and report. Long lists can be expanded with **Show more**.
- **Exceptions:** blocked work is flagged on its existing card; cancelled tasks appear in a separate section rather than a fifth workflow stage.

> [!NOTE]
> The task board is a **read-only monitoring surface**, not a drag-and-drop Kanban editor. Agents update tasks through Orchestra's tools. To change dependencies, reassign tasks, request rework or cancel work, instruct your Team Lead in the chat.

### Who coordinates the work?

- **Team Lead:** coordinates the entire run and manages tasks across domains.
- **Domain Lead:** coordinates work within their assigned domain and manages tasks within that scope.
- **Team member:** executes assigned work, acknowledges it and submits a report.

Each team member has one role and one dedicated session for the run, and belongs to at most one domain. Each task and each agent can have at most one active execution at a time.

### Finish the run

Ask the Team Lead to close the team when work is complete. Orchestra rejects run completion while any task is still to do, in progress or in review. All tasks must be done or cancelled. Closing the team requires native permission approval.

## How it works

Orchestra is a local OpenChamber extension with three cooperating components:

| Component | Responsibility |
| --- | --- |
| **Panel** | Team configuration, activation requests and read-only task and permission views. |
| **OpenCode plugin** | Team sessions, scoped coordination tools, task lifecycle and run persistence. |
| **Host service** | Local communication between the panel and plugin, including activation confirmation and board reads. |

The extension is not a standalone application, an npm package for end users or a hosted orchestration service. It works with OpenChamber and OpenCode, rather than replacing them.

<details>
<summary><strong>Agent tools and lifecycle</strong></summary>
<br />

The `orchestra` tool namespace exposes operations such as:

| Operation | Tools |
| --- | --- |
| Plan work | `create_task`, `add_dependency`, `remove_dependency` |
| Dispatch | `assign_task`, `assign_review_task` |
| Execute | `acknowledge_task`, `report_task` |
| Review | `review_task` |
| Inspect | `list_tasks`, `get_task`, `inspect_agent` |
| Handle exceptions | `interrupt_task`, `cancel_task`, `delete_task` |
| Manage the team | `activate_team`, `complete_team`, `send_message` |

Task and execution IDs are generated by Orchestra. The plugin enforces role authority, dependencies and valid state transitions. The acknowledgment is the confirmation of dispatch; an uncertain dispatch is not automatically resent.

See the [team data model](_docs/model/team-data-model.md) for tool contracts, limits, retention and lifecycle rules.

</details>

## Upgrading from v0.0.1

1. Install the new release over the previous extension through OpenChamber.
2. Keep the project's `.team.yml` file to retain your saved team configurations.
3. Start a **new root session** and activate one of your saved teams to use the new task board.

New Team Runs use SQLite. Existing v0.0.1 runs remain in legacy OpenCode plugin storage: they are neither automatically converted nor deleted, and the new extension does not expose them as active SQLite runs. Use the earlier extension version if you need to access an old run. Avoid mixing old and new extension bundles on the same root session.

See [ADR-0008](_docs/adr/0008-new-team-runs-without-kv-migration.md) for the persistence transition policy.

## Permissions and local data

Orchestra requests file access to load role definitions and manage `.team.yml`, prompt access to initiate activation, and a host service to relay activation results and read team data. The OpenCode plugin creates and manages sessions, writes project guidance and persists the run.

Sensitive operations such as activating or closing a team and deleting an agent use the native OpenCode permission prompt. The panel displays recent permission decisions for inspection; it does not approve operations. The audit is a local record of authorization decisions, not a guarantee of successful execution.

<details>
<summary><strong>Where Orchestra stores its data</strong></summary>
<br />

| Location | Contents |
| --- | --- |
| `.team.yml` | Reusable team configurations in the project root. |
| `TEAM.md` | Operating rules for the active team. |
| `AGENTS.md` | Orchestra guidance block for the project. |
| `team-runs.sqlite` | New Team Runs, their sessions, tasks, dependencies, executions and reports. |
| `activation-service.json` | Local service discovery information, including its per-process token. |
| OpenCode plugin storage | Local audit/activation records and legacy run data. |

The application data directory defaults to `~/Library/Application Support/Orchestra` on macOS, `%APPDATA%\Orchestra` on Windows, and `$XDG_DATA_HOME/orchestra` (or `~/.local/share/orchestra`) on Linux. An absolute `ORCHESTRA_DATA_DIRECTORY` override must point to a supported private local directory; network and cloud-synchronized storage are unsupported.

Orchestra itself does not send data to remote services. Team names, tasks, reports and related instructions may be part of the OpenCode model context and therefore may be processed by your configured model provider.

</details>

## Compatibility and troubleshooting

Orchestra targets the OpenChamber **desktop** extension environment. Mobile, web, VS Code and direct standalone OpenCode plugin installations are not supported by this package.

| Issue | What to do |
| --- | --- |
| A role is missing | Check the project's `.opencode/agents/` files and the role's `mode`, then refresh. |
| A saved team cannot be activated in the current session | Check whether a legacy Team Run already exists under that root; create a new root session if necessary. |
| Activation is not confirmed or the board is unavailable | Check the chat, native permission decision and extension service availability. |
| The board appears stale or disconnected | Check that the host service is available. The panel preserves the last valid view and marks it stale rather than presenting it as current. |
| The team cannot close | Ask the Lead to resolve, accept or cancel all remaining non-terminal tasks. |
| SQLite initialization fails | Check the host runtime's SQLite support and local private data directory. |

To uninstall, remove the extension in OpenChamber. Remove `TEAM.md` and the Orchestra block in `AGENTS.md` if you no longer want the guidance. Keep `.team.yml` and the data directory if you intend to retain your configurations and run records; do not remove the data directory while the plugin is using it.

## Documentation

- [Create agent roles](_docs/guides/create-agent-roles.md) — prepare project-specific roles and understand their eligibility.
- [Glossary](GLOSSARY.md) — understand the Team Run, task, execution and assignment terminology.
- [Team data model](_docs/model/team-data-model.md) — inspect the model, task lifecycle, tool contracts and limits.
- [Architecture decisions](_docs/adr/) — learn why Orchestra works the way it does.
- [Changelog](CHANGELOG.md) — follow changes across releases.

Some design and planning documents describe earlier decisions. Where they differ, consult the current implementation and the latest accepted architecture decisions.

## Development and contributing

To build from source, use Bun and run:

```bash
bun install --frozen-lockfile
bun test
bun run build:extension
bun run check:extension
```

Contributions and issue reports are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) before contributing. For vulnerabilities, follow [SECURITY.md](SECURITY.md) rather than opening a public issue.

## Credits

- Logo by [@Signorlimone](https://github.com/Signorlimone).

## License

[MIT](LICENSE) © Domingo Scisci.
