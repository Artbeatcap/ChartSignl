import { useEffect, useRef, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { useRouter, type Router } from 'expo-router';

import { useAuthStore } from '../store/authStore';
import { API_URL } from './apiConfig';
import { updateNotificationPreferences } from './api';
import { logPushFailure } from './pushDebug';
import { resolvePushPermission } from './pushPermission';

let latestExpoPushToken: string | null = null;

export function getExpoPushToken(): string | null {
  return latestExpoPushToken;
}

type PlatformName = 'ios' | 'android';

interface PushNotificationState {
  expoPushToken: string | null;
  notification: Notifications.Notification | null;
  error: string | null;
  permissionStatus: Notifications.PermissionStatus | null;
  canAskAgain: boolean | null;
}

type PushSnapshot = PushNotificationState;

let snapshot: PushSnapshot = {
  expoPushToken: null,
  notification: null,
  error: null,
  permissionStatus: null,
  canAskAgain: null,
};

const snapshotListeners = new Set<() => void>();

function getSnapshot(): PushSnapshot {
  return snapshot;
}

function subscribeSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => snapshotListeners.delete(listener);
}

function updateSnapshot(partial: Partial<PushSnapshot>): void {
  snapshot = { ...snapshot, ...partial };
  snapshotListeners.forEach((listener) => listener());
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function pushErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type RegisterResult =
  | { ok: true; token: string }
  | { ok: false; error: string };

async function registerForPushNotifications(): Promise<RegisterResult> {
  if (!Device.isDevice) {
    const message = 'Push notifications require a physical device';
    logPushFailure(message);
    return { ok: false, error: message };
  }

  const existing = await Notifications.getPermissionsAsync();
  updateSnapshot({
    permissionStatus: existing.status,
    canAskAgain: existing.canAskAgain,
  });
  const permission = await resolvePushPermission(
    { status: existing.status, canAskAgain: existing.canAskAgain },
    async () => {
      const requested = await Notifications.requestPermissionsAsync();
      return { status: requested.status, canAskAgain: requested.canAskAgain };
    }
  );
  updateSnapshot({
    permissionStatus: permission.status as Notifications.PermissionStatus,
    canAskAgain: permission.canAskAgain,
  });

  if (permission.status !== 'granted') {
    const message = 'Notification permission denied. Enable notifications in device settings.';
    logPushFailure(message);
    return { ok: false, error: message };
  }

  const projectId =
    (Constants.expoConfig as { extra?: { eas?: { projectId?: string } } } | undefined)
      ?.extra?.eas?.projectId ??
    (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId;

  if (!projectId) {
    const message = 'EAS project ID missing from this build.';
    logPushFailure(message);
    return { ok: false, error: message };
  }

  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('price-alerts', {
        name: 'Price Alerts',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#14B8A6',
        sound: 'default',
        description: 'Notifications when support/resistance levels are crossed',
      });
      await Notifications.setNotificationChannelAsync('daily-brief', {
        name: 'Morning Brief',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: null,
        description: 'A silent notification each market morning that opens the brief',
      });
    }

    const tokenData = await Notifications.getExpoPushTokenAsync({ projectId });
    const token = tokenData.data;
    if (!token) {
      const message = 'Expo returned an empty push token.';
      logPushFailure(message);
      return { ok: false, error: message };
    }

    return { ok: true, token };
  } catch (error) {
    const msg = pushErrorMessage(error);
    const hint =
      Platform.OS === 'android' && /firebase|fcm|google-services/i.test(msg)
        ? ' Android builds need google-services.json and FCM credentials (see apps/mobile/google-services.json).'
        : Platform.OS === 'ios' && /apns|invalidcredentials|push/i.test(msg)
          ? ' iOS builds need an APNs .p8 key uploaded to EAS (production profile). Run apps/mobile/scripts/setup-ios-push.ps1.'
          : '';
    const message = `${msg}${hint}`;
    logPushFailure(message);
    return { ok: false, error: message };
  }
}

