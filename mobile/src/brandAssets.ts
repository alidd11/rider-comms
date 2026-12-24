import type { ImageSourcePropType } from 'react-native';

/**
 * Use our bundled Cairngorms route photo for the iOS sign-in and Ride heroes.
 * Photograph by Milada Vigerova, released as CC0 1.0; see ROUTE_IMAGE_LICENSES.md.
 */
export const RIDE_HERO_IMAGE: ImageSourcePropType = require('../assets/routes/cards/snowroads.jpg');
export const AUTH_HERO_IMAGE: ImageSourcePropType = RIDE_HERO_IMAGE;
/** The app icon's mark, for the splash. */
export const BRAND_MARK_IMAGE: ImageSourcePropType = require('../assets/brand/splash-icon.png');
