import { Check, CloudUpload as CloudUploadIcon, FileUp, FolderOpen, Link, ShieldCheck, Unplug } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  CloudStorageError,
  connectMicrosoftStorage,
  disconnectCloudStorage,
  parseAzureContainerUrl,
  readCloudConnection,
  readMicrosoftStorageSettings,
  saveCloudConnection,
  testCloudConnection,
  uploadAzureBlob,
  type AzureBlobConnection,
  type CloudUpload,
} from '../lib/cloudStorage';
import { supportsMicrosoftStorage } from '../lib/azureIdentity';
import { pickFiles } from '../lib/device';
import { haptic } from '../lib/haptics';
import { formatBytes } from '../lib/util';
import { toast } from '../state/store';
import { Progress, Sheet, Toggle } from './common';

interface Props {
  onClose: () => void;
  /** Opens the file explorer; the caller closes this sheet first. Omit it to hide the button. */
  onBrowse?: () => void;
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

/** Connects an Azure Blob container, opens its file explorer, and exposes explicit, cancellable file uploads. */
export function StorageAccountSheet({ onClose, onBrowse }: Props) {
  const [connection, setConnection] = useState<AzureBlobConnection | null>(() => readCloudConnection());
  const [method, setMethod] = useState<'microsoft' | 'sas'>(() => supportsMicrosoftStorage() ? 'microsoft' : 'sas');
  const [settings, setSettings] = useState(() => readMicrosoftStorageSettings() ?? { tenantId: '', clientId: '', containerUrl: '' });
  const [sasUrl, setSasUrl] = useState('');
  const [remember, setRemember] = useState(() => supportsMicrosoftStorage() && readMicrosoftStorageSettings() !== null);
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

  /** Verifies storage access before exposing a connected session. */
  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    if (controller.current) return;
    setError(null);
    const abort = new AbortController();
    controller.current = abort;
    setBusy('Connecting to Azure…');
    try {
      let saved: AzureBlobConnection;
      if (method === 'microsoft') {
        setBusy('Opening Microsoft sign-in…');
        saved = await connectMicrosoftStorage(settings, remember, abort.signal);
      } else {
        const parsed = parseAzureContainerUrl(sasUrl);
        await testCloudConnection(parsed, abort.signal);
        saved = saveCloudConnection(parsed, remember);
      }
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

  const disconnect = async () => {
    try {
      setBusy('Disconnecting…');
      await disconnectCloudStorage();
      setConnection(null);
      setUploaded([]);
      setError(null);
      toast('Storage connection removed from this device');
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  return (
    <Sheet
      title={connection ? 'Storage account' : 'Connect storage account'}
      onClose={onClose}
      tall
      closeIcon="x"
      busy={busy === 'Opening Microsoft sign-in…'
        ? 'Complete sign-in in your browser, then return to ReelForge.'
        : busy ? (busy === 'Stopping…' || busy === 'Disconnecting…' ? busy : `${busy} Keep this screen open or tap Cancel.`) : null}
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

          {supportsMicrosoftStorage() && (
            <label className="field">
              <span className="field-label">Connection method</span>
              <select className="input" value={method} disabled={!!busy} onChange={(event) => {
                setMethod(event.target.value === 'microsoft' ? 'microsoft' : 'sas');
                setRemember(false);
                setError(null);
              }}>
                <option value="microsoft">Microsoft sign-in</option>
                <option value="sas">Container SAS URL</option>
              </select>
            </label>
          )}

          {method === 'microsoft' ? (
            <>
              <label className="field">
                <span className="field-label">Container URL</span>
                <input className="input" type="url" required autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  placeholder="https://account.blob.core.windows.net/container"
                  disabled={!!busy} value={settings.containerUrl}
                  onChange={(event) => { setSettings({ ...settings, containerUrl: event.target.value }); setError(null); }} />
              </label>
              <label className="field">
                <span className="field-label">Directory (tenant) ID</span>
                <input className="input" required autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  disabled={!!busy} value={settings.tenantId}
                  onChange={(event) => { setSettings({ ...settings, tenantId: event.target.value }); setError(null); }} />
              </label>
              <label className="field">
                <span className="field-label">Application (client) ID</span>
                <input className="input" required autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  disabled={!!busy} value={settings.clientId}
                  onChange={(event) => { setSettings({ ...settings, clientId: event.target.value }); setError(null); }} />
              </label>
            </>
          ) : <label className="field">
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
          </label>}

          <Toggle
            checked={remember}
            onChange={setRemember}
            disabled={!!busy}
            label={method === 'microsoft' ? 'Remember connection details' : 'Remember on this device'}
            hint={method === 'microsoft' ? 'Saves only the IDs and container URL. Sign in again after closing the app.' : 'Otherwise the connection lasts only for this app session.'}
          />

          {method === 'microsoft' ? (
            <div className="storage-help">
              <b>Use your Microsoft account</b>
              <p>Your browser handles sign-in. No password, client secret or SAS is stored in ReelForge. Microsoft tokens stay in memory and refresh while the app is running.</p>
              <p>Your signed-in user or group needs <b>Storage Blob Data Contributor</b> on this container. The ordinary Contributor role and permissions assigned only to the app do not grant your user blob access.</p>
              <details>
                <summary>Azure app registration setup</summary>
                <p>Under Authentication, add a Mobile and desktop applications redirect URI for the app you use:</p>
                <p>ReelForge: <code>io.github.monicariverawork.reelforge://oauth2redirect</code></p>
                <p>Experimental: <code>io.github.monicariverawork.reelforge.experimental://oauth2redirect</code></p>
                <p>Add the Azure Storage delegated permission <code>user_impersonation</code> and grant consent if your tenant requires it. Do not create a client secret.</p>
              </details>
            </div>
          ) : <div className="storage-help">
            <b>Use a limited container SAS</b>
            <p>In Azure, generate the URL for one existing container with Read, Create and Write permissions. Add List too if you want to browse its files in ReelForge. Do not paste an account key.</p>
            <p>The signed URL is never included in a ReelForge backup. If you remember it, anyone who can access this app's local site data may be able to use it until it expires.</p>
            <details>
              <summary>Browser upload requirements</summary>
              <p>
                Add <code>{appOrigin}</code> to the Azure container's CORS origins and allow GET, HEAD, PUT and OPTIONS. Set allowed headers to <code>*</code>. Android uses its native network connection and does not need CORS.
              </p>
            </details>
          </div>}

          {error && <p className="error-text" role="alert">{error}</p>}
          {!busy ? (
            <button className="primary-btn block" type="submit" disabled={method === 'sas' ? !sasUrl.trim() : !settings.containerUrl.trim() || !settings.tenantId.trim() || !settings.clientId.trim()}>
              <Link size={20} aria-hidden />
              {method === 'microsoft' ? 'Sign in with Microsoft' : 'Test and connect'}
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
              <small>{connection.auth === 'microsoft' ? 'Microsoft sign-in · This app session' : `Expires ${expires(connection.expiresAt)}`}</small>
            </div>
            <span className="connection-state">
              <Check size={15} aria-hidden />
              Connected
            </span>
          </div>

          <p className="note">
            {connection.auth === 'microsoft'
              ? 'ReelForge writes only to this container and only after you confirm an upload. Disconnecting clears Microsoft tokens from this app, not your browser sign-in.'
              : 'ReelForge writes only to this container and only after you confirm an upload. Disconnecting removes the saved URL here; revoke the SAS in Azure to disable copies held elsewhere.'}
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
              {onBrowse && (
                <button className="primary-btn block" onClick={onBrowse}>
                  <FolderOpen size={20} aria-hidden />
                  Browse files
                </button>
              )}
              <button className={onBrowse ? 'secondary-btn block' : 'primary-btn block'} onClick={chooseFiles}>
                <CloudUploadIcon size={20} aria-hidden />
                Upload files
              </button>
              <button className="text-btn danger" onClick={() => void disconnect()}>
                <Unplug size={18} aria-hidden />
                Disconnect
              </button>
            </>
          ) : (
            <button className="secondary-btn block" disabled={busy === 'Stopping…' || busy === 'Disconnecting…'} onClick={cancel}>
              {busy === 'Disconnecting…' ? busy : 'Cancel upload'}
            </button>
          )}
        </>
      )}
    </Sheet>
  );
}
