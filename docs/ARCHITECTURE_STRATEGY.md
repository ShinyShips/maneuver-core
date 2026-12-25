# Architecture strategy

This document explains what belongs in `maneuver-core`, what belongs in a yearly repo, and why.

`maneuver-core` is the template that each season's scouting repo is created from. The main goal is to keep the shared app (the **framework shell**) stable enough that yearly repos can keep merging updates from it instead of maintaining their own copy.

## Current model

### Repository model

Each yearly repo is created from the template or forked:

```text
ShinyShips/maneuver-core
|- year-agnostic shell
|- shared contracts
|- inherited test harness
\- starter yearly implementation

ShinyShips/maneuver-2025
|- season-specific implementation
|- yearly customizations
\- created from maneuver-core

ShinyShips/maneuver-2026
|- season-specific implementation
|- synced core updates plus yearly changes
\- created from maneuver-core
```

This keeps:

- separate deployable bundles per season
- straightforward upstream syncs
- public reference implementations
- clear ownership boundaries between shell code and game code

## Architectural priorities

### 1. Stable framework shell

The shell should keep owning:

- routing and layouts
- persistence and local caches
- PWA lifecycle support
- transfer plumbing
- shared analysis and management pages

Shell-owned features should stay game-agnostic and reusable across seasons.

### 2. Strong yearly extension points

Yearly repos should customize behavior through:

- `GameProvider` bindings
- `src\game-template\` starter files
- game-specific screens and assets
- editable yearly test coverage

The shell should not learn season mechanics just to avoid an extension point.

### 3. Shared tests

- the **core regression suite** protects shell behavior
- the **game compatibility suite** protects the contract between shell and yearly bindings
- yearly repos leave the shared tests alone and add their own in a separate folder

This reduces the chance that yearly repos silently drift away from the shell contract.

### 4. Offline-first discipline

Core features must continue to work without venue internet:

- IndexedDB as the persistence backbone
- QR and local file flows as offline transfer guarantees
- peer transfer treated as a distinct connectivity-dependent path

Any future feature that weakens offline reliability needs a higher bar than a normal shell enhancement.

## Ownership boundary

| Concern | Shell-owned (`maneuver-core`) | Yearly-owned (`maneuver-YYYY`) |
| --- | --- | --- |
| Routes and layouts | yes | no |
| Database and transfer infrastructure | yes | no |
| Shared pages | yes | no |
| Scoring math | no | yes |
| TBA field mappings | no | yes |
| Season-specific scouting interactions | no | yes |
| Team-specific branding or preferences | optional | yes |
| Editable season tests | no | yes |

## Near-term roadmap

### Active focus

1. Keep shell docs synchronized with the real bindings and routes
2. Keep the compatibility suite small, stable, and inheritance-friendly
3. Reduce accidental coupling between `src\core\` and the starter game layer
4. Preserve low-friction syncs from core into yearly repos

### Explicit non-goals for now

These ideas stay exploratory until the template workflow proves insufficient:

- plugin runtime
- package-based distribution
- CLI app generator
- feature marketplace or community plugin ecosystem

They may become useful later, but they would complicate the shell now.

## Decision heuristics

Use these when making changes:

1. **If every yearly repo needs it unchanged, prefer the shell.**
2. **If a feature depends on game semantics, prefer yearly bindings.**
3. **If it affects how easily yearly repos can merge updates, choose the simpler split.**
4. **If it weakens offline guarantees, require a stronger justification.**
5. **If tests cannot express the boundary clearly, the boundary is probably too blurry.**

## Future options

If there are many yearly repos and merging updates becomes painful, consider:

- extracting some shell features into packages
- optional feature modules for bundle control
- bootstrap tooling for new yearly repos

