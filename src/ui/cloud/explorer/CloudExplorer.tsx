import {
  ArrowLeft,
  Check,
  ChevronRight,
  CalendarDays,
  Clapperboard,
  Cloud,
  CloudOff,
  Download,
  File as FileIcon,
  Film,
  Folder,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Music,
  Play,
  RefreshCw,
  Scissors,
  Search,
  Settings2,
  X,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { afterClosing, useBack } from '../../../lib/navigation/back';
import { isAbortError } from '../../../lib/shared/abort';
import {
  breadcrumbs,
  displayName,
  explainCloudError,
  fileKind,
  filterEntries,
  isVisual,
  mergeEntries,
  parentPrefix,
  rangeLabel,
  relativeFolder,
  selectedFiles,
  selectionSummary,
  sortEntries,
  toggleSelected,
  type CloudProblem,
  type DayRange,
  type FileKind,
  type KindFilter,
  type SortKey,
} from '../../../lib/cloud/transfers/cloudBrowse';
import type { CloudEntry, CloudFile } from '../../../lib/cloud/storage/cloudStorage';
import { cloudActivityKey, readCloudActivity, recordCloudActivity, type CloudActivity } from '../../../lib/cloud/transfers/cloudActivity';
import {
  availableBrowseConnections, canBrowse, listCloudFiles, readBrowseConnection, restoreBrowseConnection,
  selectCloudBrowseSource, signedCloudUrl, connectionLabel, type CloudConnection,
} from '../../../lib/cloud/authentication/cloudAccess';
import { downloadSummary, downloadToDevice, fetchAsFiles, overallFraction, type TransferProgress } from '../../../lib/cloud/transfers/cloudTransfer';
import { plural } from '../../../lib/shared/format';
import { haptic } from '../../../lib/platform/haptics';
import { goHome, openStudioSource } from '../../../lib/navigation/route';
import { ago, formatBytes } from '../../../lib/shared/util';
import { toast } from '../../../state/editor/store';
import { startProject } from '../../editor/actions';
import { CalendarSheet } from './CalendarSheet';
import { CloudFileSheet } from './CloudFileSheet';
import { Progress, loadPrefs, savePrefs } from '../../shared/common';
import { confirmDialog } from '../../shared/dialog';
import { StorageAccountSheet } from '../accounts/StorageAccountSheet';

type View = 'grid' | 'list';
/** "folder" lists one level, grouped into folders; "all" lists every file below this folder in one flat view. */
type Scope = 'folder' | 'all';

interface Prefs {
  view: View;
  sort: SortKey;
}

interface Transfer {
  action: 'download' | 'project' | 'extract';
  count: number;
  progress: TransferProgress | null;
}

const PREFS_KEY = 'rf-cloud-view';
/** Files for a project are held in memory before it opens, so a very large set is worth a warning. */
const LARGE_PROJECT_BYTES = 1024 ** 3;

const KINDS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'video', label: 'Videos' },
  { id: 'image', label: 'Photos' },
  { id: 'audio', label: 'Audio' },
];
const SORTS: { id: SortKey; label: string }[] = [
  { id: 'name', label: 'Name' },
  { id: 'newest', label: 'Newest' },
  { id: 'largest', label: 'Largest' },
];
const ICONS = { video: Film, image: ImageIcon, audio: Music, other: FileIcon } as const;

const readPrefs = (): Prefs => {
  const saved = loadPrefs<Prefs>(PREFS_KEY, { view: 'grid', sort: 'name' });
  return {
    view: saved.view === 'list' ? 'list' : 'grid',
    sort: SORTS.some((s) => s.id === saved.sort) ? saved.sort : 'name',
  };
};

const labelOf = connectionLabel;
const canExtract = (file: CloudFile) => import.meta.env.MODE === 'experimental' && fileKind(file.name, file.contentType) !== 'other';
const targetOf = (connection: CloudConnection | null) => connection?.provider === 'streamstudio-library'
  ? `${connection.serviceAddress}|${connection.tenantId}|${connection.clientId}` : connection?.containerUrl;
