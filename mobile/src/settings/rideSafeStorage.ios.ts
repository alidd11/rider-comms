export const DEFAULT_RIDE_SAFE_ENABLED = false;

export async function loadRideSafePreference(_riderId: string): Promise<boolean> { return false; }

export async function saveRideSafePreference(_riderId: string, _value: boolean): Promise<void> {}

export async function resetRideSafePreference(_riderId: string): Promise<void> {}
