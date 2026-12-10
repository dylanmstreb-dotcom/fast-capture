// Fast Capture app (PWA): glue for the Pricing tab (pricing.html, built from the Apps Script Pricing page).
// The page runs in a frame on top of the capture screen, so its "Fast capture" tab just puts the frame
// away; nothing reloads and both tabs keep their place.
(function () {
  'use strict';
  var capture = document.getElementById('navCapture');
  var pricing = document.getElementById('navPricing');
  function inApp() {
    try { return window.parent !== window && typeof window.parent.tlShowCapture === 'function'; } catch (e) { return false; }
  }
  if (capture) capture.addEventListener('click', function (event) {
    event.preventDefault();
    if (inApp()) window.parent.tlShowCapture();
    else location.href = './'; // opened on its own: go to the app's capture screen
  }, true);
  if (pricing) pricing.addEventListener('click', function (event) { event.preventDefault(); }, true);
}());

// Photo zoom. The app itself never zooms (like an app), so the item photo gets its own viewer:
// tap the photo to open it full screen, pinch or double-tap to zoom, drag to move, ✕ or a tap
// on the dark edge to close.
(function () {
  'use strict';
  var css = document.createElement('style');
  css.textContent =
    '#photo img { cursor: zoom-in; }' +
    '.tl-zoom { position: fixed; inset: 0; z-index: 1000; background: #000; overflow: hidden; touch-action: none; }' +
    '.tl-zoom[hidden] { display: none; }' +
    '.tl-zoom img { position: absolute; left: 0; top: 0; transform-origin: 0 0; max-width: none; user-select: none; -webkit-user-select: none; }' +
    '.tl-zoom button { position: absolute; top: calc(10px + env(safe-area-inset-top)); right: 12px; width: 44px; height: 44px;' +
    ' border: 0; border-radius: 22px; background: rgba(255,255,255,.9); font-size: 20px; font-weight: 800; }' +
    '.tl-zoom .tl-zoom-hint { position: absolute; bottom: calc(14px + env(safe-area-inset-bottom)); left: 0; right: 0; text-align: center;' +
    ' color: rgba(255,255,255,.75); font: 13px -apple-system, sans-serif; }';
  document.head.appendChild(css);
  var box = document.createElement('div');
  box.className = 'tl-zoom'; box.hidden = true;
  box.innerHTML = '<img alt=""><button type="button" aria-label="Close photo">✕</button><div class="tl-zoom-hint">Pinch or double-tap to zoom</div>';
  document.body.appendChild(box);
  var img = box.querySelector('img');
  var fit = 1, scale = 1, x = 0, y = 0, touches = {}, start = null, lastTap = 0;

  function apply() { img.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ')'; }
  function clamp() {
    var w = img.naturalWidth * scale, h = img.naturalHeight * scale, W = box.clientWidth, H = box.clientHeight;
    x = w <= W ? (W - w) / 2 : Math.min(0, Math.max(W - w, x));
    y = h <= H ? (H - h) / 2 : Math.min(0, Math.max(H - h, y));
  }
  function reset() {
    fit = Math.min(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight);
    scale = fit; x = 0; y = 0; clamp(); apply();
  }
  function zoomAt(newScale, cx, cy) {
    newScale = Math.max(fit, Math.min(fit * 6, newScale));
    x = cx - (cx - x) * newScale / scale; y = cy - (cy - y) * newScale / scale;
    scale = newScale; clamp(); apply();
  }
  function open(src) { img.onload = reset; img.src = src; box.hidden = false; if (img.complete && img.naturalWidth) reset(); }
  function close() { box.hidden = true; img.removeAttribute('src'); }

  document.addEventListener('click', function (event) {
    var t = event.target;
    if (t && t.tagName === 'IMG' && t.closest && t.closest('#photo')) open(t.src);
  });
  box.querySelector('button').addEventListener('click', close);

  function pts(e) { return Array.prototype.map.call(e.touches, function (t) { return { x: t.clientX, y: t.clientY }; }); }
  box.addEventListener('touchstart', function (e) {
    e.preventDefault();
    var p = pts(e);
    if (p.length === 2) {
      start = { d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), scale: scale, cx: (p[0].x + p[1].x) / 2, cy: (p[0].y + p[1].y) / 2, x: x, y: y };
    } else if (p.length === 1) {
      start = { px: p[0].x, py: p[0].y, x: x, y: y, moved: false };
    }
  }, { passive: false });
  box.addEventListener('touchmove', function (e) {
    e.preventDefault();
    var p = pts(e);
    if (!start) return;
    if (p.length === 2 && start.d) {
      var d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      var cx = (p[0].x + p[1].x) / 2, cy = (p[0].y + p[1].y) / 2;
      var s = Math.max(fit, Math.min(fit * 6, start.scale * d / start.d));
      x = cx - (start.cx - start.x) * s / start.scale; y = cy - (start.cy - start.y) * s / start.scale;
      scale = s; clamp(); apply();
    } else if (p.length === 1 && start.px !== undefined) {
      if (Math.abs(p[0].x - start.px) + Math.abs(p[0].y - start.py) > 8) start.moved = true;
      x = start.x + p[0].x - start.px; y = start.y + p[0].y - start.py; clamp(); apply();
    }
  }, { passive: false });
  box.addEventListener('touchend', function (e) {
    e.preventDefault();
    if (e.touches.length) { start = null; return; }
    var was = start; start = null;
    if (!was || was.moved || was.d) return;
    if (e.target.tagName === 'BUTTON') { close(); return; }
    var now = Date.now();
    if (now - lastTap < 350) {
      lastTap = 0;
      if (scale > fit * 1.05) reset(); else zoomAt(fit * 2.5, was.px, was.py);
    } else {
      lastTap = now;
      var r = img.getBoundingClientRect();
      var outside = was.px < r.left || was.px > r.right || was.py < r.top || was.py > r.bottom;
      if (outside) setTimeout(function () { if (lastTap === now) close(); }, 360);
    }
  }, { passive: false });
  box.addEventListener('wheel', function (e) { e.preventDefault(); zoomAt(scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY); }, { passive: false });
  box.addEventListener('dblclick', function (e) { if (scale > fit * 1.05) reset(); else zoomAt(fit * 2.5, e.clientX, e.clientY); });
  window.addEventListener('resize', function () { if (!box.hidden) reset(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !box.hidden) close(); });
}());
