/* The container's own script. Loaded by the home screen and by each
   sub-app page.

   It does three jobs:
     1. registers the shared offline worker, and offers the reload prompt
        when a new container version is genuinely ready
     2. keeps one Appearance setting and writes it into each sub-app's own
        preference, in that app's own format — no sub-app is modified
     3. drives the Settings screen: one update line per sub-app, each with
        its own button

   Loaded from the home screen as "shell.js" and from a sub-app as
   "../shell.js", so the container root is worked out from this script's
   own address rather than assumed. */
(function () {
  "use strict";

  var self_src = (document.currentScript && document.currentScript.src) || "";
  var ROOT = self_src ? new URL("./", self_src).href : new URL("./", location.href).href;
  var at = function (p) { return new URL(p, ROOT).href; };

  var THEME_KEY = "cna.theme";
  var LAST_CHECK_KEY = "cna.lastUpdateCheck";
  var CHECK_GAP_MS = 10 * 60 * 1000;

  var reg = null;
  var lastCheck = 0;

  /* ------------------------------------------------------------------
     Appearance

     Each sub-app already stores its own light/dark choice, in its own
     shape. Rather than reach inside either app and change how it reads
     that, the container writes the value each app already expects. The
     apps then start up in the right mode having never been touched.
     ------------------------------------------------------------------ */

  function readTheme() {
    try { return localStorage.getItem(THEME_KEY) || "auto"; } catch (e) { return "auto"; }
  }

  function deviceIsDark() {
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }

  function applyThemeLocally(mode) {
    if (mode === "light" || mode === "dark") {
      document.documentElement.setAttribute("data-cna-theme", mode);
    } else {
      document.documentElement.removeAttribute("data-cna-theme");
    }
  }

  /* How much lower the page starts on an iPhone's home screen, to clear the
     soft shade the phone draws under its clock. Some iPhone versions also
     report no room for the clock while still drawing it over the page; the
     page then fills the whole screen, and that room is added here. */
  var CLEAR_SHADE = 20;
  var CLOCK_ROOM = 54;

  function clearTheClock() {
    var root = document.documentElement;
    var drop = 0;
    if (window.navigator.standalone === true && document.body) {
      var probe = document.createElement("div");
      probe.style.cssText = "position:fixed;top:0;left:0;width:0;visibility:hidden;height:env(safe-area-inset-top)";
      document.body.appendChild(probe);
      var room = probe.getBoundingClientRect().height;
      document.body.removeChild(probe);
      if (room > 0) drop = CLEAR_SHADE;
      else if (window.innerHeight >= window.screen.height) drop = CLEAR_SHADE + CLOCK_ROOM;
    }
    if (drop) {
      root.style.setProperty("--cna-drop", drop + "px");
      root.setAttribute("data-cna-drop", "");
    } else {
      root.style.removeProperty("--cna-drop");
      root.removeAttribute("data-cna-drop");
    }
  }
  clearTheClock();
  window.addEventListener("resize", clearTheClock);
  window.addEventListener("load", clearTheClock);

  /* The phone's own bar, where it can be coloured, follows the page. */
  function paintPhoneBar() {
    var tag = document.querySelector('meta[name="theme-color"]');
    var paper = getComputedStyle(document.documentElement).getPropertyValue("--cna-paper").trim();
    if (tag && paper) tag.setAttribute("content", paper);
  }

  function followPhoneBar() {
    paintPhoneBar();
    try {
      var watch = new MutationObserver(paintPhoneBar);
      var only = { attributes: true, attributeFilter: ["data-theme", "data-cna-theme"] };
      watch.observe(document.documentElement, only);
      var ot = document.getElementById("ot-form-builder");
      if (ot) watch.observe(ot, only);
      window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintPhoneBar);
    } catch (e) {}
  }

  /* The four apps each keep everything in one bundle and all understand
     "auto", so the same shape works for every store. */
  var THEMED = ["driveotlog.v1", "otlog.v1", "taxiclaims.v1", "mileage.v1"];
  function writeThemeToBundle(key, mode) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return false;
      var db = JSON.parse(raw);
      if (!db || typeof db !== "object") return false;
      db.settings = db.settings || {};
      if (db.settings.theme === mode) return true;
      db.settings.theme = mode;
      localStorage.setItem(key, JSON.stringify(db));
      return true;
    } catch (e) { return false; }
  }

  /* OT Builder stores only "light" or "dark", so "auto" is resolved to
     whatever the phone is set to at the moment the choice is made. */
  function writeThemeToOtBuilder(mode) {
    try {
      var value = mode === "auto" ? (deviceIsDark() ? "dark" : "light") : mode;
      localStorage.setItem("otFormBuilder.theme", value);
      return true;
    } catch (e) { return false; }
  }

  function setTheme(mode) {
    try { localStorage.setItem(THEME_KEY, mode); } catch (e) {}
    applyThemeLocally(mode);
    THEMED.forEach(function (key) { writeThemeToBundle(key, mode); });
    writeThemeToOtBuilder(mode);
  }

  /* An app opened for the first time after the choice was made, or one that
     was never told, still has the old answer. Its page is put right on the
     spot, and its store the next time the main page opens: writing to it
     while the app is running would only be overwritten. */
  function catchUpTheme() {
    var mode;
    try { mode = localStorage.getItem(THEME_KEY); } catch (e) {}
    if (!mode) return;
    if (document.querySelector(".cna-hub")) {
      THEMED.forEach(function (key) { writeThemeToBundle(key, mode); });
    } else if (!document.getElementById("ot-form-builder")) {
      if (mode === "auto") document.documentElement.removeAttribute("data-theme");
      else document.documentElement.setAttribute("data-theme", mode);
    }
  }

  applyThemeLocally(readTheme());
  catchUpTheme();

  /* ------------------------------------------------------------------
     Text size

     Both apps set their text in fixed pixels, so there is no root size to
     turn up — changing one would do nothing. Zoom is the honest tool
     here: it scales the whole CSS pixel space, so every size in both
     apps grows together, including ones written years ago.

     It also shrinks the usable width in the same breath, which is what
     saves it: the layout simply reflows narrower instead of running off
     the side of the screen. Applied the moment this script runs rather
     than on load, so the page is not painted small and then jumped. */

  var SIZE_KEY = "cna.textScale";
  var SIZES = ["0.9", "1", "1.15", "1.3"];

  function readScale() {
    var v;
    try { v = localStorage.getItem(SIZE_KEY); } catch (e) {}
    return SIZES.indexOf(v) === -1 ? "1" : v;
  }

  function applyScale(value) {
    var el = document.documentElement;
    if (value === "1") el.style.removeProperty("zoom");
    else el.style.zoom = value;
  }

  function setScale(value) {
    try { localStorage.setItem(SIZE_KEY, value); } catch (e) {}
    applyScale(value);
  }

  applyScale(readScale());

  /* ------------------------------------------------------------------
     Talking to the offline worker
     ------------------------------------------------------------------ */

  function ask(message) {
    return new Promise(function (resolve) {
      if (!navigator.serviceWorker || !navigator.serviceWorker.controller) { resolve(null); return; }
      var ch = new MessageChannel();
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(null); } }, 20000);
      ch.port1.onmessage = function (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(e.data);
      };
      navigator.serviceWorker.controller.postMessage(message, [ch.port2]);
    });
  }

  function fetchVersionFile(id) {
    return fetch(at(id + "/version.json"), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  /* ------------------------------------------------------------------
     The container's own update prompt

     Carried over from DOT.log unchanged in spirit: the incoming worker
     waits, the page offers one tap, and a half-typed entry is protected
     by a first tap that explains instead of acting.
     ------------------------------------------------------------------ */

  /* Any sub-app may expose window.cnaHasUnsaved to protect a half-typed
     entry from a reload. DOT.log named its own hook before there was a
     second app to share it, so that name is still honoured. */
  /* Set once Settings has drawn the container's own update line, so a
     release that turns up while that screen is open reaches it. */
  var repaintShellRow = null;
  var repaintBackup = null;
  var repaintOtKeep = null;
  var openSettings = null;

  function hasUnsavedWork() {
    try {
      var fn = window.cnaHasUnsaved || window.dotlogHasUnsaved;
      return typeof fn === "function" && !!fn();
    } catch (e) { return false; }
  }

  function showUpdateBar(worker) {
    /* Settings may be open with the container's line already drawn as
       up to date, so tell it a new one has landed. */
    if (repaintShellRow) { try { repaintShellRow(); } catch (e) {} }
    if (document.getElementById("cna-update-bar")) return;

    var bar = document.createElement("div");
    bar.id = "cna-update-bar";
    bar.className = "cna-update-bar";

    var label = document.createElement("span");
    label.textContent = "Update ready";

    var btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "Reload";

    var armed = false;
    btn.addEventListener("click", function () {
      if (hasUnsavedWork() && !armed) {
        armed = true;
        label.textContent = "You have an unsaved entry — reloading loses it";
        btn.textContent = "Reload anyway";
        return;
      }
      btn.disabled = true;
      btn.textContent = "Updating…";
      worker.postMessage({ type: "SKIP_WAITING" });
    });

    bar.appendChild(label);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  /* If the prompt is ignored for long enough, take the update anyway on a
     later launch — otherwise a phone that is never fully closed and never
     tapped sits on one version forever. Straight from DOT.log. */
  var STALL_KEY = "cna.updateSeen";
  var STALL_MS = 7 * 24 * 60 * 60 * 1000;

  function noteWaiting(worker) {
    var since = 0;
    try { since = parseInt(localStorage.getItem(STALL_KEY), 10) || 0; } catch (e) {}
    if (!since) {
      try { localStorage.setItem(STALL_KEY, String(Date.now())); } catch (e) {}
      return;
    }
    if (Date.now() - since > STALL_MS) {
      try { localStorage.removeItem(STALL_KEY); } catch (e) {}
      worker.postMessage({ type: "SKIP_WAITING" });
    }
  }

  function watchForUpdates(r) {
    if (r.waiting && navigator.serviceWorker.controller) {
      noteWaiting(r.waiting);
      showUpdateBar(r.waiting);
    }
    r.addEventListener("updatefound", function () {
      var incoming = r.installing;
      if (!incoming) return;
      incoming.addEventListener("statechange", function () {
        if (incoming.state === "installed" && navigator.serviceWorker.controller) showUpdateBar(incoming);
      });
    });
  }

  var reloading = false;
  if (navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
  }

  /* ------------------------------------------------------------------
     Home screen order

     Hold an icon down to start moving things, drag it where you want it,
     tap anywhere else to finish — the way a phone does it. The order is
     remembered on this device only.
     ------------------------------------------------------------------ */

  var ORDER_KEY = "cna.appOrder";

  /* Today's date, shown at the top of the home screen. Both apps are about
     which day you worked, so it is worth reading before anything is tapped.
     Redrawn when the app comes back to the foreground and once a minute, so
     a phone left open overnight is not still showing yesterday. */
  function initToday() {
    var dayEl = document.getElementById("cna-today-day");
    var dateEl = document.getElementById("cna-today-date");
    if (!dayEl || !dateEl) return;

    var shown = "";

    function paint() {
      var now = new Date();
      var stamp = now.toDateString();
      if (stamp === shown) return;
      shown = stamp;
      try {
        dayEl.textContent = now.toLocaleDateString(undefined, { weekday: "long" });
        dateEl.textContent = now.toLocaleDateString(undefined, {
          day: "numeric", month: "long"
        });
      } catch (e) {
        dayEl.textContent = "";
        dateEl.textContent = now.toDateString();
      }
    }

    paint();
    setInterval(paint, 60000);
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) paint();
    });
  }

  /* ------------------------------------------------------------------
     The line of figures under the date

     The home screen never reads a sub-app's storage. Each app leaves its
     own small summary under "cna.card.<id>" and this only arranges
     whatever it finds — so an app can be rebuilt, or decide to say
     something different, without a line of this changing. An app that
     has never been opened has left nothing, and simply contributes
     nothing rather than breaking the row.

     Everything read here was written by another app, so it is treated as
     untrusted: values become text through textContent, and the only link
     that can be built is a plain #screen inside that app's own folder.
     ------------------------------------------------------------------ */

  function readCards() {
    var out = [];
    APPS.forEach(function (app) {
      var card;
      try { card = JSON.parse(localStorage.getItem("cna.card." + app.id) || "null"); }
      catch (e) { return; }
      if (!card || !Array.isArray(card.items)) return;
      card.items.forEach(function (item) {
        if (!item || item.value === undefined || item.value === null) return;
        /* only a bare #screen name is accepted, so nothing an app writes
           can turn into a link off to somewhere else */
        var go = typeof item.go === "string" && /^#[a-z-]{1,20}$/.test(item.go)
          ? app.id + "/" + item.go
          : null;
        out.push({
          value: String(item.value).slice(0, 12),
          label: String(item.label || "").slice(0, 22),
          app: app.id,
          key: String(item.key || ""),
          alert: !!item.alert,
          weight: typeof item.weight === "number" && isFinite(item.weight) ? item.weight : 0,
          go: go
        });
      });
    });
    /* One app's figures stay together, hours beside what they are worth,
       and within that by the weight the app gave each. Never by the
       value, so a figure never moves as its number changes. */
    var top = {};
    out.forEach(function (f) { top[f.app] = Math.max(top[f.app] || 0, f.weight); });
    out.sort(function (a, b) { return top[b.app] - top[a.app] || b.weight - a.weight; });
    /* what is waiting to be claimed is the headline, and the same money
       twice on one screen reads as two lots of it */
    return out.filter(function (f) {
      return f.key !== "older" && f.app !== "taxi" && f.app !== "off";
    });
  }

  /* everything on this screen that is worked out from the apps' cards,
     so it can all be brought up to date in one go */
  var homePaints = [];
  function repaintHome() { homePaints.forEach(function (p) { p(); }); }
  function keepPainted(paint) {
    homePaints.push(paint);
    paint();
    /* coming back from an app is often a back gesture rather than a fresh
       load, so repaint whenever this page is looked at again */
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) paint();
    });
    window.addEventListener("pageshow", paint);
  }

  /* ------------------------------------------------------------------
     The headline: what is waiting to be claimed

     Each app adds up its own claims and leaves the total in its card.
     An app that has not been updated since this was added leaves none —
     apps update one at a time, so on any given phone that is normal, and
     a headline that quietly left its money out would be worse than none.
     So such an app is asked for its list, the same question Mark claimed
     asks, and the answer is kept until that app next writes its card.
     ------------------------------------------------------------------ */

  var CLAIMS_SEEN_KEY = "cna.claims.v1";
  var claimsAsking = false, claimsFailed = {};

  function cardOf(id) {
    try { return JSON.parse(localStorage.getItem("cna.card." + id) || "null"); }
    catch (e) { return null; }
  }
  function claimsSeen() {
    try {
      var v = JSON.parse(localStorage.getItem(CLAIMS_SEEN_KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch (e) { return {}; }
  }
  function dayNow() {
    var d = new Date();
    return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2);
  }

  function readClaims() {
    var sum = { amount: 0, km: 0, count: 0, missing: [] };
    var today = dayNow(), seen = claimsSeen();
    function plus(n) { return typeof n === "number" && isFinite(n) && n > 0 ? n : 0; }
    CLAIM_APPS.forEach(function (id) {
      var card = cardOf(id);
      if (!card) return;
      var list = card.claims;
      if (!Array.isArray(list)) {
        if (!card.hasData) return;
        var was = seen[id];
        /* a month of driving becomes owed when the month turns, so an
           answer from last month is no longer the answer */
        if (!was || was.at !== card.at || was.month !== today.slice(0, 7)) {
          sum.missing.push(id);
          return;
        }
        list = [was];
      }
      list.forEach(function (c) {
        if (!c || (typeof c.from === "string" && c.from > today)) return;
        sum.amount += plus(c.amount);
        sum.km += plus(c.km);
        sum.count += plus(c.count);
      });
    });
    return sum;
  }

  function askForClaims(ids, then) {
    claimsAsking = true;
    Promise.all(ids.map(function (id) {
      return askApp(id, { ask: "claims" }).then(function (res) {
        var card = cardOf(id);      /* opening it made it write a new one */
        if (!card || Array.isArray(card.claims)) return;
        if (!res || !res.ok || !Array.isArray(res.items)) { claimsFailed[id] = true; return; }
        var got = { at: card.at, month: dayNow().slice(0, 7), amount: 0, km: 0, count: res.items.length };
        res.items.forEach(function (it) {
          var v = String(it && it.value || "").replace(/,/g, "");
          var m = /^\$(\d+(?:\.\d+)?)$/.exec(v);
          if (m) { got.amount += +m[1]; return; }
          m = /^(\d+(?:\.\d+)?) km$/.exec(v);
          if (m) got.km += +m[1];
        });
        var seen = claimsSeen();
        seen[id] = got;
        try { localStorage.setItem(CLAIMS_SEEN_KEY, JSON.stringify(seen)); }
        catch (e) { claimsFailed[id] = true; }
      });
    })).then(function () { claimsAsking = false; then(); });
  }

  function initHead() {
    var head = document.getElementById("cna-head");
    var big = document.getElementById("cna-owed");
    var small = document.getElementById("cna-owed-sub");
    if (!head || !big || !small) return;

    /* Written only when it changes: this is read aloud when it does. */
    function say(el, text) { if (el.textContent !== text) el.textContent = text; }

    keepPainted(function () {
      var c = readClaims();
      var ask = c.missing.filter(function (id) { return !claimsFailed[id]; });
      if (ask.length && !claimsAsking) askForClaims(ask, repaintHome);

      var money = "$" + c.amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      var km = (Math.round(c.km * 10) / 10).toFixed(1) + " km";
      var figure = c.amount > 0 ? money : c.km > 0 ? km : c.count ? String(c.count) : "";
      var bits = [];
      if (c.amount > 0 && c.km > 0) bits.push("and " + km);
      if (c.count) bits.push(c.count + (c.count === 1 ? " claim waiting" : " claims waiting"));
      if (ask.length) bits = ["Adding up your claims\u2026"];
      else if (c.missing.length) {
        bits.push("Open " + c.missing.map(function (id) {
          return APPS.filter(function (a) { return a.id === id; })[0].name;
        }).join(" and ") + " to add it in");
      }
      head.classList.toggle("is-owed", !!figure);
      big.style.setProperty("--n", Math.max(6, figure.length));
      say(big, figure || (c.missing.length ? "" : "Nothing to claim"));
      say(small, bits.join(" \u00b7 "));
    });
  }

  function initStrip() {
    var box = document.getElementById("cna-strip");
    if (!box) return;

    keepPainted(function () {
      var figures = readCards();
      box.textContent = "";
      if (!figures.length) return;

      var row = document.createElement("div");
      row.className = "cna-strip-row";
      figures.forEach(function (f) {
        var cell = document.createElement(f.go ? "a" : "div");
        cell.className = "cna-fig";
        if (f.go) cell.setAttribute("href", f.go);

        var n = document.createElement("span");
        n.className = "cna-fig-n";
        n.textContent = f.value;

        var l = document.createElement("span");
        l.className = "cna-fig-l";
        l.textContent = f.label;

        cell.appendChild(n);
        cell.appendChild(l);
        row.appendChild(cell);
      });
      box.appendChild(row);
    });
  }

  /* ------------------------------------------------------------------
     What still needs doing

     The figures say what the numbers are. This says what the job is —
     and tapping one lands on the screen where it gets done.

     Same bargain as everything else here: the home screen never looks
     inside an app. Each app writes its own list of jobs under "todo" in
     its own card, in its own words, and this only arranges what it
     finds. An app with nothing outstanding writes nothing and this
     takes up no height at all, which is the point: a clear day should
     look clear.
     ------------------------------------------------------------------ */

  var TODO_SHOWN = 3;

  function readTodos() {
    var out = [];
    APPS.forEach(function (app) {
      var card;
      try { card = JSON.parse(localStorage.getItem("cna.card." + app.id) || "null"); }
      catch (e) { return; }
      if (!card || !Array.isArray(card.todo)) return;
      /* no app gets to fill the home screen on its own */
      card.todo.slice(0, 3).forEach(function (t) {
        if (!t || typeof t.text !== "string") return;
        var text = t.text.replace(/\s+/g, " ").trim();
        if (!text) return;
        out.push({
          text: text.slice(0, 60),
          settings: false,
          /* the app says this job is money waiting to be claimed, so the
             row opens the claims sheet rather than the app */
          claim: !!t.claim,
          weight: typeof t.weight === "number" && isFinite(t.weight) ? t.weight : 0,
          /* only a bare #screen name is accepted, so nothing an app
             writes can turn into a link off to somewhere else */
          go: typeof t.go === "string" && /^#[a-z-]{1,20}$/.test(t.go)
            ? app.id + "/" + t.go
            : null
        });
      });
    });
    /* Backing up is this page's own job now, not any app's, so it is
       raised here — once, for the worst of them — from the dates the
       apps publish in their cards. Four apps nagging separately about
       the same one press was the thing this replaced. */
    var withData = backupAges().filter(function (a) { return a.hasData; });
    if (withData.length) {
      var never = withData.filter(function (a) { return !a.at; });
      var oldest = withData.slice().sort(function (a, b) {
        return (a.at || 0) - (b.at || 0);
      })[0];
      var d = ageDays(oldest.at);
      if (never.length || d >= 30) {
        out.push({
          text: never.length === withData.length ? "Back up \u2014 never done"
              : never.length ? "Back up \u2014 " + never.length + " never done"
              : "Back up \u2014 oldest is " + d + " days ago",
          /* Above everything when nothing has ever been backed up: an
             unclaimed receipt is money waiting, but no backup at all is
             the whole lot one dropped phone from gone. A merely stale one
             sits above housekeeping and below money. */
          weight: never.length ? 25 : 12,
          go: null,
          settings: true
        });
      }
    }

    /* by the weight each app gave the job, so the order is the app's
       judgement of what matters rather than whichever app was opened
       last */
    out.sort(function (a, b) { return b.weight - a.weight; });
    return out;
  }

  /* ------------------------------------------------------------------
     The number on the app icon

     How many things are waiting: every claim in the headline, plus
     each job listed at the foot of the page. A glance at the phone says
     whether anything is waiting without the app being opened at all, and
     everything it counts can be found on the page it opens.

     Off until asked for. A phone will not show the number without
     permission to notify, and springing that on eighty people for a
     number none of them asked for is not a trade worth making.

     It is set while the app is open and stays put after it closes. A
     web app cannot wake itself to recount, so the number is as of the
     last time the home screen was looked at — which is the honest
     limit of this, and why it counts jobs rather than showing figures
     that would look live and not be.
     ------------------------------------------------------------------ */

  var BADGE_KEY = "cna.badge.v1";

  function badgeSupported() {
    return typeof navigator !== "undefined" &&
           typeof navigator.setAppBadge === "function" &&
           typeof navigator.clearAppBadge === "function";
  }

  function badgeWanted() {
    try { return localStorage.getItem(BADGE_KEY) === "on"; }
    catch (e) { return false; }
  }

  /* Never throws and never reports: by the time this runs the switch is
     already on, and a phone that quietly stops honouring it is not
     something to interrupt someone's day over. */
  function paintBadge(count) {
    if (!badgeSupported()) return;
    try {
      var p = (!badgeWanted() || !count)
        ? navigator.clearAppBadge()
        : navigator.setAppBadge(count);
      if (p && p.catch) p.catch(function () {});
    } catch (e) {}
  }

  /* the jobs the headline does not already cover */
  function otherJobs() { return readTodos().filter(function (j) { return !j.claim; }); }
  function waitingCount() {
    var c = readClaims();
    /* until an older app has answered, its own reminder stands in */
    return otherJobs().length + (c.missing.length
      ? readTodos().filter(function (j) { return j.claim; }).length
      : c.count);
  }

  function initBadgePicker() {
    var title = document.getElementById("cna-badge-title");
    var card = document.getElementById("cna-badge-card");
    var box = document.getElementById("cna-badge-picker");
    var note = document.getElementById("cna-badge-note");
    if (!title || !card || !box || !note) return;
    if (!badgeSupported()) return;   /* left hidden, as the markup has it */

    title.hidden = false;
    card.hidden = false;

    function paint() {
      var want = badgeWanted();
      paintPicker(box, function (b) { return (b.dataset.badge === "on") === want; });
    }

    box.addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-badge]") : null;
      if (!b) return;
      note.hidden = true;

      if (b.getAttribute("data-badge") !== "on") {
        try { localStorage.setItem(BADGE_KEY, "off"); } catch (err) {}
        paint();
        paintBadge(0);
        return;
      }

      /* An iPhone shows this only for an app it is allowed to notify;
         elsewhere it needs no permission at all. So permission is asked
         for where it can be, and then the number is simply tried —
         whether it actually took is the honest test, rather than this
         app guessing which kind of phone it is on. */
      var ask = (typeof Notification !== "undefined" &&
                 Notification.permission === "default")
        ? Notification.requestPermission().catch(function () { return null; })
        : Promise.resolve(null);

      ask.then(function () {
        return navigator.setAppBadge(waitingCount());
      }).then(function () {
        try { localStorage.setItem(BADGE_KEY, "on"); } catch (err) {}
        paint();
      }).catch(function () {
        note.textContent = "Your phone would not show the number. " +
          "Allow notifications for this app in your phone settings, then try again.";
        note.hidden = false;
        paint();
      });
    });

    paint();
  }

  /* One of a row of choices, with the red sliding to it. The first time
     it is simply put there: nothing has been chosen yet, so nothing
     should appear to move. */
  function paintPicker(box, isOn) {
    var pill = box.querySelector(".cna-seg-pill");
    var fresh = !pill;
    if (fresh) {
      pill = document.createElement("i");
      pill.className = "cna-seg-pill is-still";
      pill.setAttribute("aria-hidden", "true");
      box.insertBefore(pill, box.firstChild);
    }
    var any = false;
    [].forEach.call(box.querySelectorAll("button"), function (b, i) {
      var on = isOn(b);
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-pressed", String(on));
      if (!on) return;
      any = true;
      var was = +pill.style.getPropertyValue("--i") || 0;
      if (!fresh) pill.classList.remove("is-still");
      pill.classList.toggle("goes-left", i < was);
      pill.style.setProperty("--i", i);
    });
    pill.hidden = !any;
  }

  function initTodos() {
    var box = document.getElementById("cna-todo");
    if (!box) return;
    var showAll = false;

    function paint() {
      var jobs = otherJobs();
      paintBadge(waitingCount());      /* the icon is kept in step here */
      box.textContent = "";
      if (!jobs.length) return;

      /* Past three, the rest open with a tap. When only one would be
         hidden it is simply shown: the row that offers it takes the same
         height as the job itself. */
      var shown = showAll || jobs.length <= TODO_SHOWN + 1
        ? jobs.length : TODO_SHOWN;
      var list = document.createElement("div");
      list.className = "cna-todo-list";

      jobs.slice(0, shown).forEach(function (j) {
        /* An app's job is a link into that app. A job this page can
           finish itself — marking claims, backing up — is a button,
           because neither is a page you can link to. */
        var acts = j.settings || j.claim;
        var row = document.createElement(acts ? "button" : (j.go ? "a" : "div"));
        row.className = "cna-todo-row";
        if (acts) {
          row.type = "button";
          row.addEventListener("click", j.settings
            ? function () { if (openSettings) openSettings(); }
            : openClaims);
        } else if (j.go) {
          row.setAttribute("href", j.go);
        }

        var t = document.createElement("span");
        t.className = "cna-todo-text";
        t.textContent = j.text;
        row.appendChild(t);

        if (j.go || j.settings || j.claim) {
          var go = document.createElement("span");
          go.className = "cna-todo-go";
          go.setAttribute("aria-hidden", "true");
          go.textContent = "›";
          row.appendChild(go);
        }
        list.appendChild(row);
      });

      if (shown < jobs.length) {
        var more = document.createElement("button");
        more.type = "button";
        more.className = "cna-todo-row cna-todo-more";
        more.textContent = "Show " + (jobs.length - shown) + " more";
        more.addEventListener("click", function () {
          showAll = true;
          paint();
          /* the button is gone, so the first job it revealed takes over */
          var first = box.querySelectorAll(".cna-todo-row")[TODO_SHOWN];
          if (first && first.focus) first.focus({ preventScroll: true });
        });
        list.appendChild(more);
      }

      box.appendChild(list);
    }

    keepPainted(paint);
  }

  /* ------------------------------------------------------------------
     The week under the figures

     Same bargain as the figures: the home screen never reads a sub-app's
     storage. Each app says which days it had something on, what to call
     it and what colour it is, under "marks" in its own card. This only
     draws what it finds, so an app can change its mind about any of that
     without a line of this changing, and an app that has never been
     opened simply contributes no colour.

     A week rather than a month by choice: a month grid is tall enough to
     push the app icons off the bottom of the screen, and the icons are
     the reason people open this page. Tapping the heading opens the
     month for the times that is actually wanted.
     ------------------------------------------------------------------ */

  /* Checked in UTC against UTC. Building a local Date and reading it back
     through toISOString compares local midnight with a UTC day, which is a
     different date everywhere east of Greenwich — here in +08 that would
     reject every real date. */
  function realDate(v) {
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var b = v.split("-"), y = +b[0], mo = +b[1], da = +b[2];
    var d = new Date(Date.UTC(y, mo - 1, da));
    return d.getUTCFullYear() === y && d.getUTCMonth() + 1 === mo && d.getUTCDate() === da;
  }

  /* a see-through version of a six-digit hex colour */
  function tint(hex, a) {
    var n = parseInt(String(hex).slice(1), 16);
    return "rgba(" + (n >> 16 & 255) + "," + (n >> 8 & 255) + "," + (n & 255) + "," + a + ")";
  }

  /* ------------------------------------------------------------------
     Overseas trips, read from Overseas Tracker's own storage

     The one place this page reads another app's records rather than a
     card the app wrote for it. Ben asked for it so trips show without
     waiting on a change to Nantha's app. It only ever reads: the saved
     projects in its database and the form it has open, never a write.
     If a later Overseas Tracker keeps its dates differently, this finds
     nothing and the calendar shows no trips. It never errors. Once that
     app publishes its own card with marks, the card wins and this stops.
     ------------------------------------------------------------------ */
  var OT_COLOUR = "#ED2227";
  var otTrips = [];             /* [{ from, to, detail }] */

  /* the days one project covers, as runs of consecutive days */
  function otSpans(project, fallbackName) {
    var data = project && project.data;
    if (!data || typeof data !== "object") return [];
    var detail = String(data.programTitle || fallbackName || "").trim().slice(0, 40);
    var dates = Array.isArray(data.selectedCalendarDates)
      ? data.selectedCalendarDates.filter(realDate) : [];
    if (!dates.length && realDate(data.firstDate) && realDate(data.endDate) && data.firstDate <= data.endDate) {
      return [{ from: data.firstDate, to: data.endDate, detail: detail }];
    }
    dates = dates.filter(function (d, i, a) { return a.indexOf(d) === i; }).sort();
    var out = [], run = null;
    dates.forEach(function (d) {
      if (run) {
        var b = run.to.split("-");
        var next = new Date(Date.UTC(+b[0], +b[1] - 1, +b[2] + 1)).toISOString().slice(0, 10);
        if (d === next) { run.to = d; return; }
        out.push(run);
      }
      run = { from: d, to: d, detail: detail };
    });
    if (run) out.push(run);
    return out;
  }

  /* ------------------------------------------------------------------
     Keeping overseas forms

     Overseas Tracker holds one draft at a time, in a single storage key.
     "Start New Draft" removes that key with no warning and keeps no
     copy, so a form that was never saved as a Project is gone the moment
     the next one is started -- taking its dates off the calendar with it.

     How that app manages its own drafts is its business and is not
     changed here. Instead the container keeps its own copy of whatever
     the draft held. The calendar reads those copies, and any one of them
     can be handed back as a file for that app's own Load Project button
     to open -- the same shape it writes itself. Nothing is ever written
     into its storage, and none of its files are touched.
     ------------------------------------------------------------------ */

  var OT_KEEP_KEY = "cna.ot.keep";
  var OT_KEEP_MAX = 6;

  function otDraftNow() {
    try {
      var raw = localStorage.getItem("otFormBuilder.draft") ||
                localStorage.getItem("otFormBuilderDraft");
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function readOtKeep() {
    try {
      var list = JSON.parse(localStorage.getItem(OT_KEEP_KEY) || "[]");
      return Array.isArray(list) ? list.filter(function (k) {
        return k && typeof k === "object" && k.project;
      }) : [];
    } catch (e) { return []; }
  }

  /* A trip is its dates, so that is the identity. Keying on the title
     instead would file a new copy on every letter typed into it. */
  function otKeepKeyOf(project) {
    var d = project && project.data;
    if (!d) return "";
    var dates = Array.isArray(d.selectedCalendarDates)
      ? d.selectedCalendarDates.filter(realDate).sort() : [];
    var from = realDate(d.firstDate) ? d.firstDate : dates[0];
    var to = realDate(d.endDate) ? d.endDate : dates[dates.length - 1];
    return from && to ? from + "|" + to : "";
  }

  function keepOtDraft() {
    var project = otDraftNow();
    var id = otKeepKeyOf(project);
    /* A form with no dates on it yet says nothing the calendar can use
       and nothing worth handing back, so it is not kept. */
    if (!id) return;

    var list = readOtKeep();
    var title = String((project.data && project.data.programTitle) || "").trim();
    var at = Date.now();
    var row = { id: id, at: at, title: title, project: project };

    var existing = -1;
    list.forEach(function (k, i) { if (k.id === id) existing = i; });
    if (existing >= 0) {
      /* same trip, further along: replace it rather than pile up copies */
      if (JSON.stringify(list[existing].project) === JSON.stringify(project)) return;
      list.splice(existing, 1);
    }
    list.unshift(row);

    /* Drafts carry signature strokes and can be large. Rather than guess
       at a size limit, write and drop the oldest until it fits. */
    while (list.length) {
      try {
        localStorage.setItem(OT_KEEP_KEY, JSON.stringify(list.slice(0, OT_KEEP_MAX)));
        return;
      } catch (e) {
        if (list.length === 1) { try { localStorage.removeItem(OT_KEEP_KEY); } catch (e2) {} return; }
        list.pop();
      }
    }
  }

  function initOtKeep() {
    if (location.href.indexOf(at("ot/")) !== 0) return;
    keepOtDraft();
    /* Capture phase, so this runs before that app's own click handler --
       which is what makes it possible to copy the draft in the instant
       before "Start New Draft" deletes it. */
    document.addEventListener("click", keepOtDraft, true);
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) keepOtDraft();
    });
    window.addEventListener("pagehide", keepOtDraft);
    /* a backstop for anything that clears the draft without a click */
    setInterval(function () { if (!document.hidden) keepOtDraft(); }, 5000);
  }

  /* The kept forms, offered back as files. Overseas Tracker opens its
     own project files, and a draft is written in exactly that shape, so
     a form goes back in through its own Load Project button rather than
     this page reaching into its storage. */
  /* shared with the calendar heading, so a month is never spelled two
     different ways on the same screen */
  var MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                      "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  /* "3 - 7 Nov", or "28 Oct - 2 Nov" when it crosses a month. */
  function datesWords(from, to) {
    var a = from.split("-"), b = to.split("-");
    var am = MONTHS_SHORT[+a[1] - 1], bm = MONTHS_SHORT[+b[1] - 1];
    if (from === to) return +a[2] + " " + am;
    if (a[1] === b[1] && a[0] === b[0]) return +a[2] + " \u2013 " + (+b[2]) + " " + bm;
    return +a[2] + " " + am + " \u2013 " + (+b[2]) + " " + bm;
  }

  function initOtKeepList() {
    var fold = document.getElementById("cna-fold-otkeep");
    if (!fold) return null;
    var listBox = document.getElementById("cna-otkeep-list");
    var meta = document.getElementById("cna-otkeep-meta");
    var files = document.getElementById("cna-otkeep-files");

    function paint() {
      var list = readOtKeep();
      fold.hidden = !list.length;
      if (!list.length) return;
      meta.textContent = list.length === 1 ? "1 kept" : list.length + " kept";
      files.hidden = true;
      files.textContent = "";
      listBox.textContent = "";

      list.forEach(function (k) {
        var row = document.createElement("div");
        row.className = "cna-otkeep-row";

        var text = document.createElement("div");
        var name = document.createElement("span");
        name.className = "cna-otkeep-name";
        name.textContent = k.title || "Untitled form";
        var when = document.createElement("span");
        when.className = "cna-otkeep-when";
        when.textContent = datesWords(k.id.split("|")[0], k.id.split("|")[1]);
        text.appendChild(name);
        text.appendChild(when);

        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "cna-btn cna-btn-slim";
        btn.textContent = "Save as file";
        btn.addEventListener("click", function () {
          files.hidden = true;
          files.textContent = "";
          var blob = new Blob([JSON.stringify(k.project)], { type: "application/json" });
          var a = document.createElement("a");
          a.className = "cna-btn cna-btn-link";
          a.href = URL.createObjectURL(blob);
          a.download = (k.title || "Overseas form").replace(/[\\/:*?"<>|]/g, " ").trim() + ".json";
          a.rel = "noopener";
          a.textContent = "Save \u201c" + (k.title || "Untitled form") + "\u201d";
          files.appendChild(a);
          files.hidden = false;
        });

        row.appendChild(text);
        row.appendChild(btn);
        listBox.appendChild(row);
      });
    }
    paint();
    return paint;
  }

  function readOtTrips(done) {
    var found = [];
    var finished = false;
    function finish() {
      if (finished) return;
      finished = true;
      var seen = {};
      otTrips = found.filter(function (sp) {
        var k = sp.from + "|" + sp.to + "|" + sp.detail;
        if (seen[k]) return false;
        seen[k] = true;
        return true;
      }).slice(0, 200);
      if (done) done();
    }
    /* the form currently open in the app, saved or not */
    var live = otDraftNow();
    if (live) found = found.concat(otSpans(live));

    /* and every form the container kept before it could be wiped, so a
       trip stays on the calendar after a new draft is started */
    readOtKeep().forEach(function (k) {
      found = found.concat(otSpans(k.project, k.title));
    });

    /* projects saved inside the app */
    if (!window.indexedDB) { finish(); return; }
    setTimeout(finish, 4000);   /* a stuck database never holds the calendar up */
    var req;
    try { req = indexedDB.open("ot-form-builder-files"); }
    catch (e) { finish(); return; }
    /* Opening a database that does not exist yet would create an empty
       one. Abandoning the upgrade means a phone that has never opened
       Overseas Tracker is left exactly as it was. */
    req.onupgradeneeded = function () { try { req.transaction.abort(); } catch (e) {} };
    req.onerror = function () { finish(); };
    req.onblocked = function () { finish(); };
    req.onsuccess = function () {
      var db = req.result;
      /* step aside the moment the app itself needs to upgrade */
      db.onversionchange = function () { try { db.close(); } catch (e) {} };
      try {
        if (!db.objectStoreNames.contains("projects")) { db.close(); finish(); return; }
        var all = db.transaction("projects", "readonly").objectStore("projects").getAll();
        all.onsuccess = function () {
          (all.result || []).forEach(function (rec) {
            if (rec && rec.project) found = found.concat(otSpans(rec.project, rec.programTitle || rec.name));
          });
          try { db.close(); } catch (e) {}
          finish();
        };
        all.onerror = function () { try { db.close(); } catch (e) {} finish(); };
      } catch (e) {
        try { db.close(); } catch (e2) {}
        finish();
      }
    };
  }

  function readMarks() {
    var out = [];
    APPS.forEach(function (app) {
      var card;
      try { card = JSON.parse(localStorage.getItem("cna.card." + app.id) || "null"); }
      catch (e) { return; }
      if (!card || !Array.isArray(card.marks)) return;
      card.marks.forEach(function (m, mi) {
        if (!m) return;
        /* An app names its own marks. The name is only ever used as an id —
           in the tick list and in the calendar file — so anything that is
           not a plain word is dropped rather than trusted. */
        var markKey = String(m.key || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20) || ("m" + mi);
        var markGo = m.go;
        /* a mark carries single days, a run of days, or both */
        var spans = [];
        if (Array.isArray(m.ranges)) {
          m.ranges.forEach(function (r) {
            if (!r || !realDate(r.from) || !realDate(r.to)) return;
            if (r.to < r.from) return;                 /* backwards, ignore */
            spans.push({ from: r.from, to: r.to, detail: String(r.detail || "").slice(0, 40) });
          });
        }
        if (!m.days || typeof m.days !== "object") {
          if (!spans.length) return;
          m = { label: m.label, colour: m.colour, days: {} };
        }
        /* a colour is the one thing an app hands over that gets used as
           markup, so only a plain six-digit hex is accepted */
        if (!/^#[0-9a-fA-F]{6}$/.test(String(m.colour || ""))) return;
        var days = {};
        Object.keys(m.days).forEach(function (iso) {
          /* the shape alone is not enough — "2026-13-99" passes a pattern
             check and then quietly sits in the legend matching no day of
             any month, so the date has to be a real one */
          if (!realDate(iso)) return;
          /* Checked in UTC against UTC. Building a local Date and reading
             it back through toISOString compares local midnight with a UTC
             day, which is a different date everywhere east of Greenwich —
             here in +08 that rejected every real date and left the
             calendar blank. */
          days[iso] = String(m.days[iso] || "").slice(0, 40);
        });
        if (!Object.keys(days).length && !spans.length) return;
        out.push({
          app: app.id,
          key: markKey,
          label: String(m.label || "").slice(0, 20),
          colour: String(m.colour),
          /* Where a tap on this activity should land. Same rule as the
             figures: only a bare #screen inside that app's own folder is
             accepted, so nothing an app writes can become a link off to
             somewhere else. With none given, the app's front page. */
          go: typeof markGo === "string" && /^#[a-z-]{1,20}$/.test(markGo)
            ? app.id + "/" + markGo
            : app.id + "/",
          days: days,
          spans: spans
        });
      });
    });
    /* trips read straight from Overseas Tracker, unless it has started
       saying for itself which days it covers */
    if (otTrips.length && !out.some(function (m) { return m.app === "ot"; })) {
      out.push({
        app: "ot", key: "trip", label: "Overseas", colour: OT_COLOUR,
        go: "ot/", days: {}, spans: otTrips.slice(), band: true
      });
    }
    return out;   /* app order, so a colour never moves between days */
  }

  function initCalendar() {
    var box = document.getElementById("cna-cal");
    if (!box) return;

    var DOW = ["M", "T", "W", "T", "F", "S", "S"];
    var MONTHS = ["January", "February", "March", "April", "May", "June",
                  "July", "August", "September", "October", "November", "December"];

    var expanded = false;
    var cursor = null;       /* Date, any day inside the period being shown */
    var picked = null;       /* iso of the day tapped open */

    function pad2(n) { return (n < 10 ? "0" : "") + n; }
    function iso(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
    function startOfWeek(d) {
      var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      x.setDate(x.getDate() - ((x.getDay() + 6) % 7));   /* weeks start Monday */
      return x;
    }

    /* The week being looked at stays where it is and the rest of the
       month opens around it, or folds away. Which week that is does not
       change either way: whatever period was on screen is kept. */
    var folding = false;
    function unfold() {
      if (folding) return;
      picked = null;
      if (expanded) {
        folding = true;
        foldRest(false, function () { folding = false; expanded = false; paint(); refocus(); });
      } else {
        expanded = true;
        paint();
        refocus();
        foldRest(true);
      }
    }
    function refocus() { box.querySelector(".cna-cal-head").focus({ preventScroll: true }); }

    function foldRest(opening, then) {
      var still = !box.animate ||
        (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      if (still) { if (then) then(); return; }
      var lead = (new Date(cursor.getFullYear(), cursor.getMonth(), 1).getDay() + 6) % 7;
      var keep = Math.floor((lead + cursor.getDate() - 1) / 7);
      var rest = [].filter.call(box.querySelectorAll(".cna-cal-week-row"), function (r, i) { return i !== keep; });
      var foot = box.querySelector(".cna-cal-foot");
      if (foot) rest.push(foot);
      var last = null;
      rest.forEach(function (r) {
        var cs = getComputedStyle(r);
        var shut = { height: "0px", marginTop: "0px", paddingTop: "0px", opacity: 0 };
        var open = { height: cs.height, marginTop: cs.marginTop, paddingTop: cs.paddingTop, opacity: 1 };
        r.style.overflow = "hidden";
        last = r.animate(opening ? [shut, open] : [open, shut],
          { duration: 240, easing: "cubic-bezier(.3, .8, .3, 1)", fill: opening ? "none" : "forwards" });
        last.onfinish = function () { r.style.overflow = ""; };
      });
      /* a timer rather than the last animation's own word that it is
         done, which never comes if the phone is locked half way */
      if (then) setTimeout(then, 240);
    }

    function paint() {
      if (folding) return;
      var marks = readMarks();
      box.textContent = "";

      /* The week is drawn whether or not anything has been logged. It is
         a calendar first and a record second: on a quiet week it still
         answers what day it is and where the weekend falls, and the page
         does not change height as days get logged. */
      var today = new Date();
      var todayIso = iso(today);
      if (!cursor) cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

      /* is the period on screen the one today falls in? */
      var weekStart = startOfWeek(cursor);
      var weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 6);
      var onNow = expanded
        ? (cursor.getFullYear() === today.getFullYear() && cursor.getMonth() === today.getMonth())
        : (todayIso >= iso(weekStart) && todayIso <= iso(weekEnd));

      function step(n) {
        cursor = expanded
          ? new Date(cursor.getFullYear(), cursor.getMonth() + n, 1)
          : new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + n * 7);
        picked = null;
        paint();
      }

      /* ---- heading ---- */
      var head = document.createElement("button");
      head.type = "button";
      head.className = "cna-cal-head";
      var title = document.createElement("span");
      title.className = "cna-cal-title";
      if (expanded) {
        title.textContent = MONTHS[cursor.getMonth()] + " " + cursor.getFullYear();
      } else if (onNow) {
        title.textContent = "This week";
      } else {
        /* a week that has been swiped away from has to say which one it is */
        title.textContent = weekStart.getDate() + " " + MONTHS_SHORT[weekStart.getMonth()] +
          " – " + weekEnd.getDate() + " " + MONTHS_SHORT[weekEnd.getMonth()];
      }
      var hint = document.createElement("span");
      hint.className = "cna-cal-hint";
      hint.textContent = expanded ? "show the week" : "show the month";
      head.appendChild(title);
      head.appendChild(hint);
      head.setAttribute("aria-expanded", String(expanded));
      head.addEventListener("click", unfold);
      box.appendChild(head);

      /* ---- day-of-week row ---- */
      var dow = document.createElement("div");
      dow.className = "cna-cal-dow";
      DOW.forEach(function (d) {
        var s = document.createElement("span");
        s.textContent = d;
        dow.appendChild(s);
      });
      box.appendChild(dow);

      /* ---- the cells ---- */
      var grid = document.createElement("div");
      grid.className = "cna-cal-grid" + (expanded ? "" : " cna-cal-week");

      var cells = [];
      if (expanded) {
        var first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
        var lead = (first.getDay() + 6) % 7;
        for (var i = 0; i < lead; i++) cells.push(null);
        var last = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0).getDate();
        for (var d = 1; d <= last; d++) cells.push(new Date(cursor.getFullYear(), cursor.getMonth(), d));
        while (cells.length % 7) cells.push(null);
      } else {
        for (var k = 0; k < 7; k++) {
          cells.push(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + k));
        }
      }

      /* Drawn a week at a time so a run of days can be a single line
         underneath them. A trip that carries on past Sunday is cut flat at
         that edge and picked up rounded on the next row, the way a
         calendar shows an event continuing. */
      function drawCell(date) {
        if (!date) {
          var blank = document.createElement("div");
          blank.className = "cna-cal-cell cna-cal-blank";
          return blank;
        }
        var key = iso(date);
        var hits = marks.filter(function (m) { return Object.prototype.hasOwnProperty.call(m.days, key); });
        var inSpan = marks.some(function (m) {
          return m.spans.some(function (sp) { return key >= sp.from && key <= sp.to; });
        });
        var openable = hits.length || inSpan;

        var cell = document.createElement(openable ? "button" : "div");
        cell.className = "cna-cal-cell" +
          (key === todayIso ? " cna-cal-today" : "") +
          (key === picked ? " cna-cal-picked" : "");
        if (openable) {
          cell.type = "button";
          cell.addEventListener("click", function () {
            picked = (picked === key) ? null : key;
            paint();
          });
        }

        var n = document.createElement("span");
        n.className = "cna-cal-n";
        n.textContent = date.getDate();
        cell.appendChild(n);

        var dots = document.createElement("span");
        dots.className = "cna-cal-dots";
        hits.forEach(function (m) {
          var dot = document.createElement("i");
          dot.style.background = m.colour;
          dots.appendChild(dot);
        });
        cell.appendChild(dots);
        return cell;
      }

      for (var w = 0; w < cells.length; w += 7) {
        var row = cells.slice(w, w + 7);

        var weekEl = document.createElement("div");
        weekEl.className = "cna-cal-week-row";

        var daysEl = document.createElement("div");
        daysEl.className = "cna-cal-days";
        row.forEach(function (date) { daysEl.appendChild(drawCell(date)); });
        weekEl.appendChild(daysEl);

        /* every run of days that touches this week gets its own line */
        var real = row.filter(Boolean);
        if (real.length) {
          var rowFrom = iso(real[0]), rowTo = iso(real[real.length - 1]);
          marks.forEach(function (m) {
            m.spans.forEach(function (sp) {
              if (sp.to < rowFrom || sp.from > rowTo) return;
              var startCol = -1, endCol = -1;
              row.forEach(function (date, idx) {
                if (!date) return;
                var k = iso(date);
                if (k >= sp.from && k <= sp.to) {
                  if (startCol === -1) startCol = idx;
                  endCol = idx;
                }
              });
              if (startCol === -1) return;

              var opens = sp.from >= rowFrom, closes = sp.to <= rowTo;
              if (m.band) {
                /* A trip is a band behind the numbers, like an all-day
                   event, with a solid line along its bottom edge. It sits
                   in the day row itself, so it lines up with the days
                   exactly and leaves the dots where they are. */
                var band = document.createElement("span");
                band.className = "cna-cal-band" +
                  (opens ? " cna-cal-band-opens" : "") +
                  (closes ? " cna-cal-band-closes" : "");
                band.style.background = tint(m.colour, 0.16);
                band.style.boxShadow = "inset 0 -3px 0 " + m.colour;
                band.style.gridColumn = (startCol + 1) + " / " + (endCol + 2);
                band.style.gridRow = "1";
                daysEl.insertBefore(band, daysEl.firstChild);
                return;
              }
              var barsEl = document.createElement("div");
              barsEl.className = "cna-cal-bars";
              var bar = document.createElement("span");
              bar.className = "cna-cal-bar" +
                (opens ? " cna-cal-bar-opens" : "") +
                (closes ? " cna-cal-bar-closes" : "");
              bar.style.background = m.colour;
              bar.style.gridColumn = (startCol + 1) + " / " + (endCol + 2);
              barsEl.appendChild(bar);
              weekEl.appendChild(barsEl);
            });
          });
        }

        grid.appendChild(weekEl);
      }
      /* Swipe the grid sideways to move a week or a month. Only a
         decidedly horizontal drag counts, so scrolling the page down
         through it still works, and a swipe that started on a day must
         not also open that day — the click after it is swallowed. */
      (function () {
        var x0 = 0, y0 = 0, tracking = false, swiped = false;
        grid.addEventListener("pointerdown", function (ev) {
          if (!ev.isPrimary) return;
          x0 = ev.clientX; y0 = ev.clientY; tracking = true; swiped = false;
        });
        grid.addEventListener("pointerup", function (ev) {
          if (!tracking) return;
          tracking = false;
          var dx = ev.clientX - x0, dy = ev.clientY - y0;
          if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          swiped = true;
          step(dx < 0 ? 1 : -1);        /* drag left goes forward */
        });
        grid.addEventListener("pointercancel", function () { tracking = false; });
        grid.addEventListener("click", function (ev) {
          if (!swiped) return;
          swiped = false;
          ev.stopPropagation();
          ev.preventDefault();
        }, true);
      })();

      box.appendChild(grid);

      /* ---- the day tapped open ---- */
      if (picked) {
        var hits2 = marks.filter(function (m) { return Object.prototype.hasOwnProperty.call(m.days, picked); });
        /* a day inside a run of days reads out too, with the run's own words */
        marks.forEach(function (m) {
          m.spans.forEach(function (sp) {
            if (picked < sp.from || picked > sp.to) return;
            hits2.push({ label: m.label, colour: m.colour, go: m.go, days: (function () {
              var one = {}; one[picked] = sp.detail; return one;
            })() });
          });
        });
        if (hits2.length) {
          var line = document.createElement("div");
          line.className = "cna-cal-detail";
          var p = picked.split("-");
          var when = document.createElement("span");
          when.className = "cna-cal-detail-day";
          when.textContent = (+p[2]) + " " + MONTHS[+p[1] - 1];
          line.appendChild(when);
          /* Each activity is the way into the app that logged it. A day
             can hold several — drove, parked and worked late are three
             different apps — so the day itself cannot lead anywhere in
             particular; the activity can, and does. */
          hits2.forEach(function (m) {
            var bit = document.createElement(m.go ? "a" : "span");
            bit.className = "cna-cal-detail-bit";
            if (m.go) bit.setAttribute("href", m.go);

            var dot = document.createElement("i");
            dot.style.background = m.colour;
            bit.appendChild(dot);

            var txt = document.createElement("span");
            txt.textContent = m.days[picked] ? m.label + " " + m.days[picked] : m.label;
            bit.appendChild(txt);

            if (m.go) {
              var go = document.createElement("b");
              go.setAttribute("aria-hidden", "true");
              go.textContent = "\u203a";
              bit.appendChild(go);
            }
            line.appendChild(bit);
          });
          box.appendChild(line);
        }
      }

      /* ---- legend, and month stepping ----
         Under the month, or a week that has been moved away from. This
         week on its own needs neither: a swipe moves it, and tapping a
         day says what its dots are. */
      if (!expanded && onNow) return;
      var foot = document.createElement("div");
      foot.className = "cna-cal-foot";

      /* the arrows stay alongside the swipe: a swipe cannot be reached
         from a keyboard, and nothing on screen would otherwise say that
         moving between weeks is possible at all */
      var nav = document.createElement("div");
      nav.className = "cna-cal-nav";
      [["‹", -1], ["›", 1]].forEach(function (pair) {
        var b = document.createElement("button");
        b.type = "button";
        b.textContent = pair[0];
        b.setAttribute("aria-label",
          (pair[1] < 0 ? "Previous " : "Next ") + (expanded ? "month" : "week"));
        b.addEventListener("click", function () { step(pair[1]); });
        nav.appendChild(b);
      });
      if (!onNow) {
        var back = document.createElement("button");
        back.type = "button";
        back.className = "cna-cal-back";
        back.textContent = "Today";
        back.addEventListener("click", function () {
          cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
          picked = null;
          paint();
        });
        nav.appendChild(back);
      }
      foot.appendChild(nav);

      var legend = document.createElement("div");
      legend.className = "cna-cal-legend";
      /* nothing logged yet means nothing to explain */
      marks.forEach(function (m) {
        var s = document.createElement("span");
        var dot = document.createElement("i");
        dot.style.background = m.colour;
        s.appendChild(dot);
        var t = document.createElement("span");
        t.textContent = m.label;
        s.appendChild(t);
        legend.appendChild(s);
      });
      foot.appendChild(legend);
      box.appendChild(foot);
    }

    /* trips come out of a database, which answers a moment later, so
       the calendar is drawn at once and again when they arrive */
    function withTrips() {
      readOtTrips(function () {
        paint();
        if (typeof repaintCalPicks === "function") repaintCalPicks();
      });
    }
    paint();
    withTrips();
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { picked = null; paint(); withTrips(); }
    });
    window.addEventListener("pageshow", function () { picked = null; paint(); withTrips(); });
    homePaints.push(paint);
  }

  function initHomeScreen() {
    var grid = document.getElementById("cna-app-grid");
    if (!grid) return null;

    var tiles = function () { return [].slice.call(grid.querySelectorAll(".cna-app")); };

    function saveOrder() {
      try {
        localStorage.setItem(ORDER_KEY, JSON.stringify(tiles().map(function (t) { return t.dataset.appId; })));
      } catch (e) {}
    }

    function applySavedOrder() {
      var saved;
      try { saved = JSON.parse(localStorage.getItem(ORDER_KEY) || "null"); } catch (e) { saved = null; }
      if (!saved || !saved.length) return;
      var placed = {};
      saved.forEach(function (id) {
        var tile = grid.querySelector('[data-app-id="' + id + '"]');
        if (tile) { grid.appendChild(tile); placed[id] = true; }
      });
      /* An app added since the order was saved is not in that list, so
         moving every saved tile to the end above left the new one stranded
         at the front — in front of an arrangement someone had chosen by
         hand. Send anything unplaced to the end, where a newly installed
         app belongs, keeping the order they appear in the page. */
      tiles().forEach(function (tile) {
        if (!placed[tile.dataset.appId]) grid.appendChild(tile);
      });
    }
    applySavedOrder();

    /* ---- moving mode ---- */

    var editing = false;
    var dragTile = null;
    var pressTimer = null;
    var startX = 0, startY = 0;
    var offsetX = 0, offsetY = 0;
    var moved = false;

    /* Once the icons are moving, every tap on one is deliberately ignored
       so a drag cannot open an app by accident. That leaves someone stuck
       unless there is an obvious way out, so moving mode always shows a
       Done button. Tapping anywhere off the icons works too. */
    var doneBtn = null;

    function showDone() {
      if (doneBtn) return;
      doneBtn = document.createElement("button");
      doneBtn.type = "button";
      doneBtn.className = "cna-done";
      doneBtn.textContent = "Done";
      doneBtn.addEventListener("click", function () { setEditing(false); });
      document.body.appendChild(doneBtn);
    }

    function hideDone() {
      if (!doneBtn) return;
      doneBtn.remove();
      doneBtn = null;
    }

    function setEditing(on) {
      editing = on;
      grid.classList.toggle("is-editing", on);
      document.body.classList.toggle("cna-editing", on);
      if (on) showDone();
      else { hideDone(); saveOrder(); }
    }

    function tileUnder(x, y) {
      return tiles().filter(function (t) {
        if (t === dragTile) return false;
        var r = t.getBoundingClientRect();
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
      })[0];
    }

    /* The tile keeps its place in the grid and is only offset visually,
       so when it swaps position the other icons genuinely shift and you
       can see where it is going to land. */
    function rebase(e) {
      dragTile.style.transform = "";
      var r = dragTile.getBoundingClientRect();
      offsetX = e.clientX - r.left;
      offsetY = e.clientY - r.top;
    }

    function beginDrag(tile, e) {
      dragTile = tile;
      moved = false;
      tile.classList.add("is-dragging");
      rebase(e);
      moveDragTo(e);
    }

    function moveDragTo(e) {
      dragTile.style.transform = "";
      var r = dragTile.getBoundingClientRect();
      var dx = e.clientX - (r.left + offsetX);
      var dy = e.clientY - (r.top + offsetY);
      dragTile.style.transform = "translate(" + dx + "px," + dy + "px)";
    }

    function endDrag() {
      if (!dragTile) return;
      dragTile.classList.remove("is-dragging");
      dragTile.style.transform = "";
      dragTile = null;
      saveOrder();
    }

    /* A held link makes a phone offer its own menu — Open, Open in new tab.
       That menu appears over the app and cancels the hold, so the icons
       could never be rearranged on a phone. Refusing it here, together
       with the callout rules in the stylesheet, gives the gesture back.
       Right-click on a computer lands in the same place and is left alone
       unless the icons are actually being moved. */
    grid.addEventListener("contextmenu", function (e) {
      if (e.pointerType === "mouse" && !editing) return;
      e.preventDefault();
    });

    /* the browser's own picture-dragging would fight the reorder */
    [].forEach.call(grid.querySelectorAll(".cna-app"), function (t) {
      t.setAttribute("draggable", "false");
    });
    grid.addEventListener("dragstart", function (e) { e.preventDefault(); });

    grid.addEventListener("pointerdown", function (e) {
      var tile = e.target.closest(".cna-app");
      if (!tile) return;

      startX = e.clientX;
      startY = e.clientY;

      if (editing) {
        e.preventDefault();
        /* capture keeps the drag alive if the finger slides off the tile.
           If the browser refuses it, dragging still works through the
           grid's own listeners, so this must never stop the drag. */
        try { tile.setPointerCapture(e.pointerId); } catch (err) {}
        beginDrag(tile, e);
        return;
      }

      /* A long hold starts moving mode without blocking a normal tap. The
         wait has to be longer than an unhurried tap, or someone whose
         finger rests a moment ends up moving icons when they meant to
         open an app — which is exactly what happened at 450ms. */
      pressTimer = setTimeout(function () {
        pressTimer = null;
        setEditing(true);
        try { tile.setPointerCapture(e.pointerId); } catch (err) {}
        beginDrag(tile, e);
        /* a small tick so the hold is felt, not just seen. Some browsers
           refuse it outright, which must not interrupt the drag. */
        try { if (navigator.vibrate) navigator.vibrate(8); } catch (err) {}
      }, 650);
    });

    grid.addEventListener("pointermove", function (e) {
      if (pressTimer && (Math.abs(e.clientX - startX) > 8 || Math.abs(e.clientY - startY) > 8)) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      if (!dragTile) return;
      e.preventDefault();
      moved = true;
      moveDragTo(e);

      var over = tileUnder(e.clientX, e.clientY);
      if (over) {
        var list = tiles();
        var from = list.indexOf(dragTile);
        var to = list.indexOf(over);
        if (from < to) grid.insertBefore(dragTile, over.nextSibling);
        else grid.insertBefore(dragTile, over);
        /* it just moved slot, so re-measure before the next offset */
        rebase(e);
        moveDragTo(e);
      }
    });

    function release(e) {
      if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
      if (dragTile) {
        /* a drag must not also count as opening the app */
        if (moved && e) { e.preventDefault(); }
        endDrag();
      }
    }
    grid.addEventListener("pointerup", release);
    grid.addEventListener("pointercancel", release);

    /* while moving, tapping an icon must not open it */
    grid.addEventListener("click", function (e) {
      if (!editing) return;
      e.preventDefault();
      e.stopPropagation();
    }, true);

    /* tap anywhere off the grid to finish */
    document.addEventListener("pointerdown", function (e) {
      if (!editing) return;
      if (e.target.closest("#cna-app-grid")) return;
      setEditing(false);
    });

    return { start: function () { setEditing(true); } };
  }

  var homeScreen = null;

  /* ------------------------------------------------------------------
     The small window

     One window, reused. It is filled by whatever opens it, closes on
     the cross, the backdrop or Escape, and hands focus back to the
     button that opened it.
     ------------------------------------------------------------------ */

  var modalOpener = null;
  var repaintCalPicks = null;

  function openModal(title, body) {
    var box = document.getElementById("cna-modal");
    if (!box) return;
    document.getElementById("cna-modal-title").textContent = title;
    var slot = document.getElementById("cna-modal-body");
    slot.textContent = "";
    slot.appendChild(body);
    slot.scrollTop = 0;
    box.hidden = false;
    /* Focus the window itself rather than its cross. A screen reader still
       announces the window, and a thumb does not get a focus ring drawn
       round a button it never pressed. */
    box.querySelector(".cna-sheet").focus();
  }

  function closeModal() {
    var box = document.getElementById("cna-modal");
    if (!box || box.hidden) return;
    box.hidden = true;
    /* emptied once it has slid away, so nothing jumps on the way out */
    setTimeout(function () {
      if (box.hidden) document.getElementById("cna-modal-body").textContent = "";
    }, 350);
    if (modalOpener) { try { modalOpener.focus(); } catch (e) {} }
    modalOpener = null;
  }

  function initModal() {
    var box = document.getElementById("cna-modal");
    if (!box) return;
    document.getElementById("cna-modal-close").addEventListener("click", closeModal);
    /* the backdrop only, never a press that landed inside the sheet */
    box.addEventListener("click", function (e) { if (e.target === box) closeModal(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") closeModal();
    });
  }

  /* ------------------------------------------------------------------
     What's new

     Written by hand, in the words someone using the app would use.
     Newest first, and only the recent ones — this is a note about what
     changed lately, not a history of the whole build.
     ------------------------------------------------------------------ */

  var RELEASES = [
    {
      when: "30 December 2026",
      what: "No more black bar in day mode",
      points: [
        "The strip behind the phone's clock now matches the page: light in day mode, black in night mode.",
        "Everything at the top sits lower, clear of the clock.",
        "Taxi Claims and Mileage now follow the Appearance you choose in Settings. Before, they followed the phone."
      ]
    },
    {
      when: "30 December 2026",
      what: "A cleaner look, everywhere",
      points: [
        "The main page and four apps have a new look: soft panels, clearer lettering and bigger buttons.",
        "Each app icon now wears the colour its days have on the calendar. Yellow for driving, green for overtime, purple for taxi, pink for mileage, red for overseas.",
        "What you are owed is still first. The Mark claimed button is red while something is waiting and grey when nothing is.",
        "Press Save while a screenshot is still loading and the app now waits for it. Before, the claim could be saved without its picture.",
        "Everything works as before and your records have not been touched.",
        "Settings \u2192 App updates brings the new look to each app."
      ]
    },
    {
      when: "30 December 2026",
      what: "OT hours follow the date",
      points: [
        "Change the date after typing your hours and they stay, day type too. Before, they went back to 0.",
        "If that date already has hours, the app asks before anything you typed is lost.",
        "Settings \u2192 App updates brings this to OT Tracker."
      ]
    },
    {
      when: "30 December 2026",
      what: "Nothing you type gets lost",
      points: [
        "Leave an app half-way through an entry and it is still there when you come back, screenshot included. Start fresh clears it. A vehicle or OT hours are kept for 12 hours.",
        "If your phone has no room left, the app now says so and keeps what you typed.",
        "Mark claimed tells you how many were marked, with Undo beside it. If an app could not be marked, it is named.",
        "Settings \u2192 App updates brings these to each app. Undo needs the updates too."
      ]
    },
    {
      when: "23 December 2026",
      what: "A new look for the main page",
      points: [
        "What you are owed is now the first thing you see, with Mark claimed right under it. The top is red while something is waiting and goes quiet when there is nothing to claim.",
        "Every app is on screen without scrolling. The week is below them, and tapping it opens the whole month around it.",
        "Saving shows a tick on the button itself.",
        "To delete something, press the three dots beside it, then press and hold Delete. Let go early and nothing happens.",
        "Backing up shows how far along it is, and turns green when the files are ready to save.",
        "The number on the app icon now counts each claim, plus anything else that needs doing.",
        "Settings \u2192 App updates brings the new buttons to each app."
      ]
    },
    {
      when: "23 December 2026",
      what: "A number on the app icon",
      points: [
        "The icon on your home screen can now carry a number: how many things are waiting to be done, the same count the Needs doing list shows. A glance at the phone tells you whether to open the app at all.",
        "Settings \u2192 Number on the app icon. Off unless you turn it on, and your phone will ask permission the first time, because it treats this the same as a notification.",
        "The number is worked out while the app is open and stays on the icon after you close it. Nothing is sent anywhere \u2014 the count never leaves your phone.",
        "Fixed: when more than three things needed doing, Needs doing showed the count but not all of the jobs. Every one of them can be reached now."
      ]
    },
    {
      when: "12 November 2026",
      what: "What's new opens properly again",
      points: [
        "On phones with a notch the cross to close this window could end up underneath the clock, with no way to press it. The window now keeps clear of the top of the screen whatever text size you are on.",
        "It had also become slow to open and jerky to scroll, because it was drawing every update ever made. It now shows the recent ones, with Show earlier updates for the rest.",
        "Scrolling to the end of a window no longer drags the page behind it about."
      ]
    },
    {
      when: "29 October 2026",
      what: "What the overtime is worth, on the main page",
      points: [
        "The main page now shows an estimated OT figure beside the hours. It uses the hourly rate you have already entered in OT Tracker — no rate, no figure, and no nagging about it.",
        "It is an estimate for checking a payslip against, not a promise. The figure is worked out exactly the way OT Tracker's own month screen works it out, so the two can never disagree.",
        "It sits just under the hours, in the slightly smaller row. Taxi fares stays where it has always been.",
        "Mileage no longer asks you to set a rate. SAP holds the rates and prices the claim, so this app counts the kilometres and reminds you to put them through. The rate box stays in Settings for anyone who knows their own figure.",
        "Parking receipts now show the vehicle you logged that day, even when the receipt was saved first. Park, pay and log the receipt on the spot; log the drive at home and the parking fills itself in. No vehicle picked twice."
      ]
    },
    {
      when: "18 October 2026",
      what: "Overseas forms stop disappearing",
      points: [
        "Overseas Tracker holds one form at a time. Pressing Start New Draft threw the previous one away with no warning, and its dates came off the calendar with it.",
        "The main page now keeps its own copy of the last few overseas forms, taken the moment before that app lets go of one. Old trips stay on the calendar.",
        "Settings \u2192 Overseas forms lists what has been kept. Save one as a file, then press Load Project inside Overseas Tracker to put it back exactly as it was.",
        "Overseas Tracker itself has not been changed. Saving a form with its own Save Project button is still the surest way to keep it."
      ]
    },
    {
      when: "16 October 2026",
      what: "The 45-minute break, which yesterday's figure missed",
      points: [
        "Every shift carries a mandatory 45-minute unpaid break, callbacks included. Yesterday's update priced a callback at 9.5 hours and should not have.",
        "A callback is now worth 8.75 hours \u2014 a 9.5-hour shift less the break. An off day pays that at 1.5\u00d7, a rest day at 2\u00d7.",
        "Stay past 9.5 hours on the clock and the extra is paid on top at 1.5\u00d7. The 45 minutes sits in between, which is why 12 hours on the clock pays 11.25.",
        "September and October have been re-worked again at the corrected figure. Months before September are still left exactly as they were paid."
      ]
    },
    {
      when: "15 October 2026",
      what: "Being called in now pays a fixed amount",
      points: [
        "Called in on an off day pays a flat 9.5 hours at 1.5\u00d7. Called in on a rest day pays a flat 9.5 hours at 2\u00d7. It no longer matters whether you were there two hours or nine \u2014 the callback is worth the same.",
        "Stay past 9.5 hours and the extra is paid on top at 1.5\u00d7.",
        "September and October have been re-worked under the new rule, because that pay has not come through yet. Months before September are left exactly as they were paid.",
        "On the Log screen you now choose the kind of day first, then put in the hours."
      ]
    },
    {
      when: "15 October 2026",
      what: "Overseas trips on the calendar, and Mark claimed",
      points: [
        "Overseas trips now show on the home screen calendar as a red band across the days you are away. The dates come straight from Overseas Tracker.",
        "A Mark claimed button sits under the calendar. It lists everything still waiting: finished months of driving, parking, taxi and mileage. Tick the ones you have put through, or mark the lot.",
        "Mileage has two route buttons, Home \u2192 Office and Office \u2192 Home. One tap fills both ends and the distance you used last time.",
        "Two new vehicles in Driving Log: SPK8975L and SPK9078U."
      ]
    },
    {
      when: "12 September 2026",
      what: "Mileage, and marking claims from the main page",
      points: [
        "New app: Mileage. Log a trip you drove in your own vehicle on a rest day callback — where you went, how far, and the map screenshot to back it up.",
        "The mileage rate is not filled in yet. Until it is, the app counts kilometres and says so rather than guessing at money. Set it in the app's own Settings once you know it.",
        "Tap \u201c2 parking receipts to send\u201d on the main page and everything waiting to be claimed opens in one list \u2014 parking, taxi and mileage together. Tick what you have put through, or mark the lot.",
        "The app is now called CNA Integrated App, and the home screen icon says CIA."
      ]
    },
    {
      when: "9 September 2026",
      what: "Back up everything from one place",
      points: [
        "Backup and Restore have moved to Settings on the main page. One press covers every app, or tick just the ones you want.",
        "The Backup buttons inside Driving Log, OT Tracker and Taxi Claims are gone. Each app still writes its own backup in its own format — the main page asks for it rather than reading their records.",
        "Save the file to iCloud Drive rather than On My iPhone, and losing the phone no longer loses the backup with it.",
        "Restoring still offers Add missing only, so bringing an old backup onto a phone in use never wipes what is already there.",
        "Settings folds into one screen: Calendar, Backup and App updates now show their state on the closed row."
      ]
    },
    {
      when: "7 September 2026",
      what: "A cleaner home screen, and fixes",
      points: [
        "The home screen was tidied: one set of text sizes, even columns of figures, the settings button on the date line, and everything in matching panels.",
        "Tap a day on the calendar and each thing logged that day is now a way straight into the app that logged it.",
        "This list now covers the app itself, not only the four inside it — Settings shows its version and offers the reload when a new one is waiting.",
        "Add to Calendar: on a phone that will not hand the file over by itself, there is now a link to press instead of nothing happening."
      ]
    },
    {
      when: "7 September 2026",
      what: "Home button, and your days in the calendar",
      points: [
        "Home is now the first tab along the bottom of Driving Log, OT Tracker and Taxi Claims, where your thumb already sits. The old link across the top is gone.",
        "Settings can send your logged days to the phone's own Calendar. Tick the activities you want and press the button.",
        "This list. Press What's new any time to see what changed."
      ]
    },
    {
      when: "6 September 2026",
      what: "Colour means the activity",
      points: [
        "Driving is yellow, parking blue, overtime green, taxi purple — the same colour on the home screen calendar as inside the app it came from.",
        "The Parking tab inside Driving Log turns blue, so a blue dot and a blue screen match.",
        "A trip lasting several days can draw as one line across those dates instead of a dot on each."
      ]
    },
    {
      when: "5 September 2026",
      what: "Restoring a backup no longer wipes what is already here",
      points: [
        "Restoring now offers Add missing only, which brings in what the phone is missing and leaves everything already logged alone.",
        "Replace everything is still there when that is genuinely what you want.",
        "Restoring the same file twice changes nothing the second time."
      ]
    },
    {
      when: "4 September 2026",
      what: "Taxi Claims split out, and a calendar on the home screen",
      points: [
        "Taxi rides moved into their own app. Everything already logged came across on its own, receipts included.",
        "DOT.log is now called Driving Log. Nothing inside it changed.",
        "The home screen shows the week, coloured by what happened each day. Swipe sideways to move through the months.",
        "The figures cover this month only and start clean each month, except money still unclaimed from before, which keeps its own line.",
        "Every app can back itself up, and says so when a month has gone by without one."
      ]
    },
    {
      when: "3 September 2026",
      what: "OT Tracker split out",
      points: [
        "Overtime moved out of the driving log into its own app, with the pay rules and the rate calculator.",
        "Every hour already logged came across. Nothing had to be re-typed.",
        "The home screen started showing this month's figures above the app icons."
      ]
    }
  ];

  /* Only the recent handful is drawn when the window opens. Every release
     at once came to some seventy lines in a scrolling window, which is
     what made it stutter on a phone — and it reads as a history of the
     whole build rather than a note about what changed lately, which is
     all anyone opens this for. The rest is one press away. */
  var NEWS_AT_FIRST = 4;

  function buildNews() {
    var wrap = document.createElement("div");

    function add(r) {
      var when = document.createElement("p");
      when.className = "cna-news-when";
      when.textContent = r.when;
      wrap.appendChild(when);

      var what = document.createElement("p");
      what.className = "cna-news-what";
      what.textContent = r.what;
      wrap.appendChild(what);

      var ul = document.createElement("ul");
      ul.className = "cna-news-points";
      r.points.forEach(function (t) {
        var li = document.createElement("li");
        li.textContent = t;
        ul.appendChild(li);
      });
      wrap.appendChild(ul);
    }

    RELEASES.slice(0, NEWS_AT_FIRST).forEach(add);

    if (RELEASES.length > NEWS_AT_FIRST) {
      var more = document.createElement("button");
      more.type = "button";
      more.className = "cna-btn";
      more.style.marginTop = "18px";
      more.textContent = "Show earlier updates";
      more.addEventListener("click", function () {
        /* taken out first, so the older releases land after the newer
           ones rather than after the button */
        wrap.removeChild(more);
        RELEASES.slice(NEWS_AT_FIRST).forEach(add);
      });
      wrap.appendChild(more);
    }

    return wrap;
  }

  /* ------------------------------------------------------------------
     Sending days to the phone's own calendar

     Built from the very same summaries the home screen calendar reads,
     so no sub-app has to be changed, or even know this exists.

     A calendar file is a handover, not a live link: pressing the button
     hands the phone a copy of the days as they stand. Doing it again
     later hands over a fresh copy. Every day carries an id built from the app,
     the activity and the date, so the second copy lands on top of the
     first rather than beside it.
     ------------------------------------------------------------------ */

  var CAL_PICKS_KEY = "cna.calendarPicks.v1";

  function readPicks() {
    try {
      var v = JSON.parse(localStorage.getItem(CAL_PICKS_KEY) || "{}");
      return v && typeof v === "object" ? v : {};
    } catch (e) { return {}; }
  }

  function writePicks(v) {
    try { localStorage.setItem(CAL_PICKS_KEY, JSON.stringify(v)); } catch (e) {}
  }

  /* Folded at 75 octets, counted in bytes rather than letters, because a
     name with an accent in it takes two. A continuation line begins with
     one space, which counts towards its own 75. */
  function icsFold(line) {
    var enc = window.TextEncoder ? new TextEncoder() : null;
    function width(ch) { return enc ? enc.encode(ch).length : ch.length; }
    var out = [], cur = "", n = 0, limit = 74;
    Array.from(line).forEach(function (ch) {
      var w = width(ch);
      if (n + w > limit) { out.push(cur); cur = ""; n = 1; limit = 74; }
      cur += ch; n += w;
    });
    out.push(cur);
    return out.join("\r\n ");
  }

  function icsText(s) {
    return String(s)
      .replace(/\\/g, "\\\\")
      .replace(/;/g, "\\;")
      .replace(/,/g, "\\,")
      .replace(/\r?\n/g, "\\n");
  }

  /* An all-day event ends on the morning after its last day, so a single
     day runs from that date to the next one. Stepped in UTC: stepping a
     local date over a clock change lands on the same day twice. */
  function dayAfter(iso) {
    var b = iso.split("-");
    var d = new Date(Date.UTC(+b[0], +b[1] - 1, +b[2] + 1));
    return d.toISOString().slice(0, 10);
  }

  function stamp() {
    return new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  }

  function buildIcs(marks, picks) {
    var now = stamp();
    var lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//CNA Integrated App//Calendar//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:CNA Integrated App"
    ];
    var count = 0;

    function event(mark, from, to, detail) {
      var title = detail ? mark.label + " " + detail : mark.label;
      lines.push(
        "BEGIN:VEVENT",
        "UID:cna-" + mark.app + "-" + mark.key + "-" + from.replace(/-/g, "") + "@cna-apps",
        "DTSTAMP:" + now,
        "LAST-MODIFIED:" + now,
        "DTSTART;VALUE=DATE:" + from.replace(/-/g, ""),
        "DTEND;VALUE=DATE:" + dayAfter(to).replace(/-/g, ""),
        icsFold("SUMMARY:" + icsText(title)),
        "TRANSP:TRANSPARENT",
        "END:VEVENT"
      );
      count++;
    }

    marks.forEach(function (m) {
      if (picks[m.app + ":" + m.key] === false) return;
      Object.keys(m.days).sort().forEach(function (iso) {
        event(m, iso, iso, m.days[iso]);
      });
      m.spans.forEach(function (sp) { event(m, sp.from, sp.to, sp.detail); });
    });

    lines.push("END:VCALENDAR");
    return { text: lines.join("\r\n") + "\r\n", count: count };
  }

  /* Handed to the phone's share sheet where there is one, which is what
     puts Calendar in the list on an iPhone. It has to be asked for inside
     the press itself — a share asked for after any waiting is refused.

     Where that is not available, or refuses, the file is offered as a
     link for the person to tap. It is deliberately NOT a link this code
     taps for them: a page added to the home screen runs without a browser
     around it, and a tap made by script there is very often ignored with
     no error at all — which is exactly the "nothing happens" this used to
     produce. A link somebody presses themselves always works.

     Whichever route it takes, it says which, so a phone that will not
     play along can be described rather than guessed at. */
  function handOver(text, onFallback) {
    var blob = new Blob([text], { type: "text/calendar;charset=utf-8" });
    var file = null;
    try { file = new File([blob], "CNA Integrated App.ics", { type: "text/calendar" }); } catch (e) {}

    function offerLink(why) {
      var url = URL.createObjectURL(blob);
      onFallback(url, why);
      /* left alive: the link is only useful for as long as it is on screen */
      return why;
    }

    if (!file || !navigator.share) return Promise.resolve(offerLink("no-share"));

    /* canShare is the polite question, but some phones answer it wrongly
       or do not have it at all, so a no from it is not taken as final. */
    var welcome = true;
    try {
      if (navigator.canShare) welcome = navigator.canShare({ files: [file] });
    } catch (e) { welcome = false; }

    if (!welcome) return Promise.resolve(offerLink("share-refused-file"));

    return navigator.share({ files: [file], title: "CNA Integrated App" })
      .then(function () { return "shared"; })
      .catch(function (err) {
        if (err && err.name === "AbortError") return "cancelled";
        return offerLink("share-failed");
      });
  }

  function initCalendarExport() {
    var picksBox = document.getElementById("cna-cal-picks");
    var sendBtn = document.getElementById("cna-cal-send");
    var note = document.getElementById("cna-cal-note");
    var fallback = document.getElementById("cna-cal-fallback");
    if (!picksBox || !sendBtn) return;

    var marks = [];

    function paint() {
      marks = readMarks();
      var picks = readPicks();
      picksBox.textContent = "";
      note.hidden = true;
      if (fallback) { fallback.textContent = ""; fallback.hidden = true; }

      var meta = document.getElementById("cna-cal-meta");
      if (!marks.length) {
        var empty = document.createElement("p");
        empty.className = "cna-empty";
        empty.textContent = "Nothing logged yet.";
        picksBox.appendChild(empty);
        sendBtn.disabled = true;
        if (meta) meta.textContent = "nothing logged yet";
        return;
      }
      if (meta) {
        var on = marks.filter(function (m) { return picks[m.app + ":" + m.key] !== false; }).length;
        meta.textContent = on + " of " + marks.length + " ticked";
      }

      marks.forEach(function (m) {
        var id = m.app + ":" + m.key;
        var row = document.createElement("label");
        row.className = "cna-check";

        var box = document.createElement("input");
        box.type = "checkbox";
        box.checked = picks[id] !== false;      /* new activities start ticked */
        box.addEventListener("change", function () {
          var now = readPicks();
          now[id] = box.checked;
          writePicks(now);
          sendBtn.disabled = !anyTicked();
        });

        var dot = document.createElement("i");
        dot.style.background = m.colour;

        var name = document.createElement("span");
        var days = Object.keys(m.days).length + m.spans.length;
        name.textContent = m.label + " · " + days + (days === 1 ? " day" : " days");

        row.appendChild(box);
        row.appendChild(dot);
        row.appendChild(name);
        picksBox.appendChild(row);
      });

      sendBtn.disabled = !anyTicked();
    }

    function anyTicked() {
      return [].some.call(picksBox.querySelectorAll("input"), function (b) { return b.checked; });
    }

    function days(n) { return n + (n === 1 ? " day" : " days"); }

    /* Shown when the phone will not take the file by itself. A real link,
       waiting to be pressed, rather than one this code presses. */
    function showLink(url, count) {
      if (!fallback) return;
      fallback.textContent = "";
      var a = document.createElement("a");
      a.className = "cna-btn cna-btn-link";
      a.href = url;
      a.download = "CNA Integrated App.ics";
      a.type = "text/calendar";
      a.rel = "noopener";
      a.textContent = "Open the file with " + days(count);
      fallback.appendChild(a);
      fallback.hidden = false;
    }

    sendBtn.addEventListener("click", function () {
      if (fallback) { fallback.textContent = ""; fallback.hidden = true; }

      var built = buildIcs(marks, readPicks());
      if (!built.count) {
        note.hidden = false;
        note.textContent = "Nothing ticked has any days in it yet.";
        return;
      }
      note.hidden = false;
      note.textContent = "Preparing " + days(built.count) + "\u2026";

      handOver(built.text, function (url, why) { showLink(url, built.count); })
        .then(function (how) {
          if (how === "cancelled") {
            note.textContent = "Left it. Nothing was sent.";
            return;
          }
          if (how === "shared") {
            note.textContent = days(built.count) + " handed over. Choose Calendar to add them.";
            return;
          }
          /* every remaining answer means the link below is the way in */
          note.textContent = "This phone will not hand the file over on its own. "
            + "Press below, then choose Calendar.";
        })
        .catch(function () {
          note.textContent = "Could not prepare the file. Try again.";
        });
    });

    paint();
    return paint;
  }

  /* ------------------------------------------------------------------
     Backup, for every app at once

     The rule this page lives by is that it never reads another app's
     storage. Backing up looks like the one job that would have to break
     it — and it does not.

     Instead this asks. Each app is opened out of sight, just long enough
     to hear the question and answer it, and what comes back is a
     finished file this page never opens. Driving Log still decides what
     a Driving Log backup contains, in its own format, with its own rules
     for putting one back. Rebuild it tomorrow and its backup changes
     with it, with nothing here to alter.

     The cost is a page load per app, which is why it happens on a press
     rather than in the background.
     ------------------------------------------------------------------ */

  var BACKUP_APPS = ["dot", "otlog", "taxi", "off"];   /* Overseas Tracker is Nantha's and keeps its own arrangements */
  /* A full backup with hundreds of photos is slow, not stuck. Just
     answering who you are is not, and the difference matters: an app
     still on its previous version has no idea what is being asked and
     will never answer at all, and three of those at a minute each is
     three minutes of staring at nothing. */
  var ASK_TIMEOUT_MS = 90000;
  var PING_TIMEOUT_MS = 8000;
  var askSeq = 0;

  /* Opens one app out of sight, asks it one question, takes it down
     again. Never rejects: a silent app is an answer too, and the caller
     needs to say which app went quiet rather than fail the lot. */
  function askApp(id, question) {
    var quick = question.ask === "status" || question.ask === "describe" ||
                question.ask === "claims" || question.ask === "claim" ||
                question.ask === "unclaim";
    return new Promise(function (resolve) {
      var host = document.getElementById("cna-askers");
      if (!host) { resolve({ ok: false, app: id, error: "nowhere to ask from" }); return; }

      var token = "ask" + (++askSeq) + "-" + Date.now();
      var frame = document.createElement("iframe");
      frame.setAttribute("title", id);
      frame.setAttribute("aria-hidden", "true");
      frame.style.cssText = "position:absolute;width:1px;height:1px;opacity:0;border:0;left:-9999px;top:0";
      frame.src = at(id + "/");

      var done = false;
      function finish(payload) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("message", onMessage);
        try { host.removeChild(frame); } catch (e) {}
        resolve(payload);
      }

      var timer = setTimeout(function () {
        finish({ ok: false, app: id, error: "no answer" });
      }, quick ? PING_TIMEOUT_MS : ASK_TIMEOUT_MS);

      function onMessage(e) {
        if (e.origin !== location.origin) return;
        var msg = e.data;
        if (!msg || msg.cna !== "backup-reply" || msg.id !== token) return;
        msg.app = msg.app || id;
        finish(msg);
      }
      window.addEventListener("message", onMessage);

      frame.addEventListener("load", function () {
        var payload = { cna: "backup", id: token };
        Object.keys(question).forEach(function (k) { payload[k] = question[k]; });
        try { frame.contentWindow.postMessage(payload, location.origin); }
        catch (e) { finish({ ok: false, app: id, error: "could not ask" }); }
      });
      frame.addEventListener("error", function () {
        finish({ ok: false, app: id, error: "would not open" });
      });

      host.appendChild(frame);
    });
  }

  /* How old the oldest backup is, read from what each app publishes in
     its own card. No storage is touched to work this out. */
  function backupAges() {
    var out = [];
    BACKUP_APPS.forEach(function (id) {
      var card;
      try { card = JSON.parse(localStorage.getItem("cna.card." + id) || "null"); }
      catch (e) { return; }
      if (!card) return;
      out.push({
        id: id,
        name: String(card.name || id).slice(0, 24),
        at: typeof card.backupAt === "number" ? card.backupAt : null,
        hasData: !!card.hasData
      });
    });
    return out;
  }

  function ageDays(at) {
    if (!at) return null;
    return Math.floor((Date.now() - at) / 86400000);
  }

  function initBackup() {
    var listBox = document.getElementById("cna-backup-list");
    var ageLine = document.getElementById("cna-backup-age");
    var allBtn = document.getElementById("cna-backup-all");
    var restoreBtn = document.getElementById("cna-restore");
    var note = document.getElementById("cna-backup-note");
    var files = document.getElementById("cna-backup-files");
    var fullBox = document.getElementById("cna-backup-full");
    var fileInput = document.getElementById("cna-restore-file");
    if (!listBox || !allBtn) return;

    var known = [];

    function clearOutput() {
      note.hidden = true;
      note.textContent = "";
      files.textContent = "";
      files.hidden = true;
    }

    function paint() {
      known = backupAges();
      listBox.textContent = "";
      clearOutput();

      if (!known.length) {
        var empty = document.createElement("p");
        empty.className = "cna-empty";
        empty.textContent = "Open an app once and it will show up here.";
        listBox.appendChild(empty);
        allBtn.disabled = true;
        ageLine.textContent = "";
        return;
      }

      /* the state of the worst of them, said on the closed row, so the
         page answers "am I backed up" without being opened */
      var withData = known.filter(function (a) { return a.hasData; });
      var never = withData.filter(function (a) { return !a.at; });
      var oldest = withData.filter(function (a) { return a.at; })
        .sort(function (a, b) { return a.at - b.at; })[0];
      if (!withData.length) ageLine.textContent = "nothing logged yet";
      else if (never.length) ageLine.textContent = never.length === withData.length
        ? "never" : never.length + " never done";
      else {
        var d = ageDays(oldest.at);
        ageLine.textContent = d === 0 ? "backed up today"
          : d === 1 ? "1 day ago" : d + " days ago";
      }

      known.forEach(function (app) {
        var row = document.createElement("label");
        row.className = "cna-check";

        var box = document.createElement("input");
        box.type = "checkbox";
        box.checked = true;
        box.value = app.id;
        box.addEventListener("change", function () {
          allBtn.disabled = !listBox.querySelector("input:checked");
        });

        var name = document.createElement("span");
        var d = ageDays(app.at);
        name.textContent = app.name + " · " + (d === null ? "never backed up"
          : d === 0 ? "backed up today" : "backed up " + d + " days ago");

        row.appendChild(box);
        row.appendChild(name);
        listBox.appendChild(row);
      });
      allBtn.disabled = false;
    }

    /* "A", "A and B", "A, B and C" — not "A and B and C" */
    function listOf(names) {
      if (names.length <= 1) return names[0] || "";
      return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
    }

    function ticked() {
      return [].map.call(listBox.querySelectorAll("input:checked"), function (b) { return b.value; });
    }

    /* A file to press, never one this code presses. A page added to the
       home screen runs with no browser around it, and a press made by
       script there is very often ignored with no error at all. */
    function offerFile(blob, filename, label) {
      var a = document.createElement("a");
      a.className = "cna-btn cna-btn-link";
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.rel = "noopener";
      a.textContent = label;
      files.appendChild(a);
      files.hidden = false;
    }

    /* Green says the files are made, not that they are safe: they still
       have to be saved somewhere, so the button says exactly that. It is
       only shown when every ticked app came through. */
    var BACKUP_WORDS = allBtn.textContent;
    var readyTimer = null;
    function settle(all) {
      allBtn.disabled = !ticked().length;
      allBtn.classList.remove("is-busy");
      allBtn.parentNode.classList.remove("is-busy");
      if (!all) return;
      allBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.6 4.6L19 7.5"/></svg>';
      allBtn.appendChild(document.createTextNode("Ready to save"));
      allBtn.classList.add("is-ready");
      readyTimer = setTimeout(function () {
        allBtn.classList.remove("is-ready");
        allBtn.textContent = BACKUP_WORDS;
      }, 2400);
    }

    allBtn.addEventListener("click", function () {
      var want = ticked();
      if (!want.length) return;
      clearOutput();
      note.hidden = false;
      clearTimeout(readyTimer);
      allBtn.disabled = true;
      allBtn.classList.remove("is-ready");
      allBtn.textContent = BACKUP_WORDS;
      allBtn.style.setProperty("--done", .04);      /* something, at once */
      allBtn.classList.add("is-busy");
      allBtn.parentNode.classList.add("is-busy");

      var kind = fullBox && fullBox.checked ? "full" : "plain";
      var got = 0, failed = [], stale = [];

      /* one at a time: a full backup is heavy and three at once on a
         phone is how you get one of them killed */
      (function next(i) {
        if (i > 0) allBtn.style.setProperty("--done", i / want.length);
        if (i >= want.length) {
          /* long enough for the bar to be seen reaching the end */
          setTimeout(function () { settle(got > 0 && !failed.length && !stale.length); }, 420);
          var trouble = "";
          if (stale.length) trouble += " " + listOf(stale) +
            (stale.length === 1 ? " needs" : " need") +
            " updating first — open App updates below.";
          if (failed.length) trouble += " Couldn't reach " + listOf(failed) + ".";
          note.textContent = (got
            ? "Ready — press each file below to save it. Choose iCloud Drive."
            : "Nothing backed up.") + trouble;
          paintAges();
          return;
        }
        var id = want[i];
        var owner = known.filter(function (a) { return a.id === id; })[0];
        var shown = owner ? owner.name : id;
        note.textContent = shown + " · " + (i + 1) + " of " + want.length;

        /* Knock first. An app still on its previous version has never
           heard of any of this and will never answer, and finding that
           out should take seconds rather than the minute and a half a
           real backup is allowed. */
        askApp(id, { ask: "status" }).then(function (alive) {
          if (!alive || !alive.ok) { stale.push(shown); next(i + 1); return; }
          askApp(id, { ask: "backup", kind: kind }).then(function (res) {
            if (res && res.ok && res.blob) {
              got++;
              offerFile(res.blob, res.filename || (id + "-backup.json"),
                shown + (res.note ? " — " + res.note : ""));
            } else {
              failed.push(shown);
            }
            next(i + 1);
          });
        });
      })(0);
    });

    /* the ages come from the cards, which the apps rewrite as they answer */
    function paintAges() {
      var fresh = backupAges();
      fresh.forEach(function (app, i) {
        var rows = listBox.querySelectorAll(".cna-check span");
        if (!rows[i]) return;
        var d = ageDays(app.at);
        rows[i].textContent = app.name + " · " + (d === null ? "never backed up"
          : d === 0 ? "backed up today" : "backed up " + d + " days ago");
      });
    }

    /* ---- restore ----
       The file is offered to each app in turn until one recognises it,
       so there is nothing to choose and nothing to get wrong. The app
       that owns it decides what is in it and how to put it back. */
    restoreBtn.addEventListener("click", function () { fileInput.click(); });

    fileInput.addEventListener("change", function () {
      var f = this.files[0];
      this.value = "";
      if (!f) return;
      clearOutput();
      note.hidden = false;
      note.textContent = "Reading the file…";

      var reader = new FileReader();
      reader.onload = function () {
        var text = String(reader.result || "");
        (function findOwner(i) {
          if (i >= BACKUP_APPS.length) {
            note.textContent = "No app here recognises that file. If the apps "
              + "have just been updated, try again; otherwise update them under "
              + "App updates below.";
            return;
          }
          var id = BACKUP_APPS[i];
          var who = known.filter(function (a) { return a.id === id; })[0];
          note.textContent = "Checking " + (who ? who.name : id) + "…";
          askApp(id, { ask: "describe", text: text }).then(function (res) {
            if (!res || !res.ok) { findOwner(i + 1); return; }
            var owner = known.filter(function (a) { return a.id === id; })[0];
            var ownerName = owner ? owner.name : id;
            note.textContent = ownerName + " backup — " + res.summary;
            askMode(id, ownerName, text, res.summary);
          });
        })(0);
      };
      reader.onerror = function () { note.textContent = "Could not read that file."; };
      reader.readAsText(f);
    });

    function askMode(id, name, text, summary) {
      var body = document.createElement("div");

      var p = document.createElement("p");
      p.className = "cna-note";
      p.style.marginTop = "0";
      p.textContent = "This holds " + summary + ". Add missing only keeps everything already on "
        + "this phone and fills the gaps. Replace everything wipes what is here first — only "
        + "use that on a phone with nothing on it yet. No other app is touched either way.";
      body.appendChild(p);

      function run(mode, label) {
        var b = document.createElement("button");
        b.className = "cna-btn";
        b.type = "button";
        b.style.marginTop = "10px";
        b.textContent = label;
        b.addEventListener("click", function () {
          closeModal();
          note.hidden = false;
          note.textContent = "Restoring into " + name + "…";
          askApp(id, { ask: "restore", text: text, mode: mode }).then(function (res) {
            var said = res && res.ok
              ? name + ": " + (res.message || "restored")
              : name + ": " + ((res && (res.message || res.error)) || "could not restore");
            repaintHome();
            /* repaint first — it clears whatever the panel was saying —
               then say what happened, or the answer is wiped the moment
               it arrives */
            paint();
            note.hidden = false;
            note.textContent = said;
          });
        });
        body.appendChild(b);
      }
      run("merge", "Add missing only");
      run("replace", "Replace everything");

      modalOpener = restoreBtn;
      openModal("Restore into " + name + "?", body);
    }

    paint();
    return paint;
  }

  /* ------------------------------------------------------------------
     Marking things claimed, from the main page

     Same bargain as backup, and for the same reason: this page never
     reads or writes another app's records. It asks each app what is
     outstanding, shows the answers together, and asks for the ones
     ticked to be marked. Each app decides what a claim is and what
     marking one does.

     One sheet rather than a panel on the main page: everything
     outstanding can be a dozen rows on a bad month, and the main page is
     already close to the bottom of a small screen. The row in Needs
     doing was already saying the right thing, so it opens this.
     ------------------------------------------------------------------ */

  /* The apps that have anything to claim. All of them are asked every
     time: a finished month of driving is a claim the cards never flag,
     and the Mark claimed button has to find it whether or not anything
     shows in Needs doing. Three small reads, asked all at once. */
  var CLAIM_APPS = ["dot", "taxi", "off"];
  function appsWithClaims() { return CLAIM_APPS.slice(); }

  function openClaims() {
    var saidBox = document.getElementById("cna-said");
    if (saidBox) saidBox.textContent = "";
    var body = document.createElement("div");

    var note = document.createElement("p");
    note.className = "cna-note";
    note.style.margin = "0 0 12px";
    note.textContent = "Asking each app what is outstanding…";
    body.appendChild(note);

    var listBox = document.createElement("div");
    body.appendChild(listBox);

    var actions = document.createElement("div");
    actions.className = "cna-btn-row";
    actions.style.marginTop = "14px";
    actions.hidden = true;
    body.appendChild(actions);

    modalOpener = null;
    openModal("Mark claimed", body);

    var found = [];   /* { app, name, item } */
    var silent = [];  /* apps that gave no answer, so their claims are not listed */

    /* All at once, not one after another. Backing up goes app by app
       because a full backup is heavy and three of those together is how
       one of them gets killed on a phone — but this is four small reads,
       and asking in turn meant four page loads back to back and a
       thirteen second wait before anything appeared. */
    var asking = appsWithClaims();
    if (!asking.length) { note.textContent = "Nothing is waiting to be claimed."; return; }

    Promise.all(asking.map(function (id) {
      return askApp(id, { ask: "claims" }).then(function (res) {
        if (!res || !res.ok || !Array.isArray(res.items)) { silent.push(id); return; }
        res.items.forEach(function (it) {
          if (!it || !it.id) return;
          found.push({
            app: id,
            name: String(res.name || id).slice(0, 24),
            id: String(it.id),
            date: typeof it.date === "string" ? it.date : "",
            label: String(it.label || "").slice(0, 40),
            value: String(it.value || "").slice(0, 12)
          });
        });
      });
    })).then(function () {
      /* the order apps are listed in, not whichever answered first */
      found.sort(function (a, b) {
        var ai = BACKUP_APPS.indexOf(a.app), bi = BACKUP_APPS.indexOf(b.app);
        return ai === bi ? (a.date < b.date ? -1 : 1) : ai - bi;
      });
      draw();
    });

    function draw() {
      listBox.textContent = "";
      var unheard = silent.length
        ? " " + appNames(silent) + " did not answer. Close this and try again to see the rest." : "";
      if (!found.length) {
        note.textContent = unheard ? unheard.trim() : "Nothing is waiting to be claimed.";
        return;
      }
      note.textContent = "Tick what you have put through, then mark them." + unheard;

      /* grouped by the app they came from, so a row is never ambiguous
         about which app is about to be changed */
      var byApp = {};
      found.forEach(function (f) { (byApp[f.app] = byApp[f.app] || []).push(f); });

      BACKUP_APPS.forEach(function (id) {
        var rows = byApp[id];
        if (!rows) return;

        var head = document.createElement("div");
        head.className = "cna-claim-head";
        head.textContent = rows[0].name;
        listBox.appendChild(head);

        rows.forEach(function (f) {
          var row = document.createElement("label");
          row.className = "cna-check cna-claim";

          var box = document.createElement("input");
          box.type = "checkbox";
          box.checked = true;
          box.dataset.app = f.app;
          box.dataset.claimId = f.id;
          box.addEventListener("change", paintButtons);

          var text = document.createElement("span");
          var when = f.date ? f.date.split("-").slice(1).reverse().join("/") + " · " : "";
          text.textContent = when + f.label;

          var value = document.createElement("b");
          value.className = "cna-claim-value";
          value.textContent = f.value;

          row.appendChild(box);
          row.appendChild(text);
          row.appendChild(value);
          listBox.appendChild(row);
        });
      });

      actions.hidden = false;
      actions.textContent = "";

      var none = document.createElement("button");
      none.className = "cna-btn";
      none.type = "button";
      none.textContent = "Untick all";
      none.addEventListener("click", function () {
        var boxes = listBox.querySelectorAll("input");
        var anyOn = [].some.call(boxes, function (b) { return b.checked; });
        [].forEach.call(boxes, function (b) { b.checked = !anyOn; });
        none.textContent = anyOn ? "Tick all" : "Untick all";
        paintButtons();
      });

      var go = document.createElement("button");
      go.className = "cna-btn cna-btn-go";
      go.type = "button";
      go.addEventListener("click", function () { run(go); });

      actions.appendChild(none);
      actions.appendChild(go);
      paintButtons();

      function paintButtons() {
        var on = listBox.querySelectorAll("input:checked").length;
        go.textContent = on === found.length && found.length > 1
          ? "Mark all " + on + " claimed"
          : on === 1 ? "Mark 1 claimed" : "Mark " + on + " claimed";
        go.disabled = !on;
      }
    }

    function run(go) {
      var picked = [].map.call(listBox.querySelectorAll("input:checked"), function (b) {
        return { app: b.dataset.app, id: b.dataset.claimId };
      });
      if (!picked.length) return;

      go.disabled = true;
      go.textContent = "Marking…";
      actions.querySelector(".cna-btn").disabled = true;

      var byApp = {};
      picked.forEach(function (p) { (byApp[p.app] = byApp[p.app] || []).push(p.id); });
      var apps = Object.keys(byApp);
      var done = 0, failed = [], undo = {}, canUndo = true;

      /* each app keeps its own records, so they can all be asked at once */
      Promise.all(apps.map(function (id) {
        return askApp(id, { ask: "claim", ids: byApp[id] }).then(function (res) {
          if (!res || !res.ok) { failed.push(id); return; }
          done += res.count || 0;
          /* an app not updated yet cannot take it back, and half an undo
             is worse than none */
          if (!Array.isArray(res.undo)) canUndo = false;
          else if (res.undo.length) undo[id] = res.undo;
        });
      })).then(function () {
        closeModal();
        repaintHome();
        var said = done ? done + (done === 1 ? " claim marked" : " claims marked") : "";
        if (failed.length) {
          said += (said ? ". " : "") + appNames(failed) + " could not be marked. Try again.";
        }
        if (!said) said = "Those were already marked";
        sayDone(said, done && canUndo ? function () { putBack(undo); } : null);
      });
    }
  }

  function putBack(undo) {
    var apps = Object.keys(undo), done = 0, failed = [];
    sayDone("Putting them back\u2026", null);
    Promise.all(apps.map(function (id) {
      return askApp(id, { ask: "unclaim", ids: undo[id] }).then(function (res) {
        if (res && res.ok) { done += res.count || 0; delete undo[id]; }
        else failed.push(id);
      });
    })).then(function () {
      repaintHome();
      var said = done ? done + (done === 1 ? " claim put back" : " claims put back") : "";
      if (failed.length) said += (said ? ". " : "") + appNames(failed) + " could not be put back.";
      sayDone(said, failed.length ? function () { putBack(undo); } : null);
    });
  }

  function appNames(ids) {
    var names = APPS.filter(function (a) { return ids.indexOf(a.id) !== -1; })
      .map(function (a) { return a.name; });
    return names.length < 2 ? names[0] || ""
      : names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  /* What just happened, along the bottom. It stays until it is closed:
     every row starts ticked, so the moment someone notices a mistake is
     not one to put a clock on. */
  function sayDone(text, undo) {
    var box = document.getElementById("cna-said");
    if (!box) return;
    box.textContent = "";
    var bar = document.createElement("div");
    bar.className = "cna-said-bar";
    var words = document.createElement("span");
    words.textContent = text;
    bar.appendChild(words);
    if (undo) {
      var u = document.createElement("button");
      u.type = "button";
      u.className = "cna-said-undo";
      u.textContent = "Undo";
      u.addEventListener("click", undo);
      bar.appendChild(u);
    }
    var x = document.createElement("button");
    x.type = "button";
    x.setAttribute("aria-label", "Close");
    x.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    x.addEventListener("click", function () { box.textContent = ""; });
    bar.appendChild(x);
    box.appendChild(bar);
  }

  /* ------------------------------------------------------------------
     Settings screen — only present on the home screen
     ------------------------------------------------------------------ */

  var APPS = [
    { id: "dot", name: "Driving Log" },
    { id: "otlog", name: "OT Tracker" },
    { id: "taxi", name: "Taxi Claims" },
    { id: "off", name: "Mileage" },
    { id: "ot", name: "Overseas Tracker" }
  ];

  function initSettings() {
    var panel = document.getElementById("cna-settings");
    if (!panel) return;

    var home = document.getElementById("cna-home");
    var openBtn = document.getElementById("cna-settings-open");
    var closeBtn = document.getElementById("cna-settings-close");

    function show(settings) {
      panel.hidden = !settings;
      home.hidden = !!settings;
      window.scrollTo(0, 0);
      if (settings) {
        refreshUpdates();
        if (repaintBackup) repaintBackup();
        if (repaintOtKeep) repaintOtKeep();
        /* day counts move as things are logged, so they are read fresh
           every time rather than left as they were on first load */
        if (repaintCalPicks) repaintCalPicks();
      }
    }
    openBtn.addEventListener("click", function () { show(true); });
    /* the home screen's own backup reminder opens this screen */
    openSettings = function () { show(true); };
    closeBtn.addEventListener("click", function () { show(false); });

    /* appearance */
    var seg = document.getElementById("cna-theme-picker");
    function paintSeg() {
      var current = readTheme();
      paintPicker(seg, function (b) { return b.dataset.theme === current; });
    }
    [].forEach.call(seg.querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () {
        setTheme(b.dataset.theme);
        paintSeg();
      });
    });
    paintSeg();

    /* text size */
    var sizeSeg = document.getElementById("cna-size-picker");
    function paintSize() {
      var current = readScale();
      paintPicker(sizeSeg, function (b) { return b.dataset.scale === current; });
    }
    [].forEach.call(sizeSeg.querySelectorAll("button"), function (b) {
      b.addEventListener("click", function () {
        setScale(b.dataset.scale);
        paintSize();
      });
    });
    paintSize();

    /* ---- the container's own line ----
       It updates by a different route from the apps it holds: there is no
       version file to fetch and no button to install one, because the new
       copy downloads itself and then waits. So this row reports what is
       installed, and offers the same reload the prompt at the bottom of
       the screen offers. Without it, Settings listed four apps and said
       nothing at all about the thing they live in. */
    var shellRow = document.getElementById("cna-shell-row");
    var shellHave = null;

    function paintShell() {
      if (!shellRow) return;
      shellRow.textContent = "";

      var el = document.createElement("div");
      el.className = "cna-update-row";

      var name = document.createElement("div");
      name.className = "cna-update-name";
      name.textContent = "CNA Integrated App";

      var state = document.createElement("span");
      state.className = "cna-update-state";
      var waiting = !!(reg && reg.waiting);
      state.textContent = !shellHave
        ? (waiting ? "Update ready" : "Checking\u2026")
        : "v" + shellHave + (waiting ? " \u00b7 update ready" : " \u00b7 up to date");
      name.appendChild(state);
      el.appendChild(name);

      if (waiting) {
        var btn = document.createElement("button");
        btn.className = "cna-update-btn";
        btn.type = "button";
        var armed = false;
        btn.textContent = "Reload";
        btn.addEventListener("click", function () {
          /* the same manners as the prompt: never swap a version out from
             under a half-typed entry without saying so first */
          if (hasUnsavedWork() && !armed) {
            armed = true;
            state.textContent = "You have an unsaved entry \u2014 reloading loses it";
            btn.textContent = "Reload anyway";
            return;
          }
          btn.disabled = true;
          btn.textContent = "Updating\u2026";
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
        });
        el.appendChild(btn);
      }

      shellRow.appendChild(el);
    }
    repaintShellRow = paintShell;
    paintShell();

    /* updates */
    var list = document.getElementById("cna-update-list");
    var checkBtn = document.getElementById("cna-check-updates");

    function row(app) {
      var el = document.createElement("div");
      el.className = "cna-update-row";
      el.dataset.app = app.id;
      el.innerHTML =
        '<div class="cna-update-name">' + app.name +
        '<span class="cna-update-state">Checking…</span></div>' +
        '<button class="cna-update-btn" type="button" hidden>Update</button>';
      return el;
    }

    list.textContent = "";
    APPS.forEach(function (a) { list.appendChild(row(a)); });

    function setRow(id, state, buttonText) {
      var el = list.querySelector('[data-app="' + id + '"]');
      if (!el) return;
      el.querySelector(".cna-update-state").textContent = state;
      var btn = el.querySelector(".cna-update-btn");
      btn.hidden = !buttonText;
      if (buttonText) btn.textContent = buttonText;
    }

    function refreshUpdates() {
      checkBtn.disabled = true;
      checkBtn.textContent = "Checking…";

      /* Checking for updates should mean all of them. Without this the
         button only ever asked the four apps, and a waiting container
         release was found by accident on some later visit. */
      if (reg) { try { reg.update(); } catch (e) {} }

      Promise.all([ask({ type: "STATUS" })].concat(APPS.map(function (a) { return fetchVersionFile(a.id); })))
        .then(function (results) {
          var installed = results[0] || {};
          var offline = false;
          shellHave = installed.shell || null;
          paintShell();

          APPS.forEach(function (app, i) {
            var latest = results[i + 1];
            var have = installed[app.id];
            /* stored as version-bN; people are only shown the version */
            var haveShown = have ? String(have).split("-b")[0] : null;
            var wantTag = latest ? latest.version + "-b" + (latest.build || 0) : null;

            if (!latest) {
              offline = true;
              setRow(app.id, haveShown ? "Installed v" + haveShown + " · can't check right now" : "Can't check right now", null);
              return;
            }
            if (!have) {
              setRow(app.id, "Getting ready…", null);
              installApp(app, latest, true);
              return;
            }
            if (have !== wantTag) {
              var toShown = latest.version;
              setRow(app.id, haveShown === toShown
                ? "v" + haveShown + " · a fix is ready"
                : "v" + haveShown + " · update ready to v" + toShown, "Update");
            } else {
              setRow(app.id, "v" + haveShown + " · up to date", null);
            }
          });

          try { localStorage.setItem(LAST_CHECK_KEY, String(Date.now())); } catch (e) {}
          checkBtn.disabled = false;
          checkBtn.textContent = offline ? "Try again" : "Check for updates";

          var meta = document.getElementById("cna-updates-meta");
          if (meta) {
            var waiting = list.querySelectorAll(".cna-update-btn:not([hidden])").length +
                          (reg && reg.waiting ? 1 : 0);
            meta.textContent = offline ? "couldn't check"
              : waiting ? waiting + (waiting === 1 ? " update ready" : " updates ready")
              : "all up to date";
          }
        });
    }

    function installApp(app, info, quiet) {
      setRow(app.id, quiet ? "Getting ready…" : "Updating…", null);
      return ask({ type: "INSTALL", id: app.id, version: info.version, build: info.build, files: info.files })
        .then(function (res) {
          if (res && res.ok) {
            setRow(app.id, "v" + String(res.version).split("-b")[0] + " · up to date", null);
          } else if (res && /^Unknown app: /.test(res.error || "")) {
            /* This home screen lists an app the offline worker still
               running has never heard of, because a container update is
               downloaded but has not been let in yet. Nothing is broken
               and a retry cannot help — only the reload can, so say that
               rather than showing a raw error with a dead Try again. */
            setRow(app.id, "Reload the app first, then update", null);
          } else {
            setRow(app.id, (res && res.error) ? "Update failed — " + res.error : "Update failed — check your connection", "Try again");
          }
        });
    }

    checkBtn.addEventListener("click", function () { refreshUpdates(); });

    var newsBtn = document.getElementById("cna-whats-new");
    if (newsBtn) {
      newsBtn.addEventListener("click", function () {
        modalOpener = newsBtn;
        openModal("What\u2019s new", buildNews());
      });
    }

    list.addEventListener("click", function (e) {
      var btn = e.target.closest(".cna-update-btn");
      if (!btn) return;
      var id = btn.closest("[data-app]").dataset.app;
      var app = APPS.filter(function (a) { return a.id === id; })[0];
      btn.hidden = true;
      fetchVersionFile(id).then(function (info) {
        if (!info) { setRow(id, "Can't reach the update right now", "Try again"); return; }
        installApp(app, info, false);
      });
    });

    /* First run with no Settings visit yet: get both apps stored for
       offline use quietly in the background. */
    if (navigator.serviceWorker) {
      navigator.serviceWorker.ready.then(function () {
        /* Phones clear caches on their own — iOS does it for an app left
           unopened for a week. Check on every visit that everything is
           still stored, and quietly put back whatever went missing. */
        ask({ type: "ENSURE_SHELL" });

        ask({ type: "STATUS" }).then(function (installed) {
          if (!installed) return;
          APPS.forEach(function (app) {
            if (installed[app.id]) return;
            fetchVersionFile(app.id).then(function (info) {
              if (info) ask({ type: "INSTALL", id: app.id, version: info.version, build: info.build, files: info.files });
            });
          });
        });
      });
    }
  }

  /* ------------------------------------------------------------------
     Start up
     ------------------------------------------------------------------ */

  window.addEventListener("load", function () {
    initToday();
    initHead();
    initStrip();
    initTodos();
    initCalendar();
    var claimsBtn = document.getElementById("cna-claims-open");
    if (claimsBtn) claimsBtn.addEventListener("click", function () { openClaims(); });
    homeScreen = initHomeScreen();
    initModal();
    followPhoneBar();
    initOtKeep();
    repaintCalPicks = initCalendarExport();
    repaintBackup = initBackup();
    repaintOtKeep = initOtKeepList();
    initBadgePicker();
    initSettings();

    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(at("sw.js"), { scope: ROOT })
      .then(function (r) {
        reg = r;
        lastCheck = Date.now();
        watchForUpdates(r);
        try {
          if (!r.waiting) localStorage.removeItem(STALL_KEY);
        } catch (e) {}
      })
      .catch(function () {});
  });

  /* A home-screen app can stay open for days without ever reloading, so
     checking when it comes back to the foreground is the only thing that
     will notice a new release on a phone that is never fully closed. */
  document.addEventListener("visibilitychange", function () {
    if (document.hidden || !reg) return;
    if (Date.now() - lastCheck < CHECK_GAP_MS) return;
    lastCheck = Date.now();
    reg.update().catch(function () {});
  });
})();
