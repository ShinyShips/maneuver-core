import { toast } from "sonner";
import type { UploadMode } from "./scoutingDataUploadHandler";
import { isMatchSchedulePayload } from "@/core/lib/matchScheduleTransfer";
import { adoptSchedule } from "@/core/lib/matchScheduleStorage";

const getStationInfo = (): { alliance: 'red' | 'blue' | ''; position: 1 | 2 | 3 | 0 } => {
  const playerStation = localStorage.getItem('playerStation');
  if (!playerStation || playerStation === 'lead') {
    return { alliance: '', position: 0 };
  }

  const parts = playerStation.split('-');
  if (parts.length !== 2) {
    return { alliance: '', position: 0 };
  }

  const alliance = parts[0] === 'red' || parts[0] === 'blue' ? parts[0] : '';
  const parsedPosition = Number.parseInt(parts[1] || '', 10);
  const position = parsedPosition >= 1 && parsedPosition <= 3 ? (parsedPosition as 1 | 2 | 3) : 0;

  return { alliance, position };
};

export const handleMatchScheduleUpload = async (jsonData: unknown, mode: UploadMode): Promise<void> => {
  void mode;

  if (!isMatchSchedulePayload(jsonData)) {
    toast.error("Invalid match schedule file. Please upload a file downloaded from Match Schedule JSON export.");
    return;
  }

  try {
    const { schedule: sortedMatches } = adoptSchedule(jsonData.matches, jsonData.eventKey);

    const firstMatch = sortedMatches[0];
    if (firstMatch) {
      localStorage.setItem('currentMatchNumber', String(firstMatch.matchNum));

      const station = getStationInfo();
      if (station.alliance) {
        localStorage.setItem('alliance', station.alliance);

        const allianceTeams = station.alliance === 'red' ? firstMatch.redAlliance : firstMatch.blueAlliance;
        const stationTeam = station.position > 0 ? allianceTeams[station.position - 1] : undefined;
        if (typeof stationTeam === 'string' && stationTeam.length > 0) {
          localStorage.setItem('selectTeam', stationTeam);
        }
      }
    }

    toast.success(`Loaded ${sortedMatches.length} matches for ${jsonData.eventKey}`);
  } catch (error) {
    console.error('Error importing match schedule:', error);
    toast.error("Failed to import match schedule");
  }
};