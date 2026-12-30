# QR Data Transfer

**Framework Component - Game-Agnostic**

This document describes the QR code data transfer system using Luby Transform fountain codes for reliable offline data exchange.

> **WiFi transfer was removed.** Use [Remote sync](./remote-sync/README.md) when devices have internet, and QR codes when they don't.

## Overview

The data transfer system consists of:

1. **UniversalFountainGenerator** - Generates QR code sequences with fountain encoding
2. **UniversalFountainScanner** - Scans and reconstructs data from QR codes
3. **compressionUtils** - Generic compression/decompression utilities

## Features

### Fountain Code Technology

- **Luby Transform Encoding**: Breaks large datasets into smaller, manageable QR code segments
- **Scan in Any Order**: Packets don't need to be scanned sequentially
- **Missed Codes Don't Matter**: The sender keeps making new codes, and any of them can fill a gap
- **Progressive Decoding**: Automatically completes when enough codes are scanned

### Smart Compression

- **Automatic Detection**: Compresses data > 10KB automatically
- **pako gzip**: Standard compression for all data types
- **Custom Compression**: Game implementations can provide field-specific compression
- **90% Size Reduction**: Typical compression ratio for scouting data

### User Experience

- **Auto-Cycling**: New QR codes play at 2, 4 or 8 per second. The default is 4
- **Playback Controls**: Pause, and step forward or back one code at a time
- **Progress Tracking**: Real-time reconstruction progress percentage
- **Offline-First**: No internet required - fully offline operation

## Data types

The sender chooses what to send and selects **Send**, then **Start**. The receiver only selects **Scan**, because every code says what kind of data it holds.

The QR Data Transfer page can send and receive:

| Data type | What it sends |
| --- | --- |
| Combined | match scouting entries and scout profiles |
| Scouting Data | match scouting entries |
| Pit Scouting Data | pit reports without photos |
| Pit Assignments | one event's pit assignments, from the lead to scouts |
| Pick Lists | the lists, notes and Do not pick marks, but not its alliances |
| Match Schedule | the selected event's schedule. The other device switches to that event |
| Scout Profiles | profiles, predictions and achievements |

### Filters

**Filter what to send** limits scouting data, pit reports and scout profiles. Changes apply right away, and the button always shows how much will be sent, such as "Sending 12 of 30 scouting entries".

### Receiving data this device already has

- **Scouting entries:** the same entry is never added twice. If the two versions differ, the app may ask which to keep.
- **Pit reports:** there is one report per team and event. The newer version is used, the older one fills in anything missing, and a photo already on the device is kept.
- **Scout profiles:** merged with the same rules as Remote sync, so an older copy never lowers a scout's totals.

### Pit assignments

**Share by QR** on the Pit Assignments page opens the code for that event directly, using the link `/qr-transfer?type=pit-assignments&event={eventKey}`. When Pit Assignments is chosen on the QR page instead, it sends the active event's assignments.

After scanning, the app may ask who is scouting, or whether to replace or merge existing assignments. The scanned data is kept until the scout answers or cancels. See [PIT_ASSIGNMENTS.md](./PIT_ASSIGNMENTS.md) for the steps.

### Changing the event

Match schedules, pit assignments and pick lists belong to one event, and the receiving device switches to it. If another event is selected there, it shows the app's **Switch Event?** warning. Nothing is saved until the switch is confirmed, and **Cancel** saves nothing. JSON uploads of schedules and pick lists ask too. The event picker uses the same warning. Anything new that changes the selected event should call `useEventSwitch` first.

### Pick lists

**Share by QR** in **List options** on the Pick Lists page opens the code directly, using the link `/qr-transfer?type=pick-lists&event={eventKey}`. Choosing Pick Lists on the QR page sends the same lists.

The other device switches to the lists' event, even if it already had them, so they are there when Pick Lists is opened. If it has another event selected, it [asks first](#changing-the-event). The scan ends on the same **Received** screen as any other. Lists this device has for another event are replaced, and the message says so. Otherwise, the received lists are only ever added:

- A list with the same name gets "(received)" after it. If this device's list is still empty, it is filled instead.
- An identical list isn't added twice.
- If both devices have a note on a team, both notes are kept.

**Undo** on Pick Lists takes everything back out, and brings back lists that were replaced.

The rules are in `src/core/lib/pickListTransfer.ts`, and JSON files follow them too.

## Scanning with no internet

The camera scanner needs a decoder file (`zxing_reader.wasm`). By default the scanner library downloads it from a public website, which fails at an event with no internet. `src/core/lib/offlineQrDecoder.ts` makes it use a copy that ships with the app, and the service worker stores that copy with the other app files. A device needs to have opened the app online once.

The `zxing-wasm` version in `package.json` must match the one the scanner library uses. `src/core/lib/offlineQrDecoder.test.ts` fails if they differ.

