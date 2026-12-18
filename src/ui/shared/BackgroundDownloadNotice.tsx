import { CircleCheck, Download, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  canBackgroundDownload,
  cancelBackgroundDownload,
  discardBackgroundDownload,
  listBackgroundDownloads,
  type BackgroundDownloadJob,
} from '../../lib/platform/backgroundDownload';
import { openStudio } from '../../lib/navigation/route';
import { formatBytes } from '../../lib/shared/util';
import { toast } from '../../state/editor/store';
import { Progress } from './common';

/**
 * Shows the most relevant system-owned download on Home.
 *
 * DownloadManager is polled while the WebView is alive; completed metadata and files otherwise
 * remain in native storage for the next launch without keeping a React route mounted.
 */
export function BackgroundDownloadNotice() {
  const [job, setJob] = useState<BackgroundDownloadJob | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    if (!canBackgroundDownload()) return;
    let live = true;
    let checking = false;
    let reportedError = false;
    const refresh = async () => {
      if (checking || !live) return;
      checking = true;
      try {
        const jobs = await listBackgroundDownloads();
        if (!live) return;
        setJob(
          jobs.find((item) => item.status === 'downloading' || item.status === 'pending') ??
            jobs.find((item) => item.status === 'completed') ??
            jobs.find((item) => item.status === 'failed') ??
            null,
        );
        reportedError = false;
      } catch (err) {
        if (!reportedError) console.error('Could not check background downloads', err);
        reportedError = true;
        if (live) setJob(null);
      } finally {
        checking = false;
      }
    };
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    document.addEventListener('visibilitychange', visible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  if (!job) return null;

  const remove = async (cancel: boolean) => {
    setWorking(true);
    try {
      if (cancel) await cancelBackgroundDownload(job.id);
      else await discardBackgroundDownload(job.id);
      setJob(null);
    } catch (err) {
      console.error('Could not clear the background download', err);
      toast('Could not stop that download. Try again.', 'error');
    } finally {
      setWorking(false);
    }
  };

  if (job.status === 'completed')
    return (
      <div className="notice" role="status">
        <CircleCheck size={20} aria-hidden />
        <div className="body">
          <b>Download ready</b>
          <p>{job.title} is on this device and ready to use in Clip studio.</p>
          <div className="notice-actions">
            <button className="secondary-btn" onClick={openStudio}>
              Open Clip studio
            </button>
            <button className="text-btn" disabled={working} onClick={() => void remove(false)}>
              Dismiss
            </button>
          </div>
        </div>
      </div>
    );

  if (job.status === 'failed')
    return (
      <div className="notice" role="alert">
        <TriangleAlert size={20} aria-hidden />
        <div className="body">
          <b>Download stopped</b>
          <p>{job.error || 'Reelly? could not finish this download.'}</p>
          <button className="text-btn" disabled={working} onClick={() => void remove(false)}>
            Dismiss
          </button>
        </div>
      </div>
    );

  return (
    <div className="notice" role="status">
      {job.progress === null ? <LoaderCircle className="spin" size={20} aria-hidden /> : <Download size={20} aria-hidden />}
      <div className="body">
        <b>Downloading in the background</b>
        <p>
          {job.title}
          {job.downloadedBytes > 0 && ` · ${formatBytes(job.downloadedBytes)}`}
        </p>
        <Progress value={job.progress} label={job.label} />
        <button className="text-btn" disabled={working} onClick={() => void remove(true)}>
          Cancel download
        </button>
      </div>
    </div>
  );
}
