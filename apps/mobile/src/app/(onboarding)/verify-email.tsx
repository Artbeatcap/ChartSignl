import { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Platform,
  KeyboardAvoidingView,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Button } from '../../components';
import { useAuthStore } from '../../store/authStore';
import { hydrateResendCooldown, resendVerification, useVerificationResend } from '../../lib/verificationResend';
import { trackJourney, trackVerificationSuccessOnce } from '../../lib/growthEvents';
import {
  clearPendingVerification,
  ensurePendingVerification,
  loadPendingVerification,
  pendingUserStub,
} from '../../lib/pendingVerification';
import {
  EMAIL_OTP_LENGTH,
  isCompleteOtp,
  isEmailOtpUiEnabled,
  normalizeOtpInput,
  verificationErrorMessage,
} from '../../lib/emailOtp';
import { supabase } from '../../lib/supabase';
import { colors, typography, spacing, borderRadius } from '../../theme';

/**
 * Dedicated pending-verification experience.
 * OTP code entry is compiled in but hidden until EXPO_PUBLIC_ENABLE_EMAIL_OTP=true
 * and the matching Confirm Signup template is live.
 */
export default function VerifyEmailScreen() {
  const router = useRouter();
  const {
    user,
    session,
    isEmailVerified,
    setUserPendingVerification,
    setSession,
    setPendingEmailVerification,
    checkEmailVerification,
    refreshSession,
  } = useAuthStore();
  const email = user?.email ?? '';
  const { resendCooldown, isResending } = useVerificationResend(email);
  const [showResendSuccess, setShowResendSuccess] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const otpUiEnabled = isEmailOtpUiEnabled();
  // Press and Enter can fire before React has committed the disabled state.
  const requestBusy = useRef(false);
  const resendDisabled = resendCooldown > 0 || isResending || isVerifyingOtp;

  useEffect(() => {
    trackJourney('verification_screen_view');
  }, []);

  // Restore durable pending snapshot if the in-memory store was cleared (refresh).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (user?.email || session) return;
      const pending = await loadPendingVerification();
      if (cancelled || !pending) return;
      setUserPendingVerification(pendingUserStub(pending));
      setPendingEmailVerification(true);
      // Restore remaining cooldown only — do not restart the 60s timer.
      await hydrateResendCooldown(pending.email);
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.email, session, setUserPendingVerification, setPendingEmailVerification]);

  useEffect(() => {
    if (!email) return;
    void hydrateResendCooldown(email);
  }, [email]);

  useEffect(() => {
    if (!showResendSuccess) return;
    const timer = setTimeout(() => setShowResendSuccess(false), 3000);
    return () => clearTimeout(timer);
  }, [showResendSuccess]);

  // Poll while a session exists (link clicked in another tab with session cookies).
  useEffect(() => {
    if (Platform.OS === 'web' && !session) return;
    const interval = setInterval(() => {
      checkEmailVerification();
    }, 15000);
    return () => clearInterval(interval);
  }, [checkEmailVerification, session]);

  useEffect(() => {
    if (isEmailVerified && session) {
      trackVerificationSuccessOnce();
      void clearPendingVerification();
      router.replace('/(tabs)/analyze');
    }
  }, [isEmailVerified, session, router]);

  // Persist without bumping the original pending `at` on reopen.
  useEffect(() => {
    if (user?.id && user.email && !isEmailVerified) {
      void ensurePendingVerification(user.email, user.id);
    }
  }, [user?.id, user?.email, isEmailVerified]);

  const handleResend = async () => {
    if (!email || resendDisabled || requestBusy.current) return;
    requestBusy.current = true;
    setResendError(null);
    try {
      if (await resendVerification(email)) {
        setOtp('');
        setOtpError(null);
        setShowResendSuccess(true);
        trackJourney('verification_resend');
      }
    } catch (error) {
      setResendError(verificationErrorMessage(error, 'resend'));
    } finally {
      requestBusy.current = false;
    }
  };

  const handleChangeEmail = async () => {
    trackJourney('verification_change_email');
    await clearPendingVerification();
    useAuthStore.setState({
      user: null,
      session: null,
      pendingEmailVerification: false,
      isEmailVerified: true,
      showEmailVerificationModal: false,
    });
    router.replace('/(onboarding)/account');
  };

  const handleContinueToApp = () => {
    trackJourney('verification_continue_app');
    router.replace('/(tabs)/analyze');
  };

  const handleSignIn = () => {
    router.replace('/(onboarding)/account');
  };

  const handleIveVerified = async () => {
    setIsChecking(true);
    try {
      await refreshSession();
      const verified = await checkEmailVerification();
      if (verified) {
        trackVerificationSuccessOnce();
        await clearPendingVerification();
        router.replace('/(tabs)/analyze');
        return;
      }
      if (Platform.OS === 'web') {
        window.alert(
          'Not verified yet. Open the link in your email, or sign in if you verified on another device.'
        );
      } else {
        Alert.alert(
          'Not verified yet',
          'Open the link in your email, or sign in if you verified on another device.'
        );
      }
    } finally {
      setIsChecking(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpUiEnabled || !email || !isCompleteOtp(otp) || isResending || requestBusy.current) return;
    requestBusy.current = true;
    setResendError(null);
    setOtpError(null);
    setIsVerifyingOtp(true);
    trackJourney('otp_submit');
    try {
      const token = normalizeOtpInput(otp);
      const { data, error } = await supabase.auth.verifyOtp({
        email,
        token,
        type: 'signup',
      });
      if (error) throw error;
      if (data.session) {
        setSession(data.session);
        await clearPendingVerification();
        trackVerificationSuccessOnce();
        router.replace('/(tabs)/analyze');
        return;
      }
      setOtpError('Code accepted but no session was created. Try the email link, or sign in.');
    } catch (error) {
      setOtpError(verificationErrorMessage(error, 'verify'));
    } finally {
      requestBusy.current = false;
      setIsVerifyingOtp(false);
    }
  };

  if (!email) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.content}>
          <Text style={styles.title}>Verify your email</Text>
          <Text style={styles.body}>
            We could not find a pending signup on this device. Enter your email to create an account
            or sign in.
          </Text>
          <Button title="Back to account" onPress={handleSignIn} size="lg" style={styles.primaryButton} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} testID="verify-email-screen">
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.iconWrap}>
            <Ionicons name="mail-outline" size={40} color={colors.primary[600]} />
          </View>

          <Text style={styles.brand}>ChartSignl</Text>
          <Text style={styles.title}>Check your email</Text>
          <Text style={styles.body}>
            {otpUiEnabled
              ? 'We sent a verification link and 8-digit code to'
              : 'We sent a verification link to'}
            {'\n'}
            <Text style={styles.email}>{email}</Text>
          </Text>

          {otpUiEnabled ? (
            <View style={styles.otpBlock} testID="verify-email-otp">
              <Text style={styles.cardTitle}>Enter your 8-digit code</Text>
              <Text style={styles.otpHint}>
                Paste the full code from your email, or tap the confirmation link instead.
              </Text>
              <TextInput
                testID="verify-email-otp-input"
                style={styles.otpInput}
                value={otp}
                onChangeText={(value) => {
                  setOtp(normalizeOtpInput(value));
                  setOtpError(null);
                }}
                keyboardType="number-pad"
                textContentType="oneTimeCode"
                autoComplete="one-time-code"
                autoCorrect={false}
                importantForAutofill="yes"
                // Allow paste separators before normalizeOtpInput caps the value at eight digits.
                maxLength={EMAIL_OTP_LENGTH * 4}
                placeholder="00000000"
                placeholderTextColor={colors.neutral[400]}
                editable={!isVerifyingOtp && !isResending}
                onSubmitEditing={() => {
                  if (isCompleteOtp(otp)) void handleVerifyOtp();
                }}
              />
              {otpError ? <Text style={styles.errorText}>{otpError}</Text> : null}
              <Button
                title={isVerifyingOtp ? 'Verifying…' : 'Verify code'}
                onPress={handleVerifyOtp}
                disabled={!isCompleteOtp(otp) || isVerifyingOtp || isResending}
                size="lg"
                style={styles.primaryButton}
              />
            </View>
          ) : null}

          <View style={styles.card}>
            <Text style={styles.cardTitle}>How to verify</Text>
            <Text style={styles.step}>1. Open the ChartSignl email on this device or another.</Text>
            <Text style={styles.step}>
              {otpUiEnabled
                ? '2. Enter the 8-digit code here, or tap the confirmation link.'
                : '2. Tap the confirmation link to finish signup.'}
            </Text>
            <Text style={styles.step}>3. Return here — or sign in if you verified elsewhere.</Text>
          </View>

          <View style={styles.tipBox}>
            <Ionicons name="information-circle-outline" size={20} color={colors.amber[700]} />
            <Text style={styles.tipText}>
              No email yet? Check Spam, Junk, and Promotions. Add support@chartsignl.com to your
              contacts, then resend.
            </Text>
          </View>

          {showResendSuccess ? (
            <View style={styles.successRow}>
              <Ionicons name="checkmark-circle" size={20} color={colors.green[600]} />
              <Text style={styles.successText}>Verification email sent</Text>
            </View>
          ) : (
            <TouchableOpacity
              testID="verify-email-resend"
              accessibilityRole="button"
              accessibilityState={{ disabled: resendDisabled }}
              style={[styles.resendButton, resendDisabled && styles.resendDisabled]}
              onPress={handleResend}
              disabled={resendDisabled}
            >
              {isResending ? (
                <ActivityIndicator size="small" color={colors.primary[600]} />
              ) : (
                <Text style={[styles.resendText, resendCooldown > 0 && styles.resendTextMuted]}>
                  {resendCooldown > 0
                    ? `Resend available in ${resendCooldown}s`
                    : "Didn't get it? Resend email"}
                </Text>
              )}
            </TouchableOpacity>
          )}
          {resendError ? <Text style={styles.errorText}>{resendError}</Text> : null}

          <Button
            title={isChecking ? 'Checking…' : "I've verified"}
            onPress={handleIveVerified}
            disabled={isChecking}
            size="lg"
            style={styles.primaryButton}
            testID="verify-email-ive-verified"
          />

          <TouchableOpacity
            testID="verify-email-sign-in"
            style={styles.linkButton}
            onPress={handleSignIn}
          >
            <Text style={styles.linkText}>Verified on another device? Sign in</Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="verify-email-change-email"
            style={styles.linkButton}
            onPress={handleChangeEmail}
          >
            <Text style={styles.linkText}>Wrong email? Change it</Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="verify-email-continue"
            style={styles.secondaryButton}
            onPress={handleContinueToApp}
          >
            <Text style={styles.secondaryText}>Continue to app</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  flex: { flex: 1 },
  scroll: {
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.xl,
    maxWidth: 480,
    width: '100%',
    alignSelf: 'center',
  },
  content: {
    flex: 1,
    padding: spacing.xl,
    justifyContent: 'center',
  },
  iconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.primary[50],
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
    alignSelf: 'center',
  },
  brand: {
    ...typography.labelLg,
    color: colors.primary[700],
    textAlign: 'center',
    marginBottom: spacing.xs,
  },
  title: {
    ...typography.headingLg,
    color: colors.neutral[900],
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  body: {
    ...typography.bodyMd,
    color: colors.neutral[600],
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: spacing.lg,
  },
  email: {
    color: colors.primary[700],
    fontWeight: '600',
  },
  card: {
    backgroundColor: colors.neutral[50],
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.neutral[200],
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  cardTitle: {
    ...typography.labelLg,
    color: colors.neutral[800],
    marginBottom: spacing.sm,
  },
  step: {
    ...typography.bodySm,
    color: colors.neutral[600],
    lineHeight: 20,
    marginBottom: spacing.xs,
  },
  tipBox: {
    flexDirection: 'row',
    gap: spacing.sm,
    backgroundColor: colors.amber[50],
    borderColor: colors.amber[200],
    borderWidth: 1,
    borderRadius: borderRadius.lg,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  tipText: {
    ...typography.bodySm,
    color: colors.amber[800],
    flex: 1,
    lineHeight: 20,
  },
  resendButton: {
    alignItems: 'center',
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  resendDisabled: { opacity: 0.6 },
  resendText: {
    ...typography.bodyMd,
    color: colors.primary[600],
    fontWeight: '600',
  },
  resendTextMuted: {
    color: colors.neutral[400],
  },
  successRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  successText: {
    ...typography.bodyMd,
    color: colors.green[600],
    fontWeight: '500',
  },
  errorText: {
    ...typography.bodySm,
    color: colors.error,
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  otpBlock: {
    marginBottom: spacing.lg,
  },
  otpHint: {
    ...typography.bodySm,
    color: colors.neutral[500],
    marginBottom: spacing.sm,
  },
  otpInput: {
    borderWidth: 1,
    borderColor: colors.neutral[300],
    borderRadius: borderRadius.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    ...typography.headingMd,
    letterSpacing: 6,
    textAlign: 'center',
    color: colors.neutral[900],
    backgroundColor: colors.white,
    marginBottom: spacing.md,
  },
  primaryButton: {
    marginBottom: spacing.md,
  },
  linkButton: {
    paddingVertical: spacing.sm,
    alignItems: 'center',
  },
  linkText: {
    ...typography.bodyMd,
    color: colors.primary[600],
    fontWeight: '500',
  },
  secondaryButton: {
    marginTop: spacing.md,
    paddingVertical: spacing.md,
    alignItems: 'center',
    borderRadius: borderRadius.lg,
    borderWidth: 1,
    borderColor: colors.neutral[300],
  },
  secondaryText: {
    ...typography.bodyMd,
    color: colors.neutral[700],
    fontWeight: '500',
  },
});
