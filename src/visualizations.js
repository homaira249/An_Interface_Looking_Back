(function (global) {
  "use strict";

  const W = 960;
  const H = 540;

  // Build 256-entry thermal RGBA lookup table (blue -> cyan -> amber -> coral red)
  const THERMAL_LUT = (function buildLUT() {
    const lut = new Uint8ClampedArray(256 * 4);
    const stops = [
      { pos: 0.0, r: 37, g: 99, b: 235, a: 0 },
      { pos: 0.25, r: 37, g: 99, b: 235, a: 120 },
      { pos: 0.5, r: 16, g: 185, b: 129, a: 175 },
      { pos: 0.75, r: 245, g: 158, b: 11, a: 215 },
      { pos: 1.0, r: 220, g: 38, b: 38, a: 240 }
    ];
    for (let i = 0; i < 256; i++) {
      const t = i / 255;
      let s0 = stops[0];
      let s1 = stops[stops.length - 1];
      for (let k = 0; k < stops.length - 1; k++) {
        if (t >= stops[k].pos && t <= stops[k + 1].pos) {
          s0 = stops[k];
          s1 = stops[k + 1];
          break;
        }
      }
      const span = Math.max(0.0001, s1.pos - s0.pos);
      const u = (t - s0.pos) / span;
      lut[i * 4] = Math.round(s0.r + (s1.r - s0.r) * u);
      lut[i * 4 + 1] = Math.round(s0.g + (s1.g - s0.g) * u);
      lut[i * 4 + 2] = Math.round(s0.b + (s1.b - s0.b) * u);
      lut[i * 4 + 3] = Math.round(s0.a + (s1.a - s0.a) * u);
    }
    return lut;
  })();

  let offscreenCanvas = null;

  function getOffscreenCanvas() {
    if (!offscreenCanvas) {
      offscreenCanvas = document.createElement("canvas");
      offscreenCanvas.width = W / 2;
      offscreenCanvas.height = H / 2;
    }
    // Resize if the dimensions have drifted (e.g., after a previous ctx.scale call corrupted state)
    if (offscreenCanvas.width !== W / 2 || offscreenCanvas.height !== H / 2) {
      offscreenCanvas.width = W / 2;
      offscreenCanvas.height = H / 2;
    }
    return offscreenCanvas;
  }

  function renderHeatmapCanvas(canvas, analysis, options) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }

    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.scale(dpr, dpr);

    // 1. Architectural lab grid background
    ctx.fillStyle = "#fafaf8";
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = "rgba(18, 20, 23, 0.055)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= W; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
      ctx.stroke();
    }
    for (let y = 0; y <= H; y += 24) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    const upTo = typeof options.upToTimeMs === "number" ? options.upToTimeMs : Infinity;
    const moves = analysis.moves.filter((m) => m.t <= upTo);
    const clicks = analysis.clicks.filter((c) => c.t <= upTo);
    const hesitations = analysis.hesitations.filter((h) => h.startT <= upTo);

    // 2. UI Geometry wireframes
    if (options.showWireframes) {
      const isSingleTrial = analysis.scopeId !== "all";
      const boxAlpha = isSingleTrial ? 0.9 : 0.18;
      analysis.trials.forEach((tr) => {
        const chosenSet = new Set(tr.choiceIds || []);
        (tr.boxes || []).forEach((box) => {
          const x = box.nx * W;
          const y = box.ny * H;
          const w = box.nw * W;
          const h = box.nh * H;
          const isChosen = chosenSet.has(box.id);

          ctx.save();
          ctx.globalAlpha = boxAlpha;
          ctx.fillStyle = isChosen ? "rgba(5, 150, 105, 0.07)" : "rgba(18, 20, 23, 0.02)";
          ctx.strokeStyle = isChosen ? "#059669" : "#9ca3af";
          ctx.lineWidth = isChosen ? 1.6 : 1;
          if (!isChosen) ctx.setLineDash([4, 4]);
          ctx.fillRect(x, y, w, h);
          ctx.strokeRect(x, y, w, h);

          if (isSingleTrial) {
            ctx.setLineDash([]);
            ctx.fillStyle = isChosen ? "#047857" : "#6b7280";
            ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
            const tag = isChosen ? `✓ ${box.label}` : box.label;
            ctx.fillText(tag.slice(0, 28), x + 6, Math.max(12, y + 14));
          }
          ctx.restore();
        });
      });
    }

    // 3. Gaussian thermal heatmap layer
    if (options.showHeatmap && (moves.length > 0 || hesitations.length > 0)) {
      const off = getOffscreenCanvas();
      const octx = off.getContext("2d");
      const ow = off.width;
      const oh = off.height;
      octx.clearRect(0, 0, ow, oh);

      const drawSplodge = (nx, ny, radius, alpha) => {
        const x = nx * ow;
        const y = ny * oh;
        const grad = octx.createRadialGradient(x, y, 0, x, y, radius);
        grad.addColorStop(0, `rgba(0,0,0,${alpha})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        octx.fillStyle = grad;
        octx.beginPath();
        octx.arc(x, y, radius, 0, Math.PI * 2);
        octx.fill();
      };

      moves.forEach((m) => {
        const slowFactor = m.speed < 140 ? 0.16 : 0.075;
        drawSplodge(m.nx, m.ny, 24, slowFactor);
      });

      hesitations.forEach((h) => {
        const weight = Math.min(0.45, 0.18 + h.duration / 5000);
        drawSplodge(h.nx, h.ny, 32, weight);
      });

      const img = octx.getImageData(0, 0, ow, oh);
      const data = img.data;
      for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a > 0) {
          const idx = a * 4;
          data[i] = THERMAL_LUT[idx];
          data[i + 1] = THERMAL_LUT[idx + 1];
          data[i + 2] = THERMAL_LUT[idx + 2];
          data[i + 3] = THERMAL_LUT[idx + 3];
        }
      }
      octx.putImageData(img, 0, 0);

      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.drawImage(off, 0, 0, W, H);
      ctx.restore();
    }

    // 4. Cursor Trajectory Path
    if (options.showPath && moves.length > 1) {
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      for (let i = 1; i < moves.length; i++) {
        const a = moves[i - 1];
        const b = moves[i];
        if (a.trialId !== b.trialId) continue;

        const speedNorm = Math.min(1, (b.speed || 0) / 1100);
        // Slower = warm amber/indigo, faster = crisp cobalt
        ctx.strokeStyle = speedNorm < 0.25 ? "rgba(217, 119, 6, 0.72)" : "rgba(37, 99, 235, 0.65)";
        ctx.lineWidth = 1.2 + (1 - speedNorm) * 2.1;
        ctx.beginPath();
        ctx.moveTo(a.nx * W, a.ny * H);
        ctx.lineTo(b.nx * W, b.ny * H);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 5. Hesitation / Dwell Rings
    if (options.showDwells) {
      hesitations.forEach((h) => {
        const x = h.nx * W;
        const y = h.ny * H;
        const r = Math.min(34, 12 + (h.duration / 1000) * 8);
        ctx.save();
        ctx.strokeStyle = "#d97706";
        ctx.fillStyle = "rgba(217, 119, 6, 0.12)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#92400e";
        ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(`${(h.duration / 1000).toFixed(1)}s`, x + r + 4, y + 3);
        ctx.restore();
      });
    }

    // 6. Click Targets
    if (options.showClicks) {
      clicks.forEach((c, idx) => {
        const x = c.nx * W;
        const y = c.ny * H;
        ctx.save();
        ctx.strokeStyle = "rgba(220, 38, 38, 0.5)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x - 10, y);
        ctx.lineTo(x + 10, y);
        ctx.moveTo(x, y - 10);
        ctx.lineTo(x, y + 10);
        ctx.stroke();

        ctx.fillStyle = "#dc2626";
        ctx.beginPath();
        ctx.arc(x, y, 7.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.font = "700 9px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(idx + 1), x, y + 0.5);
        ctx.restore();
      });
    }

    // 7. Live Replay Cursor Reticle when scrubbing before end
    if (moves.length > 0 && upTo < analysis.metrics.endT - 20) {
      const last = moves[moves.length - 1];
      const rx = last.nx * W;
      const ry = last.ny * H;
      ctx.save();
      ctx.fillStyle = "#121417";
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(rx, ry, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

})(window);
