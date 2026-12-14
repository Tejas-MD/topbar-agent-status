# topbar-agent-status

A Claude Code mod that shows what Claude is doing as a small pill on the [WinRust](https://github.com/Lemxy/WinRust) topbar:

- `Claude · thinking` while a turn runs
- `Claude · Bash`, `Claude · Edit`, … while a tool runs (`subagent …` for a subagent's tools)
- `Claude · idle`, `stopped` or `error` when the turn ends
- nothing: the pill hides within about 75 seconds of the last session closing

It works together with WinRust's **Agent status** mod (`agent-status.rhai`), which puts the text on the bar.

## How it works

The WinRust mod has one widget that reads `status` from its settings file,
`%APPDATA%\WinRust\mods\settings\agent-status.ini`, every 2 seconds, and shows it while the local time in
`until` has not passed. This Claude mod rewrites that
file whenever Claude's state changes. It only writes once the WinRust mod has created the file, so it
never creates folders of its own, and a failure inside it never blocks a tool call.

## Install

1. In WinRust, install the **Agent status** mod, or put this file in `%APPDATA%\WinRust\mods\agent-status.rhai`:

   ```rust
   // name: Agent status
   // description: shows what Claude Code is doing (thinking, a tool, idle) as a pill on the bar
   widget "Agent" 2.sec {
       let ends = setting("until", "")
       if ends != "" && now() < ends { setting("status", "") } else { "" }
   }
   ```

   Open the search card once (Alt+Space) so WinRust loads it.

2. Install this mod. At the prompt of a Claude Code terminal session:

   ```
   /plugin install topbar-agent-status --marketplace Tejas-MD/topbar-agent-status
   ```

   Answer `y` to add the marketplace, then pick a scope (user scope is first).

   From a shell:

   ```
   claude plugin install topbar-agent-status --marketplace Tejas-MD/topbar-agent-status
   ```

   In the Claude desktop app, where `/plugin` does not run: click **+** next to the prompt box, then
   **Plugins**, **Add marketplace** with `Tejas-MD/topbar-agent-status`, then **Add plugin**.

## Several sessions and subagents

Each Claude session keeps a line of its own in the settings file, and the pill sums them up:

| Running | Pill |
| --- | --- |
| one session | `Claude · Bash` |
| one session with subagents | `Claude · Bash +2 agents`, or `Claude · agent: Grep` while it waits on one |
| three sessions, one busy | `Claude ×3 · Bash` |
| three sessions, two busy | `Claude ×3 · 2 working` |
| three sessions, none busy | `Claude ×3 · idle` |

Closing Claude Code ends its process without telling the mod, so each running session renews its line every
30 seconds. A line not renewed for 75 seconds is dropped, and the file's `until` time (the newest renewal + 75 s)
hides the pill on its own once every session is gone. A session shows from its first prompt on, so
`claude plugin ...` commands and sessions opened but never used do not count.
The bar shows at most 40 characters per pill; long tool names are shortened.

## License

MIT
