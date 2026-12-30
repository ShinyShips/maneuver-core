import { Button } from '@/core/components/ui/button';
import type { ReactNode } from 'react';

interface FooterButtonProps {
  title: string;
  /** What the button is about right now, such as "2007 to 3". */
  detail?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

/** One of the few buttons that are always at the bottom of the Pick Lists page. */
export function FooterButton({ title, detail, icon, disabled, onClick }: FooterButtonProps) {
  return (
    <Button
      variant="secondary"
      className="h-12 min-w-0 flex-col gap-0 rounded-lg py-0 leading-tight"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="flex items-center gap-2 text-base leading-tight font-bold">
        {icon}
        {title}
      </span>
      {detail && <span className="max-w-full truncate text-[13px] leading-tight">{detail}</span>}
    </Button>
  );
}