## Architecture

- `src/core/lib/compressionUtils.ts` (150 lines) - Generic compression utilities
- `src/core/components/data-transfer/UniversalFountainGenerator.tsx` (613 lines) - QR generator component
- `src/core/components/data-transfer/UniversalFountainScanner.tsx` (577 lines) - QR scanner component
- `src/core/components/ui/progress.tsx` (28 lines) - Progress bar UI component
- `src/components/index.ts` - Export updates for data transfer components
- `src/lib/index.ts` - Export updates for compression utilities
- `docs/QR_DATA_TRANSFER.md` (490+ lines) - Comprehensive documentation
- Integration testing validation

## Component: UniversalFountainGenerator

### Props Interface

```typescript
interface UniversalFountainGeneratorProps {
  onBack: () => void;
  onSwitchToScanner?: () => void;
  dataType: string; // e.g., 'scouting', 'match', 'scout-profiles'
  loadData: () => Promise<unknown> | unknown;
  compressData?: (data: unknown, originalJson?: string) => Uint8Array;
  title: string;
  description: string;
  noDataMessage: string;
  settingsContent?: ReactNode; // extra controls, such as filters
  autoStart?: boolean; // show the codes as soon as the data loads
}
```

### Usage Example

```typescript
import { UniversalFountainGenerator } from '@/core/components/data-transfer/UniversalFountainGenerator';

function MyFountainGenerator() {
  const loadMyData = async () => {
    // Load data from database/API
    return await db.myTable.toArray();
  };

  return (
    <UniversalFountainGenerator
      onBack={() => navigate('/')}
      onSwitchToScanner={() => setMode('scan')}
      dataType="my-data"
      loadData={loadMyData}
      title="Generate My Data QR Codes"
      description="Create multiple QR codes for reliable data transfer"
      noDataMessage="No data found. Create some data first."
    />
  );
}
```

### Custom Compression

Game implementations can provide optimized compression:

```typescript
import { compressScoutingData } from '@/game/compression';

<UniversalFountainGenerator
  dataType="scouting"
  loadData={loadScoutingData}
  compressData={compressScoutingData} // Custom compression function
  // ... other props
/>
```

## Component: UniversalFountainScanner

### Props Interface

```typescript
interface UniversalFountainScannerProps {
  onBack: () => void;
  onSwitchToGenerator?: () => void;
  accepts: ReceivableData[]; // everything this scanner can receive
  onComplete?: () => void; // "Done" on the last screen; onBack by default
  retryDelay?: number; // ms between camera checks, 50 by default
  onPacketRead?: (read: FountainPacketRead) => void; // used by the speed test
}

interface ReceivableData {
  packetType: string; // "{dataType}_fountain_packet", using the sender's dataType
  title: string;
  completionMessage: string;
  validateData: (data: unknown) => boolean;
  saveData: (data: unknown) => void | Promise<void>;
  getDataSummary: (data: unknown) => string;
  decompressData?: (compressedData: Uint8Array) => unknown;
}
```

The scanner picks the entry in `accepts` that matches the first code. "Received" only appears after `saveData` finishes, including any conflicts the user has to settle first. If it throws, the scanner says the data couldn't be saved.

### Usage Example

```typescript
import { UniversalFountainScanner } from '@/core/components/data-transfer/UniversalFountainScanner';

function MyFountainScanner() {
  const saveMyData = async (data: unknown) => {
    // Validate and save to database
    await db.myTable.bulkAdd(data.entries);
  };

  const validateMyData = (data: unknown) => {
    return data && typeof data === 'object' && 'entries' in data;
  };

  const getDataSummary = (data: unknown) => {
    return `${data.entries.length} entries`;
  };

  return (
    <UniversalFountainScanner
      onBack={() => navigate('/')}
      onSwitchToGenerator={() => setMode('generate')}
      accepts={[
        {
          packetType: 'my-data_fountain_packet',
          title: 'My Data',
          completionMessage: 'My data was imported.',
          saveData: saveMyData,
          validateData: validateMyData,
          getDataSummary,
        },
      ]}
    />
  );
}
```

## Compression Utilities

### shouldUseCompression

```typescript
import { shouldUseCompression } from '@/core/lib/compressionUtils';

const jsonString = JSON.stringify(data);
const useCompression = shouldUseCompression(data, jsonString); // true if > 10KB
```

### compressData / decompressData

```typescript
import { compressData, decompressData } from '@/core/lib/compressionUtils';

// Compress
const compressed = compressData(data);

// Decompress
const original = decompressData<MyDataType>(compressed);
```

### getCompressionStats

```typescript
import { getCompressionStats } from '@/core/lib/compressionUtils';

const stats = getCompressionStats(originalData, compressedData);
console.log(`Compression: ${(100 - stats.compressionRatio * 100).toFixed(1)}%`);
console.log(`QR Codes: ${stats.estimatedQRReduction}`);
```

