import { clearSchedule, isSameEvent, loadSchedule } from '@/core/lib/matchScheduleStorage';
import { useCallback } from "react";
import { toast } from "sonner";
import { clearAllScoutingData, db, pitDB } from "@/core/db/database";
import { clearGamificationData as clearGameData } from "@/game-template/gamification";
import { gamificationDB as gameDB } from "@/game-template/gamification";
import { clearAllPitScoutingData } from "@/core/lib/pitScoutingUtils";
import { clearApiData } from "@/core/lib/apiData";
import { clearMatchPlan } from "@/core/lib/matchPlan";
import { clearStatSources } from "@/core/lib/statSourceData";
import { clearEventStrategySnapshots } from "@/core/lib/strategySnapshotCache";
import {
  clearAllTBACache,
  clearAllValidationResults,
  clearEventCache,
  clearEventValidationResults,
} from "@/core/lib/tbaCache";
import { canonicalDocumentQueue } from "@/core/sync/canonicalDocumentQueue";
import { loadRemoteSyncConnection } from "@/core/sync/remoteSyncConnection";
import { createScoutRemoteSyncClientForConnection } from "@/core/sync/remoteSyncClientFactory";
import { clearPickLists, loadPickLists } from "@/core/lib/pickListStorage";
import { clearStoredEventTeams, clearStoredNexusData } from "@/core/lib/tba";

