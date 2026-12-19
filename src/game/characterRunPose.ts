export interface CharacterRunPoseOutput {
  bodyPosY: number;
  bodyRotX: number;
  bodyRotY: number;
  bodyRotZ: number;
  headRotX: number;
  headRotY: number;
  headRotZ: number;
  legLRotX: number;
  legLRotZ: number;
  legRRotX: number;
  legRRotZ: number;
  kneeLRotX: number;
  kneeLRotZ: number;
  kneeRRotX: number;
  kneeRRotZ: number;
  armLRotX: number;
  armLRotZ: number;
  armRRotX: number;
  armRRotZ: number;
  elbowLRotY: number;
  elbowLRotZ: number;
  elbowRRotY: number;
  elbowRRotZ: number;
}

export interface LocomotionGaitOutput {
  movingRatio: number;
  runBlend: number;
}

export function createCharacterRunPoseScratch(): CharacterRunPoseOutput {
  return {
    bodyPosY: 0,
    bodyRotX: 0,
    bodyRotY: 0,
    bodyRotZ: 0,
    headRotX: 0,
    headRotY: 0,
    headRotZ: 0,
    legLRotX: 0,
    legLRotZ: 0,
    legRRotX: 0,
    legRRotZ: 0,
    kneeLRotX: 0,
    kneeLRotZ: 0,
    kneeRRotX: 0,
    kneeRRotZ: 0,
    armLRotX: 0,
    armLRotZ: 0,
    armRRotX: 0,
    armRRotZ: 0,
    elbowLRotY: 0,
    elbowLRotZ: 0,
    elbowRRotY: 0,
    elbowRRotZ: 0,
  };
}

export function createLocomotionGaitScratch(): LocomotionGaitOutput {
  return {
    movingRatio: 0,
    runBlend: 0,
  };
}

const _walkScratch = createCharacterRunPoseScratch();
const _runScratch = createCharacterRunPoseScratch();

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function zeroPose(out: CharacterRunPoseOutput): CharacterRunPoseOutput {
  out.bodyPosY = 0;
  out.bodyRotX = 0;
  out.bodyRotY = 0;
  out.bodyRotZ = 0;
  out.headRotX = 0;
  out.headRotY = 0;
  out.headRotZ = 0;
  out.legLRotX = 0;
  out.legLRotZ = 0;
  out.legRRotX = 0;
  out.legRRotZ = 0;
  out.kneeLRotX = 0;
  out.kneeLRotZ = 0;
  out.kneeRRotX = 0;
  out.kneeRRotZ = 0;
  out.armLRotX = 0;
  out.armLRotZ = 0;
  out.armRRotX = 0;
  out.armRRotZ = 0;
  out.elbowLRotY = 0;
  out.elbowLRotZ = 0;
  out.elbowRRotY = 0;
  out.elbowRRotZ = 0;
  return out;
}

function lerpPose(
  a: CharacterRunPoseOutput,
  b: CharacterRunPoseOutput,
  t: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const k = 1 - t;
  out.bodyPosY = a.bodyPosY * k + b.bodyPosY * t;
  out.bodyRotX = a.bodyRotX * k + b.bodyRotX * t;
  out.bodyRotY = a.bodyRotY * k + b.bodyRotY * t;
  out.bodyRotZ = a.bodyRotZ * k + b.bodyRotZ * t;
  out.headRotX = a.headRotX * k + b.headRotX * t;
  out.headRotY = a.headRotY * k + b.headRotY * t;
  out.headRotZ = a.headRotZ * k + b.headRotZ * t;
  out.legLRotX = a.legLRotX * k + b.legLRotX * t;
  out.legLRotZ = a.legLRotZ * k + b.legLRotZ * t;
  out.legRRotX = a.legRRotX * k + b.legRRotX * t;
  out.legRRotZ = a.legRRotZ * k + b.legRRotZ * t;
  out.kneeLRotX = a.kneeLRotX * k + b.kneeLRotX * t;
  out.kneeLRotZ = a.kneeLRotZ * k + b.kneeLRotZ * t;
  out.kneeRRotX = a.kneeRRotX * k + b.kneeRRotX * t;
  out.kneeRRotZ = a.kneeRRotZ * k + b.kneeRRotZ * t;
  out.armLRotX = a.armLRotX * k + b.armLRotX * t;
  out.armLRotZ = a.armLRotZ * k + b.armLRotZ * t;
  out.armRRotX = a.armRRotX * k + b.armRRotX * t;
  out.armRRotZ = a.armRRotZ * k + b.armRRotZ * t;
  out.elbowLRotY = a.elbowLRotY * k + b.elbowLRotY * t;
  out.elbowLRotZ = a.elbowLRotZ * k + b.elbowLRotZ * t;
  out.elbowRRotY = a.elbowRRotY * k + b.elbowRRotY * t;
  out.elbowRRotZ = a.elbowRRotZ * k + b.elbowRRotZ * t;
  return out;
}

