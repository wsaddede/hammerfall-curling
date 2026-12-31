// shots.js — Fixed screenshot scenes for Hammerfall Curling.
// Responsibility: build the four deterministic ?shot= compositions
// (cover, sweep, takeout, score) with hand-placed stones, banners and
// props so every system of the game is visible in a still frame.
// Normal play never touches this module.

import { ICE } from './config.js';
import { createStone } from './physics.js';
import { createMatchState } from './rules.js';

function placeStone(team, x, y, options = {}) {
  const stone = createStone(team, x, y);
  stone.state = options.state || 'rest';
  stone.vx = options.vx || 0;
  stone.vy = options.vy || 0;
  stone.spin = options.spin || 0;
  stone.handleAngle = options.handleAngle ?? (team === 'red' ? 0.6 : 2.4);
  stone.deliveredThisShot = Boolean(options.deliveredThisShot);
  if (options.trail) stone.trail = options.trail;
  return stone;
}

function curvedTrailPoints(startX, startY, endX, endY, bend, count = 26) {
  const points = [];
  for (let i = 0; i < count; i += 1) {
    const t = i / (count - 1);
    const x = startX + (endX - startX) * t;
    const y = startY + (endY - startY) * t + Math.sin(t * Math.PI) * bend;
    points.push({ x, y });
  }
  return points;
}

function buildCoverScene() {
  const match = createMatchState({ regulationEnds: 4, firstHammerTeam: 'yellow' });
  match.currentEnd = 3;
  match.hammerTeam = 'red';
  match.endScores = [
    { end: 1, red: 2, yellow: 0, scoringTeam: 'red', blank: false, hammerTeam: 'yellow', label: 'End 1' },
    { end: 2, red: 0, yellow: 2, scoringTeam: 'yellow', blank: false, hammerTeam: 'yellow', label: 'End 2' },
  ];
  match.totals = { red: 2, yellow: 2 };
  match.stonesThrownThisEnd = 9;
  match.stonesRemaining = { red: 4, yellow: 3 };

  // The upper lane is left open so the aiming arc visibly bends around
  // the centre guard and into the house without touching anything.
  const stones = [
    placeStone('yellow', 712, ICE.centerY, { handleAngle: 1.2 }),
    placeStone('red', 740, 104, { handleAngle: 2.9 }),
    placeStone('red', 766, 300, { handleAngle: 0.2 }),
    placeStone('red', 820, 292, { handleAngle: 4.1 }),
    placeStone('yellow', 896, 272, { handleAngle: 5.3 }),
    placeStone('red', 950, 196, { handleAngle: 1.7 }),
    placeStone('yellow', 990, 238, { handleAngle: 3.4 }),
    placeStone('yellow', 1024, 168, { handleAngle: 0.9 }),
    placeStone('red', 1052, 226, { handleAngle: 2.2 }),
  ];

  return {
    name: 'cover',
    match,
    stones,
    bannerText: 'End 3 · Red to throw — draw around the centre guard',
    tacticLabel: 'Red: Draw',
    showAim: true,
    // Wide line outside the centre guard, clockwise handle curling back
    // toward the button: one smooth dashed arc, no kink.
    aimAngleRadians: Math.atan2(104 - ICE.centerY, ICE.houseCenterX - ICE.hackX),
    power: 31,
    spin: 1,
    brush: null,
    sweepTrail: curvedTrailPoints(520, 262, 872, 222, -26, 34),
    highlightSerials: [],
    velocityLines: [],
    impactEffects: [],
    showCloseUp: true,
    commentary: 'Aurora over the arena, tied match, hammer with Red.',
  };
}

function buildSweepScene() {
  const match = createMatchState({ regulationEnds: 4, firstHammerTeam: 'red' });
  match.currentEnd = 2;
  match.hammerTeam = 'yellow';
  match.endScores = [
    { end: 1, red: 1, yellow: 0, scoringTeam: 'red', blank: false, hammerTeam: 'red', label: 'End 1' },
  ];
  match.totals = { red: 1, yellow: 0 };
  match.stonesThrownThisEnd = 7;
  match.stonesRemaining = { red: 4, yellow: 5 };

  const slidingTrail = curvedTrailPoints(ICE.hackX, ICE.centerY, 636, 242, 30, 30);
  const stones = [
    placeStone('yellow', 728, 168),
    placeStone('yellow', 952, 196),
    placeStone('red', 1006, 248),
    placeStone('yellow', 1038, 172),
    placeStone('red', 636, 242, {
      state: 'sliding',
      vx: 205,
      vy: 26,
      spin: 1,
      deliveredThisShot: true,
      trail: slidingTrail,
      handleAngle: 1.1,
    }),
  ];

  return {
    name: 'sweep',
    match,
    stones,
    bannerText: 'Sweep! Hold the line — brush work carries the draw',
    tacticLabel: 'Red: Draw · Sweeping',
    showAim: false,
    aimAngleRadians: 0,
    power: 30,
    spin: 1,
    brush: { x: 694, y: 228, active: true, stamina: 0.72, team: 'red' },
    sweepTrail: curvedTrailPoints(430, 232, 692, 226, 12, 30),
    highlightSerials: [],
    velocityLines: [],
    impactEffects: [],
    showCloseUp: true,
    commentary: 'The brush is down early — this draw needs every metre.',
  };
}

