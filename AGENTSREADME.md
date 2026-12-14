# MulaCode agent handoff

## Project

MulaCode Free **1.5.5**. Browser extension + local bridge. Not standalone Roblox MCP. AI chat emits MulaCode commands; `runTool` executes them against Roblox Studio tools.

Root:
`C:\Users\LENOVO\Downloads\MulaCode-Free`

Flow:
```text
AI chat
  -> provider + parser
  -> run_multiple command or single command
  -> runTool
  -> background.js
  -> bridge.py WebSocket 127.0.0.1:17613
  -> MCPManager
  -> StudioMCP.exe
  -> Roblox Studio
```
Results return `Output of '<command>':\n...`; errors start `ERROR`. Chips show tool state. No invented results. `rendered` code sources are masked but not removed from parser.

## Files

### Root
- `bridge.py`: WebSocket bridge; stdio MCP clients; JSON-RPC `initialize`, `tools/list`, `tools/call`; per-server serialization; restart/retry; text + image; `MCPManager`; addons; `server/name` collision; health; `config.json`. Port `17613`; Studio MCP port `13469`. Primary `roblox`. Version `1.5.5`. Windows + macOS.
- `launch_studio_mcp.py`: find/start `StudioMCP.exe`; prefer live install; `ZS_STUDIO_MCP_PATH`; bypass stale `mcp.bat`; macOS `StudioMCP`. Windows + macOS.
- `config.json`: `mcpServers`; `roblox.command="launch_studio_mcp.py"`. Primary cannot be removed; addons supported.
- `start.bat`, `MacOS_Start.command`.
- `README.md`, `CHANGELOG.md`, `LICENSE`, `assets/`, `logs/`. No Git repo. `git` unavailable.
- `launch_studio_mcp`, `bridge` require Roblox Studio + place + **Enable Studio as MCP Server**. Bridge startup `start.bat` / `MacOS_Start.command`.

### Extension
- `mulacode-extension/manifest.json`: Chrome MV3; version `1.5.5`; content scripts; permissions; providers; `storage`. Add provider requires manifest + `background.PROVIDER_URLS` + `core/main.js AI_SITES` + provider + docs.
- `mulacode-extension/background.js`: resilient WebSocket; request ids; timeouts; `list_tools`, `call_tool`, `restart_mcp`, `studio_status`; cache; `PROVIDER_URLS`.
- `core/config.js` (`ZS`): `SYS_MARKER`, `RESEND_MARKER`, `FEEDBACK`, `multiTool`, `parseError`, `unknownTool`, `studioOffline`, `bridgeOffline`; `buildSystemPrompt`; `customPrompt`, `providerNotes`; `compactTools`; `TOOL_NOTES`; `toolsReminder`, `memoryNudge`; `toolCategory`.
- `core/parser.js` (`ZSParse`): `###LUA###`, `###END_LUA###`; `###LUA:Edit###`, `###LUA:Server###`, `###LUA:Client###`; `###MCP_TOOL###`; `command`, `params`; legacy `tool`, `arguments`; `name`, `args`; `normalizeCall`; `parseToolCalls`; `cleanLuaCall`; `salvageCutOff`; DSML rejection; command-shape scanning.
- `core/main.js`: agentic loop; `rendered`. `runTool`; `list_commands` / `list_tools`; `list_mcp_servers`; `get_project_context`; `run_multiple_commands`; `multiTool`. Schemas + required + optional + enum + array + note rendering. `studio_id`, `datamodel_type`. `execute_luau` `Edit`. `user_keyboard_input`, `user_mouse_input` `Client`. `A.pendingImages`, `A.toolSettle`, `A.toolRunning`, `A.toolName`, `A.toolItem`, `A.stop`. `argSummary`, `callBody`, `outSummary`, `feedbackIsError`, `bodyLooksFailed`, `jsonSummary`. `decorate`, `findToolBlockSpot`, `classify`, `resetDecoration`, `ensureOwnedChip`.
- `providers/`. `popup`. `overlay.css`.

