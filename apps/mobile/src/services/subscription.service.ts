import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { supabase } from '../lib/supabase';
import * as api from '../lib/api';

/** Store product ids configured on the RevenueCat "default" offering. */
const STORE_PRODUCT_IDS: Partial<Record<typeof Platform.OS, string>> = {
  ios: 'chartsignl_premium_monthly1',
  android: 'chartsignl_premium_monthly',
};

// Lazy load RevenueCat only when needed (mobile platforms only)
// This prevents web from trying to load the module at all
let Purchases: any = null;
let purchasesLoadAttempted = false;

/**
 * Lazy load RevenueCat Purchases module
 * Only loads on mobile platforms, never on web
 * Uses require() inside a function so Metro bundler can handle it conditionally
 */
function getPurchases(): any {
  if (Platform.OS === 'web') {
    return null;
  }

  if (Purchases) {
    return Purchases;
  }

  if (purchasesLoadAttempted) {
    return null;
  }

  try {
    purchasesLoadAttempted = true;
    const module = require('react-native-purchases').default;

    // Do not call setLogLevel here. It runs before configure(), and a throw
    // (missing native bridge, or the SDK rejecting the call) used to disable
    // RevenueCat for the rest of the session so offerings always came back empty.
    if (!module || typeof module.configure !== 'function') {
      console.warn('RevenueCat native module not available (dev build?)');
      purchasesLoadAttempted = false;
      return null;
    }

    Purchases = module;
    return Purchases;
  } catch (error) {
    console.warn('RevenueCat not available:', error);
    purchasesLoadAttempted = false;
    return null;
  }
}

function resolveRevenueCatApiKey(): string | undefined {
  const extra = (Constants.expoConfig?.extra ?? {}) as {
    revenueCatIosKey?: string;
    revenueCatAndroidKey?: string;
  };

  if (Platform.OS === 'ios') {
    return (
      process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ||
      process.env.REVENUECAT_IOS_KEY ||
      extra.revenueCatIosKey ||
      undefined
    );
  }

  if (Platform.OS === 'android') {
    return (
      process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ||
      process.env.REVENUECAT_ANDROID_KEY ||
      extra.revenueCatAndroidKey ||
      undefined
    );
  }

  return undefined;
}

function offeringWithPackages(offerings: SubscriptionOfferings | null | undefined) {
  if (!offerings) return null;
  if (offerings.current?.availablePackages?.length) {
    return offerings.current;
  }
  const all = (offerings as { all?: Record<string, SubscriptionOfferings['current']> }).all;
  if (!all) return offerings.current;
  return (
    Object.values(all).find((offering) => offering?.availablePackages?.length) ??
    offerings.current
  );
}

export interface SubscriptionStatus {
  tier: 'free' | 'pro';
  isActive: boolean;
  expiresAt?: Date;
  platform?: 'ios' | 'android' | 'web';
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
}

export interface SubscriptionOfferings {
  current: {
    availablePackages: Array<{
      identifier: string;
      packageType: string;
      storeProductFallback?: boolean;
      product: {
        identifier: string;
        description: string;
        title: string;
        price: number;
        priceString: string;
        currencyCode: string;
        defaultOption?: { id?: string };
        subscriptionOptions?: Array<{ id?: string }>;
      };
    }>;
  } | null;
}

class SubscriptionService {
  private isInitialized = false;
  private configurePromise: Promise<void> | null = null;

