import { useRef, useState } from 'react';
import legacyExportScript from '../../lib/legacy/legacyExport.js?raw';
import { LEGACY_WEB_URL, legacyExportName } from '../../lib/legacy/legacy';
import { downloadBlob } from '../../lib/shared/util';

/** Recovery instructions for data stranded in the old GitHub Pages browser origin. */
export function LegacyBrowserHelp() {
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const code = useRef<HTMLTextAreaElement>(null);

  const copy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(legacyExportScript);
      setCopied(true);
      setError('');
    } catch {
      setShowCode(true);
      setError('Copy is unavailable here. Select and copy the script below.');
    }
  };

  return (
    <details className="storage-advanced">
      <summary>Moving from the old ReelForge website?</summary>
      <p className="note">The old GitHub Pages address is a different browser origin. Reelly? cannot read its files or settings directly, even though the repository redirects.</p>
      <p className="note">If the installed ReelForge app still opens offline, use Settings → Back up and restore → Download a backup, then restore that file here. Do not clear the old site’s data.</p>
      <p className="note">If it no longer opens, open <a href={LEGACY_WEB_URL} target="_blank" rel="noreferrer">the old ReelForge address</a> in the same browser profile, even if it shows 404. Open DevTools (F12), choose Console, paste the export script, and press Enter. It downloads a .rfbackup file from that origin, then restore it here.</p>
      <button className="secondary-btn block" onClick={() => void copy()}>{copied ? 'Script copied' : 'Copy legacy export script'}</button>
      <button className="text-btn" onClick={() => downloadBlob(new Blob([legacyExportScript], { type: 'text/javascript' }), legacyExportName)}>Download export script</button>
      <button className="text-btn" onClick={() => setShowCode((shown) => !shown)}>{showCode ? 'Hide script' : 'Show script to copy manually'}</button>
      {error && <p className="error-text" role="alert">{error}</p>}
      {showCode && <textarea ref={code} className="input legacy-export-code" aria-label="Legacy export script" readOnly value={legacyExportScript} rows={6}
        onFocus={() => code.current?.select()} />}
      <p className="note">The script never sends data anywhere. It includes projects, media, clips and non-secret connection setup. To include a saved Azure SAS, run <code>reelforgeLegacyExport({'{ includeSas: true }'})</code> after it; that file contains a credential and must be kept private. Microsoft tokens and shared-library trust are never exported.</p>
    </details>
  );
}
