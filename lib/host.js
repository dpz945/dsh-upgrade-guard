import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import semver from '../vendor/semver/index.js'

export const SELF_NAME = 'dsh-upgrade-guard'
export const API_PATH = '/dsh-upgrade-guard/api'
export const SCHEMA_VERSION = 1

const MAX_PACKAGE_JSON_BYTES = 1024 * 1024
const MAX_REQUEST_BYTES = 64 * 1024
const REPORT_RETENTION = 20
const VERSION_RE = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const THIRD_PARTY = 'third-party'
const SELF = 'self'
const STOP_POLICIES = ['strict', 'conflicts', 'conflicts-and-undeclared']

export class GuardHttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'GuardHttpError'
    this.status = status
  }
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function emptySettings() {
  return { schemaVersion: SCHEMA_VERSION, stopPolicy: 'strict', trustedBundles: [] }
}

function sanitizeSettings(raw) {
  if (!isRecord(raw)) return emptySettings()
  const stopPolicy = STOP_POLICIES.includes(raw.stopPolicy) ? raw.stopPolicy : 'strict'
  const trustedBundles = Array.isArray(raw.trustedBundles)
    ? [...new Set(raw.trustedBundles.filter(
        (name) => typeof name === 'string' && name !== '' && name.length <= 200 && name !== SELF_NAME,
      ))].slice(0, 200)
    : []
  return { schemaVersion: SCHEMA_VERSION, stopPolicy, trustedBundles }
}

function hasDeclaredConflict(plugin) {
  const current = plugin.compatibility.current
  const target = plugin.compatibility.target
  return (
    current.state === 'incompatible' ||
    current.state === 'error' ||
    current.state === 'unknown' ||
    target.state === 'incompatible' ||
    target.state === 'error' ||
    target.state === 'unknown' ||
    plugin.runtime.failedRows.length > 0
  )
}

function isExplicitlyDeclaredCompatible(plugin) {
  const current = plugin.compatibility.current
  const target = plugin.compatibility.target
  return (
    current.state === 'compatible' &&
    !current.undeclared &&
    !target.undeclared &&
    (target.state === 'compatible' || target.state === 'not-checked') &&
    !hasDeclaredConflict(plugin)
  )
}

function shouldStopForPolicy(plugin, policy) {
  if (policy === 'conflicts') return hasDeclaredConflict(plugin)
  if (policy === 'conflicts-and-undeclared') return !isExplicitlyDeclaredCompatible(plugin)
  return true
}

function isoAt(nowMs) {
  return new Date(nowMs).toISOString()
}

function safeSegment(value) {
  return String(value || 'default').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'default'
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value))
}

async function readJsonFile(file, maxBytes = MAX_PACKAGE_JSON_BYTES) {
  const stat = await fs.stat(file)
  if (!stat.isFile()) throw new Error('not a file')
  if (stat.size > maxBytes) throw new Error('file is too large')
  const text = await fs.readFile(file, 'utf8')
  return JSON.parse(text.replace(/^\uFEFF/, ''))
}

