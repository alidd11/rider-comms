export type NavigationManeuverKind =
  | 'straight'
  | 'slight-left'
  | 'left'
  | 'sharp-left'
  | 'uturn-left'
  | 'slight-right'
  | 'right'
  | 'sharp-right'
  | 'uturn-right'
  | 'merge'
  | 'fork-left'
  | 'fork-right'
  | 'ramp-left'
  | 'ramp-right'
  | 'roundabout-left'
  | 'roundabout-right'
  | 'ferry'
  | 'arrive';

export function navigationManeuverKind(maneuver?: string): NavigationManeuverKind {
  switch (maneuver) {
    case 'turn-slight-left': return 'slight-left';
    case 'turn-left': return 'left';
    case 'turn-sharp-left': return 'sharp-left';
    case 'uturn-left': return 'uturn-left';
    case 'turn-slight-right': return 'slight-right';
    case 'turn-right': return 'right';
    case 'turn-sharp-right': return 'sharp-right';
    case 'uturn-right': return 'uturn-right';
    case 'merge': return 'merge';
    case 'fork-left': return 'fork-left';
    case 'fork-right': return 'fork-right';
    case 'ramp-left': return 'ramp-left';
    case 'ramp-right': return 'ramp-right';
    case 'roundabout-left': return 'roundabout-left';
    case 'roundabout-right': return 'roundabout-right';
    case 'ferry':
    case 'ferry-train': return 'ferry';
    case 'arrive': return 'arrive';
    default: return 'straight';
  }
}

/** Only the iPhone banner uses these text cues. Leave the route's maneuver
 * metadata intact for navigation progress, the camera and voice guidance. */
export function iphoneBannerManeuver({ instruction, maneuver }: { instruction: string; maneuver?: string }): string | undefined {
  const text = instruction.replace(/\s+/g, ' ').trim().toLowerCase()
    .replace(/^at the (?:fork|junction|traffic lights),\s*/, '');
  // An exit number does not determine circulation or an arrow direction.
  // A compound command can describe more than one turn in this step.
  if (/\broundabout\b|(?:\b(?:and|or|then)\s+|[.;,]\s+)(?:then\s+)?(?:turn|keep|bear|continue|exit|take|left|right|straight)\b/.test(text)) {
    return undefined;
  }

  const command = /^(turn(?: slightly| sharply)?|bear|keep|continue) (left|right|straight)(?=$|[.!?]|\s+(?:onto|on|at|into|to|towards?)\s)/.exec(text);
  if (!command) {
    return maneuver === 'ferry' || maneuver === 'ferry-train' || maneuver === 'merge' || maneuver === 'arrive' ? maneuver : undefined;
  }

  const [, action, direction] = command;
  const recordedDirection = maneuver === 'straight' ? 'straight' : /-(left|right)$/.exec(maneuver ?? '')?.[1];
  if (recordedDirection && recordedDirection !== direction) return undefined;
  if (action === 'continue' || direction === 'straight') return action === 'continue' && direction === 'straight' ? 'straight' : undefined;
  if (action === 'turn') return `turn-${direction}`;
  if (action === 'turn sharply') return `turn-sharp-${direction}`;
  // The two-headed fork symbol can make the straight branch look like
  // the instruction. Show a single arrow towards the branch to take.
  return `turn-slight-${direction}`;
}
