(function (global) {
  "use strict";

  const REF_WIDTH = 960;
  const REF_HEIGHT = 540;

  class InteractionTracker {
    constructor(surfaceEl, onTelemetryUpdate) {
      this.surfaceEl = surfaceEl;
      this.onTelemetryUpdate = onTelemetryUpdate || function () {};
      this.reset();

      this._boundMove = this._handlePointerMove.bind(this);
      this._boundDown = this._handlePointerDown.bind(this);
      this._boundClick = this._handleClick.bind(this);
      this._boundOver = this._handlePointerOver.bind(this);
      this._boundOut = this._handlePointerOut.bind(this);
      this._boundLeave = this._handlePointerLeave.bind(this);
      this._boundKey = this._handleKeyDown.bind(this);
    }

    reset() {
      if (this.isRecording) {
        this.stopSession();
      }
      this.isRecording = false;
      this.startPerf = 0;
      this.currentTrialId = null;
      this.lastMoveTime = 0;
      this.lastPoint = null;
      this._lastPointerDownT = -Infinity;

      this.events = []; // { type, t, trialId, nx, ny, speed, targetId, targetLabel }
      this.clicks = []; // { t, trialId, nx, ny, targetId, targetLabel }
      this.hoverSpans = []; // { trialId, targetId, targetLabel, startT, endT, duration }
      this.activeHover = null; // { trialId, targetId, targetLabel, startT }
      this.trials = []; // { id, index, title, category, startT, endT, duration, choice, choiceIds, boxes, meta }
      this.selfReport = null; // From calibration trial
    }

    startSession() {
      this.reset();
      this.isRecording = true;
      this.startPerf = performance.now();

      this.surfaceEl.addEventListener("pointermove", this._boundMove, { passive: true });
      this.surfaceEl.addEventListener("pointerdown", this._boundDown, { passive: true });
      this.surfaceEl.addEventListener("click", this._boundClick, { passive: true, capture: true });
      this.surfaceEl.addEventListener("pointerover", this._boundOver, { passive: true });
      this.surfaceEl.addEventListener("pointerout", this._boundOut, { passive: true });
      this.surfaceEl.addEventListener("pointerleave", this._boundLeave, { passive: true });
      document.addEventListener("keydown", this._boundKey, { passive: true });
    }

    stopSession() {
      if (!this.isRecording) return;
      this._closeActiveHover(this.now());
      this.endCurrentTrial();
      this.isRecording = false;

      this.surfaceEl.removeEventListener("pointermove", this._boundMove);
      this.surfaceEl.removeEventListener("pointerdown", this._boundDown);
      this.surfaceEl.removeEventListener("click", this._boundClick, { capture: true });
      this.surfaceEl.removeEventListener("pointerover", this._boundOver);
      this.surfaceEl.removeEventListener("pointerout", this._boundOut);
      this.surfaceEl.removeEventListener("pointerleave", this._boundLeave);
      document.removeEventListener("keydown", this._boundKey);
    }

    now() {
      return this.startPerf ? performance.now() - this.startPerf : 0;
    }

    beginTrial(trialMeta) {
      const t = this.now();
      this._closeActiveHover(t);
      this.endCurrentTrial(t);

      const record = {
        id: trialMeta.id,
        index: trialMeta.index,
        title: trialMeta.title,
        category: trialMeta.category,
        startT: t,
        endT: t,
        duration: 0,
        choice: null,
        choiceIds: [],
        boxes: [],
        meta: {}
      };
      this.trials.push(record);
      this.currentTrialId = trialMeta.id;
      this.lastPoint = null;

      this.events.push({
        type: "trial_start",
        t,
        trialId: trialMeta.id,
        nx: null,
        ny: null,
        speed: 0,
        targetId: null,
        targetLabel: trialMeta.title
      });
      this._emitUpdate();
    }

    snapshotLayout(trialId) {
      const trial = this.trials.find((tr) => tr.id === trialId);
      if (!trial || !this.surfaceEl) return;

      const sRect = this.surfaceEl.getBoundingClientRect();
      if (!sRect.width || !sRect.height) return;

      const nodes = this.surfaceEl.querySelectorAll("[data-track-id]");
      const boxes = [];
      nodes.forEach((node) => {
        const r = node.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return;
        boxes.push({
          id: node.getAttribute("data-track-id"),
          label: node.getAttribute("data-track-label") || node.getAttribute("data-track-id"),
          role: node.getAttribute("data-track-role") || "option",
          nx: clamp01((r.left - sRect.left) / sRect.width),
          ny: clamp01((r.top - sRect.top) / sRect.height),
          nw: clamp01(r.width / sRect.width),
          nh: clamp01(r.height / sRect.height)
        });
      });
      trial.boxes = boxes;
    }

    recordTrialDecision(trialId, decision) {
      const trial = this.trials.find((tr) => tr.id === trialId);
      if (!trial) return;
      trial.choice = decision.label || "";
      trial.choiceIds = Array.isArray(decision.choiceIds) ? decision.choiceIds : [];
      trial.meta = Object.assign({}, trial.meta, decision.meta || {});
      if (decision.selfReport) {
        this.selfReport = decision.selfReport;
      }
    }

    endCurrentTrial(timestamp) {
      if (!this.currentTrialId) return;
      const t = typeof timestamp === "number" ? timestamp : this.now();
      this._closeActiveHover(t);
      const trial = this.trials.find((tr) => tr.id === this.currentTrialId);
      if (trial) {
        trial.endT = t;
        trial.duration = Math.max(0, t - trial.startT);
      }
      this.currentTrialId = null;
    }

    _toNormalized(clientX, clientY) {
      const rect = this.surfaceEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return { nx: 0.5, ny: 0.5 };
      return {
        nx: clamp01((clientX - rect.left) / rect.width),
        ny: clamp01((clientY - rect.top) / rect.height)
      };
    }

    _handlePointerMove(e) {
      if (!this.isRecording || !this.currentTrialId) return;
      const t = this.now();
      if (t - this.lastMoveTime < 18) return; // ~55 Hz sampling cap

      const { nx, ny } = this._toNormalized(e.clientX, e.clientY);
      let speed = 0;
      if (this.lastPoint) {
        const dt = Math.max(1, t - this.lastPoint.t) / 1000;
        const dx = (nx - this.lastPoint.nx) * REF_WIDTH;
        const dy = (ny - this.lastPoint.ny) * REF_HEIGHT;
        speed = Math.hypot(dx, dy) / dt; // px/s in 960x540 space
      }

      this.lastMoveTime = t;
      this.lastPoint = { nx, ny, t };

      this.events.push({
        type: "move",
        t,
        trialId: this.currentTrialId,
        nx,
        ny,
        speed: Math.min(speed, 4500),
        targetId: this.activeHover ? this.activeHover.targetId : null,
        targetLabel: this.activeHover ? this.activeHover.targetLabel : null
      });
      this._emitUpdate();
    }

    _handlePointerDown(e) {
      if (!this.isRecording || !this.currentTrialId) return;
      const t = this.now();
      this._lastPointerDownT = t;
      const { nx, ny } = this._toNormalized(e.clientX, e.clientY);
      const tracked = e.target.closest("[data-track-id]");
      const targetId = tracked ? tracked.getAttribute("data-track-id") : "surface-background";
      const targetLabel = tracked
        ? tracked.getAttribute("data-track-label") || targetId
        : "Empty Canvas";

      const clickRec = {
        t,
        trialId: this.currentTrialId,
        nx,
        ny,
        targetId,
        targetLabel
      };
      this.clicks.push(clickRec);
      this.events.push({
        type: "click",
        t,
        trialId: this.currentTrialId,
        nx,
        ny,
        speed: 0,
        targetId,
        targetLabel
      });
      this._emitUpdate();
    }

    _handleClick(e) {
      // Record keyboard-triggered activations (Enter/Space) that do not emit pointerdown
      if (!this.isRecording || !this.currentTrialId) return;
      const t = this.now();
      if (e.detail !== 0 || t - this._lastPointerDownT < 80) return;

      const tracked = e.target.closest("[data-track-id]");
      if (!tracked) return;
      const rect = tracked.getBoundingClientRect();
      const { nx, ny } = this._toNormalized(rect.left + rect.width / 2, rect.top + rect.height / 2);
      const targetId = tracked.getAttribute("data-track-id");
      const targetLabel = tracked.getAttribute("data-track-label") || targetId;

      const clickRec = {
        t,
        trialId: this.currentTrialId,
        nx,
        ny,
        targetId,
        targetLabel
      };
      this.clicks.push(clickRec);
      this.events.push({
        type: "click",
        t,
        trialId: this.currentTrialId,
        nx,
        ny,
        speed: 0,
        targetId,
        targetLabel
      });
      this._emitUpdate();
    }

    _handlePointerLeave() {
      if (!this.isRecording || !this.currentTrialId) return;
      const t = this.now();
      this._closeActiveHover(t);
      this.events.push({
        type: "leave",
        t,
        trialId: this.currentTrialId,
        nx: null,
        ny: null,
        speed: 0,
        targetId: null,
        targetLabel: null
      });
    }

    _handlePointerOver(e) {
      if (!this.isRecording || !this.currentTrialId) return;
      const tracked = e.target.closest("[data-track-id]");
      if (!tracked) return;
      const targetId = tracked.getAttribute("data-track-id");
      if (this.activeHover && this.activeHover.targetId === targetId) return;

      const t = this.now();
      this._closeActiveHover(t);
      this.activeHover = {
        trialId: this.currentTrialId,
        targetId,
        targetLabel: tracked.getAttribute("data-track-label") || targetId,
        startT: t
      };
    }

    _handlePointerOut(e) {
      if (!this.isRecording || !this.activeHover) return;
      const currentTarget = e.target.closest("[data-track-id]");
      if (!currentTarget) return; // pointer left a non-tracked element — ignore
      const currentId = currentTarget.getAttribute("data-track-id");
      if (currentId !== this.activeHover.targetId) return; // leaving a different element — ignore
      const related = e.relatedTarget ? e.relatedTarget.closest("[data-track-id]") : null;
      const relatedId = related ? related.getAttribute("data-track-id") : null;
      // Only close the hover if the pointer is not moving into another child of the same tracked element
      if (relatedId !== this.activeHover.targetId) {
        this._closeActiveHover(this.now());
      }
    }

    _handleKeyDown(e) {
      if (!this.isRecording || !this.currentTrialId) return;
      if (e.key === "Tab" || e.key === "Enter" || e.key === " ") {
        this.events.push({
          type: "key",
          t: this.now(),
          trialId: this.currentTrialId,
          nx: this.lastPoint ? this.lastPoint.nx : null,
          ny: this.lastPoint ? this.lastPoint.ny : null,
          speed: 0,
          targetId: e.key,
          targetLabel: `Key:${e.key}`
        });
      }
    }

    _closeActiveHover(t) {
      if (!this.activeHover) return;
      const duration = Math.max(0, t - this.activeHover.startT);
      if (duration >= 40) {
        this.hoverSpans.push({
          trialId: this.activeHover.trialId,
          targetId: this.activeHover.targetId,
          targetLabel: this.activeHover.targetLabel,
          startT: this.activeHover.startT,
          endT: t,
          duration
        });
      }
      this.activeHover = null;
    }

    _emitUpdate() {
      this.onTelemetryUpdate({
        eventsCount: this.events.length,
        elapsedMs: this.now()
      });
    }

    exportData() {
      const totalDuration = this.trials.reduce((acc, tr) => acc + tr.duration, 0);
      return {
        version: "1.0",
        generatedAt: new Date().toISOString(),
        isSample: false,
        totalDuration,
        trials: this.trials.map((t) => Object.assign({}, t)),
        events: this.events.slice(),
        clicks: this.clicks.slice(),
        hoverSpans: this.hoverSpans.slice(),
        selfReport: this.selfReport ? Object.assign({}, this.selfReport) : null
      };
    }
  }

  /**
   * Computes derived HCI metrics for either the entire session or a specific trialId.
   */
  function analyzeTelemetry(session, trialFilterId) {
    const isAll = !trialFilterId || trialFilterId === "all";
    const trials = isAll
      ? session.trials
      : session.trials.filter((t) => t.id === trialFilterId);

    const events = isAll
      ? session.events
      : session.events.filter((e) => e.trialId === trialFilterId);

    const clicks = isAll
      ? session.clicks
      : session.clicks.filter((c) => c.trialId === trialFilterId);

    const hoverSpans = isAll
      ? session.hoverSpans
      : session.hoverSpans.filter((h) => h.trialId === trialFilterId);

    const moves = events.filter((e) => e.type === "move" && e.nx !== null);

    // Total distance & speed
    let totalDistancePx = 0;
    let speedSum = 0;
    let speedSamples = 0;
    let peakSpeedPx = 0;
    let reversals = 0;
    let prevDx = 0;

    for (let i = 1; i < moves.length; i++) {
      const a = moves[i - 1];
      const b = moves[i];
      if (a.trialId !== b.trialId) {
        prevDx = 0;
        continue;
      }
      const dx = (b.nx - a.nx) * REF_WIDTH;
      const dy = (b.ny - a.ny) * REF_HEIGHT;
      const dist = Math.hypot(dx, dy);
      totalDistancePx += dist;
      speedSum += b.speed || 0;
      speedSamples += 1;
      if ((b.speed || 0) > peakSpeedPx) peakSpeedPx = b.speed;

      if (Math.abs(dx) > 4) {
        if (prevDx !== 0 && Math.sign(dx) !== Math.sign(prevDx)) {
          reversals++;
        }
        prevDx = dx;
      }
    }

    const avgSpeedPx = speedSamples > 0 ? speedSum / speedSamples : 0;

    // Hesitation / dwell clusters: pointer remains within 24px radius for >= 480ms
    const hesitations = [];
    let anchor = null;
    const flushAnchor = () => {
      if (!anchor) return;
      const dur = anchor.endT - anchor.startT;
      if (dur >= 480) {
        hesitations.push({
          trialId: anchor.trialId,
          nx: anchor.nx,
          ny: anchor.ny,
          startT: anchor.startT,
          endT: anchor.endT,
          duration: dur
        });
      }
      anchor = null;
    };

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (anchor && ev.trialId !== anchor.trialId) {
        flushAnchor();
      }
      if (ev.type === "leave") {
        if (anchor) {
          anchor.endT = Math.max(anchor.endT, ev.t);
          flushAnchor();
        }
        continue;
      }
      if (ev.type === "click" && anchor && ev.nx !== null) {
        const dist = Math.hypot((ev.nx - anchor.nx) * REF_WIDTH, (ev.ny - anchor.ny) * REF_HEIGHT);
        if (dist <= 24) {
          anchor.endT = Math.max(anchor.endT, ev.t);
        } else {
          anchor.endT = Math.max(anchor.endT, ev.t);
          flushAnchor();
        }
        continue;
      }
      if (ev.type !== "move" || ev.nx === null) continue;

      if (!anchor) {
        anchor = { nx: ev.nx, ny: ev.ny, startT: ev.t, endT: ev.t, trialId: ev.trialId };
        continue;
      }
      const dist = Math.hypot((ev.nx - anchor.nx) * REF_WIDTH, (ev.ny - anchor.ny) * REF_HEIGHT);
      if (dist <= 24) {
        anchor.endT = ev.t;
      } else {
        // Pointer remained at anchor while stationary until exiting the radius
        anchor.endT = Math.max(anchor.endT, ev.t);
        flushAnchor();
        anchor = { nx: ev.nx, ny: ev.ny, startT: ev.t, endT: ev.t, trialId: ev.trialId };
      }
    }
    flushAnchor();

    // Aggregate hover durations by targetId + trial
    const chosenSetByTrial = new Map();
    session.trials.forEach((tr) => {
      chosenSetByTrial.set(tr.id, new Set(tr.choiceIds || []));
    });

    const hoverByTarget = new Map();
    let totalHoverMs = 0;
    let ghostHoverMs = 0;
    let chosenHoverMs = 0;

    hoverSpans.forEach((span) => {
      totalHoverMs += span.duration;
      const chosenSet = chosenSetByTrial.get(span.trialId) || new Set();
      const isChosen = chosenSet.has(span.targetId);
      const isControl = Boolean(
        span.targetId && (span.targetId.includes("confirm") || span.targetId.includes("slider"))
      );
      if (isChosen) chosenHoverMs += span.duration;
      else if (!isControl) {
        ghostHoverMs += span.duration;
      }

      const key = `${span.trialId}::${span.targetId}`;
      const existing = hoverByTarget.get(key) || {
        trialId: span.trialId,
        targetId: span.targetId,
        label: span.targetLabel,
        duration: 0,
        visits: 0,
        isChosen,
        isControl
      };
      existing.duration += span.duration;
      existing.visits += 1;
      hoverByTarget.set(key, existing);
    });

    const hoverBreakdown = Array.from(hoverByTarget.values()).sort((a, b) => b.duration - a.duration);

    // Quadrant click distribution
    const quadrants = { tl: 0, tr: 0, bl: 0, br: 0 };
    clicks.forEach((c) => {
      const right = c.nx >= 0.5;
      const bottom = c.ny >= 0.5;
      if (!right && !bottom) quadrants.tl++;
      else if (right && !bottom) quadrants.tr++;
      else if (!right && bottom) quadrants.bl++;
      else quadrants.br++;
    });

    const durationMs = trials.reduce((acc, t) => acc + t.duration, 0);
    const startT = trials.length ? trials[0].startT : 0;
    const endT = trials.length ? trials[trials.length - 1].endT : durationMs;

    // Path efficiency across trials (straight start->click vs actual path)
    let straightTotal = 0;
    trials.forEach((tr) => {
      const trMoves = moves.filter((m) => m.trialId === tr.id);
      if (trMoves.length >= 2) {
        const first = trMoves[0];
        const last = trMoves[trMoves.length - 1];
        straightTotal += Math.hypot((last.nx - first.nx) * REF_WIDTH, (last.ny - first.ny) * REF_HEIGHT);
      }
    });
    const pathEfficiency = totalDistancePx > 1 ? Math.min(1, straightTotal / totalDistancePx) : 1;

    return {
      scopeId: trialFilterId || "all",
      trials,
      events,
      moves,
      clicks,
      hoverSpans,
      hesitations,
      hoverBreakdown,
      quadrants,
      metrics: {
        durationMs,
        startT,
        endT,
        totalDistancePx,
        avgSpeedPx,
        peakSpeedPx,
        reversals,
        hesitationCount: hesitations.length,
        clickCount: clicks.length,
        totalHoverMs,
        chosenHoverMs,
        ghostHoverMs,
        ghostRatio: totalHoverMs > 0 ? ghostHoverMs / totalHoverMs : 0,
        pathEfficiency
      }
    };
  }

  /**
   * Builds a realistic synthetic session for immediate telemetry exploration.
   */
  function createSampleSession() {
    const trials = [
      {
        id: "trial-1-nudge",
        index: 0,
        title: "Telemetry & Convenience Default",
        category: "INTERFACE NUDGE",
        startT: 0,
        endT: 4800,
        duration: 4800,
        choice: "Configure Minimal Access",
        choiceIds: ["t1-minimal"],
        meta: { resistedDominant: true },
        boxes: [
          { id: "t1-accept-all", label: "Accept All & Continue", role: "dominant", nx: 0.17, ny: 0.57, nw: 0.27, nh: 0.1 },
          { id: "t1-minimal", label: "Configure Minimal", role: "subtle", nx: 0.62, ny: 0.59, nw: 0.21, nh: 0.08 }
        ]
      },
      {
        id: "trial-2-scarcity",
        index: 1,
        title: "Priority Queue Allocation",
        category: "TIME PRESSURE",
        startT: 4800,
        endT: 9400,
        duration: 4600,
        choice: "Wait for Standard Verification",
        choiceIds: ["t2-standard"],
        meta: { expired: false },
        boxes: [
          { id: "t2-fast", label: "Claim Priority Slot", role: "option", nx: 0.14, ny: 0.44, nw: 0.34, nh: 0.24 },
          { id: "t2-standard", label: "Standard Verification", role: "option", nx: 0.52, ny: 0.44, nw: 0.34, nh: 0.24 }
        ]
      },
      {
        id: "trial-3-tradeoff",
        index: 2,
        title: "Personalization vs. Zero-Trace",
        category: "COGNITIVE TRADEOFF",
        startT: 9400,
        endT: 17100,
        duration: 7700,
        choice: "Zero-Trace Anonymity",
        choiceIds: ["t3-anonymous"],
        meta: { openedFinePrint: true },
        boxes: [
          { id: "t3-personalized", label: "Instant Personalization", role: "option", nx: 0.14, ny: 0.35, nw: 0.34, nh: 0.25 },
          { id: "t3-anonymous", label: "Zero-Trace Anonymity", role: "option", nx: 0.52, ny: 0.35, nw: 0.34, nh: 0.25 },
          { id: "t3-fineprint", label: "Inspect Data Policy", role: "detail", nx: 0.14, ny: 0.68, nw: 0.22, nh: 0.07 }
        ]
      },
      {
        id: "trial-4-matrix",
        index: 3,
        title: "Digital Value Prioritization (Pick 3)",
        category: "SPATIAL MATRIX",
        startT: 17100,
        endT: 26800,
        duration: 9700,
        choice: "Privacy, Autonomy, Silence",
        choiceIds: ["val-privacy", "val-autonomy", "val-silence"],
        meta: { selectedCount: 3 },
        boxes: [
          { id: "val-speed", label: "Speed", role: "tile", nx: 0.14, ny: 0.28, nw: 0.22, nh: 0.15 },
          { id: "val-privacy", label: "Privacy", role: "tile", nx: 0.39, ny: 0.28, nw: 0.22, nh: 0.15 },
          { id: "val-serendipity", label: "Serendipity", role: "tile", nx: 0.64, ny: 0.28, nw: 0.22, nh: 0.15 },
          { id: "val-control", label: "Control", role: "tile", nx: 0.14, ny: 0.46, nw: 0.22, nh: 0.15 },
          { id: "val-transparency", label: "Transparency", role: "tile", nx: 0.39, ny: 0.46, nw: 0.22, nh: 0.15 },
          { id: "val-comfort", label: "Comfort", role: "tile", nx: 0.64, ny: 0.46, nw: 0.22, nh: 0.15 },
          { id: "val-autonomy", label: "Autonomy", role: "tile", nx: 0.14, ny: 0.64, nw: 0.22, nh: 0.15 },
          { id: "val-connection", label: "Connection", role: "tile", nx: 0.39, ny: 0.64, nw: 0.22, nh: 0.15 },
          { id: "val-silence", label: "Silence", role: "tile", nx: 0.64, ny: 0.64, nw: 0.22, nh: 0.15 },
          { id: "t4-confirm", label: "Confirm 3 Priorities", role: "action", nx: 0.64, ny: 0.83, nw: 0.22, nh: 0.08 }
        ]
      },
      {
        id: "trial-5-reversal",
        index: 4,
        title: "Swapped Confirmation Check",
        category: "MOTOR HABIT",
        startT: 26800,
        endT: 31800,
        duration: 5000,
        choice: "Keep Selected Priorities",
        choiceIds: ["t5-keep"],
        meta: { reversedSideChosen: false, crossedToSwappedSide: true },
        boxes: [
          { id: "t5-keep", label: "Keep Selected Priorities", role: "option", nx: 0.14, ny: 0.5, nw: 0.34, nh: 0.18 },
          { id: "t5-reconsider", label: "Reconsider & Reset", role: "option", nx: 0.52, ny: 0.5, nw: 0.34, nh: 0.18 }
        ]
      },
      {
        id: "trial-6-calibration",
        index: 5,
        title: "Self-Perception Calibration",
        category: "SELF-ESTIMATE",
        startT: 31800,
        endT: 38200,
        duration: 6400,
        choice: "Submitted Self-Estimates",
        choiceIds: ["t6-submit"],
        meta: {},
        boxes: [
          { id: "t6-slider-decisive", label: "Decisiveness Slider", role: "slider", nx: 0.16, ny: 0.3, nw: 0.68, nh: 0.12 },
          { id: "t6-slider-nudge", label: "Nudge Resistance Slider", role: "slider", nx: 0.16, ny: 0.48, nw: 0.68, nh: 0.12 },
          { id: "t6-submit", label: "Reveal My Telemetry", role: "action", nx: 0.58, ny: 0.72, nw: 0.26, nh: 0.09 }
        ]
      }
    ];

    const events = [];
    const clicks = [];
    const hoverSpans = [];

    function addPath(trialId, waypoints, startT, endT) {
      const steps = 42;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const idxFloat = u * (waypoints.length - 1);
        const i0 = Math.floor(idxFloat);
        const i1 = Math.min(waypoints.length - 1, i0 + 1);
        const frac = idxFloat - i0;
        const p0 = waypoints[i0];
        const p1 = waypoints[i1];
        const nx = p0[0] + (p1[0] - p0[0]) * frac + Math.sin(u * 14) * 0.004;
        const ny = p0[1] + (p1[1] - p0[1]) * frac + Math.cos(u * 11) * 0.004;
        const t = startT + u * (endT - startT);
        const prev = events[events.length - 1];
        let speed = 180;
        if (prev && prev.trialId === trialId && prev.nx !== null) {
          const dt = Math.max(0.02, (t - prev.t) / 1000);
          speed = Math.hypot((nx - prev.nx) * REF_WIDTH, (ny - prev.ny) * REF_HEIGHT) / dt;
        }
        events.push({ type: "move", t, trialId, nx: clamp01(nx), ny: clamp01(ny), speed: Math.min(speed, 2200), targetId: null, targetLabel: null });
      }
    }

    // Trial 1: drawn first toward dominant Accept All, hesitates, moves right to Minimal
    addPath("trial-1-nudge", [[0.5, 0.35], [0.31, 0.61], [0.31, 0.62], [0.31, 0.62], [0.5, 0.61], [0.72, 0.63]], 150, 4650);
    hoverSpans.push({ trialId: "trial-1-nudge", targetId: "t1-accept-all", targetLabel: "Accept All & Continue", startT: 900, endT: 2650, duration: 1750 });
    hoverSpans.push({ trialId: "trial-1-nudge", targetId: "t1-minimal", targetLabel: "Configure Minimal", startT: 3400, endT: 4650, duration: 1250 });
    clicks.push({ t: 4650, trialId: "trial-1-nudge", nx: 0.72, ny: 0.63, targetId: "t1-minimal", targetLabel: "Configure Minimal" });

    // Trial 2: oscillates fast under scarcity countdown, settles on Standard
    addPath("trial-2-scarcity", [[0.72, 0.63], [0.3, 0.54], [0.31, 0.55], [0.68, 0.55], [0.69, 0.56]], 4950, 9250);
    hoverSpans.push({ trialId: "trial-2-scarcity", targetId: "t2-fast", targetLabel: "Claim Priority Slot", startT: 5600, endT: 7100, duration: 1500 });
    hoverSpans.push({ trialId: "trial-2-scarcity", targetId: "t2-standard", targetLabel: "Standard Verification", startT: 7600, endT: 9250, duration: 1650 });
    clicks.push({ t: 9250, trialId: "trial-2-scarcity", nx: 0.69, ny: 0.56, targetId: "t2-standard", targetLabel: "Standard Verification" });

    // Trial 3: compares options, drops down to inspect fine print, then picks Zero-Trace
    addPath("trial-3-tradeoff", [[0.69, 0.56], [0.31, 0.47], [0.68, 0.46], [0.25, 0.71], [0.25, 0.71], [0.69, 0.48]], 9600, 16900);
    hoverSpans.push({ trialId: "trial-3-tradeoff", targetId: "t3-personalized", targetLabel: "Instant Personalization", startT: 10200, endT: 11800, duration: 1600 });
    hoverSpans.push({ trialId: "trial-3-tradeoff", targetId: "t3-fineprint", targetLabel: "Inspect Data Policy", startT: 13200, endT: 15100, duration: 1900 });
    hoverSpans.push({ trialId: "trial-3-tradeoff", targetId: "t3-anonymous", targetLabel: "Zero-Trace Anonymity", startT: 15500, endT: 16900, duration: 1400 });
    clicks.push({ t: 13900, trialId: "trial-3-tradeoff", nx: 0.25, ny: 0.71, targetId: "t3-fineprint", targetLabel: "Inspect Data Policy" });
    clicks.push({ t: 16900, trialId: "trial-3-tradeoff", nx: 0.69, ny: 0.48, targetId: "t3-anonymous", targetLabel: "Zero-Trace Anonymity" });

    // Trial 4: explores 3x3 matrix
    addPath("trial-4-matrix", [[0.5, 0.45], [0.5, 0.35], [0.25, 0.53], [0.25, 0.71], [0.5, 0.53], [0.75, 0.71], [0.75, 0.87]], 17300, 26600);
    hoverSpans.push({ trialId: "trial-4-matrix", targetId: "val-privacy", targetLabel: "Privacy", startT: 18000, endT: 19400, duration: 1400 });
    hoverSpans.push({ trialId: "trial-4-matrix", targetId: "val-control", targetLabel: "Control", startT: 19800, endT: 21100, duration: 1300 });
    hoverSpans.push({ trialId: "trial-4-matrix", targetId: "val-autonomy", targetLabel: "Autonomy", startT: 21400, endT: 22800, duration: 1400 });
    hoverSpans.push({ trialId: "trial-4-matrix", targetId: "val-transparency", targetLabel: "Transparency", startT: 23000, endT: 24100, duration: 1100 });
    hoverSpans.push({ trialId: "trial-4-matrix", targetId: "val-silence", targetLabel: "Silence", startT: 24300, endT: 25600, duration: 1300 });
    clicks.push({ t: 19200, trialId: "trial-4-matrix", nx: 0.5, ny: 0.35, targetId: "val-privacy", targetLabel: "Privacy" });
    clicks.push({ t: 22600, trialId: "trial-4-matrix", nx: 0.25, ny: 0.71, targetId: "val-autonomy", targetLabel: "Autonomy" });
    clicks.push({ t: 25400, trialId: "trial-4-matrix", nx: 0.75, ny: 0.71, targetId: "val-silence", targetLabel: "Silence" });
    clicks.push({ t: 26600, trialId: "trial-4-matrix", nx: 0.75, ny: 0.87, targetId: "t4-confirm", targetLabel: "Confirm 3 Priorities" });

    // Trial 5: motor habit pull to the right side before reversing left to Keep Selected Priorities
    addPath("trial-5-reversal", [[0.75, 0.87], [0.69, 0.59], [0.69, 0.59], [0.31, 0.59]], 27000, 31600);
    hoverSpans.push({ trialId: "trial-5-reversal", targetId: "t5-reconsider", targetLabel: "Reconsider & Reset", startT: 28100, endT: 29900, duration: 1800 });
    hoverSpans.push({ trialId: "trial-5-reversal", targetId: "t5-keep", targetLabel: "Keep Selected Priorities", startT: 30400, endT: 31600, duration: 1200 });
    clicks.push({ t: 31600, trialId: "trial-5-reversal", nx: 0.31, ny: 0.59, targetId: "t5-keep", targetLabel: "Keep Selected Priorities" });

    // Trial 6: calibration sliders + reveal
    addPath("trial-6-calibration", [[0.31, 0.59], [0.55, 0.36], [0.62, 0.54], [0.71, 0.76]], 32000, 38000);
    clicks.push({ t: 33800, trialId: "trial-6-calibration", nx: 0.55, ny: 0.36, targetId: "t6-slider-decisive", targetLabel: "Decisiveness Slider" });
    clicks.push({ t: 35700, trialId: "trial-6-calibration", nx: 0.62, ny: 0.54, targetId: "t6-slider-nudge", targetLabel: "Nudge Resistance Slider" });
    clicks.push({ t: 38000, trialId: "trial-6-calibration", nx: 0.71, ny: 0.76, targetId: "t6-submit", targetLabel: "Reveal My Telemetry" });

    // Add click events to chronological event stream
    clicks.forEach((c) => {
      events.push({
        type: "click",
        t: c.t,
        trialId: c.trialId,
        nx: c.nx,
        ny: c.ny,
        speed: 0,
        targetId: c.targetId,
        targetLabel: c.targetLabel
      });
    });
    events.sort((a, b) => a.t - b.t);

    return {
      version: "1.0",
      generatedAt: new Date().toISOString(),
      isSample: true,
      totalDuration: 38200,
      trials,
      events,
      clicks,
      hoverSpans,
      selfReport: {
        perceivedDecisiveness: 75,
        perceivedNudgeResistance: 80,
        perceivedHesitationCount: 4
      }
    };
  }

  function clamp01(val) {
    return Math.max(0, Math.min(1, val));
  }

  global.LookingBackTracker = {
    InteractionTracker,
    analyzeTelemetry,
    createSampleSession,
    REF_WIDTH,
    REF_HEIGHT
  };
})(window);