### ZSProvider
`id`, `displayName`, `supportsVision`, `timings`, `chipAtItemLevel`, `chipAppend`, `reliableCounts`, `init`, `allItems`, `isUserItem`, `isAssistantItem`, `itemText`, `classifyText`, `assistantCount`, `userCount`, `lastAssistant`, `lastAssistantId`, `itemKey`, `readAssistant`, `streamLen`, `snapshot`, `getEditor`, `editorText`, `chatIsEmpty`, `isFreshChat`, `composerFrame`, `barMount`, `coverTarget`, `setInputLock`, `typeAndSend`, `stopGeneration`, `isGenerating`, `isBusyNow`, `isHardGenerating`, `enforceComposer`, `ensureComposerReady`, `modeWarning`, `captchaPresent`, `overlayBlocking`, `turnHalted`, `findContinueBtn`, `clickContinueBtn`, `scanError`, `isTooLongMsg`, `isBusyMsg`, `attachImages`, `clearAttachments`, `openNewChat`, `conversationKey`, `installSendHooks`, `findToolBlockSpot`, `promptExtra`, `thinkingSel`, `chipAnchor`, `chipTrailRef`. Optional hooks only when present.

### Providers
- `deepseek.js`: DeepSeek.
- `chatgpt.js` + `chatgpt-cm.js`: ChatGPT + `chat.openai.com`; ProseMirror + CodeMirror; no images; `PROMPT_EXTRA`; resend.
- `claude.js`: Claude.ai added; details below.
- `gemini.js`: Gemini.
- `kimi.js`: Kimi `kimi.ai`; not `kimi.com`.
- `glm.js`: GLM `chat.z.ai`.
- `qwen.js` + `qwen-net.js`: Qwen; SSE + Monaco.
- `arena.js`: Arena; Direct only; no Battle / Side-by-Side / Agent; `subagent`.
- `meta.js`: Meta AI `meta.ai`, `www.meta.ai`.
- `duck.js`: Duck.ai `duck.ai`; React; `textarea[name=user-prompt]`, `form[data-chat-footer]`, `button[type=submit][aria-label=Ask]`, `button[aria-label="Stop generating"]`; message hooks `[data-testid=user-message]`, `[data-activeresponse]`; Shiki `<pre>` code; `?chatID=<uuid>`; multi-model picker left to user; no images.
- `copilot.js`: GitHub Copilot `github.com/copilot`; React; `li[data-turn-id]` turns with `[class*=UserMessage__]` and `[class*=responseContainer__]`; reply `[class*=assistantText__]`; textarea `[data-testid=chat-composer-input]`, submit/stop testids; `?` no, `/copilot/tasks/<uuid>`; agent tools + model/mode picker left to user; no images.
- `aistudio.js`: Google AI Studio `aistudio.google.com/apps`; Angular; `/apps` home with `.prompt-textarea`, chat at `/apps/<uuid>` with `.turn-container`, `.turn.input[data-turn-id]` user turns and `.turn` assistant turns with `ms-console-assistant-response`; textarea `.cdk-textarea-autosize`, `button.send-button`/`button.build-button`; no stop control, `waiting-for-message` used; app tools + model picker left to user; no images.
- ChatGPT, Claude, DeepSeek, Gemini, Kimi, GLM, Qwen, Arena, Meta AI, Duck.ai, GitHub Copilot, Google AI Studio = 12. Registered in `AI_SITES`, manifest, background, popup, README.

### Tests
`test-parser.js`, `test-chatgpt.js`, `test-run-multiple-commands.js`. New test registered in `mulacode-extension/README.md`.

## Commands

One fenced command per reply. One `command` + `params`. No sibling command blocks. Exact names/keys from `list_commands`. Required params. No invented commands/params/results.

```json
{"command":"get_studio_state","params":{"studio_id":"..."}}
```

### `execute_luau`
Standalone uses `###LUA###` + code + `###END_LUA###`, inside one fenced block. No JSON. No print output; use `return`. Only first value shown; return table. Tables JSON. ~20s synchronous. No infinite loops, yielding, blocking `Wait`, HttpService/DataStore. `WaitForChild("X", 5)`. `datamodel_type=Edit|Client|Server`. `###LUA###` Edit only. `:Server`, `:Client` in Play. Play changes temporary; persistent changes use Edit `multi_edit` or real Script/LocalScript. Don’t use execute-luau primitives when `generate_mesh` / `generate_procedural_model` fit. UI/objects before scripts. Don’t destroy broadly.

