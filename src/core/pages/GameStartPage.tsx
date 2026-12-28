import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { AlertTriangle, PanelLeft } from "lucide-react";
import { ALLIANCE_STYLES } from "@/core/components/GameStartComponents/allianceStyles";
import { EventNameSelector } from "@/core/components/GameStartComponents/EventNameSelector";
import GameStartSelectTeam from "@/core/components/GameStartComponents/GameStartSelectTeam";
import { MatchNumberPicker } from "@/core/components/GameStartComponents/MatchNumberPicker";
import {
  PredictionPicker,
  type PredictedWinner,
} from "@/core/components/GameStartComponents/PredictionPicker";
import { RescoutCard } from "@/core/components/GameStartComponents/RescoutCard";
import {
  CORE_SCOUT_OPTION_KEYS,
  ScoutOptionsSheet,
} from "@/core/components/GameStartComponents/ScoutOptionsSheet";
import { Button } from "@/core/components/ui/button";
import { useSidebar } from "@/core/components/ui/sidebar";
import { useGame } from "@/core/contexts/GameContext";
import { useScout } from "@/core/contexts/ScoutContext";
import { useGameStartTeam } from "@/core/hooks/useGameStartTeam";
import { useWorkflowNavigation } from "@/core/hooks/useWorkflowNavigation";
import { buildMatchKey, isMatchNumber, isMatchType, matchLabel, type MatchType } from "@/core/lib/matchKeys";
import { loadSchedule } from "@/core/lib/matchScheduleStorage";
import {
  createMatchPrediction,
  getPredictionForMatch,
  withdrawMatchPrediction,
} from "@/core/lib/scoutGamificationUtils";
import type { RescoutState } from "@/core/lib/scoutingFlow";
import { clearScoutingLocalStorage, cn, convertTeamRole } from "@/core/lib/utils";
import type { ScoutOptionsState } from "@/types";

const SCOUT_OPTIONS_STORAGE_KEY = "scoutOptions";

const DEFAULT_SCOUT_OPTIONS: ScoutOptionsState = {
  [CORE_SCOUT_OPTION_KEYS.placeholderOptionA]: false,
  [CORE_SCOUT_OPTION_KEYS.placeholderOptionB]: false,
};

const MATCH_NUMBER_KEY = "currentMatchNumber";
const MATCH_TYPE_KEY = "currentMatchType";

/** Takes the scout to what is still missing, such as the team number. */
const focusOn = (id: string) => document.getElementById(id)?.focus();

/** Starts over for each visit, such as the next team of an alliance that is scouted again. */
const GameStartPage = () => {
  const location = useLocation();
  return <GameStartForm key={location.key} />;
};