async function writeFileAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(temporary, text, 'utf8')
  try {
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

function validVersion(version) {
  return typeof version === 'string' && VERSION_RE.test(version) && semver.valid(version) !== null
}

function normalizeTarget(target, runtimeVersion) {
  if (typeof target !== 'string' || target.trim() === '') return null
  const value = target.trim()
  if (!validVersion(value) || !validVersion(runtimeVersion)) return null
  try {
    return semver.gt(value, runtimeVersion, { includePrerelease: true }) ? value : null
  } catch {
    return null
  }
}

function localize(value, language) {
  if (typeof value === 'string') return value
  if (!isRecord(value)) return undefined
  const candidates = language === 'zh' ? ['zh', 'zh-CN', 'en'] : ['en', 'zh']
  for (const key of candidates) {
    if (typeof value[key] === 'string' && value[key] !== '') return value[key]
  }
  for (const item of Object.values(value)) {
    if (typeof item === 'string' && item !== '') return item
  }
  return undefined
}

function truncate(value, max) {
  if (typeof value !== 'string') return ''
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function makeRequirement(key, rawRange) {
  if (typeof rawRange !== 'string' || rawRange.trim() === '') {
    return { key, range: typeof rawRange === 'string' ? rawRange : String(rawRange), valid: false, problem: 'empty-range' }
  }
  const range = rawRange.trim()
  if (range.startsWith('workspace:')) {
    return { key, range, valid: false, problem: 'workspace-range' }
  }
  let valid = false
  try {
    valid = semver.validRange(range, { includePrerelease: true }) !== null
  } catch {
    valid = false
  }
  return valid
    ? { key, range, valid: true }
    : { key, range, valid: false, problem: 'invalid-range' }
}

/**
 * DSH checks engines.dsh alone when it exists; otherwise every DSH peer is checked.
 * The same precedence is mirrored here so a target version is judged like the launcher does.
 */
function requirementsOf(manifest) {
  if (!isRecord(manifest)) return []
  if (isRecord(manifest.engines) && hasOwn(manifest.engines, 'dsh')) {
    return [makeRequirement('engines.dsh', manifest.engines.dsh)]
  }
  if (!isRecord(manifest.peerDependencies)) return []
  const requirements = []
  for (const [key, range] of Object.entries(manifest.peerDependencies)) {
    if (key === '@deepseek-ai/dsh' || key.startsWith('@deepseek-ai/dsh-')) {
      requirements.push(makeRequirement(key, range))
    }
  }
  return requirements
}

function requirementsFromError(error) {
  if (!isRecord(error) || !Array.isArray(error.incompatible)) return []
  const requirements = []
  for (const record of error.incompatible) {
    if (!isRecord(record) || !isRecord(record.requirements)) continue
    for (const [key, range] of Object.entries(record.requirements)) {
      requirements.push(makeRequirement(key, range))
    }
  }
  return requirements
}

function evaluateRequirements(requirements, version) {
  if (!validVersion(version)) {
    return { state: 'unknown', reason: 'runtime-version-unavailable', failures: [], undeclared: false }
  }
  if (requirements.length === 0) {
    return { state: 'compatible', reason: 'no-declared-requirements', failures: [], undeclared: true }
  }
  const failures = []
  for (const requirement of requirements) {
    let accepted = false
    if (requirement.valid) {
      try {
        accepted = semver.satisfies(version, requirement.range, { includePrerelease: true })
      } catch {
        accepted = false
      }
    }
    if (!accepted) {
      failures.push({
        key: requirement.key,
        range: requirement.range,
        reason: requirement.valid ? 'range-not-met' : requirement.problem || 'invalid-range',
      })
    }
  }
  return failures.length === 0
    ? { state: 'compatible', reason: 'requirements-met', failures, undeclared: false }
    : { state: 'incompatible', reason: 'requirements-not-met', failures, undeclared: false }
}

function kindOf(bundle) {
  if (bundle.name === SELF_NAME) return SELF
  return THIRD_PARTY
}

function isLocalBundle(bundle) {
  // `installed` is the manager's record that this profile declares the package. Bundles the
  // Desktop install supplies (for example dsh-desktop-host) are readable but not installed
  // by the user, so they must not be swept into the third-party stop set.
  return bundle.name === SELF_NAME || bundle.installed === true
}

function activeRowsOf(bundle, pluginInfoByEntry) {
  const rows = Array.isArray(bundle.rows) ? bundle.rows : []
  return rows
    .map((row) => {
      const info = typeof row.entryId === 'string' ? pluginInfoByEntry.get(row.entryId) : undefined
      const fiberPhase = info?.fiberPhase ?? null
      const enabled = info?.enabled === true
      return {
        rowId: row.rowId,
        moduleName: row.moduleName,
        entryId: typeof row.entryId === 'string' ? row.entryId : null,
        enabled,
        fiberPhase,
        diagnostic: typeof info?.diagnostic === 'string' ? info.diagnostic : null,
        readOnlyReason: typeof info?.readOnlyReason === 'string' ? info.readOnlyReason : null,
        active: enabled || ['pending', 'loading', 'active', 'failed'].includes(fiberPhase),
      }
    })
    .filter((row) => row.active || row.enabled || row.diagnostic !== null)
}

/** Whether a bundle still owns rows that are off and can be switched back on. */
function hasDisabledRows(bundle, pluginInfoByEntry) {
  const rows = Array.isArray(bundle.rows) ? bundle.rows : []
  return rows.some((row) => {
    if (typeof row.entryId !== 'string') return false
    const info = pluginInfoByEntry.get(row.entryId)
    return info !== undefined && info.enabled !== true && info.readOnlyReason === undefined
  })
}

function summarizeChange(result) {
  if (!isRecord(result)) {
    return { application: 'unknown', changed: false, error: { code: 'empty-result', diagnostic: '' }, warnings: [] }
  }
  const error = isRecord(result.error)
    ? { code: String(result.error.code || 'operation-error'), diagnostic: truncate(String(result.error.diagnostic || ''), 600) }
    : null
  return {
    application: typeof result.application === 'string' ? result.application : 'unknown',
    changed: result.changed === true,
    error,
    warnings: Array.isArray(result.warnings) ? result.warnings.filter((item) => typeof item === 'string').slice(0, 8) : [],
  }
}

async function callChange(operation) {
  try {
    return summarizeChange(await operation())
  } catch (error) {
    return {
      application: 'failed',
      changed: false,
      error: { code: 'exception', diagnostic: truncate(errorMessage(error), 600) },
      warnings: [],
    }
  }
}

function successfulApplication(result) {
  return !result.error && result.application !== 'failed' && result.application !== 'cancelled'
}

function stopFailureReason(error, language) {
  if (isRecord(error)) {
    const parts = [error.code, error.diagnostic].filter((value) => typeof value === 'string' && value !== '')
    if (parts.length > 0) return parts.join(': ')
  }
  return language === 'en' ? 'The plugin manager could not confirm the stop' : '插件管理器未能确认停用状态'
}

function emptyState() {
  return { schemaVersion: SCHEMA_VERSION, active: null, lastRestore: null, restartPending: [] }
}

function mergeRestartPending(existing, additions) {
  const byName = new Map()
  for (const marker of Array.isArray(existing) ? existing : []) {
    if (isRecord(marker) && typeof marker.name === 'string') byName.set(marker.name, marker)
  }
  for (const marker of Array.isArray(additions) ? additions : []) {
    if (isRecord(marker) && typeof marker.name === 'string') byName.set(marker.name, marker)
  }
  return [...byName.values()]
}

function sanitizeRecovery(raw) {
  if (!isRecord(raw) || raw.schemaVersion !== SCHEMA_VERSION) return emptyState()
  const active = isRecord(raw.active) && Array.isArray(raw.active.plugins)
    ? {
        id: typeof raw.active.id === 'string' ? raw.active.id : 'batch',
        createdAt: typeof raw.active.createdAt === 'string' ? raw.active.createdAt : isoAt(Date.now()),
        fromVersion: typeof raw.active.fromVersion === 'string' ? raw.active.fromVersion : '',
        targetVersion: typeof raw.active.targetVersion === 'string' ? raw.active.targetVersion : null,
        purpose: raw.active.purpose === 'upgrade' ? 'upgrade' : 'stop',
        plugins: raw.active.plugins
          .filter((entry) => isRecord(entry) && typeof entry.name === 'string' && entry.name !== SELF_NAME)
          .map((entry) => ({
            name: entry.name,
            version: typeof entry.version === 'string' ? entry.version : '',
            previousEnabled: entry.previousEnabled === true,
            rows: Array.isArray(entry.rows)
              ? entry.rows
                  .filter((row) => isRecord(row) && typeof row.entryId === 'string' && row.previousEnabled === true)
                  .map((row) => ({ entryId: row.entryId, previousEnabled: true }))
              : [],
            stoppedAt: typeof entry.stoppedAt === 'string' ? entry.stoppedAt : isoAt(Date.now()),
            lastError: typeof entry.lastError === 'string' ? entry.lastError : null,
          })),
      }
    : null
  if (active && active.plugins.length === 0) active.plugins = []
  const restartPending = Array.isArray(raw.restartPending)
    ? raw.restartPending
        .filter(
          (marker) =>
            isRecord(marker) &&
            typeof marker.name === 'string' &&
            marker.name !== SELF_NAME &&
            (marker.reason === 'stop' || marker.reason === 'restore'),
        )
        .map((marker) => ({
          name: marker.name,
          reason: marker.reason,
          at: typeof marker.at === 'string' ? marker.at : isoAt(Date.now()),
        }))
    : []
  return {
    schemaVersion: SCHEMA_VERSION,
    active: active && active.plugins.length > 0 ? active : null,
    lastRestore: isRecord(raw.lastRestore) ? raw.lastRestore : null,
    restartPending,
  }
}

function reportPathSet(dataDir, nowMs, archive) {
  const reports = path.join(dataDir, 'reports')
  const files = {
    latestJson: path.join(reports, 'latest.json'),
    latestMarkdown: path.join(reports, 'latest.md'),
  }
  if (archive) {
    const stamp = isoAt(nowMs).replace(/[:.]/g, '-')
    files.archivedJson = path.join(reports, `guard-${stamp}.json`)
    files.archivedMarkdown = path.join(reports, `guard-${stamp}.md`)
  }
  return files
}

function currentStateOf(bundle, requirements, runtimeVersion, manifestError) {
  const evaluated = evaluateRequirements(requirements, runtimeVersion)
  if (isRecord(bundle.error)) {
    const code = String(bundle.error.code || 'operation-error')
    if (code === 'incompatible-version') {
      return {
        state: 'incompatible',
        reason: 'declared-requirements',
        failures: evaluated.failures,
        undeclared: evaluated.undeclared,
        code,
      }
    }
    return {
      state: 'error',
      reason: 'plugin-manager-error',
      failures: evaluated.failures,
      undeclared: evaluated.undeclared,
      code,
      diagnostic: truncate(String(bundle.error.diagnostic || ''), 600),
    }
  }
  if (manifestError && requirements.length === 0) {
    return {
      state: 'unknown',
      reason: 'manifest-unreadable',
      failures: [],
      undeclared: false,
      diagnostic: truncate(manifestError, 300),
    }
  }
  if (evaluated.state === 'incompatible') {
    // A running exemption does not change the declaration and is never inherited by an
    // upgrade. Show the conflict honestly and record that the manager accepted it anyway.
    return {
      ...evaluated,
      managerAccepted: true,
      warning: 'declared-requirements-not-enforced-by-running-manager',
    }
  }
  return {
    state: evaluated.state,
    reason: evaluated.reason,
    failures: evaluated.failures,
    undeclared: evaluated.undeclared,
    ...(evaluated.state === 'unknown' ? { diagnostic: 'runtime version unavailable' } : {}),
  }
}

function targetStateOf({
  targetVersion,
  runtimeVersion,
  requirements,
  manifestError,
  current,
  bundle,
}) {
  if (!targetVersion) {
    return { state: 'not-checked', version: null, failures: [], undeclared: false, reason: 'no-target-version' }
  }
  if (targetVersion === runtimeVersion) {
    return {
      state: current.state === 'error' ? 'incompatible' : current.state,
      version: targetVersion,
      failures: current.failures || [],
      undeclared: current.undeclared === true,
      reason: current.reason,
    }
  }
  if (requirements.length === 0 && (manifestError || isRecord(bundle.error))) {
    return {
      state: 'unknown',
      version: targetVersion,
      failures: [],
      undeclared: false,
      reason: 'manifest-unreadable',
      diagnostic: truncate(manifestError || String(bundle.error?.diagnostic || bundle.error?.code || ''), 300),
    }
  }
  const evaluated = evaluateRequirements(requirements, targetVersion)
  return { version: targetVersion, ...evaluated }
}

function formatFailures(failures) {
  return (failures || []).map((failure) => `${failure.key} ${failure.range}`).join('; ')
}

function reportPathForPlugin(report, name) {
  return report.plugins.find((plugin) => plugin.name === name)
}

function markdownEscape(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function textTable(headers, rows) {
  const lines = [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`]
  for (const row of rows) {
    lines.push(`| ${row.map((cell) => markdownEscape(cell)).join(' | ')} |`)
  }
  return lines.join('\n')
}

const MARKDOWN_TEXT = {
  zh: {
    title: 'DSH 升级护航报告',
    generated: '生成时间',
    runtime: '当前 DSH 版本',
    target: '目标 DSH 版本',
    targetUnknown: '尚未由官方更新器给出',
    profile: '配置档案',
    verdict: '结论',
    overview: '概览',
    localPlugins: '本机安装的插件',
    plugin: '插件',
    version: '版本',
    current: '当前版本核验',
    targetColumn: '目标版本核验',
    plan: '升级前安排',
    currentCompatible: '兼容',
    currentIncompatible: '不兼容',
    currentError: '读取/管理错误',
    currentUnknown: '无法确认',
    targetCompatible: '兼容',
    targetIncompatible: '不兼容',
    targetUnknown: '无法确认',
    targetNotChecked: '未核验',
    planStop: '将停用',
    planStopped: '已停用',
    planRestart: '重启后生效',
    planKeep: '继续运行（升级护航自身）',
    planKeepTrusted: '信任名单保留运行',
    planKeepPolicy: '按停止策略保留运行',
    noDeclared: '未声明版本限制',
    failures: '未满足的声明',
    attention: '需要关注',
    recovery: '已停用、可恢复的插件',
    none: '无',
    notes: '判定说明',
    note1: '兼容性依据插件 package.json 的 engines.dsh 或 DSH peerDependencies 对照目标版本计算；存在 engines.dsh 时不再检查 peerDependencies。',
    note2: '未声明版本限制的插件按兼容记录，但这不等于其运行时 API 一定兼容；默认的严格策略会在升级前停用所有第三方插件以隔离风险。',
    note3: '“将停用”由当前停止策略和信任名单计算；被策略或信任名单保留的插件仍会运行，其升级风险需你确认。升级护航自身始终保留运行。',
    note4: '停用只修改当前 DSH 配置档案，不卸载插件。升级后可在本页一键恢复声明兼容的插件；不兼容的插件保持停用，待更新后再恢复。',
    note5: '升级由 DSH 桌面版官方更新器执行，安装包校验与最终确认由官方更新器负责。',
    shipped: '随 DSH 安装的组件（保留）',
    count: '个',
    stopped: '已停用',
    willStop: '将停用',
    thirdParty: '本机插件',
    currentIssues: '当前声明不兼容',
    targetIssues: '目标声明不兼容',
    pendingRestore: '待恢复',
    restartPending: '等待重启生效',
    policy: '停止策略',
    policyStrict: '全部第三方插件（严格）',
    policyConflicts: '仅声明冲突与运行异常（保留声明兼容及未声明）',
    policyConflictsUndeclared: '声明冲突、运行异常及未声明项（仅保留明确声明兼容）',
    keptByPolicy: '按策略或信任保留',
    trustedKept: '其中信任名单',
    keptRisk: '被停止策略或信任名单保留运行，升级风险未由本插件隔离',
    summary: '- 当前 DSH 版本：{runtime}\n- 目标版本：{target}\n- 本机安装插件：{total} 个（第三方 {third} 个）\n- 升级前将停用：{stop} 个；当前已停用：{stopped} 个（由升级护航停用 {guard} 个，可恢复；此前已停用 {pre} 个）\n- 声明不兼容：当前 {currentIssues} 个，目标 {targetIssues} 个\n- 待恢复插件：{pending} 个；等待重启生效：{restart} 个',
    runtimeFailure: '运行行异常',
    detailSection: '插件详情',
    noLocal: '没有发现本机安装的插件。',
    restoreFrom: '停用批次来源版本',
    archivedFrom: '官方升级器',
    lastAction: '上次操作结果',
    actionStopped: '已停用',
    actionRestored: '已恢复',
    actionRestart: '重启后生效',
    actionSkipped: '保持停用',
    actionFailed: '未完成',
    actionRemaining: '仍待处理',
    actionOpened: '已打开',
    actionUpdated: '已更新',
    actionAlreadyOpen: '原本已打开',
    actionStillClosed: '仍处于关闭状态',
    actionNone: '本次操作没有需要处理的插件。',
    generatedBy: '由升级护航插件在本机生成，未上传任何数据。',
  },
  en: {
    title: 'DSH Upgrade Guard report',
    generated: 'Generated at',
    runtime: 'Current DSH version',
    target: 'Target DSH version',
    targetUnknown: 'not reported by the official updater yet',
    profile: 'Profile',
    verdict: 'Verdict',
    overview: 'Overview',
    localPlugins: 'Locally installed plugins',
    plugin: 'Plugin',
    version: 'Version',
    current: 'Current-version check',
    targetColumn: 'Target-version check',
    plan: 'Before upgrade',
    currentCompatible: 'Compatible',
    currentIncompatible: 'Incompatible',
    currentError: 'Read/management error',
    currentUnknown: 'Unconfirmed',
    targetCompatible: 'Compatible',
    targetIncompatible: 'Incompatible',
    targetUnknown: 'Unconfirmed',
    targetNotChecked: 'Not checked',
    planStop: 'Will stop',
    planStopped: 'Already stopped',
    planRestart: 'Takes effect on restart',
    planKeep: 'Keep running (Upgrade Guard itself)',
    planKeepTrusted: 'Kept running by trust list',
    planKeepPolicy: 'Kept running by stop policy',
    noDeclared: 'No version restriction declared',
    failures: 'Unmet declarations',
    attention: 'Needs attention',
    recovery: 'Stopped plugins that can be restored',
    none: 'None',
    notes: 'How this is decided',
    note1: 'Compatibility compares the target version with engines.dsh, or with DSH peerDependencies when engines.dsh is absent.',
    note2: 'A plugin with no declared restriction is recorded as compatible, which does not prove runtime API compatibility. The default strict policy stops every third-party plugin before the upgrade to isolate that risk.',
    note3: '“Will stop” is computed from the active stop policy and trust list. Plugins kept by policy or trust continue running, so you own the upgrade risk; Upgrade Guard itself stays running.',
    note4: 'Stopping only changes this DSH profile; nothing is uninstalled. After the upgrade, restore compatible plugins from this page. Incompatible plugins stay stopped until updated.',
    note5: 'Installation and final confirmation are owned by the official DSH Desktop updater.',
    shipped: 'Shipped with DSH (kept)',
    count: '',
    stopped: 'Already stopped',
    willStop: 'Will stop',
    thirdParty: 'Local plugins',
    currentIssues: 'Current declaration conflicts',
    targetIssues: 'Target declaration conflicts',
    pendingRestore: 'Pending restore',
    restartPending: 'Waiting for restart',
    policy: 'Stop policy',
    policyStrict: 'All third-party plugins (strict)',
    policyConflicts: 'Declared conflicts and runtime failures only (keep declared-compatible and undeclared)',
    policyConflictsUndeclared: 'Conflicts, runtime failures and undeclared items (keep only explicitly declared-compatible)',
    keptByPolicy: 'Kept by policy or trust',
    trustedKept: 'of which trusted',
    keptRisk: 'Kept running by stop policy or trust list; the upgrade risk was not isolated by Upgrade Guard',
    summary: '- Current DSH version: {runtime}\n- Target version: {target}\n- Locally installed bundles: {total} ({third} third-party)\n- To stop before upgrade: {stop}; already stopped: {stopped} (stopped by Upgrade Guard: {guard}, restorable; already stopped before: {pre})\n- Incompatible declarations: {currentIssues} now, {targetIssues} at target\n- Pending restore: {pending}; waiting for restart: {restart}',
    runtimeFailure: 'Runtime row failed',
    detailSection: 'Plugin details',
    noLocal: 'No locally installed plugins were found.',
    restoreFrom: 'Stopped from version',
    archivedFrom: 'Official updater',
    lastAction: 'Last operation result',
    actionStopped: 'Stopped',
    actionRestored: 'Restored',
    actionRestart: 'Takes effect after restart',
    actionSkipped: 'Kept stopped',
    actionFailed: 'Not completed',
    actionRemaining: 'Still pending',
    actionOpened: 'Opened',
    actionUpdated: 'Updated',
    actionAlreadyOpen: 'Already open',
    actionStillClosed: 'Still closed',
    actionNone: 'There was nothing to handle in this operation.',
    generatedBy: 'Generated locally by Upgrade Guard. No data is uploaded.',
  },
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function redactReportMarkdown(markdown, localPaths) {
  let result = String(markdown)
  const paths = [...new Set(
    (localPaths || []).filter((value) => typeof value === 'string' && value.length > 2),
  )].sort((left, right) => right.length - left.length)
  for (const localPath of paths) {
    try {
      result = result.replace(new RegExp(escapeRegExp(localPath), 'gi'), '<local-path>')
    } catch {
      // A malformed path must never break report generation.
    }
  }
  result = result.replace(/\b[A-Za-z]:[\\/][^\s|)`]+/g, '<local-path>')
  result = result.replace(/(^|[\s(`])\/(?:home|Users|root)\/[^\s|)`]+/g, '$1<local-path>')
  return result
}

function policyLabel(policy, text) {
  if (policy === 'conflicts') return text.policyConflicts
  if (policy === 'conflicts-and-undeclared') return text.policyConflictsUndeclared
  return text.policyStrict
}

function renderMarkdown(report, language) {
  const text = MARKDOWN_TEXT[language] || MARKDOWN_TEXT.en
  const target = report.targetVersion ? `v${report.targetVersion}` : text.targetUnknown
  const lines = [
    `# ${text.title}`,
    '',
    `- ${text.generated}: ${report.generatedAt}`,
    `- ${text.runtime}: v${report.runtimeVersion}`,
    `- ${text.target}: ${target}`,
    `- ${text.profile}: ${report.profile.name} (${report.profile.dir})`,
    '',
    `## ${text.verdict}`,
    '',
    `**${report.verdict}**`,
    '',
    `## ${text.overview}`,
    '',
    text.summary
      .replace('{runtime}', report.runtimeVersion || '—')
      .replace('{target}', target)
      .replace('{total}', String(report.summary.totalLocal))
      .replace('{third}', String(report.summary.thirdParty))
      .replace('{stop}', String(report.summary.willStop))
      .replace('{stopped}', String(report.summary.alreadyStopped))
      .replace('{currentIssues}', String(report.summary.currentIncompatible))
      .replace('{targetIssues}', String(report.summary.targetIncompatible))
      .replace('{guard}', String(report.summary.stoppedByGuard))
      .replace('{pre}', String(report.summary.preExistingStopped))
      .replace('{pending}', String(report.summary.pendingRestore))
      .replace('{restart}', String(report.summary.restartPending)),
    `- ${text.policy}: ${policyLabel(report.settings ? report.settings.stopPolicy : 'strict', text)}; ${text.keptByPolicy}: ${report.summary.keptByPolicy} (${text.trustedKept}: ${report.summary.trustedKept})`,
    `- ${text.shipped}: ${report.shippedCount}${language === 'zh' ? ' 个' : ''}`,
    '',
    `## ${text.localPlugins}`,
    '',
  ]
  const rows = report.plugins.map((plugin) => [
    plugin.title && plugin.title !== plugin.name ? `${plugin.title} (${plugin.name})` : plugin.name,
    plugin.version || '—',
    labelFor(plugin.compatibility.current, text, 'current', plugin),
    labelFor(plugin.compatibility.target, text, 'target', plugin),
    planLabel(plugin.plan, text),
  ])
  if (rows.length === 0) {
    lines.push(text.noLocal)
  } else {
    lines.push(textTable([text.plugin, text.version, text.current, text.targetColumn, text.plan], rows))
  }
  lines.push('', `## ${text.attention}`, '')
  const attention = []
  for (const plugin of report.plugins) {
    const notes = []
    if (plugin.compatibility.current.failures?.length) {
      notes.push(`${text.current}: ${text.failures}: ${formatFailures(plugin.compatibility.current.failures)}`)
    }
    if (plugin.compatibility.current.diagnostic) notes.push(`${text.current}: ${plugin.compatibility.current.diagnostic}`)
    if (plugin.compatibility.target.failures?.length) {
      notes.push(`${text.targetColumn}: ${text.failures}: ${formatFailures(plugin.compatibility.target.failures)}`)
    }
    if (plugin.runtime.failedRows.length > 0) {
      notes.push(`${text.runtimeFailure}: ${plugin.runtime.failedRows.map((row) => row.rowId).join(', ')}`)
    }
    if (plugin.restartPending) {
      notes.push(`${text.restartPending}: ${plugin.restartPending.reason === 'restore' ? text.planRestart : text.planStopped}`)
    }
    if (
      (plugin.plan === 'keep-trusted' || plugin.plan === 'keep-policy') &&
      hasDeclaredConflict(plugin)
    ) {
      notes.push(text.keptRisk)
    }
    if (notes.length > 0) attention.push(`- **${plugin.title || plugin.name}**: ${notes.join('; ')}`)
  }
  lines.push(...(attention.length > 0 ? attention : [text.none]))
  lines.push('', `## ${text.lastAction}`, '')
  if (report.lastAction) {
    const action = report.lastAction
    const actionLines = []
    if (action.kind === 'stop') {
      if (action.stopped?.length) actionLines.push(`- ${text.actionStopped}: ${action.stopped.join(', ')}`)
      if (action.restartPending?.length) actionLines.push(`- ${text.actionRestart}: ${action.restartPending.join(', ')}`)
      for (const failure of action.failed || []) {
        actionLines.push(`- ${text.actionFailed}: **${failure.name}** — ${failure.reason}`)
      }
    } else if (action.kind === 'restore') {
      if (action.restored?.length) actionLines.push(`- ${text.actionRestored}: ${action.restored.join(', ')}`)
      if (action.restartPending?.length) actionLines.push(`- ${text.actionRestart}: ${action.restartPending.join(', ')}`)
      for (const skipped of action.skipped || []) {
        actionLines.push(`- ${text.actionSkipped}: **${skipped.name}** — ${skipped.reason}`)
      }
      for (const failure of action.failed || []) {
        actionLines.push(`- ${text.actionFailed}: **${failure.name}** — ${failure.reason}`)
      }
      if (typeof action.remaining === 'number' && action.remaining > 0) {
        actionLines.push(`- ${text.actionRemaining}: ${action.remaining}`)
      }
    } else if (action.kind === 'enable') {
      if (action.opened?.length) actionLines.push(`- ${text.actionOpened}: ${action.opened.join(', ')}`)
      if (action.restartPending?.length) actionLines.push(`- ${text.actionRestart}: ${action.restartPending.join(', ')}`)
      if (action.alreadyOpen?.length) actionLines.push(`- ${text.actionAlreadyOpen}: ${action.alreadyOpen.join(', ')}`)
      for (const failure of action.failed || []) {
        actionLines.push(`- ${text.actionFailed}: **${failure.name}** — ${failure.reason}`)
      }
      if (typeof action.remainingClosed === 'number') {
        actionLines.push(`- ${text.actionStillClosed}: ${action.remainingClosed}`)
      }
    } else if (action.kind === 'repair') {
      if (action.updated?.length) {
        actionLines.push(`- ${text.actionUpdated}: ${action.updated.map((item) => `${item.name}@${item.version}`).join(', ')}`)
      }
      if (action.opened?.length) actionLines.push(`- ${text.actionOpened}: ${action.opened.join(', ')}`)
      if (action.restartPending?.length) actionLines.push(`- ${text.actionRestart}: ${action.restartPending.join(', ')}`)
      if (action.alreadyOpen?.length) actionLines.push(`- ${text.actionAlreadyOpen}: ${action.alreadyOpen.join(', ')}`)
      for (const failure of action.failed || []) {
        actionLines.push(`- ${text.actionFailed}: **${failure.name}** — ${failure.reason}`)
      }
      if (typeof action.remainingClosed === 'number') {
        actionLines.push(`- ${text.actionStillClosed}: ${action.remainingClosed}`)
      }
    }
    lines.push(...(actionLines.length > 0 ? actionLines : [text.actionNone]))
  } else {
    lines.push(text.none)
  }
  lines.push('', `## ${text.recovery}`, '')
  const pending = report.recovery.plugins
  lines.push(...(pending.length > 0
    ? pending.map((entry) => `- **${entry.name}** ${entry.version}: ${text.stopped} ${entry.stoppedAt}`)
    : [text.none]))
  lines.push('', `## ${text.notes}`, '', `- ${text.note1}`, `- ${text.note2}`, `- ${text.note3}`, `- ${text.note4}`, `- ${text.note5}`, '', '---', '', text.generatedBy, '')
  return lines.join('\n')
}

function labelFor(compatibility, text, kind, plugin) {
  const state = compatibility.state
  if (state === 'compatible') {
    if (compatibility.undeclared) return `${kind === 'target' ? text.targetCompatible : text.currentCompatible} (${text.noDeclared})`
    return kind === 'target' ? text.targetCompatible : text.currentCompatible
  }
  if (state === 'incompatible') return kind === 'target' ? text.targetIncompatible : text.currentIncompatible
  if (state === 'not-checked') return text.targetNotChecked
  if (state === 'error') return text.currentError
  return kind === 'target' ? text.targetUnknown : text.currentUnknown
}

function planLabel(plan, text) {
  if (plan === 'will-stop') return text.planStop
  if (plan === 'already-stopped') return text.planStopped
  if (plan === 'restart-pending') return text.planRestart
  if (plan === 'keep-trusted') return text.planKeepTrusted
  if (plan === 'keep-policy') return text.planKeepPolicy
  return text.planKeep
}

export function createUpgradeGuard({
  pluginManager,
  env = process.env,
  now = Date.now,
  runtimeVersion: runtimeVersionOverride,
  dataDir: dataDirOverride,
}) {
  if (!pluginManager) throw new Error('pluginManager is required')
  let queue = Promise.resolve()
  const dshHome = env.DSH_HOME || path.join(os.homedir(), '.dsh')
  const profileName = env.DSH_PROFILE || 'desktop'
  const profileDir = env.DSH_PROFILE_DIR || path.join(dshHome, 'profiles', profileName)
  const dataDir = dataDirOverride || env.DSH_UPGRADE_GUARD_HOME || path.join(dshHome, 'upgrade-guard', safeSegment(profileName))
  let runtimeVersionCache = runtimeVersionOverride
  let manifestAliasCache

  function serialize(operation) {
    const result = queue.then(operation, operation)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  async function resolveRuntimeVersion(bundles) {
    if (typeof runtimeVersionCache === 'string' && validVersion(runtimeVersionCache)) return runtimeVersionCache
    const installDir = env.DSH_INSTALL_DIR
    if (typeof installDir === 'string' && installDir !== '') {
      try {
        const manifest = await readJsonFile(path.join(installDir, 'package.json'))
        if (manifest.name === '@deepseek-ai/dsh' && validVersion(manifest.version)) {
          runtimeVersionCache = manifest.version
          return manifest.version
        }
      } catch {
        // Fall back to a bundle the installation supplies.
      }
    }
    const installation = (bundles || []).find(
      (bundle) => bundle.availability === 'installation' && validVersion(bundle.version) && bundle.official !== true,
    )
    if (installation) {
      runtimeVersionCache = installation.version
      return installation.version
    }
    return null
  }

  async function listInventory() {
    const [bundles, plugins] = await Promise.all([pluginManager.listBundles(), pluginManager.listPlugins()])
    return {
      bundles: Array.isArray(bundles) ? bundles : [],
      plugins: Array.isArray(plugins) ? plugins : [],
    }
  }

  async function profileDependencies() {
    if (manifestAliasCache !== undefined) return manifestAliasCache
    try {
      const manifest = await readJsonFile(path.join(profileDir, 'package.json'))
      manifestAliasCache = isRecord(manifest.dependencies) ? manifest.dependencies : {}
    } catch {
      manifestAliasCache = {}
    }
    return manifestAliasCache
  }

  async function manifestCandidates(bundle) {
    const candidates = []
    const add = (candidate) => {
      if (typeof candidate === 'string' && candidate !== '') candidates.push(candidate)
    }
    const nodeModules = path.join(profileDir, 'node_modules')
    add(path.join(nodeModules, ...String(bundle.name).split('/'), 'package.json'))
    const source = typeof bundle.source === 'string' ? bundle.source : ''
    if (source.startsWith('link:') || source.startsWith('file:')) {
      const original = source.slice(source.indexOf(':') + 1)
      add(path.join(path.resolve(profileDir, original), 'package.json'))
    }
    if (bundle.availability !== 'profile') return candidates
    const dependencies = await profileDependencies()
    for (const [alias, spec] of Object.entries(dependencies)) {
      if (alias === bundle.name) continue
      if (typeof spec !== 'string') continue
      const normalized = spec.startsWith('npm:') ? spec.slice(4) : spec
      if (normalized === bundle.name || normalized.startsWith(`${bundle.name}@`)) {
        add(path.join(nodeModules, ...alias.split('/'), 'package.json'))
      }
    }
    return candidates
  }

  async function readBundleManifest(bundle) {
    const candidates = await manifestCandidates(bundle)
    let lastError = 'package.json not found'
    for (const candidate of candidates) {
      try {
        const manifest = await readJsonFile(candidate)
        if (isRecord(manifest) && typeof manifest.name === 'string') {
          return { manifest, error: null, path: candidate }
        }
        lastError = 'package.json is malformed'
      } catch (error) {
        lastError = errorMessage(error)
      }
    }
    return { manifest: null, error: lastError, path: null }
  }

  function describePlugin(bundle, pluginInfoByEntry, runtimeVersion, targetVersion) {
    const kind = kindOf(bundle)
    const rows = activeRowsOf(bundle, pluginInfoByEntry)
    const selected = bundle.enabled === true
    const running = rows.some((row) => row.active)
    return { kind, rows, selected, running, liveRows: rows, activeRows: rows.filter((row) => row.active) }
  }

  async function policyViewOf(bundle, pluginInfoByEntry, runtimeVersion, targetVersion) {
    const { rows } = describePlugin(bundle, pluginInfoByEntry, runtimeVersion, targetVersion)
    const read = await readBundleManifest(bundle)
    let requirements = requirementsOf(read.manifest)
    if (requirements.length === 0) {
      const fallback = requirementsFromError(bundle.error)
      if (fallback.length > 0) requirements = fallback
    }
    const current = currentStateOf(bundle, requirements, runtimeVersion, read.error)
    const target = targetStateOf({ targetVersion, runtimeVersion, requirements, manifestError: read.error, current, bundle })
    const failedRows = rows.filter((row) => row.fiberPhase === 'failed' || row.diagnostic !== null)
    return { compatibility: { current, target }, runtime: { failedRows } }
  }

  async function buildPlugin(
    bundle,
    pluginInfoByEntry,
    runtimeVersion,
    targetVersion,
    language,
    recoveryByPlugin,
    pluginActions,
    restartPendingByPlugin,
    settings,
  ) {
    const { kind, rows, selected, running } = describePlugin(bundle, pluginInfoByEntry, runtimeVersion, targetVersion)
    const read = await readBundleManifest(bundle)
    let requirements = requirementsOf(read.manifest)
    if (requirements.length === 0) {
      const fallback = requirementsFromError(bundle.error)
      if (fallback.length > 0) requirements = fallback
    }
    const current = currentStateOf(bundle, requirements, runtimeVersion, read.error)
    const target = targetStateOf({ targetVersion, runtimeVersion, requirements, manifestError: read.error, current, bundle })
    const failedRows = rows.filter((row) => row.fiberPhase === 'failed' || row.diagnostic !== null)
    const recovery = recoveryByPlugin.get(bundle.name)
    const lastAction = pluginActions && pluginActions.get(bundle.name) ? pluginActions.get(bundle.name) : null
    const restartPending = restartPendingByPlugin && restartPendingByPlugin.get(bundle.name)
      ? restartPendingByPlugin.get(bundle.name)
      : null
    // A recorded stop with a saved deselection can still have live rows on a no-HMR profile.
    // It is already handled and only waits for the restart or restore, so do not ask to stop it again.
    let plan
    if (kind === SELF) {
      plan = 'keep-self'
    } else if (restartPending && restartPending.reason === 'restore') {
      plan = 'restart-pending'
    } else if (!(selected || (running && !recovery))) {
      plan = 'already-stopped'
    } else if (settings.trustedBundles.includes(bundle.name)) {
      plan = 'keep-trusted'
    } else if (
      shouldStopForPolicy(
        { compatibility: { current, target }, runtime: { failedRows } },
        settings.stopPolicy,
      )
    ) {
      plan = 'will-stop'
    } else {
      plan = 'keep-policy'
    }
    const manifestTitle = localize(bundle.meta?.title, language)
    const manifestDescription = localize(bundle.meta?.description, language)
    const version = typeof bundle.version === 'string'
      ? bundle.version
      : typeof read.manifest?.version === 'string'
        ? read.manifest.version
        : ''
    return {
      name: bundle.name,
      title: manifestTitle || bundle.name,
      description: truncate(manifestDescription || (typeof bundle.description === 'string' ? bundle.description : ''), 360),
      version,
      kind,
      official: bundle.official === true,
      installed: bundle.installed === true,
      availability: bundle.availability,
      source: typeof bundle.source === 'string' ? bundle.source : null,
      selected,
      running,
      activeRowCount: rows.filter((row) => row.active).length,
      rows,
      compatibility: { current, target },
      runtime: {
        rowCount: rows.length,
        failedRows: failedRows.map((row) => ({
          rowId: row.rowId,
          moduleName: row.moduleName,
          fiberPhase: row.fiberPhase,
          diagnostic: truncate(row.diagnostic || '', 600),
        })),
      },
      plan,
      canAutoStop: plan === 'will-stop',
      manifestError: read.error ? truncate(read.error, 300) : null,
      recovery: recovery
        ? {
            pending: true,
            stoppedAt: recovery.stoppedAt,
            fromVersion: recovery.fromVersion ?? null,
            targetVersion: recovery.targetVersion ?? null,
            previousEnabled: recovery.previousEnabled === true,
            lastError: typeof recovery.lastError === 'string' ? recovery.lastError : null,
          }
        : null,
      lastAction,
      restartPending,
    }
  }

  function verdictOf(summary, targetVersion, language) {
    const zh = language === 'zh'
    if (summary.pendingRestore > 0 && summary.willStop === 0) {
      return zh
        ? `还有 ${summary.pendingRestore} 个已停用插件等待恢复`
        : `${summary.pendingRestore} stopped plugin(s) are waiting to be restored`
    }
    if (summary.restartPending > 0 && summary.willStop === 0) {
      return zh
        ? `有 ${summary.restartPending} 个插件的更改将在 DSH 重启后生效`
        : `${summary.restartPending} plugin change(s) take effect after DSH restarts`
    }
    if (!targetVersion) {
      if (summary.willStop > 0) {
        const kept = summary.keptByPolicy > 0
          ? (zh ? `，按策略或信任保留 ${summary.keptByPolicy} 个` : `; ${summary.keptByPolicy} kept by policy or trust`)
          : ''
        return zh
          ? `发现 ${summary.willStop} 个插件将在升级前停用${kept}`
          : `${summary.willStop} local plugin(s) will be stopped before upgrading${kept}`
      }
      if (summary.keptByPolicy > 0) {
        return zh
          ? `按当前策略或信任名单保留 ${summary.keptByPolicy} 个运行中的第三方插件，没有需要停用的对象`
          : `${summary.keptByPolicy} running third-party plugin(s) are kept by policy or trust; none need stopping`
      }
      return zh ? '当前没有需要停用的第三方插件' : 'No third-party plugins need stopping'
    }
    if (summary.targetIncompatibleActive > 0) {
      const kept = summary.targetIncompatibleKept > 0
        ? (zh
            ? `；另有 ${summary.targetIncompatibleKept} 个不兼容插件按策略或信任保留运行`
            : `; another ${summary.targetIncompatibleKept} incompatible plugin(s) are kept running by policy or trust`)
        : ''
      return zh
        ? `升级到 v${targetVersion} 前需停用 ${summary.willStop} 个第三方插件，其中 ${summary.targetIncompatibleActive} 个声明不兼容${kept}`
        : `Stop ${summary.willStop} third-party plugin(s) before upgrading to v${targetVersion}; ${summary.targetIncompatibleActive} declare incompatibility${kept}`
    }
    if (summary.targetIncompatibleKept > 0) {
      return zh
        ? `${summary.targetIncompatibleKept} 个不兼容插件被策略或信任名单保留运行，升级风险需你确认`
        : `${summary.targetIncompatibleKept} incompatible plugin(s) are kept running by policy or trust; confirm the upgrade risk`
    }
    if (summary.targetIncompatibleStopped > 0) {
      if (summary.willStop > 0) {
        return zh
          ? `发现 ${summary.willStop} 个待停用插件；另有 ${summary.targetIncompatibleStopped} 个已停用插件不兼容 v${targetVersion}`
          : `${summary.willStop} plugin(s) will be stopped; another ${summary.targetIncompatibleStopped} already-stopped plugin(s) are incompatible with v${targetVersion}`
      }
      return zh
        ? `${summary.targetIncompatibleStopped} 个已停用插件不兼容 v${targetVersion}，更新后再恢复`
        : `${summary.targetIncompatibleStopped} stopped plugin(s) are incompatible with v${targetVersion}; update them before restoring`
    }
    if (summary.willStop > 0) {
      const kept = summary.keptByPolicy > 0
        ? (zh ? `，按策略或信任保留 ${summary.keptByPolicy} 个` : `; ${summary.keptByPolicy} kept by policy or trust`)
        : ''
      return zh
        ? `发现 ${summary.willStop} 个待停用插件；未发现目标版本声明冲突${kept}`
        : `${summary.willStop} plugin(s) will be stopped; no target-version declaration conflicts found${kept}`
    }
    if (summary.keptByPolicy > 0) {
      return zh
        ? `按策略或信任名单保留 ${summary.keptByPolicy} 个运行中的第三方插件，未发现需要停用的对象`
        : `${summary.keptByPolicy} running third-party plugin(s) are kept by policy or trust; none need stopping`
    }
    return zh
      ? '未发现插件声明冲突，升级前无需停用第三方插件'
      : 'No declaration conflicts found; no third-party plugins need stopping before upgrading'
  }

  async function buildReport({
    targetVersion: targetInput,
    language: languageInput,
    archive = false,
    lastAction = null,
    pluginActions = null,
  } = {}) {
    const language = languageInput === 'en' ? 'en' : 'zh'
    const { bundles, plugins } = await listInventory()
    const runtimeVersion = await resolveRuntimeVersion(bundles)
    if (!validVersion(runtimeVersion)) throw new Error('无法确定当前 DSH 版本，无法核验插件兼容性')
    const targetVersion = normalizeTarget(targetInput, runtimeVersion)
    const pluginInfoByEntry = new Map(
      plugins.filter((plugin) => typeof plugin.entryId === 'string').map((plugin) => [plugin.entryId, plugin]),
    )
    const state = await loadState()
    const settings = await loadSettings()
    const recoveryByPlugin = new Map()
    if (state.active) {
      for (const entry of state.active.plugins) {
        recoveryByPlugin.set(entry.name, {
          ...entry,
          fromVersion: state.active.fromVersion,
          targetVersion: state.active.targetVersion,
        })
      }
    }
    const restartPendingByPlugin = new Map()
    const keptMarkers = []
    let markersChanged = false
    for (const marker of state.restartPending || []) {
      const bundle = bundles.find((candidate) => candidate.name === marker.name)
      if (!bundle) {
        markersChanged = true
        continue
      }
      const running = activeRowsOf(bundle, pluginInfoByEntry).some((row) => row.active)
      const selected = bundle.enabled === true
      if (marker.reason === 'restore') {
        if (!selected || running || isRecord(bundle.error)) {
          markersChanged = true
          continue
        }
      } else if (selected || !running) {
        markersChanged = true
        continue
      }
      keptMarkers.push(marker)
      restartPendingByPlugin.set(marker.name, marker)
    }
    if (markersChanged || keptMarkers.length !== (state.restartPending ? state.restartPending.length : 0)) {
      state.restartPending = keptMarkers
      await saveState(state)
    }
    const localBundles = bundles.filter(isLocalBundle)
    const records = []
    for (const bundle of localBundles) {
      records.push(
        await buildPlugin(
          bundle,
          pluginInfoByEntry,
          runtimeVersion,
          targetVersion,
          language,
          recoveryByPlugin,
          pluginActions,
          restartPendingByPlugin,
          settings,
        ),
      )
    }
    const priority = {
      'will-stop': 0,
      'restart-pending': 1,
      'keep-trusted': 2,
      'keep-policy': 3,
      'already-stopped': 4,
      'keep-self': 5,
    }
    records.sort((a, b) => priority[a.plan] - priority[b.plan] || (a.title || a.name).localeCompare(b.title || b.name))
    const thirdParty = records.filter((plugin) => plugin.kind === THIRD_PARTY)
    const willStop = records.filter((plugin) => plugin.plan === 'will-stop')
    const keptByPolicy = thirdParty.filter(
      (plugin) => plugin.plan === 'keep-policy' || plugin.plan === 'keep-trusted',
    )
    const attentionNames = new Set()
    for (const plugin of thirdParty) {
      if ((plugin.recovery && plugin.recovery.pending) || plugin.restartPending) attentionNames.add(plugin.name)
      if (
        (plugin.plan === 'will-stop' || plugin.plan === 'keep-trusted' || plugin.plan === 'keep-policy') &&
        hasDeclaredConflict(plugin)
      ) {
        attentionNames.add(plugin.name)
      }
    }
    const summary = {
      totalLocal: records.length,
      thirdParty: thirdParty.length,
      activeThirdParty: thirdParty.filter((plugin) => plugin.running).length,
      selectedThirdParty: thirdParty.filter((plugin) => plugin.selected).length,
      willStop: willStop.length,
      alreadyStopped: records.filter((plugin) => plugin.plan === 'already-stopped').length,
      currentIncompatible: records.filter((plugin) => plugin.compatibility.current.state === 'incompatible').length,
      activeIncompatible: willStop.filter((plugin) => plugin.compatibility.current.state === 'incompatible').length,
      currentErrors: records.filter((plugin) => plugin.compatibility.current.state === 'error').length,
      runtimeFailures: records.filter((plugin) => plugin.runtime.failedRows.length > 0).length,
      targetChecked: targetVersion !== null,
      targetIncompatible: records.filter((plugin) => plugin.compatibility.target.state === 'incompatible').length,
      targetIncompatibleThirdParty: thirdParty.filter((plugin) => plugin.compatibility.target.state === 'incompatible').length,
      targetIncompatibleActive: willStop.filter((plugin) => plugin.compatibility.target.state === 'incompatible').length,
      targetIncompatibleStopped: thirdParty.filter(
        (plugin) =>
          plugin.plan === 'already-stopped' &&
          plugin.compatibility.target.state === 'incompatible',
      ).length,
      targetIncompatibleKept: keptByPolicy.filter(
        (plugin) => plugin.compatibility.target.state === 'incompatible',
      ).length,
      targetUnknown: records.filter((plugin) => plugin.compatibility.target.state === 'unknown').length,
      closedPlugins: records.filter(
        (plugin) => plugin.kind === THIRD_PARTY && plugin.plan === 'already-stopped' && !plugin.running,
      ).length,
      pendingRestore: state.active ? state.active.plugins.length : 0,
      stoppedByGuard: state.active ? state.active.plugins.length : 0,
      restartPending: keptMarkers.length,
      keptByPolicy: keptByPolicy.length,
      trustedKept: thirdParty.filter((plugin) => plugin.plan === 'keep-trusted').length,
      policyKept: thirdParty.filter((plugin) => plugin.plan === 'keep-policy').length,
      attentionCount: attentionNames.size,
      preExistingStopped: records.filter(
        (plugin) =>
          plugin.kind === THIRD_PARTY &&
          plugin.plan === 'already-stopped' &&
          !plugin.recovery &&
          !plugin.restartPending,
      ).length,
    }
    const nowMs = now()
    const report = {
      schemaVersion: SCHEMA_VERSION,
      generatedAt: isoAt(nowMs),
      language,
      runtimeVersion,
      targetVersion,
      targetNote:
        typeof targetInput === 'string' && targetInput !== '' && targetVersion === null
          ? 'ignored-target-version'
          : null,
      profile: { name: profileName, dir: profileDir },
      shippedCount: bundles.filter((bundle) => !isLocalBundle(bundle)).length,
      settings: { stopPolicy: settings.stopPolicy, trustedBundles: [...settings.trustedBundles] },
      summary,
      plugins: records,
      recovery: state.active
        ? {
            pendingCount: state.active.plugins.length,
            id: state.active.id,
            createdAt: state.active.createdAt,
            fromVersion: state.active.fromVersion,
            targetVersion: state.active.targetVersion,
            purpose: state.active.purpose,
            plugins: state.active.plugins.map((entry) => ({
              name: entry.name,
              version: entry.version,
              previousEnabled: entry.previousEnabled,
              stoppedAt: entry.stoppedAt,
              lastError: entry.lastError,
            })),
          }
        : { pendingCount: 0, plugins: [] },
      verdict: verdictOf(summary, targetVersion, language),
      lastAction: lastAction || null,
      files: reportPathSet(dataDir, nowMs, archive),
    }
    report.markdown = renderMarkdown(report, language)
    report.redactedMarkdown = redactReportMarkdown(report.markdown, [
      profileDir,
      dataDir,
      dshHome,
      env.DSH_INSTALL_DIR,
    ])
    return report
  }

  async function loadState() {
    const file = path.join(dataDir, 'state.json')
    try {
      const raw = await readJsonFile(file)
      return sanitizeRecovery(raw)
    } catch (error) {
      if (error && error.code === 'ENOENT') return emptyState()
      try {
        await fs.mkdir(dataDir, { recursive: true })
        await fs.copyFile(file, path.join(dataDir, `state.corrupt-${Date.now()}.json`))
      } catch {
        // A corrupt optional state file must not prevent a read-only scan.
      }
      return emptyState()
    }
  }

  async function saveState(state) {
    await writeFileAtomic(path.join(dataDir, 'state.json'), `${JSON.stringify(state, null, 2)}\n`)
  }

  async function loadSettings() {
    const file = path.join(dataDir, 'settings.json')
    try {
      return sanitizeSettings(await readJsonFile(file))
    } catch (error) {
      if (error && error.code !== 'ENOENT') {
        try {
          await fs.mkdir(dataDir, { recursive: true })
          await fs.copyFile(file, path.join(dataDir, `settings.corrupt-${Date.now()}.json`))
        } catch {
          // Corrupt optional settings fall back to the strict default.
        }
      }
      return emptySettings()
    }
  }

  async function saveSettingsFile(settings) {
    await writeFileAtomic(path.join(dataDir, 'settings.json'), `${JSON.stringify(settings, null, 2)}\n`)
  }

  async function pruneReports(reportsDir) {
    try {
      const entries = await fs.readdir(reportsDir, { withFileTypes: true })
      const archives = entries
        .filter((entry) => entry.isFile() && /^guard-.*\.(md|json)$/.test(entry.name))
        .map((entry) => entry.name)
        .sort()
      const groups = new Map()
      for (const name of archives) {
        const stem = name.replace(/\.(md|json)$/, '')
        if (!groups.has(stem)) groups.set(stem, [])
        groups.get(stem).push(name)
      }
      const stems = [...groups.keys()].sort().reverse()
      for (const stem of stems.slice(REPORT_RETENTION)) {
        for (const name of groups.get(stem)) {
          await fs.rm(path.join(reportsDir, name), { force: true }).catch(() => {})
        }
      }
    } catch {
      // Retention is best-effort.
    }
  }

  async function writeReport(report) {
    const files = report.files
    const { markdown, redactedMarkdown, ...jsonReport } = report
    await fs.mkdir(path.dirname(files.latestJson), { recursive: true })
    await writeFileAtomic(files.latestJson, `${JSON.stringify(jsonReport, null, 2)}\n`)
    await writeFileAtomic(files.latestMarkdown, markdown)
    if (files.archivedJson && files.archivedMarkdown) {
      await writeFileAtomic(files.archivedJson, `${JSON.stringify(jsonReport, null, 2)}\n`)
      await writeFileAtomic(files.archivedMarkdown, markdown)
      await pruneReports(path.dirname(files.latestJson))
    }
    return report
  }

  async function scan(options = {}) {
    return serialize(async () => {
      const report = await buildReport(options)
      return writeReport(report)
    })
  }

  async function status(options = {}) {
    return serialize(async () => buildReport({
      targetVersion: options.targetVersion,
      language: options.language,
      archive: false,
    }))
  }

  async function setSettings(options = {}) {
    return serialize(async () => {
      const language = options.language === 'en' ? 'en' : 'zh'
      const current = await loadSettings()
      const stopPolicy = options.stopPolicy === undefined ? current.stopPolicy : options.stopPolicy
      if (!STOP_POLICIES.includes(stopPolicy)) {
        throw new GuardHttpError(
          400,
          language === 'en' ? 'unknown stop policy' : '未知的停止策略',
        )
      }
      let trustedBundles = current.trustedBundles
      if (options.trustedBundles !== undefined) {
        if (
          !Array.isArray(options.trustedBundles) ||
          options.trustedBundles.length > 200 ||
          !options.trustedBundles.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 200)
        ) {
          throw new GuardHttpError(
            400,
            language === 'en' ? 'trustedBundles must be an array of plugin names' : 'trustedBundles 必须是插件名称数组',
          )
        }
        const { bundles } = await listInventory()
        const known = new Set(
          bundles
            .filter((bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY)
            .map((bundle) => bundle.name),
        )
        const requested = [...new Set(options.trustedBundles)]
        const unknown = requested.filter((name) => !known.has(name))
        if (unknown.length > 0) {
          throw new GuardHttpError(
            400,
            language === 'en'
              ? `Only locally installed third-party plugins can be trusted: ${unknown.join(', ')}`
              : `只能将本机安装的第三方插件加入信任名单：${unknown.join(', ')}`,
          )
        }
        trustedBundles = requested
      }
      const next = sanitizeSettings({ schemaVersion: SCHEMA_VERSION, stopPolicy, trustedBundles })
      await saveSettingsFile(next)
      const report = await buildReport({
        targetVersion: options.targetVersion,
        language,
        archive: false,
      })
      return {
        report,
        settings: { stopPolicy: next.stopPolicy, trustedBundles: [...next.trustedBundles] },
      }
    })
  }

  function targetSnapshot(bundle, pluginInfoByEntry) {
    const described = describePlugin(bundle, pluginInfoByEntry, null, null)
    return {
      name: bundle.name,
      version: typeof bundle.version === 'string' ? bundle.version : '',
      selected: described.selected,
      running: described.running,
      activeRows: described.activeRows,
      rows: described.rows.map((row) => ({
        entryId: row.entryId,
        previousEnabled: row.enabled === true,
      })),
    }
  }

  function activeThirdPartyWithoutSelf(bundles, pluginInfoByEntry) {
    return bundles.filter(
      (bundle) =>
        isLocalBundle(bundle) &&
        kindOf(bundle) === THIRD_PARTY &&
        (bundle.enabled === true || activeRowsOf(bundle, pluginInfoByEntry).some((row) => row.active)),
    )
  }

  async function stopPlugins(options = {}) {
    return serialize(async () => {
      const purpose = options.purpose === 'upgrade' ? 'upgrade' : 'stop'
      const language = options.language === 'en' ? 'en' : 'zh'
      const { bundles: beforeBundles, plugins: beforePlugins } = await listInventory()
      const runtimeVersion = await resolveRuntimeVersion(beforeBundles)
      if (!validVersion(runtimeVersion)) throw new Error('无法确定当前 DSH 版本，无法执行停用')
      const targetVersion = normalizeTarget(options.targetVersion, runtimeVersion)
      const beforeByEntry = new Map(beforePlugins.map((plugin) => [plugin.entryId, plugin]))
      const localThirdParty = beforeBundles.filter((bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY)
      const settings = await loadSettings()
      const activeThirdParty = activeThirdPartyWithoutSelf(beforeBundles, beforeByEntry)
      let candidates = activeThirdParty
      const only = Array.isArray(options.only) && options.only.length > 0 ? [...new Set(options.only)] : null
      const policyKeptNames = new Set()
      if (only) {
        const known = new Set(localThirdParty.map((bundle) => bundle.name))
        const unknown = only.filter((name) => !known.has(name))
        if (unknown.length > 0) {
          throw new GuardHttpError(400, `只能指定本机第三方插件：${unknown.join(', ')}`)
        }
        const allowed = new Set(only)
        candidates = candidates.filter((bundle) => allowed.has(bundle.name))
      } else {
        const selected = []
        for (const bundle of activeThirdParty) {
          if (settings.trustedBundles.includes(bundle.name)) {
            policyKeptNames.add(bundle.name)
            continue
          }
          const policyView = await policyViewOf(bundle, beforeByEntry, runtimeVersion, targetVersion)
          if (shouldStopForPolicy(policyView, settings.stopPolicy)) selected.push(bundle)
          else policyKeptNames.add(bundle.name)
        }
        candidates = selected
      }

      const beforeSnapshots = new Map()
      for (const bundle of candidates) beforeSnapshots.set(bundle.name, targetSnapshot(bundle, beforeByEntry))

      const resultByTarget = new Map()
      for (const bundle of candidates) {
        const snapshot = beforeSnapshots.get(bundle.name)
        if (!snapshot) continue
        const result = await callChange(() => pluginManager.setBundleEnabled(bundle.name, false))
        resultByTarget.set(bundle.name, { bundle: result, rows: [] })
      }

      async function refresh() {
        const [bundles, plugins] = await Promise.all([pluginManager.listBundles(), pluginManager.listPlugins()])
        return { bundles, plugins, byEntry: new Map(plugins.map((plugin) => [plugin.entryId, plugin])) }
      }

      let after = await refresh()
      for (const name of candidates.map((bundle) => bundle.name)) {
        const entry = resultByTarget.get(name)
        let bundleAfter = after.bundles.find((bundle) => bundle.name === name)
        let activeRows = bundleAfter ? activeRowsOf(bundleAfter, after.byEntry).filter((row) => row.active) : []
        const bundleResult = entry?.bundle
        let restartRequired = bundleResult?.application === 'restart-required'
        if (activeRows.length > 0 && !restartRequired) {
          for (const row of activeRows) {
            if (!row.entryId || row.enabled !== true) continue
            const rowResult = await callChange(() => pluginManager.setPluginEnabled(row.entryId, false))
            entry?.rows.push({ entryId: row.entryId, rowId: row.rowId, result: rowResult })
            if (rowResult.application === 'restart-required') restartRequired = true
          }
          after = await refresh()
          bundleAfter = after.bundles.find((bundle) => bundle.name === name)
          activeRows = bundleAfter ? activeRowsOf(bundleAfter, after.byEntry).filter((row) => row.active) : []
        }
        entry.restartRequired = restartRequired
        entry.savedDisabled = bundleAfter?.enabled === false
        entry.residualActiveRows = activeRows.filter((row) => row.active)
        if (!entry.savedDisabled) entry.status = 'failed'
        else if (activeRows.length === 0) entry.status = 'stopped'
        else if (restartRequired) entry.status = 'restart-pending'
        else entry.status = 'failed'
      }

      after = await refresh()
      const finalByEntry = after.byEntry
      const state = await loadState()
      const changedRecords = []
      for (const name of candidates.map((bundle) => bundle.name)) {
        const entry = resultByTarget.get(name)
        const before = beforeSnapshots.get(name)
        const bundleAfter = after.bundles.find((bundle) => bundle.name === name)
        if (!entry || !before) continue
        const afterSelected = bundleAfter?.enabled === true
        const afterRows = bundleAfter ? activeRowsOf(bundleAfter, finalByEntry) : []
        const changedSelection = before.selected !== afterSelected
        const changedRows = before.rows.some((row) => {
          if (!row.entryId) return false
          const nowRow = afterRows.find((candidate) => candidate.entryId === row.entryId)
          return row.previousEnabled !== (nowRow?.enabled === true)
        })
        if (!changedSelection && !changedRows) continue
        const rows = before.rows.filter((row) => row.entryId && row.previousEnabled === true)
        changedRecords.push({
          name,
          version: before.version,
          previousEnabled: before.selected,
          rows,
          stoppedAt: isoAt(now()),
          lastError: null,
        })
      }

      if (changedRecords.length > 0) {
        const nowIso = isoAt(now())
        if (!state.active) {
          state.active = {
            id: `guard-${now()}`,
            createdAt: nowIso,
            fromVersion: runtimeVersion,
            targetVersion,
            purpose,
            plugins: [],
          }
        } else {
          if (targetVersion) state.active.targetVersion = targetVersion
          state.active.purpose = purpose
        }
        for (const record of changedRecords) {
          const existing = state.active.plugins.find((plugin) => plugin.name === record.name)
          if (existing) {
            const knownRows = new Set(existing.rows.map((row) => row.entryId))
            for (const row of record.rows) {
              if (!knownRows.has(row.entryId)) existing.rows.push(row)
            }
            continue
          }
          state.active.plugins.push(record)
        }
        await saveState(state)
      }

      const diagnostic = after.bundles
      const finalThirdParty = diagnostic.filter((bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY)
      const restartPendingNames = new Set(
        [...resultByTarget.entries()].filter(([, entry]) => entry.restartRequired).map(([name]) => name),
      )
      const failedTargets = [...resultByTarget.entries()].filter(([, entry]) => entry.status === 'failed')
      const remainingActive = activeThirdPartyWithoutSelf(after.bundles, finalByEntry)
      // Active plugins kept on purpose by the selected policy or trust list are not failures.
      // With an explicit `only` list there are no such exemptions: the upgrade path needs every
      // remaining active plugin to be either stopped, restart-pending, or absent.
      const unexpectedRemaining = remainingActive.filter((bundle) => !policyKeptNames.has(bundle.name))
      const unsafeRemaining = unexpectedRemaining.filter(
        (bundle) =>
          bundle.enabled === true ||
          (activeRowsOf(bundle, finalByEntry).length > 0 && !restartPendingNames.has(bundle.name)),
      )
      const upgradeReady = failedTargets.length === 0 && unsafeRemaining.length === 0
      const results = candidates.map((bundle) => {
        const name = bundle.name
        const entry = resultByTarget.get(name)
        const bundleAfter = after.bundles.find((candidate) => candidate.name === name)
        const active = bundleAfter ? activeRowsOf(bundleAfter, finalByEntry).filter((row) => row.active) : []
        const status = entry?.status || 'failed'
        const error = entry?.bundle?.error || entry?.rows.find((row) => row.result.error)?.result.error || null
        return {
          name,
          status,
          application: entry?.bundle?.application || 'unknown',
          bundleChanged: entry?.bundle?.changed === true,
          savedDisabled: bundleAfter?.enabled === false,
          restartRequired: entry?.restartRequired === true,
          residualActiveRows: active.length,
          error,
          reason: status === 'failed' ? stopFailureReason(error, language) : null,
          rowResults: entry?.rows || [],
        }
      })
      const failed = results
        .filter((result) => result.status === 'failed')
        .map((result) => ({
          name: result.name,
          error: result.error || { code: 'not-stopped', diagnostic: '' },
          reason: result.reason || stopFailureReason(result.error, language),
        }))
      const action = {
        purpose,
        tried: candidates.map((bundle) => bundle.name),
        results,
        stopped: results.filter((result) => result.status === 'stopped').map((result) => result.name),
        restartPending: results.filter((result) => result.status === 'restart-pending').map((result) => result.name),
        failed,
        changed: changedRecords.map((record) => record.name),
        remainingActive: remainingActive.map((bundle) => bundle.name),
        keptByPolicy: [...policyKeptNames],
        unsafeRemaining: unsafeRemaining.map((bundle) => bundle.name),
        upgradeReady,
      }
      if (action.restartPending.length > 0) {
        const markerState = await loadState()
        markerState.restartPending = mergeRestartPending(
          markerState.restartPending,
          action.restartPending.map((name) => ({ name, reason: 'stop', at: isoAt(now()) })),
        )
        await saveState(markerState)
      }
      const lastActionFailures = failed.map((failure) => ({ name: failure.name, reason: failure.reason }))
      const attemptedNames = new Set(candidates.map((bundle) => bundle.name))
      for (const name of action.unsafeRemaining) {
        // With an explicit `only` list, other active plugins were not attempted and
        // must stay in their normal plan instead of being reported as failed stops.
        if (!attemptedNames.has(name)) continue
        if (lastActionFailures.some((failure) => failure.name === name)) continue
        lastActionFailures.push({
          name,
          reason: language === 'en'
            ? 'The plugin is still active after the stop attempt'
            : '停用后仍有运行中的插件',
        })
      }
      const pluginActions = new Map(
        lastActionFailures.map((failure) => [
          failure.name,
          { kind: 'stop', status: 'failed', reason: failure.reason },
        ]),
      )
      const lastAction = {
        kind: 'stop',
        stopped: action.stopped,
        restartPending: action.restartPending,
        failed: lastActionFailures,
      }
      const report = await buildReport({
        targetVersion,
        language,
        archive: true,
        lastAction,
        pluginActions,
      })
      await writeReport(report)
      return { report, action }
    })
  }

  async function enablePlugins(options = {}) {
    const execute = async () => {
      const language = options.language === 'en' ? 'en' : 'zh'
      const { bundles: beforeBundles, plugins: beforePlugins } = await listInventory()
      const runtimeVersion = await resolveRuntimeVersion(beforeBundles)
      if (!validVersion(runtimeVersion)) throw new Error('无法确定当前 DSH 版本，无法执行打开')
      const targetVersion = normalizeTarget(options.targetVersion, runtimeVersion)
      const initialByEntry = new Map(beforePlugins.map((plugin) => [plugin.entryId, plugin]))
      const localThirdParty = beforeBundles.filter(
        (bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY,
      )
      const requested = Array.isArray(options.names) && options.names.length > 0
        ? [...new Set(options.names)]
        : null
      let candidates
      if (requested) {
        const byName = new Map(localThirdParty.map((bundle) => [bundle.name, bundle]))
        const unknown = requested.filter((name) => !byName.has(name))
        if (unknown.length > 0) {
          throw new GuardHttpError(
            400,
            language === 'en'
              ? `Only locally installed third-party plugins can be opened: ${unknown.join(', ')}`
              : `只能打开本机安装的第三方插件：${unknown.join(', ')}`,
          )
        }
        candidates = requested.map((name) => byName.get(name))
      } else {
        candidates = localThirdParty.filter((bundle) => {
          const described = describePlugin(bundle, initialByEntry, runtimeVersion, targetVersion)
          if (described.running) return false
          // Selected-but-not-running is a half-open plugin: a stale row-level disable override
          // survived the bundle selection. Let "open" repair it instead of reporting it open.
          return !described.selected || hasDisabledRows(bundle, initialByEntry)
        })
      }

      const alreadyOpenBefore = new Set()
      const changeByName = new Map()
      for (const bundle of candidates) {
        const described = describePlugin(bundle, initialByEntry, runtimeVersion, targetVersion)
        if (described.running) {
          alreadyOpenBefore.add(bundle.name)
          continue
        }
        if (described.selected) continue
        const result = await callChange(() => pluginManager.setBundleEnabled(bundle.name, true))
        changeByName.set(bundle.name, result)
      }

      async function refresh() {
        const [bundles, plugins] = await Promise.all([pluginManager.listBundles(), pluginManager.listPlugins()])
        return { bundles, plugins, byEntry: new Map(plugins.map((plugin) => [plugin.entryId, plugin])) }
      }

      let after = await refresh()

      // setBundleEnabled only selects the bundle layer; rows that an earlier row-level override
      // left disabled stay off, leaving a selected bundle with no running rows. Re-enable them
      // explicitly, the same way the restore path does.
      const rowChangesByName = new Map()
      for (const bundle of candidates) {
        const name = bundle.name
        if (alreadyOpenBefore.has(name)) continue
        const change = changeByName.get(name)
        if (change?.error) continue
        const liveBundle = after.bundles.find((candidate) => candidate.name === name)
        if (!liveBundle || liveBundle.enabled !== true) continue
        const rows = Array.isArray(liveBundle.rows) ? liveBundle.rows : []
        const rowChanges = []
        for (const row of rows) {
          if (typeof row.entryId !== 'string') continue
          const live = after.byEntry.get(row.entryId)
          if (!live || live.enabled === true || live.readOnlyReason !== undefined) continue
          const result = await callChange(() => pluginManager.setPluginEnabled(row.entryId, true))
          rowChanges.push({ entryId: row.entryId, result })
        }
        if (rowChanges.length > 0) {
          rowChangesByName.set(name, rowChanges)
          after = await refresh()
        }
      }

      const results = []
      for (const bundle of candidates) {
        const name = bundle.name
        const change = changeByName.get(name) || null
        const rowChanges = rowChangesByName.get(name) || []
        const rowFailure = rowChanges.find((item) => item.result.error) || null
        const afterBundle = after.bundles.find((candidate) => candidate.name === name)
        const described = afterBundle
          ? describePlugin(afterBundle, after.byEntry, runtimeVersion, targetVersion)
          : null
        let status
        let error = null
        let reason = null
        if (alreadyOpenBefore.has(name)) {
          status = 'already-open'
        } else {
          error = change?.error ||
            (rowFailure ? rowFailure.result.error : null) ||
            (afterBundle && isRecord(afterBundle.error)
              ? {
                  code: String(afterBundle.error.code || 'operation-error'),
                  diagnostic: truncate(String(afterBundle.error.diagnostic || ''), 600),
                }
              : null)
          if (!described || (!described.selected && !described.running)) status = 'failed'
          else if (error) status = 'failed'
          else if (!described.running) status = 'restart-pending'
          else status = 'opened'
          if (status === 'failed') reason = stopFailureReason(error, language)
        }
        results.push({
          name,
          status,
          application: change?.application || 'unknown',
          bundleChanged: change?.changed === true,
          error,
          reason,
          restartRequired: status === 'restart-pending',
        })
      }
      const opened = results.filter((result) => result.status === 'opened').map((result) => result.name)
      const restartPending = results.filter((result) => result.status === 'restart-pending').map((result) => result.name)
      const alreadyOpen = results.filter((result) => result.status === 'already-open').map((result) => result.name)
      const failed = results
        .filter((result) => result.status === 'failed')
        .map((result) => ({
          name: result.name,
          error: result.error || { code: 'not-opened', diagnostic: '' },
          reason: result.reason || stopFailureReason(result.error, language),
        }))
      const resolvedNames = new Set([...opened, ...restartPending, ...alreadyOpen])

      const state = await loadState()
      let stateChanged = false
      if (state.active) {
        const previousLength = state.active.plugins.length
        state.active.plugins = state.active.plugins.filter((entry) => !resolvedNames.has(entry.name))
        if (state.active.plugins.length !== previousLength) stateChanged = true
        if (state.active.plugins.length === 0) {
          state.lastRestore = {
            at: isoAt(now()),
            restored: [...opened, ...restartPending, ...alreadyOpen],
            restartPending: [...restartPending],
            skipped: [],
            failed: failed.map((failure) => ({ name: failure.name, reason: failure.reason })),
            manualOpen: true,
          }
          state.active = null
          stateChanged = true
        }
      }
      const previousMarkers = Array.isArray(state.restartPending) ? state.restartPending : []
      let markers = previousMarkers.filter((marker) => !resolvedNames.has(marker.name))
      if (markers.length !== previousMarkers.length) stateChanged = true
      if (restartPending.length > 0) {
        const merged = mergeRestartPending(
          markers,
          restartPending.map((name) => ({ name, reason: 'restore', at: isoAt(now()) })),
        )
        if (merged.length !== markers.length) stateChanged = true
        markers = merged
      }
      state.restartPending = markers
      if (stateChanged) await saveState(state)

      after = await refresh()
      const remainingClosed = after.bundles
        .filter((bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY)
        .filter((bundle) => {
          const described = describePlugin(bundle, after.byEntry, runtimeVersion, targetVersion)
          return !described.selected && !described.running
        }).length
      const action = {
        tried: candidates.map((bundle) => bundle.name),
        results,
        opened,
        restartPending,
        alreadyOpen,
        failed,
        remainingClosed,
      }
      const pluginActions = new Map(
        failed.map((failure) => [
          failure.name,
          { kind: 'enable', status: 'failed', reason: failure.reason },
        ]),
      )
      const lastAction = {
        kind: 'enable',
        opened,
        restartPending,
        alreadyOpen,
        failed: failed.map((failure) => ({ name: failure.name, reason: failure.reason })),
        remainingClosed,
      }
      const report = await buildReport({
        targetVersion,
        language,
        archive: true,
        lastAction,
        pluginActions,
      })
      await writeReport(report)
      return { report, action }
    }
    return options.__inGuardAction === true ? execute() : serialize(execute)
  }

  function versionDeclaresIncompatibility(entry) {
    const flag = entry.incompatible
    if (flag === undefined || flag === null || flag === false) return false
    if (Array.isArray(flag)) return flag.length > 0
    return true
  }

  function newestVersionRecord(versions) {
    const usable = (Array.isArray(versions) ? versions : [])
      .filter((entry) => isRecord(entry) && validVersion(entry.version))
    usable.sort((left, right) => semver.compare(right.version, left.version))
    return usable[0] || null
  }

  function chooseUpdateCandidate(versions, installedVersion) {
    const newer = (Array.isArray(versions) ? versions : []).filter(
      (entry) =>
        isRecord(entry) &&
        validVersion(entry.version) &&
        semver.valid(entry.version) !== null &&
        semver.gt(entry.version, installedVersion) &&
        !versionDeclaresIncompatibility(entry) &&
        entry.deprecated !== true,
    )
    if (newer.length === 0) return null
    const stable = newer.filter((entry) => entry.prerelease !== true && !entry.version.includes('-'))
    const pool = stable.length > 0 ? stable : newer
    pool.sort((left, right) => semver.compare(right.version, left.version))
    return pool[0] || null
  }

  async function computeUpdateChecks(options = {}) {
    const language = options.language === 'en' ? 'en' : 'zh'
    const zh = language === 'zh'
    const inventory = await listInventory()
    const runtimeVersion = await resolveRuntimeVersion(inventory.bundles)
    if (!validVersion(runtimeVersion)) throw new Error('无法确定当前 DSH 版本，无法检查更新')
    const byEntry = new Map(inventory.plugins.map((plugin) => [plugin.entryId, plugin]))
    const localThirdParty = inventory.bundles.filter(
      (bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY,
    )
    const closed = localThirdParty.filter((bundle) => {
      const described = describePlugin(bundle, byEntry, runtimeVersion, undefined)
      return !described.selected && !described.running
    })
    const requested = Array.isArray(options.names) && options.names.length > 0
      ? [...new Set(options.names)]
      : null
    let targets = closed
    if (requested) {
      const known = new Set(localThirdParty.map((bundle) => bundle.name))
      const unknown = requested.filter((name) => !known.has(name))
      if (unknown.length > 0) {
        throw new GuardHttpError(
          400,
          zh ? `只能检查本机第三方插件：${unknown.join(', ')}` : `Only locally installed third-party plugins can be checked: ${unknown.join(', ')}`,
        )
      }
      const closedNames = new Set(closed.map((bundle) => bundle.name))
      const notClosed = requested.filter((name) => !closedNames.has(name))
      if (notClosed.length > 0) {
        throw new GuardHttpError(
          400,
          zh ? `只能检查当前已关闭的第三方插件：${notClosed.join(', ')}` : `Only closed third-party plugins can be checked: ${notClosed.join(', ')}`,
        )
      }
      const allowed = new Set(requested)
      targets = closed.filter((bundle) => allowed.has(bundle.name))
    }

    const checks = []
    for (const bundle of targets) {
      const read = await readBundleManifest(bundle)
      const installedVersion = typeof bundle.version === 'string' && bundle.version !== ''
        ? bundle.version
        : typeof read.manifest?.version === 'string'
          ? read.manifest.version
          : ''
      const base = {
        name: bundle.name,
        title: localize(bundle.meta?.title, language) || bundle.name,
        installedVersion,
      }
      if (!validVersion(installedVersion)) {
        checks.push({
          ...base,
          status: 'unavailable',
          candidateVersion: null,
          latestVersion: null,
          publishedAt: null,
          reason: zh ? '无法读取当前版本，不能检查在线更新' : 'The installed version could not be read; updates cannot be checked',
        })
        continue
      }
      let listing
      try {
        listing = await pluginManager.listVersions(bundle.name)
      } catch (error) {
        checks.push({
          ...base,
          status: 'error',
          candidateVersion: null,
          latestVersion: null,
          publishedAt: null,
          reason: truncate(errorMessage(error), 300),
        })
        continue
      }
      if (!isRecord(listing) || listing.status === 'refused') {
        const problem = listing && typeof listing.problem === 'string' ? listing.problem : ''
        const rawReason = listing && typeof listing.reason === 'string' ? listing.reason : ''
        const reason = problem === 'not-updatable'
          ? (zh ? '插件管理器报告该插件不能在线更新' : 'Plugin Manager reports that this plugin cannot be updated online')
          : rawReason || (zh ? '无法读取可用版本' : 'Available versions could not be read')
        checks.push({
          ...base,
          status: 'unavailable',
          candidateVersion: null,
          latestVersion: null,
          publishedAt: null,
          problem: problem || null,
          reason: truncate(reason, 300),
        })
        continue
      }
      const versions = Array.isArray(listing.versions) ? listing.versions : []
      const highest = newestVersionRecord(versions)
      const newer = versions.filter(
        (entry) =>
          isRecord(entry) &&
          validVersion(entry.version) &&
          semver.valid(entry.version) !== null &&
          semver.gt(entry.version, installedVersion),
      )
      const candidate = chooseUpdateCandidate(versions, installedVersion)
      if (candidate) {
        checks.push({
          ...base,
          status: 'update-available',
          candidateVersion: candidate.version,
          latestVersion: highest ? highest.version : candidate.version,
          publishedAt: typeof candidate.publishedAt === 'string' ? candidate.publishedAt : null,
          reason: null,
        })
        continue
      }
      if (newer.length > 0) {
        const incompatibleEntry = newer.find((entry) => versionDeclaresIncompatibility(entry))
        const detail = incompatibleEntry && typeof incompatibleEntry.incompatible === 'string'
          ? incompatibleEntry.incompatible
          : null
        checks.push({
          ...base,
          status: 'blocked',
          candidateVersion: null,
          latestVersion: highest ? highest.version : null,
          publishedAt: null,
          reason: truncate(
            detail || (zh
              ? '有较新版本，但与当前 DSH 不兼容、已废弃或没有兼容版本'
              : 'Newer versions exist but are incompatible with this DSH, deprecated, or none is compatible'),
            300,
          ),
        })
        continue
      }
      if (versions.length === 0 || !highest) {
        checks.push({
          ...base,
          status: 'unavailable',
          candidateVersion: null,
          latestVersion: null,
          publishedAt: null,
          reason: zh ? '没有可用的版本信息' : 'No version information is available',
        })
        continue
      }
      checks.push({
        ...base,
        status: 'up-to-date',
        candidateVersion: null,
        latestVersion: highest.version,
        publishedAt: null,
        reason: null,
      })
    }
    return { checks, runtimeVersion, checkedAt: isoAt(now()) }
  }

  async function checkPluginUpdates(options = {}) {
    return serialize(async () => computeUpdateChecks(options))
  }

  async function countClosedThirdParty() {
    const inventory = await listInventory()
    const runtimeVersion = await resolveRuntimeVersion(inventory.bundles)
    const byEntry = new Map(inventory.plugins.map((plugin) => [plugin.entryId, plugin]))
    return inventory.bundles.filter(
      (bundle) => isLocalBundle(bundle) && kindOf(bundle) === THIRD_PARTY,
    ).filter((bundle) => {
      const described = describePlugin(bundle, byEntry, runtimeVersion, undefined)
      return !described.selected && !described.running
    }).length
  }

  async function repairPlugins(options = {}) {
    return serialize(async () => {
      const language = options.language === 'en' ? 'en' : 'zh'
      const zh = language === 'zh'
      const checked = await computeUpdateChecks({ names: options.names, language })
      const eligible = checked.checks.filter((check) => check.status === 'update-available')
      const updated = []
      const failed = []
      for (const check of eligible) {
        const result = await callChange(() => pluginManager.updateBundle(check.name, check.candidateVersion))
        if (!successfulApplication(result)) {
          const error = result.error || { code: 'update-failed', diagnostic: result.application || '' }
          failed.push({
            name: check.name,
            title: check.title,
            stage: 'update',
            version: check.candidateVersion,
            reason: stopFailureReason(error, language),
          })
          continue
        }
        updated.push({
          name: check.name,
          title: check.title,
          version: check.candidateVersion,
          application: result.application,
        })
      }
      const updatedNames = updated.map((item) => item.name)
      let opened = []
      let restartPending = []
      let alreadyOpen = []
      let remainingClosed
      if (updatedNames.length > 0) {
        const enabled = await enablePlugins({
          names: updatedNames,
          targetVersion: options.targetVersion,
          language,
          __inGuardAction: true,
        })
        opened = enabled.action.opened
        restartPending = enabled.action.restartPending
        alreadyOpen = enabled.action.alreadyOpen
        remainingClosed = enabled.action.remainingClosed
        for (const failure of enabled.action.failed) {
          failed.push({
            name: failure.name,
            title: checked.checks.find((check) => check.name === failure.name)?.title || failure.name,
            stage: 'open',
            reason: failure.reason,
          })
        }
      } else {
        remainingClosed = await countClosedThirdParty()
      }
      const action = {
        checked: checked.checks,
        checkedAt: checked.checkedAt,
        runtimeVersion: checked.runtimeVersion,
        updated,
        opened,
        restartPending,
        alreadyOpen,
        failed,
        remainingClosed,
      }
      const pluginActions = new Map(
        failed.map((failure) => [
          failure.name,
          { kind: 'repair', status: 'failed', reason: failure.reason },
        ]),
      )
      const lastAction = {
        kind: 'repair',
        updated: updated.map((item) => ({ name: item.name, version: item.version })),
        opened,
        restartPending,
        alreadyOpen,
        failed: failed.map((failure) => ({ name: failure.name, reason: failure.reason })),
        remainingClosed,
      }
      const report = await buildReport({
        targetVersion: options.targetVersion,
        language,
        archive: true,
        lastAction,
        pluginActions,
      })
      await writeReport(report)
      return { report, action }
    })
  }

  async function restorePlugins(options = {}) {
    return serialize(async () => {
      const language = options.language === 'en' ? 'en' : 'zh'
      const state = await loadState()
      const action = {
        restored: [],
        restartPending: [],
        skipped: [],
        failed: [],
        remaining: state.active?.plugins.length || 0,
      }
      if (!state.active || state.active.plugins.length === 0) {
        const lastAction = { kind: 'restore', restored: [], restartPending: [], skipped: [], failed: [], remaining: 0 }
        const report = await buildReport({
          targetVersion: options.targetVersion,
          language,
          archive: true,
          lastAction,
        })
        await writeReport(report)
        return { report, action }
      }

      let inventory = await listInventory()
      let runtimeVersion = await resolveRuntimeVersion(inventory.bundles)
      if (!validVersion(runtimeVersion)) throw new Error('无法确定当前 DSH 版本，无法恢复插件')
      const keep = []
      for (const record of state.active.plugins) {
        const beforeBundle = inventory.bundles.find((bundle) => bundle.name === record.name)
        if (!beforeBundle) {
          action.skipped.push({
            name: record.name,
            reason: language === 'en' ? 'The plugin is no longer installed in this profile' : '插件已不在当前配置档案中',
          })
          keep.push(record)
          continue
        }
        const read = await readBundleManifest(beforeBundle)
        let requirements = requirementsOf(read.manifest)
        if (requirements.length === 0) {
          const fallback = requirementsFromError(beforeBundle.error)
          if (fallback.length > 0) requirements = fallback
        }
        const evaluated = evaluateRequirements(requirements, runtimeVersion)
        let restoreBlocker = null
        if (isRecord(beforeBundle.error)) {
          restoreBlocker = beforeBundle.error.code === 'incompatible-version'
            ? (language === 'en'
                ? `The declaration rejects the current version v${runtimeVersion}`
                : `声明不兼容当前版本 v${runtimeVersion}`)
            : (language === 'en'
                ? `The plugin manager reported an error: ${beforeBundle.error.code || 'unknown'}`
                : `插件管理器报告错误：${beforeBundle.error.code || 'unknown'}`)
        } else if (evaluated.state === 'incompatible') {
          restoreBlocker = language === 'en'
            ? `The declaration rejects the current version v${runtimeVersion}: ${formatFailures(evaluated.failures)}`
            : `声明不兼容当前版本 v${runtimeVersion}：${formatFailures(evaluated.failures)}`
        } else if (evaluated.state === 'unknown' || (read.error && requirements.length === 0)) {
          restoreBlocker = language === 'en'
            ? 'Could not read or verify the plugin declaration'
            : '无法读取或核验插件声明'
        }
        if (restoreBlocker !== null) {
          const reason = restoreBlocker
          action.skipped.push({ name: record.name, reason })
          keep.push({ ...record, lastError: reason })
          continue
        }

        const changes = []
        if (record.previousEnabled === true && beforeBundle.enabled !== true) {
          const result = await callChange(() => pluginManager.setBundleEnabled(record.name, true))
          changes.push({ kind: 'bundle', result })
        }
        inventory = await listInventory()
        let entryMap = new Map(inventory.plugins.map((plugin) => [plugin.entryId, plugin]))
        let afterBundle = inventory.bundles.find((bundle) => bundle.name === record.name)
        for (const row of record.rows) {
          const live = entryMap.get(row.entryId)
          const exists = afterBundle?.rows?.some((candidate) => candidate.entryId === row.entryId) || live !== undefined
          if (!exists || !row.previousEnabled) continue
          if (live?.enabled === true) continue
          const result = await callChange(() => pluginManager.setPluginEnabled(row.entryId, true))
          changes.push({ kind: 'row', entryId: row.entryId, result })
        }
        inventory = await listInventory()
        entryMap = new Map(inventory.plugins.map((plugin) => [plugin.entryId, plugin]))
        afterBundle = inventory.bundles.find((bundle) => bundle.name === record.name)
        const rowsOk = record.rows.every((row) => {
          if (!row.previousEnabled) return true
          const live = entryMap.get(row.entryId)
          return live === undefined || live.enabled === true || changes.some((change) => change.result.application === 'restart-required')
        })
        const bundleOk = record.previousEnabled === false || afterBundle?.enabled === true ||
          changes.some((change) => change.kind === 'bundle' && change.result.application === 'restart-required')
        const anyFailed = changes.some((change) => !successfulApplication(change.result))
        if (bundleOk && rowsOk && !anyFailed) {
          const needsRestart = changes.some((change) => change.result.application === 'restart-required')
          if (needsRestart) action.restartPending.push(record.name)
          else action.restored.push(record.name)
        } else {
          const failedChange = changes.find((change) => !successfulApplication(change.result))
          const reason = failedChange?.result?.error?.diagnostic ||
            failedChange?.result?.error?.code ||
            (language === 'en'
              ? 'Could not confirm the plugin state after re-enabling it'
              : '启用插件后未能确认其状态')
          action.failed.push({ name: record.name, reason })
          keep.push({ ...record, lastError: reason })
        }
      }

      if (keep.length === 0) {
        state.lastRestore = {
          at: isoAt(now()),
          restored: action.restored,
          restartPending: action.restartPending,
          skipped: action.skipped,
          failed: action.failed,
        }
        state.active = null
      } else {
        state.active.plugins = keep
      }
      if (action.restartPending.length > 0) {
        state.restartPending = mergeRestartPending(
          state.restartPending,
          action.restartPending.map((name) => ({ name, reason: 'restore', at: isoAt(now()) })),
        )
      }
      await saveState(state)
      action.remaining = state.active?.plugins.length || 0
      const pluginActions = new Map()
      for (const item of action.skipped) {
        pluginActions.set(item.name, { kind: 'restore', status: 'skipped', reason: item.reason })
      }
      for (const item of action.failed) {
        pluginActions.set(item.name, { kind: 'restore', status: 'failed', reason: item.reason })
      }
      const lastAction = {
        kind: 'restore',
        restored: action.restored,
        restartPending: action.restartPending,
        skipped: action.skipped.map((item) => ({ name: item.name, reason: item.reason })),
        failed: action.failed.map((item) => ({ name: item.name, reason: item.reason })),
        remaining: action.remaining,
      }
      const report = await buildReport({
        targetVersion: options.targetVersion,
        language,
        archive: true,
        lastAction,
        pluginActions,
      })
      await writeReport(report)
      return { report, action }
    })
  }

  return { scan, status, stopPlugins, enablePlugins, restorePlugins, setSettings, checkPluginUpdates, repairPlugins, dataDir }
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    request.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_REQUEST_BYTES) {
        reject(new GuardHttpError(413, 'request body is too large'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    request.on('error', reject)
  })
}

function respond(response, status, body) {
  if (response.writableEnded) return
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(payload)
}

/**
 * Single exact, browser-authenticated route. The UI calls the same Host methods used by
 * these actions; there is no unauthenticated mutation surface.
 */
export async function handleApiRequest(request, response, guard) {
  try {
    if (request.method !== 'POST') {
      response.writeHead(405, {
        allow: 'POST',
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      response.end(JSON.stringify({ ok: false, error: 'method not allowed' }))
      return
    }
    let body
    try {
      const raw = await readRequestBody(request)
      body = raw.trim() === '' ? {} : JSON.parse(raw)
    } catch (error) {
      if (error instanceof GuardHttpError) throw error
      throw new GuardHttpError(400, 'request body must be valid JSON')
    }
    if (!isRecord(body)) throw new GuardHttpError(400, 'request body must be a JSON object')
    const action = typeof body.action === 'string' ? body.action : ''
    const language = body.language === 'en' ? 'en' : 'zh'
    const targetVersion = typeof body.targetVersion === 'string' ? body.targetVersion : undefined
    if (targetVersion !== undefined && targetVersion.length > 80) throw new GuardHttpError(400, 'targetVersion is too long')
    if (action === 'scan') {
      const report = await guard.scan({
        targetVersion,
        language,
        archive: body.archive === true,
      })
      respond(response, 200, { ok: true, report })
      return
    }
    if (action === 'status') {
      const report = await guard.status({ targetVersion, language })
      respond(response, 200, { ok: true, report })
      return
    }
    if (action === 'settings') {
      const result = await guard.setSettings({
        stopPolicy: body.stopPolicy,
        trustedBundles: body.trustedBundles,
        targetVersion,
        language,
      })
      respond(response, 200, { ok: true, ...result })
      return
    }
    if (action === 'stop') {
      const purpose = body.purpose === 'upgrade' ? 'upgrade' : 'stop'
      const only = body.only === undefined
        ? undefined
        : Array.isArray(body.only) && body.only.length > 0 && body.only.length <= 100 && body.only.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 200)
          ? body.only
          : (() => { throw new GuardHttpError(400, 'only must be an array of plugin names') })()
      const result = await guard.stopPlugins({ purpose, targetVersion, language, only })
      respond(response, 200, { ok: true, ...result })
      return
    }
    if (action === 'enable') {
      const names = body.names === undefined
        ? undefined
        : Array.isArray(body.names) &&
            body.names.length > 0 &&
            body.names.length <= 100 &&
            body.names.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 200)
          ? body.names
          : (() => { throw new GuardHttpError(400, 'names must be a non-empty array of plugin names') })()
      const result = await guard.enablePlugins({ names, targetVersion, language })
      respond(response, 200, { ok: true, ...result })
      return
    }
    if (action === 'restore') {
      const result = await guard.restorePlugins({ targetVersion, language })
      respond(response, 200, { ok: true, ...result })
      return
    }
    if (action === 'checkUpdates') {
      const names = body.names === undefined
        ? undefined
        : Array.isArray(body.names) &&
            body.names.length > 0 &&
            body.names.length <= 100 &&
            body.names.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 200)
          ? body.names
          : (() => { throw new GuardHttpError(400, 'names must be a non-empty array of plugin names') })()
      const result = await guard.checkPluginUpdates({ names, language })
      respond(response, 200, { ok: true, ...result })
      return
    }
    if (action === 'repair') {
      const names = body.names === undefined
        ? undefined
        : Array.isArray(body.names) &&
            body.names.length > 0 &&
            body.names.length <= 100 &&
            body.names.every((name) => typeof name === 'string' && name.length > 0 && name.length <= 200)
          ? body.names
          : (() => { throw new GuardHttpError(400, 'names must be a non-empty array of plugin names') })()
      const result = await guard.repairPlugins({ names, targetVersion, language })
      respond(response, 200, { ok: true, ...result })
      return
    }
    throw new GuardHttpError(400, 'unknown action')
  } catch (error) {
    const status = error instanceof GuardHttpError ? error.status : 500
    if (!(error instanceof GuardHttpError)) {
      console.error('[dsh-upgrade-guard] API failure:', error)
    }
    respond(response, status, { ok: false, error: errorMessage(error) })
  }
}
