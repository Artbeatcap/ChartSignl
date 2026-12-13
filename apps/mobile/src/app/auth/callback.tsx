import { clearHandoff, onboardingFields, reserveCallbackChart } from '../../lib/atlasHandoff';
import { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Linking } from 'react-native';
import { supabase } from '../../lib/supabase';
import { getCurrentUser, updateProfile } from '../../lib/api';
import { useOnboardingStore } from '../../store/onboardingStore';
import { useAuthStore } from '../../store/authStore';
import { trackJourney, trackVerificationSuccessOnce } from '../../lib/growthEvents';
import { loadPendingVerification } from '../../lib/pendingVerification';
import { hydrateResendCooldown, resendVerification, useVerificationResend } from '../../lib/verificationResend';
import {
  CallbackType,
  ClassifiedCallbackError,
  classifyCallbackError,
  classifyMissingSession,
} from '../../lib/callbackErrors';
import { colors, typography, spacing } from '../../theme';
import { Button } from '../../components';

/**
 * Auth Callback Handler
 *
 * Handles OAuth redirects, email verification, and password reset callbacks.
 * AuthGate must not redirect away from this screen until processing finishes.
 */
export default function AuthCallbackScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const { answers } = useOnboardingStore();
  const { setSession } = useAuthStore();
  const [status, setStatus] = useState<'processing' | 'success' | 'error'>('processing');
  const [message, setMessage] = useState('Processing...');
  const [classified, setClassified] = useState<ClassifiedCallbackError | null>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const { resendCooldown, isResending } = useVerificationResend(pendingEmail ?? '');
  const handledRef = useRef(false);

  useEffect(() => {
    let subscription: ReturnType<typeof Linking.addEventListener> | null = null;

    const parseTokensFromUrl = (url: string) => {
      const hashStart = url.indexOf('#');
      const queryStart = url.indexOf('?');
      const hashPart = hashStart >= 0 ? url.slice(hashStart + 1) : '';
      const queryPart =
        queryStart >= 0 && (hashStart < 0 || queryStart < hashStart)
          ? url.slice(queryStart + 1).split('#')[0]
          : '';
      const hashParams = hashPart ? new URLSearchParams(hashPart) : null;
      const queryParams = queryPart ? new URLSearchParams(queryPart) : null;
      return {
        accessToken: hashParams?.get('access_token') || queryParams?.get('access_token') || null,
        refreshToken: hashParams?.get('refresh_token') || queryParams?.get('refresh_token') || null,
        type: hashParams?.get('type') || queryParams?.get('type') || null,
        code: queryParams?.get('code') || hashParams?.get('code') || null,
        error: queryParams?.get('error') || hashParams?.get('error') || null,
        errorCode: queryParams?.get('error_code') || hashParams?.get('error_code') || null,
        errorDescription:
          queryParams?.get('error_description') || hashParams?.get('error_description') || null,
      };
    };

    const inferType = (
      type: string | null,
      accessToken: string | null,
      authCode: string | null
    ): CallbackType => {
      if (type === 'signup' || type === 'email_change') return 'email_verification';
      if (type === 'recovery') return 'recovery';
      if (accessToken || authCode) return 'oauth';
      return 'unknown';
    };

    const fail = async (error: unknown, callbackType: CallbackType, errorCode?: string | null) => {
      const result = classifyCallbackError(error, callbackType, { errorCode });
      if (result.kind === 'verification_expired') {
        trackJourney('verification_link_expired');
      }
      if (result.showVerificationRecovery) {
        const pending = await loadPendingVerification();
        if (pending?.email) {
          setPendingEmail(pending.email);
          await hydrateResendCooldown(pending.email);
        }
      }
      setClassified(result);
      setStatus('error');
    };

    const handleCallback = async (deepLinkUrl?: string) => {
      if (handledRef.current) return;
      handledRef.current = true;
      let callbackType: CallbackType = 'unknown';
      let providerErrorCode: string | null = null;
      let releaseChart: (() => void) | undefined;
      try {
        let accessToken: string | null = null;
        let refreshToken: string | null = null;
        let authCode: string | null = null;
        let providerError: string | null = null;
        let providerErrorDescription: string | null = null;

        const applyParsed = (parsed: ReturnType<typeof parseTokensFromUrl>) => {
          accessToken = parsed.accessToken;
          refreshToken = parsed.refreshToken;
          authCode = parsed.code;
          providerError = parsed.error;
          providerErrorCode = parsed.errorCode;
          providerErrorDescription = parsed.errorDescription;
          callbackType = inferType(parsed.type, accessToken, authCode);
          if (callbackType === 'email_verification') setMessage('Verifying your email...');
          else if (callbackType === 'recovery') setMessage('Processing password reset...');
          else if (callbackType === 'oauth') setMessage('Completing sign in...');
        };

        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          applyParsed(parseTokensFromUrl(window.location.href));
        } else if (deepLinkUrl) {
          applyParsed(parseTokensFromUrl(deepLinkUrl));
        } else {
          const url = await Linking.getInitialURL();
          if (url) applyParsed(parseTokensFromUrl(url));
        }

        // Fallback: route params (Expo may pass tokens)
        if (!accessToken && !authCode && params) {
          accessToken = (params.access_token as string) ?? null;
          refreshToken = (params.refresh_token as string) ?? null;
          authCode = (params.code as string) || null;
          providerErrorCode ??= (params.error_code as string) || null;
          if (!providerError) {
            providerError = (params.error as string) || null;
            providerErrorDescription = (params.error_description as string) || null;
          }
          const type = params.type as string;
          if (callbackType === 'unknown') {
            callbackType = inferType(type, accessToken, authCode);
          }
        }

        if (providerError || providerErrorCode) {
          // URLSearchParams and Expo Router have already decoded these values.
          const detail = providerErrorDescription || providerError || providerErrorCode;
          await fail(detail, callbackType, providerErrorCode);
          return;
        }

        if (Platform.OS === 'web' && callbackType === 'recovery') clearHandoff();

        if (Platform.OS === 'web' && callbackType === 'email_verification' && (authCode || accessToken)) {
          releaseChart = reserveCallbackChart();
        }

        if (authCode && !accessToken) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(authCode);
          if (exchangeError) {
            console.error('Callback exchangeCodeForSession error:', exchangeError);
            await fail(exchangeError, callbackType);
            return;
          }
        }

        if (accessToken) {
          const { error: sessionError } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken || '',
          });
          if (sessionError) {
            console.error('Callback setSession error:', sessionError);
            await fail(sessionError, callbackType);
            return;
          }
        }

        await new Promise(resolve => setTimeout(resolve, 300));

        const { data: { session }, error } = await supabase.auth.getSession();
        if (error) {
          console.error('Auth callback error:', error);
          await fail(error, callbackType);
          return;
        }

        if (session) {
          setSession(session);
          await new Promise(resolve => setTimeout(resolve, 300));

          if (callbackType === 'email_verification') {
            const isVerified = !!session.user?.email_confirmed_at;
            if (isVerified) {
              // Analyze will consume the chart after the success message.
              releaseChart = undefined;
              trackVerificationSuccessOnce();
              setStatus('success');
              setMessage('Email verified successfully!');
              setTimeout(() => {
                router.replace('/(tabs)/analyze');
              }, 1500);
              return;
            }
          } else if (callbackType === 'recovery') {
            await new Promise(resolve => setTimeout(resolve, 200));
            router.replace('/auth/reset-password');
            return;
          }

          let hasProfile = false;
          try {
            const profileData = await getCurrentUser();
            hasProfile = !!profileData?.user?.displayName;
          } catch {
            console.log('No profile found, user may be new');
          }

          if (!hasProfile && answers.tradingStyle) {
            try {
              await updateProfile(onboardingFields(answers));
            } catch (e) {
              console.warn('Failed to save onboarding preferences:', e);
            }
          }

          setStatus('success');
          setMessage('Success!');
          router.replace('/(tabs)/analyze');
          return;
        }

        const missing = classifyMissingSession(callbackType);
        if (missing.kind === 'verification_expired') {
          trackJourney('verification_link_expired');
        }
        if (missing.showVerificationRecovery) {
          const pending = await loadPendingVerification();
          if (pending?.email) {
            setPendingEmail(pending.email);
            await hydrateResendCooldown(pending.email);
          }
        }
        setClassified(missing);
        setStatus('error');
      } catch (error) {
        console.error('Callback error:', error);
        await fail(error, callbackType);
      } finally {
        releaseChart?.();
      }
    };

    const handleDeepLink = async (event: { url: string }) => {
      handledRef.current = false;
      await handleCallback(event.url);
    };

    if (Platform.OS !== 'web') {
      subscription = Linking.addEventListener('url', handleDeepLink);
    }

    handleCallback();

    return () => {
      subscription?.remove();
    };
  }, []);

  const handleContinue = () => {
    router.replace('/(tabs)/analyze');
  };

  const handleSignIn = () => {
    router.replace('/(onboarding)/account');
  };

  const handleOpenVerify = () => {
    router.replace('/(onboarding)/verify-email');
  };

  const handleForgotPassword = () => {
    router.replace('/(onboarding)/forgot-password');
  };

  const handleResend = async () => {
    if (!pendingEmail || resendCooldown > 0 || isResending) return;
    setResendNote(null);
    try {
      if (await resendVerification(pendingEmail)) {
        trackJourney('verification_resend');
        setResendNote('New verification email sent. Check your inbox and spam folder.');
      }
    } catch (error) {
      setResendNote(error instanceof Error ? error.message : 'Could not resend email.');
    }
  };

  if (status === 'processing') {
    return (
      <SafeAreaView style={styles.container}>
        <ActivityIndicator size="large" color={colors.primary[500]} />
        <Text style={styles.processingText}>{message}</Text>
      </SafeAreaView>
    );
  }

  if (status === 'success') {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.successIcon}>
          <Text style={styles.successIconText}>✓</Text>
        </View>
        <Text style={styles.title}>{message}</Text>
        <Text style={styles.description}>
          Redirecting you to the app...
        </Text>
      </SafeAreaView>
    );
  }

  const title = classified?.title ?? 'Something went wrong';
  const description = classified?.message ?? 'There was an issue processing your request.';
  const showVerification = classified?.showVerificationRecovery === true;
  const showRecoveryHelp =
    classified?.kind === 'recovery_error' || classified?.kind === 'email_link_expired';

  return (
    <SafeAreaView style={styles.errorScreen} testID="auth-callback-error">
      <ScrollView contentContainerStyle={styles.errorContent}>
        <View style={styles.errorIcon}>
          <Text style={styles.errorIconText}>!</Text>
        </View>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.description}>{description}</Text>
        {showVerification ? (
          <Text style={styles.description}>
            {pendingEmail
              ? 'Check Spam or Junk and open only the newest email.'
              : 'For signup help, select Sign In and enter your email and password to request another link.'}
          </Text>
        ) : null}
        {showVerification && pendingEmail ? (
          <Button
            title={
              isResending
                ? 'Sending…'
                : resendCooldown > 0
                  ? `Resend in ${resendCooldown}s`
                  : 'Resend verification email'
            }
            onPress={handleResend}
            disabled={isResending || resendCooldown > 0}
            size="lg"
            style={styles.button}
            testID="auth-callback-resend"
          />
        ) : null}
        {resendNote ? <Text style={styles.description}>{resendNote}</Text> : null}
        {showVerification && pendingEmail ? (
          <Button
            title="Open verification help"
            onPress={handleOpenVerify}
            size="lg"
            style={styles.button}
            testID="auth-callback-verify-email"
          />
        ) : null}
        {showRecoveryHelp ? (
          <Button
            title="Request a new reset email"
            onPress={handleForgotPassword}
            size="lg"
            style={styles.button}
            testID="auth-callback-forgot-password"
          />
        ) : null}
        <Button
          title="Sign In"
          onPress={handleSignIn}
          variant="outline"
          size="lg"
          style={styles.secondaryButton}
        />
        <Button
          title="Continue to app"
          onPress={handleContinue}
          variant="outline"
          size="lg"
          style={styles.secondaryButton}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.background,
    padding: spacing.xl,
  },
  errorScreen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  errorContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  processingText: {
    ...typography.bodyMd,
    color: colors.neutral[600],
    marginTop: spacing.lg,
    textAlign: 'center',
  },
  successIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: colors.green[100],
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  successIconText: {
    fontSize: 40,
    color: colors.green[600],
  },
  errorIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: colors.red[100],
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  errorIconText: {
    fontSize: 40,
    color: colors.red[600],
    fontWeight: 'bold',
  },
  title: {
    ...typography.headingLg,
    color: colors.neutral[900],
    marginBottom: spacing.sm,
    textAlign: 'center',
  },
  description: {
    ...typography.bodyMd,
    color: colors.neutral[600],
    textAlign: 'center',
    marginBottom: spacing.md,
    lineHeight: 24,
  },
  button: {
    minWidth: 200,
    marginBottom: spacing.sm,
  },
  secondaryButton: {
    minWidth: 200,
    marginTop: spacing.sm,
  },
});