async function registerTokenWithBackend(
  token: string,
  accessToken: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const platform = (Platform.OS as PlatformName) ?? 'android';
    const deviceId = Device.osBuildId ?? null;

    const response = await fetch(`${API_URL}/api/notifications/register-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ token, platform, deviceId }),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const detail =
        typeof body?.error === 'string' ? body.error : `HTTP ${response.status}`;
      const message = `Backend registration failed: ${detail}`;
      logPushFailure(message);
      return { ok: false, error: message };
    }

    return { ok: true };
  } catch (error) {
    const message = `Backend registration error: ${pushErrorMessage(error)}`;
    logPushFailure(message);
    return { ok: false, error: message };
  }
}

export async function unregisterPushToken(
  token: string,
  accessToken: string
): Promise<void> {
  try {
    const response = await fetch(`${API_URL}/api/notifications/unregister-token`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ token }),
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      console.error('[PUSH] Unregister failed:', body?.error);
    }
  } catch (error) {
    console.error('[PUSH] Unregister error:', error);
  }
}

let registrationPromise: Promise<void> | null = null;
let lastRegisteredAccessToken: string | null = null;
let handledNotificationId: string | null = null;
let pushAuthReady = false;
let pendingNotificationResponse: Notifications.NotificationResponse | null = null;

function routeFromNotification(
  data: Record<string, unknown> | undefined,
  router: Pick<Router, 'push'>
): void {
  if (data?.type === 'price_alert') {
    const symbol = typeof data.symbol === 'string' ? data.symbol : null;
    if (!symbol) return;
    router.push({ pathname: '/(tabs)/analyze', params: { symbol } });
    return;
  }
  if (data?.type === 'daily_brief') {
    router.push({ pathname: '/(tabs)/brief', params: { src: 'push' } });
  }
}

function consumeNotificationResponse(
  response: Notifications.NotificationResponse,
  router: Pick<Router, 'push'>
): void {
  const id = response.notification.request.identifier;
  if (handledNotificationId === id) return;
  if (!pushAuthReady) {
    pendingNotificationResponse = response;
    return;
  }
  handledNotificationId = id;
  const data = response.notification.request.content.data as
    | Record<string, unknown>
    | undefined;
  routeFromNotification(data, router);
}

async function runPushRegistration(accessToken: string): Promise<void> {
  const tokenResult = await registerForPushNotifications();
  if (!tokenResult.ok) {
    updateSnapshot({ error: tokenResult.error, expoPushToken: null });
    latestExpoPushToken = null;
    return;
  }

  latestExpoPushToken = tokenResult.token;
  updateSnapshot({ expoPushToken: tokenResult.token, error: null });

  const backendResult = await registerTokenWithBackend(
    tokenResult.token,
    accessToken
  );
  if (!backendResult.ok) {
    updateSnapshot({ error: backendResult.error });
    return;
  }

  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (timezone) {
    try {
      await updateNotificationPreferences({ timezone });
    } catch (error) {
      console.error('[PUSH] Timezone preference was not saved:', error);
    }
  }
}

function ensurePushRegistration(accessToken: string): void {
  if (registrationPromise) return;

  const alreadyRegistered =
    lastRegisteredAccessToken === accessToken &&
    snapshot.expoPushToken !== null &&
    snapshot.error === null;
  if (alreadyRegistered) return;

  lastRegisteredAccessToken = accessToken;
  registrationPromise = runPushRegistration(accessToken).finally(() => {
    registrationPromise = null;
  });
}

export function usePushNotifications(): PushNotificationState {
  const router = useRouter();
  const notificationListener = useRef<Notifications.EventSubscription | null>(null);
  const responseListener = useRef<Notifications.EventSubscription | null>(null);
  const listenersAttached = useRef(false);

  const { session, isInitialized } = useAuthStore();
  const state = useSyncExternalStore(subscribeSnapshot, getSnapshot, getSnapshot);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!isInitialized) return;
    if (!session?.access_token) return;
    ensurePushRegistration(session.access_token);
  }, [session?.access_token, isInitialized]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const accessToken = session?.access_token;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      void Notifications.getPermissionsAsync().then((current) => {
        updateSnapshot({
          permissionStatus: current.status,
          canAskAgain: current.canAskAgain,
        });
        if (current.status === 'granted' && accessToken && !snapshot.expoPushToken) {
          ensurePushRegistration(accessToken);
        }
      });
    });
    return () => subscription.remove();
  }, [session?.access_token]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    const ready = isInitialized && !!session?.access_token;
    pushAuthReady = ready;
    if (!ready) return;

    const queued = pendingNotificationResponse;
    pendingNotificationResponse = null;
    if (queued) consumeNotificationResponse(queued, router);

    let cancelled = false;
    void Notifications.getLastNotificationResponseAsync().then((response) => {
      if (cancelled || !response) return;
      consumeNotificationResponse(response, router);
    });
    return () => {
      cancelled = true;
    };
  }, [isInitialized, session?.access_token, router]);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (listenersAttached.current) return;
    listenersAttached.current = true;

    notificationListener.current =
      Notifications.addNotificationReceivedListener((notification) => {
        updateSnapshot({ notification });
      });

    responseListener.current =
      Notifications.addNotificationResponseReceivedListener((response) => {
        consumeNotificationResponse(response, router);
      });

    return () => {
      listenersAttached.current = false;
      notificationListener.current?.remove();
      responseListener.current?.remove();
    };
  }, [router]);

  return state;
}