/** @param refreshData Counts what is left. It runs after every change. */
export const useDataCleaning = (refreshData: () => Promise<void>) => {
  const removeEventFromArrayStorage = useCallback((storageKey: string, eventKey: string) => {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;

      const filtered = parsed.filter(item => {
        if (typeof item === 'string') {
          return item.trim().toLowerCase() !== eventKey.toLowerCase();
        }

        if (
          typeof item === 'object' &&
          item !== null &&
          'eventKey' in item &&
          typeof (item as { eventKey: unknown }).eventKey === 'string'
        ) {
          return (item as { eventKey: string }).eventKey.trim().toLowerCase() !== eventKey.toLowerCase();
        }

        return true;
      });

      localStorage.setItem(storageKey, JSON.stringify(filtered));
    } catch (error) {
      console.warn(`Failed to update ${storageKey} while clearing event data`, error);
    }
  }, []);

  const clearEventLocalStorageData = useCallback((eventKey: string) => {
    const normalizedEventKey = eventKey.trim();
    if (!normalizedEventKey) return;

    clearStoredEventTeams(normalizedEventKey);
    clearStoredNexusData(normalizedEventKey);

    const directKeys = [
      `matches_${normalizedEventKey}`,
      `match_results_${normalizedEventKey}`,
      `event_info_${normalizedEventKey}`,
      `pit_assignments_${normalizedEventKey}`,
      `pit_assignments_meta_${normalizedEventKey}`,
      `pit_assignments_mine_${normalizedEventKey}`,
      `tba_match_schedule_${normalizedEventKey}`,
      `tba_match_data_${normalizedEventKey}`,
      `matchResults_${normalizedEventKey}`,
      `stakesAwarded_${normalizedEventKey}`,
    ];

    directKeys.forEach(key => localStorage.removeItem(key));
    if (loadSchedule(normalizedEventKey).length) clearSchedule();
    if (isSameEvent(loadPickLists().record.eventKey, normalizedEventKey)) clearPickLists();

    removeEventFromArrayStorage('eventsList', normalizedEventKey);
    removeEventFromArrayStorage('customEventsList', normalizedEventKey);
    removeEventFromArrayStorage('event_history', normalizedEventKey);

    // Wherever this event is still the selected one.
    for (const key of ['eventKey', 'current_event', 'eventName', 'matchStrategyEventFilter']) {
      if (localStorage.getItem(key)?.trim().toLowerCase() === normalizedEventKey.toLowerCase()) {
        localStorage.removeItem(key);
      }
    }
  }, [removeEventFromArrayStorage]);

  const handleClearScoutingData = useCallback(async () => {
    try {
      await clearAllScoutingData();
      // They compared these entries with the official scores.
      await clearAllValidationResults();
      toast.success("Cleared all scouting data");
    } catch (error) {
      console.error("Error clearing scouting data:", error);
      toast.error("Failed to clear scouting data");
    }
    await refreshData();
    window.dispatchEvent(new Event('dataChanged'));
  }, [refreshData]);

  const handleClearPitScoutingData = useCallback(async () => {
    try {
      await clearAllPitScoutingData();
      await refreshData();
      window.dispatchEvent(new Event('dataChanged'));
      toast.success("Cleared all pit scouting data");
    } catch (error) {
      console.error("Error clearing pit scouting data:", error);
      toast.error("Failed to clear pit scouting data");
    }
  }, [refreshData]);

  const handleClearScoutGameData = useCallback(async () => {
    try {
      await clearGameData();

      localStorage.removeItem("scoutsList");
      localStorage.removeItem("currentScout");
      localStorage.removeItem("scoutName");

      window.dispatchEvent(new CustomEvent('scoutDataCleared'));
      window.dispatchEvent(new Event('dataChanged'));

      await refreshData();
      toast.success("Cleared all scout profile data");
    } catch (error) {
      console.error("Error clearing scout profile data:", error);
      toast.error("Failed to clear scout profile data");
    }
  }, [refreshData]);

  const handleClearMatchData = useCallback(async () => {
    try {
      clearSchedule();
      await clearAllTBACache();
      await refreshData();
      window.dispatchEvent(new Event('dataChanged'));
      toast.success("Cleared match schedule data");
    } catch (error) {
      console.error("Error clearing match schedule data:", error);
      toast.error("Failed to clear match schedule data");
    }
  }, [refreshData]);

  const handleClearApiData = useCallback(async () => {
    try {
      await clearApiData();
      await refreshData();
      window.dispatchEvent(new Event('dataChanged'));
      toast.success("Cleared all API data");
    } catch (error) {
      console.error("Error clearing API data:", error);
      toast.error("Failed to clear API data");
    }
  }, [refreshData]);

  const handleClearPickLists = useCallback(async () => {
    clearPickLists();
    await refreshData();
    window.dispatchEvent(new Event('dataChanged'));
    toast.success("Cleared the pick lists");
  }, [refreshData]);

  const handleClearMatchPlan = useCallback(async () => {
    clearMatchPlan();
    await refreshData();
    window.dispatchEvent(new Event('dataChanged'));
    toast.success("Cleared the match plan");
  }, [refreshData]);

  const handleClearEventData = useCallback(async (eventKey: string) => {
    const normalizedEventKey = eventKey.trim();
    if (!normalizedEventKey) {
      toast.error('Please select an event to delete');
      return;
    }

    try {
      const scoutingCollection = db.scoutingData.where('eventKey').equalsIgnoreCase(normalizedEventKey);
      const pitCollection = pitDB.pitScoutingData.where('eventKey').equalsIgnoreCase(normalizedEventKey);
      const predictionCollection = gameDB.predictions.where('eventKey').equalsIgnoreCase(normalizedEventKey);

      const [scoutingCount, pitCount, predictionCount] = await Promise.all([
        scoutingCollection.count(),
        pitCollection.count(),
        predictionCollection.count(),
      ]);

      await Promise.all([
        scoutingCount > 0 ? scoutingCollection.delete() : Promise.resolve(),
        pitCount > 0 ? pitCollection.delete() : Promise.resolve(),
        predictionCount > 0 ? predictionCollection.delete() : Promise.resolve(),
      ]);

      await Promise.all([
        clearEventCache(normalizedEventKey),
        clearEventValidationResults(normalizedEventKey),
        clearEventStrategySnapshots(normalizedEventKey),
        clearStatSources(normalizedEventKey),
      ]);

      clearEventLocalStorageData(normalizedEventKey);

      await refreshData();
      window.dispatchEvent(new Event('dataChanged'));

      const deletedEntryCount = scoutingCount + pitCount + predictionCount;
      toast.success(`Cleared event data for ${normalizedEventKey}`, {
        description: `Deleted ${deletedEntryCount} scouting/pit/prediction entries and related cached data.`
      });
    } catch (error) {
      console.error('Error clearing event data:', error);
      toast.error(`Failed to clear event data for ${normalizedEventKey}`);
    }
  }, [clearEventLocalStorageData, refreshData]);

  const handleClearAllData = useCallback(async () => {
    try {
      const remoteSyncConnection = loadRemoteSyncConnection();
      let cleanupAuthorityRemovalFailed = false;
      if (remoteSyncConnection) {
        try {
          await withTimeout(
            createScoutRemoteSyncClientForConnection(
              remoteSyncConnection
            ).deprovisionCleanupAuthority({
              datasetId: remoteSyncConnection.datasetId,
              deviceId: remoteSyncConnection.deviceId,
            }),
            3_000,
            "Remote cleanup-authority removal timed out."
          );
        } catch (error) {
          cleanupAuthorityRemovalFailed = true;
          console.warn("Could not remove Remote sync cleanup authority before local reset:", error);
        }
      }

      await clearAllScoutingData();
      await clearAllPitScoutingData();
      await pitDB.heldPhotos.clear();
      await clearGameData();
      await clearAllTBACache();
      await clearStatSources();
      await canonicalDocumentQueue.clear();

      localStorage.clear();

      await refreshData();

      window.dispatchEvent(new CustomEvent('scoutDataCleared'));
      window.dispatchEvent(new CustomEvent('allDataCleared'));
      window.dispatchEvent(new Event('dataChanged'));

      toast.success("Cleared all data - complete clean slate", {
        description: "All stored data has been permanently removed from this device."
      });
      if (cleanupAuthorityRemovalFailed) {
        toast.warning("Remote cleanup authority may still be visible", {
          description: "The local reset completed offline, but the Team dataset could not be reached to remove this device's cleanup authority."
        });
      }

    } catch (error) {
      console.error("Error clearing all data:", error);
      toast.error("Failed to clear all data");
    }
  }, [refreshData]);

  return {
    handleClearScoutingData,
    handleClearPitScoutingData,
    handleClearScoutGameData,
    handleClearMatchData,
    handleClearApiData,
    handleClearPickLists,
    handleClearMatchPlan,
    handleClearEventData,
    handleClearAllData,
  };
};

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}
