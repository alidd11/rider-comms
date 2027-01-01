import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { iphoneBannerManeuver, navigationManeuverKind } from '../src/navigationManeuver.ts';
import { MATERIAL_NAVIGATION_PATHS } from '../src/components/materialNavigationPaths.ts';


describe('navigation maneuver visual categories', () => {
  it('preserves glanceable differences between turn strengths', () => {
    assert.equal(navigationManeuverKind('turn-slight-left'), 'slight-left');
    assert.equal(navigationManeuverKind('turn-left'), 'left');
    assert.equal(navigationManeuverKind('turn-sharp-left'), 'sharp-left');
    assert.equal(navigationManeuverKind('turn-slight-right'), 'slight-right');
    assert.equal(navigationManeuverKind('turn-right'), 'right');
    assert.equal(navigationManeuverKind('turn-sharp-right'), 'sharp-right');
  });

  it('keeps junction-specific maneuvers distinct instead of collapsing them into turn arrows', () => {
    assert.equal(navigationManeuverKind('merge'), 'merge');
    assert.equal(navigationManeuverKind('fork-left'), 'fork-left');
    assert.equal(navigationManeuverKind('fork-right'), 'fork-right');
    assert.equal(navigationManeuverKind('ramp-left'), 'ramp-left');
    assert.equal(navigationManeuverKind('roundabout-right'), 'roundabout-right');
    assert.equal(navigationManeuverKind('uturn-left'), 'uturn-left');
    assert.equal(navigationManeuverKind('ferry'), 'ferry');
    assert.equal(navigationManeuverKind('ferry-train'), 'ferry');
  });

  it('falls back safely to straight guidance', () => {
    assert.equal(navigationManeuverKind('straight'), 'straight');
    assert.equal(navigationManeuverKind(undefined), 'straight');
    assert.equal(navigationManeuverKind('name-change'), 'straight');
  });

  it('keeps ferry maneuver artwork available on native', () => {
    assert.match(MATERIAL_NAVIGATION_PATHS.ferry, /^[Mm]/);
  });
});


describe('Native Google Material Symbols Rounded assets', () => {
  const classes = [
    ['straight', 'straight'],
    ['turn-slight-left', 'slight-left'],
    ['turn-left', 'left'],
    ['turn-sharp-left', 'sharp-left'],
    ['uturn-left', 'uturn-left'],
    ['turn-slight-right', 'slight-right'],
    ['turn-right', 'right'],
    ['turn-sharp-right', 'sharp-right'],
    ['uturn-right', 'uturn-right'],
    ['merge', 'merge'],
    ['fork-left', 'fork-left'],
    ['fork-right', 'fork-right'],
    ['ramp-left', 'ramp-left'],
    ['ramp-right', 'ramp-right'],
    ['roundabout-left', 'roundabout-left'],
    ['roundabout-right', 'roundabout-right'],
    ['ferry', 'ferry'],
    ['arrive', 'arrive'],
  ] as const;

  it('provides an offline SVG path for every supported manoeuvre', () => {
    for (const [maneuver, kind] of classes) {
      assert.equal(navigationManeuverKind(maneuver), kind);
      assert.match(MATERIAL_NAVIGATION_PATHS[kind], /^[Mm]/);

    }
    assert.equal(navigationManeuverKind('ferry-train'), 'ferry');
  });

  it('keeps slight, ordinary and sharp turns visually distinct', () => {
    for (const side of ['left', 'right'] as const) {
      const paths = [MATERIAL_NAVIGATION_PATHS[`slight-${side}`], MATERIAL_NAVIGATION_PATHS[side], MATERIAL_NAVIGATION_PATHS[`sharp-${side}`]];
      assert.equal(new Set(paths).size, paths.length);
    }
  });
});

describe('iPhone banner instruction cues', () => {
  it('selects a single matching arrow for clear turn, fork and straight instructions', () => {
    for (const [instruction, maneuver, expected] of [
      ['At the junction, turn left onto High Street', 'turn-left', 'turn-left'],
      ['Turn sharply right', 'turn-sharp-right', 'turn-sharp-right'],
      ['At the fork,  keep right', 'fork-right', 'turn-slight-right'],
      ['Bear left towards the bridge', 'fork-left', 'turn-slight-left'],
      ['Continue straight', 'straight', 'straight'],
      ['Turn slightly left', undefined, 'turn-slight-left'],
    ] as const) {
      assert.equal(iphoneBannerManeuver({ instruction, maneuver }), expected);
    }
  });

  it('avoids misleading arrows for conflicting or compound instructions', () => {
    for (const [instruction, maneuver] of [
      ['Take the third exit at the roundabout', 'roundabout-right'],
      ['Turn left and then turn right', 'turn-left'],
      ['Turn left onto High Street', 'turn-right'],
      ['Turn straight', 'straight'],
      ['Continue left', 'fork-left'],
      ['Follow the road', 'turn-left'],
    ] as const) {
      assert.equal(iphoneBannerManeuver({ instruction, maneuver }), undefined);
    }
    for (const maneuver of ['ferry', 'ferry-train', 'merge', 'arrive'] as const) {
      assert.equal(iphoneBannerManeuver({ instruction: 'Follow the route', maneuver }), maneuver);
    }
  });
});
