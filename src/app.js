(function (global) {
  "use strict";

  const { InteractionTracker, analyzeTelemetry, createSampleSession } = global.LookingBackTracker;
  const { createTrials } = global.LookingBackTrials;
  const {
    renderHeatmapCanvas,
    renderTimelineSVG,
    renderHoverBreakdown,
    renderClickDistribution
  } = global.LookingBackViz;
  const {
    generateInsights,
    renderCalibrationComparison,
    renderReflectionPrompts,
    buildMarkdownReport
  } = global.LookingBackReflection;

  const state = {
    phase: "intro",
    trials: createTrials(),
    currentTrialIdx: 0,
    cleanupCurrentTrial: null,
    sessionData: null,
    activeFilterId: "all",
    replayTimeMs: 0,
    isPlaying: false,
    rafId: null,
    lastFrameTs: 0,
    trialMetaMemory: {}
  };

  // DOM References
  const stageIntro = document.getElementById("stage-intro");
  const stageActivity = document.getElementById("stage-activity");
  const stageReflection = document.getElementById("stage-reflection");
  const trackingIndicator = document.getElementById("tracking-indicator");
  const headerTelemetry = document.getElementById("header-telemetry");
  const hudPhase = document.getElementById("hud-phase");
  const hudEvents = document.getElementById("hud-events");
  const hudTime = document.getElementById("hud-time");
  const trialSurface = document.getElementById("trial-surface");
  const trialContent = document.getElementById("trial-content");
  const trialCounter = document.getElementById("trial-counter");
  const trialCategory = document.getElementById("trial-category");
  const trialProgressFill = document.getElementById("trial-progress-fill");

  const heatmapCanvas = document.getElementById("heatmap-canvas");
  const timelineSvg = document.getElementById("timeline-svg");
  const clickDistSvg = document.getElementById("click-dist-svg");
  const scrubber = document.getElementById("timeline-scrubber");
  const replayTimeReadout = document.getElementById("replay-time-readout");
  const btnReplayToggle = document.getElementById("btn-replay-toggle");
  const replaySpeed = document.getElementById("replay-speed");

  const tracker = new InteractionTracker(trialSurface, ({ eventsCount, elapsedMs }) => {
    hudEvents.textContent = String(eventsCount);
    hudTime.textContent = (elapsedMs / 1000).toFixed(1).padStart(4, "0") + "s";
  });

  function switchPhase(phase) {
    state.phase = phase;
    stageIntro.hidden = phase !== "intro";
    stageActivity.hidden = phase !== "activity";
    stageReflection.hidden = phase !== "reflection";

    trackingIndicator.classList.remove("is-recording", "is-complete");
    if (phase === "intro") {
      hudPhase.textContent = "BRIEFING";
    } else if (phase === "activity") {
      hudPhase.textContent = "RECORDING";
      trackingIndicator.classList.add("is-recording");
    } else {
      hudPhase.textContent = "REFLECTION";
      trackingIndicator.classList.add("is-complete");
    }
  }

  function startLiveActivity() {
    stopReplay();
    state.currentTrialIdx = 0;
    state.trialMetaMemory = {};
    state.sessionData = null;

    switchPhase("activity");
    tracker.startSession();
    runTrial(0);
  }

  function runTrial(index) {
    if (typeof state.cleanupCurrentTrial === "function") {
      state.cleanupCurrentTrial();
      state.cleanupCurrentTrial = null;
    }

    if (index >= state.trials.length) {
      tracker.stopSession();
      state.sessionData = tracker.exportData();
      enterReflection();
      return;
    }

    state.currentTrialIdx = index;
    const trial = state.trials[index];

    trialCounter.textContent = `TRIAL 0${index + 1} / 0${state.trials.length}`;
    trialCategory.textContent = trial.category;
    trialProgressFill.style.width = `${((index + 1) / state.trials.length) * 100}%`;

    tracker.beginTrial({
      id: trial.id,
      index,
      title: trial.title,
      category: trial.category
    });

    const cleanup = trial.render(
      trialContent,
      tracker,
      (decision) => {
        if (trial.id === "trial-4-matrix") {
          state.trialMetaMemory.lastValuesLabel = decision.label;
        }
        tracker.recordTrialDecision(trial.id, decision);
        runTrial(index + 1);
      },
      state.trialMetaMemory
    );
    state.cleanupCurrentTrial = typeof cleanup === "function" ? cleanup : null;

    // Capture exact UI element bounding boxes after two frames so CSS layout has fully settled
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        tracker.snapshotLayout(trial.id);
      });
    });
  }

  function enterReflection() {
    switchPhase("reflection");
    state.activeFilterId = "all";
    hudEvents.textContent = String(state.sessionData.events.length);
    hudTime.textContent = (state.sessionData.totalDuration / 1000).toFixed(1).padStart(4, "0") + "s";

    renderReflectionStaticPanels();
    setFilterScope("all");
  }

  function renderReflectionStaticPanels() {
    const fullAnalysis = analyzeTelemetry(state.sessionData, "all");
    const m = fullAnalysis.metrics;

    // KPI Strip
    const kpiStrip = document.getElementById("kpi-strip");
    kpiStrip.innerHTML = `
      <div class="kpi-card">
        <span class="mono-label">ACTIVE DURATION</span>
        <div class="kpi-value">${(m.durationMs / 1000).toFixed(1)}s</div>
        <div class="kpi-sub">Across ${state.sessionData.trials.length} trials</div>
      </div>
      <div class="kpi-card">
        <span class="mono-label">CURSOR TRAVEL</span>
        <div class="kpi-value">${Math.round(m.totalDistancePx)}px</div>
        <div class="kpi-sub">Avg ${Math.round(m.avgSpeedPx)} px/s</div>
      </div>
      <div class="kpi-card">
        <span class="mono-label">HESITATIONS</span>
        <div class="kpi-value">${m.hesitationCount}</div>
        <div class="kpi-sub">${m.reversals} direction reversals</div>
      </div>
      <div class="kpi-card">
        <span class="mono-label">GHOST ATTENTION</span>
        <div class="kpi-value">${Math.round(m.ghostRatio * 100)}%</div>
        <div class="kpi-sub">${(m.ghostHoverMs / 1000).toFixed(1)}s on unchosen UI</div>
      </div>
      <div class="kpi-card">
        <span class="mono-label">PATH DIRECTNESS</span>
        <div class="kpi-value">${Math.round(m.pathEfficiency * 100)}%</div>
        <div class="kpi-sub">${m.clickCount} recorded clicks</div>
      </div>
    `;

    // Trial Filter Tabs
    const tabsEl = document.getElementById("reflection-trial-tabs");
    const trialTabs = state.sessionData.trials
      .map(
        (tr) =>
          `<button type="button" class="trial-tab" data-filter="${tr.id}">T${tr.index + 1}: ${tr.category}</button>`
      )
      .join("");
    tabsEl.innerHTML = `<button type="button" class="trial-tab is-active" data-filter="all">ALL TRIALS (COMPOSITE)</button>${trialTabs}`;

    tabsEl.querySelectorAll(".trial-tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        setFilterScope(btn.getAttribute("data-filter"));
      });
    });

    // Calibration, Insights, Reflection Prompts
    renderCalibrationComparison(document.getElementById("calibration-panel"), state.sessionData, fullAnalysis);
    const insights = generateInsights(state.sessionData, fullAnalysis);
    document.getElementById("insights-grid").innerHTML = insights
      .map(
        (ins) => `
        <div class="insight-card ${ins.tone}">
          <h4>${ins.title}</h4>
          <p>${ins.body}</p>
        </div>
      `
      )
      .join("");
    renderReflectionPrompts(document.getElementById("reflection-prompts"), state.sessionData, fullAnalysis);
  }

  function setFilterScope(filterId) {
    stopReplay();
    state.activeFilterId = filterId;

    document.querySelectorAll("#reflection-trial-tabs .trial-tab").forEach((btn) => {
      btn.classList.toggle("is-active", btn.getAttribute("data-filter") === filterId);
    });

    const analysis = analyzeTelemetry(state.sessionData, filterId);
    state.replayTimeMs = analysis.metrics.endT;
    scrubber.value = "1000";

    const scopeLabel = document.getElementById("timeline-scope-label");
    if (filterId === "all") {
      scopeLabel.textContent = "FULL SESSION";
      document.getElementById("heatmap-subtitle").textContent =
        "Composite thermal density and trajectories across all six decision trials.";
    } else {
      const tr = analysis.trials[0];
      scopeLabel.textContent = tr ? `TRIAL 0${tr.index + 1} · ${tr.choice}` : filterId;
      document.getElementById("heatmap-subtitle").textContent = tr
        ? `Recorded layout wireframes & movement for "${tr.title}" — Choice: ${tr.choice}`
        : "";
    }

    renderHoverBreakdown(document.getElementById("hover-breakdown"), analysis);
    renderClickDistribution(clickDistSvg, analysis);
    redrawVisualLayers(analysis);
  }

  function getLayerOptions(upToTimeMs) {
    return {
      showHeatmap: document.getElementById("layer-heatmap").checked,
      showPath: document.getElementById("layer-path").checked,
      showDwells: document.getElementById("layer-dwells").checked,
      showClicks: document.getElementById("layer-clicks").checked,
      showWireframes: document.getElementById("layer-wireframes").checked,
      upToTimeMs
    };
  }

  function redrawVisualLayers(cachedAnalysis) {
    if (!state.sessionData) return;
    const analysis = cachedAnalysis || analyzeTelemetry(state.sessionData, state.activeFilterId);
    const startT = analysis.metrics.startT;
    const endT = Math.max(startT + 100, analysis.metrics.endT);
    const currentOffset = Math.max(0, state.replayTimeMs - startT);
    const totalOffset = Math.max(0, endT - startT);

    replayTimeReadout.textContent = `${(currentOffset / 1000).toFixed(1)}s / ${(totalOffset / 1000).toFixed(1)}s`;

    renderHeatmapCanvas(heatmapCanvas, analysis, getLayerOptions(state.replayTimeMs));
    renderTimelineSVG(timelineSvg, analysis, state.replayTimeMs, (frac) => {
      stopReplay();
      state.replayTimeMs = startT + frac * (endT - startT);
      scrubber.value = String(Math.round(frac * 1000));
      redrawVisualLayers(analysis);
    });
  }

  function startReplay() {
    if (!state.sessionData) return;
    const analysis = analyzeTelemetry(state.sessionData, state.activeFilterId);
    const startT = analysis.metrics.startT;
    const endT = Math.max(startT + 100, analysis.metrics.endT);

    if (state.replayTimeMs >= endT - 20) {
      state.replayTimeMs = startT;
    }

    state.isPlaying = true;
    btnReplayToggle.textContent = "Pause";
    state.lastFrameTs = performance.now();

    const step = (now) => {
      if (!state.isPlaying) return;
      const dt = now - state.lastFrameTs;
      state.lastFrameTs = now;
      const speed = Number(replaySpeed.value) || 1;
      state.replayTimeMs = Math.min(endT, state.replayTimeMs + dt * speed);

      const frac = (state.replayTimeMs - startT) / (endT - startT);
      scrubber.value = String(Math.round(frac * 1000));
      redrawVisualLayers(analysis);

      if (state.replayTimeMs >= endT) {
        stopReplay();
      } else {
        state.rafId = requestAnimationFrame(step);
      }
    };
    state.rafId = requestAnimationFrame(step);
  }

  function stopReplay() {
    state.isPlaying = false;
    btnReplayToggle.textContent = "Play Replay";
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Event Bindings
  document.getElementById("btn-start-experiment").addEventListener("click", startLiveActivity);

  document.getElementById("btn-load-sample").addEventListener("click", () => {
    stopReplay();
    state.sessionData = createSampleSession();
    enterReflection();
  });

  document.getElementById("btn-restart").addEventListener("click", () => {
    stopReplay();
    tracker.reset();
    // Also recreate the trial objects so internal closed-over state (timers, sets) is fresh
    state.trials = createTrials();
    state.currentTrialIdx = 0;
    state.trialMetaMemory = {};
    state.sessionData = null;
    state.activeFilterId = "all";
    state.replayTimeMs = 0;
    hudEvents.textContent = "0";
    hudTime.textContent = "00.0s";
    switchPhase("intro");
  });

  document.getElementById("toggle-hud-visibility").addEventListener("click", (e) => {
    const dimmed = headerTelemetry.classList.toggle("is-dimmed");
    e.target.textContent = dimmed ? "SHOW HUD" : "HIDE HUD";
  });

  ["layer-heatmap", "layer-path", "layer-dwells", "layer-clicks", "layer-wireframes"].forEach((id) => {
    document.getElementById(id).addEventListener("change", () => redrawVisualLayers());
  });

  btnReplayToggle.addEventListener("click", () => {
    if (state.isPlaying) stopReplay();
    else startReplay();
  });

  document.getElementById("btn-replay-reset").addEventListener("click", () => {
    if (!state.sessionData) return; // guard: nothing to reset before a session exists
    stopReplay();
    const analysis = analyzeTelemetry(state.sessionData, state.activeFilterId);
    state.replayTimeMs = analysis.metrics.startT;
    scrubber.value = "0";
    redrawVisualLayers(analysis);
  });

  scrubber.addEventListener("input", () => {
    if (!state.sessionData) return;
    stopReplay();
    const analysis = analyzeTelemetry(state.sessionData, state.activeFilterId);
    const startT = analysis.metrics.startT;
    const endT = Math.max(startT + 100, analysis.metrics.endT);
    const frac = Number(scrubber.value) / 1000;
    state.replayTimeMs = startT + frac * (endT - startT);
    redrawVisualLayers(analysis);
  });

  document.getElementById("btn-export-json").addEventListener("click", () => {
    if (!state.sessionData) return;
    downloadFile(
      "looking-back-telemetry.json",
      JSON.stringify(state.sessionData, null, 2),
      "application/json"
    );
  });

  document.getElementById("btn-export-md").addEventListener("click", () => {
    if (!state.sessionData) return;
    const fullAnalysis = analyzeTelemetry(state.sessionData, "all");
    const notes = document.getElementById("reflection-notes").value;
    const md = buildMarkdownReport(state.sessionData, fullAnalysis, notes);
    downloadFile("looking-back-reflection.md", md, "text/markdown");
  });

  window.addEventListener("resize", () => {
    if (state.phase === "activity" && state.trials[state.currentTrialIdx]) {
      tracker.snapshotLayout(state.trials[state.currentTrialIdx].id);
    } else if (state.phase === "reflection") {
      redrawVisualLayers();
    }
  });
})(window);