  /**
   * Initialize the subscription service
   * On mobile: Initializes RevenueCat (when ready)
   * On web: No initialization needed - uses Stripe via backend
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) {
      return;
    }

    if (Platform.OS === 'web') {
      // Web doesn't need RevenueCat initialization
      this.isInitialized = true;
      console.log('Subscription service initialized for web (Stripe via backend)');
      return;
    }

    if (!this.configurePromise) {
      this.configurePromise = this.configurePurchases().catch((error) => {
        this.configurePromise = null;
        throw error;
      });
    }

    await this.configurePromise;
  }

  private async configurePurchases(): Promise<void> {
    const PurchasesModule = getPurchases();
    if (!PurchasesModule) {
      throw new Error('In-app purchases are not available in this build.');
    }

    const apiKey = resolveRevenueCatApiKey();
    if (!apiKey) {
      throw new Error(
        `RevenueCat ${Platform.OS} API key is missing. Subscription plans cannot load.`
      );
    }

    try {
      if (typeof PurchasesModule.isConfigured === 'function' && (await PurchasesModule.isConfigured())) {
        this.isInitialized = true;
        return;
      }
    } catch {
      // Not configured yet — continue into configure().
    }

    PurchasesModule.configure({ apiKey });
    this.isInitialized = true;
    console.log(`RevenueCat initialized for ${Platform.OS}`);
  }

  /**
   * Get current subscription status
   * On mobile: Checks RevenueCat + Supabase
   * On web: Checks backend API (which queries Supabase)
   * @param accessToken - Optional Supabase access token (use when available so API auth works even if localStorage key differs)
   */
  async getSubscriptionStatus(userId: string, accessToken?: string | null): Promise<SubscriptionStatus> {
    if (Platform.OS === 'web') {
      // On web, call backend API (pass token so auth works when session is in memory but not yet in localStorage)
      try {
        const response = await api.getSubscriptionStatus(accessToken);
        return {
          tier: response.isActive ? 'pro' : 'free',
          isActive: response.isActive,
          expiresAt: response.expiresAt ? new Date(response.expiresAt) : undefined,
          platform: 'web',
          currentPeriodStart: response.currentPeriodStart ? new Date(response.currentPeriodStart) : undefined,
          currentPeriodEnd: response.currentPeriodEnd ? new Date(response.currentPeriodEnd) : undefined,
        };
      } catch (error) {
        console.error('Error getting subscription status from backend:', error);
        return {
          tier: 'free',
          isActive: false,
          platform: 'web',
        };
      }
    }

    // Mobile: Check RevenueCat first, then fall back to BACKEND API (not raw Supabase)
    const PurchasesModule = getPurchases();

    // If RevenueCat native module isn't available, go straight to backend API
    if (!PurchasesModule) {
      console.warn('RevenueCat not available, falling back to backend API');
      return this.getSubscriptionStatusFromBackend(accessToken, userId);
    }

    try {
      await PurchasesModule.logIn(userId);
      const customerInfo = await PurchasesModule.getCustomerInfo();
      const hasPremium = typeof customerInfo.entitlements.active['premium'] !== 'undefined';

      if (hasPremium) {
        const activeEntitlement = customerInfo.entitlements.active['premium'];
        const platform = activeEntitlement.store === 'APP_STORE' ? 'ios' : 'android';

        await this.syncSubscriptionToSupabase(userId, {
          status: 'active',
          platform,
          productId: activeEntitlement.productIdentifier,
          expiresAt: activeEntitlement.expirationDate ? new Date(activeEntitlement.expirationDate) : undefined,
          revenuecatSubscriberId: customerInfo.originalAppUserId,
        });

        return {
          tier: 'pro',
          isActive: true,
          expiresAt: activeEntitlement.expirationDate ? new Date(activeEntitlement.expirationDate) : undefined,
          platform,
        };
      } else {
        // No RC entitlement — check backend (catches Stripe-only subscribers)
        return this.getSubscriptionStatusFromBackend(accessToken, userId);
      }
    } catch (error) {
      console.error('Error getting subscription status from RevenueCat:', error);
      // RevenueCat failed — fall back to backend API (includes Stripe sync)
      return this.getSubscriptionStatusFromBackend(accessToken, userId);
    }
  }

  /**
   * Get subscription status via backend API (includes Stripe auto-sync)
   * Used as fallback on mobile when RevenueCat is unavailable or fails
   */
  private async getSubscriptionStatusFromBackend(
    accessToken?: string | null,
    userId?: string
  ): Promise<SubscriptionStatus> {
    try {
      const response = await api.getSubscriptionStatus(accessToken);
      return {
        tier: response.isActive ? 'pro' : 'free',
        isActive: response.isActive,
        expiresAt: response.expiresAt ? new Date(response.expiresAt) : undefined,
        platform: response.platform as 'ios' | 'android' | 'web' | undefined,
        currentPeriodStart: response.currentPeriodStart ? new Date(response.currentPeriodStart) : undefined,
        currentPeriodEnd: response.currentPeriodEnd ? new Date(response.currentPeriodEnd) : undefined,
      };
    } catch (error) {
      console.error('Error getting subscription status from backend:', error);
      // Last resort: try Supabase directly
      return this.getSubscriptionStatusFromSupabase(userId ?? '');
    }
  }

