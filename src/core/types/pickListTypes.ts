/** What last season's list cards need. Step 6 of the Pick Lists plan replaces them. */

export interface PickListItem {
    id: number;
    text: string;           // Display text (e.g., "Team 1234")
    teamNumber: number;     // Team number for lookups
    checked: boolean;       // Whether the delete button shows
    description?: string;   // Optional description for SortableList compatibility
}

export interface PickList {
    id: number;
    name: string;           // e.g., "Primary Pick List"
    description: string;    // Optional description
    teams: PickListItem[];  // Ordered list of teams
}
