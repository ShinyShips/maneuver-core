/**
 * Team Card Component
 * 
 * Displays a single team with stats and add-to-list functionality.
 * Matches 2025 styling.
 */

import { useState } from "react";
import { Card } from "@/core/components/ui/card";
import { GenericSelector } from "@/core/components/ui/generic-selector";
import { TeamCardStats, TeamStatsDialog } from "@/game-template/pick-list-config";
import type { TeamStats } from "@/core/types/team-stats";
import type { PickList } from "@/core/types/pickListTypes";

interface TeamCardProps {
    team: TeamStats;
    pickLists: PickList[];
    onAddTeamToList: (team: TeamStats, listId: number) => void;
}

export const TeamCard = ({ team, pickLists, onAddTeamToList }: TeamCardProps) => {
    const [selectValue, setSelectValue] = useState("none");

    // Check if a team is in a specific list
    const isTeamInList = (listId: number) => {
        const list = pickLists.find(l => l.id === listId);
        return list?.teams.some(t => t.teamNumber === team.teamNumber) || false;
    };

    // Get all lists that contain this team
    const getTeamLists = () => {
        return pickLists.filter(list =>
            list.teams.some(t => t.teamNumber === team.teamNumber)
        );
    };

    // Prepare options for GenericSelector
    const availableOptions = [
        "none",
        ...pickLists.map(list => `list-${list.id}`)
    ];

    const displayFormat = (value: string) => {
        if (value === "none") return "Add to...";

        // Handle pick lists
        if (value.startsWith("list-")) {
            const listId = value.replace("list-", "");
            const list = pickLists.find(l => l.id === Number(listId));
            if (!list) return value;

            const inList = isTeamInList(Number(listId));
            return inList ? `✓ ${list.name}` : list.name;
        }

        return value;
    };

    const handleSelection = (value: string) => {
        if (value === "none") return;

        // Check if it's a pick list (format: "list-{id}")
        if (value.startsWith("list-")) {
            const listId = value.replace("list-", "");
            onAddTeamToList(team, Number(listId));
        }

        setSelectValue("none"); // Reset selection
    };

    return (
        <Card className="p-3">
            <div className="flex flex-col gap-2">
                <div className="flex-1">
                    <div className="font-medium">Team {team.teamNumber}</div>
                    <TeamCardStats team={team} />
                    {getTeamLists().length > 0 && (
                        <div className="text-xs text-blue-600 dark:text-blue-400 mt-1">
                            In lists: {getTeamLists().map(list => list.name).join(", ")}
                        </div>
                    )}
                </div>

                <div className="flex w-full items-center gap-1 self-start">
                    <TeamStatsDialog
                        teamNumber={team.teamNumber}
                        teamStats={team}
                        className="h-10"
                    />

                    <GenericSelector
                        label="Add Team"
                        value={selectValue}
                        availableOptions={availableOptions}
                        onValueChange={handleSelection}
                        placeholder="Add to..."
                        displayFormat={displayFormat}
                        className="min-w-0 flex-1 sm:flex-none sm:w-40"
                    />
                </div>
            </div>
        </Card>
    );
};
