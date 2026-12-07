export interface PushPermissionState {
  status: string;
  canAskAgain: boolean;
}

export type SystemPermissionResult = 'granted' | 'denied' | 'opened_settings';

export type CardDecision =
  | 'skip_granted'
  | 'skip_not_ready'
  | 'skip_cap'
  | 'skip_cooldown'
  | 'show';

export interface CardRecord {
  timesShown: number;
  lastDeclinedAt: number | null;
  accepted: boolean;
}

export type CardChoice = 'turn_on' | 'not_now';

const CARD_KEY = 'chartsignl.push.card.v1';
const FIRST_LEVELS_KEY = 'chartsignl.push.firstLevelsSessionId';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const SWIPE_DISMISS_PX = 80;

const APP_SESSION_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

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

/** Registration only reads the current status. It cannot show a dialog. */
export async function readPermissionForRegistration(
  read: () => Promise<PushPermissionState>
): Promise<PushPermissionState> {
  return read();
}

export function decideCard(input: {
  status: string;
  tourEnded: 'done' | 'skipped' | null;
  fallbackDue: boolean;
  timesShown: number;
  lastDeclinedAt: number | null;
  now: number;
}): CardDecision {
  if (input.status === 'granted') return 'skip_granted';
  if (!input.tourEnded && !input.fallbackDue) return 'skip_not_ready';
  if (input.timesShown >= 2) return 'skip_cap';
  if (
    input.lastDeclinedAt != null &&
    input.now - input.lastDeclinedAt < SEVEN_DAYS_MS
  ) {
    return 'skip_cooldown';
  }
  return 'show';
}

export function cardTimesForDecision(record: CardRecord): number {
  return record.accepted ? Math.max(record.timesShown, 2) : record.timesShown;
}

export function emptyCardRecord(): CardRecord {
  return { timesShown: 0, lastDeclinedAt: null, accepted: false };
}

export function applyCardAction(record: CardRecord, action: 'show' | CardChoice, now: number): CardRecord {
  if (action === 'show') return { ...record, timesShown: record.timesShown + 1 };
  if (action === 'turn_on') return { ...record, accepted: true };
  return { ...record, lastDeclinedAt: now };
}

/** Turn on requests once and records accepted. Not now never requests. */
export async function handleCardChoice(
  choice: CardChoice,
  record: CardRecord,
  now: number,
  request: () => Promise<unknown>
): Promise<CardRecord> {
  if (choice === 'not_now') return applyCardAction(record, 'not_now', now);
  const next = applyCardAction(record, 'turn_on', now);
  await request();
  return next;
}

export function cardPrimaryLabel(canAskAgain: boolean): 'Turn on notifications' | 'Open settings' {
  return canAskAgain ? 'Turn on notifications' : 'Open settings';
}

/** A downward swipe past the grabber threshold is Not now. */
export function swipeCountsAsNotNow(dy: number): boolean {
  return dy > SWIPE_DISMISS_PX;
}

export function fallbackDueFor(storedSessionId: string | null, sessionId: string): boolean {
  return !!storedSessionId && storedSessionId !== sessionId;
}

export function getAppSessionId(): string {
  return APP_SESSION_ID;
}

export interface PermissionClient {
  ensureChannels: () => Promise<void>;
  getPermissions: () => Promise<PushPermissionState>;
  requestPermissions: () => Promise<PushPermissionState>;
  openSettings: () => Promise<void>;
  onGranted: () => Promise<void> | void;
  updateSnapshot: (state: PushPermissionState) => void;
}

let testClient: PermissionClient | null = null;
let inFlight: Promise<SystemPermissionResult> | null = null;
let cardShownThisSession = false;

export function setPermissionClientForTests(client: PermissionClient | null): void {
  testClient = client;
  inFlight = null;
}

export function claimCardPresentation(): boolean {
  if (cardShownThisSession) return false;
  cardShownThisSession = true;
  return true;
}

export function releaseCardPresentation(): void {
  cardShownThisSession = false;
}

async function storage() {
  const mod = await import('@react-native-async-storage/async-storage');
  return mod.default;
}

