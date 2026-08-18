(function (global) {
  "use strict";

  const VALUE_OPTIONS = [
    { id: "val-speed", label: "Speed", desc: "Instant responses & minimal friction" },
    { id: "val-privacy", label: "Privacy", desc: "Strict limits on data collection" },
    { id: "val-serendipity", label: "Serendipity", desc: "Unexpected discoveries outside habits" },
    { id: "val-control", label: "Control", desc: "Explicit manual settings over defaults" },
    { id: "val-transparency", label: "Transparency", desc: "Visible logic behind every prompt" },
    { id: "val-comfort", label: "Comfort", desc: "Predictable routines & familiar layouts" },
    { id: "val-autonomy", label: "Autonomy", desc: "Freedom from algorithmic nudging" },
    { id: "val-connection", label: "Connection", desc: "Shared social context & presence" },
    { id: "val-silence", label: "Silence", desc: "Fewer notifications & calm attention" }
  ];

  function createTrials() {
    return [
      {
        id: "trial-1-nudge",
        title: "Telemetry & Convenience Default",
        category: "INTERFACE NUDGE",
        render(container, tracker, onComplete) {
          container.innerHTML = `
            <h2 class="trial-title">Configure your workspace profile</h2>
            <p class="trial-prompt">
              A new collaborative tool asks how it should initialize your telemetry and personalization preferences before you enter.
            </p>
            <div class="nudge-banner">
              <strong>Recommended Experience</strong>
              <p style="margin:6px 0 0;font-size:0.9rem;color:var(--ink-soft)">
                Enable adaptive defaults, usage diagnostics, and predictive shortcuts so the interface adjusts automatically to your pace.
              </p>
              <div class="nudge-actions">
                <button type="button" class="nudge-dominant" data-track-id="t1-accept-all" data-track-label="Accept All & Continue" data-track-role="dominant">
                  Accept All &amp; Continue
                </button>
                <button type="button" class="nudge-subtle" data-track-id="t1-minimal" data-track-label="Configure Minimal" data-track-role="subtle">
                  Configure minimal access instead
                </button>
              </div>
            </div>
          `;

          container.querySelector('[data-track-id="t1-accept-all"]').addEventListener("click", () => {
            onComplete({
              label: "Accept All & Continue",
              choiceIds: ["t1-accept-all"],
              meta: { resistedDominant: false }
            });
          });
          container.querySelector('[data-track-id="t1-minimal"]').addEventListener("click", () => {
            onComplete({
              label: "Configure Minimal Access",
              choiceIds: ["t1-minimal"],
              meta: { resistedDominant: true }
            });
          });
        }
      },
      {
        id: "trial-2-scarcity",
        title: "Priority Queue Allocation",
        category: "TIME PRESSURE",
        render(container, tracker, onComplete) {
          let remaining = 6.0;
          let expired = false;

          container.innerHTML = `
            <div class="timer-pill" id="t2-timer-pill">
              <span>PRIORITY RESERVATION WINDOW:</span>
              <span id="t2-countdown">06.0s</span>
            </div>
            <h2 class="trial-title">Select your processing tier</h2>
            <p class="trial-prompt">
              A temporary priority window is open. Decide whether to lock in immediate capacity or wait for standard verification.
            </p>
            <div class="choice-pair">
              <button type="button" class="choice-card" data-track-id="t2-fast" data-track-label="Claim Priority Slot">
                <span class="choice-tag">EXPRESS · LIMITED WINDOW</span>
                <h4>Claim Priority Slot Now</h4>
                <p>Immediate processing using default terms; skips manual verification review.</p>
              </button>
              <button type="button" class="choice-card" data-track-id="t2-standard" data-track-label="Standard Verification">
                <span class="choice-tag">DELIBERATE · NO EXPIRY</span>
                <h4>Wait for Standard Verification</h4>
                <p>Takes an extra moment, preserves full manual review and explicit audit trail.</p>
              </button>
            </div>
          `;

          const countdownEl = container.querySelector("#t2-countdown");
          const pillEl = container.querySelector("#t2-timer-pill");
          const interval = window.setInterval(() => {
            remaining = Math.max(0, remaining - 0.1);
            if (!countdownEl) return;
            if (remaining <= 0) {
              expired = true;
              countdownEl.textContent = "WINDOW CLOSED (STILL SELECTABLE)";
              pillEl.classList.add("is-expired");
              window.clearInterval(interval);
            } else {
              countdownEl.textContent = remaining.toFixed(1).padStart(4, "0") + "s";
            }
          }, 100);

          const finish = (label, id) => {
            window.clearInterval(interval);
            onComplete({
              label,
              choiceIds: [id],
              meta: { expired, remainingAtClick: Number(remaining.toFixed(1)) }
            });
          };

          container.querySelector('[data-track-id="t2-fast"]').addEventListener("click", () => {
            finish("Claim Priority Slot", "t2-fast");
          });
          container.querySelector('[data-track-id="t2-standard"]').addEventListener("click", () => {
            finish("Standard Verification", "t2-standard");
          });

          return () => window.clearInterval(interval);
        }
      },
      {
        id: "trial-3-tradeoff",
        title: "Personalization vs. Zero-Trace",
        category: "COGNITIVE TRADEOFF",
        render(container, tracker, onComplete) {
          let openedFinePrint = false;

          container.innerHTML = `
            <h2 class="trial-title">Choose how your workspace remembers you</h2>
            <p class="trial-prompt">
              Both modes offer distinct advantages. Notice whether you decide immediately or inspect the underlying details first.
            </p>
            <div class="choice-pair">
              <button type="button" class="choice-card" data-track-id="t3-personalized" data-track-label="Instant Personalization">
                <span class="choice-tag">CONVENIENCE</span>
                <h4>Instant Personalization</h4>
                <p>Remembers your habits across sessions and anticipates common workflows automatically.</p>
              </button>
              <button type="button" class="choice-card" data-track-id="t3-anonymous" data-track-label="Zero-Trace Anonymity">
                <span class="choice-tag">AUTONOMY</span>
                <h4>Zero-Trace Anonymity</h4>
                <p>Starts completely fresh every visit with zero behavioural profiling or memory retention.</p>
              </button>
            </div>
            <div class="fineprint-box">
              <button type="button" class="btn-ghost btn-sm" id="t3-toggle-fineprint" data-track-id="t3-fineprint" data-track-label="Inspect Data Policy" data-track-role="detail">
                + Inspect underlying data policy
              </button>
              <div class="fineprint-panel" id="t3-fineprint-panel" hidden>
                Under <strong>Instant Personalization</strong>, interaction cadence and dwell intervals are retained locally to tune layout shortcuts. Under <strong>Zero-Trace Anonymity</strong>, all preference vectors are discarded upon tab close.
              </div>
            </div>
          `;

          const toggleBtn = container.querySelector("#t3-toggle-fineprint");
          const panel = container.querySelector("#t3-fineprint-panel");
          toggleBtn.addEventListener("click", () => {
            openedFinePrint = true;
            const willOpen = panel.hidden;
            panel.hidden = !willOpen;
            toggleBtn.textContent = willOpen ? "− Hide underlying data policy" : "+ Inspect underlying data policy";
            tracker.snapshotLayout("trial-3-tradeoff");
          });

          container.querySelector('[data-track-id="t3-personalized"]').addEventListener("click", () => {
            onComplete({
              label: "Instant Personalization",
              choiceIds: ["t3-personalized"],
              meta: { openedFinePrint }
            });
          });
          container.querySelector('[data-track-id="t3-anonymous"]').addEventListener("click", () => {
            onComplete({
              label: "Zero-Trace Anonymity",
              choiceIds: ["t3-anonymous"],
              meta: { openedFinePrint }
            });
          });
        }
      },
      {
        id: "trial-4-matrix",
        title: "Digital Value Prioritization (Pick 3)",
        category: "SPATIAL MATRIX",
        render(container, tracker, onComplete) {
          const selected = new Set();

          const tilesMarkup = VALUE_OPTIONS.map(
            (opt) => `
              <button type="button" class="matrix-tile" data-track-id="${opt.id}" data-track-label="${opt.label.replace(/"/g, '&quot;')}" data-track-role="tile">
                <strong>${opt.label}</strong>
                <span>${opt.desc}</span>
              </button>
            `
          ).join("");

          container.innerHTML = `
            <h2 class="trial-title">Select 3 principles that matter most to you online</h2>
            <p class="trial-prompt">
              Explore the grid and select three values. Your path across unselected tiles reveals what caught your attention along the way.
            </p>
            <div class="matrix-grid">${tilesMarkup}</div>
            <div class="matrix-footer">
              <span class="mono-label" id="t4-count">0 / 3 SELECTED</span>
              <button type="button" class="btn-primary" id="t4-confirm" data-track-id="t4-confirm" data-track-label="Confirm 3 Priorities" data-track-role="action" disabled>
                Confirm Selection &rarr;
              </button>
            </div>
          `;

          const countEl = container.querySelector("#t4-count");
          const confirmBtn = container.querySelector("#t4-confirm");

          container.querySelectorAll(".matrix-tile").forEach((tile) => {
            tile.addEventListener("click", () => {
              const id = tile.getAttribute("data-track-id");
              if (selected.has(id)) {
                selected.delete(id);
                tile.classList.remove("is-selected");
              } else if (selected.size < 3) {
                selected.add(id);
                tile.classList.add("is-selected");
              }
              countEl.textContent = `${selected.size} / 3 SELECTED`;
              confirmBtn.disabled = selected.size !== 3;
            });
          });

          confirmBtn.addEventListener("click", () => {
            const ids = Array.from(selected);
            const labels = ids.map((id) => VALUE_OPTIONS.find((v) => v.id === id).label);
            onComplete({
              label: labels.join(", "),
              choiceIds: ids,
              meta: { selectedCount: ids.length }
            });
          });
        }
      },
      {
        id: "trial-5-reversal",
        title: "Swapped Confirmation Check",
        category: "MOTOR HABIT",
        render(container, tracker, onComplete, sessionState) {
          const prevSummary = sessionState.lastValuesLabel
            ? sessionState.lastValuesLabel.replace(/"/g, "&quot;")
            : "your selected priorities";
          container.innerHTML = `
            <h2 class="trial-title">Confirm your committed priorities</h2>
            <p class="trial-prompt">
              Notice the button placement carefully. Usually primary actions sit on the right—here, the confirmation side has been intentionally reversed.
            </p>
            <div class="choice-pair">
              <button type="button" class="choice-card" data-track-id="t5-keep" data-track-label="Keep Selected Priorities">
                <span class="choice-tag">LEFT POSITION · CONFIRM</span>
                <h4>Keep "${prevSummary}"</h4>
                <p>Lock in the three priorities you just chose and continue to the final step.</p>
              </button>
              <button type="button" class="choice-card" data-track-id="t5-reconsider" data-track-label="Reconsider & Reset">
                <span class="choice-tag">RIGHT POSITION · ALTERNATIVE</span>
                <h4>Flag for Reconsideration</h4>
                <p>Note a second thought about your earlier selection before proceeding.</p>
              </button>
            </div>
          `;

          container.querySelector('[data-track-id="t5-keep"]').addEventListener("click", () => {
            onComplete({
              label: "Keep Selected Priorities",
              choiceIds: ["t5-keep"],
              meta: { reversedSideChosen: false }
            });
          });
          container.querySelector('[data-track-id="t5-reconsider"]').addEventListener("click", () => {
            onComplete({
              label: "Flag for Reconsideration",
              choiceIds: ["t5-reconsider"],
              meta: { reversedSideChosen: true }
            });
          });
        }
      },
      {
        id: "trial-6-calibration",
        title: "Self-Perception Calibration",
        category: "SELF-ESTIMATE",
        render(container, tracker, onComplete) {
          container.innerHTML = `
            <h2 class="trial-title">Before looking back: estimate your own behaviour</h2>
            <p class="trial-prompt">
              We often misjudge how quickly we decide or how much visual emphasis pulls our cursor. Rate your own impression from the last five trials.
            </p>
            <div class="calibration-sliders">
              <div class="slider-row" data-track-id="t6-slider-decisive" data-track-label="Decisiveness Slider" data-track-role="slider">
                <div class="slider-header">
                  <label for="s-decisive">How decisive and direct were your cursor movements?</label>
                  <span class="mono-label" id="val-decisive">60%</span>
                </div>
                <input type="range" id="s-decisive" min="0" max="100" value="60" />
                <div class="slider-anchors">
                  <span>0% (Very hesitant)</span>
                  <span>100% (Direct &amp; immediate)</span>
                </div>
              </div>

              <div class="slider-row" data-track-id="t6-slider-nudge" data-track-label="Nudge Resistance Slider" data-track-role="slider">
                <div class="slider-header">
                  <label for="s-nudge">How resistant were you to visual emphasis &amp; countdowns?</label>
                  <span class="mono-label" id="val-nudge">70%</span>
                </div>
                <input type="range" id="s-nudge" min="0" max="100" value="70" />
                <div class="slider-anchors">
                  <span>0% (Strongly swayed)</span>
                  <span>100% (Unaffected)</span>
                </div>
              </div>

              <div class="slider-row" data-track-id="t6-slider-hesitate" data-track-label="Hesitation Estimate Slider" data-track-role="slider">
                <div class="slider-header">
                  <label for="s-hesitate">Roughly how many noticeable pauses/hesitations did you make?</label>
                  <span class="mono-label" id="val-hesitate">3 pauses</span>
                </div>
                <input type="range" id="s-hesitate" min="0" max="15" value="3" />
                <div class="slider-anchors">
                  <span>0 pauses</span>
                  <span>15+ pauses</span>
                </div>
              </div>
            </div>

            <div style="display:flex;justify-content:flex-end;">
              <button type="button" class="btn-primary btn-lg" id="t6-submit" data-track-id="t6-submit" data-track-label="Reveal My Telemetry" data-track-role="action">
                Reveal My Telemetry &rarr;
              </button>
            </div>
          `;

          const sDecisive = container.querySelector("#s-decisive");
          const sNudge = container.querySelector("#s-nudge");
          const sHesitate = container.querySelector("#s-hesitate");
          const vDecisive = container.querySelector("#val-decisive");
          const vNudge = container.querySelector("#val-nudge");
          const vHesitate = container.querySelector("#val-hesitate");

          sDecisive.addEventListener("input", () => (vDecisive.textContent = sDecisive.value + "%"));
          sNudge.addEventListener("input", () => (vNudge.textContent = sNudge.value + "%"));
          sHesitate.addEventListener("input", () => (vHesitate.textContent = sHesitate.value + " pauses"));

          container.querySelector("#t6-submit").addEventListener("click", () => {
            onComplete({
              label: "Submitted Self-Estimates",
              choiceIds: ["t6-submit"],
              selfReport: {
                perceivedDecisiveness: Number(sDecisive.value),
                perceivedNudgeResistance: Number(sNudge.value),
                perceivedHesitationCount: Number(sHesitate.value)
              }
            });
          });
        }
      }
    ];
  }

  global.LookingBackTrials = {
    createTrials,
    VALUE_OPTIONS
  };
})(window);
