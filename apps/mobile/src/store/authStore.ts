import { clearHandoff } from '../lib/atlasHandoff';
import { clearCampaign, clearVerificationSuccessOnce } from '../lib/growthEvents';
import {
  clearPendingVerification,
  ensurePendingVerification,
  loadPendingVerification,
  pendingUserStub,
} from '../lib/pendingVerification';
import { create } from 'zustand';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { subscriptionService } from '../services/subscription.service';

interface AuthState {
  session: Session | null;
  user: User | null;
  isLoading: boolean;
  isInitialized: boolean;
  isPremium: boolean;
  isEmailVerified: boolean;
  showEmailVerificationModal: boolean;
  pendingEmailVerification: boolean;
  
  // Actions
  setSession: (session: Session | null) => void;
  setUserPendingVerification: (user: User) => void;
  initialize: () => Promise<void>;
  signOut: () => Promise<boolean>;
  checkSubscriptionStatus: () => Promise<boolean>;
  refreshSubscription: () => Promise<boolean>;
  checkEmailVerification: () => Promise<boolean>;
  refreshSession: () => Promise<void>;
  setShowEmailVerificationModal: (show: boolean) => void;
  setPendingEmailVerification: (pending: boolean) => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  session: null,
  user: null,
  isLoading: false,
  isInitialized: false,
  isPremium: false,
  isEmailVerified: true, // Default to true until we check
  showEmailVerificationModal: false,
  pendingEmailVerification: false,

  setSession: (session) => {
    const isEmailVerified = !!session?.user?.email_confirmed_at;
    set({
      session,
      user: session?.user ?? null,
      isLoading: false,
      isInitialized: true,
      isEmailVerified,
      pendingEmailVerification: session?.user && !isEmailVerified,
    });
    
    // If we have a user, check their subscription status
    if (session?.user) {
      get().checkSubscriptionStatus();
    }
  },

  setUserPendingVerification: (user) => {
    const isEmailVerified = !!user?.email_confirmed_at;
    set({
      session: null,
      user,
      isLoading: false,
      isInitialized: true,
      isEmailVerified,
      pendingEmailVerification: !isEmailVerified,
    });
    if (!isEmailVerified && user?.email && user.id) {
      void ensurePendingVerification(user.email, user.id);
    }
  },