### `multi_edit`
One script; `file_path`, `edits`, `datamodel_type="Edit"`, `studio_id`. `edits[]` ordered atomic. `old_string`, `new_string`, `replace_all`. Exact byte match + whitespace. `script_read` first. Unique context. No Unicode mismatch. No identical strings. Create `className=Script|LocalScript|ModuleScript`; `old_string=""`. `rendered`. Repeated edits in one script prefer `multi_edit`; across scripts `run_multiple_commands`.

### `run_multiple_commands`
Canonical name. No alias. One outer command. `params.commands` non-empty ordered array. No nested. Children normal `command` + `params`. Legacy aliases accepted in implementation; prompt canonical `command`, `params`. Nested `execute_luau` uses JSON `params.code`, `datamodel_type`, `studio_id`, not `###LUA###`.

```json
{
  "command":"run_multiple_commands",
  "params":{
    "commands":[
      {"command":"get_studio_state","params":{"studio_id":"..."}},
      {"command":"script_read","params":{"studio_id":"...","target_file":"game.ServerScriptService.Main"}},
      {"command":"get_console_output","params":{"studio_id":"..."}}
    ]
  }
}
```

**Execution**
- Sequential, original order. No parallel. No early stop on child runtime error. No `stopOnError`. Later children run.
- Waits until all are `done`, `error`, or `not_run`. One output per child. No truncation. Results original order.
- Per child `index`, `command`, `ok`, `status`, raw `output`. `status="done"`, `"error"`, `"not_run"`. `ok`. Overall `ok`, `count`. 
- Child runtime errors don’t stop rest. Unknown valid-shaped command per-child error; later run. Malformed bundle error not `results[]`. 
- **Reject entire bundle before any side effects if any child malformed.** Checks `commands`, object child, `command`/`tool`, `params`/`arguments`/`args`, required + null params, known schema type + enum, nested bundle. No nested `run_multiple_commands`. No dynamic `old_string`, permissions, Studio mode, output-dependent content checks. No unknown-tool pre-reject.
- Per-command schema + safety + confirmation + Roblox checks unchanged. No `subagent`. No whole-bundle transaction/rollback. Earlier children not undone. `multi_edit` atomic inside itself. 
- **User stop:** checks between children. Current in-flight child may finish + output; rest `not_run`. No silent retry. No retry side effects after unknown result; inspect Studio. 
- `A.pendingImages`. Combine images from children. Vision providers only. `screen_capture`. Claude text-only rejects images per-command. 
- `execute_luau` child ~20s; bundle can take longer. 
- Required `studio_id`, `datamodel_type`, etc still required. `execute_luau`, `user_keyboard_input`, `user_mouse_input` `datamodel_type` auto-fill. `execute_luau` `Edit`; `user_*` `Client`. Required `studio_id` can’t be omitted. 
- Single-Studio convenience only in `get_project_context`, not other tools. No global `studio_id` injection. 

**UI one chip**
`run_multiple_commands`. No per-child chips. `argSummary` `N commands`. `callBody`. `outSummary` done/failed/not-run. Full aggregate output. `ZS.toolCategory`. `multiTool` says sibling commands caused no command in reply to run; wrap in `run_multiple_commands`. 

**Prefer `run_multiple_commands`**
- Repetitive + known-up-front bundles.
- Repeated reads, inspections, checks, generated-instance setup, repeated operations.
- Read-only discovery + inspection. Multi-target. Checks + setup. Known ordered workflows. Known edit + verification. 
- Verification at end only if already constructible; check per-child result. 
- No output-dependent chains. If later child needs earlier output to choose `command`/params, wait. No invented IDs/names/`studio_id`/`old_string`. 
- No single command. `multi_edit` preferred for repeated edits inside one script. 
- `list_commands` output can reveal schemas; don’t bundle schema-dependent calls unless already known. 

