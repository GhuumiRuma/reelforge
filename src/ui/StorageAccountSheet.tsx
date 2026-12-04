import { Check, CloudUpload as CloudUploadIcon, FileUp, Link, ShieldCheck, Unplug } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  CloudStorageError,
  disconnectCloudStorage,
  parseAzureContainerUrl,
  readCloudConnection,
  saveCloudConnection,
  testCloudConnection,
  uploadAzureBlob,
  type AzureBlobConnection,
  type CloudUpload,
} from '../lib/cloudStorage';
import { pickFiles } from '../lib/device';
import { haptic } from '../lib/haptics';
import { formatBytes } from '../lib/util';
import { toast } from '../state/store';
import { Progress, Sheet, Toggle } from './common';

interface Props {
  onClose: () => void;
}

interface UploadState {
  index: number;
  count: number;
  name: string;
  uploaded: number;
  total: number;
}

const errorText = (error: unknown): string =>
  error instanceof CloudStorageError ? error.message : error instanceof Error ? error.message : 'Could not finish the connection. Try again.';

const expires = (time: number) =>
  new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const appOrigin = typeof window === 'undefined' ? 'the ReelForge origin' : window.location.origin;

/** Connects an Azure Blob container and exposes explicit, cancellable file uploads. */
export function StorageAccountSheet({ onClose }: Props) {
  const [connection, setConnection] = useState<AzureBlobConnection | null>(() => readCloudConnection());
  const [sasUrl, setSasUrl] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upload, setUpload] = useState<UploadState | null>(null);
  const [uploaded, setUploaded] = useState<CloudUpload[]>([]);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);

  /** Verifies the signed container and only then saves its bearer URL. */
  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    if (controller.current) return;
    setError(null);
    const abort = new AbortController();
    controller.current = abort;
    setBusy('Connecting to Azure…');
    try {
      const parsed = parseAzureContainerUrl(sasUrl);
      await testCloudConnection(parsed, abort.signal);
      const saved = saveCloudConnection(parsed, remember);
      if (mounted.current) {
        setConnection(saved);
        setSasUrl('');
      }
      toast('Storage account connected', 'success');
      haptic('light');
    } catch (caught) {
      if ((caught as { name?: string } | null)?.name !== 'AbortError' && mounted.current) setError(errorText(caught));
    } finally {
      controller.current = null;
      if (mounted.current) setBusy(null);
    }
  };

  /** Picks files inside the gesture and uploads them sequentially with aggregate progress. */
  const chooseFiles = () => {
    if (!connection || controller.current) return;
    void pickFiles('*/*').then((files) => {
      if (!files.length || !mounted.current) return;
      void sendFiles(files);
    });
  };

  const sendFiles = async (files: File[]) => {
    if (!connection || controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setError(null);
    setUploaded([]);
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    let completedBytes = 0;
    const completed: CloudUpload[] = [];
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        setUpload({ index: index + 1, count: files.length, name: file.name, uploaded: completedBytes, total: totalBytes });
        setBusy(`Uploading ${file.name}…`);
        const result = await uploadAzureBlob(connection, file, file.name, {
          signal: abort.signal,
          onProgress: ({ uploaded: fileBytes }) => {
            if (!mounted.current) return;
            setUpload({ index: index + 1, count: files.length, name: file.name, uploaded: completedBytes + fileBytes, total: totalBytes });
          },
        });
        completed.push(result);
        completedBytes += file.size;
      }
      if (mounted.current) setUploaded(completed);
      toast(`${files.length === 1 ? 'File' : `${files.length} files`} uploaded to Azure`, 'success');
      haptic('medium');
    } catch (caught) {
      if (mounted.current) {
        setUploaded(completed);
        if ((caught as { name?: string } | null)?.name !== 'AbortError') setError(errorText(caught));
        else if (completed.length > 0) {
          toast(`${completed.length} ${completed.length === 1 ? 'file was' : 'files were'} uploaded before the stop`);
        }
      }
    } finally {
      controller.current = null;
      if (mounted.current) {
        setBusy(null);
        setUpload(null);
      }
    }
  };

  const cancel = () => {
    controller.current?.abort();
    setBusy('Stopping…');
  };

  const disconnect = () => {
    try {
      disconnectCloudStorage();
      setConnection(null);
      setUploaded([]);
      setError(null);
      toast('Storage connection removed from this device');
    } catch (caught) {
      setError(errorText(caught));
    }
  };

  return (
    <Sheet
      title={connection ? 'Storage account' : 'Connect storage account'}
      onClose={onClose}
      tall
      closeIcon="x"
      busy={busy ? (busy === 'Stopping…' ? busy : `${busy} Keep this screen open or tap Cancel.`) : null}
    >
      {!connection ? (
        <form className="storage-connect" onSubmit={(event) => void connect(event)}>
          <div className="storage-provider">
            <span className="settings-storage-icon" aria-hidden>
              <CloudUploadIcon size={24} />
            </span>
            <span>
              <b>Azure Blob Storage</b>
              <small>Upload only when you choose a file or back up.</small>
            </span>
          </div>

          <label className="field">
            <span className="field-label">Container SAS URL</span>
            <input
              className="input"
              type="password"
              value={sasUrl}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://account.blob.core.windows.net/backups?…"
              aria-invalid={!!error}
              disabled={!!busy}
              onChange={(event) => {
                setSasUrl(event.target.value);
                setError(null);
              }}
            />
          </label>

          <Toggle
            checked={remember}
            onChange={setRemember}
            disabled={!!busy}
            label="Remember on this device"
            hint="Otherwise the connection lasts only for this app session."
          />

          <div className="storage-help">
            <b>Use a limited container SAS</b>
            <p>In Azure, generate the URL for one existing container with Read, Create and Write permissions. Do not paste an account key.</p>
            <p>The signed URL is never included in a ReelForge backup. If you remember it, anyone who can access this app's local site data may be able to use it until it expires.</p>
            <details>
              <summary>Browser upload requirements</summary>
              <p>
                Add <code>{appOrigin}</code> to the Azure container's CORS origins and allow GET, HEAD, PUT and OPTIONS. Set allowed headers to <code>*</code>. Android uses its native network connection and does not need CORS.
              </p>
            </details>
          </div>

          {error && <p className="error-text" role="alert">{error}</p>}
          {!busy ? (
            <button className="primary-btn block" type="submit" disabled={!sasUrl.trim()}>
              <Link size={20} aria-hidden />
              Test and connect
            </button>
          ) : (
            <button className="secondary-btn block" type="button" disabled={busy === 'Stopping…'} onClick={cancel}>
              Cancel connection
            </button>
          )}
        </form>
      ) : (
        <>
          <div className="storage-connected">
            <span className="storage-connected-icon" aria-hidden>
              <ShieldCheck size={24} />
            </span>
            <div>
              <b>Connected to Azure Blob Storage</b>
              <p>{connection.account}/{connection.container}</p>
              <small>Expires {expires(connection.expiresAt)}</small>
            </div>
            <span className="connection-state">
              <Check size={15} aria-hidden />
              Connected
            </span>
          </div>

          <p className="note">
            ReelForge writes only to this container and only after you confirm an upload. Disconnecting removes the saved URL here; revoke the SAS in Azure to disable copies held elsewhere.
          </p>

          {upload && (
            <div className="storage-upload-state" role="status">
              <div>
                <b>{busy}</b>
                <span>{upload.index} of {upload.count} · {formatBytes(upload.uploaded)} / {formatBytes(upload.total)}</span>
              </div>
              <Progress value={upload.total ? upload.uploaded / upload.total : null} label="Upload progress" />
              <p className="note">Keep ReelForge open with the screen on until the upload finishes.</p>
            </div>
          )}

          {error && <p className="error-text" role="alert">{error}</p>}

          {uploaded.length > 0 && (
            <div className="upload-results">
              <b>Uploaded to {connection.container}</b>
              {uploaded.map((item) => (
                <p key={item.blobName}>
                  <FileUp size={16} aria-hidden />
                  <span>{item.blobName.split('/').at(-1)}</span>
                  <small>{formatBytes(item.size)}</small>
                </p>
              ))}
            </div>
          )}

          {!busy ? (
            <>
              <button className="primary-btn block" onClick={chooseFiles}>
                <CloudUploadIcon size={20} aria-hidden />
                Upload files
              </button>
              <button className="text-btn danger" onClick={disconnect}>
                <Unplug size={18} aria-hidden />
                Disconnect
              </button>
            </>
          ) : (
            <button className="secondary-btn block" disabled={busy === 'Stopping…'} onClick={cancel}>
              Cancel upload
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}
