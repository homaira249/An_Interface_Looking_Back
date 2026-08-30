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

})(window);
