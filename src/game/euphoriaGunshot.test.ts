import assert from 'node:assert/strict';
import test from 'node:test';
import {
  stepEuphoriaBody,
  triggerEuphoriaGunshotStagger,
} from './euphoriaPhysics';
import { CALDAS_URBAN_BOUNDS, lngToX, metersXZToLatLng } from './geo';
import type { Pedestrian } from './types';
import { applyWeaponShotImpact } from './weapons';
import { createInitialPlayer } from './worldInit';

function makeNpc(id: string, x: number, z: number, overrides: Partial<Pedestrian> = {}): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    role: 'citizen',
    state: 'walk',
    lat: ll.lat,
    lng: ll.lng,
    heading: Math.PI, // facing -X (toward shooter at x=0)
    speed: 1.4,
    shirtColor: '#e11d48',
    hairColor: '#111827',
    koTimer: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    hp: 160,
    maxHp: 160,
    walkPhase: 0,
    dialogueText: null,
    dialogueTimer: 0,
    ...overrides,
  };
}

const noWalls = (x: number, z: number) => ({ x, z, hit: false });

test('gunshot stagger applies opposite shoulder twist torque depending on hit side', () => {
  const leftHit = makeNpc('left', 10, 0);
  const rightHit = makeNpc('right', 10, 0);

  // Facing -X -> NPC's local right is -Z, local left is +Z
  const eLeft = triggerEuphoriaGunshotStagger(leftHit, 1, 0, -0.35, false, 0.9);
  const eRight = triggerEuphoriaGunshotStagger(rightHit, 1, 0, 0.35, false, 0.9);

  assert.equal(eLeft.phase, 'stumble');
  assert.equal(eRight.phase, 'stumble');
  assert.ok(
    Math.sign(eLeft.torsoTwistVel) !== Math.sign(eRight.torsoTwistVel),
    `expected opposite twist torque (left=${eLeft.torsoTwistVel}, right=${eRight.torsoTwistVel})`
  );
  // Head whips opposite torso snap on bullet impact
  assert.ok(
    Math.sign(eLeft.headPitchVel) !== Math.sign(eLeft.torsoPitchVel),
    `expected head whip opposite torso snap (head=${eLeft.headPitchVel}, torso=${eLeft.torsoPitchVel})`
  );
});

test('non-lethal rapid-fire shots keep NPC upright staggering, displace along bullet, then recover', () => {
  const npc = makeNpc('stagger', 10, 0, { hp: 200, maxHp: 200 });
  const startX = lngToX(npc.lng);

  // First non-lethal shot from -X toward +X
  triggerEuphoriaGunshotStagger(npc, 1, 0, 0.2, false, 0.95);
  assert.equal(npc.euphoria?.phase, 'stumble');

  // Step 0.18s then fire two more rapid follow-up shots
  for (let i = 0; i < 11; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  triggerEuphoriaGunshotStagger(npc, 1, 0, -0.22, false, 0.95);
  for (let i = 0; i < 10; i++) {
    stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  triggerEuphoriaGunshotStagger(npc, 1, 0, 0.1, false, 0.95);

  // Still standing & staggering — NOT collapsed into tumble/airborne!
  assert.equal(npc.euphoria?.phase, 'stumble');
  assert.ok(
    (npc.euphoria?.stumbleInstability ?? 0) <= 0.91,
    `non-lethal stagger instability must stay below collapse threshold (got ${npc.euphoria?.stumbleInstability})`
  );
  const midX = lngToX(npc.lng);
  assert.ok(midX > startX + 0.35, `expected NPC pushed backward along +X bullet path (${startX} -> ${midX})`);

  // Step until full balance recovery
  let stillStumbling = true;
  for (let i = 0; i < 150 && stillStumbling; i++) {
    stillStumbling = stepEuphoriaBody(npc, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  assert.equal(stillStumbling, false, 'NPC should recover balance smoothly after stagger ends');
  assert.equal(npc.euphoria?.phase, 'none');
  assert.ok(Math.abs(npc.speed - 1.4) < 0.05, `expected walkSpeed restored to ~1.4, got ${npc.speed}`);
});

test('applyWeaponShotImpact triggers Euphoria stumble on non-lethal hit and ragdoll on fatal hit', () => {
  const player = createInitialPlayer();
  const originLL = metersXZToLatLng(0, 0);
  player.lat = originLL.lat;
  player.lng = originLL.lng;

  const cop = makeNpc('cop-euph', 10, 0, { role: 'police', state: 'walk', hp: 140, maxHp: 140 });
  const hitLL = metersXZToLatLng(9.7, 0.25);
  const shotHit = {
    kind: 'ped' as const,
    distance: 9.7,
    x: 9.7,
    y: 1.1,
    z: 0.25,
    nx: -1,
    ny: 0,
    nz: 0,
    targetId: cop.id,
    isHeadshot: false,
  };
  assert.ok(Number.isFinite(hitLL.lat));

  // Shot 1 (non-lethal: 140 -> 92 HP) -> Euphoria standing stumble!
  const res1 = applyWeaponShotImpact(shotHit, 0, 0, player, [], [cop], () => 0.5, { isAimed: true });
  assert.equal(res1.pedKilled, false);
  assert.equal(cop.state, 'combat');
  assert.equal(cop.euphoria?.phase, 'stumble');
  assert.ok(!cop.ragdoll || cop.ragdoll.phase === 'none', 'non-lethal hit must stay in upright Euphoria stumble');

  // Lethal shot (headshot: 92 -> 0 HP) -> transitions to full 12-node 3D ragdoll!
  const res2 = applyWeaponShotImpact(
    { ...shotHit, isHeadshot: true },
    0,
    0,
    player,
    [],
    [cop],
    () => 0.5,
    { isAimed: true }
  );
  assert.equal(res2.pedKilled, true);
  assert.equal(cop.state, 'ko');
  assert.equal(cop.ragdoll?.phase, 'ragdoll');
});
