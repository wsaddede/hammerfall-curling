// render.js — All canvas drawing for Hammerfall Curling.
// Responsibility: ice sheet, house rings, boards, stones, aiming arc,
// brush and sweep trail, scoreboard, power meter, house close-up window,
// banners and settlement panels. It only reads the view state main.js
// hands it; it never mutates the game.

import {
  BOARD_SLOGANS,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  ICE,
  PALETTE,
  POWER,
  SHEET,
  TEAMS,
  clampNumber,
  formatEndLabel,
} from './config.js';
import { scoreboardRows } from './rules.js';

export const LAYOUT = Object.freeze({
  topBarHeight: 56,
  bannerY: 56,
  bannerHeight: 40,
  bottomPanelY: 524,
  bottomPanelHeight: 176,
  closeUp: Object.freeze({ x: 56, y: 524, width: 300, height: 176 }),
  controlPanel: Object.freeze({ x: 368, y: 524, width: 540, height: 176 }),
  sidePanel: Object.freeze({ x: 920, y: 524, width: 304, height: 176 }),
  spinCounterButton: Object.freeze({ x: 392, y: 640, width: 118, height: 38 }),
  spinNoneButton: Object.freeze({ x: 518, y: 640, width: 92, height: 38 }),
  spinClockwiseButton: Object.freeze({ x: 618, y: 640, width: 118, height: 38 }),
  muteButton: Object.freeze({ x: 944, y: 640, width: 120, height: 38 }),
  menuButton: Object.freeze({ x: 1076, y: 640, width: 124, height: 38 }),
  rematchButton: Object.freeze({ x: 490, y: 556, width: 300, height: 54 }),
});

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Pre-computed ice scratches and frost patches: same sheet every frame,
// no per-frame allocation, no flicker.
const ICE_SCRATCHES = (() => {
  const rng = seededRandom(20261229);
  const scratches = [];
  for (let i = 0; i < 190; i += 1) {
    scratches.push({
      x: rng() * SHEET.width,
      y: 30 + rng() * (SHEET.height - 60),
      length: 18 + rng() * 90,
      angle: (rng() - 0.5) * 0.22,
      alpha: 0.04 + rng() * 0.1,
    });
  }
  return scratches;
})();

const FROST_PATCHES = (() => {
  const rng = seededRandom(987654);
  const patches = [];
  for (let i = 0; i < 46; i += 1) {
    patches.push({
      x: rng() * SHEET.width,
      y: 34 + rng() * (SHEET.height - 68),
      radius: 24 + rng() * 74,
      alpha: 0.03 + rng() * 0.06,
    });
  }
  return patches;
})();

export function sheetToScreenX(sheetX) {
  return SHEET.x + sheetX;
}

export function sheetToScreenY(sheetY) {
  return SHEET.y + sheetY;
}

function roundedRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function fillRoundedRect(ctx, x, y, width, height, radius, fillStyle) {
  roundedRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

function strokeRoundedRect(ctx, x, y, width, height, radius, strokeStyle, lineWidth = 1) {
  roundedRectPath(ctx, x, y, width, height, radius);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawText(ctx, text, x, y, options = {}) {
  ctx.font = options.font || '600 15px system-ui, sans-serif';
  ctx.fillStyle = options.color || PALETTE.panelText;
  ctx.textAlign = options.align || 'left';
  ctx.textBaseline = options.baseline || 'middle';
  ctx.fillText(text, x, y);
}

export function drawGameFrame(ctx, view) {
  ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  // Aurora night over the arena: deep polar sky, not a plain navy page.
  const background = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
  background.addColorStop(0, '#04101f');
  background.addColorStop(0.42, '#0a2742');
  background.addColorStop(0.72, '#0d3350');
  background.addColorStop(1, '#051626');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  drawAuroraSky(ctx, view.timeSeconds);
  drawArenaGlow(ctx, view.timeSeconds);
  drawTopBar(ctx, view);
  drawBannerStrip(ctx, view);
  drawIceSheet(ctx, view);
  drawSweepTrail(ctx, view.sweepTrail);
  drawStoneTrails(ctx, view.stones);
  if (view.aim && view.aim.visible) drawAimPrediction(ctx, view);
  drawVelocityLines(ctx, view.velocityLines);
  drawAllStones(ctx, view);
  drawImpactEffects(ctx, view.impactEffects);
  if (view.brush && view.brush.active) drawSweepingBrush(ctx, view);
  if (view.freezeFrame) drawFreezeFrame(ctx, view);
  drawBottomPanels(ctx, view);
  if (view.scorePanel) drawScorePanel(ctx, view);
  if (view.settlement) drawSettlementPanel(ctx, view);
  if (view.paused) drawPausedOverlay(ctx);
}

function drawArenaGlow(ctx, timeSeconds) {
  const pulse = 0.5 + Math.sin(timeSeconds * 0.7) * 0.08;
  const glow = ctx.createRadialGradient(962, 300, 60, 962, 300, 560);
  glow.addColorStop(0, `rgba(94, 234, 212, ${0.14 * pulse + 0.07})`);
  glow.addColorStop(0.55, `rgba(56, 189, 248, ${0.08 * pulse})`);
  glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
}

// Three slow aurora curtains plus a fixed star field. The ribbons are
// drawn as stacked translucent sine bands so the colour falls off like
// real northern lights, and they drift gently with time.
const AURORA_STARS = (() => {
  const rng = seededRandom(20270101);
  const stars = [];
  for (let i = 0; i < 150; i += 1) {
    stars.push({
      x: rng() * CANVAS_WIDTH,
      y: rng() * 540,
      radius: 0.6 + rng() * 1.5,
      alpha: 0.25 + rng() * 0.65,
      twinkle: rng() * Math.PI * 2,
    });
  }
  return stars;
})();

function drawAuroraSky(ctx, timeSeconds) {
  ctx.save();
  for (const star of AURORA_STARS) {
    const twinkle = 0.72 + Math.sin(timeSeconds * 1.7 + star.twinkle) * 0.28;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(226, 246, 255, ${star.alpha * twinkle})`;
    ctx.fill();
  }
  const curtains = [
    { baseY: 18, amplitude: 52, drift: 0.11, hue: '52, 255, 178', strength: 0.55 },
    { baseY: 72, amplitude: 64, drift: -0.07, hue: '45, 212, 191', strength: 0.44 },
    { baseY: 126, amplitude: 46, drift: 0.05, hue: '167, 139, 250', strength: 0.38 },
    { baseY: 470, amplitude: 38, drift: -0.04, hue: '52, 255, 178', strength: 0.26 },
  ];
  ctx.globalCompositeOperation = 'lighter';
  for (const curtain of curtains) {
    for (let band = 0; band < 7; band += 1) {
      const fade = (1 - band / 7) * curtain.strength;
      ctx.beginPath();
      for (let x = -40; x <= CANVAS_WIDTH + 40; x += 32) {
        const wave =
          Math.sin(x * 0.0042 + timeSeconds * curtain.drift * 6 + band * 0.35) *
            curtain.amplitude +
          Math.sin(x * 0.011 - timeSeconds * curtain.drift * 3) * 14;
        const y = curtain.baseY + band * 13 + wave;
        if (x === -40) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = `rgba(${curtain.hue}, ${fade})`;
      ctx.lineWidth = 15 - band * 1.4;
      ctx.lineCap = 'round';
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawTopBar(ctx, view) {
  ctx.fillStyle = 'rgba(6, 24, 42, 0.78)';
  ctx.fillRect(0, 0, CANVAS_WIDTH, LAYOUT.topBarHeight);
  ctx.fillStyle = PALETTE.accentGold;
  ctx.fillRect(0, LAYOUT.topBarHeight - 2, CANVAS_WIDTH, 2);

  drawText(ctx, 'HAMMERFALL', 24, 20, {
    font: '800 21px system-ui, sans-serif',
    color: PALETTE.panelText,
  });
  drawText(ctx, 'CURLING', 24, 42, {
    font: '700 13px system-ui, sans-serif',
    color: PALETTE.accentGold,
  });

  drawScoreboard(ctx, view);

  const difficultyText = view.difficultyName ? `${view.difficultyName} AI` : '';
  drawText(ctx, difficultyText, CANVAS_WIDTH - 24, 18, {
    font: '700 14px system-ui, sans-serif',
    align: 'right',
    color: PALETTE.panelMutedText,
  });
  drawText(ctx, view.muted ? 'Sound off (M)' : 'Sound on (M)', CANVAS_WIDTH - 24, 40, {
    font: '600 12px system-ui, sans-serif',
    align: 'right',
    color: PALETTE.panelMutedText,
  });
}

// Curling-style end-by-end scoreboard: one column per end, hammer dot
// beside the team holding last stone, totals on the right.
function drawScoreboard(ctx, view) {
  const match = view.match;
  if (!match) return;
  const rows = scoreboardRows(match);
  const columns = rows[0].cells.length;
  const cellWidth = columns > 6 ? 34 : 42;
  const labelWidth = 92;
  const totalWidth = 52;
  const boardWidth = labelWidth + columns * cellWidth + totalWidth;
  const boardX = (CANVAS_WIDTH - boardWidth) / 2;
  const boardY = 5;
  const rowHeight = 15;

  fillRoundedRect(ctx, boardX - 8, boardY - 2, boardWidth + 16, 50, 8, 'rgba(19, 44, 70, 0.95)');
  strokeRoundedRect(ctx, boardX - 8, boardY - 2, boardWidth + 16, 50, 8, PALETTE.panelBorder);

  drawText(ctx, formatEndLabel(match.currentEnd, match.regulationEnds).toUpperCase(),
    boardX + 2, boardY + 7, {
      font: '800 10px system-ui, sans-serif',
      color: PALETTE.accentGold,
    });
  for (let column = 0; column < columns; column += 1) {
    const label = column < match.regulationEnds ? String(column + 1) : 'X';
    drawText(ctx, label, boardX + labelWidth + column * cellWidth + cellWidth / 2, boardY + 7, {
      font: '700 10px system-ui, sans-serif',
      align: 'center',
      color: column + 1 === match.currentEnd ? PALETTE.accentGold : PALETTE.panelMutedText,
    });
  }
  drawText(ctx, 'TOT', boardX + labelWidth + columns * cellWidth + totalWidth / 2, boardY + 7, {
    font: '800 10px system-ui, sans-serif',
    align: 'center',
    color: PALETTE.panelMutedText,
  });

  rows.forEach((row, rowIndex) => {
    const y = boardY + 15 + rowIndex * rowHeight + rowHeight / 2;
    const team = TEAMS[row.team];
    ctx.beginPath();
    ctx.arc(boardX + 10, y, 6, 0, Math.PI * 2);
    ctx.fillStyle = team.handleColor;
    ctx.fill();
    drawText(ctx, row.displayName, boardX + 22, y, {
      font: '700 12px system-ui, sans-serif',
    });
    if (row.hasHammer) {
      drawHammerIcon(ctx, boardX + 78, y, 0.62);
    }
    row.cells.forEach((cell, column) => {
      const isCurrent = column + 1 === match.currentEnd;
      if (isCurrent) {
        fillRoundedRect(
          ctx,
          boardX + labelWidth + column * cellWidth + 3,
          y - 7,
          cellWidth - 6,
          14,
          4,
          'rgba(242, 183, 5, 0.16)',
        );
      }
      drawText(ctx, cell, boardX + labelWidth + column * cellWidth + cellWidth / 2, y, {
        font: '700 12px system-ui, sans-serif',
        align: 'center',
        color: cell === '·' ? PALETTE.panelMutedText : PALETTE.panelText,
      });
    });
    drawText(ctx, String(row.total),
      boardX + labelWidth + columns * cellWidth + totalWidth / 2, y, {
        font: '800 15px system-ui, sans-serif',
        align: 'center',
        color: PALETTE.accentGold,
      });
  });
}

export function drawHammerIcon(ctx, x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(-0.6);
  ctx.fillStyle = '#d7e6f2';
  ctx.fillRect(-2, -2, 4, 15);
  ctx.fillStyle = PALETTE.accentGold;
  roundedRectPath(ctx, -8, -9, 16, 8, 2);
  ctx.fill();
  ctx.restore();
}

// The banner lives in its own strip above the sheet, so it can never
// cover the board advertising or the ice markings.
function drawBannerStrip(ctx, view) {
  const y = LAYOUT.bannerY;
  ctx.fillStyle = 'rgba(8, 30, 50, 0.72)';
  ctx.fillRect(0, y, CANVAS_WIDTH, LAYOUT.bannerHeight);
  if (view.bannerText) {
    const teamColor = view.bannerTeam ? TEAMS[view.bannerTeam].handleColor : PALETTE.accentTeal;
    ctx.beginPath();
    ctx.arc(34, y + LAYOUT.bannerHeight / 2, 7, 0, Math.PI * 2);
    ctx.fillStyle = teamColor;
    ctx.fill();
    drawText(ctx, view.bannerText, 52, y + LAYOUT.bannerHeight / 2, {
      font: '750 19px system-ui, sans-serif',
    });
  }
  if (view.tacticLabel) {
    const label = view.tacticLabel;
    ctx.font = '800 15px system-ui, sans-serif';
    const width = ctx.measureText(label).width + 34;
    const chipX = CANVAS_WIDTH - width - 24;
    fillRoundedRect(ctx, chipX, y + 6, width, 28, 14, 'rgba(242, 183, 5, 0.16)');
    strokeRoundedRect(ctx, chipX, y + 6, width, 28, 14, PALETTE.accentGold, 1.4);
    drawText(ctx, label, chipX + width / 2, y + LAYOUT.bannerHeight / 2, {
      font: '800 15px system-ui, sans-serif',
      align: 'center',
      color: PALETTE.accentGold,
    });
  }
}

function drawIceSheet(ctx, view) {
  const { x, y, width, height } = SHEET;
  ctx.save();
  roundedRectPath(ctx, x - 6, y - 6, width + 12, height + 12, 16);
  ctx.fillStyle = '#0a243e';
  ctx.fill();
  roundedRectPath(ctx, x, y, width, height, 12);
  ctx.clip();

  const iceGradient = ctx.createLinearGradient(x, y, x + width, y + height);
  iceGradient.addColorStop(0, '#cfe9f7');
  iceGradient.addColorStop(0.38, PALETTE.iceLight);
  iceGradient.addColorStop(0.72, '#d9f2ec');
  iceGradient.addColorStop(1, '#bcd9ee');
  ctx.fillStyle = iceGradient;
  ctx.fillRect(x, y, width, height);

  // Aurora reflected in the polished ice: broad teal/violet sheens that
  // sweep diagonally, strongest toward the house end.
  const sheen = ctx.createLinearGradient(x, y + height, x + width, y);
  sheen.addColorStop(0, 'rgba(45, 212, 191, 0)');
  sheen.addColorStop(0.45, 'rgba(45, 212, 191, 0.11)');
  sheen.addColorStop(0.68, 'rgba(129, 140, 248, 0.09)');
  sheen.addColorStop(0.88, 'rgba(52, 255, 178, 0.12)');
  sheen.addColorStop(1, 'rgba(52, 255, 178, 0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, width, height);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let ribbon = 0; ribbon < 4; ribbon += 1) {
    ctx.beginPath();
    for (let px = x; px <= x + width; px += 36) {
      const wave = Math.sin(px * 0.006 + ribbon * 1.7 + view.timeSeconds * 0.35) * 26;
      const py = y + 58 + ribbon * 82 + wave;
      if (px === x) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = ribbon % 2
      ? 'rgba(129, 140, 248, 0.07)'
      : 'rgba(45, 255, 190, 0.08)';
    ctx.lineWidth = 22 - ribbon * 3;
    ctx.lineCap = 'round';
    ctx.stroke();
  }
  ctx.restore();

  // Keep the playing lane and house on a bright, readable base: the
  // saturated aurora lives in the sky and boards, not over the target.
  const laneWash = ctx.createLinearGradient(x, y, x, y + height);
  laneWash.addColorStop(0, 'rgba(255, 255, 255, 0)');
  laneWash.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)');
  laneWash.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = laneWash;
  ctx.fillRect(x, y, width, height);
  const houseWash = ctx.createRadialGradient(
    sheetToScreenX(ICE.houseCenterX), sheetToScreenY(ICE.centerY), 20,
    sheetToScreenX(ICE.houseCenterX), sheetToScreenY(ICE.centerY),
    ICE.houseRadius * 1.35,
  );
  houseWash.addColorStop(0, 'rgba(255, 255, 255, 0.20)');
  houseWash.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = houseWash;
  ctx.fillRect(x, y, width, height);

  for (const patch of FROST_PATCHES) {
    ctx.beginPath();
    ctx.arc(x + patch.x, y + patch.y, patch.radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255, 255, 255, ${patch.alpha})`;
    ctx.fill();
  }
  ctx.lineWidth = 1;
  for (const scratch of ICE_SCRATCHES) {
    ctx.strokeStyle = `rgba(110, 150, 180, ${scratch.alpha})`;
    ctx.beginPath();
    ctx.moveTo(x + scratch.x, y + scratch.y);
    ctx.lineTo(
      x + scratch.x + Math.cos(scratch.angle) * scratch.length,
      y + scratch.y + Math.sin(scratch.angle) * scratch.length,
    );
    ctx.stroke();
  }

  drawSheetMarkings(ctx);
  drawHouseRings(ctx, sheetToScreenX(ICE.houseCenterX), sheetToScreenY(ICE.centerY), 1);
  drawBoards(ctx);
  ctx.restore();

  strokeRoundedRect(ctx, x - 6, y - 6, width + 12, height + 12, 16, '#2c4d6e', 2);
  drawLineLabels(ctx, view);
}

function drawSheetMarkings(ctx) {
  const centerY = sheetToScreenY(ICE.centerY);
  // Centre line, dashed, hack to house.
  ctx.save();
  ctx.strokeStyle = 'rgba(70, 120, 160, 0.55)';
  ctx.lineWidth = 2;
  ctx.setLineDash([12, 9]);
  ctx.beginPath();
  ctx.moveTo(sheetToScreenX(ICE.hackX - 34), centerY);
  ctx.lineTo(sheetToScreenX(ICE.backLineX), centerY);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // Hog lines: solid red bands across the sheet.
  for (const hogX of [ICE.nearHogLineX, ICE.farHogLineX]) {
    ctx.fillStyle = 'rgba(198, 40, 40, 0.78)';
    ctx.fillRect(sheetToScreenX(hogX) - 4, SHEET.y + 24, 8, SHEET.height - 48);
  }
  // Tee line through the house centre and the back line.
  ctx.fillStyle = 'rgba(70, 120, 160, 0.7)';
  ctx.fillRect(sheetToScreenX(ICE.houseCenterX) - 1.5, SHEET.y + 24, 3, SHEET.height - 48);
  ctx.fillRect(sheetToScreenX(ICE.backLineX) - 2, SHEET.y + 24, 4, SHEET.height - 48);
  // Hack: two footholds at the delivery end.
  ctx.fillStyle = '#33566f';
  for (const offset of [-16, 16]) {
    roundedRectPath(ctx, sheetToScreenX(ICE.hackX) - 20, centerY + offset - 5, 34, 10, 4);
    ctx.fill();
  }
  // Free guard zone tint between far hog line and house.
  ctx.fillStyle = 'rgba(46, 196, 182, 0.07)';
  ctx.fillRect(
    sheetToScreenX(ICE.farHogLineX),
    SHEET.y + 24,
    ICE.houseCenterX - ICE.houseRadius - ICE.farHogLineX,
    SHEET.height - 48,
  );
}

export function drawHouseRings(ctx, centerX, centerY, scale) {
  // The house glows like a target lit from under the ice.
  const halo = ctx.createRadialGradient(
    centerX, centerY, ICE.buttonRadius * scale,
    centerX, centerY, ICE.twelveFootRadius * scale * 1.55,
  );
  halo.addColorStop(0, 'rgba(255, 214, 90, 0.34)');
  halo.addColorStop(0.55, 'rgba(45, 212, 191, 0.20)');
  halo.addColorStop(1, 'rgba(45, 212, 191, 0)');
  ctx.beginPath();
  ctx.arc(centerX, centerY, ICE.twelveFootRadius * scale * 1.55, 0, Math.PI * 2);
  ctx.fillStyle = halo;
  ctx.fill();
  const rings = [
    { radius: ICE.twelveFootRadius, color: PALETTE.houseBlue },
    { radius: ICE.eightFootRadius, color: PALETTE.houseWhite },
    { radius: ICE.fourFootRadius, color: PALETTE.houseRed },
    { radius: ICE.buttonRadius, color: PALETTE.houseWhite },
  ];
  for (const ring of rings) {
    ctx.beginPath();
    ctx.arc(centerX, centerY, ring.radius * scale, 0, Math.PI * 2);
    ctx.fillStyle = ring.color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(40, 80, 115, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(centerX, centerY, 3.2 * scale, 0, Math.PI * 2);
  ctx.fillStyle = PALETTE.houseRed;
  ctx.fill();
}

// Advertising boards run along the top and bottom edges of the sheet.
// Nothing else is ever drawn over them.
function drawBoards(ctx) {
  const stripHeight = 24;
  for (const stripY of [SHEET.y, SHEET.y + SHEET.height - stripHeight]) {
    ctx.fillStyle = PALETTE.boardBackground;
    ctx.fillRect(SHEET.x, stripY, SHEET.width, stripHeight);
    ctx.fillStyle = PALETTE.accentGold;
    ctx.fillRect(SHEET.x, stripY === SHEET.y ? stripY + stripHeight - 2 : stripY, SHEET.width, 2);
  }
  const segmentWidth = SHEET.width / BOARD_SLOGANS.length;
  BOARD_SLOGANS.forEach((slogan, index) => {
    const centerX = SHEET.x + segmentWidth * index + segmentWidth / 2;
    drawText(ctx, slogan, centerX, SHEET.y + 12, {
      font: '800 12px system-ui, sans-serif',
      align: 'center',
      color: PALETTE.boardText,
    });
    const mirrored = BOARD_SLOGANS[(index + 3) % BOARD_SLOGANS.length];
    drawText(ctx, mirrored, centerX, SHEET.y + SHEET.height - 12, {
      font: '800 12px system-ui, sans-serif',
      align: 'center',
      color: 'rgba(207, 228, 245, 0.75)',
    });
  });
}

// Line labels sit on opaque pills offset from their lines, so a line
// never slices through the lettering.
function drawLineLabels(ctx, view) {
  const labels = [
    { text: 'HOG LINE', sheetX: ICE.farHogLineX + 44 },
    { text: 'FREE GUARD ZONE', sheetX: (ICE.farHogLineX + ICE.houseCenterX - ICE.houseRadius) / 2 },
    { text: 'BACK LINE', sheetX: ICE.backLineX - 6 },
  ];
  if (view && view.match && !view.match.freeGuardZoneEnabled) {
    labels.splice(1, 1);
  }
  for (const label of labels) {
    ctx.font = '800 10px system-ui, sans-serif';
    const width = ctx.measureText(label.text).width + 16;
    const centerX = sheetToScreenX(label.sheetX);
    const pillY = SHEET.y + 30;
    fillRoundedRect(ctx, centerX - width / 2, pillY, width, 17, 8, 'rgba(13, 33, 54, 0.82)');
    drawText(ctx, label.text, centerX, pillY + 9, {
      font: '800 10px system-ui, sans-serif',
      align: 'center',
      color: '#dcecf7',
    });
  }
}

function drawSweepTrail(ctx, sweepTrail) {
  if (!sweepTrail || sweepTrail.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // Bright polished band where the brush has worked the ice.
  for (const pass of [
    { width: 26, style: 'rgba(13, 84, 96, 0.22)' },
    { width: 18, style: 'rgba(255, 255, 255, 0.40)' },
    { width: 9, style: 'rgba(45, 212, 191, 0.34)' },
    { width: 4, style: 'rgba(255, 255, 255, 0.85)' },
  ]) {
    ctx.strokeStyle = pass.style;
    ctx.lineWidth = pass.width;
    ctx.beginPath();
    sweepTrail.forEach((point, index) => {
      const x = sheetToScreenX(point.x);
      const y = sheetToScreenY(point.y);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  ctx.restore();
}

function drawStoneTrails(ctx, stones) {
  ctx.save();
  ctx.lineCap = 'round';
  for (const stone of stones) {
    if (!stone.trail || stone.trail.length < 2) continue;
    ctx.strokeStyle =
      stone.team === 'red' ? 'rgba(198, 40, 40, 0.20)' : 'rgba(190, 140, 0, 0.22)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    stone.trail.forEach((point, index) => {
      const x = sheetToScreenX(point.x);
      const y = sheetToScreenY(point.y);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  ctx.restore();
}

// Aiming display: a straight sight line from the hack plus the smooth
// dashed prediction arc from the real physics, ending in a ghost stone
// (or a contact marker where the shot will first strike).
function drawAimPrediction(ctx, view) {
  const aim = view.aim;
  const hackX = sheetToScreenX(ICE.hackX);
  const hackY = sheetToScreenY(ICE.centerY);
  ctx.save();

  // Straight-line reference: where the stone would go with no handle.
  // Drawn to the same endpoint distance as the curl prediction so the
  // sideways bend between the two lines is the whole story.
  const predictionPoints = aim.prediction ? aim.prediction.points : null;
  let straightEndX = hackX + Math.cos(aim.angleRadians) * 330;
  let straightEndY = hackY + Math.sin(aim.angleRadians) * 330;
  if (predictionPoints && predictionPoints.length > 1) {
    const endPoint = predictionPoints[predictionPoints.length - 1];
    const travel = Math.hypot(
      sheetToScreenX(endPoint.x) - hackX,
      sheetToScreenY(endPoint.y) - hackY,
    );
    straightEndX = hackX + Math.cos(aim.angleRadians) * travel;
    straightEndY = hackY + Math.sin(aim.angleRadians) * travel;
  }
  ctx.strokeStyle = 'rgba(30, 70, 105, 0.78)';
  ctx.lineWidth = 2.4;
  ctx.setLineDash([2, 7]);
  ctx.beginPath();
  ctx.moveTo(hackX, hackY);
  ctx.lineTo(straightEndX, straightEndY);
  ctx.stroke();
  ctx.setLineDash([]);
  if (predictionPoints && predictionPoints.length > 1 && aim.spin !== 0) {
    ctx.beginPath();
    ctx.arc(straightEndX, straightEndY, 7, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(30, 70, 105, 0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Labels sit on the outer side of their own line: whichever way
    // the curl bends, CURL hugs the dashed arc and STRAIGHT hugs the
    // dotted sight line, never swapped across the crossing.
    const curlPoint = predictionPoints[Math.floor(predictionPoints.length * 0.62)];
    const curlX = sheetToScreenX(curlPoint.x);
    const curlY = sheetToScreenY(curlPoint.y);
    const straightAtCurlY = hackY + (straightEndY - hackY) *
      ((curlX - hackX) / Math.max(1, straightEndX - hackX));
    const curlSide = curlY >= straightAtCurlY ? 1 : -1;
    drawText(
      ctx, aim.spin > 0 ? 'CURL ↻' : 'CURL ↺',
      curlX, curlY + curlSide * 20,
      {
        font: '800 11px system-ui, sans-serif', align: 'center',
        color: TEAMS[view.currentTeam || 'red'].handleColor,
      },
    );
    const labelT = 0.52;
    drawText(
      ctx, 'STRAIGHT',
      hackX + (straightEndX - hackX) * labelT,
      hackY + (straightEndY - hackY) * labelT - curlSide * 16,
      { font: '800 10px system-ui, sans-serif', align: 'center', color: 'rgba(30, 70, 105, 0.85)' },
    );
  }

  if (aim.prediction && aim.prediction.points.length > 1) {
    const teamColor = TEAMS[view.currentTeam || 'red'].handleColor;
    ctx.strokeStyle = teamColor;
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.setLineDash([11, 9]);
    ctx.beginPath();
    aim.prediction.points.forEach((point, index) => {
      const x = sheetToScreenX(point.x);
      const y = sheetToScreenY(point.y);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    const rest = aim.prediction.restingPoint;
    if (aim.prediction.contactPoint) {
      const contact = aim.prediction.contactPoint;
      const cx = sheetToScreenX(contact.x);
      const cy = sheetToScreenY(contact.y);
      ctx.strokeStyle = PALETTE.danger;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx - 10, cy - 10);
      ctx.lineTo(cx + 10, cy + 10);
      ctx.moveTo(cx + 10, cy - 10);
      ctx.lineTo(cx - 10, cy + 10);
      ctx.stroke();
    } else if (rest) {
      ctx.beginPath();
      ctx.arc(sheetToScreenX(rest.x), sheetToScreenY(rest.y), ICE.stoneRadius, 0, Math.PI * 2);
      ctx.strokeStyle = teamColor;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([5, 5]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // The stone waiting in the hack.
  drawStoneBody(ctx, hackX, hackY, ICE.stoneRadius, view.currentTeam || 'red', aim.spin * 0.7, 1);
  ctx.restore();
}

function drawVelocityLines(ctx, velocityLines) {
  if (!velocityLines || velocityLines.length === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  for (const line of velocityLines) {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(sheetToScreenX(line.x1), sheetToScreenY(line.y1));
    ctx.lineTo(sheetToScreenX(line.x2), sheetToScreenY(line.y2));
    ctx.stroke();
    ctx.strokeStyle = 'rgba(13, 148, 136, 0.9)';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(sheetToScreenX(line.x1), sheetToScreenY(line.y1));
    ctx.lineTo(sheetToScreenX(line.x2), sheetToScreenY(line.y2));
    ctx.stroke();
  }
  ctx.restore();
}

// Takeout impact: expanding shockwave rings, a starburst of ice chips
// and a white core flash. Effects carry their own age so a frozen
// screenshot scene can pin one at peak drama.
function drawImpactEffects(ctx, effects) {
  if (!effects || effects.length === 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const effect of effects) {
    const x = sheetToScreenX(effect.x);
    const y = sheetToScreenY(effect.y);
    const t = Math.min(1, effect.age / effect.life);
    const power = effect.power || 1;
    for (let ring = 0; ring < 3; ring += 1) {
      const ringT = Math.max(0, Math.min(1, t * 1.35 - ring * 0.16));
      if (ringT <= 0) continue;
      ctx.beginPath();
      ctx.arc(x, y, 12 + ringT * 92 * power, 0, Math.PI * 2);
      ctx.strokeStyle = ring === 0
        ? `rgba(255, 255, 255, ${0.85 * (1 - ringT)})`
        : `rgba(94, 255, 205, ${0.55 * (1 - ringT)})`;
      ctx.lineWidth = 5 - ring * 1.3;
      ctx.stroke();
    }
    const rng = seededRandom(effect.seed || 7);
    for (let chip = 0; chip < 34; chip += 1) {
      const angle = rng() * Math.PI * 2;
      const speed = (36 + rng() * 118) * power;
      const distance = speed * t;
      const cx = x + Math.cos(angle) * distance;
      const cy = y + Math.sin(angle) * distance * 0.72 + t * t * 22;
      const size = 1.4 + rng() * 3.4;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle + t * 5);
      ctx.fillStyle = `rgba(225, 250, 255, ${0.95 * (1 - t)})`;
      ctx.fillRect(-size, -size * 0.42, size * 2, size * 0.84);
      ctx.restore();
    }
    const core = ctx.createRadialGradient(x, y, 0, x, y, 44 * power);
    core.addColorStop(0, `rgba(255,255,255,${0.9 * (1 - t)})`);
    core.addColorStop(0.45, `rgba(153, 246, 228,${0.45 * (1 - t)})`);
    core.addColorStop(1, 'rgba(153, 246, 228, 0)');
    ctx.beginPath();
    ctx.arc(x, y, 44 * power, 0, Math.PI * 2);
    ctx.fillStyle = core;
    ctx.fill();
  }
  ctx.restore();
}

// Brief cinematic freeze on a heavy hit: letterbox bars, a cool edge
// vignette and a TAKEOUT stamp. Pure presentation; physics resumes
// untouched a beat later.
function drawFreezeFrame(ctx, view) {
  ctx.save();
  // Letterbox + vignette stay inside the ice sheet only, so the top
  // scoreboard bar and bottom HUD are never cropped by the freeze.
  ctx.beginPath();
  ctx.rect(SHEET.x, SHEET.y, SHEET.width, SHEET.height);
  ctx.clip();
  ctx.fillStyle = 'rgba(2, 10, 20, 0.88)';
  ctx.fillRect(SHEET.x, SHEET.y + 24, SHEET.width, 6);
  ctx.fillRect(SHEET.x, SHEET.y + SHEET.height - 30, SHEET.width, 6);
  const vignette = ctx.createRadialGradient(640, 330, 320, 640, 330, 820);
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(1, 'rgba(2, 24, 38, 0.55)');
  ctx.fillStyle = vignette;
  ctx.fillRect(SHEET.x, SHEET.y, SHEET.width, SHEET.height);
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 14;
  drawText(ctx, view.freezeLabel || 'TAKEOUT', 420, 292, {
    font: '900 62px system-ui, sans-serif',
    align: 'center',
    color: '#ffffff',
  });
  ctx.restore();
  drawText(ctx, '— IMPACT —', 420, 334, {
    font: '800 15px system-ui, sans-serif',
    align: 'center',
    color: '#5eead4',
  });
  ctx.restore();
}

function drawAllStones(ctx, view) {
  const highlights = new Set(view.highlightSerials || []);
  const sorted = view.stones.slice().sort((a, b) => a.y - b.y);
  for (const stone of sorted) {
    if (stone.fadeAlpha !== undefined && stone.fadeAlpha <= 0.02) continue;
    const x = sheetToScreenX(stone.x);
    const y = sheetToScreenY(stone.y);
    if (highlights.has(stone.serial)) {
      const pulse = 1 + Math.sin(view.timeSeconds * 4.2) * 0.1;
      ctx.beginPath();
      ctx.arc(x, y, (stone.radius + 9) * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = PALETTE.accentGold;
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, (stone.radius + 16) * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(242, 183, 5, 0.4)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    drawStoneBody(
      ctx, x, y, stone.radius, stone.team, stone.handleAngle,
      stone.fadeAlpha === undefined ? 1 : stone.fadeAlpha,
      stone.serial,
    );
  }
}

// Top-down granite stone: shaded body, speckles, coloured handle whose
// rotation shows the curl handle turning as the stone travels.
export function drawStoneBody(ctx, x, y, radius, teamId, handleAngle, alpha = 1, serial = 0) {
  const team = TEAMS[teamId];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.ellipse(x + 3, y + 5, radius * 0.96, radius * 0.82, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(25, 55, 80, 0.30)';
  ctx.fill();

  const bodyGradient = ctx.createRadialGradient(
    x - radius * 0.35, y - radius * 0.4, radius * 0.15,
    x, y, radius,
  );
  bodyGradient.addColorStop(0, '#f4f7f9');
  bodyGradient.addColorStop(0.55, '#c9d3da');
  bodyGradient.addColorStop(1, '#8fa3b0');
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = bodyGradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(50, 80, 105, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Thick saturated team collar so red vs yellow reads at thumbnail
  // size, with dark outlines and a soft drop shadow under the band.
  const collarColor = teamId === 'red' ? '#e53935' : '#ffb300';
  ctx.beginPath();
  ctx.arc(x, y + radius * 0.07, radius * 0.84, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(20, 35, 50, 0.45)';
  ctx.lineWidth = radius * 0.34;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.84, 0, Math.PI * 2);
  ctx.strokeStyle = collarColor;
  ctx.lineWidth = radius * 0.30;
  ctx.stroke();
  for (const edge of [0.99, 0.69]) {
    ctx.beginPath();
    ctx.arc(x, y, radius * edge, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(25, 40, 55, 0.75)';
    ctx.lineWidth = Math.max(1.4, radius * 0.07);
    ctx.stroke();
  }

  // Aurora rim light on the upper edge plus a hard specular spark, so
  // every stone reads as polished granite under arena lights.
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.97, Math.PI * 1.05, Math.PI * 1.85);
  ctx.strokeStyle = 'rgba(94, 255, 205, 0.85)';
  ctx.lineWidth = Math.max(1.6, radius * 0.11);
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(
    x - radius * 0.38, y - radius * 0.46,
    radius * 0.30, radius * 0.16, -0.6, 0, Math.PI * 2,
  );
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.fill();

  // Fine granite speckle, dense enough to hold up in the x2 close-up:
  // dark and pale grains clipped inside the stone body.
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.96, 0, Math.PI * 2);
  ctx.clip();
  const rng = seededRandom(4000 + serial * 131);
  const grainCount = radius > 13 ? 64 : 26;
  for (let i = 0; i < grainCount; i += 1) {
    const angle = rng() * Math.PI * 2;
    const distance = Math.sqrt(rng()) * radius * 0.9;
    const grain = 0.5 + rng() * Math.max(0.7, radius * 0.055);
    ctx.beginPath();
    ctx.arc(x + Math.cos(angle) * distance, y + Math.sin(angle) * distance, grain, 0, Math.PI * 2);
    ctx.fillStyle = rng() > 0.42
      ? 'rgba(70, 95, 115, 0.55)'
      : 'rgba(255, 255, 255, 0.65)';
    ctx.fill();
  }
  ctx.restore();

  // Handle: two posts and a grip bar, rotated by the handle angle.
  ctx.translate(x, y);
  ctx.rotate(handleAngle);
  ctx.fillStyle = team.handleDarkColor;
  for (const offset of [-radius * 0.42, radius * 0.42]) {
    ctx.beginPath();
    ctx.arc(offset, 0, radius * 0.17, 0, Math.PI * 2);
    ctx.fill();
  }
  const gripGradient = ctx.createLinearGradient(0, -radius * 0.24, 0, radius * 0.24);
  gripGradient.addColorStop(0, team.handleLightColor);
  gripGradient.addColorStop(0.5, team.handleColor);
  gripGradient.addColorStop(1, team.handleDarkColor);
  roundedRectPath(ctx, -radius * 0.58, -radius * 0.23, radius * 1.16, radius * 0.46, radius * 0.2);
  ctx.fillStyle = gripGradient;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Polished metal sheen along the grip plus steel bolt caps on the
  // posts, so the handle still reads as hardware at close-up scale.
  const sheenGradient = ctx.createLinearGradient(0, -radius * 0.23, 0, radius * 0.05);
  sheenGradient.addColorStop(0, 'rgba(255, 255, 255, 0.75)');
  sheenGradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  roundedRectPath(ctx, -radius * 0.52, -radius * 0.20, radius * 1.04, radius * 0.17, radius * 0.08);
  ctx.fillStyle = sheenGradient;
  ctx.fill();
  for (const offset of [-radius * 0.42, radius * 0.42]) {
    const bolt = ctx.createRadialGradient(
      offset - radius * 0.05, -radius * 0.05, 0,
      offset, 0, radius * 0.13,
    );
    bolt.addColorStop(0, '#ffffff');
    bolt.addColorStop(0.55, '#c7d3dd');
    bolt.addColorStop(1, '#6d8296');
    ctx.beginPath();
    ctx.arc(offset, 0, radius * 0.11, 0, Math.PI * 2);
    ctx.fillStyle = bolt;
    ctx.fill();
  }
  ctx.restore();
}

// The brush: angled head with bristles, sweeping side to side in front
// of the running stone.
function drawSweepingBrush(ctx, view) {
  const brush = view.brush;
  const x = sheetToScreenX(brush.x);
  const y = sheetToScreenY(brush.y);
  const sway = Math.sin(view.timeSeconds * 26) * 0.5;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(sway);
  ctx.strokeStyle = '#6d4c2f';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(6, -4);
  ctx.lineTo(52, -44);
  ctx.stroke();
  roundedRectPath(ctx, -26, -9, 52, 15, 5);
  ctx.fillStyle = TEAMS[brush.team || 'red'].handleColor;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(240, 248, 255, 0.9)';
  ctx.lineWidth = 2;
  for (let i = -22; i <= 22; i += 6) {
    ctx.beginPath();
    ctx.moveTo(i, 6);
    ctx.lineTo(i + Math.sin(view.timeSeconds * 26) * 3, 15);
    ctx.stroke();
  }
  ctx.restore();
}

function drawBottomPanels(ctx, view) {
  if (view.showCloseUp !== false && !view.settlement) {
    drawHouseCloseUp(ctx, view);
  } else if (!view.settlement && !view.scorePanel) {
    drawHouseCloseUp(ctx, view);
  }
  drawControlPanel(ctx, view);
  drawSidePanel(ctx, view);
}

// Magnified house window filling the lower-left: every stone near the
// rings at nearly twice scale, so counting position is always readable.
function drawHouseCloseUp(ctx, view) {
  const panel = LAYOUT.closeUp;
  fillRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, 'rgba(19, 44, 70, 0.95)');
  strokeRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, PALETTE.panelBorder);
  drawText(ctx, 'HOUSE CLOSE-UP', panel.x + 14, panel.y + 16, {
    font: '800 11px system-ui, sans-serif',
    color: PALETTE.accentGold,
  });
  // Closest-stone distance per team, right side of the title bar
  // (moved here from the removed floating magnifier).
  const closestByTeam = {};
  for (const stone of view.stones) {
    if (stone.state === 'removed') continue;
    const distance = Math.hypot(stone.x - ICE.houseCenterX, stone.y - ICE.centerY);
    if (!closestByTeam[stone.team] || distance < closestByTeam[stone.team]) {
      closestByTeam[stone.team] = distance;
    }
  }
  const readout = ['red', 'yellow']
    .filter((teamId) => closestByTeam[teamId] !== undefined)
    .map((teamId) => `${TEAMS[teamId].displayName} ${Math.max(0, Math.round(closestByTeam[teamId] - ICE.stoneRadius))} cm`)
    .join(' · ');
  if (readout) {
    drawText(ctx, readout, panel.x + panel.width - 14, panel.y + 16, {
      font: '800 11px system-ui, sans-serif',
      align: 'right',
      color: '#5eead4',
    });
  }

  const viewWidth = 330;
  const viewHeight = 330;
  const scale = Math.min(panel.width / viewWidth, (panel.height - 26) / viewHeight) * 1.55;
  const centerX = panel.x + panel.width / 2;
  const centerY = panel.y + 26 + (panel.height - 26) / 2;
  ctx.save();
  roundedRectPath(ctx, panel.x + 6, panel.y + 26, panel.width - 12, panel.height - 32, 9);
  ctx.clip();
  ctx.fillStyle = PALETTE.iceLight;
  ctx.fillRect(panel.x, panel.y, panel.width, panel.height);
  drawHouseRings(ctx, centerX, centerY, scale);
  const highlights = new Set(view.highlightSerials || []);
  for (const stone of view.stones) {
    const dx = (stone.x - ICE.houseCenterX) * scale;
    const dy = (stone.y - ICE.centerY) * scale;
    if (Math.abs(dx) > panel.width / 2 + 24 || Math.abs(dy) > panel.height / 2 + 24) continue;
    if (stone.fadeAlpha !== undefined && stone.fadeAlpha <= 0.02) continue;
    if (highlights.has(stone.serial)) {
      ctx.beginPath();
      ctx.arc(centerX + dx, centerY + dy, (stone.radius + 7) * scale, 0, Math.PI * 2);
      ctx.strokeStyle = PALETTE.accentGold;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    drawStoneBody(
      ctx, centerX + dx, centerY + dy, stone.radius * scale,
      stone.team, stone.handleAngle,
      stone.fadeAlpha === undefined ? 1 : stone.fadeAlpha,
      stone.serial,
    );
  }
  ctx.restore();
}

function drawControlPanel(ctx, view) {
  const panel = LAYOUT.controlPanel;
  fillRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, 'rgba(19, 44, 70, 0.95)');
  strokeRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, PALETTE.panelBorder);
  drawPowerMeter(ctx, view, panel.x + 24, panel.y + 20, panel.width - 48);
  drawSpinSelector(ctx, view);
  drawStaminaBar(ctx, view, panel.x + 24, panel.y + 96, panel.width - 48);
}

function powerToMeterX(power, meterX, meterWidth) {
  return meterX + (clampNumber(power, 0, 100) / 100) * meterWidth;
}

// Weight meter with the three called weights marked as zones, a fill
// showing current charge, and a reference tick for draw weight to the
// house so players can calibrate touch.
function drawPowerMeter(ctx, view, meterX, meterY, meterWidth) {
  drawText(ctx, 'WEIGHT', meterX, meterY + 2, {
    font: '800 11px system-ui, sans-serif',
    color: PALETTE.accentGold,
  });
  const power = view.aim ? view.aim.power : 0;
  drawText(ctx, `${Math.round(power)}`, meterX + meterWidth, meterY + 2, {
    font: '800 15px system-ui, sans-serif',
    align: 'right',
    color: PALETTE.panelText,
  });

  const barY = meterY + 14;
  const barHeight = 22;
  const zones = [
    { from: 8, to: 27, label: 'GUARD', color: 'rgba(46, 196, 182, 0.55)' },
    { from: 27, to: 42, label: 'DRAW', color: 'rgba(102, 187, 106, 0.60)' },
    { from: 42, to: 60, label: 'HIT', color: 'rgba(242, 183, 5, 0.55)' },
    { from: 60, to: 100, label: 'TAKEOUT', color: 'rgba(239, 83, 80, 0.60)' },
  ];
  fillRoundedRect(ctx, meterX, barY, meterWidth, barHeight, 7, 'rgba(8, 24, 40, 0.9)');
  for (const zone of zones) {
    const zoneX = powerToMeterX(zone.from, meterX, meterWidth);
    const zoneWidth = powerToMeterX(zone.to, meterX, meterWidth) - zoneX;
    ctx.fillStyle = zone.color;
    ctx.fillRect(zoneX, barY + 2, zoneWidth, barHeight - 4);
    drawText(ctx, zone.label, zoneX + zoneWidth / 2, barY + barHeight / 2, {
      font: '800 10px system-ui, sans-serif',
      align: 'center',
      color: '#0b2239',
    });
  }
  // Charge fill with a bright leading edge.
  const fillWidth = (clampNumber(power, 0, 100) / 100) * meterWidth;
  if (fillWidth > 2) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.30)';
    ctx.fillRect(meterX, barY + 2, fillWidth, barHeight - 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(meterX + fillWidth - 2.5, barY - 3, 5, barHeight + 6);
  }
  // Draw-weight reference tick.
  const tickX = powerToMeterX(POWER.drawZoneCenterPower, meterX, meterWidth);
  ctx.fillStyle = PALETTE.accentGold;
  ctx.beginPath();
  ctx.moveTo(tickX - 6, barY + barHeight + 3);
  ctx.lineTo(tickX + 6, barY + barHeight + 3);
  ctx.lineTo(tickX, barY + barHeight + 11);
  ctx.closePath();
  ctx.fill();
  drawText(ctx, 'to the house', tickX, barY + barHeight + 19, {
    font: '600 10px system-ui, sans-serif',
    align: 'center',
    color: PALETTE.panelMutedText,
  });
  strokeRoundedRect(ctx, meterX, barY, meterWidth, barHeight, 7, PALETTE.panelBorder);
}

function drawSpinSelector(ctx, view) {
  const spin = view.aim ? view.aim.spin : 1;
  const buttons = [
    { rect: LAYOUT.spinCounterButton, label: 'Q  ↺ Counter', value: -1 },
    { rect: LAYOUT.spinNoneButton, label: 'No handle', value: 0 },
    { rect: LAYOUT.spinClockwiseButton, label: 'Clockwise ↻  E', value: 1 },
  ];
  for (const button of buttons) {
    const selected = spin === button.value;
    fillRoundedRect(
      ctx, button.rect.x, button.rect.y, button.rect.width, button.rect.height, 9,
      selected ? 'rgba(242, 183, 5, 0.25)' : 'rgba(8, 24, 40, 0.75)',
    );
    strokeRoundedRect(
      ctx, button.rect.x, button.rect.y, button.rect.width, button.rect.height, 9,
      selected ? PALETTE.accentGold : PALETTE.panelBorder, selected ? 2 : 1,
    );
    drawText(ctx, button.label, button.rect.x + button.rect.width / 2, button.rect.y + button.rect.height / 2, {
      font: '700 13px system-ui, sans-serif',
      align: 'center',
      color: selected ? PALETTE.accentGold : PALETTE.panelText,
    });
  }
  drawText(ctx, 'HANDLE', LAYOUT.spinCounterButton.x, LAYOUT.spinCounterButton.y - 12, {
    font: '800 11px system-ui, sans-serif',
    color: PALETTE.accentGold,
  });
}

function drawStaminaBar(ctx, view, barX, barY, barWidth) {
  drawText(ctx, 'SWEEP STAMINA', barX, barY - 4, {
    font: '800 11px system-ui, sans-serif',
    color: PALETTE.accentGold,
  });
  const stamina = clampNumber(view.stamina === undefined ? 1 : view.stamina, 0, 1);
  fillRoundedRect(ctx, barX, barY + 4, barWidth, 11, 5, 'rgba(8, 24, 40, 0.9)');
  if (stamina > 0.01) {
    const color = stamina > 0.35 ? PALETTE.accentTeal : PALETTE.danger;
    fillRoundedRect(ctx, barX, barY + 4, barWidth * stamina, 11, 5, color);
  }
  strokeRoundedRect(ctx, barX, barY + 4, barWidth, 11, 5, PALETTE.panelBorder);
}

function drawSidePanel(ctx, view) {
  const panel = LAYOUT.sidePanel;
  fillRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, 'rgba(19, 44, 70, 0.95)');
  strokeRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, PALETTE.panelBorder);

  drawText(ctx, 'STONES LEFT', panel.x + 18, panel.y + 18, {
    font: '800 11px system-ui, sans-serif',
    color: PALETTE.accentGold,
  });
  const match = view.match;
  ['red', 'yellow'].forEach((teamId, rowIndex) => {
    const y = panel.y + 42 + rowIndex * 30;
    drawText(ctx, TEAMS[teamId].displayName, panel.x + 18, y, {
      font: '700 13px system-ui, sans-serif',
    });
    if (match && match.hammerTeam === teamId) {
      drawHammerIcon(ctx, panel.x + 78, y, 0.7);
    }
    const remaining = match ? match.stonesRemaining[teamId] : 8;
    for (let i = 0; i < 8; i += 1) {
      const iconX = panel.x + 112 + i * 22;
      ctx.beginPath();
      ctx.arc(iconX, y, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = i < remaining ? TEAMS[teamId].handleColor : 'rgba(120, 150, 175, 0.25)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(220, 236, 247, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
      if (i < remaining) {
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(iconX - 5, y - 1.6, 10, 3.2);
      }
    }
  });

  if (view.commentary) {
    wrapText(ctx, view.commentary, panel.x + 18, panel.y + 92, panel.width - 36, 16, {
      font: 'italic 600 12.5px system-ui, sans-serif',
      color: PALETTE.panelMutedText,
      maxLines: 2,
    });
  }

  const buttons = [
    { rect: LAYOUT.muteButton, label: view.muted ? 'Unmute (M)' : 'Mute (M)' },
    { rect: LAYOUT.menuButton, label: 'Menu (Esc)' },
  ];
  for (const button of buttons) {
    fillRoundedRect(ctx, button.rect.x, button.rect.y, button.rect.width, button.rect.height, 9, 'rgba(8, 24, 40, 0.75)');
    strokeRoundedRect(ctx, button.rect.x, button.rect.y, button.rect.width, button.rect.height, 9, PALETTE.panelBorder);
    drawText(ctx, button.label, button.rect.x + button.rect.width / 2, button.rect.y + button.rect.height / 2, {
      font: '700 13px system-ui, sans-serif',
      align: 'center',
    });
  }
}

function wrapText(ctx, text, x, y, maximumWidth, lineHeight, options = {}) {
  ctx.font = options.font || '600 13px system-ui, sans-serif';
  ctx.fillStyle = options.color || PALETTE.panelText;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const words = text.split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    const trial = current ? `${current} ${word}` : word;
    if (ctx.measureText(trial).width > maximumWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = trial;
    }
  }
  if (current) lines.push(current);
  lines.slice(0, options.maxLines || 4).forEach((line, index) => {
    ctx.fillText(line, x, y + index * lineHeight);
  });
  return lines.length;
}

// End-of-end score panel: sits where the close-up window was, keeping
// the house itself fully visible for the counting-stone highlights.
function drawScorePanel(ctx, view) {
  const panel = LAYOUT.closeUp;
  fillRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, 'rgba(16, 42, 68, 0.98)');
  strokeRoundedRect(ctx, panel.x, panel.y, panel.width, panel.height, 12, PALETTE.accentGold, 2);
  drawText(ctx, view.scorePanel.headline, panel.x + panel.width / 2, panel.y + 44, {
    font: '800 27px system-ui, sans-serif',
    align: 'center',
    color: PALETTE.accentGold,
  });
  wrapText(ctx, view.scorePanel.detail, panel.x + 24, panel.y + 84, panel.width - 48, 19, {
    font: '600 14px system-ui, sans-serif',
    color: PALETTE.panelText,
    maxLines: 3,
  });
  if (view.winProbabilityLabel) {
    drawText(ctx, view.winProbabilityLabel, panel.x + panel.width / 2, panel.y + panel.height - 22, {
      font: '600 12px system-ui, sans-serif',
      align: 'center',
      color: PALETTE.panelMutedText,
    });
  }
}

function drawSettlementPanel(ctx, view) {
  const settlement = view.settlement;
  ctx.fillStyle = 'rgba(5, 16, 28, 0.72)';
  ctx.fillRect(0, LAYOUT.bannerY + LAYOUT.bannerHeight, CANVAS_WIDTH, CANVAS_HEIGHT - LAYOUT.bannerY - LAYOUT.bannerHeight);
  const panelWidth = 620;
  const panelHeight = 430;
  const panelX = (CANVAS_WIDTH - panelWidth) / 2;
  const panelY = 150;
  fillRoundedRect(ctx, panelX, panelY, panelWidth, panelHeight, 18, 'rgba(16, 42, 68, 0.98)');
  strokeRoundedRect(ctx, panelX, panelY, panelWidth, panelHeight, 18, PALETTE.accentGold, 2.4);

  drawText(ctx, settlement.headline, CANVAS_WIDTH / 2, panelY + 48, {
    font: '800 34px system-ui, sans-serif',
    align: 'center',
    color: PALETTE.accentGold,
  });
  drawText(ctx, settlement.scoreLine, CANVAS_WIDTH / 2, panelY + 92, {
    font: '800 25px system-ui, sans-serif',
    align: 'center',
  });

  // Per-end breakdown table.
  const match = view.match;
  if (match) {
    const rows = scoreboardRows(match);
    const columns = rows[0].cells.length;
    const cellWidth = 44;
    const tableWidth = 110 + columns * cellWidth + 60;
    const tableX = (CANVAS_WIDTH - tableWidth) / 2;
    let tableY = panelY + 132;
    for (let column = 0; column < columns; column += 1) {
      drawText(ctx, column < match.regulationEnds ? String(column + 1) : 'X',
        tableX + 110 + column * cellWidth + cellWidth / 2, tableY, {
          font: '700 12px system-ui, sans-serif',
          align: 'center',
          color: PALETTE.panelMutedText,
        });
    }
    drawText(ctx, 'TOT', tableX + 110 + columns * cellWidth + 30, tableY, {
      font: '800 12px system-ui, sans-serif',
      align: 'center',
      color: PALETTE.panelMutedText,
    });
    rows.forEach((row) => {
      tableY += 26;
      ctx.beginPath();
      ctx.arc(tableX + 12, tableY, 8, 0, Math.PI * 2);
      ctx.fillStyle = TEAMS[row.team].handleColor;
      ctx.fill();
      drawText(ctx, row.displayName, tableX + 28, tableY, {
        font: '700 15px system-ui, sans-serif',
      });
      row.cells.forEach((cell, column) => {
        drawText(ctx, cell, tableX + 110 + column * cellWidth + cellWidth / 2, tableY, {
          font: '700 15px system-ui, sans-serif',
          align: 'center',
        });
      });
      drawText(ctx, String(row.total), tableX + 110 + columns * cellWidth + 30, tableY, {
        font: '800 17px system-ui, sans-serif',
        align: 'center',
        color: PALETTE.accentGold,
      });
    });
  }

  let storyY = panelY + 252;
  for (const line of settlement.storyLines || []) {
    drawText(ctx, line, CANVAS_WIDTH / 2, storyY, {
      font: '600 14.5px system-ui, sans-serif',
      align: 'center',
      color: PALETTE.panelMutedText,
    });
    storyY += 24;
  }

  const button = LAYOUT.rematchButton;
  fillRoundedRect(ctx, button.x, button.y, button.width, button.height, 13, PALETTE.accentGold);
  drawText(ctx, 'Play Again', button.x + button.width / 2, button.y + button.height / 2, {
    font: '800 20px system-ui, sans-serif',
    align: 'center',
    color: '#231a00',
  });
  drawText(ctx, 'or press Enter · Esc for menu', CANVAS_WIDTH / 2, button.y + button.height + 22, {
    font: '600 12px system-ui, sans-serif',
    align: 'center',
    color: PALETTE.panelMutedText,
  });
}

function drawPausedOverlay(ctx) {
  ctx.fillStyle = 'rgba(5, 16, 28, 0.6)';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
  drawText(ctx, 'Paused', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 - 16, {
    font: '800 40px system-ui, sans-serif',
    align: 'center',
  });
  drawText(ctx, 'Press P to resume · Esc for menu', CANVAS_WIDTH / 2, CANVAS_HEIGHT / 2 + 26, {
    font: '600 16px system-ui, sans-serif',
    align: 'center',
    color: PALETTE.panelMutedText,
  });
}
