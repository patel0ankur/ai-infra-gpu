# agent-sim: a synthetic agent

One container image used by every mode, so the modes differ only in how they run it.

Each session runs `turns` turns. A turn is:
1. **think**: wait `llm_wait_s` (stands in for the LLM call; optional real call to vLLM later)
2. **tool**: run a CPU tool step for `tool_s` (e.g. compile / test), writing to the session's files
3. **idle**: wait `idle_s` for the "user" before the next turn

State that must survive between turns: `state_mb` of memory plus a file in the workspace. Every turn checks that
both are still there, so a mode that loses state (B) is reported as such, not silently.

Parameters are logged with every result.
