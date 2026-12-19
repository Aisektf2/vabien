import {
  groundHeightAtXZ,
  isLineBlockedByBuildingXZ,
  latToZ,
  lngToX,
} from './geo';
import type { Pedestrian } from './types';

export const AUTO_AIM_MIN_RANGE_M = 1.2;
export const AUTO_AIM_MAX_RANGE_M = 38.0;
export const AUTO_AIM_MAX_CONE_RAD = 0.56; // ~32 deg half-angle from crosshair ray
export const AUTO_AIM_BREAK_STICK_THRESHOLD = 0.12;
export const AUTO_AIM_ANGLE_WEIGHT = 0.62;
export const AUTO_AIM_DIST_WEIGHT = 0.38;
export const AUTO_AIM_ACTIVE_COMBAT_BONUS = 0.28;
export const AUTO_AIM_POLICE_BONUS = 0.18;
export const AUTO_AIM_RELEASE_MIN_COS = 0.08; // ~85 deg retention while locked
// Targets center-mass torso (0.34m below weapons.ts headshot threshold of pgy + 1.32)
export const AUTO_AIM_BODY_HEIGHT_OFFSET_M = 0.98;

export interface AutoAimState {
  active: boolean;
  targetId: string | null;
  disabledUntilReAim: boolean;
  wasAiming: boolean;
}

export function createAutoAimState(): AutoAimState {
  return {
    active: false,
    targetId: null,
    disabledUntilReAim: false,
    wasAiming: false,
  };
}

export interface AutoAimTargetResult {
  ped: Pedestrian;
  targetX: number;
  targetY: number;
  targetZ: number;
  distanceM: number;
  angleRad: number;
  score: number;
}

export interface AutoAimCameraBasis {
  camX: number;
  camY: number;
  camZ: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
}

export interface AutoAimStepInput {
  isAiming: boolean;
  eligibleDevice: boolean;
  rightStickX: number;
  rightStickY: number;
  manualBreak?: boolean;
  shooterX: number;
  shooterY: number;
  shooterZ: number;
  chaseCamYaw: number;
  userOrbitOffset: number;
  cameraPitch: number;
  pitchBias?: number;
  cam: AutoAimCameraBasis;
  peds: ReadonlyArray<Pedestrian>;
  dt: number;
  maxRangeM?: number;
  maxConeRad?: number;
  isLineBlockedFn?: (ax: number, az: number, bx: number, bz: number, clearance?: number) => boolean;
  groundHeightFn?: (x: number, z: number) => number;
}

