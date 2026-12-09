/* YouTube helper, PAGE (MAIN) world. Lists caption tracks of the current video and
 * turns the chosen track on through the player API, so the player itself downloads
 * the captions (with its proof-of-origin token) and hook-main.js captures them. */
(() => {
  if (window.__vatYT) return;
  window.__vatYT = true;

  const player = () => document.getElementById('movie_player') ||
    document.querySelector('.html5-video-player');

  function tracks() {
    const p = player();
    if (!p || !p.getPlayerResponse) return null;
    const pr = p.getPlayerResponse();
    const vid = pr && pr.videoDetails && pr.videoDetails.videoId;
    const list = (pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer &&
      pr.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
    return {
      videoId: vid,
      tracks: list.map((t) => ({
        languageCode: t.languageCode,
        kind: t.kind || '',
        name: (t.name && (t.name.simpleText || (t.name.runs || []).map((r) => r.text).join(''))) || t.languageCode,
        baseUrl: t.baseUrl,
      })),
    };
  }

  function post() {
    const r = tracks();
    if (r) window.postMessage({ __vat: 'yt-tracks', ...r }, '*');
  }

  const adShowing = (p) => !!p && p.classList && (p.classList.contains('ad-showing') || p.classList.contains('ad-interrupting'));
  let enableSeq = 0;

  async function enable(languageCode, kind, baseUrl) {
    const my = ++enableSeq;
    let p = player();
    if (!p) return;
    // During an ad the captions API acts on the AD: wait until the real video plays.
    for (let i = 0; adShowing(p) && i < 1200; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (my !== enableSeq) return;
      p = player();
    }
    try { p.loadModule && p.loadModule('captions'); } catch (e) {}
    for (let i = 0; i < 20; i++) {
      if (my !== enableSeq || adShowing(p)) return; // superseded, or an ad started again (watchdog retries)
      try {
        const list = (p.getOption && p.getOption('captions', 'tracklist')) || [];
        const t = list.find((x) => x.languageCode === languageCode && (!!x.kind) === (kind === 'asr')) ||
          list.find((x) => x.languageCode === languageCode);
        if (t) { p.setOption('captions', 'track', t); break; }
        if (i === 19) p.setOption('captions', 'track', { languageCode });
      } catch (e) {}
      await new Promise((r) => setTimeout(r, 250));
    }
    // Fallback: direct request (works for videos that don't require a PO token).
    if (baseUrl) {
      try {
        const u = new URL(baseUrl, location.href);
        u.searchParams.set('fmt', 'json3');
        fetch(u.toString(), { credentials: 'include' }).catch(() => {});
      } catch (e) {}
    }
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data) return;
    if (e.data.__vat === 'yt-request') post();
    else if (e.data.__vat === 'yt-enable') enable(e.data.languageCode, e.data.kind, e.data.baseUrl);
  });
  document.addEventListener('yt-navigate-finish', () => setTimeout(post, 800));
  document.addEventListener('yt-player-updated', () => setTimeout(post, 300));
})();
