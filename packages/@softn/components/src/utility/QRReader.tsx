/**
 * QRReader Component
 *
 * Camera-based QR code scanner wrapping @yudiel/react-qr-scanner.
 * Provides a simplified API with onScan callback, facing mode, and sizing.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isCapabilityAllowed, useAppActive, useCapability } from '@softn/core';
import { prepareZXingModule, Scanner, type IDetectedBarcode } from '@yudiel/react-qr-scanner';
// The decoder, served by the host's own build rather than a CDN. The scanner
// decodes with zxing-wasm, whose loader fetched the .wasm from jsDelivr the
// first time a frame was scanned: a request to a third party that the app's
// `net` permission never covered — made for an app granted only `qr` or
// `camera`, or one whose `allowed_hosts` names nothing like it. Resolved as a
// bundler asset (`?url`), so the file ships with the host and is fetched from
// its origin. It is the reader build barcode-detector itself imports.
import zxingReaderWasm from 'zxing-wasm/reader/zxing_reader.wasm?url';

prepareZXingModule({
  overrides: {
    locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? zxingReaderWasm : prefix + path),
  },
});

/** What the scanner is handed that never changes: one object each, for the reason at `handleScan`. */
const SCAN_FORMATS: ['qr_code'] = ['qr_code'];
const SCANNER_PARTS = { finder: true, torch: false };
const SCANNER_STYLES = {
  container: { width: '100%', height: '100%' },
  video: { width: '100%', height: '100%', objectFit: 'cover' as const },
};

/**
 * Fetch the decoder now rather than on the first scan, so a host's service
 * worker holds it: an app installed for offline use scans offline.
 */
export async function preloadQrDecoder(init: RequestInit = {}): Promise<void> {
  const response = await fetch(zxingReaderWasm, { credentials: 'same-origin', ...init });
  if (!response.ok) throw new Error(`The QR decoder answered ${response.status}`);
  await response.arrayBuffer();
}

export interface QRReaderProps {
  /** Callback fired when a QR code is detected */
  onScan?: (data: string) => void;
  /** Camera facing mode (default 'environment') */
  facing?: 'user' | 'environment';
  /** Video width in pixels (default 640) */
  width?: number;
  /** Video height in pixels (default 480) */
  height?: number;
  /** Whether the scanner is active (default true) */
  active?: boolean;
  /** Inline styles */
  style?: React.CSSProperties;
}

export function QRReader({
  onScan,
  facing = 'environment',
  width = 640,
  height = 480,
  active = true,
  style,
}: QRReaderProps): React.ReactElement {
  // Same exposure as <Camera>: the scanner opens the camera itself, from its
  // own mount, and permission.json says nothing about it. Held on the host's
  // published decision: either the `qr` capability — reading codes is what it
  // declares — or `camera` lets the scanner open the device. It mounts on the
  // render that follows the grant, with no reload.
  const appShown = useAppActive();
  const [pageVisible, setPageVisible] = useState(
    () => typeof document === 'undefined' || document.visibilityState !== 'hidden'
  );
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => setPageVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  const qrGrant = useCapability('qr');
  const cameraGrant = useCapability('camera');
  const scannerAllowed = isCapabilityAllowed(qrGrant) || isCapabilityAllowed(cameraGrant);
  const consentPending = !scannerAllowed && (qrGrant === 'pending' || cameraGrant === 'pending');
  const refusal = consentPending
    ? 'Scanning stays off until you choose Allow in the permission bar at the top of this app.'
    : !scannerAllowed
      ? 'This app has not declared camera or QR access. Its permission.json needs { "qr": { "enabled": true } }.'
      : null;

  const lastScanRef = useRef<string>('');
  const lastScanTimeRef = useRef<number>(0);

  // Everything the scanner is handed stays the same object while what it says
  // does: the scanner restarts its scan loop when its handler, constraints or
  // formats change, and a restart forgets the code in view, so the page's new
  // handler on each redraw (typing a quantity beside it) reported a code still
  // in front of the camera again, once past the two-second debounce.
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const handleScan = useCallback((detectedCodes: IDetectedBarcode[]) => {
    if (detectedCodes.length === 0) return;
    const value = detectedCodes[0].rawValue;
    if (!value) return;

    // Debounce: don't fire the same code within 2 seconds
    const now = Date.now();
    if (value !== lastScanRef.current || now - lastScanTimeRef.current > 2000) {
      lastScanRef.current = value;
      lastScanTimeRef.current = now;
      onScanRef.current?.(value);
    }
  }, []);
  const constraints = useMemo(
    () => ({ facingMode: facing, width: { ideal: width }, height: { ideal: height } }),
    [facing, width, height]
  );

  const frameStyle: React.CSSProperties = {
    width,
    height,
    overflow: 'hidden',
    borderRadius: '0.5rem',
    backgroundColor: '#000',
    ...style,
  };

  // Not rendered at all, rather than rendered `paused`: pausing stops the
  // decode, not the stream, so the scanner would still have opened the camera.
  if (refusal !== null) {
    return (
      <div style={frameStyle}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: '100%',
            padding: '1rem',
            textAlign: 'center',
            color: '#a1a1aa',
            fontSize: '0.875rem',
            lineHeight: 1.5,
          }}
        >
          {refusal}
        </div>
      </div>
    );
  }

  // Unmount <Scanner> whenever inactive or backgrounded (not just `paused`), because pausing
  // only stops decoding while keeping the live camera MediaStream open.
  const scannerRunning = active && appShown && pageVisible;

  return (
    <div style={frameStyle}>
      {scannerRunning ? (
        <Scanner
          onScan={handleScan}
          paused={false}
          formats={SCAN_FORMATS}
          constraints={constraints}
          components={SCANNER_PARTS}
          styles={SCANNER_STYLES}
          scanDelay={100}
          sound={false}
        />
      ) : null}
    </div>
  );
}

export default QRReader;
