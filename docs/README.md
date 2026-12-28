# maneuver-core documentation

`maneuver-core` is the shared template that each season's scouting app is built from. These docs use a few terms: the **framework shell** is the shared app in `src/core/`, a **yearly repo** is one season's app, and **bindings** are the game-specific code the yearly repo plugs into the shell.

## Read these first

1. [FRAMEWORK_DESIGN.md](FRAMEWORK_DESIGN.md) - What a yearly repo has to provide
2. [ARCHITECTURE_STRATEGY.md](ARCHITECTURE_STRATEGY.md) - What belongs in the shell and what belongs in a yearly repo
3. [GAME_COMPATIBILITY_SUITE.md](GAME_COMPATIBILITY_SUITE.md) - Which tests a yearly repo should and shouldn't edit

## Framework contract and customization

| Topic                                      | Purpose                                                 |
| ------------------------------------------ | ------------------------------------------------------- |
| [GAME_COMPONENTS.md](GAME_COMPONENTS.md)   | How game-specific components plug into the shared shell |
| [CONTEXTS_GUIDE.md](CONTEXTS_GUIDE.md)     | Framework contexts and where yearly bindings enter      |
| [HOOKS_REFERENCE.md](HOOKS_REFERENCE.md)   | Hook reference for framework and extension points       |
| [UTILITY_HOOKS.md](UTILITY_HOOKS.md)       | Smaller utility hooks used across the shell             |
| [NAVIGATION_SETUP.md](NAVIGATION_SETUP.md) | Route and workflow navigation setup                     |

## Core feature guides

| Topic                                            | Purpose                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------- |
| [DATABASE.md](DATABASE.md)                       | IndexedDB schema, persistence flow, and exports                              |
| [PWA.md](PWA.md)                                 | Install/update behavior and offline-first shell support                      |
| [QR_DATA_TRANSFER.md](QR_DATA_TRANSFER.md)       | Offline transfer via QR fountain packets                                     |
| [JSON_DATA_TRANSFER.md](JSON_DATA_TRANSFER.md)   | File export and import flows                                                 |
| [remote-sync/README.md](remote-sync/README.md)   | Firebase setup, onboarding, backup and restore, operations, and developer guides for Remote sync |
| [DATA_TRANSFORMATION.md](DATA_TRANSFORMATION.md) | How raw scouting interactions become persisted counters                      |
| [CLEAR_DATA.md](CLEAR_DATA.md)                   | Data-reset and cleanup flows                                                 |
| [DEMO_DATA.md](DEMO_DATA.md)                     | The made-up event on the Home page, and making it look like your game        |
| [DEV_UTILITIES.md](DEV_UTILITIES.md)             | Debug and seeding tools exposed by the shell                                 |

## Shared pages

| Topic                                        | Purpose                                              |
| -------------------------------------------- | ---------------------------------------------------- |
| [SCOUTING_WORKFLOW.md](SCOUTING_WORKFLOW.md) | Shared scouting route flow and yearly-owned surfaces |
| [FIELD_MAP.md](FIELD_MAP.md) | Recording matches on a picture of the field, and setting it up for a season |
| [TEAM_STATS.md](TEAM_STATS.md)               | Team statistics page and analysis bindings           |
| [STRATEGY_OVERVIEW.md](STRATEGY_OVERVIEW.md) | Strategy table configuration and usage               |
| [MATCH_STRATEGY.md](MATCH_STRATEGY.md)       | Match-specific strategy workflow                     |
| [MATCH_VALIDATION.md](MATCH_VALIDATION.md)   | TBA comparison flow and validation responsibilities  |
| [PICK_LISTS.md](PICK_LISTS.md)               | Pick list behavior and sorting hooks                 |
| [PIT_ASSIGNMENTS.md](PIT_ASSIGNMENTS.md)     | Pit assignment workflow                              |
| [PIT_SCOUTING.md](PIT_SCOUTING.md)           | Pit scouting shell plus game-owned questions         |
| [SCOUT_MANAGEMENT.md](SCOUT_MANAGEMENT.md)   | Scout profiles, dashboards, and leaderboards         |
| [ACHIEVEMENTS.md](ACHIEVEMENTS.md)           | Gamification and achievement surfaces                |

## Updating these docs

- Describe how the app works now, not how it used to work or might work later.
- Keep `src\core\` docs year-agnostic.
- Describe season-specific behavior as **yearly repo** customization, not framework behavior.
- Prefer current repo filenames and paths exactly as they exist.
- If an interface changes, update [FRAMEWORK_DESIGN.md](FRAMEWORK_DESIGN.md) and any affected feature docs in the same pull request.
