import { cn } from "@/core/lib/utils";
import { Button } from "@/core/components/ui/button";
import { Card, CardContent } from "@/core/components/ui/card";
import { DataAttribution } from "@/core/components/DataAttribution";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/core/components/ui/alert-dialog";
import { useState, useEffect } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { analytics } from '@/core/lib/analytics';
import { haptics } from '@/core/lib/haptics';

/**
 * HomePage Props
 * Game implementations can provide their own logo, version, and demo data handlers
 */
interface HomePageProps {
  logo?: string;
  appName?: string;
  version?: string;
  onLoadDemoData?: () => Promise<void>;
  onLoadDemoSchedule?: () => Promise<void>;
  onClearData?: () => Promise<void>;
  checkExistingData?: () => Promise<boolean>;
  demoDataDescription?: string;
}

type DemoAction = 'data' | 'schedule' | 'clear';

const CONFIRMATIONS: Record<DemoAction, { title: string; description: string; button: string }> = {
  data: {
    title: "Load demo data?",
    description:
      "This adds a made-up event with 30 teams and 75 scouted matches. It replaces the match schedule on this device and selects the demo event. Your own scouting stays, and Remote Sync never sends the demo data.",
    button: "Load Demo Data",
  },
  schedule: {
    title: "Load the demo schedule?",
    description:
      "This adds the matches of a made-up event, so that you can practice scouting them. It replaces the match schedule on this device and selects the demo event. Matches you scout there are saved like any others, and Remote Sync sends them.",
    button: "Load Demo Schedule",
  },
  clear: {
    title: "Clear demo data?",
    description:
      "This removes the demo event from this device with everything in it, including matches you scouted there yourself. Everything else stays.",
    button: "Clear Demo Data",
  },
};

const HomePage = ({
  logo,
  appName = "Maneuver",
  version = "1.0.0",
  onLoadDemoData,
  onLoadDemoSchedule,
  onClearData,
  checkExistingData,
  demoDataDescription = "Load sample scouting data to explore the app's features",
}: HomePageProps = {}) => {
  const [running, setRunning] = useState<DemoAction | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [action, setAction] = useState<DemoAction>("data");
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const checkData = async () => {
      if (checkExistingData) {
        try {
          const hasData = await checkExistingData();
          setIsLoaded(hasData);
        } catch (error) {
          console.error("Error checking existing data:", error);
        }
      }
    };

    checkData();

    const handleDataChanged = () => {
      void checkData();
    };

    window.addEventListener('dataChanged', handleDataChanged);
    window.addEventListener('allDataCleared', handleDataChanged);

    return () => {
      window.removeEventListener('dataChanged', handleDataChanged);
      window.removeEventListener('allDataCleared', handleDataChanged);
    };
  }, [checkExistingData]);

  const ask = (next: DemoAction) => {
    setAction(next);
    setIsAsking(true);
  };

  const run = async () => {
    const work = { data: onLoadDemoData, schedule: onLoadDemoSchedule, clear: onClearData }[action];
    if (!work) return;

    haptics.medium();
    setRunning(action);
    try {
      await work();
      setIsLoaded(action !== "clear");
      haptics.success();
      analytics.trackEvent(
        { data: "demo_data_loaded", schedule: "demo_schedule_loaded", clear: "demo_data_cleared" }[action]
      );
    } catch (error) {
      haptics.error();
      console.error("HomePage - Demo data failed:", error);
      toast.error(`The demo data couldn't be ${action === "clear" ? "cleared" : "loaded"}`);
    } finally {
      setRunning(null);
    }
  };

  const confirmation = CONFIRMATIONS[action];

  return (
    <main className="relative w-full pb-(--bottom-nav-height)">
      <div
        className={cn(
          "flex w-full flex-col items-center justify-center gap-6 px-4 py-6 short:flex-row",
          "min-h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height,0px))] 2xl:min-h-[calc(100dvh-var(--header-height)-1rem)]",
          "bg-size-[40px_40px]",
          "bg-[linear-gradient(to_right,#e4e4e7_1px,transparent_1px),linear-gradient(to_bottom,#e4e4e7_1px,transparent_1px)]",
          "dark:bg-[linear-gradient(to_right,#262626_1px,transparent_1px),linear-gradient(to_bottom,#262626_1px,transparent_1px)]"
        )}
      >
        <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-6 sm:flex-none short:flex-1">
          {logo ? (
            <img
              src={logo}
              width="600"
              height="240"
              alt={`${appName} Logo`}
              className="max-h-[30dvh] w-auto max-w-[75vw] object-contain dark:invert short:max-w-full"
            />
          ) : (
            <div className="text-4xl font-bold">{appName}</div>
          )}
          <div className="text-center space-y-2">
            <p>
              <strong>Version</strong>: {version}
            </p>
            <DataAttribution sources={['tba', 'nexus']} variant="compact" />
          </div>
        </div>

        {/* Demo Data Section - Only show if handlers provided */}
        {(onLoadDemoData || onLoadDemoSchedule || onClearData) && (
          <Card className="relative z-10 w-full max-w-md short:flex-1">
            <CardContent className="px-6">
              <div className="text-center space-y-4">
                <h2 className="text-lg font-semibold">Demo Data</h2>
                <p className="text-sm text-muted-foreground">
                  {demoDataDescription}
                </p>

                {!isLoaded ? (
                  <div className="space-y-2">
                    {onLoadDemoData && (
                      <Button onClick={() => ask("data")} disabled={!!running} className="h-11 w-full">
                        {running === "data" ? "Loading..." : "Load Demo Data"}
                      </Button>
                    )}
                    {onLoadDemoSchedule && (
                      <Button
                        onClick={() => ask("schedule")}
                        disabled={!!running}
                        variant="outline"
                        className="h-11 w-full"
                      >
                        {running === "schedule" ? "Loading..." : "Load Demo Schedule Only"}
                      </Button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <p
                      role="status"
                      className="flex items-center justify-center gap-2 text-sm text-green-700 dark:text-green-500"
                    >
                      <Check aria-hidden className="size-4" />
                      The demo event is on this device
                    </p>
                    {onClearData && (
                      <Button
                        onClick={() => ask("clear")}
                        disabled={!!running}
                        variant="outline"
                        className="h-11 w-full"
                      >
                        {running === "clear" ? "Clearing..." : "Clear Demo Data"}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
      <AlertDialog open={isAsking} onOpenChange={setIsAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmation.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmation.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11">Cancel</AlertDialogCancel>
            <AlertDialogAction className="h-11" onClick={() => void run()}>
              {confirmation.button}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white mask-[radial-gradient(ellipse_at_center,transparent_70%,black)] dark:bg-black"></div>
    </main>
  );
};

export default HomePage;
