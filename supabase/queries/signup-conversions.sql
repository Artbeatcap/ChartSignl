-- ChartSignl signup conversions. Read-only, aggregate output.
-- Each row follows accounts created in that window through its end.
-- Weeks start Monday in New York. The current week is still in progress.
-- The dedicated +chartsignltest alias is reserved for controlled tests.
-- Other plus-addresses are treated normally. Review the exclusions before reuse.
WITH clock AS (
  SELECT now() AS as_of, date_trunc('week', now() AT TIME ZONE 'America/New_York') AS monday
),
periods AS (
  SELECT 'week to date' AS period, monday AT TIME ZONE 'America/New_York' AS starts, as_of AS ends FROM clock
  UNION ALL
  SELECT 'previous full week', (monday - interval '7 days') AT TIME ZONE 'America/New_York',
         monday AT TIME ZONE 'America/New_York' FROM clock
),
members AS (
  SELECT w.period, w.ends, u.id, u.email_confirmed_at AS confirmed_at,
         CASE WHEN coalesce(u.email,'') ~* '\+chartsignltest@' THEN 'controlled test'
              WHEN lower(coalesce(p.role::text,'')) IN ('admin','owner','staff','test','internal')
                OR coalesce(p.premium_override::text,'') IN ('true','t','1')
                OR coalesce(u.email,'') ~* '(@(chartsignl\.com|example\.(com|org|net)|[^@]+\.(test|invalid))$|^(test|qa|automation)([+._-][^@]*|[0-9]+)?@)'
                THEN 'other excluded'
              ELSE 'eligible' END AS segment
  FROM periods w
  JOIN auth.users u ON u.created_at >= w.starts AND u.created_at < w.ends
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.deleted_at IS NULL AND u.is_anonymous IS NOT TRUE
),
saved AS (
  SELECT analysis_id, user_id, created_at FROM public.analysis_performance_records
  UNION ALL
  SELECT l.id, l.user_id, l.created_at FROM public.chart_analyses l
  WHERE NOT EXISTS (SELECT 1 FROM public.analysis_performance_records r WHERE r.analysis_id=l.id)
),
alerts AS (
  SELECT user_id, created_at FROM public.alert_performance_records
  UNION ALL
  SELECT l.user_id, l.created_at FROM public.price_alerts l
  WHERE NOT EXISTS (SELECT 1 FROM public.alert_performance_records r WHERE r.alert_id=l.id)
),
journey AS (
  SELECT m.*, f.first_save, EXISTS (
    SELECT 1 FROM alerts a
    WHERE a.user_id=m.id AND a.created_at>=f.first_save AND a.created_at<m.ends
  ) AS later_alert
  FROM members m
  LEFT JOIN LATERAL (
    SELECT min(s.created_at) AS first_save FROM saved s
    WHERE s.user_id=m.id AND s.created_at>=m.confirmed_at AND s.created_at<m.ends
  ) f ON true
)
SELECT w.period, w.starts AT TIME ZONE 'America/New_York' AS starts_et,
       w.ends AT TIME ZONE 'America/New_York' AS cutoff_et, k.segment,
       count(j.id) AS signups,
       count(j.id) FILTER (WHERE j.confirmed_at<w.ends) AS confirmed,
       count(j.first_save) AS saved_atlas,
       count(j.id) FILTER (WHERE j.later_alert) AS created_alert_after_save
FROM periods w
CROSS JOIN (VALUES ('eligible'),('controlled test'),('other excluded')) k(segment)
LEFT JOIN journey j ON j.period=w.period AND j.segment=k.segment
GROUP BY w.period,w.starts,w.ends,k.segment
ORDER BY w.starts DESC,k.segment;