export interface AutoAimStepOutput {
  applied: boolean;
  targetId: string | null;
  targetX: number;
  targetY: number;
  targetZ: number;
  nextUserOrbitOffset: number;
  nextCameraPitch: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function normalizeAngle(a: number): number {
  if (!Number.isFinite(a)) return 0;
  if (a > -Math.PI && a <= Math.PI) return a;
  const twoPi = Math.PI * 2;
  let r = ((a + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (r <= -Math.PI) r += twoPi;
  return r;
}

/**
 * Returns true for any living NPC eligible for auto-aim lock-on.
 * Active combatants and police receive strong scoring priority over civilians.
 */
export function isAutoAimValidTargetPed(ped: Pedestrian): boolean {
  return ped.state !== 'ko' && (ped.hp === undefined || ped.hp > 0);
}

/**
 * Returns true for hostile enemy targets (active combatants or police officers).
 */
export function isAutoAimEnemyPed(ped: Pedestrian): boolean {
  return isAutoAimValidTargetPed(ped) && (ped.state === 'combat' || ped.role === 'police');
}

function getPedBodyPos(
  ped: Pedestrian,
  groundHeightFn: (x: number, z: number) => number
): { x: number; y: number; z: number } {
  const x = lngToX(ped.lng);
  const z = latToZ(ped.lat);
  const y = groundHeightFn(x, z) + 0.14 + AUTO_AIM_BODY_HEIGHT_OFFSET_M;
  return { x, y, z };
}

/**
 * Scores and selects the best living, unobstructed NPC combining distance from shooter,
 * angular correlation with the crosshair direction, and threat priority (combat > police > civilian).
 */
export function selectAutoAimTarget(
  shooterX: number,
  shooterY: number,
  shooterZ: number,
  cam: AutoAimCameraBasis,
  peds: ReadonlyArray<Pedestrian>,
  opts?: {
    minRangeM?: number;
    maxRangeM?: number;
    maxConeRad?: number;
    isLineBlockedFn?: (ax: number, az: number, bx: number, bz: number, clearance?: number) => boolean;
    groundHeightFn?: (x: number, z: number) => number;
  }
): AutoAimTargetResult | null {
  const minRangeM = opts?.minRangeM ?? AUTO_AIM_MIN_RANGE_M;
  const maxRangeM = opts?.maxRangeM ?? AUTO_AIM_MAX_RANGE_M;
  const maxConeRad = opts?.maxConeRad ?? AUTO_AIM_MAX_CONE_RAD;
  const isBlocked = opts?.isLineBlockedFn ?? isLineBlockedByBuildingXZ;
  const gHeight = opts?.groundHeightFn ?? groundHeightAtXZ;

  const fwdLen = Math.hypot(cam.fwdX, cam.fwdY, cam.fwdZ) || 1;
  const fdx = cam.fwdX / fwdLen;
  const fdy = cam.fwdY / fwdLen;
  const fdz = cam.fwdZ / fwdLen;

  let best: AutoAimTargetResult | null = null;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (!isAutoAimValidTargetPed(ped)) continue;

    const pos = getPedBodyPos(ped, gHeight);
    const distM = Math.hypot(pos.x - shooterX, pos.y - shooterY, pos.z - shooterZ);
    if (distM < minRangeM || distM > maxRangeM) continue;

    const cx = pos.x - cam.camX;
    const cy = pos.y - cam.camY;
    const cz = pos.z - cam.camZ;
    const camDist = Math.hypot(cx, cy, cz);
    if (camDist < 0.8) continue;

    const cosAngle = clamp((cx * fdx + cy * fdy + cz * fdz) / camDist, -1, 1);
    const angleRad = Math.acos(cosAngle);
    if (angleRad > maxConeRad) continue;

    const angleNorm = angleRad / maxConeRad;
    const distNorm = clamp((distM - minRangeM) / Math.max(1, maxRangeM - minRangeM), 0, 1);
    const priorityBonus =
      ped.state === 'combat'
        ? AUTO_AIM_ACTIVE_COMBAT_BONUS
        : ped.role === 'police'
        ? AUTO_AIM_POLICE_BONUS
        : 0;
    const score =
      angleNorm * AUTO_AIM_ANGLE_WEIGHT +
      distNorm * AUTO_AIM_DIST_WEIGHT -
      priorityBonus;

    if (best && score >= best.score) continue;

    if (isBlocked(shooterX, shooterZ, pos.x, pos.z, 0.5)) continue;

    best = {
      ped,
      targetX: pos.x,
      targetY: pos.y,
      targetZ: pos.z,
      distanceM: distM,
      angleRad,
      score,
    };
  }

  return best;
}

/**
 * Advances the hard lock-on auto-aim state machine:
 * - Acquires the best living NPC (priority: combat > police > civilian, balanced by distance & crosshair alignment).
 * - Locks dead-center onto the NPC's body torso (well below headshot threshold) and continuously follows them.
 * - Moving the right stick (or intentional manual look break) immediately disables auto-aim until releasing and re-aiming.
 */
export function stepAutoAim(
  state: AutoAimState,
  input: AutoAimStepInput
): AutoAimStepOutput {
  const { isAiming, eligibleDevice, rightStickX, rightStickY, manualBreak } = input;

  if (!isAiming || !eligibleDevice) {
    state.active = false;
    state.targetId = null;
    state.disabledUntilReAim = false;
    state.wasAiming = isAiming;
    return {
      applied: false,
      targetId: null,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      nextUserOrbitOffset: input.userOrbitOffset,
      nextCameraPitch: input.cameraPitch,
    };
  }

  if (!state.wasAiming) {
    state.disabledUntilReAim = false;
    state.targetId = null;
    state.wasAiming = true;
  }

  if (
    manualBreak ||
    Math.hypot(rightStickX, rightStickY) > AUTO_AIM_BREAK_STICK_THRESHOLD
  ) {
    state.disabledUntilReAim = true;
    state.active = false;
    state.targetId = null;
    return {
      applied: false,
      targetId: null,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      nextUserOrbitOffset: input.userOrbitOffset,
      nextCameraPitch: input.cameraPitch,
    };
  }

  if (state.disabledUntilReAim) {
    state.active = false;
    state.targetId = null;
    return {
      applied: false,
      targetId: null,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      nextUserOrbitOffset: input.userOrbitOffset,
      nextCameraPitch: input.cameraPitch,
    };
  }

  const maxRangeM = input.maxRangeM ?? AUTO_AIM_MAX_RANGE_M;
  const maxConeRad = input.maxConeRad ?? AUTO_AIM_MAX_CONE_RAD;
  const isBlocked = input.isLineBlockedFn ?? isLineBlockedByBuildingXZ;
  const gHeight = input.groundHeightFn ?? groundHeightAtXZ;

  let targetX = 0;
  let targetY = 0;
  let targetZ = 0;
  let foundTargetId: string | null = null;

  // Strongly retain the locked NPC as long as alive, in extended range, and unobstructed.
  // If the locked NPC dies, goes KO, or despawns, disable auto-aim until the player re-aims
  // instead of automatically snapping onto another person.
  if (state.targetId) {
    const locked = input.peds.find((p) => p.id === state.targetId) ?? null;
    if (!locked || !isAutoAimValidTargetPed(locked)) {
      state.disabledUntilReAim = true;
      state.active = false;
      state.targetId = null;
      return {
        applied: false,
        targetId: null,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        nextUserOrbitOffset: input.userOrbitOffset,
        nextCameraPitch: input.cameraPitch,
      };
    }

    const pos = getPedBodyPos(locked, gHeight);
    const distM = Math.hypot(
      pos.x - input.shooterX,
      pos.y - input.shooterY,
      pos.z - input.shooterZ
    );
    const cx = pos.x - input.cam.camX;
    const cy = pos.y - input.cam.camY;
    const cz = pos.z - input.cam.camZ;
    const camDist = Math.hypot(cx, cy, cz);
    const fwdLen = Math.hypot(input.cam.fwdX, input.cam.fwdY, input.cam.fwdZ) || 1;
    const cosAngle =
      camDist > 0.8
        ? (cx * input.cam.fwdX + cy * input.cam.fwdY + cz * input.cam.fwdZ) / (camDist * fwdLen)
        : -1;
    if (
      distM >= AUTO_AIM_MIN_RANGE_M &&
      distM <= maxRangeM * 1.15 &&
      cosAngle >= AUTO_AIM_RELEASE_MIN_COS &&
      !isBlocked(input.shooterX, input.shooterZ, pos.x, pos.z, 0.5)
    ) {
      foundTargetId = locked.id;
      targetX = pos.x;
      targetY = pos.y;
      targetZ = pos.z;
    }
  }

  if (!foundTargetId) {
    const picked = selectAutoAimTarget(
      input.shooterX,
      input.shooterY,
      input.shooterZ,
      input.cam,
      input.peds,
      {
        maxRangeM,
        maxConeRad,
        isLineBlockedFn: isBlocked,
        groundHeightFn: gHeight,
      }
    );
    if (picked) {
      foundTargetId = picked.ped.id;
      targetX = picked.targetX;
      targetY = picked.targetY;
      targetZ = picked.targetZ;
    }
  }

  if (!foundTargetId) {
    state.active = false;
    state.targetId = null;
    return {
      applied: false,
      targetId: null,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      nextUserOrbitOffset: input.userOrbitOffset,
      nextCameraPitch: input.cameraPitch,
    };
  }

  state.active = true;
  state.targetId = foundTargetId;

  // Compute orbit angles directly from shooter -> target to eliminate shoulder-offset parallax oscillation
  const dx = targetX - input.shooterX;
  const dy = targetY - input.shooterY;
  const dz = targetZ - input.shooterZ;
  const horiz = Math.hypot(dx, dz);

  const desiredYaw = Math.atan2(dz, dx);
  const nextUserOrbitOffset = normalizeAngle(desiredYaw - input.chaseCamYaw);
  const pitchBias = input.pitchBias ?? 0;
  const nextCameraPitch = clamp(
    -Math.atan2(dy, Math.max(0.001, horiz)) - pitchBias,
    -0.65,
    0.85
  );

  return {
    applied: true,
    targetId: foundTargetId,
    targetX,
    targetY,
    targetZ,
    nextUserOrbitOffset,
    nextCameraPitch,
  };
}
