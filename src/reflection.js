(function (global) {
  "use strict";

  function generateInsights(session, fullAnalysis) {
    const insights = [];
    const m = fullAnalysis.metrics;

    // 1. Ghost Attention (hovering unchosen options)
    const ghostPct = Math.round(m.ghostRatio * 100);
    if (m.ghostHoverMs > 400) {
      insights.push({
        tone: "is-amber",
        title: `Ghost Attention: ${ghostPct}% on Unchosen Options`,
        body: `You spent ${(m.ghostHoverMs / 1000).toFixed(1)}s hovering over options you ultimately did not select. Choices rarely happen in isolation—rejected paths still leave measurable traces.`
      });
    } else {
      insights.push({
        tone: "is-mint",
        title: "Decisive Pointer Commitment",
        body: `Only ${ghostPct}% of your hover time went to unselected targets, showing rapid visual filtering before moving your cursor.`
      });
    }

    // 2. Nudge & Scarcity Response
    const t1 = session.trials.find((t) => t.id === "trial-1-nudge");
    const t2 = session.trials.find((t) => t.id === "trial-2-scarcity");
    if (t1 && t1.meta) {
      const t1HoverDominant = session.hoverSpans
        .filter((h) => h.trialId === "trial-1-nudge" && h.targetId === "t1-accept-all")
        .reduce((a, b) => a + b.duration, 0);
      if (t1.meta.resistedDominant && t1HoverDominant > 400) {
        insights.push({
          tone: "",
          title: "Visual Hierarchy Pull Detected",
          body: `In Trial 01, you resisted the primary "Accept All" button, yet your cursor still lingered on it for ${(t1HoverDominant / 1000).toFixed(1)}s before shifting to the subtle alternative.`
        });
      } else if (!t1.meta.resistedDominant) {
        insights.push({
          tone: "is-amber",
          title: "Default Nudge Accepted",
          body: `You selected the high-contrast "Accept All" option in ${(t1.duration / 1000).toFixed(1)}s—demonstrating how button prominence lowers friction for default paths.`
        });
      }
      // If resistedDominant but no significant hover on dominant, still generate a card
      else if (t1.meta.resistedDominant) {
        insights.push({
          tone: "is-mint",
          title: "Direct Rejection of Default Nudge",
          body: `In Trial 01, you moved straight past "Accept All" with minimal dwell (${(t1HoverDominant / 1000).toFixed(1)}s), showing clear default-awareness and deliberate opt-out.`
        });
      }
    }

    // 3. Hesitation & Path Efficiency
    const effPct = Math.round(m.pathEfficiency * 100);
    insights.push({
      tone: m.hesitationCount >= 3 ? "is-amber" : "is-mint",
      title: `${m.hesitationCount} Hesitation Clusters · ${effPct}% Path Directness`,
      body: `Across ${Math.round(m.totalDistancePx)}px of cursor travel, you paused ${m.hesitationCount} time(s) for ≥0.5s and reversed horizontal direction ${m.reversals} time(s).`
    });

    // 4. Fine Print Curiosity or Motor Habit Check
    const t3 = session.trials.find((t) => t.id === "trial-3-tradeoff");
    const t5 = session.trials.find((t) => t.id === "trial-5-reversal");
    if (t5 && t5.meta) {
      const t5RightHover = session.hoverSpans
        .filter((h) => h.trialId === "trial-5-reversal" && h.targetId === "t5-reconsider")
        .reduce((a, b) => a + b.duration, 0);
      if (!t5.meta.reversedSideChosen && t5RightHover > 400) {
        insights.push({
          tone: "",
          title: "Spatial Motor Habit Caught Mid-Flight",
          body: `When confirmation moved to the left in Trial 05, your pointer moved toward the expected right-hand side for ${(t5RightHover / 1000).toFixed(1)}s before correcting left.`
        });
      } else if (t3 && t3.meta && t3.meta.openedFinePrint) {
        insights.push({
          tone: "is-mint",
          title: "Policy Inspection Before Commitment",
          body: `You paused to expand the hidden data policy in Trial 03 (${(t3.duration / 1000).toFixed(1)}s total trial time), trading speed for explicit clarity.`
        });
      }
    }

    // Ensure at least 3 cards
    if (insights.length < 3 && t2) {
      insights.push({
        tone: "",
        title: "Pace Under Countdown",
        body: `Under the 6-second scarcity timer in Trial 02, you decided in ${(t2.duration / 1000).toFixed(1)}s (${t2.choice || "recorded"}).`
      });
    }

    return insights.slice(0, 3);
  }

})(window);
