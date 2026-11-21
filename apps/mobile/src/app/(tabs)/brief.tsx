import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  TextInput,
  Platform,
  Linking,
  ActivityIndicator,
  type TextStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import type { DailyContent, LevelSet } from '@chartsignl/core';

import { Button, Card } from '../../components';
import { colors, typography, spacing, borderRadius } from '../../theme';
import { API_URL } from '../../lib/apiConfig';
import { subscribeToNewsletter } from '../../lib/api';
import { htmlToBlocks, type HtmlBlock } from '../../lib/briefHtml';
import { useAuthStore } from '../../store/authStore';

type BriefSource = 'push' | 'email' | 'tab' | 'link';

interface LatestBrief {
  asOf: string;
  edition: string;
  publishedAt: string;
  complete: boolean;
  isToday: boolean;
  content: DailyContent;
}

class BriefLoadError extends Error {
  constructor(readonly kind: 'empty' | 'network') {
    super(kind);
  }
}

const openedAsOf = new Set<string>();

function openSource(src: string | string[] | undefined): BriefSource {
  const value = Array.isArray(src) ? src[0] : src;
  if (value === 'push' || value === 'email' || value === 'link') return value;
  return 'tab';
}

function formatTapePct(pct: number | null): string {
  if (pct == null || Number.isNaN(pct)) return '';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function pctTone(pct: number | null): 'up' | 'down' | 'flat' {
  if (pct == null || Number.isNaN(pct) || pct === 0) return 'flat';
  return pct < 0 ? 'down' : 'up';
}

async function fetchLatestBrief(): Promise<LatestBrief> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/daily-brief/latest`);
  } catch {
    throw new BriefLoadError('network');
  }
  if (response.status === 404) throw new BriefLoadError('empty');
  if (!response.ok) throw new BriefLoadError('network');
  return response.json() as Promise<LatestBrief>;
}

export default function BriefScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ src?: string }>();
  const session = useAuthStore((state) => state.session);
  const isGuest = Platform.OS === 'web' && !session;
  const source = openSource(params.src);

  const query = useQuery({
    queryKey: ['daily-brief', 'latest'],
    queryFn: fetchLatestBrief,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: true,
  });

  useFocusEffect(
    useCallback(() => {
      if (query.isFetched && query.isStale) void query.refetch();
    }, [query.isFetched, query.isStale, query.refetch])
  );

  useEffect(() => {
    const brief = query.data;
    if (!brief?.asOf || openedAsOf.has(brief.asOf)) return;
    openedAsOf.add(brief.asOf);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
    void fetch(`${API_URL}/api/daily-brief/opened`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ asOf: brief.asOf, source, platform: Platform.OS }),
    }).catch(() => {});
  }, [query.data, session?.access_token, source]);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const label = query.data?.content.date_label;
    if (!label) return;
    document.title = `ChartSignl Morning Brief · ${label}`;
  }, [query.data?.content.date_label]);

  const openSymbol = (symbol: string) => {
    router.push({ pathname: '/(tabs)/analyze', params: { symbol } });
  };

  const content = query.data?.content;
  const bias = htmlToBlocks(content?.sections.opening_bias);
  const setup = htmlToBlocks(content?.sections.session_setup_html);
  const watch = htmlToBlocks(content?.sections.todays_watch_html);
  const risk = htmlToBlocks(content?.sections.biggest_risk);
  const headlines = (content?.headlines ?? []).filter((item) => item.headline?.trim());

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={query.isRefetching}
            onRefresh={() => void query.refetch()}
            tintColor={colors.primary[600]}
          />
        }
      >
        <View style={styles.column}>
        <Text style={styles.kicker}>ChartSignl · Morning Brief</Text>
        {query.isLoading ? (
          <Skeleton />
        ) : query.isError || !query.data || !content ? (
          <ErrorCard
            kind={query.error instanceof BriefLoadError ? query.error.kind : 'network'}
            onRetry={() => void query.refetch()}
          />
        ) : (
          <>
            {!query.data.isToday && (
              <View style={styles.banner}>
                <Text style={styles.bannerText}>
                  Today&apos;s brief publishes around 8:30 AM ET on market days.
                </Text>
              </View>
            )}
            <Text style={styles.date}>{content.date_label}</Text>
            {content.generated_at ? (
              <Text style={styles.disclosure}>
                Figures reflect data available at {content.generated_at}.
              </Text>
            ) : null}

            {bias.length ? (
              <Card style={styles.biasCard}>
                <Text style={styles.kickerAccent}>This morning</Text>
                <RichBlocks blocks={bias} />
              </Card>
            ) : null}

            {isGuest ? <GuestCard /> : null}

            {content.tape?.length ? (
              <Section title="Tape">
                <View style={styles.tapeGrid}>
                  {content.tape.map((item) => (
                    <Pressable
                      key={item.symbol}
                      onPress={() => openSymbol(item.symbol)}
                      style={styles.tapeCell}
                    >
                      <Text style={styles.tapeSymbol}>{item.symbol.trim().toUpperCase()}</Text>
                      <Text style={styles.tapePrice}>{item.price}</Text>
                      <Text style={[styles.tapePct, styles[pctTone(item.pct)]]}>
                        {formatTapePct(item.pct)}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </Section>
            ) : null}

            {setup.length ? (
              <Section title="Session Setup">
                <RichBlocks blocks={setup} />
              </Section>
            ) : null}

            {content.sectors?.length ? (
              <Section title="Sectors">
                {content.sectors.map((sector) => (
                  <View key={sector.etf} style={styles.sectorRow}>
                    <Text style={styles.sectorName} numberOfLines={1}>
                      {sector.name}
                    </Text>
                    <Text style={styles.sectorEtf}>{sector.etf}</Text>
                    <Text style={[styles.sectorPct, styles[pctTone(sector.pct)]]}>
                      {formatTapePct(sector.pct)}
                    </Text>
                  </View>
                ))}
              </Section>
            ) : null}

            {content.movers?.length ? (
              <Section title="Movers">
                {content.movers.map((mover) => {
                  const why = htmlToBlocks(
                    (mover.why || '').replace(/No confirmed catalyst in our feed\.?/gi, '').trim()
                  );
                  const flowDriven = why.length === 0 || mover.why?.trim() === 'No headline — flow-driven';
                  return (
                    <View key={mover.ticker} style={styles.mover}>
                      <Pressable onPress={() => openSymbol(mover.ticker)}>
                        <View style={styles.moverHead}>
                          <Text style={styles.symbol}>{mover.ticker}</Text>
                          <Text style={[styles.pct, mover.dir === 'down' ? styles.down : styles.up]}>
                            {mover.pct} · {mover.dir === 'down' ? 'Down' : 'Up'}
                          </Text>
                        </View>
                        {why.length ? (
                          <RichBlocks blocks={why} textStyle={flowDriven ? styles.muted : undefined} />
                        ) : null}
                      </Pressable>
                      {mover.reasonUrl ? (
                        <Pressable onPress={() => void Linking.openURL(mover.reasonUrl!)}>
                          <Text style={styles.link}>Source</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  );
                })}
              </Section>
            ) : null}

            {content.levels && Object.keys(content.levels).length ? (
              <Section title="Levels for today">
                {orderedLevels(content.levels).map(([symbol, level]) => {
                  const ticker = symbol.trim().toUpperCase();
                  return (
                    <Card key={ticker} style={styles.levelCard}>
                      <Text style={styles.levelSymbol}>{ticker}</Text>
                      <LevelLines level={level} />
                      <Pressable
                        onPress={() => openSymbol(ticker)}
                        style={styles.chartButton}
                        android_ripple={{ color: colors.primary[100] }}
                      >
                        <Text style={styles.chartButtonText}>See the chart</Text>
                      </Pressable>
                    </Card>
                  );
                })}
              </Section>
            ) : null}

            {watch.length || content.catalyst_bullets?.length ? (
              <Section title="Today's watch">
                {content.catalyst_bullets?.length ? (
                  content.catalyst_bullets.map((bullet, index) => (
                    <View key={`${bullet.event}-${index}`} style={styles.bullet}>
                      <Text style={styles.symbol}>{formatBriefDate(bullet.date, query.data?.asOf)}</Text>
                      <Text style={styles.body}>{bullet.event}</Text>
                      {bullet.why ? <Text style={styles.muted}>{bullet.why}</Text> : null}
                    </View>
                  ))
                ) : (
                  <RichBlocks blocks={watch} />
                )}
              </Section>
            ) : null}

            {headlines.length ? (
              <Section title="Headlines in Focus">
                {headlines.map((item, index) => (
                  <View key={`${item.headline}-${index}`} style={styles.bullet}>
                    <Text style={styles.heading}>{item.headline}</Text>
                    {item.summary.trim() ? <RichBlocks blocks={htmlToBlocks(item.summary)} /> : null}
                    {item.url ? (
                      <Pressable onPress={() => void Linking.openURL(item.url!)}>
                        <Text style={styles.link}>Open story</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
              </Section>
            ) : null}

            {risk.length ? (
              <Card style={styles.riskCard}>
                <Text style={styles.riskKicker}>The biggest risk</Text>
                <RichBlocks blocks={risk} />
              </Card>
            ) : null}
          </>
        )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function RichBlocks({ blocks, textStyle }: { blocks: HtmlBlock[]; textStyle?: TextStyle }) {
  return (
    <View style={styles.blocks}>
      {blocks.map((block, index) => (
        <Text key={index} style={[styles.body, textStyle]}>
          {block.runs.map((run, runIndex) => (
            <Text key={runIndex} style={run.bold ? styles.bold : undefined}>
              {run.text}
            </Text>
          ))}
        </Text>
      ))}
    </View>
  );
}

const LEVEL_ORDER = ['SPY', 'QQQ', 'IWM', 'DIA'];

function orderedLevels(levels: Record<string, LevelSet>): Array<[string, LevelSet]> {
  return Object.entries(levels).sort(([a], [b]) => {
    const rank = (symbol: string) => {
      const index = LEVEL_ORDER.indexOf(symbol.trim().toUpperCase());
      return index === -1 ? LEVEL_ORDER.length : index;
    };
    return rank(a) - rank(b);
  });
}

function formatBriefDate(raw: string, asOf?: string): string {
  const text = (raw || '').trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!iso) return text;
  const day = `${iso[1]}-${iso[2]}-${iso[3]}`;
  const parsed = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return text;
  if (asOf && day === asOf) return 'Today';
  return parsed.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatLevel(value: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed === '—') return trimmed;
  if (trimmed.startsWith('$')) return trimmed;
  const amount = Number(trimmed.replace(/,/g, ''));
  if (Number.isNaN(amount)) return trimmed;
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function LevelLines({ level }: { level: LevelSet }) {
  const supports = [level.support, level.support2].filter((value): value is string => Boolean(value));
  const resistances = [level.resistance, level.resistance2].filter((value): value is string => Boolean(value));
  return (
    <View style={styles.levelLines}>
      <View style={styles.levelColumns}>
        <View style={styles.levelCol}>
          <Text style={styles.levelLabel}>Support</Text>
          {supports.map((value) => (
            <Text key={value} style={[styles.levelValue, styles.down]}>
              {formatLevel(value)}
            </Text>
          ))}
        </View>
        <View style={styles.levelDivider} />
        <View style={styles.levelCol}>
          <Text style={styles.levelLabel}>Resistance</Text>
          {resistances.map((value) => (
            <Text key={value} style={[styles.levelValue, styles.up]}>
              {formatLevel(value)}
            </Text>
          ))}
        </View>
      </View>
      {level.pivot ? <Text style={styles.muted}>Pivot {formatLevel(level.pivot)}</Text> : null}
    </View>
  );
}

function Skeleton() {
  return (
    <View style={styles.section}>
      <ActivityIndicator color={colors.primary[600]} />
      {[0, 1, 2].map((item) => (
        <View key={item} style={styles.skeleton} />
      ))}
    </View>
  );
}

function ErrorCard({ kind, onRetry }: { kind: 'empty' | 'network'; onRetry: () => void }) {
  return (
    <Card>
      <Text style={styles.heading}>
        {kind === 'empty' ? 'No morning brief has been published yet.' : "The brief didn't load."}
      </Text>
      <Text style={styles.muted}>
        {kind === 'empty'
          ? 'It publishes around 8:30 AM ET on market days.'
          : 'Check the connection and try again.'}
      </Text>
      <Button title="Retry" onPress={onRetry} />
    </Card>
  );
}

function GuestCard() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [state, setState] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = async () => {
    if (state === 'submitting') return;
    setError(null);
    setState('submitting');
    try {
      const result = await subscribeToNewsletter({ email, source: 'brief', website });
      if (result.invalid) {
        setState('error');
        setError("That doesn't look like an email address.");
        return;
      }
      setState('success');
    } catch {
      setState('error');
      setError("Couldn't reach us — try again");
    }
  };

  return (
    <Card style={styles.guestCard}>
      <Text style={styles.heading}>Get this by email each morning</Text>
      {state === 'success' ? (
        <Text style={styles.success}>You&apos;re in. The first brief lands before tomorrow&apos;s open.</Text>
      ) : (
        <>
          <TextInput
            accessibilityLabel="Email"
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={colors.neutral[400]}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
          />
          <TextInput
            value={website}
            onChangeText={setWebsite}
            autoComplete="off"
            caretHidden
            style={styles.honeypot}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <Button
            title={state === 'submitting' ? 'Sending…' : 'Get this by email each morning'}
            onPress={() => void onSubmit()}
            disabled={state === 'submitting'}
            fullWidth
          />
          {error ? <Text style={styles.error}>{error}</Text> : (
            <Text style={styles.muted}>Free. One email each market morning. Unsubscribe anytime.</Text>
          )}
        </>
      )}
      <Button
        title="Create a free account"
        variant="outline"
        onPress={() => router.push('/(onboarding)/account')}
        fullWidth
      />
    </Card>
  );
}

const WEB_COLUMN = 720;

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: {
    flexGrow: 1,
    width: '100%',
    ...(Platform.OS === 'web' && { alignItems: 'center' }),
  },
  column: {
    width: '100%',
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
    ...(Platform.OS === 'web' && { maxWidth: WEB_COLUMN }),
  },
  kicker: { ...typography.labelSm, color: colors.primary[700], letterSpacing: 1.2, textTransform: 'uppercase' },
  kickerAccent: { ...typography.labelSm, color: colors.primary[700] },
  date: { ...typography.headingLg, color: colors.neutral[900] },
  disclosure: { ...typography.bodySm, color: colors.neutral[500] },
  banner: {
    backgroundColor: colors.amber[50],
    borderRadius: borderRadius.md,
    padding: spacing.md,
  },
  bannerText: { ...typography.bodySm, color: colors.neutral[800] },
  biasCard: { backgroundColor: colors.primary[50], gap: spacing.xs },
  riskCard: { backgroundColor: colors.red[50], gap: spacing.xs },
  riskKicker: { ...typography.labelSm, color: colors.error },
  section: { gap: spacing.sm },
  sectionTitle: {
    ...typography.headingSm,
    color: colors.neutral[900],
    borderBottomWidth: 2,
    borderBottomColor: colors.neutral[100],
    paddingBottom: spacing.xs,
  },
  symbol: { ...typography.bodyMd, fontWeight: '700', color: colors.neutral[900] },
  pct: { ...typography.bodySm, fontWeight: '600' },
  up: { color: colors.success },
  down: { color: colors.error },
  flat: { color: colors.neutral[500] },
  tapeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tapeCell: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 128,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.neutral[200],
    borderRadius: borderRadius.lg,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: 2,
  },
  tapeSymbol: {
    ...typography.labelSm,
    color: colors.neutral[500],
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  tapePrice: { ...typography.headingSm, color: colors.neutral[900] },
  tapePct: { ...typography.bodySm, fontWeight: '700' },
  sectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  sectorName: { ...typography.bodyMd, fontWeight: '600', color: colors.neutral[900], flex: 1 },
  sectorEtf: { ...typography.bodySm, color: colors.neutral[500], width: 48, textAlign: 'right' },
  sectorPct: { ...typography.bodySm, fontWeight: '700', width: 72, textAlign: 'right' },
  mover: {
    gap: spacing.xs,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.neutral[100],
  },
  moverHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  body: { ...typography.bodyMd, color: colors.neutral[800] },
  bold: { fontWeight: '700' },
  muted: { ...typography.bodySm, color: colors.neutral[500] },
  heading: { ...typography.headingSm, color: colors.neutral[900] },
  link: { ...typography.bodySm, color: colors.primary[700], fontWeight: '600' },
  bullet: { gap: 4, paddingVertical: spacing.xs },
  blocks: { gap: spacing.sm },
  levelCard: { gap: spacing.sm, alignItems: 'flex-start' },
  levelLines: { gap: spacing.xs, alignSelf: 'stretch' },
  levelSymbol: {
    ...typography.headingSm,
    color: colors.neutral[900],
    fontWeight: '700',
  },
  levelColumns: { flexDirection: 'row', alignItems: 'flex-start' },
  levelCol: { flex: 1, gap: 2 },
  levelDivider: { width: 1, alignSelf: 'stretch', backgroundColor: colors.neutral[100], marginHorizontal: spacing.md },
  levelLabel: {
    ...typography.labelSm,
    color: colors.neutral[500],
    fontWeight: '600',
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
  levelValue: {
    ...typography.bodyMd,
    fontWeight: '700',
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
  chartButton: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primary[50],
    borderWidth: 1,
    borderColor: colors.primary[600],
    borderRadius: borderRadius.md,
    paddingVertical: 8,
    paddingHorizontal: 14,
    elevation: 0,
  },
  chartButtonText: {
    ...typography.labelMd,
    color: colors.primary[700],
    fontWeight: '600',
    ...(Platform.OS === 'android' ? { includeFontPadding: false } : null),
  },
  guestCard: { gap: spacing.sm },
  input: {
    ...typography.bodyMd,
    height: 48,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.neutral[200],
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    color: colors.neutral[900],
  },
  success: { ...typography.bodyMd, color: colors.primary[700], fontWeight: '600' },
  error: { ...typography.bodySm, color: colors.error },
  skeleton: { height: 72, borderRadius: borderRadius.md, backgroundColor: colors.neutral[100] },
  honeypot: { position: 'absolute', left: -10000, height: 1, width: 1, opacity: 0 },
});
