import { useEffect, useRef, useState } from 'react';
import { subjectMatte, SUBJECT_SAMPLE_RATE, subjectMatteKey } from '../../engine/background/background';
import { errorMessage } from '../../lib/shared/errors';
import { uid } from '../../lib/shared/util';
import { Sheet, Toggle } from '../shared/common';
import { confirmDialog } from '../shared/dialog';

export function CameraSnippet({ onClose, onTake }: {
  onClose: () => void;
  onTake: (blob: Blob, cutout: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const [phase, setPhase] = useState<'opening' | 'ready' | 'recording' | 'finishing' | 'failed'>('opening');
  const [error, setError] = useState('');
  const [cutout, setCutout] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewStatus, setPreviewStatus] = useState('');
  const cutoutRef = useRef(false);

  useEffect(() => {
    let active = true;
    const release = () => {
      stream.current?.getTracks().forEach(track => track.stop());
      stream.current = null;
    };
    async function open() {
      try {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
          throw new Error('Camera recording is unavailable here. Choose a video from your device instead.');
        }
        const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: true });
        if (!active) {
          media.getTracks().forEach(track => track.stop());
          return;
        }
        stream.current = media;
        const player = video.current!;
        player.srcObject = media;
        await player.play();
        if (active) setPhase('ready');
      } catch (e) {
        if (!active) return;
        release();
        setError(e instanceof Error && e.name === 'NotAllowedError'
          ? 'Allow camera and microphone access, then reopen the recorder.'
          : errorMessage(e, 'Could not open the camera.'));
        setPhase('failed');
      }
    }
    void open();
    return () => {
      active = false;
      const rec = recorder.current;
      if (rec) {
        rec.onstop = rec.onerror = rec.ondataavailable = null;
        if (rec.state !== 'inactive') rec.stop();
      }
      release();
    };
  }, []);

  useEffect(() => {
    if (!cutout) return;
    const ctl = new AbortController();
    const frame = document.createElement('canvas');
    const key = uid('camera_');
    let sequence = 0;
    let timer: ReturnType<typeof setTimeout>;
    // Analyze one snapshot at a time; composite against that same frame, not the moving camera.
    async function sample() {
      const player = video.current;
      const output = canvas.current;
      if (!player || !output || ctl.signal.aborted) return;
      try {
        if (player.readyState >= 2 && player.videoWidth) {
          const scale = Math.min(1, 512 / Math.max(player.videoWidth, player.videoHeight));
          frame.width = Math.max(1, Math.round(player.videoWidth * scale));
          frame.height = Math.max(1, Math.round(player.videoHeight * scale));
          const ctx = frame.getContext('2d', { willReadFrequently: true });
          const display = output.getContext('2d');
          if (!ctx || !display) throw new Error('Live cutout is unavailable on this device.');
          ctx.drawImage(player, 0, 0, frame.width, frame.height);
          const matte = await subjectMatte(subjectMatteKey(key, sequence++ / SUBJECT_SAMPLE_RATE), frame, {
            signal: ctl.signal,
            onProgress: status => {
              if (!ctl.signal.aborted && status.phase === 'download') setPreviewStatus('Downloading the cutout model…');
            },
          });
          if (ctl.signal.aborted) return;
          const pixels = ctx.getImageData(0, 0, frame.width, frame.height);
          ctx.drawImage(matte.source, 0, 0, frame.width, frame.height);
          const mask = ctx.getImageData(0, 0, frame.width, frame.height).data;
          for (let i = 0; i < pixels.data.length; i += 4) pixels.data[i + 3] = mask[i];
          output.width = frame.width;
          output.height = frame.height;
          display.putImageData(pixels, 0, 0);
          setPreviewReady(true);
          setPreviewStatus('');
        }
        timer = setTimeout(() => void sample(), 1000 / SUBJECT_SAMPLE_RATE);
      } catch (e) {
        if (ctl.signal.aborted) return;
        setError(errorMessage(e, 'Live cutout failed.'));
        toggle(false);
      }
    }
    void sample();
    return () => { ctl.abort(); clearTimeout(timer); };
  }, [cutout]);

  function toggle(value: boolean) {
    cutoutRef.current = value;
    setCutout(value);
    setPreviewReady(false);
    setPreviewStatus(value ? 'Preparing live cutout…' : '');
  }

  function record() {
    if (!stream.current || phase !== 'ready') return;
    try {
      const rec = new MediaRecorder(stream.current);
      const chunks: Blob[] = [];
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onerror = () => {
        rec.onstop = null;
        stream.current?.getTracks().forEach(track => track.stop());
        toggle(false);
        setError('The recording was interrupted. Close the recorder and try again.');
        setPhase('failed');
      };
      rec.onstop = () => {
        const blob = new Blob(chunks, { type: rec.mimeType || chunks[0]?.type });
        if (blob.size) onTake(blob, cutoutRef.current);
        else { setError('No video was recorded. Try a longer take.'); setPhase('ready'); }
      };
      rec.start(500);
      recorder.current = rec;
      setPhase('recording');
    } catch (e) {
      setError(errorMessage(e, 'Could not start recording.'));
    }
  }

  return (
    <Sheet title="Record video snippet" tall closeIcon="x" onClose={async () => {
      if (phase === 'recording' && !await confirmDialog({
        title: 'Discard this recording?', message: 'Close without using this take.', confirm: 'Discard', danger: true,
      })) return false;
      onClose();
    }}>
      <div className="camera-monitor">
        <video ref={video} muted playsInline aria-label="Camera preview" />
        {cutout && <canvas ref={canvas} hidden={!previewReady} aria-label="Live subject cutout" />}
      </div>
      <Toggle label="Auto cutout" hint="Preview the person without the background. You can change this after recording."
        checked={cutout} disabled={phase !== 'ready' && phase !== 'recording'} onChange={v => { setError(''); toggle(v); }} />
      <p className="note" role="status">{[phase === 'opening' ? 'Opening camera and microphone…' : phase === 'recording' ? 'Recording video and sound.' : '', previewStatus].filter(Boolean).join(' ')}</p>
      {error && <p role="alert">{error}</p>}
      {phase === 'recording'
        ? <button className="primary-btn block" onClick={() => { setPhase('finishing'); recorder.current?.stop(); }}>Stop and use video</button>
        : <button className="primary-btn block" disabled={phase !== 'ready'} onClick={record}>Start recording</button>}
    </Sheet>
  );
}