/** What to tell the person when a transfer stops: cancelled part-way, or failed. */
function stopText(error: unknown, progress: TransferProgress | null, verb: string): string {
  if (isAbortError(error)) {
    return progress && progress.finished > 0 ? `Stopped after ${progress.finished} of ${progress.count}` : `${verb} cancelled`;
  }
  return error instanceof Error && error.message ? error.message : `${verb} failed. Try again.`;
}

/** Browse the shared catalog or direct container, then download or start a project from what you pick. */
export function CloudExplorer() {
  const [conn, setConn] = useState<CloudConnection | null>(() => readBrowseConnection());
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const [prefix, setPrefix] = useState('');
  const [scope, setScope] = useState<Scope>('folder');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [range, setRange] = useState<DayRange | null>(null);
  const [picking, setPicking] = useState(false);
  const [entries, setEntries] = useState<CloudEntry[]>([]);
  const [activity, setActivity] = useState<Record<string, CloudActivity>>({});
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadingMore, setLoadingMore] = useState(false);
  const [problem, setProblem] = useState<CloudProblem | null>(null);
  const [reloads, setReloads] = useState(0);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [detail, setDetail] = useState<CloudFile | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [leaving, setLeaving] = useState(false);
  const moreAbort = useRef<AbortController | null>(null);
  const transferAbort = useRef<AbortController | null>(null);
  const latest = useRef<TransferProgress | null>(null);
  const bodyRef = useRef<HTMLElement>(null);
  const crumbsRef = useRef<HTMLOListElement>(null);
  const firstPrefix = useRef(true);
  const mounted = useRef(false);

  const canList = conn !== null && canBrowse(conn);

  useEffect(() => {
    const saved: Record<string, CloudActivity> = {};
    try {
      if (conn) for (const entry of entries) {
        if (entry.kind === 'file') {
          const key = cloudActivityKey(conn, entry);
          saved[key] = readCloudActivity(key);
        }
      }
    } catch (error) {
      console.error('Could not read local cloud activity', error);
      toast('Could not read downloaded/project history on this device.', 'error');
    }
    setActivity(saved);
  }, [conn, entries]);

  useEffect(() => {
    mounted.current = true;
    // On a cold start the explorer can open before Android has handed back a kept sign-in.
    void restoreBrowseConnection().then((restored) => {
      if (restored && mounted.current) setConn(restored);
    }).catch((error: unknown) => {
      if (mounted.current) { setProblem(explainCloudError(error)); setStatus('error'); }
    });
    return () => {
      mounted.current = false;
      transferAbort.current?.abort();
    };
  }, []);

  // One history entry stands for "inside a folder", so the back button goes up a level before it leaves.
  useBack(prefix !== '' && !leaving, () => {
    const parent = parentPrefix(prefix);
    go(parent);
    return parent !== '' ? false : undefined;
  });

  useEffect(() => {
    if (!conn || !canList) return;
    const abort = new AbortController();
    setStatus('loading');
    setProblem(null);
    setEntries([]);
    setNext(null);
    setLoadingMore(false);
    listCloudFiles(conn, { prefix, delimiter: scope === 'all' ? null : '/', signal: abort.signal })
      .then((page) => {
        if (abort.signal.aborted) return;
        setEntries([...page.folders, ...page.files]);
        setNext(page.nextMarker);
        setStatus('ready');
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        setProblem(explainCloudError(error));
        setStatus('error');
      });
    return () => {
      abort.abort();
      moreAbort.current?.abort();
    };
  }, [conn, canList, prefix, scope, reloads]);

  useEffect(() => {
    if (firstPrefix.current) {
      firstPrefix.current = false;
      return;
    }
    window.scrollTo({ top: 0 });
    bodyRef.current?.focus({ preventScroll: true });
  }, [prefix]);

  // A deep path runs past the edge, so the row keeps the folder you are in in view.
  useEffect(() => {
    const row = crumbsRef.current;
    if (row) row.scrollLeft = row.scrollWidth;
  }, [prefix, canList]);

  const go = useCallback((path: string) => {
    setPrefix(path);
    setSelected(new Set());
    setQuery('');
  }, []);
  const up = () => (prefix ? go(parentPrefix(prefix)) : goHome());
  const refresh = () => setReloads((n) => n + 1);
  const openFile = useCallback((file: CloudFile) => setDetail(file), []);
  const toggle = useCallback((path: string) => setSelected((s) => toggleSelected(s, path)), []);
  const clearSelection = () => setSelected(new Set());
  const clearFilters = () => {
    setQuery('');
    setKind('all');
    setRange(null);
  };
  const toggleScope = () => {
    setScope((s) => (s === 'all' ? 'folder' : 'all'));
    setSelected(new Set());
  };
  const setPref = (patch: Partial<Prefs>) => {
    const merged = { ...prefs, ...patch };
    setPrefs(merged);
    savePrefs(PREFS_KEY, merged);
  };

  const closeConnection = () => {
    const now = readBrowseConnection();
    if (targetOf(now) !== targetOf(conn)) {
      setPrefix('');
      setScope('folder');
      setSelected(new Set());
      setQuery('');
    }
    setConn(now);
    setConnecting(false);
  };

  const sources = availableBrowseConnections();
  const switchSource = (source: 'direct' | 'library') => {
    selectCloudBrowseSource(source);
    const next = readBrowseConnection();
    if (targetOf(next) !== targetOf(conn)) {
      setPrefix('');
      setScope('folder');
      setSelected(new Set());
      setQuery('');
    }
    setConn(next);
  };

  const loadMore = async () => {
    if (!conn || !next || loadingMore) return;
    const abort = new AbortController();
    moreAbort.current = abort;
    setLoadingMore(true);
    try {
      const page = await listCloudFiles(conn, {
        prefix,
        delimiter: scope === 'all' ? null : '/',
        marker: next,
        signal: abort.signal,
      });
      if (abort.signal.aborted) return;
      setEntries((current) => mergeEntries(current, [...page.folders, ...page.files]));
      setNext(page.nextMarker);
    } catch (error) {
      if (!abort.signal.aborted) toast(explainCloudError(error).message, 'error');
    } finally {
      if (moreAbort.current === abort) moreAbort.current = null;
      if (!abort.signal.aborted) setLoadingMore(false);
    }
  };

  const visible = useMemo(
    () => sortEntries(filterEntries(entries, { query, kind, range }), prefs.sort),
    [entries, query, kind, range, prefs.sort],
  );
  const visibleFiles = useMemo(() => visible.filter((e): e is CloudFile => e.kind === 'file'), [visible]);
  const allFiles = useMemo(() => entries.filter((e): e is CloudFile => e.kind === 'file'), [entries]);
  const chosen = useMemo(() => selectedFiles(allFiles, selected), [allFiles, selected]);
  const summary = useMemo(() => selectionSummary(chosen), [chosen]);
  const filtering = query.trim() !== '' || kind !== 'all' || range !== null;
  const allSelected = visibleFiles.length > 0 && visibleFiles.every((f) => selected.has(f.path));

  const selectAll = () => setSelected(new Set(visibleFiles.map((f) => f.path)));

  /** Registers one transfer and hands back what the lib needs to run and report it. */
  const track = (action: Transfer['action'], count: number) => {
    const abort = new AbortController();
    transferAbort.current = abort;
    latest.current = null;
    setTransfer({ action, count, progress: null });
    return {
      signal: abort.signal,
      onProgress: (progress: TransferProgress) => {
        latest.current = progress;
        if (mounted.current) setTransfer({ action, count, progress });
      },
    };
  };
  const untrack = () => {
    transferAbort.current = null;
    if (mounted.current) setTransfer(null);
  };

  const remember = (connection: CloudConnection, file: CloudFile, action: keyof CloudActivity) => {
    try {
      const key = cloudActivityKey(connection, file);
      const saved = recordCloudActivity(key, action);
      if (mounted.current) setActivity((current) => ({ ...current, [key]: saved }));
    } catch (error) {
      console.error('Could not save local cloud activity', error);
      toast('The action succeeded, but its history could not be saved on this device.', 'error');
    }
  };

  const download = async (files: CloudFile[]) => {
    if (!conn || transferAbort.current || files.length === 0) return;
    const options = track('download', files.length);
    try {
      const result = await downloadToDevice(conn, files, { ...options, onSaved: (file) => remember(conn, file, 'downloadedAt') });
      toast(downloadSummary(result), result.saved > 0 ? 'success' : 'info');
      if (result.saved > 0) {
        haptic('medium');
        if (mounted.current) clearSelection();
      }
      if (result.missing.length > 0 && mounted.current) refresh();
    } catch (error) {
      toast(stopText(error, latest.current, 'Download'), isAbortError(error) ? 'info' : 'error');
    } finally {
      untrack();
    }
  };

  const start = async (files: CloudFile[], action: 'project' | 'extract' = 'project') => {
    const usable = files.filter(action === 'project' ? isVisual : canExtract);
    if (!conn || transferAbort.current || usable.length === 0) return;
    const bytes = usable.reduce((sum, file) => sum + file.size, 0);
    if (
      bytes > LARGE_PROJECT_BYTES &&
      !(await confirmDialog({
        title: 'Open large files?',
        message: `These files add up to ${formatBytes(bytes)}. Reelly? loads them into memory before opening, which can be slow or fail on a phone.`,
        confirm: 'Open anyway',
      }))
    ) {
      return;
    }
    if (!mounted.current || transferAbort.current) return;
    const options = track(action, usable.length);
    let navigating = false;
    try {
      const { files: fetched, missing } = await fetchAsFiles(conn, usable, options);
      if (missing.length > 0) {
        toast(`${plural(missing.length, 'file is', 'files are')} no longer in the container and left out`, 'info');
      }
      if (fetched.length === 0) {
        if (mounted.current) refresh();
        return;
      }
      // The folder's history entry and any sheet have to be gone before the route is replaced.
      setLeaving(true);
      setDetail(null);
      setConnecting(false);
      await afterClosing();
      if (!mounted.current || options.signal.aborted) return;
      if (action === 'extract') {
        openStudioSource(fetched[0], 'cloud');
        navigating = true;
        return;
      }
      const missingPaths = new Set(missing.map((file) => file.path));
      const cloudActivityKeys = usable.filter((file) => !missingPaths.has(file.path)).map((file) => cloudActivityKey(conn, file));
      navigating = await startProject(fetched, { replace: true, cloudActivityKeys });
    } catch (error) {
      toast(stopText(error, latest.current, 'Fetching'), isAbortError(error) ? 'info' : 'error');
    } finally {
      untrack();
      if (!navigating && mounted.current) setLeaving(false);
    }
  };

  const shared = conn?.provider === 'streamstudio-library';
  const crumbs = conn ? breadcrumbs(prefix, shared ? 'Cloud library' : conn.container) : [];
  const folderCount = visible.length - visibleFiles.length;
  const counts =
    [
      `${visibleFiles.length}${filtering ? ` of ${allFiles.length}` : ''} ${visibleFiles.length === 1 ? 'file' : 'files'}`,
      folderCount > 0 ? plural(folderCount, 'folder', 'folders') : '',
    ]
      .filter(Boolean)
      .join(', ') + (next ? ' so far' : '');
  const showBar = summary.count > 0 || transfer !== null;

  let body: ReactNode;
  if (!conn) {
    body = (
      <div className="empty cx-empty">
        <Cloud size={40} aria-hidden />
        <b>Connect your storage to see its files</b>
        <p>Connect the same cloud library as StreamStudio, or a direct Azure container, to browse, download and start a project from your files.</p>
        <div className="cx-empty-actions">
          <button className="primary-btn" onClick={() => setConnecting(true)}>
            Connect storage
          </button>
        </div>
      </div>
    );
  } else if (!canList) {
    body = (
      <div className="empty cx-empty">
        <CloudOff size={40} aria-hidden />
        <b>This connection can’t list files yet</b>
        <p>Its SAS lets Reelly? upload, but not look inside the container. Make a new one that includes List:</p>
        <ol className="cx-steps">
          <li>In the Azure portal, open the container and choose Shared access tokens.</li>
          <li>Tick Read and List. Keep Create and Write so uploads still work.</li>
          <li>Generate the SAS and copy the Blob SAS URL.</li>
          <li>Disconnect here, then connect again with the new URL.</li>
        </ol>
        <div className="cx-empty-actions">
          <button className="primary-btn" onClick={() => setConnecting(true)}>
            Open storage account
          </button>
        </div>
      </div>
    );
  } else if (status === 'error' && problem) {
    body = (
      <div className="empty cx-empty" role="alert">
        <CloudOff size={40} aria-hidden />
        <b>{problem.title}</b>
        <p>{problem.message}</p>
        <div className="cx-empty-actions">
          {problem.fix === 'connection' ? (
            <>
              <button className="primary-btn" onClick={() => setConnecting(true)}>
                Check connection
              </button>
              <button className="secondary-btn" onClick={refresh}>
                Try again
              </button>
            </>
          ) : (
            <>
              <button className="primary-btn" onClick={refresh}>
                Try again
              </button>
              <button className="secondary-btn" onClick={() => setConnecting(true)}>
                Check connection
              </button>
            </>
          )}
        </div>
      </div>
    );
  } else if (status === 'loading') {
    body = (
      <>
        <p className="sr-only" role="status">
          Loading files
        </p>
        <ul className={`cx-items cx-${prefs.view}`} aria-hidden>
          {Array.from({ length: 12 }, (_, i) => (
            <li key={i} className="cx-item cx-skel">
              <span className="cx-thumb" />
              <span className="cx-name">
                <b />
                <small />
              </span>
            </li>
          ))}
        </ul>
      </>
    );
  } else if (entries.length === 0) {
    body = (
      <div className="empty cx-empty">
        <Folder size={40} aria-hidden />
        <b>{prefix ? 'This folder is empty' : shared ? 'This library is empty' : 'This container is empty'}</b>
        <p>
          {prefix
            ? 'Everything in it may have been moved or deleted.'
            : shared ? 'Videos you explicitly upload from Reelly? appear in Reels. Your StreamStudio files appear in their own categories.'
              : 'Files you upload from Reelly?, or add in the Azure portal, show up here.'}
        </p>
        <div className="cx-empty-actions">
          {prefix ? (
            <button className="primary-btn" onClick={() => go(parentPrefix(prefix))}>
              Go up
            </button>
          ) : (
            <button className="primary-btn" onClick={refresh}>
              Refresh
            </button>
          )}
        </div>
      </div>
    );
  } else {
    const row = (entry: CloudEntry) => (
      <Item
        key={`${entry.kind}:${entry.path}`}
        entry={entry}
        conn={conn}
        view={prefs.view}
        selected={entry.kind === 'file' && selected.has(entry.path)}
        anySelected={summary.count > 0}
        note={scope === 'all' && entry.kind === 'file' ? relativeFolder(entry.path, prefix) : ''}
        activity={entry.kind === 'file' ? activity[cloudActivityKey(conn, entry)] : undefined}
        onFolder={go}
        onFile={openFile}
        onToggle={toggle}
      />
    );
    body = (
      <>
        <div className="cx-tools">
          <span className="cx-count" role="status">
            {counts}
          </span>
          {visibleFiles.length > 0 && (
            <button className="text-btn" onClick={allSelected ? clearSelection : selectAll}>
              {allSelected ? 'Clear' : 'Select all'}
            </button>
          )}
          <button className="chip" aria-pressed={range !== null} aria-haspopup="dialog" onClick={() => setPicking(true)}>
            <CalendarDays size={14} aria-hidden />{' '}
            {range ? `${range.from === range.to ? 'On' : 'Dates'} ${rangeLabel(range)}` : 'On this date'}
          </button>
          {range && (
            <button className="icon-btn" aria-label="Clear date filter" onClick={() => setRange(null)}>
              <X size={14} aria-hidden />
            </button>
          )}
          <label className="cx-sort">
            <span>Sort</span>
            <select className="input" value={prefs.sort} onChange={(e) => setPref({ sort: e.target.value as SortKey })}>
              {SORTS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {visible.length === 0 ? (
          <div className="empty cx-empty">
            <Search size={40} aria-hidden />
            <b>Nothing matches</b>
            <p>
              {next
                ? 'Only the files loaded so far were searched. Load more to keep looking.'
                : 'Try a different word or date, or clear the filters.'}
            </p>
            <div className="cx-empty-actions">
              <button className="secondary-btn" onClick={clearFilters}>
                Clear filters
              </button>
            </div>
          </div>
        ) : prefs.view === 'grid' ? (
          <>
            {folderCount > 0 && (
              <ul className="cx-items cx-folders" role="list">
                {visible.filter((entry) => entry.kind === 'folder').map(row)}
              </ul>
            )}
            {visibleFiles.length > 0 && (
              <ul className="cx-items cx-grid" role="list">
                {visibleFiles.map(row)}
              </ul>
            )}
          </>
        ) : (
          <ul className="cx-items cx-list" role="list">
            {visible.map(row)}
          </ul>
        )}
        {next && (
          <button className="secondary-btn block" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? 'Loading…' : 'Load more files'}
          </button>
        )}
      </>
    );
  }

  return (
    <main className={`studio cx${showBar ? ' has-bar' : ''}`}>
      <header className="studio-head cx-head">
        <button className="icon-btn" aria-label={prefix ? 'Up one folder' : 'Back'} onClick={up}>
          <ArrowLeft size={22} />
        </button>
        <h1>
          <span>Cloud files</span>
          {conn && <small>{labelOf(conn)}</small>}
        </h1>
        {canList && (
          <>
            <button
              className="icon-btn"
              aria-label={prefs.view === 'grid' ? 'Show as list' : 'Show as grid'}
              onClick={() => setPref({ view: prefs.view === 'grid' ? 'list' : 'grid' })}
            >
              {prefs.view === 'grid' ? <List size={22} /> : <LayoutGrid size={22} />}
            </button>
            <button className="icon-btn" aria-label="Refresh" disabled={status === 'loading'} onClick={refresh}>
              <RefreshCw size={20} className={status === 'loading' ? 'spin' : undefined} />
            </button>
          </>
        )}
        <button className="icon-btn" aria-label="Storage account" aria-haspopup="dialog" onClick={() => setConnecting(true)}>
          <Settings2 size={22} />
        </button>
      </header>

      {sources.direct && sources.library && (
        <label className="cx-source">
          <span>Cloud source</span>
          <select className="input" value={conn?.provider === 'streamstudio-library' ? 'library' : 'direct'}
            onChange={(event) => switchSource(event.target.value === 'library' ? 'library' : 'direct')}>
            <option value="direct">Direct Azure: {connectionLabel(sources.direct)}</option>
            <option value="library">Shared library: {connectionLabel(sources.library)}</option>
          </select>
        </label>
      )}

      {conn && canList && (
        <>
          <nav className="cx-crumbs" aria-label="Folder path">
            <ol ref={crumbsRef}>
              {crumbs.map((crumb, i) => (
                <li key={crumb.path}>
                  {i > 0 && <ChevronRight size={14} aria-hidden />}
                  {i === crumbs.length - 1 ? (
                    <span aria-current="page">{crumb.label}</span>
                  ) : (
                    <button onClick={() => go(crumb.path)}>{crumb.label}</button>
                  )}
                </li>
              ))}
            </ol>
          </nav>

          <div className="clips-search cx-search" role="search">
            <Search size={18} aria-hidden />
            <input
              className="input"
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              aria-label={scope === 'all' ? 'Search every file here' : 'Search this folder'}
              placeholder={scope === 'all' ? 'Search every file here' : 'Search this folder'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button className="icon-btn" aria-label="Clear search" onClick={() => setQuery('')}>
                <X size={18} />
              </button>
            )}
          </div>

          <div className="chips" role="group" aria-label="Filter files">
            {KINDS.map((k) => (
              <button key={k.id} className="chip" aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
                {k.label}
              </button>
            ))}
            <button className="chip" aria-pressed={scope === 'all'} onClick={toggleScope}>
              Include subfolders
            </button>
          </div>
        </>
      )}

      <section ref={bodyRef} className="cx-body" tabIndex={-1} aria-label="Files" aria-busy={status === 'loading'}>
        {body}
      </section>

      {showBar && (
        <div className="cx-bar" role="region" aria-label={transfer ? 'Transfer' : 'Selected files'}>
          <div className="cx-bar-inner">
            {transfer ? (
              <>
                <div className="cx-bar-info" role="status">
                  <b>{transfer.action === 'download' ? 'Downloading' : transfer.action === 'extract' ? 'Opening in Clip studio' : 'Getting files for your project'}</b>
                  <small>
                    {transfer.progress
                      ? `${transfer.progress.name} · ${transfer.progress.index + 1} of ${transfer.count} · ${Math.round(overallFraction(transfer.progress) * 100)}%`
                      : 'Starting…'}
                  </small>
                </div>
                <Progress value={transfer.progress ? overallFraction(transfer.progress) : null} label="Transfer progress" />
                <div className="cx-bar-actions">
                  <small>Keep Reelly? open until this finishes.</small>
                  <button className="secondary-btn" onClick={() => transferAbort.current?.abort()}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="cx-bar-info">
                  <b>{summary.count} selected</b>
                  <small>
                    {formatBytes(summary.bytes)}
                    {summary.visual === 0
                      ? ' · Start project needs a video or photo'
                      : summary.visual < summary.count
                        ? ` · ${summary.visual} of ${summary.count} can start a project`
                        : ''}
                  </small>
                </div>
                <button className="icon-btn" aria-label="Clear selection" onClick={clearSelection}>
                  <X size={20} />
                </button>
                <div className="cx-bar-actions">
                  <button className="secondary-btn" disabled={summary.visual === 0} onClick={() => void start(chosen)}>
                    <Clapperboard size={20} aria-hidden />
                    Start project
                  </button>
                  <button className="primary-btn" onClick={() => void download(chosen)}>
                    <Download size={20} aria-hidden />
                    Download
                  </button>
                  {chosen.length === 1 && canExtract(chosen[0]) && (
                    <button className="secondary-btn" onClick={() => void start(chosen, 'extract')}>
                      <Scissors size={20} aria-hidden />
                      Extract clip
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {detail &&
        conn &&
        createPortal(
          <CloudFileSheet
            connection={conn}
            file={detail}
            busy={transfer !== null}
            onClose={() => setDetail(null)}
            onDownload={() => {
              setDetail(null);
              void download([detail]);
            }}
            onStart={() => {
              setDetail(null);
              void start([detail]);
            }}
            onExtract={canExtract(detail) ? () => {
              setDetail(null);
              void start([detail], 'extract');
            } : undefined}
          />,
          document.body,
        )}
      {picking && createPortal(<CalendarSheet value={range} onChange={setRange} onClose={() => setPicking(false)} />, document.body)}
      {connecting && createPortal(<StorageAccountSheet onClose={closeConnection} onBrowse={closeConnection} />, document.body)}
    </main>
  );
}

interface ItemProps {
  entry: CloudEntry;
  conn: CloudConnection;
  view: View;
  selected: boolean;
  anySelected: boolean;
  /** the subfolder a file sits in, shown in the flat "include subfolders" view */
  note: string;
  activity?: CloudActivity;
  onFolder: (path: string) => void;
  onFile: (file: CloudFile) => void;
  onToggle: (path: string) => void;
}

/** One folder, or one file with its select circle. Memoised so progress updates don't redraw a long listing. */
const Item = memo(function Item({ entry, conn, view, selected, anySelected, note, activity, onFolder, onFile, onToggle }: ItemProps) {
  if (entry.kind === 'folder') {
    return (
      <li className="cx-item cx-folder">
        <button className="cx-open" onClick={() => onFolder(entry.path)}>
          <span className="cx-thumb folder">
            <Folder size={view === 'grid' ? 22 : 24} aria-hidden />
          </span>
          <span className="cx-name">
            <b>{entry.name}</b>
            {view === 'list' && <small>Folder</small>}
          </span>
          {view === 'list' && <ChevronRight size={18} aria-hidden />}
        </button>
      </li>
    );
  }
  const name = displayName(entry.name);
  const meta = [note, formatBytes(entry.size), entry.modified === null ? '' : ago(entry.modified)].filter(Boolean).join(' · ');
  return (
    <li className="cx-item" data-selected={selected ? 'true' : undefined}>
      <button className="cx-check" aria-pressed={selected} aria-label={`Select ${name}`} onClick={() => onToggle(entry.path)}>
        <span>
          <Check size={16} strokeWidth={3} aria-hidden />
        </span>
      </button>
      <button className="cx-open" onClick={() => (anySelected ? onToggle(entry.path) : onFile(entry))}>
        <Thumb conn={conn} file={entry} />
        <span className="cx-name">
          <b>{name}</b>
          <small>{meta}</small>
          {(activity?.downloadedAt !== undefined || activity?.projectCreatedAt !== undefined) && (
            <small>{[
              activity.downloadedAt !== undefined ? 'Downloaded' : '',
              activity.projectCreatedAt !== undefined ? 'Project created' : '',
            ].filter(Boolean).join(' · ')}</small>
          )}
        </span>
      </button>
    </li>
  );
});

/** True while the element is near the screen, so media is only requested for what is about to be seen. */
function useNear(enabled: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver((seen) => setNear(seen.at(-1)?.isIntersecting ?? false), { rootMargin: '240px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);
  return [ref, enabled && near] as const;
}

/**
 * A SAS connection can show the real picture or first frame. A Microsoft-signed one has no link to
 * hand an image tag, so it shows the kind of file; the detail sheet can still load a preview.
 */
function Thumb({ conn, file }: { conn: CloudConnection; file: CloudFile }) {
  const kind: FileKind = fileKind(file.name, file.contentType);
  const url = useMemo(() => (kind === 'image' || kind === 'video' ? signedCloudUrl(conn, file.path) : null), [conn, file.path, kind]);
  const [ref, near] = useNear(url !== null);
  const [failed, setFailed] = useState(false);
  const Icon = ICONS[kind];
  const extension = kind === 'other' && file.name.includes('.') ? file.name.split('.').pop()!.slice(0, 4).toUpperCase() : '';
  return (
    <span className="cx-thumb" ref={ref}>
      <Icon size={28} aria-hidden />
      {extension && <em>{extension}</em>}
      {url && near && !failed && (kind === 'image' ? (
        <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} />
      ) : (
        <video src={`${url}#t=0.1`} preload="metadata" muted playsInline tabIndex={-1} aria-hidden onError={() => setFailed(true)} />
      ))}
      {kind === 'video' && (
        <span className="cx-badge" aria-hidden>
          <Play size={12} fill="currentColor" />
        </span>
      )}
    </span>
  );
}
