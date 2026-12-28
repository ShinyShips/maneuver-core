# maneuver-core

**The shared template that each season's FRC scouting app is built from**

`maneuver-core` provides everything that stays the same from year to year: routing, storage, data transfer, shared pages and tests. Teams create a new repo from it each season, such as `maneuver-2026`, and add that year's game.

Three terms come up throughout the docs:

- **Framework shell**: the shared app in `src/core/`. It should never contain rules for a specific game.
- **Yearly repo**: a season's app, created from this template.
- **Game bindings**: the scoring, validation, screens and other game-specific code a yearly repo plugs into the shell.

## What this repo is responsible for

- **Framework shell**: the shared React app structure, routes, layouts, contexts, and shell-owned pages
- **Offline-first infrastructure**: IndexedDB persistence, PWA install/update plumbing, QR transfer, and JSON import/export
- **Shared analysis surfaces**: team stats, strategy, validation, pick lists, pit scouting, scout management, and achievements pages
- **Game interfaces**: the TypeScript interfaces a yearly repo implements, in `src\types\game-interfaces.ts`
- **Tests**: tests for the shell, plus tests that check a yearly repo still works with it

## What yearly repos own

A yearly repo should customize the `src\game-template\` layer and keep `src\core\` framework code generic.

- **Game bindings**: `config`, `scoring`, `validation`, `analysis`, `transformation`, and `ui`
- **Game-specific UI**: scouting screens, pit questions, option panels, labels, field images, and season workflows
- **Season-specific tests**: `src\game-template\testing\editable-yearly\`

## Repository structure

```text
maneuver-core/
|- src/
|  |- core/                 # Year-agnostic framework shell
|  |- game-template/        # Starter yearly implementation layer
|  |- types/                # Contract types and framework-facing exports
|  |- contexts/             # Public context exports
|  |- hooks/                # Public hook exports
|  |- components/           # Public component exports
|  \- db/                   # Public database exports
|- docs/                    # User-facing framework documentation
|- tests/                   # Browser-based framework shell coverage
\- .github/workflows/       # PR lane and heavy confidence lane automation
```

## Current architecture

The app entrypoint is intentionally thin:

```tsx
import { FrameworkShell } from '@/core/app/frameworkShell';

function App() {
  return <FrameworkShell gameBindings={gameBindings} logo={logo} />;
}
```

`FrameworkShell` owns the shared routes and wraps them in `GameProvider`. The thin entrypoint supplies the current `src\game-template\` bindings, so yearly repos can replace those bindings while keeping the shell and inherited routes intact.

### Shared routes in the framework shell

The shell currently provides these routes out of the box:

- `/`
- `/game-start`
- `/auto-start`
- `/auto-scoring`
- `/teleop-scoring`
- `/endgame`
- `/clear-data`
- `/pit-scouting`
- `/api-data`
- `/json-transfer`
- `/qr-transfer`
- **Data Actions → Remote Sync** (`/remote-sync`) offers **My Device** (`/remote-sync/device`)
  for scouts and **Manage Sync** (`/remote-sync/manage`) for leads. Joined devices open **My Device** directly.
- `/team-stats`
- `/strategy-overview`
- `/match-strategy`
- `/pick-list`
- `/scout-management`
- `/pit-assignments`
- `/achievements`
- `/match-validation`
- `/dev-utilities`

Yearly repos can change what happens inside these pages through their game bindings and `src\game-template\game-schema.ts`.

## Quick start

### Create a yearly repo

1. Use this repository as a template or fork it.
2. Rename the new repo to `maneuver-YYYY`.
3. Replace the starter implementation in `src\game-template\`.
4. Keep framework code in `src\core\` game-agnostic.

### Local development

```bash
git clone https://github.com/ShinyShips/maneuver-core.git maneuver-2026
cd maneuver-2026
npm install
npm run dev
```

### Testing

```bash
# Fast PR-lane coverage
npm run test:pr

# Slower heavy-confidence coverage
npm run test:heavy

# Refresh heavy-lane screenshots when intentional UI changes land
npm run test:e2e:update-snapshots
```

- **PR lane** runs on every pull request through `.github/workflows/pr-lane.yml`
- **Heavy confidence lane** runs on pull requests, a weekly schedule, and manual dispatch in `.github/workflows/heavy-confidence-lane.yml`. GitHub turns it off after 60 days without repository activity. Turn it back on from the repository's **Actions** tab.
- The **game compatibility suite** checks that a yearly repo still works with the shell. It has two parts:
  - `src/core/testing/game-compatibility/`: shared tests that yearly repos should not edit
  - `src/game-template/testing/`: the yearly repo's setup and its own tests
- See [docs/GAME_COMPATIBILITY_SUITE.md](docs/GAME_COMPATIBILITY_SUITE.md) for what yearly repos should change

### Receiving Updates from maneuver-core

Add `maneuver-core` as a remote once:

```bash
git remote add upstream https://github.com/ShinyShips/maneuver-core.git
```

Then pull in its fixes and improvements whenever you want them:

```bash
git fetch upstream
git merge upstream/main
```

If you created your repo with GitHub's template button instead of a fork, add `--allow-unrelated-histories` to the first merge. Forks keep the shared history, so they're easier to update.

When you resolve conflicts, keep your version of files in `src/game-template/` and usually take the upstream version of files in `src/core/`.

### Environment Setup

If you need API-backed validation or event data, copy `.env.example` to `.env` and add your keys:

```env
VITE_TBA_API_KEY=your_tba_api_key_here
VITE_NEXUS_API_KEY=your_nexus_api_key_here
MATCH13_API_KEY=your_match13_api_key_here
```

`MATCH13_API_KEY` is optional and adds xP and OPR to the Match Strategy page. Set it on your Netlify site too. Never put `VITE_` in front of it, because that would publish the key in the browser's code.

## Testing model

`npm run test:pr` and `npm run test:heavy` run several smaller commands. You can also run those on their own:

```bash
npm run lint
npm run typecheck
npm run test:unit
npm run test:e2e:pr
npm run test:e2e:heavy
```

### Game compatibility suite ownership

The compatibility suite is in three places:

| Part | Path | Who edits it |
| --- | --- | --- |
| Shared tests | `src\core\testing\game-compatibility\` | `maneuver-core` |
| Setup for the shared tests | `src\game-template\testing\compatibilityManifest.tsx` | yearly repo |
| Season-specific tests | `src\game-template\testing\editable-yearly\` | yearly repo |

## Customizing the starter game layer

The starter game implementation is intentionally schema-driven so a new yearly repo can change one place first and derive the rest.

Start in:

- `src\game-template\game-schema.ts`
- `src\game-template\scoring.ts`
- `src\game-template\analysis.ts`
- `src\game-template\transformation.ts`
- `src\game-template\components\`
- `src\game-template\testing\`

You don't have to keep this file layout. The shell only requires the interfaces exported from `src\types\game-interfaces.ts`.

## Documentation map

| Topic | Link |
| --- | --- |
| Documentation index | [docs/README.md](docs/README.md) |
| Framework contract | [docs/FRAMEWORK_DESIGN.md](docs/FRAMEWORK_DESIGN.md) |
| Architecture strategy | [docs/ARCHITECTURE_STRATEGY.md](docs/ARCHITECTURE_STRATEGY.md) |
| Game compatibility suite | [docs/GAME_COMPATIBILITY_SUITE.md](docs/GAME_COMPATIBILITY_SUITE.md) |
| Remote sync setup and operations | [docs/remote-sync/README.md](docs/remote-sync/README.md) |
