import { useLocation } from "react-router-dom";
import { Button } from "@/core/components/ui/button"
import { Separator } from "@/core/components/ui/separator"
import { SidebarTrigger } from "@/core/components/ui/sidebar"
import { PageHelpTooltip } from "@/core/components/PageHelpTooltip";
import { useState, useEffect, useRef } from "react";

export function SiteHeader() {
  const location = useLocation();
  
  const [isHeaderVisible, setIsHeaderVisible] = useState(true);
  const headerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const container = headerRef.current?.parentElement;
    if (!container) return;

    let lastScrollY = container.scrollTop;
    setIsHeaderVisible(true);

    const handleScroll = () => {
      const currentScrollY = container.scrollTop;
      if (currentScrollY <= 50 || lastScrollY - currentScrollY > 10) {
        setIsHeaderVisible(true);
      } else if (currentScrollY > 100 && currentScrollY > lastScrollY) {
        setIsHeaderVisible(false);
      }
      lastScrollY = currentScrollY;
    };

    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, [location.pathname]);

  return (
    <header
      ref={headerRef}
      className={`sticky top-0 z-30 flex h-(--header-height) shrink-0 items-center gap-2 border-b bg-popover/95 py-2 backdrop-blur-sm transition-transform duration-300 ease-out ${
        isHeaderVisible ? '' : 'max-2xl:-translate-y-full'
      }`}
    >
      <div className="flex w-full items-center gap-1 px-4 lg:gap-2 lg:px-6">
        <SidebarTrigger className="-ml-1" size={"lg"} />
        <Separator
          orientation="vertical"
          className="mx-2 data-[orientation=vertical]:h-12"
        />
        <div className="ml-auto flex items-center gap-2">
          <div className="flex items-center justify-center">
            <PageHelpTooltip />
          </div>
          <Button variant="ghost" className="hidden sm:flex w-auto h-auto px-6">
            <a
              href="https://github.com/ShinyShips/Maneuver"
              rel="noopener noreferrer"
              target="_blank"
              className="dark:text-foreground"
            >
              GitHub
            </a>
          </Button>
        </div>
      </div>
    </header>
  )
}