/**
 * Maps current character ground speed (driven smoothly by joystick analog magnitude + sprint state)
 * into continuous movingRatio and walk-to-run blend factor without any abrupt threshold pops.
 */
export function computeLocomotionGaitInPlace(
  speed: number,
  out: LocomotionGaitOutput
): LocomotionGaitOutput {
  const s = speed > 0 ? speed : 0;
  out.movingRatio = clamp01(s / 4.0);
  // 0..3.3 m/s (gentle to brisk walk): pure walk animation (runBlend = 0)
  // 3.3..6.7 m/s (full stick / accelerating to sprint): smoothstep transition into full run
  out.runBlend = smoothstep01((s - 3.3) / 3.4);
  return out;
}

/**
 * Separate, relaxed walking animation with natural heel-to-toe knee bending,
 * straight-tracking legs, gentle low arm swing, and calm upright torso bob.
 */
export function computeCharacterWalkPoseInPlace(
  walkPhase: number,
  movingRatio: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const s = Math.sin(walkPhase);
  const c = Math.cos(walkPhase);

  const fwdLegL = Math.max(0, s);
  const backLegL = Math.max(0, -s);
  const fwdLegR = Math.max(0, -s);
  const backLegR = Math.max(0, s);

  // Clean straight-ahead stride (zero sideways leg/foot flare)
  out.legLRotZ = (fwdLegL * 0.40 - backLegL * 0.34) * move;
  out.legRRotZ = (fwdLegR * 0.40 - backLegR * 0.34) * move;
  out.legLRotX = 0;
  out.legRRotX = 0;

  // Soft natural knee bend during swing-through, nearly straight at forward heel strike
  out.kneeLRotZ = -(Math.max(0, -c) * 0.46 + backLegL * 0.14) * move;
  out.kneeRRotZ = -(Math.max(0, c) * 0.46 + backLegR * 0.14) * move;
  out.kneeLRotX = 0;
  out.kneeRRotX = 0;

  // Relaxed low arm swing opposing legs with gentle elbow softness
  out.armLRotZ = -s * 0.34 * move;
  out.armRRotZ = s * 0.34 * move;
  out.armLRotX = 0;
  out.armRRotX = 0;
  out.elbowLRotZ = (0.14 + 0.18 * Math.max(0, -s)) * move;
  out.elbowRRotZ = (0.14 + 0.18 * Math.max(0, s)) * move;
  out.elbowLRotY = 0;
  out.elbowRRotY = 0;

  // Calm double-frequency vertical bob and subtle natural torso counter-rotation (no side wobble)
  out.bodyPosY = Math.abs(s) * 0.032 * move;
  out.bodyRotZ = -0.02 * move;
  out.bodyRotY = s * 0.065 * move;
  out.bodyRotX = 0;

  out.headRotZ = 0.018 * move;
  out.headRotY = -out.bodyRotY * 0.7;
  out.headRotX = 0;

  return out;
}

/**
 * Distinct running animation matching the user's reference videos:
 * - Upright, bouncy torso with lively shoulder counter-twist and subtle side rock.
 * - Compact forward thigh drive paired with a high rear heel curl (butt-kick)
 *   tracking cleanly behind the body (minimal outward foot flare).
 * - Tightly bent arms pumping high toward the upper chest on the forward swing
 *   and flaring the elbows slightly outward on the backswing.
 *
 * CharacterRig local axes: +X forward, +Y up, +Z right (-Z left).
 */