  /**
   * Get subscription status from Supabase directly
   */
  private async getSubscriptionStatusFromSupabase(userId: string): Promise<SubscriptionStatus> {
    try {
      const { data, error } = await supabase
        .from('subscriptions')
        .select('*')
        .eq('user_id', userId)
        .single();

      if (error || !data) {
        return {
          tier: 'free',
          isActive: false,
        };
      }

      const isActive = data.status === 'active' && 
        (!data.current_period_end || new Date(data.current_period_end) > new Date());

      return {
        tier: isActive ? 'pro' : 'free',
        isActive,
        expiresAt: data.current_period_end ? new Date(data.current_period_end) : data.expires_at ? new Date(data.expires_at) : undefined,
        platform: data.platform as 'ios' | 'android' | 'web' | undefined,
        currentPeriodStart: data.current_period_start ? new Date(data.current_period_start) : undefined,
        currentPeriodEnd: data.current_period_end ? new Date(data.current_period_end) : undefined,
      };
    } catch (error) {
      console.error('Error getting subscription from Supabase:', error);
      return {
        tier: 'free',
        isActive: false,
      };
    }
  }

  /**
   * Sync subscription data to Supabase
   */
  private async syncSubscriptionToSupabase(
    userId: string,
    data: {
      status: 'active' | 'cancelled' | 'expired' | 'free';
      platform: 'ios' | 'android' | 'web';
      productId?: string;
      expiresAt?: Date;
      revenuecatSubscriberId?: string;
      currentPeriodStart?: Date;
      currentPeriodEnd?: Date;
    }
  ): Promise<void> {
    try {
      const updateData: any = {
        user_id: userId,
        status: data.status,
        platform: data.platform,
        updated_at: new Date().toISOString(),
      };

      if (data.productId) updateData.product_id = data.productId;
      if (data.expiresAt) updateData.expires_at = data.expiresAt.toISOString();
      if (data.revenuecatSubscriberId) updateData.revenuecat_subscriber_id = data.revenuecatSubscriberId;
      if (data.currentPeriodStart) updateData.current_period_start = data.currentPeriodStart.toISOString();
      if (data.currentPeriodEnd) updateData.current_period_end = data.currentPeriodEnd.toISOString();

      await supabase
        .from('subscriptions')
        .upsert(updateData, { onConflict: 'user_id' });

      // Also update profiles.is_pro
      await supabase
        .from('profiles')
        .update({ is_pro: data.status === 'active' })
        .eq('id', userId);
    } catch (error) {
      console.error('Error syncing subscription to Supabase:', error);
    }
  }

  /**
   * Get available subscription offerings
   * On mobile: Returns RevenueCat offerings
   * On web: Returns null (use Stripe checkout instead)
   */
  async getOfferings(): Promise<SubscriptionOfferings | null> {
    if (Platform.OS === 'web') {
      return null; // Web uses Stripe checkout, not offerings
    }

    await this.initialize();
    const PurchasesModule = getPurchases();
    if (!PurchasesModule) {
      throw new Error('In-app purchases are not available in this build.');
    }

    let offerings: SubscriptionOfferings | null = null;
    let offeringsError: unknown = null;
    try {
      offerings = await PurchasesModule.getOfferings();
    } catch (error) {
      offeringsError = error;
      console.error('Error getting offerings:', error);
    }

    const current = offeringWithPackages(offerings);
    if (current?.availablePackages?.length) {
      return { ...(offerings ?? {}), current };
    }

    // Offerings come back with current=null when Play/App Store doesn't attach
    // the package product. Ask the store for the product directly before giving up.
    const product = await this.fetchStoreProduct(PurchasesModule);
    if (product) {
      // No client-error or log route exists, so this stays a device log.
      console.error('RevenueCat offering missing; buying the store product directly', {
        event: 'rc_offering_missing',
        platform: Platform.OS,
        appVersion: Constants.expoConfig?.version ?? Constants.nativeAppVersion ?? null,
      });
      return {
        current: {
          availablePackages: [
            {
              identifier: '$rc_monthly',
              packageType: 'MONTHLY',
              storeProductFallback: true,
              product,
            },
          ],
        },
      };
    }

    console.error('No purchasable subscription packages or store products', {
      productId: STORE_PRODUCT_IDS[Platform.OS],
      offeringIds: offerings
        ? Object.keys((offerings as { all?: object }).all ?? {})
        : [],
      currentPackages: offerings?.current?.availablePackages?.length ?? 0,
    });
    if (offeringsError) {
      throw offeringsError;
    }
    return offerings;
  }

  private async purchaseStoreProduct(PurchasesModule: any, product: any) {
    const option =
      product?.defaultOption ||
      product?.subscriptionOptions?.find((item: { id?: string }) => item.id === 'monthly') ||
      product?.subscriptionOptions?.[0];

    if (
      Platform.OS === 'android' &&
      option &&
      typeof PurchasesModule.purchaseSubscriptionOption === 'function'
    ) {
      return PurchasesModule.purchaseSubscriptionOption(option);
    }

    return PurchasesModule.purchaseStoreProduct(product);
  }

