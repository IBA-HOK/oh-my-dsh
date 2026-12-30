# Oh My DSH — Agent orchestration for DeepSeek Harness

[日本語](README.md) | [English](README.en.md) | [简体中文](README.zh.md)

`oh-my-dsh` brings the [oh-my-openagent](https://github.com/code-yeongyu/oh-my-openagent) idea — an orchestrator that splits work across specialist agents and routes each role to a suitable model — to DeepSeek Harness (DSH). It builds on DSH's standard subagent runtime and adds orchestration guidance plus a `delegate_role` tool to the main chat. The UI and Plugin Manager metadata are available in English, Japanese, and Simplified Chinese.

## Installation

### Requirements

- DeepSeek Harness `0.4.0-alpha.1` or a later `0.4.x` release (`engines.dsh: ^0.4.0-alpha.1`) with the Web profile
- Network access to GitHub and npm when installing from GitHub
- `git` and `pnpm` when installing from a local checkout (to install dependencies)
- Provider credentials already configured in DSH (models come from DSH's provider catalog)

### Install from GitHub with the CLI

```sh
dsh plugin --profile web add github:IBA-HOK/oh-my-dsh
```

- Replace `web` with your profile name if you use a different profile.
- To pin a revision, append a commit: `github:IBA-HOK/oh-my-dsh#<commit-sha>`.
- This is a plain JavaScript package with no build step. Follow the `dsh plugin` output; if DSH is already running, restart it or check on the **Plugins** page that the bundle is enabled.

### Install from the Web GUI

1. Open DSH Web and go to the **Plugins** page.
2. Choose **Add plugin**.
3. Enter `github:IBA-HOK/oh-my-dsh` or `https://github.com/IBA-HOK/oh-my-dsh` in the package field and install it.
4. When installation finishes, choose **Enable now**, or enable the **Agent orchestration** bundle in the plugin list.
5. Reload the page. **Settings → Agent orchestration** (Japanese UI: **設定 → エージェントオーケストレーション**, Chinese UI: **设置 → 智能体编排**) now appears.

### Install from a local checkout (development)

A linked checkout uses its own `node_modules`, so install dependencies first:

```sh
git clone https://github.com/IBA-HOK/oh-my-dsh.git
cd oh-my-dsh
pnpm install
dsh plugin --profile web add .
```

If you pass the absolute path of the checkout to the GUI's **Add plugin** dialog, run `pnpm install` first as well.

### Verify the installation

1. Confirm that an **Orchestrator** chip appears in the composer tool row, next to the permission control such as **Full access**.
2. Open **Settings → Agent orchestration**, configure models or roles as needed, and choose **Save**.
3. Start a new chat and send a request; the orchestrator can use `delegate_role` to delegate to specialist roles when useful.
4. For development checks, run:

```sh
pnpm test
```

### Update and uninstall

- From the GUI, disable or uninstall the bundle on the **Plugins** page.
- To remove it with the CLI:

```sh
dsh plugin --profile web remove @local/oh-my-dsh
```

- To update a GitHub-installed copy, uninstall it and repeat the installation steps above.

## Features

- **Main chat as orchestrator**
  - Adds orchestration guidance only to root chats (ordinary main chats) when at least one role is enabled.
  - `delegate_role` delegates a self-contained task to a specialist role: architect, implementer, reviewer, or researcher.
  - The main chat delegates independent work with `delegate_role`, does not redo or edit files already in a running subagent's scope, does not give a final answer while required role tasks are still running, and keeps delegating new independent subtasks in long sessions instead of stopping once its context grows.
  - When the main chat tries to end a turn while `delegate_role` tasks are unsettled, a host-side `agent/turn-stopping` barrier holds the turn without polling the LLM until the tasks settle and their completion notices are delivered into the turn's inbox. The model integrates the results in the same turn instead of ending early and waking up later in unrequested turns. If the user sends a new message or stops/cancels the turn, or the agent is disposed, the barrier releases immediately so the main chat stays responsive.
  - Active role tasks are summarized dynamically in the prompt, so updated instructions appear near the tail of long sessions and after compaction.
  - Child agents cannot call `delegate_role`; they follow their role instructions and perform only the assigned work.
- **Per-role models and reasoning effort**
  - Four roles: `architect` (design and planning), `implementer` (implementation), `reviewer` (review and verification), and `researcher` (investigation).
  - Each role can be enabled or disabled independently, and its model can inherit the main chat model or name a specific provider/model.
  - Reasoning effort choices come from the levels published for the selected model in the provider catalog.
- **Main-chat model**
  - Apply the model selected on the settings page to newly started main chats. Existing or resumed chats are not changed.
- **GUI settings page**
  - Adds a settings page at **Settings → Agent orchestration** (also reachable from the Plugins page).
  - Edit and save enablement, delegation style, concurrent task limit, wait for subagent completion, main-chat model, per-role models/effort, and additional instructions.
  - Model choices come from DSH's provider catalog. Settings are saved in the profile and take effect without restarting DSH.
- **Composer tool-row on/off switch**
  - Shows an **Orchestrator** chip in the message composer tool row, next to permission controls such as **Full access**. Toggle orchestration for all chats without leaving the conversation; the same saved value updates immediately in the settings page.
  - On narrow composers, the state text and label are dropped so only the switch thumb remains.
- **Localization**
  - Includes UI dictionaries and Plugin Manager metadata for English, Japanese, and Simplified Chinese. Other display languages fall back to English.

## Usage

1. In DSH Web, open **Settings → Agent orchestration**.
2. Choose the main-chat model, delegation style, concurrency cap, wait for subagent completion, and role models as needed, then click **Save**.
3. Use the **Orchestrator** chip in the composer tool row (next to **Full access** and similar controls) to toggle orchestration for all chats without leaving the conversation.
4. Start a new chat and send a request. When useful, the orchestrator starts specialist roles with `delegate_role`. If role tasks are still running when it would finish, the main chat waits for them before ending the turn (a new message or stop releases the wait immediately) and integrates their results in the same turn.
5. Child runs and results are recorded in sessions like ordinary subagents and can be continued with follow-up messages.

Settings are stored as DSH profile configuration (volatile fields). Disabling the plugin removes the orchestrator guidance and the `delegate_role` tool, while the saved configuration remains in the profile.

## Settings

| Setting | Description |
|---|---|
| Enable agent orchestration | When off, removes the guidance and tool. Can also be toggled for all chats from the **Orchestrator** chip in the composer tool row. |
| Delegation style | `balanced` (handle small tasks directly) or `delegate` (favor planning, implementing, and reviewing through roles). |
| Concurrent role tasks | Maximum unsettled `delegate_role` tasks per main chat (1–32). DSH's own subagent capacity limit still applies separately. |
| Wait for subagent completion before ending turn | On by default. Holds the main chat turn while role tasks are running and resumes with their results. Sending a new message or stopping the chat releases the wait immediately. |
| Main-chat model | Model applied to new main chats. Use the DSH default when left unset. |
| Per-role enable / model / reasoning effort | A role with no model selected inherits the main chat model. |
| Additional orchestrator instructions | Free-form text appended to the main chat's orchestrator prompt. |

You cannot save a configuration that enables orchestration while every role is disabled: the settings page warns and blocks saving. To stop using roles, turn orchestration itself off.

## Limitations and notes

- Main-chat model selection applies only to new root chats created after the plugin is enabled. Existing or resumed chats keep their current model.
- Model routes are validated against provider/model/reasoning-effort availability at delegation time. If the catalog contains the model but the saved reasoning effort is not offered for it, the settings page blocks saving and asks you to fix it. A saved model missing from the catalog is shown as unavailable but is still kept, since the provider may still serve it.
- The concurrency cap counts role tasks started by this plugin. Live tasks are tracked as per-root-agent records and cleaned up on settlement and root disposal. Tasks started through DSH's built-in subagent tools are not included.
- If a requested child `name` is already in use (`DUPLICATE_AGENT_NAME`), delegation is retried automatically with an unused unique suffix (and a runtime-generated fallback). When DSH's tree capacity is reached (`ACTIVATION_LIMIT_REACHED`), the error reports the actual tree capacity (`capacityOf` when available) with actionable guidance.
- Orchestration is coordination through instructions and a tool in the root chat; it does not grant new permissions or sandbox capabilities. DSH's delegated policies continue to apply to child agents.
- The plugin writes no files of its own besides saving configuration. It does not send conversation content or credentials anywhere; model calls go through DSH's configured providers.
- This repository includes an MIT License (`LICENSE`).

## Package layout

| File | Purpose |
|---|---|
| `index.js` | Host side: `Config`, orchestrator guidance, `delegate_role` tool, main-chat model application. |
| `client.js` | Client side: settings page, model dropdowns, composer tool-row chip, config-form integration, dictionaries. |
| `cordis.patch.yml` | Bundle patch that inserts the `oh-my-dsh` row into the profile. |
| `locale/*.json` | Plugin Manager display metadata (English, Japanese, Simplified Chinese). |
| `icon.svg` | Plugin icon. |
| `test/plugin.test.mjs` | Host-side unit tests. |

## Inspiration and attribution

This plugin is an independent implementation using only DSH's public plugin APIs. It contains no `oh-my-openagent` code or assets. See the link above for the project that inspired it.