export function computeCharacterRunCyclePoseInPlace(
  walkPhase: number,
  movingRatio: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const s = Math.sin(walkPhase);
  const c = Math.cos(walkPhase);

  const fwdLegL = Math.max(0, s);
  const backLegL = Math.max(0, -s);
  const fwdLegR = Math.max(0, -s);
  const backLegR = Math.max(0, s);

  // Recovery pulse peaks while the leg is pulling up behind the hip
  const kickCurlL = Math.min(1.08, Math.pow(backLegL, 0.72) * 0.85 + Math.max(0, -c) * 0.25);
  const kickCurlR = Math.min(1.08, Math.pow(backLegR, 0.72) * 0.85 + Math.max(0, c) * 0.25);

  // Compact forward thigh stride + modest rear extension tracking straight forward/back
  out.legLRotZ = (fwdLegL * 0.58 - backLegL * 0.48) * move;
  out.legRRotZ = (fwdLegR * 0.58 - backLegR * 0.48) * move;
  out.legLRotX = 0;
  out.legRRotX = 0;

  // High butt-kick knee curl behind, compact bend in front
  out.kneeLRotZ = -(kickCurlL * 1.92 + fwdLegL * 0.62) * move;
  out.kneeRRotZ = -(kickCurlR * 1.92 + fwdLegR * 0.62) * move;

  // Very slight natural alignment (feet stay straight behind instead of flaring out to the sides)
  const footFlare = 0.045 * move;
  out.kneeLRotX = kickCurlL * footFlare;
  out.kneeRRotX = -kickCurlR * footFlare;

  // Arm swing opposes legs
  const fwdArmL = Math.max(0, -s);
  const backArmL = Math.max(0, s);
  const fwdArmR = Math.max(0, s);
  const backArmR = Math.max(0, -s);

  out.armLRotZ = (fwdArmL * 0.72 - backArmL * 0.90) * move;
  out.armRRotZ = (fwdArmR * 0.72 - backArmR * 0.90) * move;

  // Backswing flares elbow outward; forward swing tucks hand playfully toward chest
  out.armLRotX = (0.28 * backArmL - 0.14 * fwdArmL) * move;
  out.armRRotX = -(0.28 * backArmR - 0.14 * fwdArmR) * move;

  // Tightly bent elbows (~95–112 deg) pumping up near chest on forward swing
  const elbowBase = 1.12 * move;
  const elbowPumpAmp = 0.74 * move;
  out.elbowLRotZ = elbowBase + fwdArmL * elbowPumpAmp;
  out.elbowRRotZ = elbowBase + fwdArmR * elbowPumpAmp;

  // Forearms angle gently inward toward upper chest centerline on forward pump
  const forearmInward = 0.28 * move;
  out.elbowLRotY = -fwdArmL * forearmInward;
  out.elbowRRotY = fwdArmR * forearmInward;

  // Upright torso with springy vertical bounce, counter-twist, and subtle side rock
  const bounceCurve = Math.pow(Math.abs(s), 0.78);
  out.bodyPosY = bounceCurve * 0.125 * move;

  const doubleFreq = Math.cos(walkPhase * 2);
  out.bodyRotZ = -(0.085 + 0.02 * doubleFreq) * move;
  out.bodyRotY = s * 0.26 * move;
  out.bodyRotX = 0;

  // Stabilize head upright looking straight ahead with gentle buoyant bob
  out.headRotZ = (0.075 + 0.015 * doubleFreq) * move;
  out.headRotY = -out.bodyRotY * 0.65;
  out.headRotX = 0;

  return out;
}

/**
 * Zero-GC blended locomotion pose that smoothly interpolates between the separate walk cycle
 * and the reference-video running cycle based on runBlend (0 = pure walk, 1 = full run).
 */
export function computeCharacterRunPoseInPlace(
  walkPhase: number,
  movingRatio: number,
  runBlend: number,
  out: CharacterRunPoseOutput
): CharacterRunPoseOutput {
  const move = clamp01(movingRatio);
  if (move === 0) return zeroPose(out);

  const blend = smoothstep01(runBlend);
  if (blend === 0) {
    return computeCharacterWalkPoseInPlace(walkPhase, move, out);
  }
  if (blend === 1) {
    return computeCharacterRunCyclePoseInPlace(walkPhase, move, out);
  }

  computeCharacterWalkPoseInPlace(walkPhase, move, _walkScratch);
  computeCharacterRunCyclePoseInPlace(walkPhase, move, _runScratch);
  return lerpPose(_walkScratch, _runScratch, blend, out);
}