## Data Flow

### Generation Flow

```
1. Load Data (loadData function)
2. Check Size (shouldUseCompression)
3. Compress (optional - compressData or custom)
4. Encode Binary (TextEncoder)
5. Keep Making Codes (Luby Transform fountain codes)
6. Display QR Codes (until stopped)
```

### Scanning Flow

```
1. Scan QR Code (camera input)
2. Parse Packet (JSON.parse)
3. Validate Type (expectedPacketType)
4. Add to Solver (FountainSolver.add)
5. Check Completion (FountainSolver.isComplete)
6. Reconstruct Data (rebuildFountainData)
7. Decompress (if needed)
8. Validate Data (validateData function)
9. Save Data (saveData function)
10. Show Completion Screen
```

## Packet Structure

Each QR code holds this JSON. The names are short to keep the QR code small.

```typescript
interface CompactFountainPacket {
  t: string; // Type: "{dataType}_fountain_packet"
  s: string; // Session, which changes each time the sender starts
  i: number; // Code number, counting up from 0
  v: 1; // Format version
  d: string; // Base64 of the block, including which source blocks it mixes and a checksum
}
```

The scanner also accepts an older format with full names, such as `sessionId` and `packetId`.

## Performance Characteristics

### Compression Ratios

- **Scouting Data**: ~90% reduction (10KB → 1KB typical)
- **Match Schedules**: ~70% reduction
- **Scout Profiles**: ~60% reduction
- **Generic JSON**: ~50-70% reduction

### QR Code Capacity

- **Per QR Code**: ~2000 bytes (QR_CODE_SIZE_BYTES)
- **Block Size**: 260-620 bytes, set in `getFountainEstimate`
- **Typical Dataset**: 50-100 entries = 5-10 QR codes

### How Missed Codes Are Handled

The sender never repeats a code. It keeps making new ones until it is stopped, so a receiver that misses some just needs the next few. It never has to wait for a particular code to come round again.

- **Sender** (`createCodeStream`): skips any code that adds nothing to the ones before it. A receiver that misses none finishes in the fewest possible codes, which is one per block. After that the sender starts another round, and those codes fill whatever gaps a receiver has. Each code mixes 12 or 13 blocks, which keeps waste low: a 300-code transfer needs about 300 scanned codes, even when many are missed.
- **Receiver** (`FountainSolver`): treats every code as an equation and solves them all together. The decoder in `luby-transform` only solves one block at a time, and can get stuck when it already has enough codes.

Both are in `src/core/lib/fountainSolver.ts`. The progress bar shows how much of the data the scanned codes cover, so 100% always means finished.

If the sender stops and sends the same data again, the receiver carries on. If the data is different, the receiver asks for **Start Over** first, so two transfers are never mixed.

### Performance Optimizations

The scanner component includes several optimizations to ensure smooth operation:

- **Camera Checks**: The scanner looks at the camera picture up to 20 times a second (`retryDelay` of 50 ms). A slower device does fewer checks
- **No Extra Throttle**: The scanner library reports each code once. Ignoring a report wastes that code, so `handleQRScan` must process every one
- **QR Codes Only**: The scanner doesn't look for other barcode types
- **Stable Callback Refs**: `handleQRScan` uses `useCallback` with stable refs pattern to prevent Scanner component re-initialization
- **O(N) Complexity**: Removed O(N log N) sorting operations from the hot path
- **Debug Logging**: Debug logging is completely disabled in production for maximum performance
- **@yudiel/react-qr-scanner 2.6.0**: Older versions ignore `retryDelay` and only check the camera twice a second

### Choosing a playback speed

Speed can be changed while codes are playing. The transfer carries on from the same place. If a receiver misses a lot of codes, choose a slower speed.

The time shown is for a receiver that starts at the first code and misses none. One that misses codes or joins late needs a little longer.

### Speed test

Development builds have a **QR Speed Test** page at `/qr-benchmark`, listed next to Dev Utilities. It sends a fixed random dataset and never touches scouting data.

1. Open the page on two devices. The camera needs `localhost` or HTTPS.
2. On the sending device, choose a test size, select **Send Test Codes** and choose a playback speed.
3. On the receiving device, choose the time between camera checks and select **Scan Test Codes**.
4. Go back to see that device's results. **Copy Results** copies them as JSON.

Compare transfer time first. A faster playback speed isn't better if it misses too many codes. 500 ms between camera checks is how the scanner worked before version 2.6.0.

- **Codes missed** counts codes shown between the first and last read that were never read.
- **Codes that added nothing** counts codes that were read but didn't help. A few are normal, usually fewer than 10.
- **damaged** means the rebuilt data didn't match what was sent.

## Testing

