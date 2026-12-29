import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { pickListStats } from '@/core/lib/pickListStats';
import { pickListConfig } from '@/game-template/pick-list-config';
import { strategyConfig } from '@/game-template/strategy-config';
import { renderGameCompatibilityShell } from '@/core/testing/game-compatibility/renderGameCompatibilityShell';
import {
  gameCompatibilityBindings,
  gameCompatibilityContractFixture,
  gameCompatibilitySelectors,
} from '@/game-template/testing/compatibilityManifest';

describe('locked core contract layer', () => {
  it('defines the required yearly bindings for the framework shell', () => {
    expect(gameCompatibilityBindings.config.year).toBeGreaterThan(0);
    expect(gameCompatibilityBindings.config.gameName).not.toHaveLength(0);
    expect(
      gameCompatibilityBindings.scoring.calculateTotalPoints(
        gameCompatibilityContractFixture.entry,
      ),
    ).toBeGreaterThan(0);
    expect(
      gameCompatibilityBindings.analysis.calculateBasicStats([
        gameCompatibilityContractFixture.entry,
      ]),
    ).toMatchObject({
      teamNumber: gameCompatibilityContractFixture.entry.teamNumber,
      matchCount: 1,
    });
    expect(
      gameCompatibilityBindings.validation.getDataCategories(),
    ).toContain('endgame');
    expect(
      gameCompatibilityBindings.validation.getDefaultConfig(),
    ).toHaveProperty('thresholds');
    expect(
      gameCompatibilityBindings.transformation.transformActionsToCounters(
        gameCompatibilityContractFixture.matchData,
      ),
    ).toEqual(gameCompatibilityContractFixture.entry.gameData);
  });

  it('names real stats and roles for Pick Lists', () => {
    const numbers = strategyConfig.columns.filter(({ numeric }) => numeric).map(({ key }) => key);
    expect(pickListConfig.stats).not.toHaveLength(0);
    expect(numbers).toEqual(expect.arrayContaining(pickListConfig.stats));
    expect(pickListStats.map(({ key }) => key)).toEqual(pickListConfig.stats);

    const roles = pickListConfig.roles.map(({ key }) => key);
    expect(new Set(roles).size).toBe(roles.length);
    for (const { first } of pickListConfig.roles) expect(['defense', ...numbers]).toContain(first);
  });

  it('boots the framework shell with the yearly compatibility manifest', async () => {
    await renderGameCompatibilityShell();

    expect(await screen.findByText('Version')).toBeVisible();
  });

  it('renders a minimal compatibility path through the framework shell', async () => {
    const pitScouting = await renderGameCompatibilityShell({
      initialEntries: ['/pit-scouting'],
    });

    expect(
      await screen.findByTestId(gameCompatibilitySelectors.pitScoutingQuestions),
    ).toBeVisible();

    pitScouting.unmount();

    await renderGameCompatibilityShell({
      initialEntries: ['/endgame'],
    });

    expect(
      await screen.findByTestId(gameCompatibilitySelectors.statusToggles),
    ).toBeVisible();
  });
});
