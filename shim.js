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

  // Setup links. Short form (preferred): #d=<deployment id>&k=<key>[&p=<pricing deployment id>]
  // Long form (older links): #setup=<base64 of {"url","key","pricing"}>, padding optional.
  // parseSetup takes a whole link or just the part after #. It returns null when the text is not
  // a setup link at all, and throws when it is one but can't be read.
  function parseSetup(text) {
    var hash = String(text || '').trim();
    if (hash.indexOf('#') >= 0) hash = hash.slice(hash.indexOf('#') + 1);
    var params = {};
    hash.split('&').forEach(function (part) {
      var at = part.indexOf('=');
      if (at > 0) params[part.slice(0, at)] = part.slice(at + 1);
    });
    var data;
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
      return null;
    }
    if (!data || !data.url || !data.key) throw new Error('missing address or key');
    return { url: String(data.url).trim(), key: String(data.key).trim(), pricing: String(data.pricing || '').trim() };
  }

  // Stores a setup link's settings. Returns true when it was one; throws a readable error if it is broken.
  function applySetupLink(text) {
    var data;
    try { data = parseSetup(text); } catch (e) {
      throw new Error('That setup link could not be read (' + (e && e.message ? e.message : 'unknown error') +
        '). It may have been cut off when it was copied; ask for a new one.');
    }
    if (!data) return false;
    data.setAt = new Date().toISOString();
    writeSettings(data);
    return true;
  }

  // This phone's own setup link, to move the connection from Safari into the home-screen app (or back).
  function setupLink() {
    var s = readSettings();
    var id = function (url) { var m = String(url || '').match(/\/macros\/s\/([\w-]+)\/exec/); return m ? m[1] : ''; };
    if (!id(s.url) || !s.key) return '';
    return location.origin + location.pathname + '#d=' + id(s.url) + '&k=' + encodeURIComponent(s.key) +
      (id(s.pricing) ? '&p=' + id(s.pricing) : '');
  }

  // Opened through a setup link: store it, then remove it from the address bar (and from history).
  (function takeSetupLink() {
    if (!location.hash || location.hash.length < 2) return;
    try {
      if (!applySetupLink(location.hash)) return; // some other #, not ours
      window.__tlSetupJustSaved = true;
    } catch (e) {
      window.__tlSetupError = e.message;
    }
    history.replaceState(null, '', location.pathname + location.search);
  }());

  function post(action, payload) {
    var s = readSettings();
    if (!s.url || !s.key) return Promise.reject(new Error('This phone is not connected yet. Tap ⚙ at the top to add the app key.'));
    // A request that never gets an answer (weak signal) must not hold the upload queue for ever:
    // give up after a while and let the queue retry. Retries are safe (submissionId, photo names).
    var limit = window.__tlTimeoutMs || (action === 'ping' || action === 'boxCatalog' ? 30000 : 120000);
    var abort = window.AbortController ? new AbortController() : null;
    var timedOut = false;
    var timer = setTimeout(function () { timedOut = true; if (abort) abort.abort(); }, limit);
    var request = fetch(s.url, {
      method: 'POST',
      // text/plain keeps this a "simple" request: Apps Script can't answer a CORS preflight.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      credentials: 'omit',
      redirect: 'follow',
      signal: abort ? abort.signal : undefined,
      body: JSON.stringify({ key: s.key, action: action, payload: payload })
    }).then(function (r) {
      if (!r.ok) throw new Error('The server answered ' + r.status + '. Will retry.');
      return r.json().catch(function () {
        throw new Error(timedOut ? 'The server took too long. Will retry.' : 'The server sent an unreadable answer. Will retry.');
      });
    }, function () {
      throw new Error(timedOut ? 'The server took too long. Will retry.' : 'No connection. Will retry.');
    });
    // Browsers without AbortController: stop waiting anyway.
    var giveUp = new Promise(function (resolve, reject) {
      setTimeout(function () { reject(new Error('The server took too long. Will retry.')); }, limit + 2000);
    });
    return Promise.race([request, giveUp]).then(function (answer) {
      clearTimeout(timer);
      return answer;
    }, function (error) {
      clearTimeout(timer);
      throw error;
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
  window.tlApp = { readSettings: readSettings, writeSettings: writeSettings, post: post, applySetupLink: applySetupLink, setupLink: setupLink };
}());
