import { Button } from '@/core/components/ui/button';
import { useAutoPlayback, type AutoPlayback } from '@/core/lib/autoPlayback';
import { Pause, Play } from 'lucide-react';

interface PlaybackControlsProps {
  playback: AutoPlayback;
  /** The longest picked path, in field lengths. Zero if no autos are picked. */
  length: number;
}

/** Runs every picked auto together. The slider goes to any moment, or back to the start. */
export function PlaybackControls({ playback, length }: PlaybackControlsProps) {
  const { progress, isPlaying } = useAutoPlayback(playback);
  const Icon = isPlaying ? Pause : Play;

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <Button
        variant="secondary"
        className="h-10 px-3"
        disabled={length === 0}
        aria-label={isPlaying ? 'Pause autos' : 'Play autos'}
        onClick={() => (isPlaying ? playback.pause() : playback.play(length))}
      >
        <Icon /> <span className="max-md:hidden">{isPlaying ? 'Pause' : 'Play'}</span>
      </Button>
      {length > 0 ? (
        <input
          type="range"
          aria-label="Moment in the autos"
          min={0}
          max={1}
          step={0.005}
          value={progress}
          onChange={event => playback.seek(Number(event.target.value))}
          className="h-10 w-full max-w-72 min-w-0 cursor-pointer accent-primary"
        />
      ) : (
        <span className="truncate text-sm text-muted-foreground short:max-[800px]:hidden">
          Tap a team to pick its auto
        </span>
      )}
    </div>
  );
}
