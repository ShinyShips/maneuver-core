import { useId, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { ChevronDown, type LucideIcon } from 'lucide-react';
import { Card, CardDescription, CardHeader } from '@/core/components/ui/card';

export type OpenOperatorCard = Ref<() => void>;

export function OperatorCard({
  openRef,
  icon: Icon,
  title,
  description,
  initiallyExpanded = false,
  children,
}: {
  openRef?: OpenOperatorCard;
  icon: LucideIcon;
  title: string;
  description: string;
  initiallyExpanded?: boolean;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(
    openRef,
    () => () => {
      setExpanded(true);
      trigger.current?.focus({ preventScroll: true });
      trigger.current?.scrollIntoView?.({ block: 'start' });
    },
    []
  );

  return (
    <Card className="rounded-md gap-0! py-0!">
      <CardHeader className="gap-0">
        <button
          ref={trigger}
          type="button"
          className="flex scroll-mt-4 items-center gap-3 py-3 text-left font-semibold md:py-4 md:text-xl"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(value => !value)}
        >
          <Icon className="size-5 shrink-0" />
          {title}
          <ChevronDown className={`ml-auto size-4 shrink-0 ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </CardHeader>
      <div id={id} className={`${expanded ? 'flex' : 'hidden'} flex-col gap-4 pb-4`}>
        <CardDescription className="px-4 md:px-6">{description}</CardDescription>
        {children}
      </div>
    </Card>
  );
}