### Testing Strategy

1. **Unit Tests**: Test compression/decompression utilities
2. **Integration Tests**: Test packet generation/reconstruction
3. **E2E Tests**: Test complete transfer workflow
4. **Browser Tests**: Test camera QR scanning
5. **Device Tests**: Test on real mobile devices

### Test Data Generation

```typescript
// Generate test data
const testData = {
  entries: Array.from({ length: 10 }, (_, i) => ({
    id: `test-${i}`,
    field1: `value-${i}`,
    field2: Math.random() * 100,
    // ... more fields
  }))
};
```

## Browser Support

### Generator

- ✅ Chrome/Edge (Desktop + Mobile)
- ✅ Firefox (Desktop + Mobile)
- ✅ Safari (Desktop + Mobile)

### Scanner

- ✅ Chrome/Edge (Desktop + Mobile) - Camera API
- ✅ Firefox (Desktop + Mobile) - Camera API
- ✅ Safari (iOS 14+) - Camera API
- ⚠️ Safari (iOS <14) - Limited camera access

### Required Features

- JavaScript ES6+
- Web Workers (for compression)
- Canvas API (for QR rendering)
- MediaDevices API (for camera scanning)

## Troubleshooting

### "Data too small for fountain codes"

**Problem**: Dataset doesn't meet minimum size requirement

**Solutions**:
- Add more data entries
- Include additional fields
- Combine multiple datasets
- Use standard JSON export instead

### "QR Scanner not working on iOS"

**Problem**: Safari camera permissions

**Solutions**:
1. Check Settings → Safari → Camera = Allow
2. Use HTTPS (required for camera access)
3. Tap "Allow" on camera permission prompt
4. Reload page after granting permission

### "Progress is slow"

**Problem**: Too many codes are being missed

**Solutions**:
1. Choose a slower speed on the sending device
2. Ensure good lighting conditions
3. Hold device steady while scanning
4. Pause and step through the codes one at a time

### "Compression not working"

**Problem**: Custom compression function not being called

**Solutions**:
1. Ensure data size > COMPRESSION_THRESHOLD (10KB)
2. Provide `compressData` prop to generator
3. Check console for compression logs (dev mode)
4. Verify custom compression function signature

## Security Considerations

### Data Validation

Always validate reconstructed data:

```typescript
const validateData = (data: unknown) => {
  // Check structure
  if (!data || typeof data !== 'object') return false;
  
  // Check required fields
  if (!('entries' in data)) return false;
  
  // Check data types
  if (!Array.isArray(data.entries)) return false;
  
  // Validate each entry
  return data.entries.every(isValidEntry);
};
```

### XSS Prevention

- QR data is JSON-parsed (not eval'd)
- All user input is sanitized
- No HTML injection in data fields

### Data Integrity

- Checksum verification on each packet
- Validation before saving
- Error handling for corrupted data

## Possible future improvements

These are ideas, not planned work:

- move heavier compression work off the main thread
- support multi-dataset import sessions
- add transfer history or interrupted-session recovery
- improve preview and validation before import
- explore other transport options only if they preserve the offline-first baseline

## Best Practices

1. **Test on Real Devices**: QR scanning behaves differently on mobile
2. **Good Lighting**: Ensure adequate lighting for camera scanning
3. **Steady Hands**: Hold device steady while scanning
4. **Clean Screen**: Ensure QR code display is clear
5. **Error Handling**: Always validate and handle errors gracefully
6. **User Feedback**: Show clear progress and status indicators
7. **Compression Testing**: Test with real-world dataset sizes
8. **Browser Testing**: Test on target browsers (especially Safari iOS)

## Integration with Game Implementations

Game implementations should:

1. Create wrapper components for specific data types
2. Provide custom compression functions (optional)
3. Implement data validation logic
4. Handle conflict resolution (for duplicate data)
5. Provide user-friendly error messages

Example integration:

```typescript
// Game-specific wrapper
export function ScoutingDataFountainGenerator() {
  return (
    <UniversalFountainGenerator
      dataType="scouting"
      loadData={loadScoutingData}
      compressData={compressScoutingData}
      title="Generate Scouting Data QR Codes"
      description="Transfer scouting data between devices"
      noDataMessage="No scouting data found. Scout some matches first!"
      onBack={() => navigate('/transfer')}
    />
  );
}
```

## Framework Philosophy

**Keep it Generic:**
- No game-specific field names in core components
- All customization via props/callbacks
- Compression is optional and customizable
- Validation is delegated to game implementation

**Make it Reusable:**
- Single generator/scanner for all data types
- Common compression utilities
- Consistent UI patterns
- Clear prop interfaces

**Ensure Reliability:**
- Fountain codes handle packet loss
- New codes keep coming until the transfer completes
- Progress tracking shows status
- Error handling at every step

---
