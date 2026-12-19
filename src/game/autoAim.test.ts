import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAutoAimState,
  selectAutoAimTarget,
  stepAutoAim,
} from './autoAim';
import { CALDAS_URBAN_BOUNDS, metersXZToLatLng } from './geo';
import { setPedReactionDialogue } from './pedDialogue';
import { resolveCollisions } from './physics';
import { RN_PELVIS, stepRagdoll } from './ragdollPhysics';
import { createInitialPlayer } from './worldInit';
import type { Pedestrian, Vehicle } from './types';

function makePedAtXZ(
  id: string,
  x: number,
  z: number,
  overrides: Partial<Pedestrian> = {}
): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    role: 'police',
    state: 'combat',
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 0,
    shirtColor: '#3b82f6',
    hairColor: '#111827',
    koTimer: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    hp: 100,
    maxHp: 100,
    walkPhase: 0,
    dialogueText: null,
    dialogueTimer: 0,
    ...overrides,
  };
}

const flatGround = () => 0;
const noWalls = () => false;

test('selectAutoAimTarget prioritizes combat > police > civilian, locks onto citizens if alone, skips KO/occluded', () => {
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  // KO enemy right on crosshair must always be ignored
  const koEnemy = makePedAtXZ('ko', 7, 0, { role: 'police', state: 'ko', hp: 0 });
  // Civilian right on crosshair vs active combat enemy nearby -> enemy wins!
  const citizen = makePedAtXZ('cit', 8, 0, { role: 'citizen', state: 'walk' });
  const farCentered = makePedAtXZ('far', 35, 0);
  const closeSlightlyOff = makePedAtXZ('close', 10, 2.0);
  const sideEnemy = makePedAtXZ('side', 12, 6.2);

  const picked = selectAutoAimTarget(
    2,
    1.32,
    0,
    cam,
    [citizen, koEnemy, farCentered, closeSlightlyOff, sideEnemy],
    { isLineBlockedFn: noWalls, groundHeightFn: flatGround }
  );
  assert.equal(picked?.ped.id, 'close');

  // When only a walking citizen NPC is present, auto-aim locks onto them cleanly
  const pickedCit = selectAutoAimTarget(2, 1.32, 0, cam, [koEnemy, citizen], {
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(pickedCit?.ped.id, 'cit');

  // Same distance: enemy closer to crosshair wins
  const sameDistCenter = makePedAtXZ('center', 20, 0.2);
  const sameDistOff = makePedAtXZ('off', 19.5, 4.5);
  const pickedAlign = selectAutoAimTarget(2, 1.32, 0, cam, [sameDistOff, sameDistCenter], {
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(pickedAlign?.ped.id, 'center');

  // Occluded enemy is skipped in favor of visible enemy
  const blockedPick = selectAutoAimTarget(2, 1.32, 0, cam, [sameDistCenter, sameDistOff], {
    isLineBlockedFn: (_ax, _az, bx) => bx > 19.8,
    groundHeightFn: flatGround,
  });
  assert.equal(blockedPick?.ped.id, 'off');
});

test('stepAutoAim locks on, follows moving NPC dead-center, disables on right stick until re-aiming', () => {
  const state = createAutoAimState();
  const enemy = makePedAtXZ('e1', 15, 3.0, { role: 'police', state: 'combat' });
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  const baseInput = {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 2,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0.05,
    cam,
    peds: [enemy],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  };

  // Frame 1: locks straight onto target with exact target coordinates
  const r1 = stepAutoAim(state, baseInput);
  assert.equal(r1.applied, true);
  assert.equal(r1.targetId, 'e1');
  assert.ok(r1.nextUserOrbitOffset > 0.2, 'orbit should lock directly onto enemy yaw (+Z)');

  // NPC runs laterally -> lock must track updated world coords with zero lag
  const movedLL = metersXZToLatLng(15, 8.5);
  enemy.lat = movedLL.lat;
  enemy.lng = movedLL.lng;
  const rTrack = stepAutoAim(state, { ...baseInput, userOrbitOffset: r1.nextUserOrbitOffset });
  assert.equal(rTrack.applied, true);
  assert.equal(rTrack.targetId, 'e1');
  assert.ok(Math.abs(rTrack.targetZ - 8.5) < 0.05, `expected tracked targetZ=8.5, got ${rTrack.targetZ}`);
  assert.ok(rTrack.nextUserOrbitOffset > r1.nextUserOrbitOffset, 'orbit must follow moving NPC');

  // Player pushes right stick while still aiming -> immediately disables
  const rBreak = stepAutoAim(state, {
    ...baseInput,
    userOrbitOffset: rTrack.nextUserOrbitOffset,
    rightStickX: 0.45,
    rightStickY: 0,
  });
  assert.equal(rBreak.applied, false);
  assert.equal(rBreak.targetId, null);
  assert.equal(state.disabledUntilReAim, true);

  // Right stick returns to center while STILL holding aim -> must stay disabled!
  const rStillOff = stepAutoAim(state, {
    ...baseInput,
    userOrbitOffset: rTrack.nextUserOrbitOffset,
    rightStickX: 0,
    rightStickY: 0,
  });
  assert.equal(rStillOff.applied, false);
  assert.equal(rStillOff.targetId, null);

  // Release aim -> resets lockout
  const rRelease = stepAutoAim(state, {
    ...baseInput,
    isAiming: false,
  });
  assert.equal(rRelease.applied, false);
  assert.equal(state.disabledUntilReAim, false);

  // Re-aim -> locks onto enemy again!
  const rReAim = stepAutoAim(state, baseInput);
  assert.equal(rReAim.applied, true);
  assert.equal(rReAim.targetId, 'e1');

  // Manual break (mouse move on PC) also disables until re-aim
  const rManualBreak = stepAutoAim(state, { ...baseInput, manualBreak: true });
  assert.equal(rManualBreak.applied, false);
  assert.equal(state.disabledUntilReAim, true);
});

test('auto-aim deactivates after killing locked NPC and does not snap to another NPC until re-aiming', () => {
  const state = createAutoAimState();
  const first = makePedAtXZ('e1', 12, 0.2, { role: 'police', state: 'combat' });
  const second = makePedAtXZ('e2', 13, 0.6, { role: 'police', state: 'combat' });
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };

  const baseInput = {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 2,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0,
    cam,
    peds: [first, second],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  };

  // Initial lock onto first enemy
  const r1 = stepAutoAim(state, baseInput);
  assert.equal(r1.applied, true);
  assert.equal(r1.targetId, 'e1');

  // First enemy is killed (hp=0 / state='ko') -> must NOT snap to e2!
  first.hp = 0;
  first.state = 'ko';
  const rAfterKill = stepAutoAim(state, baseInput);
  assert.equal(rAfterKill.applied, false);
  assert.equal(rAfterKill.targetId, null);
  assert.equal(state.disabledUntilReAim, true);

  // Subsequent frames while still holding aim remain unlocked
  const rStillUnlocked = stepAutoAim(state, baseInput);
  assert.equal(rStillUnlocked.applied, false);
  assert.equal(rStillUnlocked.targetId, null);

  // Release aim and re-aim -> now locks onto surviving enemy e2
  stepAutoAim(state, { ...baseInput, isAiming: false });
  const rReAim = stepAutoAim(state, baseInput);
  assert.equal(rReAim.applied, true);
  assert.equal(rReAim.targetId, 'e2');
});

test('auto-aim rejects overly distant targets (>38m), locks solidly onto body within range', () => {
  const cam = { camX: 0, camY: 2.0, camZ: 0, fwdX: 1, fwdY: 0, fwdZ: 0 };
  const tooFar50 = makePedAtXZ('far50', 50, 0.5, { role: 'police', state: 'combat' });
  const tooFar90 = makePedAtXZ('far90', 90, 2.0, { role: 'police', state: 'combat' });
  const inRange = makePedAtXZ('ok34', 34, 1.5, { role: 'police', state: 'combat' });

  // Distant NPCs must NOT trigger auto-aim
  assert.equal(
    selectAutoAimTarget(2, 1.32, 0, cam, [tooFar50, tooFar90], {
      isLineBlockedFn: noWalls,
      groundHeightFn: flatGround,
    }),
    null
  );

  // Within range (34m) locks cleanly onto body below headshot line
  const picked = selectAutoAimTarget(2, 1.32, 0, cam, [tooFar90, inRange], {
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.ok(picked, 'auto-aim should acquire unobstructed enemy at 34m');
  assert.equal(picked.ped.id, 'ok34');

  const pgy = flatGround() + 0.14;
  assert.ok(
    picked.targetY < pgy + 1.32 - 0.25,
    `auto-aim must lock solidly onto body below headshot line (targetY=${picked.targetY.toFixed(2)}, headLine=${(pgy + 1.32).toFixed(2)})`
  );

  const state = createAutoAimState();
  const expectedYaw = Math.atan2(1.5, 34 - 2);
  const res = stepAutoAim(state, {
    isAiming: true,
    eligibleDevice: true,
    rightStickX: 0,
    rightStickY: 0,
    shooterX: 2,
    shooterY: 1.32,
    shooterZ: 0,
    chaseCamYaw: 0,
    userOrbitOffset: 0,
    cameraPitch: 0,
    cam,
    peds: [inRange],
    dt: 1 / 60,
    isLineBlockedFn: noWalls,
    groundHeightFn: flatGround,
  });
  assert.equal(res.applied, true);
  assert.ok(
    Math.abs(res.nextUserOrbitOffset - expectedYaw) < 1e-4,
    `expected firm lock dead-center on body yaw (${res.nextUserOrbitOffset} vs ${expectedYaw})`
  );
});

test('setPedReactionDialogue keeps the same reaction message on screen during repeated attacks on the same NPC', () => {
  const npcA = makePedAtXZ('npcA', 10, 0, {
    role: 'citizen',
    state: 'walk',
    calmQuote: 'Hola vecino',
    dialogueText: 'Hola vecino',
    dialogueKind: 'calm',
    dialogueTimer: 3.0,
  });
  const npcB = makePedAtXZ('npcB', 12, 2, {
    role: 'police',
    state: 'walk',
    dialogueText: null,
    dialogueTimer: 0,
  });

  // First attack upgrades calm quote to danger reaction
  setPedReactionDialogue(npcA, '¡AUXILIO! ¡ME DISPARARON!', 'danger', 6, 1.5);
  assert.equal(npcA.dialogueText, '¡AUXILIO! ¡ME DISPARARON!');

  // Repeated attacks on npcA MUST preserve the original message and only refresh timer
  npcA.dialogueTimer = 2.0;
  setPedReactionDialogue(npcA, '¡OTRO MENSAJE DIFERENTE!', 'danger', 8, 1.5);
  assert.equal(npcA.dialogueText, '¡AUXILIO! ¡ME DISPARARON!');
  assert.equal(npcA.dialogueTimer, 8);

  // Other NPCs still display their own independent reaction
  setPedReactionDialogue(npcB, '¡BAJE EL ARMA!', 'police', 6, 1.5);
  assert.equal(npcB.dialogueText, '¡BAJE EL ARMA!');
});

test('high-speed car impacts keep ragdoll height and vertical velocity moderated (no sky-launch)', () => {
  const cases: Array<{ kind: Vehicle['kind']; spd: number; lengthM: number; widthM: number; maxPeakY: number }> = [
    { kind: 'sedan', spd: 38, lengthM: 4.4, widthM: 1.85, maxPeakY: 2.6 },
    { kind: 'sedan', spd: 45, lengthM: 4.4, widthM: 1.85, maxPeakY: 2.6 },
    { kind: 'suv', spd: 42, lengthM: 4.8, widthM: 2.05, maxPeakY: 2.9 },
  ];
  const noWallPush = (x: number, z: number) => ({ x, z, hit: false });
  const dt = 1 / 60;

  for (const c of cases) {
    let carX = 0;
    const ll0 = metersXZToLatLng(0, 0);
    const pll = metersXZToLatLng(c.lengthM * 0.5 + 1.6, 0);
    const veh: Vehicle = {
      id: 'c1',
      name: 'TestCar',
      kind: c.kind,
      color: '#fff',
      accentColor: '#111827',
      lat: ll0.lat,
      lng: ll0.lng,
      heading: 0,
      speed: c.spd,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: 50,
      accel: 12,
      turnRate: 2.5,
      mass: c.kind === 'suv' ? 1950 : 1250,
      occupiedBy: 'player',
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
      lengthM: c.lengthM,
      widthM: c.widthM,
      hp: 100,
      maxHp: 100,
      handbraking: false,
    };
    const player = createInitialPlayer();
    player.lat = ll0.lat;
    player.lng = ll0.lng;
    player.heading = 0;
    player.speed = c.spd;
    player.vehicleId = 'c1';
    const ped = makePedAtXZ('p1', c.lengthM * 0.5 + 1.6, 0, { role: 'citizen', state: 'walk' });

    let peakY = 0;
    let peakVy = 0;
    for (let f = 0; f < 150; f++) {
      carX += veh.speed * dt;
      const nll = metersXZToLatLng(carX, 0);
      veh.lat = nll.lat;
      veh.lng = nll.lng;
      resolveCollisions([veh], player, [ped], dt);
      stepRagdoll(ped, dt, CALDAS_URBAN_BOUNDS, noWallPush, false, undefined, [veh]);
      if (ped.ragdoll) {
        const py = ped.ragdoll.pos[RN_PELVIS * 3 + 1] - ped.ragdoll.pelvisGroundY;
        const pvy = (ped.ragdoll.pos[RN_PELVIS * 3 + 1] - ped.ragdoll.prev[RN_PELVIS * 3 + 1]) / dt;
        if (py > peakY) peakY = py;
        if (pvy > peakVy) peakVy = pvy;
      }
    }

    assert.ok(
      peakY <= c.maxPeakY,
      `${c.kind} @ ${c.spd} m/s launched ped too high: peakY=${peakY.toFixed(2)}m`
    );
    assert.ok(
      peakVy <= 6.2,
      `${c.kind} @ ${c.spd} m/s produced excessive vertical spike: peakVy=${peakVy.toFixed(2)} m/s`
    );
  }
});
