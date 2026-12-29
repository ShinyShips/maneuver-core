import { Button } from '@/core/components/ui/button';
import type { TurnMessage } from '@/core/lib/allianceBoard';
import { cn } from '@/core/lib/utils';

interface TurnBarProps {
  turn: TurnMessage;
  onPick: (team: number) => void;
  onCancel: () => void;
  /** Leave this out once there is a third round. */
  onThirdRound?: () => void;
}

/** Whose turn it is. It turns amber, and names a team to pick, on the user's own. */
export function TurnBar({ turn, onPick, onCancel, onThirdRound }: TurnBarProps) {
  const { title, detail, tone, call } = turn;
  const outlined = 'h-11 border border-current text-base font-bold hover:bg-transparent';
  return (
    <div
      className={cn(
        'flex shrink-0 flex-wrap items-center gap-2 rounded-2xl p-2',
        tone === 'yours' ? 'bg-amber-400 text-zinc-900' : 'bg-primary text-primary-foreground'
      )}
    >
      <div aria-live="polite" className="min-w-0 flex-1 basis-52 pl-2">
        <p className="text-xl leading-tight font-bold @3xl:text-2xl @3xl:leading-tight">{title}</p>
        <p className="text-[15px] leading-tight @3xl:text-base @3xl:leading-tight">{detail}</p>
      </div>
      {call !== null && (
        <Button
          className="h-11 grow bg-zinc-900 px-9 text-lg font-bold text-amber-400 hover:bg-zinc-800 @3xl:grow-0"
          onClick={() => onPick(call)}
        >
          Pick {call}
        </Button>
      )}
      {tone === 'filling' && (
        <Button variant="ghost" className={outlined} onClick={onCancel}>
          Cancel
        </Button>
      )}
      {tone === 'done' && onThirdRound && (
        <Button variant="ghost" className={outlined} onClick={onThirdRound}>
          Third round
        </Button>
      )}
    </div>
  );
}
