import type { ApiError } from '../api/client';

/** Why the server refused to start or join a ride (403), in the rider's words. */
export function rideRefusalMessage(error: ApiError, action: 'join' | 'host' = 'join'): string {
  const reason = error.body && typeof error.body === 'object' ? (error.body as { error?: unknown }).error : undefined;
  if (reason === 'email_verification_required') return 'Verify your email first: open the link we sent you (Settings → Account and login → Email).';
  if (reason === 'free_ride_host_limit_reached') return 'You’ve hosted 2 group rides this month. You can still join a friend’s ride. Hosting resets on the 1st (UK time).';
  if (reason === 'premium_ride_host_limit_reached') return 'You’ve hosted 10 group rides this month. You can still join a friend’s ride. Hosting resets on the 1st (UK time).';
  if (reason === 'terms_acceptance_required') return 'Accept the latest Terms in Settings before riding with others.';
  return action === 'host' ? "You can’t start a ride right now." : "You can’t join this ride.";
}