function buildTakeoutScene() {
  const match = createMatchState({ regulationEnds: 4, firstHammerTeam: 'yellow' });
  match.currentEnd = 4;
  match.hammerTeam = 'red';
  match.endScores = [
    { end: 1, red: 0, yellow: 2, scoringTeam: 'yellow', blank: false, hammerTeam: 'yellow', label: 'End 1' },
    { end: 2, red: 2, yellow: 0, scoringTeam: 'red', blank: false, hammerTeam: 'red', label: 'End 2' },
    { end: 3, red: 1, yellow: 0, scoringTeam: 'red', blank: false, hammerTeam: 'yellow', label: 'End 3' },
  ];
  match.totals = { red: 3, yellow: 2 };
  match.stonesThrownThisEnd = 13;
  match.stonesRemaining = { red: 2, yellow: 1 };

  const struckTrail = curvedTrailPoints(948, 208, 1012, 302, 10, 14);
  const stones = [
    placeStone('yellow', 706, ICE.centerY),
    placeStone('red', 902, 150),
    placeStone('yellow', 1018, 158),
    placeStone('red', 966, 258, {
      state: 'sliding',
      vx: 96,
      vy: 58,
      spin: 0.4,
      deliveredThisShot: true,
      handleAngle: 2.0,
    }),
    // The struck yellow stone is already flying toward the side boards,
    // well clear of the striker, with speed lines trailing behind it.
    placeStone('yellow', 1014, 306, {
      state: 'sliding',
      vx: 128,
      vy: 238,
      spin: -0.8,
      trail: struckTrail,
      handleAngle: 4.4,
    }),
  ];

  return {
    name: 'takeout',
    match,
    stones,
    bannerText: 'Takeout! Yellow is driven to the boards',
    tacticLabel: 'Red: Takeout',
    showAim: false,
    aimAngleRadians: 0,
    power: 74,
    spin: 0,
    brush: null,
    sweepTrail: [],
    highlightSerials: [],
    velocityLines: [
      { x1: 1002, y1: 282, x2: 972, y2: 228 },
      { x1: 1024, y1: 288, x2: 1000, y2: 232 },
      { x1: 1044, y1: 296, x2: 1026, y2: 238 },
      { x1: 940, y1: 244, x2: 884, y2: 226 },
      { x1: 946, y1: 268, x2: 892, y2: 258 },
    ],
    // Frozen at peak impact: shockwave and ice chips mid-bloom.
    impactEffects: [
      { x: 990, y: 282, age: 0.34, life: 0.85, power: 1.45, seed: 4242 },
    ],
    freezeFrame: true,
    freezeLabel: 'TAKEOUT',
    showCloseUp: true,
    commentary: 'Full weight, dead centre — that is how you clear a house.',
  };
}

function buildScoreScene() {
  const match = createMatchState({ regulationEnds: 4, firstHammerTeam: 'red' });
  match.currentEnd = 2;
  match.hammerTeam = 'yellow';
  match.endScores = [
    { end: 1, red: 0, yellow: 1, scoringTeam: 'yellow', blank: false, hammerTeam: 'red', label: 'End 1' },
    { end: 2, red: 2, yellow: 0, scoringTeam: 'red', blank: false, hammerTeam: 'yellow', label: 'End 2' },
  ];
  match.totals = { red: 2, yellow: 1 };
  match.stonesThrownThisEnd = 16;
  match.stonesRemaining = { red: 0, yellow: 0 };

  const countingOne = placeStone('red', 950, 192);
  const countingTwo = placeStone('red', 986, 228);
  const stones = [
    placeStone('yellow', 714, ICE.centerY),
    placeStone('red', 756, 150),
    placeStone('yellow', 884, 262),
    countingOne,
    countingTwo,
    placeStone('yellow', 1030, 176),
    placeStone('yellow', 1064, 248),
    placeStone('red', 918, 140),
  ];

  return {
    name: 'score',
    match,
    stones,
    bannerText: 'Red scores 2 — steal against the hammer',
    tacticLabel: 'End 2 complete',
    showAim: false,
    aimAngleRadians: 0,
    power: 0,
    spin: 1,
    brush: null,
    sweepTrail: [],
    highlightSerials: [countingOne.serial, countingTwo.serial],
    velocityLines: [],
    showCloseUp: false,
    scorePanel: {
      headline: 'Red scores 2',
      detail: 'Two red stones inside Yellow\u2019s best. Hammer passes to Yellow.',
    },
    commentary: 'A steal of two, and the momentum swings to Red.',
  };
}

export function buildShotScene(shotName) {
  switch (shotName) {
    case 'cover':
      return buildCoverScene();
    case 'sweep':
      return buildSweepScene();
    case 'takeout':
      return buildTakeoutScene();
    case 'score':
      return buildScoreScene();
    default:
      return null;
  }
}

export function parseShotParameter(searchText) {
  const params = new URLSearchParams(searchText || '');
  const shot = params.get('shot');
  return ['cover', 'sweep', 'takeout', 'score'].includes(shot) ? shot : null;
}
