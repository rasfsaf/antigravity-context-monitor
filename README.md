# Context Monitor (`compact-probe`)

MCP App plugin for **Google Antigravity** that tracks live token usage in the active conversation, shows % of the 1M context window and cache hit rate, and alerts you when it is time to run `/compact`.

## Features

- **Live Token Telemetry:** Reads exact `input_tokens`, `cache_read_tokens`, `output_tokens`, `model`, and `step_index` from Antigravity's local `transcript.jsonl`.
- **Configurable Threshold Alerts:** Default `200k` tokens (switchable between `150k`, `200k`, `300k`, `500k` in the panel).
- **Idle-Aware Notifications:** Triggers once when `totalContext >= threshold` and the agent reaches `RUN_STATE_IDLE` (resets automatically after `/compact`).
  - **Windows:** Native Windows Toast notification + system exclamation sound (works in the background even if the side panel is closed).
  - **Chat Reminder:** Optional reminder message sent to the agent when the threshold is reached.
- **Quick Actions:** One-click `Copy /compact` and `Handoff` summary buttons.

## Installation

1. Clone this repository into Antigravity's plugins directory:

   - **Windows (PowerShell):**
     ```powershell
     git clone https://github.com/rasfsaf/antigravity-context-monitor.git "$env:USERPROFILE\.gemini\config\plugins\compact-probe"
     cd "$env:USERPROFILE\.gemini\config\plugins\compact-probe"
     npm install --omit=dev
     ```
   - **macOS / Linux:**
     ```bash
     git clone https://github.com/rasfsaf/antigravity-context-monitor.git ~/.gemini/config/plugins/compact-probe
     cd ~/.gemini/config/plugins/compact-probe
     npm install --omit=dev
     ```

2. Restart **Antigravity** (Node.js is required).

> `dist/ui.js` is pre-bundled, so `esbuild` / devDependencies are not needed for normal use. To rebuild the UI after editing `src/ui.ts`, run `npm install` and `npx esbuild src/ui.ts --bundle --format=iife --outfile=dist/ui.js`.

## Optional: Auto-Open in New Chats

Add the following section to `~/.gemini/GEMINI.md` so the agent opens the **Context Monitor** side pane automatically at the start of every new conversation:

```markdown
## Context Monitor Auto-Open
- If the `compact-probe_probe` MCP server (`open_probe` tool) is available in the session, automatically call `open_probe` once on the first turn of every new main conversation.
```