### `get_project_context`
Read-only. Called first for first request requiring place editing/understanding; not startup; skip chit-chat/unrelated.
- `studio_id`: connected; omitted auto-select only connected; required when several. 
- `includeMemory` bool. 
Output `studio_id`, `placeName`, `mode=Edit|Play`, shallow `projectTree`, `memoryFound`, `memory`, `memoryTruncated`, `includeMemory`. 
- `projectTree`: `search_game_tree max_depth=1`; `datamodel_type`. 
- `memoryFound`. `memory`. `memoryTruncated`. `includeMemory`. 
- `includeMemory=true` fills `memory`, source or line-numbered. `includeMemory=false` leaves `memory=""`, `memoryTruncated=false`. `memoryFound` checks `game.ServerStorage.ZeroScript.Memory`. 
- `memoryTruncated` reports detected truncation, not proof silent truncation. `memoryFound=false` alone doesn’t prove read failed vs absent. No create. No writes. No script query. 

### `list_commands`
`server` defaults `roblox`. `list_roblox_studios`; `list_mcp_servers`. Addon `server`. 
Installed StudioMCP (verified live via `tools/list`, 2026-12-13) advertises **47 actual tools**. MulaCode blocks `subagent`. `screen_capture` provider-dependent. 
Virtual MulaCode commands: `list_commands`, `list_tools`, `list_mcp_servers`, `get_project_context`, `run_multiple_commands`. `list_tools` alias. Total advertised + virtual = 52 commands; 51 runnable (`subagent` blocked). 
**`TOOL_NOTES` currently has 43 keys** from the older 38-tool catalogue + 5 virtual; stale vs current 47-tool catalogue: missing 9 new tools, `skill` -> `get_roblox_skill` and `list_skills` -> `list_roblox_skills` renamed. Notes supplement description + schema. First description line only currently printed; notes preserve critical rules. 

Actual Roblox tools (47, exact names from live `tools/list`):
`upload_image`, `open_cloud_invoke`, `search_game_tree`, `script_search`, `save_place`, `get_roblox_skill`, `multi_edit`, `list_plugin_actions`, `submit_feedback`, `get_console_output`, `user_mouse_input`, `auto_setup_avatar`, `screen_capture`, `list_place`, `store_image`, `open_place`, `http_get`, `character_navigation`, `execute_luau`, `list_roblox_studios`, `list_plugin_guis`, `inspect_instance`, `script_read`, `user_keyboard_input`, `generate_mesh`, `capture_plugin_gui`, `subagent`, `open_plugin`, `get_studio_state`, `create_skill`, `generate_scene`, `script_grep`, `wait_job_finished`, `generate_procedural_model`, `generate_animation`, `segment_mesh`, `list_roblox_skills`, `generate_texture`, `generate_material`, `generate_avatar`, `start_stop_play`, `get_best_practices`, `video_capture`, `close_place`, `search_asset`, `edit_skill`, `insert_asset`. 
`subagent` advertised by StudioMCP but `ALWAYS_BLOCKED_TOOLS`. Other tools retain own permissions + safety. No claim all exercised live. No Studio test in final `run_multiple_commands`. 
New since the 38-tool catalogue: `list_plugin_actions`, `list_place`, `open_place`, `list_plugin_guis`, `capture_plugin_gui`, `open_plugin`, `get_best_practices`, `video_capture`, `close_place`; `skill` -> `get_roblox_skill`, `list_skills` -> `list_roblox_skills`. Corrected `generationId` -> `jobId`. `script_read` searches `script_search`, `script_grep`. `generate_mesh`. `insert_asset`, `search_asset`. `open_cloud_invoke`, `save_place`, `http_get`, `screen_capture`, `get_console_output`, `get_roblox_skill`, `list_roblox_skills`, etc. 

### Project memory
Source `game.ServerStorage.ZeroScript.Memory`, `ModuleScript`. Shared per place. Durable lasting facts only. Original skeleton:
```lua
return [==[
# Project memory
## Overview
## Where things live
## Conventions
## Key systems
## Decisions & gotchas
## User preferences
## Open questions / TODO
]==]
```
Create only when absent + lasting value. `multi_edit` create `old_string=""`. Read before relevant `multi_edit`; `script_read` current source. Update matching section. No task log. No transient. No current session. No completed/unfinished. No obvious facts. No whole scripts. No unverified theory. Store verified project overview, key locations, conventions, systems, decisions/gotchas, user preferences. Remove stale/wrong. Verify contradictions against Studio. Keep short. No read/create at startup. `memoryNudge`. 

