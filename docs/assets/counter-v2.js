/* KountR V2 enhancements. The adapter owns the existing counter state and logs. */
(function (root) {
  "use strict";
  const round = (n) => Math.round((n + Number.EPSILON) * 1e6) / 1e6;
  function shifted(tile, current, direction) {
    if (![1, -1].includes(direction) || tile.bipoType === "med") return null;
    const next = round((current ?? 0) + direction * (Number(tile.step) || 1));
    if (!Number.isFinite(next) || (tile.bipoMin != null && next < tile.bipoMin) || (tile.bipoMax != null && next > tile.bipoMax)) return null;
    return next;
  }
  function reordered(layout, id, target) {
    const next = [...layout],
      from = next.indexOf(id),
      to = next.indexOf(target);
    if (from < 0 || to < 0 || from === to || !id || !target) return next;
    next.splice(from, 1);
    next.splice(to, 0, id);
    return next;
  }
  function elapsed(timer, now = Date.now()) {
    return !timer ? 0 : Math.max(0, Number(timer.elapsedMs) || 0) + Math.max(0, timer.startedAt == null ? 0 : now - timer.startedAt);
  }
  function durationValue(ms, unit) {
    return round(ms / ({ s: 1000, min: 60000, h: 3600000 }[unit] || 60000));
  }
  // Gestures: one notch of a vertical swipe, and how fast the step grows with the finger's speed.
  const NOTCH_PX = 22;
  function speedFactor(pxPerMs) {
    const v = Math.abs(pxPerMs);
    return v < 0.5 ? 1 : v < 1.2 ? 2 : 4;
  }
  function swiped(tile, value, notches, factor = 1) {
    // The value after some notches, clamped to the tile's limits; null when nothing can move.
    if (tile.bipoType === "med" || !notches) return null;
    let next = round((value ?? 0) + notches * factor * (Number(tile.step) || 1));
    if (tile.bipoMin != null && next < tile.bipoMin) next = tile.bipoMin;
    if (tile.bipoMax != null && next > tile.bipoMax) next = tile.bipoMax;
    return Number.isFinite(next) ? next : null;
  }
  function usual(values) {
    // The usual value: the median of the known days, from two of them; never invents a value.
    const known = values.filter((v) => v !== null && v !== undefined && Number.isFinite(Number(v))).map(Number).sort((x, y) => x - y);
    if (known.length < 2) return null;
    const mid = known.length >> 1;
    return round(known.length % 2 ? known[mid] : (known[mid - 1] + known[mid]) / 2);
  }
  function daysBefore(day, count) {
    const [y, m, dd] = String(day).split("-").map(Number),
      out = [];
    for (let i = 1; i <= count; i++) {
      const d = new Date(Date.UTC(y, m - 1, dd - i));
      out.push(d.toISOString().slice(0, 10));
    }
    return out;
  }
  function movedToTab(layouts, tiles, id, tabId) {
    // A tile moved to another tab: out of its old layout, into the first free place of the new one.
    const t = tiles.find((x) => x.id === id);
    if (!t || !tabId || t.tabId === tabId) return null;
    const next = { ...layouts },
      from = (next[t.tabId] || []).filter((x) => x !== id),
      to = [...(next[tabId] || [])],
      free = to.indexOf(null);
    if (free >= 0) to[free] = id;
    else to.push(id);
    next[t.tabId] = from;
    next[tabId] = to;
    return next;
  }
  function progressOf(tile, value, habit = null) {
    // How full the activity ring is, 0 to 1 (more past the goal); null when there is nothing to measure against.
    if (tile.bipoType === "med") return value === 1 ? 1 : 0;
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return 0;
    const v = Number(value);
    if (Number(tile.goal) > 0) return Math.max(0, v / Number(tile.goal));
    // A short scale (mood −3 to +3, stress /10) fills along the scale; a wide one (sleep up to 24 h)
    // is measured against the usual value, else along the scale.
    const lo = Number(tile.bipoMin ?? 0),
      hi = tile.bipoMax == null ? NaN : Number(tile.bipoMax),
      along = () => (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : null);
    if (Number.isFinite(hi) && hi - lo <= 10) return along();
    if (Number(habit) > 0) return Math.max(0, v / Number(habit));
    if (Number.isFinite(hi)) return along();
    return null;
  }
  function unitOf(t) {
    if (["s", "min", "h"].includes(t.unit)) return t.unit;
    return /\(h\)/.test(t.name) ? "h" : null;
  }
  let live = null;
  function mount(a) {
    const d = document,
      $ = (s) => d.querySelector(s),
      grid = $("#grid"),
      esc = (x) =>
        String(x ?? "").replace(
          /[&<>"']/g,
          (c) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            })[c],
        );
    const timerKey = "countr-v2-timer-" + a.boardId;
    const canWrite = () => !a.blocked();
    const canConfigure = () => !a.locked() && canWrite();
    let timer = null,
      timerRaw = null,
      timerMemory = false,
      interval = null,
      drag = null,
      longPress = null,
      suppress = null,
      menuTile = null,
      gesture = null,
      jiggle = false;
    const GESTURES = [
      ["swipe", "Glisser sur le chiffre pour régler la valeur"],
      ["arrange", "Appui long pour ranger les tuiles"],
      ["tabSwipe", "Glisser à gauche ou à droite pour changer d’onglet"],
      ["usual", "Proposer la valeur habituelle"],
      ["haptics", "Vibrations"],
    ];
    const on = (name) => (a.state().settings.v2Gestures || {})[name] !== false;
    const buzz = (ms) => {
      if (!on("haptics")) return;
      try {
        navigator.vibrate?.(ms);
      } catch (e) {}
    };
    // The gestures in the board's Preferences, beside display and sound; saved with the other settings, nowhere else.
    const prefs = d.querySelector("#prefsModal .sheet");
    if (prefs && !prefs.querySelector("[data-v2-gestures]")) {
      const head = d.createElement("div");
      head.className = "section";
      head.dataset.v2Gestures = "";
      head.textContent = "Gestes";
      const boxes = GESTURES.map(([name, text]) => {
        const label = d.createElement("label"),
          box = d.createElement("input");
        label.className = "check";
        box.type = "checkbox";
        box.id = "v2Gesture-" + name;
        box.checked = on(name);
        box.onchange = () => {
          const settings = a.state().settings;
          settings.v2Gestures = { ...(settings.v2Gestures || {}), [name]: box.checked };
          if (name === "arrange" && !box.checked) setJiggle(false);
          a.save();
          a.render();
        };
        label.append(box, d.createTextNode(text));
        return label;
      });
      const sound = [...prefs.querySelectorAll(".section")].find((x) => x.textContent.trim() === "Son");
      if (sound) sound.before(head, ...boxes);
      else prefs.append(head, ...boxes);
    }
    const bubble = d.createElement("div");
    bubble.className = "v2-bubble";
    bubble.hidden = true;
    bubble.setAttribute("aria-live", "polite");
    d.body.append(bubble);
    const done = d.createElement("button");
    done.type = "button";
    done.className = "v2-jiggle-done";
    done.textContent = "OK";
    done.hidden = true;
    done.setAttribute("aria-label", "Terminer le rangement des tuiles");
    d.body.append(done);
    function usualOf(t) {
      if (t.bipoType === "med" || !on("usual")) return null;
      return usual(daysBefore(a.day(), 7).map((day) => a.read(t, day).value));
    }
    function setJiggle(on) {
      jiggle = on && canConfigure();
      grid.classList.toggle("v2-jiggle", jiggle);
      done.hidden = !jiggle;
      if (jiggle) {
        buzz(15);
        a.notify("Rangement : glissez une tuile, ou déposez-la sur un onglet. OK pour finir.");
      }
    }
    done.onclick = () => setJiggle(false);
    d.addEventListener("keydown", (e) => {
      if (jiggle && e.key === "Escape") setJiggle(false);
    });
    function moveToTab(id, tabId) {
      if (!canConfigure()) return;
      const state = a.state(),
        t = a.tiles().find((x) => x.id === id);
      a.layout(tabId);
      const layouts = movedToTab(state.layouts, a.tiles(), id, tabId);
      if (!layouts || !t) return;
      state.layouts = layouts;
      t.tabId = tabId;
      a.save();
      a.render();
      const tab = (state.tabs || []).find((x) => x.id === tabId);
      a.notify("Tuile déplacée dans " + (tab ? tab.name : "l’onglet"));
    }
    function tabIdAt(el) {
      const wrap = el?.closest?.(".tabWrap");
      if (!wrap) return null;
      const wraps = [...d.querySelectorAll("#tabs .tabWrap")],
        tab = (a.state().tabs || [])[wraps.indexOf(wrap)];
      return tab ? tab.id : null;
    }
    function switchTab(direction) {
      const buttons = [...d.querySelectorAll("#tabs .tabWrap .tab")],
        index = buttons.findIndex((b) => b.classList.contains("active")),
        next = buttons[index + direction];
      if (next) {
        next.click();
        buzz(8);
      }
    }
    function showBubble(t, value, x, y) {
      bubble.hidden = false;
      bubble.textContent = (value === null ? "—" : Number(value).toLocaleString(d.documentElement.lang || "fr", { maximumFractionDigits: 6 })) + (t.unit ? " " + t.unit : "");
      bubble.style.left = Math.max(12, Math.min(innerWidth - 12, x)) + "px";
      bubble.style.top = Math.max(60, y - 70) + "px";
    }
    try {
      timerRaw = localStorage.getItem(timerKey);
      timer = timerRaw ? JSON.parse(timerRaw) : null;
      if (timer && (!Number.isFinite(timer.elapsedMs) || timer.elapsedMs < 0 || !a.validDay(timer.day) || typeof timer.tileId !== "string" || (timer.startedAt !== null && !Number.isFinite(timer.startedAt)))) timer = null;
    } catch (e) {
      timer = null;
    }
    function timerFresh() {
      if (timerMemory) return true;
      try {
        const raw = localStorage.getItem(timerKey);
        if (raw !== timerRaw) {
          timerRaw = raw;
          timer = raw ? JSON.parse(raw) : null;
          a.notify("Chronomètre modifié dans un autre onglet. Vérifiez la durée.");
          return false;
        }
      } catch (e) {
        a.notify("Chronomètre indisponible dans le stockage.");
        return false;
      }
      return true;
    }
    function writeTimer(value) {
      timer = value;
      try {
        if (value === null) localStorage.removeItem(timerKey);
        else localStorage.setItem(timerKey, JSON.stringify(value));
        timerRaw = localStorage.getItem(timerKey);
      } catch (e) {
        timerMemory = true;
        a.notify("Durée conservée en mémoire seulement. Enregistrez-la avant de fermer.");
      }
      updateClock();
    }
    const toolbar = d.createElement("div");
    toolbar.className = "v2-controls";
    toolbar.innerHTML = '<select id="v2View" aria-label="Affichage"><option value="grid">Grille</option><option value="list">Liste</option><option value="focus">Plein écran</option><option value="activity">Activité</option></select><button id="v2TimerOpen" type="button" title="Chronomètre" aria-label="Chronomètre">⏱</button><button id="v2FullWindow" type="button" title="Agrandir la fenêtre" aria-label="Agrandir la fenêtre" hidden>⛶</button>';
    $("#lock").before(toolbar);
    const focusSelect = d.createElement("select");
    focusSelect.id = "v2Focus";
    focusSelect.setAttribute("aria-label", "Tuile à afficher");
    focusSelect.hidden = true;
    $(".bipoBar").append(focusSelect);
    const backup = d.createElement("button");
    backup.id = "v2Backup";
    backup.className = "btn";
    backup.textContent = "Sauvegarder";
    $("#historyModal .actions").prepend(backup);
    const quick = d.createElement("dialog");
    quick.id = "v2Quick";
    quick.className = "v2-dialog";
    quick.innerHTML = '<div class="v2-dialog-head"><h2 id="v2QuickTitle"></h2><button data-v2-close aria-label="Fermer">×</button></div><div id="v2QuickActions" class="v2-quick-actions"></div>';
    d.body.append(quick);
    const clock = d.createElement("dialog");
    clock.id = "v2Clock";
    clock.className = "v2-dialog";
    clock.innerHTML = '<div class="v2-dialog-head"><h2>Chronomètre</h2><button data-v2-close aria-label="Fermer">×</button></div><label>Tuile de durée<select id="v2TimerTile"></select></label><p id="v2TimerDay"></p><output id="v2ClockValue" aria-live="off">00:00:00</output><p class="v2-hint">La durée continue si vous fermez ce panneau. Enregistrer ajoute la durée à la valeur du jour de départ.</p><div class="v2-clock-actions"><button id="v2Start">Démarrer</button><button id="v2Pause">Pause</button><button id="v2Resume">Reprendre</button><button id="v2Commit">Enregistrer la durée</button><button id="v2Discard">Effacer la durée</button><button id="v2AddDuration">+ Tuile Durée</button></div>';
    d.body.append(clock);
    const focusedTile = () => a.tiles().find((t) => t.tabId === a.active() && t.id === a.state().settings.v2Focus) || a.tiles().find((t) => t.tabId === a.active());
    const durationTiles = () => a.tiles().filter((t) => t.bipoType === "value" && unitOf(t));
    function populateClock() {
      const select = $("#v2TimerTile"),
        chosen = timer?.tileId || select.value;
      select.innerHTML = durationTiles()
        .map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (${unitOf(t)})</option>`)
        .join("");
      if (durationTiles().some((t) => t.id === chosen)) select.value = chosen;
      select.disabled = !!timer;
      $("#v2AddDuration").hidden = !canConfigure();
      updateClock();
    }
    function updateClock() {
      const ms = elapsed(timer),
        sec = Math.floor(ms / 1000),
        value = [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60].map((n) => String(n).padStart(2, "0")).join(":");
      $("#v2ClockValue").textContent = value;
      $("#v2TimerDay").textContent = timer ? "Jour suivi : " + timer.day : "";
      $("#v2TimerOpen").title = timer ? value : "Chronomètre";
      $("#v2TimerOpen").classList.toggle("v2-running", !!timer?.startedAt);
      $("#v2Start").disabled = !!timer || !durationTiles().length || !canWrite();
      $("#v2Pause").disabled = !timer || timer.startedAt === null;
      $("#v2Resume").disabled = !timer || timer.startedAt !== null;
      $("#v2Commit").disabled = !timer || ms <= 0 || !canWrite();
      $("#v2Discard").disabled = !timer;
      if (timer && timer.startedAt !== null && !d.hidden && !interval) interval = setInterval(updateClock, 250);
      if ((!timer || timer.startedAt === null || d.hidden) && interval) {
        clearInterval(interval);
        interval = null;
      }
    }
    function openClock() {
      timerFresh();
      populateClock();
      clock.showModal();
    }
    $("#v2TimerOpen").onclick = openClock;
    $("#v2Start").onclick = () => {
      if (!canWrite() || timer || !timerFresh()) return;
      const t = durationTiles().find((t) => t.id === $("#v2TimerTile").value);
      if (!t) return;
      writeTimer({
        tileId: t.id,
        day: a.day(),
        elapsedMs: 0,
        startedAt: Date.now(),
      });
      populateClock();
    };
    $("#v2Pause").onclick = () => {
      if (timer && timer.startedAt !== null && timerFresh()) writeTimer({ ...timer, elapsedMs: elapsed(timer), startedAt: null });
    };
    $("#v2Resume").onclick = () => {
      if (timer && timer.startedAt === null && timerFresh()) writeTimer({ ...timer, startedAt: Date.now() });
    };
    $("#v2Discard").onclick = () => {
      if (timer && timerFresh() && confirm("Effacer la durée non enregistrée ?")) {
        writeTimer(null);
        populateClock();
      }
    };
    $("#v2Commit").onclick = () => {
      if (!canWrite() || !timer || !timerFresh()) return;
      const snapshot = { ...timer, elapsedMs: elapsed(timer), startedAt: null },
        t = a.tiles().find((t) => t.id === snapshot.tileId),
        unit = t && unitOf(t);
      if (!t || !unit) {
        a.notify("Tuile de durée introuvable ou unité modifiée.");
        return;
      }
      const amount = durationValue(snapshot.elapsedMs, unit);
      if (amount <= 0) {
        a.notify("Durée trop courte pour cette unité.");
        return;
      }
      const previous = a.read(t, snapshot.day),
        value = round((previous.value ?? 0) + amount),
        timerNote = [previous.note, "Chronomètre : " + amount + " " + unit].filter(Boolean).join("\n");
      writeTimer(snapshot);
      if (a.record(t, value, timerNote, snapshot.day)) {
        writeTimer(null);
        populateClock();
        clock.close();
        a.notify("Durée enregistrée dans le jour de départ.");
      }
    };
    $("#v2AddDuration").onclick = () => {
      if (!canConfigure()) return;
      const t = {
        id: a.uid(),
        tabId: a.active(),
        name: "Durée",
        icon: "⏱",
        color: "#8e9cbd",
        size: "third",
        bipoType: "value",
        step: 1,
        bipoMin: 0,
        bipoMax: null,
        goal: null,
        unit: "min",
        help: "Durée cumulée en minutes.",
        count: null,
        createdAt: new Date().toISOString(),
        period: "none",
        autoExport: true,
      };
      a.state().tallies.push(t);
      const layout = a.layout(a.active()),
        slot = layout.indexOf(null);
      if (slot >= 0) layout[slot] = t.id;
      else layout.push(t.id);
      a.save();
      a.render();
      populateClock();
      $("#v2TimerTile").value = t.id;
    };
    for (const dialog of [quick, clock]) dialog.querySelector("[data-v2-close]").onclick = () => dialog.close();
    $("#v2Backup").onclick = (e) => {
      e.preventDefault();
      a.backup();
    };
    $("#v2FullWindow").onclick = () => {
      const el = d.documentElement;
      if (d.fullscreenElement) d.exitFullscreen?.();
      else if (el.requestFullscreen) el.requestFullscreen().catch(() => a.notify("Grand affichage actif ; plein écran indisponible."));
      else a.notify("Grand affichage actif ; plein écran indisponible.");
    };
    $("#v2View").onchange = (e) => {
      a.state().settings.v2View = e.target.value;
      a.save();
      a.render();
    };
    $("#v2Focus").onchange = (e) => {
      a.state().settings.v2Focus = e.target.value;
      a.save();
      a.render();
    };
    function shift(t, dir) {
      if (!canWrite()) return;
      const next = shifted(t, a.read(t, a.day()).value, dir);
      if (next === null) {
        a.notify("Limite atteinte ou confirmation à corriger avec ✎.");
        return;
      }
      a.record(t, next, a.read(t, a.day()).note, a.day());
    }
    function menu(t) {
      menuTile = t.id;
      $("#v2QuickTitle").textContent = t.icon + " " + t.name;
      const numeric = t.bipoType !== "med";
      const today = a.read(t, a.day()).value,
        habit = numeric && today === null ? usualOf(t) : null;
      $("#v2QuickActions").innerHTML = (habit !== null ? `<button data-quick="usual">≈ ${esc(habit)}${t.unit ? " " + esc(t.unit) : ""} · <span>Confirmer</span></button>` : "") + (numeric ? '<button data-quick="plus">+ Ajouter</button><button data-quick="minus">− Retirer</button>' : "") + '<button data-quick="entry">✎ Saisir / corriger</button><button data-quick="history">Historique</button>' + (!a.locked() ? '<button data-quick="settings">Réglages</button>' : "") + (unitOf(t) ? '<button data-quick="timer">Chronomètre</button>' : "");
      quick.querySelectorAll("[data-quick]").forEach(
        (b) =>
          (b.onclick = () => {
            const current = a.tiles().find((x) => x.id === menuTile);
            quick.close();
            if (!current) return;
            switch (b.dataset.quick) {
              case "usual": {
                const habit = usualOf(current);
                if (habit !== null && canWrite() && a.read(current, a.day()).value === null) a.record(current, habit, a.read(current, a.day()).note, a.day());
                break;
              }
              case "plus":
                shift(current, 1);
                break;
              case "minus":
                shift(current, -1);
                break;
              case "entry":
                a.entry(current);
                break;
              case "history":
                a.history(current);
                break;
              case "settings":
                if (canConfigure()) a.configure(current);
                break;
              case "timer":
                populateClock();
                if (!timer) $("#v2TimerTile").value = current.id;
                clock.showModal();
            }
          }),
      );
      quick.showModal();
    }
    function move(id, target) {
      if (!canConfigure()) return;
      const t = a.tiles().find((x) => x.id === id),
        other = a.tiles().find((x) => x.id === target);
      if (!t || !other || t.tabId !== other.tabId || t.tabId !== a.active()) return;
      a.state().layouts[t.tabId] = reordered(a.layout(t.tabId), id, target);
      a.save();
      a.render();
    }
    function cancelLong() {
      if (longPress) {
        clearTimeout(longPress.timeout);
        longPress = null;
      }
    }
    // Pressed look: a class set on pointer down, not :active alone, which Safari on iPhone skips.
    let pressed = null;
    const unpress = () => {
      pressed?.classList.remove("v2-pressed");
      pressed = null;
    };
    d.addEventListener(
      "pointerdown",
      (e) => {
        const el = e.target.closest("button,.btn,.tab,[data-tally-id]");
        if (!el || el.disabled) return;
        unpress();
        pressed = el;
        el.classList.add("v2-pressed");
      },
      true,
    );
    for (const type of ["pointerup", "pointercancel", "dragstart"]) d.addEventListener(type, unpress, true);
    d.addEventListener(
      "pointermove",
      (e) => {
        if (pressed && pressed.matches("[data-tally-id]") && gesture?.mode && gesture.mode !== "maybe-lift") unpress();
      },
      true,
    );
    grid.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || !e.isPrimary) return;
      const card = e.target.closest("[data-tally-id]");
      if (!card) return;
      const id = card.dataset.tallyId;
      if (e.target.closest(".v2-drag")) {
        if (!canConfigure()) return;
        drag = {
          id,
          pointer: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          target: null,
          moved: false,
          handle: e.target.closest(".v2-drag"),
        };
        drag.handle.setPointerCapture(e.pointerId);
        return;
      }
      if (e.target.closest("button,a,input,select")) return;
      cancelLong();
      const t0 = a.tiles().find((x) => x.id === id);
      gesture = {
        id,
        pointer: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        lastY: e.clientY,
        lastT: performance.now(),
        t0: performance.now(),
        mode: jiggle ? "maybe-lift" : null,
        onNumber: !!e.target.closest(".tileTop"),
        acc: 0,
        notches: 0,
        start: null,
        value: null,
        ghost: null,
        target: null,
        tab: null,
      };
      if (t0 && gesture.onNumber && !jiggle && t0.bipoType !== "med") {
        const current = a.read(t0, a.day()).value;
        gesture.start = current ?? usualOf(t0) ?? 0;
        gesture.value = gesture.start;
        gesture.wasUnknown = current === null;
      }
      if (jiggle) return;
      longPress = {
        x: e.clientX,
        y: e.clientY,
        timeout: setTimeout(() => {
          const t = a.tiles().find((x) => x.id === id);
          longPress = null;
          if (!t || (gesture && gesture.mode)) return;
          suppress = { id, until: Date.now() + 1000 };
          gesture = null;
          // Long press: arrange the tiles like an iPhone home screen; locked, the quick menu as before.
          if (canConfigure() && on("arrange")) setJiggle(true);
          else menu(t);
        }, 550),
      };
    });
    function lift(e) {
      const card = grid.querySelector(`[data-tally-id="${CSS.escape(gesture.id)}"]`);
      if (!card) return;
      const r = card.getBoundingClientRect(),
        ghost = card.cloneNode(true);
      ghost.classList.add("v2-ghost");
      ghost.style.width = r.width + "px";
      ghost.style.height = r.height + "px";
      ghost.style.left = r.left + "px";
      ghost.style.top = r.top + "px";
      d.body.append(ghost);
      card.classList.add("v2-lifted");
      gesture.ghost = ghost;
      gesture.dx = e.clientX - r.left;
      gesture.dy = e.clientY - r.top;
      gesture.mode = "lift";
      try {
        grid.setPointerCapture(e.pointerId);
      } catch (x) {}
      buzz(10);
    }
    function clearTargets() {
      d.querySelectorAll(".v2-drop-target,.v2-tab-target").forEach((x) => x.classList.remove("v2-drop-target", "v2-tab-target"));
    }
    grid.addEventListener("pointermove", (e) => {
      const g = gesture;
      if (!g || g.pointer !== e.pointerId) return;
      const dx = e.clientX - g.x,
        dy = e.clientY - g.y;
      if (g.mode === null && Math.hypot(dx, dy) > 10) {
        cancelLong();
        if (Math.abs(dy) > Math.abs(dx) && g.onNumber && g.start !== null && canWrite() && on("swipe")) {
          g.mode = "adjust";
          try {
            grid.setPointerCapture(e.pointerId);
          } catch (x) {}
        } else if (Math.abs(dx) > Math.abs(dy) && on("tabSwipe")) g.mode = "tab";
        else g.mode = "scroll";
      }
      if (g.mode === "maybe-lift" && Math.hypot(dx, dy) > 8 && canConfigure()) lift(e);
      if (g.mode === "adjust") {
        e.preventDefault();
        const t = a.tiles().find((x) => x.id === g.id);
        const now = performance.now(),
          step = g.lastY - e.clientY,
          factor = speedFactor(step / Math.max(1, now - g.lastT));
        g.lastY = e.clientY;
        g.lastT = now;
        g.acc += step;
        while (Math.abs(g.acc) >= NOTCH_PX) {
          const sign = Math.sign(g.acc),
            next = swiped(t, g.value, sign, factor);
          g.acc -= sign * NOTCH_PX;
          if (next !== null && next !== g.value) {
            g.value = next;
            g.notches += 1;
            buzz(5);
          }
        }
        showBubble(t, g.value, e.clientX, e.clientY);
      }
      if (g.mode === "lift" && g.ghost) {
        e.preventDefault();
        g.ghost.style.left = e.clientX - g.dx + "px";
        g.ghost.style.top = e.clientY - g.dy + "px";
        const under = d.elementFromPoint(e.clientX, e.clientY),
          card = under?.closest?.("[data-tally-id]"),
          tabId = tabIdAt(under);
        clearTargets();
        g.target = card && grid.contains(card) && card.dataset.tallyId !== g.id ? card.dataset.tallyId : null;
        g.tab = !g.target ? tabIdAt(under) : null;
        if (g.target) card.classList.add("v2-drop-target");
        if (g.tab) under.closest(".tabWrap").classList.add("v2-tab-target");
      }
    });
    function endGesture(e) {
      const g = gesture;
      if (!g || g.pointer !== e.pointerId) return false;
      gesture = null;
      bubble.hidden = true;
      if (g.mode === "adjust") {
        suppress = { id: g.id, until: Date.now() + 600 };
        const t = a.tiles().find((x) => x.id === g.id);
        if (e.type === "pointerup" && t && g.notches > 0) {
          const before = a.read(t, a.day());
          if (g.value !== before.value) a.record(t, g.value, before.note, a.day());
        }
        return true;
      }
      if (g.mode === "lift") {
        suppress = { id: g.id, until: Date.now() + 600 };
        g.ghost?.remove();
        grid.querySelectorAll(".v2-lifted").forEach((x) => x.classList.remove("v2-lifted"));
        clearTargets();
        if (e.type === "pointerup") {
          if (g.target) move(g.id, g.target);
          else if (g.tab) moveToTab(g.id, g.tab);
        }
        return true;
      }
      if (g.mode === "tab" && e.type === "pointerup") {
        const dx = e.clientX - g.x,
          dy = e.clientY - g.y;
        if (Math.abs(dx) > 70 && Math.abs(dy) < 60 && performance.now() - g.t0 < 700) {
          suppress = { id: g.id, until: Date.now() + 600 };
          switchTab(dx < 0 ? 1 : -1);
        }
        return true;
      }
      return false;
    }
    grid.addEventListener("pointermove", (e) => {
      if (longPress && Math.hypot(e.clientX - longPress.x, e.clientY - longPress.y) > 10) cancelLong();
      if (!drag || drag.pointer !== e.pointerId) return;
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 8) drag.moved = true;
      if (drag.moved) {
        e.preventDefault();
        const target = d.elementFromPoint(e.clientX, e.clientY)?.closest("[data-tally-id]");
        grid.querySelectorAll(".v2-drop-target").forEach((x) => x.classList.remove("v2-drop-target"));
        drag.target = target && grid.contains(target) ? target.dataset.tallyId : null;
        if (target && drag.target !== drag.id) target.classList.add("v2-drop-target");
      }
    });
    function release(e) {
      cancelLong();
      if (endGesture(e)) return;
      if (!drag || drag.pointer !== e.pointerId) return;
      const x = drag;
      drag = null;
      grid.querySelectorAll(".v2-drop-target").forEach((n) => n.classList.remove("v2-drop-target"));
      if (e.type === "pointerup" && x.moved && x.target) move(x.id, x.target);
    }
    grid.addEventListener("pointerup", release);
    grid.addEventListener("pointercancel", release);
    grid.addEventListener("lostpointercapture", (e) => {
      if (gesture && gesture.pointer === e.pointerId && gesture.mode !== "lift" && gesture.mode !== "adjust") gesture = null;
      if (drag && drag.pointer === e.pointerId) {
        drag = null;
        grid.querySelectorAll(".v2-drop-target").forEach((n) => n.classList.remove("v2-drop-target"));
      }
    });
    grid.addEventListener(
      "click",
      (e) => {
        const card = e.target.closest("[data-tally-id]");
        if (e.target.closest(".v2-drag") || (suppress && card?.dataset.tallyId === suppress.id && Date.now() < suppress.until)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        if (jiggle) {
          if (card && e.target.closest(".dots,.entryButton")) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          if (card) {
            const t = a.tiles().find((x) => x.id === card.dataset.tallyId);
            if (t) menu(t);
          } else if (!e.target.closest(".addTile")) setJiggle(false);
        }
      },
      true,
    );
    grid.addEventListener("contextmenu", (e) => {
      const card = e.target.closest("[data-tally-id]");
      if (card && !e.target.closest("button")) {
        e.preventDefault();
        const t = a.tiles().find((x) => x.id === card.dataset.tallyId);
        if (t) menu(t);
      }
    });
    function enhance() {
      const mode = ["grid", "list", "focus", "activity"].includes(a.state().settings.v2View) ? a.state().settings.v2View : "grid";
      grid.classList.remove("v2-grid", "v2-list", "v2-focus", "v2-activity");
      if (mode === "activity") grid.classList.add("v2-grid");
      grid.classList.add("v2-" + mode);
      $("#v2View").value = mode;
      const focus = focusedTile(),
        select = $("#v2Focus");
      select.hidden = $("#v2FullWindow").hidden = mode !== "focus";
      select.innerHTML = a
        .tiles()
        .filter((t) => t.tabId === a.active())
        .map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`)
        .join("");
      if (focus) select.value = focus.id;
      const configureLink = $("#configureBoard");
      if (configureLink) {
        configureLink.hidden = a.locked();
        configureLink.setAttribute("aria-disabled", String(a.locked()));
      }
      grid.querySelectorAll("[data-tally-id]").forEach((card) => {
        const t = a.tiles().find((t) => t.id === card.dataset.tallyId);
        if (!t) return;
        card.querySelector(".v2-tile-actions")?.remove();
        card.querySelector(".v2-usual")?.remove();
        card.querySelector(".v2-ring")?.remove();
        if (mode === "activity") {
          const today = a.read(t, a.day()).value,
            p = progressOf(t, today, usualOf(t));
          if (p !== null) {
            const R = 52,
              L = 2 * Math.PI * R,
              shown = Math.min(1, p),
              ring = d.createElementNS("http://www.w3.org/2000/svg", "svg");
            ring.setAttribute("viewBox", "0 0 120 120");
            ring.setAttribute("class", "v2-ring" + (p >= 1 ? " v2-ring-full" : ""));
            ring.setAttribute("aria-hidden", "true");
            ring.innerHTML = `<circle cx="60" cy="60" r="${R}" class="v2-ring-track"/><circle cx="60" cy="60" r="${R}" class="v2-ring-fill" stroke-dasharray="${L.toFixed(2)}" stroke-dashoffset="${(L * (1 - shown)).toFixed(2)}"/>` + (p > 1 ? `<circle cx="60" cy="60" r="${R}" class="v2-ring-lap" stroke-dasharray="${L.toFixed(2)}" stroke-dashoffset="${(L * (1 - Math.min(1, p - 1))).toFixed(2)}"/>` : "");
            card.querySelector(".tileTop .count")?.before(ring);
            card.title = t.name + " : " + Math.round(p * 100) + " %";
          }
        }
        if (t.bipoType !== "med" && a.read(t, a.day()).value === null) {
          const habit = usualOf(t);
          if (habit !== null) {
            const hint = d.createElement("small");
            hint.className = "v2-usual";
            hint.textContent = "≈ " + habit.toLocaleString(d.documentElement.lang || "fr", { maximumFractionDigits: 6 });
            hint.title = "Valeur habituelle (médiane des 7 derniers jours renseignés). Glissez sur le chiffre pour partir d’elle.";
            card.querySelector(".tileTop .count")?.after(hint);
          }
        }
        card.hidden = mode === "focus" && t.id !== focus?.id;
        const row = d.createElement("div");
        row.className = "v2-tile-actions";
        if (t.bipoType !== "med")
          for (const [dir, symbol] of [
            [-1, "−"],
            [1, "+"],
          ]) {
            const b = d.createElement("button");
            b.className = "v2-step";
            b.textContent = symbol;
            b.setAttribute("aria-label", (dir === 1 ? "Ajouter à " : "Retirer de ") + t.name);
            b.disabled = shifted(t, a.read(t, a.day()).value, dir) === null || !canWrite();
            b.onclick = () => shift(t, dir);
            row.append(b);
          }
        if (!a.locked()) {
          const all = a.layout(a.active()).filter(Boolean),
            index = all.indexOf(t.id);
          for (const [offset, symbol, label] of [
            [-1, "↑", "Monter "],
            [1, "↓", "Descendre "],
          ]) {
            const mover = d.createElement("button");
            mover.className = "v2-move";
            mover.textContent = symbol;
            mover.setAttribute("aria-label", label + t.name);
            mover.disabled = !all[index + offset];
            mover.onclick = (event) => {
              event.stopPropagation();
              const target = all[index + offset];
              if (target) move(t.id, target);
            };
            row.append(mover);
          }
          const handle = d.createElement("button");
          handle.className = "v2-drag";
          handle.textContent = "⠿";
          handle.setAttribute("aria-label", "Déplacer " + t.name);
          handle.title = "Glisser ou utiliser les flèches du clavier";
          handle.onkeydown = (e) => {
            if (["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"].includes(e.key)) {
              e.preventDefault();
              e.stopPropagation();
              const all = a.layout(a.active()).filter(Boolean),
                index = all.indexOf(t.id),
                target = all[index + (["ArrowUp", "ArrowLeft"].includes(e.key) ? -1 : 1)];
              if (target) move(t.id, target);
              grid.querySelector(`[data-tally-id="${t.id}"] .v2-drag`)?.focus();
            }
          };
          row.append(handle);
        }
        card.append(row);
      });
      grid.querySelectorAll(".addTile").forEach((el) => (el.hidden = a.locked() || mode === "focus"));
      if (jiggle && !canConfigure()) setJiggle(false);
      grid.classList.toggle("v2-jiggle", jiggle);
      $("#v2AddDuration").hidden = !canConfigure();
      updateClock();
    }
    window.addEventListener("storage", (e) => {
      if (e.key === timerKey) {
        try {
          timerRaw = e.newValue;
          timer = e.newValue ? JSON.parse(e.newValue) : null;
          populateClock();
        } catch (x) {
          timer = null;
          updateClock();
        }
      }
    });
    d.addEventListener("visibilitychange", updateClock);
    live = { enhance };
    enhance();
    return live;
  }
  root.CounterV2 = {
    round,
    shifted,
    reordered,
    elapsed,
    durationValue,
    unitOf,
    speedFactor,
    progressOf,
    swiped,
    usual,
    daysBefore,
    movedToTab,
    NOTCH_PX,
    mount,
    enhance: () => live?.enhance(),
  };
})(typeof window === "undefined" ? globalThis : window);
