import { ScanQrCode } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isLibrarySetupCode } from './libraryConnect';

// The Barcode Detection API isn't in TypeScript's DOM types yet. Android WebView has it from version 83.
interface Detector { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> }
interface DetectorClass {
  new (options: { formats: string[] }): Detector;
  getSupportedFormats?(): Promise<string[]>;
}
const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;

/** Whether this device can read a QR code from its camera. */
export async function canScanQr(): Promise<boolean> {
  const Barcode = detectorClass();
  if (!Barcode || typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getUserMedia !== 'function') return false;
  try { return !Barcode.getSupportedFormats || (await Barcode.getSupportedFormats()).includes('qr_code'); }
  catch { return false; }
}

interface Props { disabled?: boolean; onScan: (code: string) => void }

/**
 * Reads the setup code from the QR on Stream Studio's Cloud library page with the back camera. Hidden where the
 * camera can't read QR codes; pasting the code always works.
 */
export function LibraryScanButton({ disabled, onScan }: Props) {
  const [supported, setSupported] = useState(false);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  // The parent passes a new callback on every render; the camera must not restart for it.
  const scanned = useRef(onScan);
  scanned.current = onScan;

  useEffect(() => {
    let alive = true;
    void canScanQr().then((ok) => { if (alive) setSupported(ok); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const Barcode = detectorClass();
    if (!open || !Barcode) return;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detector = new Barcode({ formats: ['qr_code'] });
    const tick = async () => {
      const element = video.current;
      if (stopped) return;
      if (element && element.readyState >= 2) {
        try {
          for (const { rawValue } of await detector.detect(element)) {
            if (stopped) return;
            if (isLibrarySetupCode(rawValue)) {
              stopped = true;
              setOpen(false);
              scanned.current(rawValue.trim());
              return;
            }
            setMessage("That QR code isn't a Stream Studio setup code. Scan the one under Use this library in ReelForge.");
          }
        } catch { /* The detector can fail on a frame; try the next one. */ }
      }
      if (!stopped) timer = setTimeout(() => void tick(), 200);
    };
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then((media) => {
      if (stopped) { media.getTracks().forEach((track) => track.stop()); return; }
      stream = media;
      if (video.current) {
        video.current.srcObject = media;
        void video.current.play().catch(() => {});
      }
      void tick();
    }).catch((error: unknown) => {
      if (stopped) return;
      setMessage((error as { name?: string })?.name === 'NotAllowedError'
        ? 'Allow camera access to scan, or paste the setup code instead.'
        : 'Could not open the camera. Paste the setup code instead.');
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      if (video.current) video.current.srcObject = null;
    };
  }, [open]);

  if (!supported) return null;
  if (!open) {
    return (
      <button type="button" className="secondary-btn block" disabled={disabled} onClick={() => { setMessage(null); setOpen(true); }}>
        <ScanQrCode size={20} aria-hidden />Scan setup QR code
      </button>
    );
  }
  return (
    <div className="exp-scan" role="group" aria-label="Scan setup QR code">
      <video ref={video} className="exp-scan-video" muted playsInline autoPlay aria-label="Camera preview" />
      <p className="note" role="status">{message ?? "Point the camera at the QR code on Stream Studio's Cloud library page."}</p>
      <button type="button" className="secondary-btn block" onClick={() => setOpen(false)}>Cancel scan</button>
    </div>
  );
}