## Claude provider

`providers/claude.js`. `https://claude.ai/*`; site `https://claude.ai/new`; name `Claude`; `id="claude"`. Content + CSS. **No image** `supportsVision=false`. No attach. No `screen_capture`. No login/signup bypass. No model picker automation. No repo match for `/caveman`. 

Captured DOM:
- URL `/new`, conversation `/chat/<uuid>`; `data-conv-id`. 
- `main[data-testid="chat-column"]`, `data-holds-transcript`, `data-hub-live`. 
- `[data-testid="transcript-list"]` `role="feed"` `aria-label="Chat messages"` `aria-busy`. `transcript-row`. 
- `article[data-transcript-row="true"]`; `data-perf-row="human"`, `"assistant"`; `data-perf-row-streaming=false`; `data-of`; `data-message-position`; `data-message-count`. 
- User `[data-testid="user-message"]`, `data-cds="UserMessage"`. 
- Assistant `[data-testid="assistant-message"]`, `data-cds="AssistantMessage"`, `data-is-streaming`, `data-reply-tail="text"`, `data-turn-key`. `.standard-markdown`; `[data-cds="Prose"]`, `[data-reply-words]`, `[data-alluvium]`. Screen-reader `h3`, `sr-only`, `aria-hidden`, buttons excluded. 
- Editor `#box`, `[data-testid="chat-input"]`, `[data-composer-editor="marlin"]`, `.tiptap`, `.ProseMirror`, `contenteditable`, `role="textbox"`, `aria-label="Write your prompt to Claude"`, placeholders, `data-doc-empty`, `enterkeyhint="enter"`. `<p data-line="1">`. 
- Form `[data-composer-card-holder="true"]`, `fieldset[data-cds="ChatComposer"]`, `[data-perf-region="composer"]`. 
- Send `[data-testid="chat-input-send"]`, `button[type="submit"]`, `aria-label="Send message"`, `data-tip="Send message"`. Disabled when empty/not ready. 
- Attach `[data-testid="chat-input-attach"]`, not used. 
- Model `[data-testid="model-selector-dropdown"]`, `Cowork`, `Chat`, `Dictate`, `Microphone settings`, `Use voice mode`, `Model: Haiku 5.5 Medium`. 
- `response-status-announcer`, `failed-send-status-region`, `hub-turn-failure-announcer`, `queued-messages-status-announcer`, `hub-composer-notices`. `Claude finished the response`. 
- Sidebar etc excluded. 

**Reading/sending**
- `replyRoot`, `bodyOf`, `itemText`, `classifyText`, `textWithout`, `preText`. Markdown + `<pre><code>`. 
- `.zs-chip`. `.zs-tool-hide`. **Critical:** `.zs-tool-hide` hides rendered source only; `classifyText` must not exclude it. Prior bug hid command source from parser, producing `idle` + `chip.reset` + `not run`. 
- `findToolBlockSpot`. `CMD_SHAPE`. Matching `<pre>`, bare `<p>`, `<div>`. `###MCP_TOOL###`. `###LUA###`. Command `"command":`. `.zs-chip`. Chip at item + append. No per-child rendering. Reapply on re-render. 
- Tiptap. `document.execCommand("insertText", false, line)`. `document.execCommand("insertLineBreak")`. No raw `innerHTML`. No synthetic Enter per line. Fallback Enter + keydown/keyup if no send. Enter sends; shift-enter newline. Lines chunked. 
- `sendButton`, `stopButton`, `setInputLock`, `_locked`, `enforceComposer`, `applyLock`. `stopGeneration`. `waitFor`. 
- `isGenerating`, `isBusyNow`, `isHardGenerating`. `transcriptBusy`, `perTurnStreaming`, `stopButton`, `statusSaysFinished`, `sampleStream`, `streamLen`, `grewWithin`. No reliable `turnHalted`. `findContinueBtn`. 
- `barMount` before `form`. `composerFrame`. `coverTarget`. `conversationKey`. `isFreshChat`. `openNewChat`. `installSendHooks`. 
- No live logged-in test; no active streaming test; no image test; no command output test. Synthetic + unit checks. 

