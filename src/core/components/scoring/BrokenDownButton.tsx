import { useEffect } from 'react';
import { Button } from '@/core/components/ui/button';
import { TriangleAlert } from 'lucide-react';

interface BrokenDownButtonProps {
  isDown: boolean;
  onToggle: () => void;
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** Press when the robot can't drive, and again if it starts driving. The X key does the same. */
export function BrokenDownButton({ isDown, onToggle }: BrokenDownButtonProps) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'x' || event.repeat || isTyping(event.target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      onToggle();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onToggle]);

  return (
    <div className="space-y-1">
      <Button
        variant={isDown ? 'destructive' : 'outline'}
        aria-pressed={isDown}
        onClick={onToggle}
        className="w-full h-12"
      >
        <TriangleAlert />
        {isDown ? 'Robot is driving again' : 'Broken Down'}
      </Button>
      <p className="text-xs text-muted-foreground text-center" role="status">
        {isDown ? 'Marked as broken down.' : "Press if the robot can't drive."}
      </p>
    </div>
  );
}
