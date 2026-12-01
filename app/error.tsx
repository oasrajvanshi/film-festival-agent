'use client';
// If the app ever hits an error while loading (an old tab after an update, or data saved
// by an older version), show a way back instead of a blank "Application error" page.

import { useEffect } from 'react';

const RELOADED = 'usher-error-reload';

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[usher] page error', error);
    // A tab opened before an update asks for files the new version replaced: one reload fixes it.
    const stale = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Failed to load chunk/i.test(`${error?.name} ${error?.message}`);
    try {
      if (stale && !sessionStorage.getItem(RELOADED)) { sessionStorage.setItem(RELOADED, '1'); location.reload(); }
    } catch { /* storage blocked */ }
  }, [error]);
  const clearLocal = () => {
    // Keeps the festival on the server and the sign-in; drops only this device's cached copy.
    try { for (const k of ['ffa-state-v1', 'usher-board', 'usher-board-dirty', 'usher-alerts']) localStorage.removeItem(k); } catch { /* ignore */ }
    location.reload();
  };
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#120b09', color: '#f3e9d8', fontFamily: 'Archivo, system-ui, sans-serif' }}>
      <div style={{ maxWidth: 420, textAlign: 'center' }}>
        <h1 style={{ fontFamily: 'Montserrat, sans-serif', fontWeight: 800, textTransform: 'uppercase', fontSize: 22, margin: '0 0 10px' }}>Usher hit a snag</h1>
        <p style={{ opacity: .75, margin: '0 0 18px', lineHeight: 1.5 }}>Something on this page didn't load. Reloading usually fixes it. Your festival is saved.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button onClick={() => { try { sessionStorage.removeItem(RELOADED); } catch { /* ignore */ } location.reload(); }} style={{ background: '#b3261e', color: '#fff', border: 0, borderRadius: 999, padding: '10px 18px', fontWeight: 600, cursor: 'pointer' }}>Reload</button>
          <button onClick={() => reset()} style={{ background: 'transparent', color: '#f3e9d8', border: '1px solid #5a4a40', borderRadius: 999, padding: '10px 18px', cursor: 'pointer' }}>Try again</button>
          <button onClick={clearLocal} style={{ background: 'transparent', color: '#f3e9d8', border: '1px solid #5a4a40', borderRadius: 999, padding: '10px 18px', cursor: 'pointer' }}>Clear this device's copy</button>
        </div>
        <p style={{ opacity: .45, fontSize: 12, marginTop: 18, fontFamily: 'DM Mono, monospace' }}>{String(error?.message ?? '').slice(0, 160)}</p>
      </div>
    </div>
  );
}
