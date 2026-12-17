# claude-mods

## Module TL;DR

A plugin marketplace of mods for Claude Code and the Claude desktop app. It holds one mod for now,
`glass-rings`, a theme for the desktop app's Code tab; its own README says what it draws and how.

Install a mod at the prompt of a terminal session, then answer `y` to add the marketplace and pick a
scope:

```
/plugin install glass-rings --marketplace jjenkins2004/claude-mods
```

From a shell:

```bash
claude plugin marketplace add jjenkins2004/claude-mods
claude plugin install glass-rings@claude-mods
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add
marketplace with `jjenkins2004/claude-mods`, then Add plugin.

## Directory Layout

```
claude-mods/
├── .claude-plugin/marketplace.json   # the marketplace: one entry per mod
└── glass-rings/                      # a mod: a whole plugin, with its own README
```

## Core Abstractions & Shared Pieces

- Each entry in `marketplace.json`'s `plugins` names a mod and its folder: `name` is the `name` in
  the mod's `.claude-plugin/plugin.json`, the one the install line takes, and `source` is the
  folder, relative to the repository's root.
- Each mod's folder is a plugin on its own (manifest, hooks module, tests, README). The mods share
  no code.

## Agent Gotchas & Invariants (⚠️)

- ⚠️ A new mod needs its folder and an entry in `plugins`; without the entry the install line
  answers `Plugin "<mod>" not found in marketplace "claude-mods"`.
- ⚠️ Validate and test each mod with the CLI its README names: `claude plugin validate <mod folder>`
  and `claude plugin test <mod folder>`, and `claude plugin validate .` for `marketplace.json`.
- ⚠️ `glass-rings/` is a copy of `mods/glass-rings` in custom-claude, the author's own workspace:
  change it there and copy it over whole, then put back the MIT notice above `enter` in
  `hooks/rings.ts` and the `license` in `plugin.json`, which only this copy has. The mod names
  files that aren't published here: the Blender scene `rings.py`, `spectrum.py` and the GLSL mock
  `rings.html`, all under `mockups/` in custom-claude.
- ⚠️ `glass-rings/hooks/make-colors.js` and `make-colors.d.ts` are Claude Code's own files, copied
  unchanged from its plugin-authoring skill; `LICENSE` does not cover them.
