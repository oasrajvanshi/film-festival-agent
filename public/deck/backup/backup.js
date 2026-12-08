/* Backup recordings for the live parts of the deck (Live demo, Evaluation).
   If the live product glitches on stage, a small, nearly invisible button in the top-right corner of
   those slides opens the same flow as screen recordings, one step per press:
   → / Space / Enter / click = play the next step · ← = back a step · Esc = close. */
(() => {
  const SETS = {
    live: {
      title: 'Live demo',
      steps: [
        { src: '/deck/backup/live-1.mp4?v=5', label: 'Bring on the problems' },
        { src: '/deck/backup/live-2.mp4?v=5', label: 'Tell Usher by voice: Dana can’t make it' },
        { src: '/deck/backup/live-3.mp4?v=5', label: 'Snow: Usher recommends, decide, Approve' },
        { src: '/deck/backup/live-4.mp4?v=5', label: 'Both screens: Russell gets the update' },
        { src: '/deck/backup/live-5.mp4?v=5', label: 'Russell adds the pick that fits' },
      ],
    },
    eval: {
      title: 'Evaluation',
      steps: [
        { src: '/deck/backup/eval-1.mp4', label: 'Edit the sheet: The Hum 6:30 → 7:30 pm' },
        { src: '/deck/backup/eval-2.mp4', label: 'Usher: Check now, the change comes in' },
        { src: '/deck/backup/eval-3.mp4', label: 'Tell the 6 people' },
      ],
    },
  };
  // Which set each slide opens, and at which step (the second live slide starts where it picks up).
  const FOR = { 'Live demo · Michelle': ['live', 0], 'Live demo · Michelle and Russell': ['live', 3], Evaluation: ['eval', 0] };

  const css = `
  .bk-btn { position: fixed; top: 14px; right: 14px; z-index: 9000; width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(232,199,154,.5);
    background: rgba(232,199,154,.08); color: #e8c79a; display: none; place-items: center; cursor: pointer; opacity: .6; transition: opacity .2s, background .2s; padding: 0; }
  .bk-btn.on { display: grid; }
  .stage > .bk-btn { position: absolute; top: 24px; right: 24px; left: auto; bottom: auto; width: 44px; height: 44px; z-index: 50; opacity: .9; border: 2px solid #e8c79a; background: rgba(232,199,154,.18); box-shadow: 0 4px 14px rgba(0,0,0,.35); }
  .bk-btn:hover, .bk-btn:focus-visible { opacity: 1; background: rgba(255,255,255,.12); color: #fff; }
  .bk { position: fixed; inset: 0; z-index: 9500; display: none; flex-direction: column; align-items: center; justify-content: center; gap: 14px;
    background: rgba(8,5,4,.96); color: #f3e9dc; font: 500 15px/1.3 -apple-system, "Helvetica Neue", Arial, sans-serif; }
  .bk.on { display: flex; }
  .bk-top { width: min(92vw, calc(68vh * 16 / 9)); display: flex; align-items: center; gap: 12px; }
  .bk-top b { font-size: 15px; letter-spacing: .02em; color: #e8c79a; }
  .bk-top span { flex: 1; color: rgba(243,233,220,.75); }
  .bk-x { width: 34px; height: 34px; border-radius: 50%; border: 1px solid rgba(255,255,255,.2); background: transparent; color: #fff; font-size: 18px; cursor: pointer; }
  .bk video { width: min(92vw, calc(68vh * 16 / 9)); aspect-ratio: 16 / 9; background: #000; border-radius: 12px; box-shadow: 0 30px 80px rgba(0,0,0,.6); cursor: pointer; }
  .bk-steps { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; width: min(92vw, calc(68vh * 16 / 9)); }
  .bk-steps button { display: flex; align-items: center; gap: 8px; padding: 7px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,.16); background: transparent;
    color: rgba(243,233,220,.7); font: inherit; font-size: 13px; cursor: pointer; }
  .bk-steps button i { font-style: normal; width: 20px; height: 20px; border-radius: 50%; display: grid; place-items: center; background: rgba(255,255,255,.1); font-size: 11.5px; }
  .bk-steps button.done { color: rgba(243,233,220,.45); }
  .bk-steps button.on { border-color: #e8c79a; color: #fff; }
  .bk-steps button.on i { background: #e8c79a; color: #1a100c; }
  .bk-hint { font-size: 12px; color: rgba(243,233,220,.45); }`;
  const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  const btn = document.createElement('button');
  btn.className = 'bk-btn'; btn.type = 'button'; btn.title = 'Backup recording'; btn.setAttribute('aria-label', 'Open the backup recording');
  btn.setAttribute('data-lve-skip', '');
  btn.innerHTML = '<svg width="17" height="17" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 2v8l7-4z" fill="currentColor"/></svg>';
  const ov = document.createElement('div');
  ov.className = 'bk'; ov.setAttribute('data-lve-skip', ''); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Backup recording');
  ov.innerHTML = '<div class="bk-top"><b></b><span></span><button class="bk-x" type="button" aria-label="Close">×</button></div>'
    + '<video playsinline muted preload="auto"></video><div class="bk-steps"></div>'
    + '<p class="bk-hint">→ or click: next step · ← back · Esc close</p>';
  // The button sits on the slide itself (top-right corner of the stage), so it is always in the picture.
  (document.getElementById('stage') || document.body).appendChild(btn); document.body.appendChild(ov);
  const video = ov.querySelector('video'), stepsEl = ov.querySelector('.bk-steps');

  let set = null, i = 0, started = false;
  const slideTitle = () => {
    const n = Number(location.hash.slice(1)) || 1;
    return document.querySelectorAll('.slide')[n - 1]?.dataset.title ?? '';
  };
  const syncBtn = () => btn.classList.toggle('on', !!FOR[slideTitle()]);
  addEventListener('hashchange', syncBtn); syncBtn();

  const render = () => {
    ov.querySelector('.bk-top b').textContent = `Backup · ${set.title}`;
    ov.querySelector('.bk-top span').textContent = `Step ${i + 1} of ${set.steps.length}: ${set.steps[i].label}`;
    stepsEl.innerHTML = '';
    set.steps.forEach((s, k) => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = k === i ? 'on' : k < i ? 'done' : '';
      b.innerHTML = `<i>${k + 1}</i>${s.label}`;
      b.onclick = () => go(k, true);
      stepsEl.appendChild(b);
    });
  };
  /** Show step k (its first frame), and play it if asked. */
  const go = (k, play) => {
    i = Math.max(0, Math.min(set.steps.length - 1, k)); started = false;
    video.src = set.steps[i].src; video.load();
    render();
    if (play) { started = true; video.play().catch(() => {}); }
    // Warm the next clip so the press after this one starts at once.
    const nx = set.steps[i + 1]; if (nx) { const l = document.createElement('link'); l.rel = 'preload'; l.as = 'video'; l.href = nx.src; document.head.appendChild(l); }
  };
  /** One press: play this step if it hasn't started, otherwise move on and play the next. */
  const next = () => {
    if (!started) { started = true; video.play().catch(() => {}); return; }
    if (i < set.steps.length - 1) go(i + 1, true);
  };
  const open = () => {
    const f = FOR[slideTitle()]; if (!f) return;
    set = SETS[f[0]]; window.__bkOpen = true; ov.classList.add('on'); go(f[1], false);
  };
  const close = () => { ov.classList.remove('on'); window.__bkOpen = false; video.pause(); video.removeAttribute('src'); video.load(); };

  btn.addEventListener('click', e => { e.stopPropagation(); open(); btn.blur(); });
  ov.querySelector('.bk-x').addEventListener('click', e => { e.stopPropagation(); close(); });
  video.addEventListener('click', e => { e.stopPropagation(); next(); });
  ov.addEventListener('click', e => e.stopPropagation());
  // While it is open, the keys drive the recording, not the slides.
  addEventListener('keydown', e => {
    if (!window.__bkOpen) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (e.key === 'Escape') close();
    else if (['ArrowRight', ' ', 'Enter', 'PageDown', 'ArrowDown'].includes(e.key)) next();
    else if (['ArrowLeft', 'Backspace', 'PageUp', 'ArrowUp'].includes(e.key)) go(i - 1, false);
  }, true);
})();