export async function ensureAndroidChannels(): Promise<void> {
  const { Platform } = await import('react-native');
  if (Platform.OS !== 'android') return;
  const Notifications = await import('expo-notifications');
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

async function createDeviceClient(): Promise<PermissionClient> {
  const Notifications = await import('expo-notifications');
  const { Linking } = await import('react-native');
  const { applyPermissionSnapshot, ensurePushRegistration } = await import('./usePushNotifications');
  const { useAuthStore } = await import('../store/authStore');
  return {
    ensureChannels: ensureAndroidChannels,
    getPermissions: async () => {
      const current = await Notifications.getPermissionsAsync();
      return { status: current.status, canAskAgain: current.canAskAgain };
    },
    requestPermissions: async () => {
      const requested = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      return { status: requested.status, canAskAgain: requested.canAskAgain };
    },
    openSettings: () => Linking.openSettings(),
    updateSnapshot: applyPermissionSnapshot,
    onGranted: () => {
      const token = useAuthStore.getState().session?.access_token;
      if (token) ensurePushRegistration(token);
    },
  };
}

async function performRequest(): Promise<SystemPermissionResult> {
  const client = testClient ?? (await createDeviceClient());
  await client.ensureChannels();
  const existing = await client.getPermissions();
  client.updateSnapshot(existing);

  let result: SystemPermissionResult;
  if (existing.status === 'granted') {
    result = 'granted';
  } else if (existing.canAskAgain) {
    const requested = await client.requestPermissions();
    client.updateSnapshot(requested);
    result = requested.status === 'granted' ? 'granted' : 'denied';
  } else {
    await client.openSettings();
    result = 'opened_settings';
  }

  console.log(`[PUSH] system request -> ${result}`);
  if (result === 'granted') await client.onGranted();
  return result;
}

export function requestSystemPermission(): Promise<SystemPermissionResult> {
  if (inFlight) return inFlight;
  inFlight = performRequest().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

export async function readOsPermission(): Promise<PushPermissionState> {
  await ensureAndroidChannels();
  const Notifications = await import('expo-notifications');
  const current = await Notifications.getPermissionsAsync();
  const state = { status: current.status, canAskAgain: current.canAskAgain };
  const { applyPermissionSnapshot } = await import('./usePushNotifications');
  applyPermissionSnapshot(state);
  return state;
}

export async function noteFirstLevelsSession(): Promise<void> {
  try {
    const store = await storage();
    const existing = await store.getItem(FIRST_LEVELS_KEY);
    if (existing) return;
    await store.setItem(FIRST_LEVELS_KEY, APP_SESSION_ID);
  } catch (error) {
    console.error('[PUSH] first levels session was not saved', error);
  }
}

export async function readFallbackDue(): Promise<boolean> {
  try {
    const store = await storage();
    const existing = await store.getItem(FIRST_LEVELS_KEY);
    return fallbackDueFor(existing, APP_SESSION_ID);
  } catch (error) {
    console.error('[PUSH] first levels session was not read', error);
    return false;
  }
}

export async function readCardRecord(): Promise<CardRecord> {
  try {
    const store = await storage();
    const raw = await store.getItem(CARD_KEY);
    if (!raw) return emptyCardRecord();
    const parsed = JSON.parse(raw) as Partial<CardRecord>;
    return {
      timesShown: typeof parsed.timesShown === 'number' ? parsed.timesShown : 0,
      lastDeclinedAt: typeof parsed.lastDeclinedAt === 'number' ? parsed.lastDeclinedAt : null,
      accepted: parsed.accepted === true,
    };
  } catch (error) {
    console.error('[PUSH] card record read failed', error);
    return emptyCardRecord();
  }
}

async function writeCardRecord(record: CardRecord): Promise<void> {
  try {
    const store = await storage();
    await store.setItem(CARD_KEY, JSON.stringify(record));
  } catch (error) {
    console.error('[PUSH] card record write failed', error);
  }
}

export async function evaluateNotificationCard(input: {
  status: string;
  tourEnded: 'done' | 'skipped' | null;
  now: number;
}): Promise<CardDecision> {
  const record = await readCardRecord();
  const fallbackDue = await readFallbackDue();
  return decideCard({
    status: input.status,
    tourEnded: input.tourEnded,
    fallbackDue,
    timesShown: cardTimesForDecision(record),
    lastDeclinedAt: record.lastDeclinedAt,
    now: input.now,
  });
}

export async function recordCardShown(trigger: string): Promise<CardRecord> {
  const current = await readCardRecord();
  const next = applyCardAction(current, 'show', Date.now());
  await writeCardRecord(next);
  console.log(`[PUSH] card shown (#${next.timesShown}, trigger ${trigger})`);
  return next;
}

export async function commitCardChoice(
  choice: CardChoice,
  timesShown: number,
  trigger: string,
  now: number
): Promise<void> {
  const current = await readCardRecord();
  const request = choice === 'turn_on' ? requestSystemPermission : async () => undefined;
  const next = await handleCardChoice(choice, current, now, request);
  await writeCardRecord(next);
  const verb = choice === 'turn_on' ? 'accepted' : 'declined';
  console.log(`[PUSH] card ${verb} (#${timesShown}, trigger ${trigger})`);
}

export async function resetNotificationCard(): Promise<void> {
  try {
    const store = await storage();
    await store.multiRemove([CARD_KEY, FIRST_LEVELS_KEY]);
  } catch (error) {
    console.error('[PUSH] card record was not reset', error);
  }
  cardShownThisSession = false;
}
