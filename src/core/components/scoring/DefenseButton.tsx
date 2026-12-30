import { Button } from '@/core/components/ui/button';
import { Shield } from 'lucide-react';

interface DefenseButtonProps {
  /** How often the robot has defended in this match. */
  count: number;
  isDisabled: boolean;
  onPress: () => void;
}

/** Press each time the robot defends an opponent. The Q key does the same. */
export function DefenseButton({ count, isDisabled, onPress }: DefenseButtonProps) {
  return (
    <div className="space-y-1">
      <Button variant="outline" disabled={isDisabled} onClick={onPress} className="h-12 w-full">
        <Shield />
        Defense{count > 0 && ` (${count})`}
      </Button>
      <p className="text-center text-xs text-muted-foreground">
        Press each time it defends an opponent.
      </p>
    </div>
  );
}