  private async fetchStoreProduct(PurchasesModule: any): Promise<any | null> {
    const productId = STORE_PRODUCT_IDS[Platform.OS];
    if (!productId || typeof PurchasesModule.getProducts !== 'function') {
      return null;
    }

    try {
      const products = await PurchasesModule.getProducts([productId]);
      return Array.isArray(products) && products.length > 0 ? products[0] : null;
    } catch (error) {
      console.error('Error fetching store product:', error);
      return null;
    }
  }

  /**
   * Purchase a subscription
   * On mobile: Uses RevenueCat purchasePackage
   * On web: Creates Stripe checkout session and returns URL
   * @param accessToken - Optional Supabase access token (use when available to avoid localStorage auth issues)
   */
  async purchaseSubscription(
    packageToPurchase?: any,
    userId?: string,
    accessToken?: string | null
  ): Promise<{ success: boolean; checkoutUrl?: string }> {
    if (Platform.OS === 'web') {
      // Create Stripe checkout session (pass token so redirect works even if localStorage key differs)
      try {
        const response = await api.createCheckoutSession(accessToken);
        const url = response?.checkoutUrl;
        return {
          success: !!url,
          checkoutUrl: url ?? undefined,
        };
      } catch (error) {
        console.error('Error creating Stripe checkout:', error);
        throw error;
      }
    }

    // Mobile: Use RevenueCat
    const PurchasesModule = getPurchases();
    if (!PurchasesModule || !packageToPurchase) {
      throw new Error('Mobile subscriptions coming soon. Please use web app to subscribe.');
    }

    try {
      // Ensure user is identified with RevenueCat if userId provided
      if (userId) {
        await PurchasesModule.logIn(userId);
      }

      const purchaseResult = packageToPurchase.storeProductFallback
        ? await this.purchaseStoreProduct(PurchasesModule, packageToPurchase.product)
        : await PurchasesModule.purchasePackage(packageToPurchase);
      const hasPremium = typeof purchaseResult.customerInfo.entitlements.active['premium'] !== 'undefined';
      
      if (hasPremium) {
        const activeEntitlement = purchaseResult.customerInfo.entitlements.active['premium'];
        const platform = activeEntitlement.store === 'APP_STORE' ? 'ios' : 'android';
        const subscriberId = purchaseResult.originalAppUserId || userId || '';
        
        // Sync to Supabase
        if (subscriberId) {
          await this.syncSubscriptionToSupabase(subscriberId, {
            status: 'active',
            platform,
            productId: activeEntitlement.productIdentifier,
            expiresAt: activeEntitlement.expirationDate ? new Date(activeEntitlement.expirationDate) : undefined,
            revenuecatSubscriberId: subscriberId,
          });
        }

        return { success: true };
      } else {
        throw new Error('Purchase completed but premium was not activated');
      }
    } catch (error: any) {
      if (error.userCancelled) {
        throw new Error('Purchase cancelled');
      }
      throw error;
    }
  }

  /**
   * Restore purchases (mobile only)
   */
  async restorePurchases(userId: string): Promise<boolean> {
    if (Platform.OS === 'web') {
      // Web doesn't have restore purchases
      return false;
    }

    const PurchasesModule = getPurchases();
    if (!PurchasesModule) {
      return false;
    }

    try {
      await PurchasesModule.logIn(userId);
      const customerInfo = await PurchasesModule.restorePurchases();
      const hasPremium = typeof customerInfo.entitlements.active['premium'] !== 'undefined';
      
      if (hasPremium) {
        const activeEntitlement = customerInfo.entitlements.active['premium'];
        const platform = activeEntitlement.store === 'APP_STORE' ? 'ios' : 'android';
        
        await this.syncSubscriptionToSupabase(userId, {
          status: 'active',
          platform,
          productId: activeEntitlement.productIdentifier,
          expiresAt: activeEntitlement.expirationDate ? new Date(activeEntitlement.expirationDate) : undefined,
          revenuecatSubscriberId: customerInfo.originalAppUserId,
        });
      }

      return hasPremium;
    } catch (error) {
      console.error('Error restoring purchases:', error);
      return false;
    }
  }

  /**
   * Log out from RevenueCat (mobile only)
   */
  async logOut(): Promise<void> {
    if (Platform.OS === 'web') {
      return;
    }

    const PurchasesModule = getPurchases();
    if (!PurchasesModule) {
      return;
    }

    try {
      await PurchasesModule.logOut();
    } catch (error) {
      console.error('Error logging out from RevenueCat:', error);
    }
  }
}

export const subscriptionService = new SubscriptionService();
