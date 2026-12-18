import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'
import { metricsText } from '~/server/metrics'
import { LATE_BACKUP_HOURS } from '~/shared/system/overview'

/**
 * Keeps the example monitoring setup (`selfhost/monitoring/`) in step with the code: every alert asks about a metric
 * Folio exports, a standard `up`, a node_exporter metric, or one the backup scripts write for node_exporter's textfile
 * collector, and the compose profile runs Prometheus and Alertmanager with these files.
 */

const read = (file: string) => readFileSync(file, 'utf8')
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : [])

/** PromQL's words that are neither metrics nor functions. */
const KEYWORDS = new Set([
  'and',
  'or',
  'unless',
  'bool',
  'offset',
  'by',
  'without',
  'on',
  'ignoring',
  'group_left',
  'group_right',
])

/**
 * The metric names a PromQL expression reads: its words, leaving out strings, label matchers, ranges, the label lists
 * of `by`, `on` and the like, functions (a word before a parenthesis) and keywords.
 */
function metricNames(expr: string): string[] {
  const bare = expr
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, ' ')
  const names = [...bare.matchAll(/[A-Za-z_:][A-Za-z0-9_:]*(?![A-Za-z0-9_:])(?!\s*\()/g)].map(([word]) => word)
  return [...new Set(names.filter((word) => !KEYWORDS.has(word)))]
}

