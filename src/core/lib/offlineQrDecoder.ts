import { setZXingModuleOverrides } from '@yudiel/react-qr-scanner';
import decoderUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

/**
 * Loads the QR decoder from the app instead of a public CDN, which is the scanner's default.
 * The service worker stores it with the rest of the app, so scanning works with no internet.
 */
export function configureOfflineQrDecoder(): void {
  setZXingModuleOverrides({
    locateFile: (path: string, prefix: string) =>
      path.endsWith('.wasm') ? decoderUrl : prefix + path,
  });
}
