# DeepSeek Harness attribution

Pryzmium embeds a hosted adaptation of the DeepSeek Harness architecture from
[deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)
(MIT License, Copyright (c) 2026 DeepSeek).

The upstream project is an everything-is-a-plugin agent harness built on Cordis:
session logs, system-prompt assembly, a guarded tool pipeline, a turn/step agent
loop, compaction, todo/plan collaboration, skills, subagents, and loop-hygiene
guards.

Pryzmium ports that capability surface into this repository as `src/harness/`,
wired to Pryzmium model routing, Google Workspace connectors, human-in-the-loop
confirmation gates, SSRF fetch guards, and untrusted tool-output isolation.

The full upstream monorepo (CLI, Electron desktop, Python SDK, native addons,
and local shell/filesystem providers) is a separate product. Pryzmium ships the
harness runtime that this hosted workspace can execute safely.