/** Every series name the metrics endpoint can answer: each metric, and a histogram's or summary's own series. */
async function exportedNames(): Promise<Set<string>> {
  const names = new Set<string>()
  for (const [, name = '', type] of (await metricsText()).matchAll(/^# TYPE (\S+) (\S+)$/gm)) {
    names.add(name)
    if (type === 'histogram') for (const end of ['_bucket', '_sum', '_count']) names.add(`${name}${end}`)
    if (type === 'summary') for (const end of ['_sum', '_count']) names.add(`${name}${end}`)
  }
  return names
}

/** The metrics the backup scripts write to `*.prom` files for node_exporter's textfile collector. */
const backupMetrics = () =>
  ['scripts/backup/backup.ts', 'scripts/backup/restore-check.ts'].flatMap((file) =>
    [...read(file).matchAll(/const METRIC = '([a-z_]+)'/g)].map(([, name]) => name ?? ''),
  )

const isKnown = (name: string, exported: ReadonlySet<string>, backups: readonly string[]) =>
  name === 'up' || name.startsWith('node_') || exported.has(name) || backups.includes(name)

const alertRules = () => {
  const alerts: unknown = parse(read('selfhost/monitoring/alerts.yml'))
  return records(isRecord(alerts) ? alerts.groups : []).flatMap((group) => records(group.rules))
}

describe('metricNames', () => {
  it('reads the metrics of an expression, not its functions, labels, ranges or keywords', () => {
    expect(
      metricNames(
        'sum by (job) (rate(http_requests_total{status=~"5..", job="folio"}[10m])) / on (job) sum(rate(x_total[5m])) > bool 0.05',
      ),
    ).toEqual(['http_requests_total', 'x_total'])
    expect(metricNames('time() - folio_task_last_success_timestamp_seconds > 3 * folio_task_interval_seconds')).toEqual(
      ['folio_task_last_success_timestamp_seconds', 'folio_task_interval_seconds'],
    )
    expect(metricNames('up{job="folio"} == 0')).toEqual(['up'])
  })
})

describe('the alert rules', () => {
  it('raise the five alerts, each with a severity and a summary', () => {
    const rules = alertRules()
    expect(rules.map((rule) => rule.alert)).toEqual([
      'FolioDown',
      'FolioServerErrors',
      'FolioTaskLate',
      'FolioTaskNeverSucceeded',
      'FolioBackupLate',
    ])
    for (const rule of rules) {
      expect(typeof rule.expr).toBe('string')
      expect(isRecord(rule.labels) && typeof rule.labels.severity).toBe('string')
      expect(isRecord(rule.annotations) && typeof rule.annotations.summary).toBe('string')
    }
  })

  it('name only metrics that Folio exports, `up`, node_exporter’s, or the backup’s textfile metrics', async () => {
    const exported = await exportedNames()
    const backups = backupMetrics()
    expect(backups).toEqual([
      'folio_backup_last_success_timestamp_seconds',
      'folio_backup_last_restore_check_timestamp_seconds',
    ])
    const unknown = alertRules().flatMap((rule) =>
      metricNames(String(rule.expr))
        .filter((name) => !isKnown(name, exported, backups))
        .map((name) => `${String(rule.alert)}: ${name}`),
    )
    expect(unknown).toEqual([])
  })

  it('catch a metric nobody exports', async () => {
    const name = metricNames('rate(folio_made_up_total[5m]) > 0')[0] ?? ''
    expect(isKnown(name, await exportedNames(), backupMetrics())).toBe(false)
  })

  it('ask about each thing the issue names: the app, its errors, the tasks and the backup', () => {
    const exprs = Object.fromEntries(alertRules().map((rule) => [String(rule.alert), String(rule.expr)]))
    expect(metricNames(exprs.FolioDown ?? '')).toEqual(['up'])
    expect(metricNames(exprs.FolioServerErrors ?? '')).toEqual(['http_requests_total'])
    expect(metricNames(exprs.FolioTaskLate ?? '')).toEqual([
      'folio_task_last_success_timestamp_seconds',
      'folio_task_interval_seconds',
    ])
    expect(metricNames(exprs.FolioTaskNeverSucceeded ?? '')).toEqual([
      'folio_task_interval_seconds',
      'folio_task_last_success_timestamp_seconds',
    ])
    expect(metricNames(exprs.FolioBackupLate ?? '')).toEqual(['folio_backup_last_success_timestamp_seconds'])
  })
})

describe('the late backup', () => {
  it('is late after the hours the System page flags a late backup after', () => {
    const rule = alertRules().find((alert) => alert.alert === 'FolioBackupLate')
    expect(String(rule?.expr)).toMatch(new RegExp(`> ${LATE_BACKUP_HOURS} \\* 3600$`))
    expect(isRecord(rule?.annotations) && rule.annotations.summary).toBe(
      `No backup has succeeded in ${LATE_BACKUP_HOURS} hours.`,
    )
  })
})

describe('the Prometheus config', () => {
  const config: unknown = parse(read('selfhost/monitoring/prometheus.yml'))
  const settings = isRecord(config) ? config : {}
  const targetsOf = (job: string) =>
    records(settings.scrape_configs)
      .filter((scrape) => scrape.job_name === job)
      .flatMap((scrape) => records(scrape.static_configs))
      .flatMap((statics) => (Array.isArray(statics.targets) ? statics.targets : []))

  it('loads the alert rules and sends alerts to Alertmanager on this machine', () => {
    expect(settings.rule_files).toEqual(['alerts.yml'])
    const alerting = isRecord(settings.alerting) ? settings.alerting : {}
    const targets = records(alerting.alertmanagers)
      .flatMap((manager) => records(manager.static_configs))
      .flatMap((statics) => statics.targets)
    expect(targets).toEqual(['127.0.0.1:9093'])
  })

  it('scrapes Folio’s metrics port and node_exporter on 127.0.0.1', () => {
    expect(targetsOf('folio')).toEqual(['127.0.0.1:9464'])
    expect(targetsOf('node')).toEqual(['127.0.0.1:9100'])
  })
})

describe('the compose file’s monitoring profile', () => {
  const compose: unknown = parse(read('selfhost/compose.yaml'))
  const services = isRecord(compose) && isRecord(compose.services) ? compose.services : {}
  const service = (name: string) => (isRecord(services[name]) ? services[name] : {})

  it.each([
    ['prometheus', ['./monitoring/prometheus.yml:', './monitoring/alerts.yml:']],
    ['alertmanager', ['./monitoring/alertmanager.yml:']],
  ])('runs %s only in the profile, pinned, beside Folio, with its files and no port of its own', (name, files) => {
    const running = service(name)
    expect(running.profiles).toEqual(['monitoring'])
    expect(String(running.image)).toMatch(/^prom\/[a-z]+:v[\d.]+@sha256:[0-9a-f]{64}$/)
    expect(running.network_mode).toBe('service:folio')
    expect(running.ports).toBeUndefined()
    const volumes = Array.isArray(running.volumes) ? running.volumes.map(String) : []
    for (const file of files) expect(volumes.some((volume) => volume.startsWith(file))).toBe(true)
  })

  it('passes METRICS_PORT on to Folio, which serves the metrics on 127.0.0.1 inside its container', () => {
    const environment = service('folio').environment
    expect(isRecord(environment) && 'METRICS_PORT' in environment).toBe(true)
    expect(isRecord(environment) && 'METRICS_HOST' in environment).toBe(false)
  })
})
