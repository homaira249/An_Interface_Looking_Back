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

  function renderTimelineSVG(svg, analysis, currentTimeMs, onSeek) {
    const startT = analysis.metrics.startT;
    const endT = Math.max(startT + 100, analysis.metrics.endT);
    const span = endT - startT;
    const padL = 88;
    const padR = 16;
    const plotW = W - padL - padR;

    const toX = (t) => padL + ((t - startT) / span) * plotW;

    const parts = [];
    // Background & track labels
    parts.push(`<rect x="0" y="0" width="${W}" height="210" fill="#fcfcfa" />`);

    // Trial background bands
    analysis.trials.forEach((tr, idx) => {
      const x1 = toX(tr.startT);
      const x2 = toX(tr.endT);
      const fill = idx % 2 === 0 ? "rgba(18,20,23,0.025)" : "rgba(37,99,235,0.025)";
      parts.push(`<rect x="${x1.toFixed(1)}" y="0" width="${Math.max(2, x2 - x1).toFixed(1)}" height="210" fill="${fill}" />`);
      parts.push(`<line x1="${x1.toFixed(1)}" y1="0" x2="${x1.toFixed(1)}" y2="210" stroke="#e4e5de" stroke-width="1" />`);
      if (x2 - x1 > 28) {
        parts.push(`<text x="${(x1 + 6).toFixed(1)}" y="16" font-family="ui-monospace, monospace" font-size="10" font-weight="700" fill="#5a6068">T${tr.index + 1}</text>`);
      }
    });

    // Track lane dividers & labels
    const labels = [
      { y: 66, text: "VELOCITY" },
      { y: 120, text: "HOVER" },
      { y: 158, text: "HESITATE" },
      { y: 190, text: "CLICKS" }
    ];
    labels.forEach((lbl) => {
      parts.push(`<text x="10" y="${lbl.y}" font-family="ui-monospace, monospace" font-size="10" fill="#767e8a">${lbl.text}</text>`);
    });
    [98, 138, 172].forEach((y) => {
      parts.push(`<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#ecece6" stroke-width="1" />`);
    });

    // Velocity sparkline (y: 30..92)
    if (analysis.moves.length > 1) {
      const maxSpeed = Math.max(800, analysis.metrics.peakSpeedPx);
      const pts = analysis.moves.map((m) => {
        const x = toX(m.t).toFixed(1);
        const norm = Math.min(1, (m.speed || 0) / maxSpeed);
        const y = (92 - norm * 58).toFixed(1);
        return `${x},${y}`;
      });
      const firstX = toX(analysis.moves[0].t).toFixed(1);
      const lastX = toX(analysis.moves[analysis.moves.length - 1].t).toFixed(1);
      parts.push(`<polygon points="${firstX},92 ${pts.join(" ")} ${lastX},92" fill="rgba(37,99,235,0.14)" />`);
      parts.push(`<polyline points="${pts.join(" ")}" fill="none" stroke="#2563eb" stroke-width="1.5" />`);
    }

    // Hover spans (y: 106..130)
    const chosenMap = new Map();
    analysis.trials.forEach((tr) => chosenMap.set(tr.id, new Set(tr.choiceIds || [])));
    analysis.hoverSpans.forEach((h) => {
      const x1 = toX(h.startT);
      const x2 = toX(h.endT);
      const isChosen = (chosenMap.get(h.trialId) || new Set()).has(h.targetId);
      const color = isChosen ? "#059669" : "#d97706";
      parts.push(
        `<rect x="${x1.toFixed(1)}" y="108" width="${Math.max(3, x2 - x1).toFixed(1)}" height="18" rx="3" fill="${color}" opacity="0.82"><title>${escapeXml(h.targetLabel)} (${(h.duration / 1000).toFixed(2)}s)</title></rect>`
      );
    });

    // Hesitation blocks (y: 145..164)
    analysis.hesitations.forEach((h) => {
      const x1 = toX(h.startT);
      const x2 = toX(h.endT);
      parts.push(
        `<rect x="${x1.toFixed(1)}" y="146" width="${Math.max(4, x2 - x1).toFixed(1)}" height="16" rx="3" fill="#f59e0b" opacity="0.85"><title>Pause ${(h.duration / 1000).toFixed(2)}s</title></rect>`
      );
    });

    // Click impulses (y: 176..204)
    analysis.clicks.forEach((c, idx) => {
      const x = toX(c.t).toFixed(1);
      parts.push(`<line x1="${x}" y1="176" x2="${x}" y2="202" stroke="#dc2626" stroke-width="1.6" />`);
      parts.push(`<circle cx="${x}" cy="184" r="4.5" fill="#dc2626"><title>#${idx + 1} ${escapeXml(c.targetLabel)}</title></circle>`);
    });

    // Playhead
    const clampedT = Math.max(startT, Math.min(endT, currentTimeMs));
    const px = toX(clampedT);
    parts.push(`<line x1="${px.toFixed(1)}" y1="0" x2="${px.toFixed(1)}" y2="210" stroke="#121417" stroke-width="1.8" />`);
    parts.push(`<circle cx="${px.toFixed(1)}" cy="6" r="4" fill="#121417" />`);

    svg.innerHTML = parts.join("");

    // Bind click-to-seek once per SVG element (not per render call)
    if (!svg._seekBound) {
      svg._seekBound = true;
      let dragging = false;
      const seekFromEvent = (e) => {
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        const svgX = ((e.clientX - rect.left) / rect.width) * W;
        const frac = Math.max(0, Math.min(1, (svgX - padL) / plotW));
        if (typeof svg._onSeek === "function") {
          svg._onSeek(frac);
        }
      };
      svg.addEventListener("pointerdown", (e) => {
        dragging = true;
        seekFromEvent(e);
      });
      window.addEventListener("pointermove", (e) => {
        if (dragging) seekFromEvent(e);
      });
      window.addEventListener("pointerup", () => {
        dragging = false;
      });
      window.addEventListener("pointercancel", () => {
        dragging = false;
      });
    }
    // Always update the seek callback to point at the current analysis closure
    svg._onSeek = onSeek;
  }

  function renderHoverBreakdown(container, analysis) {
    const items = analysis.hoverBreakdown.slice(0, 8);
    if (!items.length) {
      container.innerHTML = `<p class="viz-subtitle">No sustained element hover spans were recorded in this scope.</p>`;
      return;
    }
    const maxDur = Math.max(500, items[0].duration);
    container.innerHTML = items
      .map((item) => {
        const pct = Math.min(100, (item.duration / maxDur) * 100);
        let pill = `<span class="ghost-pill">UNCHOSEN</span>`;
        let fillClass = "is-ghost";
        if (item.isChosen) {
          pill = `<span class="chosen-pill">CHOSEN</span>`;
          fillClass = "is-chosen";
        } else if (item.isControl) {
          pill = `<span class="control-pill">CONTROL</span>`;
          fillClass = "is-control";
        }
        return `
          <div class="hover-row">
            <div class="hover-row-meta">
              <span class="hover-row-name">${escapeHtml(item.label)} ${pill}</span>
              <span class="mono-label">${(item.duration / 1000).toFixed(2)}s · ${item.visits}x</span>
            </div>
            <div class="hover-bar-track">
              <div class="hover-bar-fill ${fillClass}" style="width:${pct.toFixed(1)}%"></div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderClickDistribution(svg, analysis) {
    const q = analysis.quadrants;
    const total = Math.max(1, q.tl + q.tr + q.bl + q.br);
    const pct = (n) => Math.round((n / total) * 100) + "%";

    const dots = analysis.clicks
      .map((c) => `<circle cx="${(c.nx * 260).toFixed(1)}" cy="${(c.ny * 180).toFixed(1)}" r="4.5" fill="#dc2626" opacity="0.85" />`)
      .join("");

    svg.innerHTML = `
      <rect x="0" y="0" width="260" height="180" fill="#fcfcfa" />
      <line x1="130" y1="0" x2="130" y2="180" stroke="#dcddd6" stroke-dasharray="4 3" />
      <line x1="0" y1="90" x2="260" y2="90" stroke="#dcddd6" stroke-dasharray="4 3" />
      <text x="10" y="20" font-family="ui-monospace, monospace" font-size="11" fill="#5a6068">TL ${pct(q.tl)}</text>
      <text x="140" y="20" font-family="ui-monospace, monospace" font-size="11" fill="#5a6068">TR ${pct(q.tr)}</text>
      <text x="10" y="170" font-family="ui-monospace, monospace" font-size="11" fill="#5a6068">BL ${pct(q.bl)}</text>
      <text x="140" y="170" font-family="ui-monospace, monospace" font-size="11" fill="#5a6068">BR ${pct(q.br)}</text>
      ${dots}
    `;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeXml(str) {
    return escapeHtml(str);
  }

  global.LookingBackViz = {
    renderHeatmapCanvas,
    renderTimelineSVG,
    renderHoverBreakdown,
    renderClickDistribution
  };
})(window);
