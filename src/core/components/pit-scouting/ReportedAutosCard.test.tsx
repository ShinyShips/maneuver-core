import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Toaster } from '@/core/components/ui/sonner';
import { readReportedAutos } from '@/core/field-map/reportedAutos';
import { ReportedAutosCard } from './ReportedAutosCard';

const start = { id: 's', type: 'start', position: { x: 0.4, y: 0.3 }, timestamp: 1 };
const auto = { id: 'a', name: 'Two piece', actions: [start], updatedAt: 1 };

it('brings a deleted auto back without undoing other answers', async () => {
  let gameData: Record<string, unknown> = {};
  let answer: () => void;
  const Form = () => {
    const [data, setData] = useState<Record<string, unknown>>({ reportedAutos: { a: auto } });
    gameData = data;
    answer = () => setData(current => ({ ...current, canClimb: true }));
    return (
      <>
        <ReportedAutosCard gameData={data} onGameDataChange={setData} />
        <button onClick={() => answer()}>Answer</button>
        <Toaster />
      </>
    );
  };
  render(<Form />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete Two piece' }));
  expect(screen.queryByText('Two piece')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Answer' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(screen.getByText('Two piece')).toBeTruthy();
  expect(gameData.canClimb).toBe(true);
  expect(readReportedAutos(gameData).a).not.toHaveProperty('deleted');
});
