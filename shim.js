// Fast Capture app (PWA) connector: stands in for Apps Script's google.script.run.
// The Fast Capture page is the same file as the Apps Script one (built by tools/build-pwa.mjs);
// every google.script.run call it makes is sent to the Apps Script "app door" (Api.gs doPost) instead.
// Settings (door address + key) are stored on this phone only. A setup link
//   https://<app>/#d=<Apps Script deployment id>&k=<key>   (see takeSetupLink for the older long form)
// fills them in once; the # part never leaves the phone (browsers don't send # to servers).
(function () {
  'use strict';
  var KEY = 'tlApp.settings';
  var ACTIONS = {
    getBoxCatalogV2: function () { return ['boxCatalog', {}]; },
    startSessionV2: function (p) { return ['startSession', p || {}]; },
    endSessionV2: function (id) { return ['endSession', { sessionId: id }]; },
    autoEndSessionV2: function (id) { return ['autoEndSession', { sessionId: id }]; },
    saveCaptureV2: function (p) { return ['saveCapture', p || {}]; },
    addCapturePhotoV2: function (p) { return ['addCapturePhoto', p || {}]; }
  };

  function readSettings() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeSettings(s) { localStorage.setItem(KEY, JSON.stringify(s)); }

  // A setup link: store it, then remove it from the address bar (and from history).
  // Short form (preferred):  #d=<deployment id>&k=<key>[&p=<pricing deployment id>]
  // Long form (older links): #setup=<base64 of {"url","key","pricing"}>, padding optional.
  (function takeSetupLink() {
    var hash = String(location.hash || '').replace(/^#/, '');
    if (!hash) return;
    var params = {};
    hash.split('&').forEach(function (part) {
      var at = part.indexOf('=');
      if (at > 0) params[part.slice(0, at)] = part.slice(at + 1);
    });
    var data = null;
    try {
      if (params.d && params.k) {
        var exec = function (id) { return 'https://script.google.com/macros/s/' + decodeURIComponent(id).trim() + '/exec'; };
        data = { url: exec(params.d), key: decodeURIComponent(params.k), pricing: params.p ? exec(params.p) : '' };
      } else if (params.setup) {
        var b64 = decodeURIComponent(params.setup).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        var bin = atob(b64), bytes = [];
        for (var i = 0; i < bin.length; i++) bytes.push('%' + ('0' + bin.charCodeAt(i).toString(16)).slice(-2));
        data = JSON.parse(decodeURIComponent(bytes.join('')));
      } else {
        return; // some other #, not ours
      }
      if (!data || !data.url || !data.key) throw new Error('missing address or key');
      writeSettings({ url: String(data.url).trim(), key: String(data.key).trim(), pricing: String(data.pricing || '').trim(), setAt: new Date().toISOString() });
      window.__tlSetupJustSaved = true;
    } catch (e) {
      window.__tlSetupError = 'That setup link could not be read (' + (e && e.message ? e.message : 'unknown error') +
        '). It may have been cut off when it was copied; ask for a new one.';
    }
    history.replaceState(null, '', location.pathname + location.search);
  }());

  function post(action, payload) {
    var s = readSettings();
    if (!s.url || !s.key) return Promise.reject(new Error('This phone is not connected yet. Tap ⚙ at the top to add the app key.'));
    return fetch(s.url, {
      method: 'POST',
      // text/plain keeps this a "simple" request: Apps Script can't answer a CORS preflight.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      credentials: 'omit',
      redirect: 'follow',
      body: JSON.stringify({ key: s.key, action: action, payload: payload })
    }).then(function (r) {
      if (!r.ok) throw new Error('The server answered ' + r.status + '. Will retry.');
      return r.json().catch(function () { throw new Error('The server sent an unreadable answer. Will retry.'); });
    }, function () {
      throw new Error('No connection. Will retry.');
    }).then(function (answer) {
      if (!answer || !answer.ok) {
        var message = (answer && answer.error) || 'The server refused the request.';
        if (/Not allowed/.test(message)) window.dispatchEvent(new CustomEvent('tl-not-allowed'));
        throw new Error(message);
      }
      window.__tlServer = { version: answer.version, user: answer.user };
      return answer.result;
    });
  }

  function runner(success, failure) {
    var r = {
      withSuccessHandler: function (fn) { return runner(fn, failure); },
      withFailureHandler: function (fn) { return runner(success, fn); },
      withUserObject: function () { return r; },
      getAppUrlV2: function () {
        var s = readSettings();
        setTimeout(function () { if (success) success(s.pricing || s.url || ''); }, 0);
      }
    };
    Object.keys(ACTIONS).forEach(function (name) {
      r[name] = function (arg) {
        var a = ACTIONS[name](arg);
        post(a[0], a[1]).then(function (result) { if (success) success(result); },
          function (error) { if (failure) failure(error); });
      };
    });
    return r;
  }

  window.google = window.google || {};
  window.google.script = { run: runner(null, null) };
  window.tlApp = { readSettings: readSettings, writeSettings: writeSettings, post: post };
}());
