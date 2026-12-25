/**
 * QR Data Transfer Page
 * Framework component - game-agnostic
 * 
 * Uses fountain codes for reliable QR-based data transfer.
 * Supports multiple data types with conflict resolution.
 */

import { useState, useCallback, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/core/components/ui/button";
import { Separator } from "@/core/components/ui/separator";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/core/components/ui/collapsible";
import { Label } from "@/core/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/components/ui/select";
import { UniversalFountainGenerator } from "@/core/components/data-transfer/UniversalFountainGenerator";
import { UniversalFountainScanner, type ReceivableData } from "@/core/components/data-transfer/UniversalFountainScanner";
import { DataFilteringControls } from "@/core/components/data-transfer/DataFilteringControls";
import { exportScoutingData } from "@/core/db/database";
import { loadPitScoutingData } from "@/core/lib/pitScoutingUtils";
import { pitDB } from "@/core/db/database";
import { gamificationDB } from "@/game-template/gamification/database";
import { handleScoutingDataUpload } from "@/core/lib/uploadHandlers/scoutingDataUploadHandler";
import {
    applyFilters,
    createDefaultFilters,
    extractEventKeys,
    extractScoutNames,
    extractTeamNumbers,
    filterPitScoutingEntries,
    filterScoutProfilePayload,
    validateFilters,
    type DataFilters,
    type ScoutingDataCollection
} from "@/core/lib/dataFiltering";
import { useConflictResolution } from "@/core/hooks/useConflictResolution";
import ConflictResolutionDialog from "@/core/components/data-transfer/ConflictResolutionDialog";
import { BatchConflictDialog } from "@/core/components/data-transfer/BatchConflictDialog";
import type { ScoutingEntryBase } from "@/core/types/scouting-entry";
import type { ConflictInfo } from "@/core/lib/scoutingDataUtils";
import { normalizeTransferredScoutProfile } from "@/core/lib/normalizeTransferredScoutProfile";
import { normalizeTransferredMatchPrediction } from "@/core/lib/normalizeTransferredMatchPrediction";
import { normalizeTransferredScoutAchievement } from "@/core/lib/normalizeTransferredScoutAchievement";
import { PitAssignmentImportDialog } from "@/core/components/pit-assignments/PitAssignmentImportDialog";
import { usePitAssignmentImport } from "@/core/hooks/usePitAssignmentImport";
import {
    buildPitAssignmentsTransferPayload,
    getPitAssignmentShareEventKey,
    isPitAssignmentTransferPayload
} from "@/core/lib/pitAssignmentTransfer";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";

type DataType = 'scouting' | 'match' | 'scout' | 'combined' | 'pit-scouting' | 'pit-assignments';

interface DataTypeConfig extends ReceivableData {
    loadData: () => Promise<unknown>;
    description: string;
    noDataMessage: string;
}

const QRDataTransferPage = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    // The Pit Assignments page links here with its event, which opens that event's QR code.
    const linkedPitEventKey = searchParams.get('type') === 'pit-assignments' ? searchParams.get('event') : null;
    const [mode, setMode] = useState<'select' | 'generate' | 'scan'>(linkedPitEventKey ? 'generate' : 'select');
    const [dataType, setDataType] = useState<DataType>(linkedPitEventKey ? 'pit-assignments' : 'scouting');
    const [filters, setFilters] = useState<DataFilters>(createDefaultFilters());
    const [filterPreviewData, setFilterPreviewData] = useState<ScoutingDataCollection | null>(null);
    const [pitFilterPreviewData, setPitFilterPreviewData] = useState<Awaited<ReturnType<typeof loadPitScoutingData>> | null>(null);
    const [allScoutNames, setAllScoutNames] = useState<string[]>([]);

    // Batch review state (for scouting data conflicts)
    const [showBatchDialog, setShowBatchDialog] = useState(false);
    const [batchReviewEntries, setBatchReviewEntries] = useState<ScoutingEntryBase[]>([]);
    const [pendingConflicts, setPendingConflicts] = useState<ConflictInfo[]>([]);

    const {
        pending: pendingPitAssignments,
        startImport: startPitAssignmentImport,
        finishImport: finishPitAssignmentImport
    } = usePitAssignmentImport({ onImported: () => navigate('/pit-scouting') });

    // Use conflict resolution hook
    const {
        showConflictDialog,
        setShowConflictDialog,
        currentConflicts,
        setCurrentConflicts,
        currentConflictIndex,
        setCurrentConflictIndex,
        setConflictResolutions,
        handleConflictResolution: handleConflictResolutionBase,
        handleBatchResolve: handleBatchResolveBase,
        handleUndo,
        canUndo,
        handleBatchReviewDecision: handleBatchReviewDecisionBase
    } = useConflictResolution();

    // Wrapper for conflict resolution
    const handleConflictResolution = async (action: 'replace' | 'skip') => {
        await handleConflictResolutionBase(action);

        // Check if all conflicts are resolved
        if (currentConflictIndex >= currentConflicts.length - 1) {
            // Go back to select mode after all conflicts resolved
            setMode('select');
        }
    };

    // Wrapper for batch resolve
    const handleBatchResolve = async (action: 'replace' | 'skip') => {
        await handleBatchResolveBase(action);
        setMode('select');
    };

    // Wrapper for batch review decision
    const handleBatchReviewDecision = async (decision: 'replace-all' | 'skip-all' | 'review-each') => {
        const result = await handleBatchReviewDecisionBase(batchReviewEntries, pendingConflicts, decision);

        if (!result.hasMoreConflicts) {
            setShowBatchDialog(false);
            setBatchReviewEntries([]);
            setPendingConflicts([]);
            setMode('select');
        } else {
            // Move to individual conflict dialog
            setShowBatchDialog(false);
        }
    };

    // Save scouting data with conflict detection
    const saveScoutingDataWithConflicts = useCallback(async (data: unknown) => {
        const scoutingData = data as { entries?: ScoutingEntryBase[]; version?: string; exportedAt?: number };

        if (!scoutingData.entries || !Array.isArray(scoutingData.entries)) {
            toast.error("Invalid scouting data format");
            return;
        }

        // Use smart-merge mode with conflict detection
        const result = await handleScoutingDataUpload(
            {
                entries: scoutingData.entries,
                version: scoutingData.version || '3.0-maneuver-core',
                exportedAt: scoutingData.exportedAt || Date.now()
            },
            'smart-merge'
        );

        // Check if there are batch review entries first
        if (result.hasBatchReview && result.batchReviewEntries) {
            setBatchReviewEntries(result.batchReviewEntries);
            setPendingConflicts(result.conflicts || []);
            setShowBatchDialog(true);
            return;
        }

        // Check if there are conflicts to resolve
        if (result.hasConflicts && result.conflicts) {
            setCurrentConflicts(result.conflicts);
            setCurrentConflictIndex(0);
            setConflictResolutions(new Map());
            setShowConflictDialog(true);
            return;
        }

    }, [setCurrentConflicts, setCurrentConflictIndex, setConflictResolutions, setShowConflictDialog]);

    // Load scouting data for filter preview when relevant
    useEffect(() => {
        if (dataType !== 'scouting' && dataType !== 'combined') {
            setFilterPreviewData(null);
            return;
        }

        let isMounted = true;
        const loadFilterPreviewData = async () => {
            try {
                const scoutingData = await exportScoutingData();
                if (isMounted) {
                    setFilterPreviewData(scoutingData);
                }
            } catch {
                if (isMounted) {
                    setFilterPreviewData(null);
                }
            }
        };

        loadFilterPreviewData();

        return () => {
            isMounted = false;
        };
    }, [dataType]);

    useEffect(() => {
        if (dataType !== 'pit-scouting') {
            setPitFilterPreviewData(null);
            return;
        }

        let isMounted = true;

        const loadPitPreviewData = async () => {
            try {
                const pitData = await loadPitScoutingData();
                if (isMounted) {
                    setPitFilterPreviewData(pitData);
                }
            } catch {
                if (isMounted) {
                    setPitFilterPreviewData(null);
                }
            }
        };

        loadPitPreviewData();

        return () => {
            isMounted = false;
        };
    }, [dataType]);

    useEffect(() => {
        if (dataType !== 'scout' && dataType !== 'combined') {
            setAllScoutNames([]);
            return;
        }

        let isMounted = true;

        const loadScoutNames = async () => {
            try {
                const scouts = await gamificationDB.scouts.toArray();
                if (isMounted) {
                    setAllScoutNames(extractScoutNames(scouts));
                }
            } catch {
                if (isMounted) {
                    setAllScoutNames([]);
                }
            }
        };

        loadScoutNames();

        return () => {
            isMounted = false;
        };
    }, [dataType]);

    const pitAssignmentEventKey = linkedPitEventKey || getPitAssignmentShareEventKey();

    // Configuration for each data type
    const dataTypeConfigs: Record<DataType, DataTypeConfig> = {
        'scouting': {
            loadData: async () => {
                const scoutingData = applyFilters(await exportScoutingData(), filters);
                return scoutingData.entries.length > 0 ? scoutingData : null;
            },
            saveData: saveScoutingDataWithConflicts,
            validateData: (data: unknown): boolean => {
                const scoutingData = data as { entries?: unknown[] };
                return !!(scoutingData.entries && Array.isArray(scoutingData.entries));
            },
            getDataSummary: (data: unknown) => {
                const scoutingData = data as { entries?: unknown[] };
                return `${scoutingData.entries?.length || 0} scouting entries`;
            },
            title: 'Scouting Data',
            description: 'Transfer match scouting data between devices',
            noDataMessage: 'No scouting data found. Scout some matches first!',
            completionMessage: 'Scouting data imported successfully!',
            packetType: 'scouting_fountain_packet'
        },
        'pit-scouting': {
            loadData: async () => {
                const data = await loadPitScoutingData();
                const filteredEntries = filterPitScoutingEntries(data.entries, filters);
                if (filteredEntries.length === 0) return null;
                // Strip images for QR transfer to keep payload small
                const textOnlyEntries = filteredEntries.map(entry => {
                    // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    const { robotPhoto, ...rest } = entry;
                    return rest;
                });

                return {
                    entries: textOnlyEntries,
                    version: '3.0-maneuver-core',
                    exportedAt: Date.now()
                };
            },
            saveData: async (data: unknown) => {
                const pitData = data as { entries?: unknown[] };
                if (pitData.entries && Array.isArray(pitData.entries)) {
                    await pitDB.pitScoutingData.bulkPut(pitData.entries as never[]);
                    toast.success(`Successfully imported ${pitData.entries.length} pit scouting entries`);
                }
            },
            validateData: (data: unknown): boolean => {
                const pitData = data as { entries?: unknown[] };
                return !!(pitData.entries && Array.isArray(pitData.entries));
            },
            getDataSummary: (data: unknown) => {
                const pitData = data as { entries?: unknown[] };
                return `${pitData.entries?.length || 0} pit scouting entries (text only, no images)`;
            },
            title: 'Pit Scouting Data',
            description: 'Transfer pit scouting data (text only, no images)',
            noDataMessage: 'No pit scouting data found. Complete some pit scouting first!',
            completionMessage: 'Pit scouting data imported successfully!',
            packetType: 'pit-scouting_fountain_packet'
        },
        'pit-assignments': {
            loadData: async () => {
                const sourceScoutName = localStorage.getItem('currentScout') || 'Lead Scout';
                const payload = buildPitAssignmentsTransferPayload(pitAssignmentEventKey, sourceScoutName);
                return payload.assignments.length > 0 ? payload : null;
            },
            saveData: async (data: unknown) => {
                if (!isPitAssignmentTransferPayload(data)) return;
                // Leave the scanner first: its completion screen would say the import is done.
                setMode('select');
                startPitAssignmentImport(data);
            },
            validateData: isPitAssignmentTransferPayload,
            getDataSummary: (data: unknown) =>
                isPitAssignmentTransferPayload(data) ? `${data.assignments.length} pit assignments` : 'No pit assignments',
            title: 'Pit Assignments',
            description: mode === 'generate' && pitAssignmentEventKey
                ? `Share the pit assignments for ${pitAssignmentEventKey}`
                : 'Transfer pit assignments from the lead to scouts',
            noDataMessage: pitAssignmentEventKey
                ? `No pit assignments found for ${pitAssignmentEventKey}. Create them on the Pit Assignments page first!`
                : 'No pit assignments found. Create them on the Pit Assignments page first!',
            completionMessage: 'Pit assignments received!',
            packetType: 'pit-assignments_fountain_packet'
        },
        'match': {
            loadData: async () => {
                const matchDataStr = localStorage.getItem('matchData');
                const matches = matchDataStr ? JSON.parse(matchDataStr) : [];
                return matches.length > 0 ? { matches } : null;
            },
            saveData: async (data: unknown) => {
                const matchData = data as { matches?: unknown[] };
                if (matchData.matches && Array.isArray(matchData.matches)) {
                    localStorage.setItem('matchData', JSON.stringify(matchData.matches));
                    toast.success(`Successfully imported ${matchData.matches.length} matches`);
                }
            },
            validateData: (data: unknown): boolean => {
                const matchData = data as { matches?: unknown[] };
                return !!(matchData.matches && Array.isArray(matchData.matches));
            },
            getDataSummary: (data: unknown) => {
                const matchData = data as { matches?: unknown[] };
                return `${matchData.matches?.length || 0} matches`;
            },
            title: 'Match Schedule',
            description: 'Transfer match schedule data between devices',
            noDataMessage: 'No match data found. Load a schedule first!',
            completionMessage: 'Match schedule imported successfully!',
            packetType: 'match_fountain_packet'
        },
        'scout': {
            loadData: async () => {
                const scouts = await gamificationDB.scouts.toArray();
                const predictions = await gamificationDB.predictions.toArray();
                const achievements = await gamificationDB.scoutAchievements.toArray();
                const profiles = filterScoutProfilePayload({ scouts, predictions, achievements }, filters);
                return profiles.scouts.length > 0 ? profiles : null;
            },
            saveData: async (data: unknown) => {
                const profileData = data as { scouts?: unknown[]; predictions?: unknown[]; achievements?: unknown[] };
                let scoutCount = 0;
                if (profileData.scouts) {
                    for (const scout of profileData.scouts) {
                        const normalizedScout = normalizeTransferredScoutProfile(scout);
                        if (!normalizedScout) continue;
                        await gamificationDB.scouts.put(normalizedScout as never);
                        scoutCount += 1;
                    }
                }
                if (profileData.predictions) {
                    let predictionCount = 0;
                    for (const prediction of profileData.predictions) {
                        const normalizedPrediction = normalizeTransferredMatchPrediction(prediction);
                        if (!normalizedPrediction) continue;
                        await gamificationDB.predictions.put(normalizedPrediction as never);
                        predictionCount += 1;
                    }
                    console.log(`Imported ${predictionCount} predictions from QR`);
                }
                if (profileData.achievements) {
                    let achievementCount = 0;
                    for (const achievement of profileData.achievements) {
                        const normalizedAchievement = normalizeTransferredScoutAchievement(achievement);
                        if (!normalizedAchievement) continue;
                        await gamificationDB.scoutAchievements.put(normalizedAchievement as never);
                        achievementCount += 1;
                    }
                    console.log(`Imported ${achievementCount} achievements from QR`);
                }
                toast.success(`Successfully imported ${scoutCount} scout profiles`);
            },
            validateData: (data: unknown): boolean => {
                const profileData = data as { scouts?: unknown[] };
                return !!(profileData.scouts && Array.isArray(profileData.scouts));
            },
            getDataSummary: (data: unknown) => {
                const profileData = data as { scouts?: unknown[]; predictions?: unknown[] };
                return `${profileData.scouts?.length || 0} scouts, ${profileData.predictions?.length || 0} predictions`;
            },
            title: 'Scout Profiles',
            description: 'Transfer scout profiles and achievements',
            noDataMessage: 'No scout profiles found. Create some scout profiles first!',
            completionMessage: 'Scout profiles imported successfully!',
            packetType: 'scout_fountain_packet'
        },
        'combined': {
            loadData: async () => {
                const scoutingData = await exportScoutingData();
                const scouts = await gamificationDB.scouts.toArray();
                const predictions = await gamificationDB.predictions.toArray();
                const achievements = await gamificationDB.scoutAchievements.toArray();

                const filteredScoutingData = applyFilters(scoutingData, filters);
                const filteredScoutProfiles = filterScoutProfilePayload({ scouts, predictions, achievements }, filters);

                if (filteredScoutingData.entries.length === 0 && filteredScoutProfiles.scouts.length === 0) return null;

                return {
                    entries: filteredScoutingData.entries,
                    scoutProfiles: filteredScoutProfiles,
                    metadata: {
                        exportedAt: new Date().toISOString(),
                        version: '3.0-maneuver-core'
                    }
                };
            },
            saveData: async (data: unknown) => {
                const combinedData = data as {
                    entries?: ScoutingEntryBase[];
                    scoutProfiles?: { scouts?: unknown[]; predictions?: unknown[]; achievements?: unknown[] };
                };

                // Handle scouting entries with conflict detection
                if (combinedData.entries && Array.isArray(combinedData.entries)) {
                    // Use smart-merge for scouting data portion
                    const result = await handleScoutingDataUpload(
                        {
                            entries: combinedData.entries,
                            version: '3.0-maneuver-core',
                            exportedAt: Date.now()
                        },
                        'smart-merge'
                    );

                    if (result.hasBatchReview && result.batchReviewEntries) {
                        setBatchReviewEntries(result.batchReviewEntries);
                        setPendingConflicts(result.conflicts || []);
                        setShowBatchDialog(true);
                    } else if (result.hasConflicts && result.conflicts) {
                        setCurrentConflicts(result.conflicts);
                        setCurrentConflictIndex(0);
                        setConflictResolutions(new Map());
                        setShowConflictDialog(true);
                    }
                }

                // Scout profiles don't need conflict detection - just merge
                if (combinedData.scoutProfiles?.scouts) {
                    for (const scout of combinedData.scoutProfiles.scouts) {
                        const normalizedScout = normalizeTransferredScoutProfile(scout);
                        if (!normalizedScout) continue;
                        await gamificationDB.scouts.put(normalizedScout as never);
                    }
                }
                if (combinedData.scoutProfiles?.predictions) {
                    let predictionCount = 0;
                    for (const prediction of combinedData.scoutProfiles.predictions) {
                        const normalizedPrediction = normalizeTransferredMatchPrediction(prediction);
                        if (!normalizedPrediction) continue;
                        await gamificationDB.predictions.put(normalizedPrediction as never);
                        predictionCount += 1;
                    }
                    console.log(`Imported ${predictionCount} combined predictions from QR`);
                }
                if (combinedData.scoutProfiles?.achievements) {
                    let achievementCount = 0;
                    for (const achievement of combinedData.scoutProfiles.achievements) {
                        const normalizedAchievement = normalizeTransferredScoutAchievement(achievement);
                        if (!normalizedAchievement) continue;
                        await gamificationDB.scoutAchievements.put(normalizedAchievement as never);
                        achievementCount += 1;
                    }
                    console.log(`Imported ${achievementCount} combined achievements from QR`);
                }
            },
            validateData: (data: unknown): boolean => {
                const combinedData = data as { entries?: unknown[] };
                return !!(combinedData.entries && Array.isArray(combinedData.entries));
            },
            getDataSummary: (data: unknown) => {
                const combinedData = data as {
                    entries?: unknown[];
                    scoutProfiles?: { scouts?: unknown[]; predictions?: unknown[]; achievements?: unknown[] };
                };
                const entryCount = combinedData.entries?.length || 0;
                const scoutCount = combinedData.scoutProfiles?.scouts?.length || 0;
                return `${entryCount} entries, ${scoutCount} scout profiles`;
            },
            title: 'Combined Data',
            description: 'Transfer scouting data and scout profiles together',
            noDataMessage: 'No data found. Scout some matches or create profiles first!',
            completionMessage: 'Combined data imported successfully!',
            packetType: 'combined_fountain_packet'
        }
    };

    const config = dataTypeConfigs[dataType];
    const isSharingLinkedEvent = Boolean(linkedPitEventKey) && dataType === 'pit-assignments';
    const supportsFilters = dataType === 'scouting' || dataType === 'combined' || dataType === 'pit-scouting' || dataType === 'scout';

    // What will be sent, so it's clear even while the filters are folded away.
    const describeCount = (selected: number, total: number, noun: string) =>
        selected === total ? `all ${total} ${noun}` : `${selected} of ${total} ${noun}`;
    const sendingParts: string[] = [];
    if (filterPreviewData) {
        sendingParts.push(describeCount(
            applyFilters(filterPreviewData, filters).entries.length,
            filterPreviewData.entries.length,
            'scouting entries'
        ));
    }
    if (pitFilterPreviewData) {
        sendingParts.push(describeCount(
            filterPitScoutingEntries(pitFilterPreviewData.entries, filters).length,
            pitFilterPreviewData.entries.length,
            'pit reports'
        ));
    }
    if (dataType === 'scout' || dataType === 'combined') {
        sendingParts.push(describeCount(
            filters.scouts.includeAll || filters.scouts.selectedScouts.length === 0
                ? allScoutNames.length
                : filters.scouts.selectedScouts.length,
            allScoutNames.length,
            'scouts'
        ));
    }
    const hasDataToFilter = Boolean(
        filterPreviewData?.entries.length || pitFilterPreviewData?.entries.length || allScoutNames.length
    );
    const filterError = supportsFilters ? validateFilters(filters).error : undefined;
    const noDataMessage = filterError
        ?? (supportsFilters && hasDataToFilter ? 'Nothing matches the filters.' : config.noDataMessage);

    // A new function here makes the sender prepare the data again, so it only changes with the
    // things that affect what is sent.
    const loadData = useCallback(
        async () => (filterError ? null : config.loadData()),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [dataType, filters, filterError, pitAssignmentEventKey]
    );

    if (mode === 'generate') {
        return (
            <UniversalFountainGenerator
                onBack={() => isSharingLinkedEvent ? navigate('/pit-assignments') : setMode('select')}
                autoStart={isSharingLinkedEvent}
                onSwitchToScanner={() => setMode('scan')}
                dataType={dataType}
                loadData={loadData}
                title={config.title}
                description={config.description}
                noDataMessage={noDataMessage}
                settingsContent={
                    supportsFilters && hasDataToFilter ? (
                        <Collapsible>
                            <CollapsibleTrigger asChild>
                                <Button variant="outline" className="group w-full h-auto justify-between text-left whitespace-normal">
                                    <span>
                                        <span className="block">Filter what to send</span>
                                        <span className="block text-xs text-muted-foreground">
                                            Sending {sendingParts.join(' and ')}
                                        </span>
                                    </span>
                                    <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                                </Button>
                            </CollapsibleTrigger>
                            <CollapsibleContent className="pt-4">
                                <DataFilteringControls
                                    data={(dataType === 'scouting' || dataType === 'combined') ? filterPreviewData || undefined : undefined}
                                    filters={filters}
                                    onFiltersChange={setFilters}
                                    hideApplyButton
                                    hideQRStats
                                    showMatchRange={dataType === 'scouting' || dataType === 'combined'}
                                    showEventFilter={dataType !== 'scout'}
                                    showTeamFilter={dataType === 'scouting' || dataType === 'combined' || dataType === 'pit-scouting'}
                                    showScoutFilter={dataType === 'scout' || dataType === 'combined'}
                                    availableEvents={dataType === 'pit-scouting' && pitFilterPreviewData
                                        ? extractEventKeys({ entries: pitFilterPreviewData.entries as never[], exportedAt: Date.now(), version: '1.0' })
                                        : undefined}
                                    availableTeams={dataType === 'pit-scouting' && pitFilterPreviewData
                                        ? extractTeamNumbers({ entries: pitFilterPreviewData.entries as never[], exportedAt: Date.now(), version: '1.0' })
                                        : undefined}
                                    availableScouts={dataType === 'scout' || dataType === 'combined' ? allScoutNames : undefined}
                                />
                            </CollapsibleContent>
                        </Collapsible>
                    ) : undefined
                }
            />
        );
    }

    if (mode === 'scan') {
        return (
            <>
                <UniversalFountainScanner
                    onBack={() => setMode('select')}
                    onSwitchToGenerator={() => setMode('generate')}
                    accepts={Object.values(dataTypeConfigs)}
                />

                {/* Conflict Resolution Dialogs */}
                <BatchConflictDialog
                    isOpen={showBatchDialog}
                    entries={batchReviewEntries}
                    onResolve={handleBatchReviewDecision}
                />

                <ConflictResolutionDialog
                    open={showConflictDialog}
                    onOpenChange={setShowConflictDialog}
                    conflict={currentConflicts[currentConflictIndex] || null}
                    currentIndex={currentConflictIndex}
                    totalConflicts={currentConflicts.length}
                    onResolve={handleConflictResolution}
                    onBatchResolve={handleBatchResolve}
                    onUndo={handleUndo}
                    canUndo={canUndo}
                />
            </>
        );
    }

    return (
        <>
            <div className="h-screen w-full flex flex-col items-center px-4 pt-4 2xl:pt-12 pb-24">
                <div className="flex flex-col items-start gap-4 max-w-md w-full">
                    <h1 className="text-2xl font-bold">QR Data Transfer</h1>
                    <p className="text-muted-foreground">
                        One device shows QR codes and the other scans them. No internet needed.
                    </p>

                    <div className="space-y-2 w-full">
                        <Label htmlFor="qr-data-type">What to send</Label>
                        <Select value={dataType} onValueChange={(value: DataType) => setDataType(value)}>
                            <SelectTrigger id="qr-data-type" className="w-full">
                                <SelectValue placeholder="Choose what to send" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="combined">Combined (Scouting + Profiles)</SelectItem>
                                <SelectItem value="scouting">Scouting Data</SelectItem>
                                <SelectItem value="pit-scouting">Pit Scouting Data</SelectItem>
                                <SelectItem value="pit-assignments">Pit Assignments</SelectItem>
                                <SelectItem value="match">Match Schedule Data</SelectItem>
                                <SelectItem value="scout">Scout Profiles</SelectItem>
                            </SelectContent>
                        </Select>
                        {dataType === 'pit-scouting' && (
                            <p className="text-sm text-muted-foreground">
                                Robot photos aren't included. Use JSON transfer to send those.
                            </p>
                        )}
                    </div>

                    <Button
                        onClick={() => setMode('generate')}
                        className="w-full h-16 text-xl"
                    >
                        Send
                    </Button>

                    <div className="flex items-center gap-4 w-full">
                        <Separator className="flex-1" />
                        <span className="text-sm text-muted-foreground">OR</span>
                        <Separator className="flex-1" />
                    </div>

                    <div className="space-y-2 w-full">
                        <Button
                            onClick={() => setMode('scan')}
                            variant="outline"
                            className="w-full h-16 text-xl"
                        >
                            Scan
                        </Button>
                        <p className="text-sm text-center text-muted-foreground">
                            Works for every kind of data.
                        </p>
                    </div>
                </div>
            </div>

            <PitAssignmentImportDialog
                pending={pendingPitAssignments}
                onScoutChosen={startPitAssignmentImport}
                onStrategyChosen={finishPitAssignmentImport}
            />

            {/* Conflict Resolution Dialogs (also available from select mode) */}
            <BatchConflictDialog
                isOpen={showBatchDialog}
                entries={batchReviewEntries}
                onResolve={handleBatchReviewDecision}
            />

            <ConflictResolutionDialog
                open={showConflictDialog}
                onOpenChange={setShowConflictDialog}
                conflict={currentConflicts[currentConflictIndex] || null}
                currentIndex={currentConflictIndex}
                totalConflicts={currentConflicts.length}
                onResolve={handleConflictResolution}
                onBatchResolve={handleBatchResolve}
                onUndo={handleUndo}
                canUndo={canUndo}
            />
        </>
    );
};

export default QRDataTransferPage;
