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

})(window);