## Google AI Studio provider (2026-12-13)
`providers/aistudio.js`. `/apps` landing page (contenteditable `.prompt-textarea`, `button.build-button`); conversation `/apps/<uuid>` with chat `.chat-output-pane > ms-autoscroll-container > div > .turn-container`. User `.turn.input[data-turn-id]` inside `.turn-group`; assistant sibling `.turn` with `.turn-header` and `<ms-console-assistant-response>`. Editor visible `textarea.cdk-textarea-autosize` (not the hidden Monaco `.inputarea`); send `button.send-button` / `button.build-button` with aria-disabled; no stop control captured, so generation uses `.waiting-for-message` + stream growth. Plain `<pre>` code, no CodeMirror. App-building tools and model picker left to user. Reasoning appearing inside code blocks seen in captured replies but deliberately not special-cased. No live session test. 

## GitHub Copilot provider (2026-12-13)
`providers/copilot.js`. Home `/copilot` fresh; conversation `/copilot/tasks/<uuid>`; new chat `a[data-testid=chat-new-button]`. Turns `li[data-turn-id]` inside `[data-testid=ahp-session-timeline]`; user `[class*=UserMessage__]`, assistant `[class*=responseContainer__]`, reply `[class*=assistantText__]`; plain `<pre>` code. Editor `[data-testid=chat-composer-input]` in `form[data-composer-form]`; submit `[data-testid=chat-composer-submit]`, stop `[data-testid=chat-composer-stop]`. Copilot's native agent tools, CLI/mode picker and model picker are left to the user; prompt forbids using them for the project. No live session test. 

## Duck.ai provider (2026-12-13)
`providers/duck.js`. User `[data-testid="user-message"][data-user-prompt]`; assistant `div[data-activeresponse]` with id `<chatID>-assistant-message-<n>-1`. Editor `textarea[name="user-prompt"]` in `form[data-chat-footer="true"]`; submit `button[type="submit"][aria-label="Ask"]`; stop `button[aria-label="Stop generating"]`; heading "Generating response" during stream. Code is plain Shiki `<pre><code>` with one `span.block` per line; wrapper `[data-streamdown="code-block"]`. `chatID` query param is the conversation key; fresh chat has no `chatID` and no messages. Multiple models offered by the site; picker left to user, no vision. Bar anchored to the composer form. No live session test. 

## ChatGPT provider (2026-12-13 UI)
`providers/chatgpt.js` + `providers/chatgpt-cm.js`. Re-added after ChatGPT removed all 2026-08 selectors. Captured DOM:
- Turn `div[data-turn-key]`; user `div[data-chatgpt-search-unit-key$=":user"][data-user-message-bubble][data-accepted-prompt-id]`; reply `div[data-chatgpt-assistant-response][data-final-response][data-chatgpt-search-unit-key$=":assistant"]`; body `[data-response-body] > [data-markdown-text-style="assistant-message"]`. `data-talvt-turn-state="complete"` when settled; non-`complete` used as a generation signal.
- Editor `.ProseMirror[data-composer-markdown][aria-label="Ask ChatGPT"]`; no id, no `form`. Submit `button[type="submit"][aria-label="Send"]` when text typed. Stop control not captured; old aria/testid fallbacks kept; stream growth carries detection.
- Code blocks `[data-code-block="true"]` wrapping `.cm-content > .cm-line`; no `<pre>`. `data-zs-cm` tap still preferred. Files `input[type=file][aria-label="Attach photos or videos"]`; new chat `button[aria-label="New chat"]`.
- Bar: no safe in-flow mount in React composer; `barAnchor()` returns `[data-composer-layout]` ancestor; core uses anchored mode + `overlay.css` inset. `turnBusy()` reads the LAST `[data-talvt-turn-state]` (first stays `complete` in a long chat); `typeAndSend` waits for the composer to empty after clicking Send, else Enter fallback. 