const GameStartForm = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const states = location.state;
  const { ui } = useGame();
  const { getNextRoute, isConfigValid } = useWorkflowNavigation();
  const { currentScout } = useScout();
  const { isMobile, setOpen: setSidebarOpen, setOpenMobile } = useSidebar();
  const [isEventListOpen, setIsEventListOpen] = useState(false);

  const rescout: RescoutState | undefined = states?.rescout?.isRescout ? states.rescout : undefined;
  const isRescoutMode = rescout !== undefined;

  const role = localStorage.getItem("playerStation") ?? "";

  const [matchType, setMatchType] = useState<MatchType>(() => {
    const saved = rescout?.matchType || states?.inputs?.matchType || localStorage.getItem(MATCH_TYPE_KEY);
    return isMatchType(saved) ? saved : "qm";
  });
  // One number for each type, so that a look at Semi doesn't lose the scout's place in Qual.
  const [matchNumbers, setMatchNumbers] = useState<Record<MatchType, string>>(() => ({
    qm: "1",
    sf: "1",
    f: "1",
    [matchType]: String(
      rescout?.matchNumber || states?.inputs?.matchNumber || localStorage.getItem(MATCH_NUMBER_KEY) || "1"
    ),
  }));
  const matchNumber = matchNumbers[matchType];
  const [eventKey, setEventKeyOnly] = useState<string>(
    rescout?.eventKey || states?.inputs?.eventKey || localStorage.getItem("eventKey") || ""
  );
  const [wantsPractice, setWantsPractice] = useState<boolean>(
    !!(states?.isPractice || states?.inputs?.isPractice)
  );
  // Made-up teams are only for before there is a schedule.
  const isPractice = wantsPractice && !isRescoutMode && loadSchedule(eventKey).length === 0;
  const setEventKey = useCallback((nextEventKey: string) => {
    setEventKeyOnly(nextEventKey);
    setWantsPractice(false);
  }, []);
  const isValidMatch = isMatchNumber(matchNumber);
  const matchKey = isValidMatch ? buildMatchKey(matchType, matchNumber) : "";
  const canPredict = isValidMatch && !isRescoutMode && !isPractice;
  const selection = useGameStartTeam({
    eventKey,
    matchType,
    matchNumber,
    isPractice,
    role,
    scoutName: currentScout ?? "",
    initial: { alliance: states?.inputs?.alliance, team: states?.inputs?.selectTeam },
  });
  const alliance = rescout?.alliance ?? selection.alliance;
  const selectTeam = rescout?.teams[rescout.currentTeamIndex] ?? selection.team;
  const [predictedWinner, setPredictedWinner] = useState<PredictedWinner>("none");
  const [scoutOptions, setScoutOptions] = useState<ScoutOptionsState>(() => {
    const stored = localStorage.getItem(SCOUT_OPTIONS_STORAGE_KEY);
    if (!stored) return DEFAULT_SCOUT_OPTIONS;

    try {
      const parsed = JSON.parse(stored) as ScoutOptionsState;
      return {
        ...DEFAULT_SCOUT_OPTIONS,
        ...parsed,
      };
    } catch {
      return DEFAULT_SCOUT_OPTIONS;
    }
  });

  // The scout's own place in the event. Scouting an old match again or practicing doesn't move it.
  useEffect(() => {
    if (isRescoutMode || isPractice) return;
    if (matchNumber) localStorage.setItem(MATCH_NUMBER_KEY, matchNumber);
    localStorage.setItem(MATCH_TYPE_KEY, matchType);
  }, [matchNumber, matchType, isRescoutMode, isPractice]);

  // Show what this scout predicted for this very match
  useEffect(() => {
    let isCurrent = true;
    const show = (winner: PredictedWinner) => {
      if (isCurrent) setPredictedWinner(winner);
    };
    if (currentScout && eventKey && matchKey) {
      getPredictionForMatch(currentScout, eventKey, matchKey)
        .then(prediction => show(prediction?.predictedWinner ?? "none"))
        .catch(error => {
          console.error("Error loading existing prediction:", error);
          show("none");
        });
    } else {
      show("none");
    }
    return () => {
      isCurrent = false;
    };
  }, [matchKey, eventKey, currentScout]);

  useEffect(() => {
    localStorage.setItem(SCOUT_OPTIONS_STORAGE_KEY, JSON.stringify(scoutOptions));
  }, [scoutOptions]);

  // Function to handle prediction changes and save them immediately
  const handlePredictionChange = async (newPrediction: PredictedWinner) => {
    setPredictedWinner(newPrediction);
    if (!currentScout || !eventKey || !canPredict) return;

    try {
      if (newPrediction === "none") {
        await withdrawMatchPrediction(currentScout, eventKey, matchKey);
      } else {
        await createMatchPrediction(currentScout, eventKey, matchKey, newPrediction);
        toast.success(`Prediction updated: ${newPrediction} alliance to win`);
      }
    } catch (error) {
      console.error("Error saving prediction:", error);
      toast.error("Failed to save prediction");
    }
  };

  const handleScoutOptionChange = (key: string, value: boolean) => {
    setScoutOptions((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const openScoutSelector = () => {
    if (isMobile) {
      setOpenMobile(true);
      return;
    }
    setSidebarOpen(true);
    requestAnimationFrame(() => document.getElementById("scout-selector")?.click());
  };

  /** The first thing still missing, and how to fill it in. */
  const findMissing = () => {
    if (!currentScout) return { label: "Select scout", fix: openScoutSelector };
    if (!eventKey) return { label: "Select event", fix: () => setIsEventListOpen(true) };
    if (!isValidMatch) return { label: "Enter a match number", fix: () => focusOn("match-number") };
    if (!alliance && selection.isTyping) {
      return { label: "Choose an alliance", fix: () => focusOn("alliance-blue") };
    }
    if (!alliance || !selectTeam) {
      return selection.isTyping
        ? { label: "Enter a team", fix: () => focusOn("team-number") }
        : { label: "Pick a team", fix: () => focusOn("team-blue-1") };
    }
    return null;
  };
  const missing = findMissing();

  const handleStartScouting = async () => {
    if (missing) {
      missing.fix();
      return;
    }
    if (!isConfigValid) {
      toast.error("Workflow configuration error: At least one scouting page must be enabled");
      return;
    }

    // Save prediction if one was made before the scout or event was chosen
    if (predictedWinner !== "none" && currentScout && eventKey && canPredict) {
      try {
        await createMatchPrediction(currentScout, eventKey, matchKey, predictedWinner);
      } catch (error) {
        console.error("Error saving prediction:", error);
        toast.error("Failed to save prediction");
      }
    }

    // Save inputs to localStorage (similar to ProceedBackButton logic)
    if (!isRescoutMode && !isPractice) {
      localStorage.setItem("matchNumber", matchNumber);
      localStorage.setItem("selectTeam", selectTeam);
      localStorage.setItem("alliance", alliance ?? "");
    }
    localStorage.setItem(SCOUT_OPTIONS_STORAGE_KEY, JSON.stringify(scoutOptions));

    // Nothing from a match that was left unfinished may carry into this one.
    clearScoutingLocalStorage();

    const nextRoute = getNextRoute('gameStart') || '/auto-scoring';
    navigate(nextRoute, {
      state: {
        inputs: {
          matchNumber,
          matchType,
          alliance,
          scoutName: currentScout,
          selectTeam,
          eventKey,
          scoutOptions,
          ...(isPractice && { isPractice }),
        },
        ...(rescout && { rescout }),
      },
    });
  };

  const handleGoBack = () => {
    navigate(isRescoutMode ? "/match-validation" : "/");
  };

  const warning = () => {
    if (isPractice) return "Practice with made-up teams. Nothing is saved.";
    const scoutedBy = selection.alreadyScouted?.scoutName;
    if (isRescoutMode || !selection.alreadyScouted) return "";
    return scoutedBy === currentScout || !scoutedBy
      ? "Already scouted. Submitting again replaces it."
      : `Already scouted by ${scoutedBy}. Submitting again replaces it.`;
  };
  const warningText = warning();
  const isRoleSet = /^(red|blue)-\d$/.test(role);
  const summary = [
    isPractice && "Practice",
    matchLabel(matchType, matchNumber || "–"),
    alliance && selectTeam &&
      `${ALLIANCE_STYLES[alliance].name} ${(!isRescoutMode && selection.position) || ""}`.trim(),
  ].filter(Boolean).join(" · ");
  const scoutAndRole = (
    <span className="min-w-0 truncate">
      <strong>{currentScout || "Select scout"}</strong>
      {currentScout && (
        <>
          {" · "}
          <span className={cn(isRoleSet && ["font-semibold", ALLIANCE_STYLES[role.startsWith("red") ? "red" : "blue"].text])}>
            {role ? convertTeamRole(role) : "No role"}
          </span>
        </>
      )}
    </span>
  );

  return (
    <div className="flex h-[calc(100dvh-var(--header-height)-var(--bottom-nav-height,0px))] w-full flex-col 2xl:h-[calc(100dvh-var(--header-height)-1rem)]">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2.5 sm:py-4 short:py-1.5">
        <div
          className={cn(
            "mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-3.5 short:gap-2 short:sm:max-w-none",
            // A sideways phone has no height to spare: settings on the left, teams on the right.
            !isRescoutMode && "short:sm:grid-cols-2 short:sm:grid-rows-[auto_auto_auto_1fr] short:sm:gap-x-4"
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-2xl! font-bold">Game Start</h1>
            <ScoutOptionsSheet
              options={scoutOptions}
              onOptionChange={handleScoutOptionChange}
              customContent={ui.ScoutOptionsContent}
            />
          </div>

          {rescout ? (
            <RescoutCard rescout={rescout} />
          ) : (
            <>
              <section aria-label="Scout, role and event" className="grid grid-cols-2 gap-2">
                {isMobile || !currentScout ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={openScoutSelector}
                    aria-label={
                      currentScout
                        ? `Scouting as ${currentScout}, ${role ? convertTeamRole(role) : "no role"}. Change it in the sidebar`
                        : "Select scout in the sidebar"
                    }
                    className={cn(
                      "h-11 min-w-0 justify-start px-3 font-normal",
                      !currentScout &&
                        "border-amber-500 text-amber-700 dark:border-amber-500 dark:text-amber-400"
                    )}
                  >
                    {!currentScout && <AlertTriangle />}
                    {scoutAndRole}
                    <PanelLeft className="ml-auto opacity-60" />
                  </Button>
                ) : (
                  // The sidebar is right there.
                  <p className="flex h-11 min-w-0 items-center text-sm">{scoutAndRole}</p>
                )}
                <EventNameSelector
                  currentEventKey={eventKey}
                  onEventKeyChange={setEventKey}
                  isRequired
                  className="h-11 min-w-0"
                  open={isEventListOpen}
                  onOpenChange={setIsEventListOpen}
                />
              </section>

              <MatchNumberPicker
                matchType={matchType}
                onMatchTypeChange={setMatchType}
                matchNumber={matchNumber}
                onMatchNumberChange={number =>
                  setMatchNumbers(previous => ({ ...previous, [matchType]: number }))
                }
                hasSchedule={selection.lastMatch > 0}
              />

              <GameStartSelectTeam
                selection={selection}
                eventKey={eventKey}
                matchType={matchType}
                matchNumber={matchNumber}
                isPractice={isPractice}
                onPracticeChange={setWantsPractice}
                className="short:sm:col-start-2 short:sm:row-span-4 short:sm:row-start-1"
              />

              <PredictionPicker
                value={predictedWinner}
                onChange={handlePredictionChange}
                disabled={!canPredict}
              />
            </>
          )}
        </div>
      </div>

      <footer className="shrink-0 border-t bg-card px-4 py-2">
        <div className="mx-auto flex max-w-2xl flex-col gap-x-4 gap-y-2 sm:flex-row sm:items-center short:sm:max-w-none">
          <div className="min-w-0 flex-1">
            <p role="status" className="flex items-center gap-2 text-sm text-amber-700 empty:hidden dark:text-amber-400">
              {warningText && <AlertTriangle aria-hidden className="size-4 shrink-0" />}
              {warningText}
            </p>
            <p aria-live="polite" className="flex items-baseline gap-2.5 whitespace-nowrap">
              <strong
                className={cn(
                  "text-xl leading-6 tabular-nums",
                  alliance && selectTeam ? ALLIANCE_STYLES[alliance].text : "text-muted-foreground"
                )}
              >
                {selectTeam || "–"}
              </strong>
              <span className="text-sm text-muted-foreground">{summary}</span>
            </p>
          </div>
          <div className="grid grid-cols-[1fr_2fr] gap-4 sm:w-90">
            <Button variant="outline" onClick={handleGoBack} className="h-12 text-lg">
              Back
            </Button>
            <Button
              variant={missing ? "secondary" : "default"}
              onClick={handleStartScouting}
              className="h-12 text-lg font-semibold"
            >
              {missing?.label ?? "Start Scouting"}
            </Button>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default GameStartPage;