  initialize: async () => {
    // Prevent multiple simultaneous initializations
    if (get().isInitialized) {
      return;
    }
    
    // Prevent concurrent initialization attempts
    if (get().isLoading) {
      return;
    }
    
    set({ isLoading: true });
    
    try {
      // Get initial session with timeout to prevent hanging
      const sessionPromise = supabase.auth.getSession();
      const timeoutPromise = new Promise<{ data: { session: null }, error: null }>((resolve) => {
        setTimeout(() => resolve({ data: { session: null }, error: null }), 5000);
      });
      
      const { data: { session }, error } = await Promise.race([sessionPromise, timeoutPromise]);
      
      if (error) {
        console.error('Error getting session:', error);
      }
      
      const isEmailVerified = !!session?.user?.email_confirmed_at;

      if (session?.user) {
        if (isEmailVerified) {
          void clearPendingVerification();
        }
        set({
          session,
          user: session.user,
          isLoading: false,
          isInitialized: true,
          isEmailVerified,
          pendingEmailVerification: !isEmailVerified,
        });
        get().checkSubscriptionStatus().catch((err) => {
          console.error('Error checking subscription status during init:', err);
        });
      } else {
        const pending = await loadPendingVerification();
        if (pending) {
          set({
            session: null,
            user: pendingUserStub(pending),
            isLoading: false,
            isInitialized: true,
            isEmailVerified: false,
            pendingEmailVerification: true,
          });
        } else {
          set({
            session: null,
            user: null,
            isLoading: false,
            isInitialized: true,
            isEmailVerified: true,
            pendingEmailVerification: false,
          });
        }
      }

      // Set up auth state change listener (only once)
      supabase.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_OUT') {
          clearHandoff();
          clearCampaign();
          clearVerificationSuccessOnce();
          void clearPendingVerification();
        }

        // When Supabase reports null session (e.g. TOKEN_REFRESHED failure or transient),
        // try refresh once before clearing so we don't log the user out on blips (e.g. opening settings).
        // Do NOT restore on explicit SIGNED_OUT or the sign-out button would appear to do nothing.
        if (!session && get().session && event !== 'SIGNED_OUT') {
          try {
            await get().refreshSession();
            if (get().session) return;
          } catch (_) {
            // Fall through to clear
          }
        }

        // Preserve durable pending-verification users when Supabase has no session yet.
        // Otherwise INITIAL_SESSION / TOKEN_REFRESHED with null would wipe signup state.
        if (!session && event !== 'SIGNED_OUT') {
          const current = get();
          if (current.pendingEmailVerification && current.user && !current.user.email_confirmed_at) {
            return;
          }
          const pending = await loadPendingVerification();
          if (pending) {
            set({
              session: null,
              user: pendingUserStub(pending),
              isEmailVerified: false,
              pendingEmailVerification: true,
            });
            return;
          }
        }

        const isEmailVerified = !!session?.user?.email_confirmed_at;

        set({
          session,
          user: session?.user ?? null,
          isEmailVerified,
          pendingEmailVerification: session?.user && !isEmailVerified,
        });

        // Handle specific events
        if (event === 'SIGNED_IN' && session?.user) {
          await get().checkSubscriptionStatus();
        } else if (event === 'SIGNED_OUT') {
          set({ isPremium: false });
        }

        // If user just verified their email, update state
        if (event === 'USER_UPDATED' && session?.user?.email_confirmed_at) {
          void clearPendingVerification();
          set({
            isEmailVerified: true,
            showEmailVerificationModal: false,
            pendingEmailVerification: false,
          });
        }

        // Fresh session after link/OTP verify — drop pending snapshot
        if (session?.user?.email_confirmed_at) {
          void clearPendingVerification();
        }
      });
      
    } catch (error) {
      console.error('Error initializing auth:', error);
      set({
        session: null,
        user: null,
        isLoading: false,
        isInitialized: true,
        isEmailVerified: false,
      });
    }
  },

  // Force refresh the session from the server to get latest user data
  refreshSession: async () => {
    try {
      // First try to refresh the session
      const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession();
      
      if (refreshError) {
        console.log('Session refresh error (may be expected):', refreshError.message);
      }
      
      if (refreshData?.session) {
        const isEmailVerified = !!refreshData.session.user?.email_confirmed_at;
        set({
          session: refreshData.session,
          user: refreshData.session.user,
          isEmailVerified,
          pendingEmailVerification: refreshData.session.user && !isEmailVerified,
        });
        return;
      }
      
      // Fallback: get current session
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        const isEmailVerified = !!session.user?.email_confirmed_at;
        set({
          session,
          user: session.user,
          isEmailVerified,
          pendingEmailVerification: session.user && !isEmailVerified,
        });
      }
    } catch (error) {
      console.error('Error refreshing session:', error);
    }
  },

  checkEmailVerification: async () => {
    try {
      // Force fetch fresh user data from the server
      const { data: { user }, error } = await supabase.auth.getUser();
      
      if (error) {
        console.error('Error checking email verification:', error);
        return false;
      }
      
      if (user) {
        const isVerified = !!user.email_confirmed_at;
        const currentState = get();
        
        // Only update if verification status changed
        if (currentState.isEmailVerified !== isVerified) {
          console.log('Email verification status changed:', isVerified);
          set({ 
            user,
            isEmailVerified: isVerified,
            pendingEmailVerification: !isVerified,
            showEmailVerificationModal: false,
          });
          
          // If just verified, also refresh the session to get fresh tokens
          if (isVerified && !currentState.isEmailVerified) {
            void clearPendingVerification();
            await get().refreshSession();
          }
        }
        
        return isVerified;
      }
      
      return false;
    } catch (error) {
      console.error('Error in checkEmailVerification:', error);
      return false;
    }
  },

  setShowEmailVerificationModal: (show) => {
    set({ showEmailVerificationModal: show });
  },

  setPendingEmailVerification: (pending) => {
    set({ pendingEmailVerification: pending });
  },

  checkSubscriptionStatus: async () => {
    const user = get().user;
    const session = get().session;
    if (!user) {
      set({ isPremium: false });
      return false;
    }

    try {
      const token = session?.access_token ?? undefined;
      const status = await subscriptionService.getSubscriptionStatus(user.id, token);
      set({ isPremium: status.isActive });
      return status.isActive;
    } catch (error) {
      console.error('Error checking subscription status:', error);
      set({ isPremium: false });
      return false;
    }
  },

  refreshSubscription: async (): Promise<boolean> => {
    const user = get().user;
    const session = get().session;
    if (!user) return false;

    try {
      const token = session?.access_token ?? undefined;
      const status = await subscriptionService.getSubscriptionStatus(user.id, token);
      set({ isPremium: status.isActive });
      return status.isActive;
    } catch (error) {
      console.error('Error refreshing subscription:', error);
      try {
        const token = session?.access_token ?? undefined;
        const status = await subscriptionService.getSubscriptionStatus(user.id, token);
        set({ isPremium: status.isActive });
        return status.isActive;
      } catch (checkError) {
        console.error('Error checking subscription status:', checkError);
        set({ isPremium: false });
        return false;
      }
    }
  },

  signOut: async (): Promise<boolean> => {
    const clearStateAndReturn = () => {
      clearHandoff();
      clearCampaign();
      clearVerificationSuccessOnce();
      void clearPendingVerification();
      set({
        session: null,
        user: null,
        isPremium: false,
        isEmailVerified: true, // Reset to default
        showEmailVerificationModal: false,
        pendingEmailVerification: false,
        isInitialized: true, // Keep initialized so auth gate can redirect
      });
      return true;
    };

    try {
      // Race: do sign-out work with a 4s timeout so we always clear and allow navigation
      const signOutWork = async () => {
        try {
          await subscriptionService.logOut();
        } catch (subError) {
          console.log('Subscription service logout skipped (not initialized or error):', subError);
        }
        const { error } = await supabase.auth.signOut();
        if (error) console.warn('Supabase signOut error (clearing local state anyway):', error);
      };
      await Promise.race([
        signOutWork(),
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);

      return clearStateAndReturn();
    } catch (error) {
      console.error('SignOut error:', error);
      return clearStateAndReturn();
    }
  },
}));