## Changes made this session
1. **`get_project_context`.** Dispatcher + virtual `list_commands` + `TOOL_NOTES` + category. 
2. **All tools notes.** Concise notes for the then-38 actual tools + virtual; original curated notes retained. Corrections `generationId`, `search/grep`, `generate_mesh`, stale contradictions. Now stale: 47 tools advertised; 9 new lack notes, 2 renamed. 
3. **`run_multiple_commands`.** Prevalidation; sequential; per-child outputs; runtime error continuation; `ok`, `status`, `count`, `results`; images; stop; one chip; `multiTool`; `list_commands`; `TOOL_NOTES`; system prompt; regression test. 
4. **Prompt.** `buildSystemPrompt`. `run_multiple`. One command. Preflight. Ordered. No nested. Repetitive + known-up-front + read-only + multi-target + ordered + verification + generated + setup. `multi_edit`. Dependencies. `execute_luau`. `get_project_context` + Memory. 
5. **Claude.ai.** Provider + registration + docs + `.zs-tool-hide`; `rendered`. 
6. **Caveman.** `/caveman`, `/caveman status`, `/caveman ultra`, `/caveman wenyan`; `stop caveman`, `normal mode`. Style only. `/caveman`, `/compact` harness, not MulaCode. 
7. **ChatGPT 2026-12 UI.** Selectors, role/itemKey, submit/stop detection, anchored bar, code-block mask. `test-chatgpt.js` passes. No live logged-in session test. 

## Remaining known issues
- ChatGPT 2026-12: stop control not captured during a live generation; `turnBusy()` + stream growth cover it, but a streaming dump is still needed to confirm the exact selector. User reports intermittent stalls; turn-state and send-confirmation fixes applied but not yet re-tested live. 
- `TOOL_NOTES` stale vs current 47-tool catalogue: 9 new tools have no notes (`list_plugin_actions`, `list_place`, `open_place`, `list_plugin_guis`, `capture_plugin_gui`, `open_plugin`, `get_best_practices`, `video_capture`, `close_place`); keys `skill`/`list_skills` renamed to `get_roblox_skill`/`list_roblox_skills`. Add/rename notes in `core/config.js` when time allows. Advertised tool list itself is live and correct; notes only decorate `list_commands`. 
- `knownTool()` supports `server/name`, but dispatch checks `A.toolNames.has(name)`, not `knownTool(name)`. Collision-prefixed addon tool can reject. Resolve advertised `def.name`. 
- `toolCategory` checks `search_creator_store`, actual `search_asset`. `toolCategory` checks `insert_from_creator_store`, actual `insert_asset`. Add actual + old aliases. 
- Only first description line printed; `TOOL_NOTES`. Full description rendering optional. 
- `memoryTruncated`; `memoryFound`. 
- No live Studio / Claude / full playtest verification. StudioMCP schemas checked read-only; no Studio attached. 
- No image in Claude. No true parallel. No nested. No rollback. 

## Tests + reload

From `mulacode-extension/`:
```text
node test-parser.js
node test-chatgpt.js
node test-run-multiple-commands.js
```
All passed. Syntax:
```text
node --check mulacode-extension/core/main.js
node --check mulacode-extension/core/config.js
node --check mulacode-extension/core/parser.js
node --check mulacode-extension/providers/claude.js
node --check mulacode-extension/background.js
node --check mulacode-extension/popup.js
```
Manifest JSON + `TOOL_NOTES` + prompt + UI checks passed. `get_project_context`, `run_multiple`, `Claude`. 

**Regression test** covers no side effects on malformed anywhere; malformed later blocks first; no nested; invalid root; required/type; no side effects; sequential; order; raw outputs; runtime + unknown + later; overall; `not_run`; stop; images; ordered. 

1. Reload extension. Reload chat. 
2. Bridge + Studio + place + MCP server. 
3. `list_roblox_studios`. `list_commands`. 
4. `get_project_context`. 
5. `run_multiple_commands`. 
6. Claude + `Start`. `list_commands`. 
7. `say hi`. 
