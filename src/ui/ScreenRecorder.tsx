import { useEffect, useRef, useState } from 'react';
import { backRewinding, backTargetDepth, whenBackStackClear } from '../lib/navigation/back';
import { openStudioSource } from '../lib/navigation/route';
import { isNative } from '../lib/platform/native';
import { toast } from '../state/editor/store';

/** Lives above routes so a recording can continue while navigating inside Reelly?. */
export function ScreenRecorder() {
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const starting = useRef(false);
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    let disposed = false;
    let cancelHandoff: (() => void) | undefined;
    const start = () => {
      if (starting.current || recorder.current || cancelHandoff) return;
      if (isNative() || !navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === 'undefined') {
        toast('Screen recording is not available on this device. Use your device screen recorder and import the file into AssetAndy.', 'error');
        return;
      }
      starting.current = true;
      void navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((capture) => {
        if (disposed) {
          capture.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.current = capture;
        const chunks: Blob[] = [];
        const next = new MediaRecorder(capture);
        recorder.current = next;
        let failed = false;
        next.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        next.onerror = () => {
          failed = true;
          toast('Screen recording failed. Try again.', 'error');
        };
        next.onstop = () => {
          capture.getTracks().forEach((track) => track.stop());
          stream.current = null;
          recorder.current = null;
          setRecording(false);
          if (!failed && chunks.length) {
            const type = next.mimeType || chunks[0].type || 'video/webm';
            const ext = type.includes('mp4') ? 'mp4' : 'webm';
            const file = new File(chunks, `Screen recording.${ext}`, { type });
            if (backTargetDepth() || backRewinding()) {
              toast('Recording ready. AssetAndy will open when you close this view.', 'info');
            }
            cancelHandoff = whenBackStackClear(() => {
              cancelHandoff = undefined;
              openStudioSource(file, 'screen');
            });
          } else if (!failed) toast('The screen recording was empty.', 'error');
        };
        capture.getVideoTracks()[0].addEventListener('ended', () => {
          if (next.state !== 'inactive') next.stop();
        }, { once: true });
        next.start(1000);
        setRecording(true);
      }).catch((error: unknown) => {
        stream.current?.getTracks().forEach((track) => track.stop());
        stream.current = null;
        recorder.current = null;
        if (disposed) return;
        if (error instanceof Error && error.name === 'NotAllowedError') {
          toast('Screen sharing was cancelled or not allowed.', 'error');
        } else {
          console.error('Could not start screen recording', error);
          toast('Could not start screen recording.', 'error');
        }
      }).finally(() => { starting.current = false; });
    };
    window.addEventListener('reelforgeRecordScreen', start);
    return () => {
      disposed = true;
      cancelHandoff?.();
      window.removeEventListener('reelforgeRecordScreen', start);
      if (recorder.current) {
        recorder.current.onstop = null;
        if (recorder.current.state !== 'inactive') recorder.current.stop();
        recorder.current = null;
      }
      stream.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  if (!recording) return null;
  return (
    <div className="screen-recording" role="status">
      <span>Recording screen</span>
      <button className="text-btn accent" onClick={() => {
        if (recorder.current?.state === 'recording') recorder.current.stop();
      }}>Stop and use</button>
    </div>
  );
}
