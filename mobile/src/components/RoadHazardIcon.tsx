import * as React from 'react';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';

export const ROAD_REPORT_LABEL = 'Report on the road';
export const ROAD_REPORT_HINT = 'Choose a road hazard to share with nearby riders';

export const ROAD_REPORT_BG = '#F5A524';
export const ROAD_REPORT_FG = '#1F1300';

/** The report action uses one hazard symbol on the map, riding HUD and guidance. */
export function RoadHazardIcon({ size, color = ROAD_REPORT_FG }: { size: number; color?: string }): React.JSX.Element {
  return <MaterialCommunityIcons name="alert-outline" size={size} color={color}
    accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
