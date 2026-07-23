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

  }
})(window);
