# MiniMax Code attribution

Pryzmium adopts the coding and agentic collaboration style of
[MiniMax-AI/minimax-code](https://github.com/MiniMax-AI/minimax-code)
(MIT License, Copyright MiniMax).

The upstream project is an open-source coding-agent harness: dedicated
read/grep/glob/edit/write tools, bounded bash, plan mode, todo tracking,
explore/worker/verifier subagents, parallel tool use, programmatic batching of
read-only calls, and cache-friendly compaction that preserves commands and dead
ends.

Pryzmium ports that coding-agent style into the hosted workspace harness under
`src/harness/`. The MiniMax CLI, TUI, SDKs, ACP server, QuickJS PTC worker, and
local OS sandbox are a separate product. Pryzmium ships the coding-agent loop
and workspace tools this hosted app can execute safely.
