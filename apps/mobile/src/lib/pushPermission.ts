export interface PushPermissionState {
  status: string;
  canAskAgain: boolean;
}

/** Ask the OS again only when it can still show the permission prompt. */
export function shouldRequestPushPermission(existing: PushPermissionState): boolean {
  if (existing.status === 'granted') return false;
  if (existing.status === 'denied' && existing.canAskAgain === false) return false;
  return true;
}

export async function resolvePushPermission(
  existing: PushPermissionState,
  request: () => Promise<PushPermissionState>
): Promise<PushPermissionState> {
  if (!shouldRequestPushPermission(existing)) return existing;
  return request();
}
