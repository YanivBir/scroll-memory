(function () {
  'use strict';

  const STORAGE_KEY = 'scroll_positions';
  const SAVE_DEBOUNCE_MS = 400;
  const LOG_PREFIX = '[ScrollMemory]';

  function log(...args) {
    console.log(LOG_PREFIX, ...args);
  }

  let currentUrl = normalizeUrl(location.href);
  let scrollEl = null;
  let scrollListener = null;
  let scrollListenerUrl = null; // the URL that was current when we attached the listener
  let debounceTimer = null;
  let mutationObserver = null;
  let restoreTimer = null;
  let restoreGeneration = 0;

  // In-memory positions — updated only by the attached scroll listener,
  // and only when the URL hasn't changed since we attached.
  const memPositions = {};

  // ── URL normalization ─────────────────────────────────────────────────────

  function normalizeUrl(url) {
    try {
      const u = new URL(url);
      return u.origin + u.pathname;
    } catch (e) {
      return url;
    }
  }

  // ── Scrollable element detection ──────────────────────────────────────────
  // Strategy: prefer elements inside <main> (avoids the chat-list sidebar).
  // Fall back to widest scrollable element on the page (sidebar is narrow).

  function isInsideSidebar(el) {
    let node = el;
    while (node && node !== document.body) {
      const tag = node.tagName;
      if (tag === 'NAV' || tag === 'ASIDE') return true;
      // ChatGPT wraps its sidebar in a div with aria-label containing "sidebar" or role="complementary"
      const role = node.getAttribute && node.getAttribute('role');
      const label = node.getAttribute && (node.getAttribute('aria-label') || '');
      if (role === 'complementary' || label.toLowerCase().includes('sidebar')) return true;
      node = node.parentElement;
    }
    return false;
  }

  function findScrollableElement() {
    let best = null;
    let bestScore = 0;

    const viewportWidth = window.innerWidth;
    const all = document.querySelectorAll('*');

    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const oy = window.getComputedStyle(el).overflowY;
      if (oy !== 'auto' && oy !== 'scroll') continue;

      const scrollable = el.scrollHeight - el.clientHeight;
      if (scrollable < 50) continue;
      if (el.clientHeight < 100) continue;

      // Hard exclude: sidebar / nav / aside
      if (isInsideSidebar(el)) continue;

      // Hard exclude: elements narrower than 35% of the viewport (sidebars are narrow)
      if (el.clientWidth < viewportWidth * 0.35) continue;

      // Score by scrollable height — the chat content has the most
      const score = scrollable + el.clientWidth;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    if (best) {
      log('Found scroll element:', best.tagName, best.className.slice(0, 100),
          '| width:', best.clientWidth, '| scrollable:', Math.round(best.scrollHeight - best.clientHeight));
    } else {
      log('No scrollable element found (all candidates excluded)');
    }
    return best;
  }

  // ── Save / restore ────────────────────────────────────────────────────────

  function savePosition(url) {
    // Prefer in-memory (always fresh), fall back to reading scrollEl directly
    const pos = (memPositions[url] > 0) ? memPositions[url]
              : (scrollEl && scrollEl.scrollTop > 0) ? scrollEl.scrollTop
              : 0;
    if (pos <= 0) return;
    log('Saving position', pos, 'for', url);

    browser.storage.local.get(STORAGE_KEY).then((result) => {
      const positions = result[STORAGE_KEY] || {};
      positions[url] = pos;
      browser.storage.local.set({ [STORAGE_KEY]: positions });
    });
  }

  function restorePosition(url) {
    const generation = restoreGeneration;

    // Use in-memory position if available — avoids the async storage race where
    // a restore reads stale data before the previous save's write completes.
    const memSaved = memPositions[url];
    if (memSaved > 0) {
      log('Restore for', url, '→ from memory:', memSaved);
      doRestore(url, memSaved, generation);
      return;
    }

    // First time visiting this URL in this session — must read from storage
    browser.storage.local.get(STORAGE_KEY).then((result) => {
      if (restoreGeneration !== generation) return;
      const saved = (result[STORAGE_KEY] || {})[url];
      log('Restore for', url, '→ from storage:', saved);
      if (!saved || saved === 0) return;

      doRestore(url, saved, generation);
    });
  }

  function doRestore(url, saved, generation) {
    stopMutationObserver();
    let firstRestoreDone = false;

    function tryRestore() {
      if (restoreGeneration !== generation) {
        stopMutationObserver();
        return;
      }

      const el = scrollEl || findScrollableElement();
      if (!el) return;

      scrollEl = el;
      attachListener();

      const canScroll = el.scrollHeight - el.clientHeight;
      if (canScroll < saved * 0.5) return; // content not fully loaded yet

      // Re-apply whenever scroll drifted away from target (SPA may reset it)
      if (Math.abs(el.scrollTop - saved) > 50) {
        el.scrollTop = saved;
        memPositions[url] = saved;
        log('Applied scroll', el.scrollTop, '(wanted', saved + ')');
      }

      if (!firstRestoreDone) {
        firstRestoreDone = true;
        // Keep observer alive for 500ms to re-apply if SPA resets scrollTop
        setTimeout(() => {
          if (restoreGeneration === generation) stopMutationObserver();
        }, 500);
      }
    }

    mutationObserver = new MutationObserver(tryRestore);
    mutationObserver.observe(document.body, { childList: true, subtree: true });
    tryRestore();
  }

  function stopMutationObserver() {
    if (mutationObserver) {
      mutationObserver.disconnect();
      mutationObserver = null;
    }
  }

  // ── Scroll listener ───────────────────────────────────────────────────────

  function attachListener() {
    if (!scrollEl || scrollListener) return;

    // Capture the URL at attach time.
    // The listener will IGNORE scroll events that happen after the URL changes —
    // this prevents the SPA from resetting the old chat's memPosition to 0
    // when it reuses the same DOM element for the new chat.
    scrollListenerUrl = currentUrl;

    scrollListener = () => {
      const liveUrl = normalizeUrl(location.href);
      if (liveUrl !== scrollListenerUrl) {
        // URL already changed — don't corrupt the old chat's saved position
        return;
      }
      // Never store 0 — the SPA resets scrollTop to 0 during navigation,
      // which would corrupt the real saved position.
      if (scrollEl.scrollTop > 0) {
        memPositions[scrollListenerUrl] = scrollEl.scrollTop;
      }

      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => savePosition(scrollListenerUrl), SAVE_DEBOUNCE_MS);
    };

    scrollEl.addEventListener('scroll', scrollListener);
    log('Attached listener for', scrollListenerUrl);
  }

  function detachListener() {
    if (scrollEl && scrollListener) {
      scrollEl.removeEventListener('scroll', scrollListener);
    }
    scrollListener = null;
    scrollListenerUrl = null;
    clearTimeout(debounceTimer);
  }

  // Capture phase: discover the real scroll element when the user scrolls.
  // Does NOT update memPositions (that's the attached listener's job).
  document.addEventListener(
    'scroll',
    (e) => {
      const target = e.target;
      if (!target || target === document) return;
      if (target.scrollHeight - target.clientHeight < 50) return;
      if (isInsideSidebar(target)) return; // ignore sidebar scrolls
      if (target.clientWidth < window.innerWidth * 0.35) return; // ignore narrow elements

      if (scrollEl !== target) {
        log('Capture: new scroll element', target.tagName, target.className.slice(0, 60),
            '| width:', target.clientWidth);
        detachListener();
        scrollEl = target;
        attachListener();
      }
    },
    true
  );

  // ── SPA navigation detection ──────────────────────────────────────────────

  function onNavigation() {
    const newUrl = normalizeUrl(location.href);
    if (newUrl === currentUrl) return;

    log('Navigation:', currentUrl, '→', newUrl);

    savePosition(currentUrl);
    detachListener();
    stopMutationObserver();
    clearTimeout(restoreTimer);
    restoreGeneration++;
    scrollEl = null;
    currentUrl = newUrl;

    restoreTimer = setTimeout(() => {
      scrollEl = findScrollableElement();
      attachListener();
      restorePosition(currentUrl);
    }, 0);
  }

  // Belt-and-suspenders navigation detection:
  // 1. pushState hook — fires immediately when the SPA navigates forward
  // 2. popstate — fires on back/forward
  // 3. Interval at 100ms — catches anything the hooks miss (e.g. replaceState-based routers)
  const _push = history.pushState.bind(history);
  history.pushState = function (...args) {
    _push(...args);
    setTimeout(onNavigation, 0); // let the URL update settle first
  };

  window.addEventListener('popstate', () => setTimeout(onNavigation, 0));

  setInterval(onNavigation, 100);

  // ── Initial setup ─────────────────────────────────────────────────────────

  function init() {
    log('Init on', currentUrl);
    scrollEl = findScrollableElement();
    attachListener();
    restorePosition(currentUrl);
  }

  if (document.readyState === 'complete') {
    init();
  } else {
    window.addEventListener('load', init);
  }

})();
