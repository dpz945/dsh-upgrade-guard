import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  API_PATH,
  GuardHttpError,
  SELF_NAME,
  createUpgradeGuard,
  handleApiRequest,
} from '../lib/host.js'

const RUNTIME = '0.4.0-rc.1'
const TARGET = '0.5.0'

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function defaultDefs() {
  return [
    {
      name: SELF_NAME,
      version: '1.0.0',
      enabled: true,
      manifest: { name: SELF_NAME, version: '1.0.0', engines: { dsh: '>=0.4.0-rc.1 <1.0.0' } },
      rows: [{ rowId: 'guard-main', enabled: true, fiberPhase: 'active' }],
    },
    {
      name: 'good-plugin',
      version: '2.0.0',
      enabled: true,
      manifest: { name: 'good-plugin', version: '2.0.0', engines: { dsh: '>=0.4.0-rc.1 <1.0.0' } },
      rows: [{ rowId: 'good-row', enabled: true, fiberPhase: 'active' }],
    },
    {
      name: 'breaking-plugin',
      version: '1.2.0',
      enabled: true,
      manifest: { name: 'breaking-plugin', version: '1.2.0', engines: { dsh: '>=0.4.0-rc.1 <0.4.0' } },
      rows: [{ rowId: 'breaking-row', enabled: true, fiberPhase: 'active' }],
    },
    {
      name: 'bad-now',
      version: '1.0.0',
      enabled: true,
      manifest: { name: 'bad-now', version: '1.0.0', engines: { dsh: '0.3.0-rc.5' } },
      error: {
        code: 'incompatible-version',
        incompatible: [
          {
            name: 'bad-now',
            version: '1.0.0',
            runtimeVersion: RUNTIME,
            requirements: { 'engines.dsh': '0.3.0-rc.5' },
          },
        ],
      },
      rows: [{ rowId: 'bad-row', enabled: true, fiberPhase: 'active' }],
    },
    {
      name: 'stopped-plugin',
      version: '1.0.0',
      enabled: false,
      manifest: { name: 'stopped-plugin', version: '1.0.0', engines: { dsh: '>=0.4.0-rc.1 <1.0.0' } },
      rows: [{ rowId: 'stopped-row', enabled: false, fiberPhase: null }],
    },
    {
      name: 'missing-manifest',
      version: '1.0.0',
      enabled: true,
      manifest: false,
      rows: [{ rowId: 'missing-row', enabled: true, fiberPhase: 'active' }],
    },
    {
      name: '@deepseek-ai/dsh-desktop-host',
      version: RUNTIME,
      installed: false,
      enabled: true,
      manifest: false,
      rows: [{ rowId: 'remote-config', enabled: true, fiberPhase: 'active' }],
    },
  ]
}

async function writeJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function fakePluginManager(state, { hmr }) {
  const findPlugin = (entryId) => state.plugins.find((plugin) => plugin.entryId === entryId)
  return {
    state,
    async listBundles() {
      return clone(state.bundles)
    },
    async listPlugins() {
      return clone(state.plugins)
    },
    async setBundleEnabled(name, enabled) {
      const bundle = state.bundles.find((candidate) => candidate.name === name)
      if (!bundle) {
        return {
          changed: false,
          application: 'failed',
          stage: 'enable',
          target: name,
          error: { code: 'unknown-plugin', diagnostic: 'bundle not found' },
        }
      }
      const changed = bundle.enabled !== enabled
      bundle.enabled = enabled
      if (hmr) {
        for (const row of bundle.rows) {
          const live = findPlugin(row.entryId)
          if (!live) continue
          live.enabled = enabled
          live.fiberPhase = enabled ? 'active' : null
          live.diagnostic = undefined
        }
      }
      return {
        changed,
        application: hmr || !changed ? 'applied' : 'restart-required',
        stage: 'enable',
        target: name,
        bundle: name,
        enabled,
      }
    },
    async setPluginEnabled(entryId, enabled) {
      const live = findPlugin(entryId)
      if (!live) {
        return {
          changed: false,
          application: 'failed',
          stage: 'enable',
          target: entryId,
          error: { code: 'unknown-plugin', diagnostic: 'plugin row not found' },
        }
      }
      const changed = live.enabled !== enabled
      if (hmr) {
        live.enabled = enabled
        live.fiberPhase = enabled ? 'active' : null
        live.diagnostic = undefined
      }
      return {
        changed,
        application: hmr || !changed ? 'applied' : 'restart-required',
        stage: 'enable',
        target: entryId,
        enabled,
      }
    },
  }
}

async function makeHarness(t, { defs = defaultDefs(), hmr = true } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-upgrade-guard-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const home = path.join(root, 'home')
  const profileName = 'desktop'
  const profileDir = path.join(home, 'profiles', profileName)
  const dataDir = path.join(home, 'upgrade-guard', profileName)
  const env = {
    DSH_HOME: home,
    DSH_PROFILE: profileName,
    DSH_PROFILE_DIR: profileDir,
    DSH_UPGRADE_GUARD_HOME: dataDir,
  }
  await fs.mkdir(path.join(profileDir, 'node_modules'), { recursive: true })
  const bundles = []
  const plugins = []
  const dependencies = {}
  for (const def of defs) {
    const installed = def.installed !== false
    const version = def.version || '1.0.0'
    const rows = []
    for (const row of def.rows || []) {
      const entryId = `include:${row.rowId}`
      rows.push({ rowId: row.rowId, moduleName: def.name, entryId })
      plugins.push({
        entryId,
        moduleName: def.name,
        enabled: row.enabled,
        fiberPhase: row.fiberPhase,
        ...(row.diagnostic ? { diagnostic: row.diagnostic } : {}),
      })
    }
    bundles.push({
      name: def.name,
      official: def.official === true,
      availability: def.availability || 'profile',
      version,
      description: `${def.name} fixture`,
      installed,
      enabled: def.enabled === true,
      optional: false,
      removable: true,
      source: installed ? `${def.name}@${version}` : undefined,
      error: def.error,
      rows,
      overrides: [],
    })
    if (installed) {
      dependencies[def.name] = `${def.name}@${version}`
      if (def.manifest !== false) {
        await writeJson(
          path.join(profileDir, 'node_modules', ...def.name.split('/'), 'package.json'),
          def.manifest || { name: def.name, version },
        )
      }
    }
  }
  await writeJson(path.join(profileDir, 'package.json'), {
    name: 'dsh-profile-desktop',
    private: true,
    dependencies,
  })
  const state = { bundles, plugins }
  const pluginManager = fakePluginManager(state, { hmr })
  let tick = 0
  const now = () => Date.parse('2026-12-30T05:00:00.000Z') + tick++ * 1000
  const guard = (options = {}) =>
    createUpgradeGuard({
      pluginManager,
      env,
      now,
      runtimeVersion: options.runtimeVersion || RUNTIME,
      ...(options.dataDir ? { dataDir: options.dataDir } : {}),
    })
  return { root, home, profileDir, dataDir, env, state, pluginManager, guard }
}

test('scan reports declared compatibility, excludes DSH-supplied rows, and writes local files', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  const report = await guard.scan({ targetVersion: TARGET, language: 'zh' })

  assert.equal(report.runtimeVersion, RUNTIME)
  assert.equal(report.targetVersion, TARGET)
  assert.equal(report.summary.totalLocal, 6)
  assert.equal(report.summary.thirdParty, 5)
  assert.equal(report.summary.willStop, 4)
  assert.equal(report.summary.alreadyStopped, 1)
  assert.equal(report.summary.currentIncompatible, 1)
  assert.equal(report.summary.targetIncompatibleThirdParty, 2)
  assert.equal(report.summary.targetIncompatibleActive, 2)
  assert.equal(report.summary.targetUnknown, 1)
  assert.equal(report.summary.pendingRestore, 0)
  assert.equal(report.summary.stoppedByGuard, 0)
  assert.equal(report.summary.restartPending, 0)
  assert.equal(report.summary.preExistingStopped, 1)
  assert.equal(report.lastAction, null)
  assert.match(report.verdict, /需停用 4 个第三方插件，其中 2 个声明不兼容/)
  assert.equal(report.plugins.some((plugin) => plugin.name === '@deepseek-ai/dsh-desktop-host'), false)
  assert.equal(report.plugins.find((plugin) => plugin.name === SELF_NAME).plan, 'keep-self')

  const good = report.plugins.find((plugin) => plugin.name === 'good-plugin')
  assert.equal(good.compatibility.current.state, 'compatible')
  assert.equal(good.compatibility.target.state, 'compatible')
  const breaking = report.plugins.find((plugin) => plugin.name === 'breaking-plugin')
  assert.equal(breaking.compatibility.current.state, 'compatible')
  assert.equal(breaking.compatibility.target.state, 'incompatible')
  assert.match(breaking.compatibility.target.failures[0].key, /engines\.dsh/)
  const badNow = report.plugins.find((plugin) => plugin.name === 'bad-now')
  assert.equal(badNow.compatibility.current.state, 'incompatible')
  assert.equal(badNow.plan, 'will-stop')
  const missing = report.plugins.find((plugin) => plugin.name === 'missing-manifest')
  assert.equal(missing.compatibility.target.state, 'unknown')
  assert.equal(missing.plan, 'will-stop')

  assert.match(report.markdown, /DSH 升级护航报告/)
  assert.match(report.markdown, /bad-now/)
  assert.match(report.markdown, /不兼容/)
  const latestJson = JSON.parse(await fs.readFile(report.files.latestJson, 'utf8'))
  assert.equal(latestJson.targetVersion, TARGET)
  assert.equal('markdown' in latestJson, false)
  assert.match(await fs.readFile(report.files.latestMarkdown, 'utf8'), /good-plugin/)
  assert.equal(report.files.archivedMarkdown, undefined)

  const archived = await guard.scan({ targetVersion: TARGET, language: 'en', archive: true })
  assert.match(archived.markdown, /DSH Upgrade Guard report/)
  assert.ok(archived.files.archivedMarkdown.endsWith('.md'))
  assert.match(await fs.readFile(archived.files.archivedJson, 'utf8'), /"language": "en"/)
  const names = await fs.readdir(path.dirname(archived.files.latestJson))
  assert.ok(names.some((name) => name.startsWith('guard-') && name.endsWith('.md')))
})

test('an invalid or non-newer target is not silently treated as an upgrade target', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  const invalid = await guard.scan({ targetVersion: 'not-a-version', language: 'en' })
  assert.equal(invalid.targetVersion, null)
  assert.equal(invalid.targetNote, 'ignored-target-version')
  assert.equal(invalid.summary.targetChecked, false)
  const older = await guard.scan({ targetVersion: '0.3.0', language: 'en' })
  assert.equal(older.targetVersion, null)
})

test('engines.dsh alone decides when present; DSH peers are checked otherwise', async (t) => {
  const defs = [
    {
      name: SELF_NAME,
      version: '1.0.0',
      enabled: true,
      manifest: { name: SELF_NAME, version: '1.0.0', engines: { dsh: '>=0.4.0-rc.1 <1.0.0' } },
      rows: [{ rowId: 'guard-main', enabled: true, fiberPhase: 'active' }],
    },
    {
      name: 'engines-wins',
      version: '1.0.0',
      enabled: false,
      manifest: {
        name: 'engines-wins',
        version: '1.0.0',
        engines: { dsh: '>=0.4.0-rc.1 <1.0.0' },
        peerDependencies: { '@deepseek-ai/dsh-session': '0.1.0' },
      },
      rows: [{ rowId: 'engines-row', enabled: false, fiberPhase: null }],
    },
    {
      name: 'peer-plugin',
      version: '1.0.0',
      enabled: false,
      manifest: {
        name: 'peer-plugin',
        version: '1.0.0',
        peerDependencies: { '@deepseek-ai/dsh-session': '>=0.4.0-rc.1 <0.4.0' },
      },
      rows: [{ rowId: 'peer-row', enabled: false, fiberPhase: null }],
    },
    {
      name: 'empty-range',
      version: '1.0.0',
      enabled: false,
      manifest: { name: 'empty-range', version: '1.0.0', engines: { dsh: '' } },
      rows: [{ rowId: 'empty-row', enabled: false, fiberPhase: null }],
    },
  ]
  const h = await makeHarness(t, { defs })
  const report = await h.guard().scan({ targetVersion: TARGET, language: 'en' })
  const enginesWins = report.plugins.find((plugin) => plugin.name === 'engines-wins')
  assert.equal(enginesWins.compatibility.target.state, 'compatible')
  assert.equal(enginesWins.compatibility.target.undeclared, false)
  const peer = report.plugins.find((plugin) => plugin.name === 'peer-plugin')
  assert.equal(peer.compatibility.target.state, 'incompatible')
  assert.equal(peer.compatibility.target.failures[0].key, '@deepseek-ai/dsh-session')
  const empty = report.plugins.find((plugin) => plugin.name === 'empty-range')
  assert.equal(empty.compatibility.target.state, 'incompatible')
  assert.equal(empty.compatibility.target.failures[0].reason, 'empty-range')
})

test('stop all disables every active third-party bundle, keeps the guard, and records recovery', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  await guard.scan({ targetVersion: TARGET, language: 'zh' })
  const { report, action } = await guard.stopPlugins({
    purpose: 'upgrade',
    targetVersion: TARGET,
    language: 'zh',
  })

  assert.equal(action.upgradeReady, true)
  assert.deepEqual([...action.stopped].sort(), ['bad-now', 'breaking-plugin', 'good-plugin', 'missing-manifest'])
  assert.deepEqual(action.failed, [])
  assert.deepEqual(action.restartPending, [])
  assert.deepEqual(action.remainingActive, [])
  assert.equal(report.summary.willStop, 0)
  assert.equal(report.summary.pendingRestore, 4)
  assert.equal(report.summary.stoppedByGuard, 4)
  assert.equal(report.summary.preExistingStopped, 1)
  assert.equal(report.lastAction.kind, 'stop')
  assert.deepEqual([...report.lastAction.stopped].sort(), ['bad-now', 'breaking-plugin', 'good-plugin', 'missing-manifest'])
  assert.deepEqual(report.lastAction.failed, [])
  assert.equal(report.plugins.find((plugin) => plugin.name === SELF_NAME).plan, 'keep-self')
  assert.equal(report.plugins.find((plugin) => plugin.name === 'good-plugin').plan, 'already-stopped')
  assert.equal(report.plugins.find((plugin) => plugin.name === 'good-plugin').recovery.pending, true)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === SELF_NAME).enabled, true)
  assert.equal(h.state.plugins.find((plugin) => plugin.moduleName === SELF_NAME).fiberPhase, 'active')
  for (const name of ['good-plugin', 'breaking-plugin', 'bad-now', 'missing-manifest']) {
    assert.equal(h.state.bundles.find((bundle) => bundle.name === name).enabled, false)
  }

  const saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.active.purpose, 'upgrade')
  assert.equal(saved.active.fromVersion, RUNTIME)
  assert.equal(saved.active.targetVersion, TARGET)
  assert.equal(saved.active.plugins.length, 4)
  assert.ok(saved.active.plugins.every((entry) => entry.name !== SELF_NAME && entry.previousEnabled === true))
  assert.match(report.markdown, /已停用、可恢复的插件/)
  assert.ok(report.files.archivedMarkdown)
  assert.ok(await fs.stat(report.files.archivedMarkdown))
})

test('only limits the stop to named third-party packages and rejects unknown or guard targets', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  const { action } = await guard.stopPlugins({ purpose: 'stop', only: ['good-plugin'], language: 'en' })
  assert.deepEqual(action.stopped, ['good-plugin'])
  assert.equal(action.upgradeReady, false)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'good-plugin').enabled, false)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'breaking-plugin').enabled, true)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === SELF_NAME).enabled, true)
  assert.deepEqual(action.remainingActive, ['breaking-plugin', 'bad-now', 'missing-manifest'])

  await assert.rejects(
    () => guard.stopPlugins({ only: [SELF_NAME], language: 'en' }),
    (error) => error instanceof GuardHttpError && error.status === 400,
  )
  await assert.rejects(
    () => guard.stopPlugins({ only: ['not-installed'], language: 'en' }),
    (error) => error instanceof GuardHttpError && error.status === 400,
  )
})

test('a failed stop is named with its reason in the action, report row, Markdown, and lastAction', async (t) => {
  const h = await makeHarness(t)
  const original = h.pluginManager.setBundleEnabled.bind(h.pluginManager)
  h.pluginManager.setBundleEnabled = async (name, enabled) => {
    if (name === 'bad-now' && enabled === false) {
      return {
        changed: false,
        application: 'failed',
        stage: 'enable',
        target: name,
        error: { code: 'operation-error', diagnostic: 'simulated refusal' },
      }
    }
    return original(name, enabled)
  }
  const guard = h.guard()
  const { report, action } = await guard.stopPlugins({ purpose: 'upgrade', targetVersion: TARGET, language: 'en' })

  assert.equal(action.upgradeReady, false)
  assert.deepEqual(action.failed.map((entry) => entry.name), ['bad-now'])
  assert.equal(action.failed[0].reason, 'operation-error: simulated refusal')
  assert.equal(action.stopped.includes('bad-now'), false)
  assert.equal(action.unsafeRemaining.includes('bad-now'), true)
  const bad = report.plugins.find((plugin) => plugin.name === 'bad-now')
  assert.equal(bad.plan, 'will-stop')
  assert.deepEqual(bad.lastAction, {
    kind: 'stop',
    status: 'failed',
    reason: 'operation-error: simulated refusal',
  })
  assert.equal(report.lastAction.kind, 'stop')
  assert.deepEqual(report.lastAction.failed, [{ name: 'bad-now', reason: 'operation-error: simulated refusal' }])
  assert.match(report.markdown, /Not completed: \*\*bad-now\*\* — operation-error: simulated refusal/)
  assert.match(await fs.readFile(report.files.latestMarkdown, 'utf8'), /simulated refusal/)
  const saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  // The bundle could not be deselected, but its live row was disabled; the partial
  // change is recorded so that a later restore can bring the row back.
  assert.equal(saved.active.plugins.some((entry) => entry.name === 'bad-now'), true)
  assert.equal(saved.active.plugins.find((entry) => entry.name === 'bad-now').previousEnabled, true)
})

test('restore after a simulated DSH upgrade only re-enables declarations that accept the new runtime', async (t) => {
  const h = await makeHarness(t)
  const before = h.guard({ runtimeVersion: RUNTIME })
  await before.stopPlugins({ purpose: 'upgrade', targetVersion: TARGET, language: 'zh' })

  const after = h.guard({ runtimeVersion: TARGET })
  const { report, action } = await after.restorePlugins({ targetVersion: TARGET, language: 'zh' })
  assert.deepEqual(action.restored, ['good-plugin'])
  assert.deepEqual(action.restartPending, [])
  assert.deepEqual(action.failed, [])
  assert.deepEqual([...action.skipped.map((entry) => entry.name)].sort(), ['bad-now', 'breaking-plugin', 'missing-manifest'])
  assert.equal(action.remaining, 3)
  assert.equal(report.lastAction.kind, 'restore')
  assert.equal(report.lastAction.restored.includes('good-plugin'), true)
  assert.deepEqual([...report.lastAction.skipped.map((entry) => entry.name)].sort(), ['bad-now', 'breaking-plugin', 'missing-manifest'])
  assert.match(report.markdown, /保持停用: \*\*breaking-plugin\*\*/)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'good-plugin').enabled, true)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'breaking-plugin').enabled, false)
  assert.equal(report.summary.pendingRestore, 3)
  assert.equal(report.plugins.find((plugin) => plugin.name === 'good-plugin').plan, 'will-stop')
  const saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.active.plugins.length, 3)
  assert.equal(saved.active.plugins.some((entry) => entry.name === 'good-plugin'), false)
  const pendingBreaking = report.plugins.find((plugin) => plugin.name === 'breaking-plugin')
  assert.ok(pendingBreaking.recovery.lastError)
})

test('restore with the same runtime clears the recovery batch after every compatible plugin is re-enabled', async (t) => {
  const defs = defaultDefs().filter((def) => !['bad-now', 'missing-manifest'].includes(def.name))
  const h = await makeHarness(t, { defs })
  const guard = h.guard()
  await guard.stopPlugins({ purpose: 'stop', language: 'en' })
  const { report, action } = await guard.restorePlugins({ language: 'en' })
  assert.deepEqual([...action.restored].sort(), ['breaking-plugin', 'good-plugin'])
  assert.equal(action.remaining, 0)
  assert.equal(report.summary.pendingRestore, 0)
  for (const name of ['good-plugin', 'breaking-plugin']) {
    assert.equal(h.state.bundles.find((bundle) => bundle.name === name).enabled, true)
  }
  const saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.active, null)
  assert.equal(saved.lastRestore.restored.length, 2)
})

test('a no-HMR profile reports restart-pending stops as safe for the upgrade, not as a failed stop', async (t) => {
  const h = await makeHarness(t, { hmr: false })
  const guard = h.guard()
  const { report, action } = await guard.stopPlugins({
    purpose: 'upgrade',
    targetVersion: TARGET,
    language: 'en',
  })
  assert.equal(action.upgradeReady, true)
  assert.deepEqual(action.stopped, [])
  assert.deepEqual([...action.restartPending].sort(), ['bad-now', 'breaking-plugin', 'good-plugin', 'missing-manifest'])
  assert.deepEqual(action.failed, [])
  assert.equal(report.summary.willStop, 0)
  assert.equal(report.summary.pendingRestore, 4)
  for (const name of ['good-plugin', 'breaking-plugin', 'bad-now', 'missing-manifest']) {
    const bundle = h.state.bundles.find((candidate) => candidate.name === name)
    assert.equal(bundle.enabled, false)
    assert.equal(h.state.plugins.find((plugin) => plugin.moduleName === name).enabled, true)
    const row = report.plugins.find((plugin) => plugin.name === name)
    assert.equal(row.restartPending.reason, 'stop')
  }
  assert.equal(report.summary.restartPending, 4)
  assert.match(report.verdict, /waiting to be restored/)
  const saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.restartPending.length, 4)
  const beforeRestart = await guard.scan({ targetVersion: TARGET, language: 'en' })
  assert.equal(beforeRestart.summary.restartPending, 4)
  for (const name of ['good-plugin', 'breaking-plugin', 'bad-now', 'missing-manifest']) {
    const live = h.state.plugins.find((plugin) => plugin.moduleName === name)
    live.enabled = false
    live.fiberPhase = null
  }
  const afterRestart = await guard.scan({ targetVersion: TARGET, language: 'en' })
  assert.equal(afterRestart.summary.restartPending, 0)
  assert.equal(afterRestart.plugins.some((plugin) => plugin.restartPending !== null), false)
  const pruned = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(pruned.restartPending.length, 0)
})

test('a restore that needs a restart stays marked on the page until the plugin is observed running', async (t) => {
  const defs = defaultDefs().filter((def) => !['bad-now', 'missing-manifest'].includes(def.name))
  const h = await makeHarness(t, { defs, hmr: false })
  const before = h.guard({ runtimeVersion: RUNTIME })
  await before.stopPlugins({ purpose: 'upgrade', targetVersion: TARGET, language: 'en' })
  // Simulate the DSH restart that applies the stopped selection.
  for (const name of ['good-plugin', 'breaking-plugin']) {
    const live = h.state.plugins.find((plugin) => plugin.moduleName === name)
    live.enabled = false
    live.fiberPhase = null
  }
  await before.scan({ targetVersion: TARGET, language: 'en' })

  const after = h.guard({ runtimeVersion: TARGET })
  const restored = await after.restorePlugins({ targetVersion: TARGET, language: 'en' })
  assert.deepEqual(restored.action.restored, [])
  assert.deepEqual(restored.action.restartPending, ['good-plugin'])
  assert.deepEqual(restored.action.skipped.map((entry) => entry.name), ['breaking-plugin'])
  const good = restored.report.plugins.find((plugin) => plugin.name === 'good-plugin')
  assert.equal(good.plan, 'restart-pending')
  assert.equal(good.restartPending.reason, 'restore')
  assert.equal(restored.report.summary.restartPending, 1)
  assert.equal(restored.report.summary.willStop, 0)
  assert.match(restored.report.markdown, /Waiting for restart/)
  let saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.active.plugins.some((entry) => entry.name === 'good-plugin'), false)
  assert.equal(saved.restartPending.find((marker) => marker.name === 'good-plugin').reason, 'restore')

  // The next scan still carries the marker while the plugin has not loaded yet.
  const stillWaiting = await after.scan({ targetVersion: TARGET, language: 'en' })
  assert.equal(stillWaiting.summary.restartPending, 1)
  assert.equal(stillWaiting.plugins.find((plugin) => plugin.name === 'good-plugin').restartPending.reason, 'restore')
  // Observe it running after the restart: the durable marker is cleared.
  const goodLive = h.state.plugins.find((plugin) => plugin.moduleName === 'good-plugin')
  goodLive.enabled = true
  goodLive.fiberPhase = 'active'
  const loaded = await after.scan({ targetVersion: TARGET, language: 'en' })
  assert.equal(loaded.summary.restartPending, 0)
  saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.restartPending.some((marker) => marker.name === 'good-plugin'), false)
})

test('enable all opens compatible closed plugins, reports refusals, and updates the recovery batch', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  await guard.stopPlugins({ purpose: 'stop', language: 'en' })
  const original = h.pluginManager.setBundleEnabled.bind(h.pluginManager)
  h.pluginManager.setBundleEnabled = async (name, enabled) => {
    if (name === 'bad-now' && enabled === true) {
      return {
        changed: false,
        application: 'failed',
        stage: 'enable',
        target: name,
        error: { code: 'operation-error', diagnostic: 'simulated refusal' },
      }
    }
    return original(name, enabled)
  }
  const { report, action } = await guard.enablePlugins({ targetVersion: TARGET, language: 'en' })
  assert.deepEqual([...action.opened].sort(), ['breaking-plugin', 'good-plugin', 'missing-manifest', 'stopped-plugin'])
  assert.deepEqual(action.restartPending, [])
  assert.deepEqual(action.failed.map((entry) => entry.name), ['bad-now'])
  assert.equal(action.failed[0].reason, 'operation-error: simulated refusal')
  assert.equal(action.remainingClosed, 1)
  const bad = report.plugins.find((plugin) => plugin.name === 'bad-now')
  assert.deepEqual(bad.lastAction, {
    kind: 'enable',
    status: 'failed',
    reason: 'operation-error: simulated refusal',
  })
  assert.equal(report.lastAction.kind, 'enable')
  assert.equal(report.lastAction.remainingClosed, 1)
  assert.equal(report.summary.closedPlugins, 1)
  assert.equal(report.summary.pendingRestore, 1)
  assert.match(report.markdown, /Not completed: \*\*bad-now\*\* — operation-error: simulated refusal/)
  assert.match(report.markdown, /Still closed: 1/)
  const saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.deepEqual(saved.active.plugins.map((entry) => entry.name), ['bad-now'])
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'good-plugin').enabled, true)
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'stopped-plugin').enabled, true)
})

test('enable accepts named closed plugins, reports already-open ones, and rejects non-local names', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  const first = await guard.enablePlugins({ names: ['stopped-plugin'], language: 'en' })
  assert.deepEqual(first.action.opened, ['stopped-plugin'])
  assert.equal(first.action.remainingClosed, 0)
  const second = await guard.enablePlugins({ names: ['stopped-plugin'], language: 'en' })
  assert.deepEqual(second.action.opened, [])
  assert.deepEqual(second.action.alreadyOpen, ['stopped-plugin'])
  assert.equal(second.action.failed.length, 0)
  await assert.rejects(
    () => guard.enablePlugins({ names: [SELF_NAME], language: 'en' }),
    (error) => error instanceof GuardHttpError && error.status === 400,
  )
  await assert.rejects(
    () => guard.enablePlugins({ names: ['not-installed'], language: 'en' }),
    (error) => error instanceof GuardHttpError && error.status === 400,
  )
})

test('opening a closed plugin on a no-HMR host remains restart-pending until it is observed running', async (t) => {
  const h = await makeHarness(t, { hmr: false })
  const guard = h.guard()
  const result = await guard.enablePlugins({ names: ['stopped-plugin'], targetVersion: TARGET, language: 'en' })
  assert.deepEqual(result.action.restartPending, ['stopped-plugin'])
  assert.deepEqual(result.action.opened, [])
  assert.equal(result.action.remainingClosed, 0)
  const plugin = result.report.plugins.find((entry) => entry.name === 'stopped-plugin')
  assert.equal(plugin.plan, 'restart-pending')
  assert.equal(plugin.restartPending.reason, 'restore')
  assert.equal(result.report.summary.restartPending, 1)
  let saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.restartPending.find((marker) => marker.name === 'stopped-plugin').reason, 'restore')
  const live = h.state.plugins.find((entry) => entry.moduleName === 'stopped-plugin')
  live.enabled = true
  live.fiberPhase = 'active'
  const loaded = await guard.scan({ targetVersion: TARGET, language: 'en' })
  assert.equal(loaded.summary.restartPending, 0)
  saved = JSON.parse(await fs.readFile(path.join(h.dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.restartPending.some((marker) => marker.name === 'stopped-plugin'), false)
})

test('HTTP handler validates methods and bodies, then returns scan/stop/enable/restore results', async (t) => {
  const h = await makeHarness(t)
  const guard = h.guard()
  const server = http.createServer((request, response) => {
    void handleApiRequest(request, response, guard)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const address = server.address()
  const url = `http://127.0.0.1:${address.port}${API_PATH}`

  const getResponse = await fetch(url)
  assert.equal(getResponse.status, 405)
  assert.equal(getResponse.headers.get('allow'), 'POST')
  assert.equal(getResponse.headers.get('cache-control'), 'no-store')

  const badJson = await fetch(url, { method: 'POST', body: '{' })
  assert.equal(badJson.status, 400)
  assert.equal((await badJson.json()).ok, false)

  const unknown = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'destroy' }),
  })
  assert.equal(unknown.status, 400)

  const scanResponse = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'scan', language: 'en', targetVersion: TARGET }),
  })
  assert.equal(scanResponse.status, 200)
  assert.equal(scanResponse.headers.get('cache-control'), 'no-store')
  const scanBody = await scanResponse.json()
  assert.equal(scanBody.ok, true)
  assert.equal(scanBody.report.summary.willStop, 4)

  const stopResponse = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stop', purpose: 'stop', only: ['good-plugin'], language: 'en' }),
  })
  const stopBody = await stopResponse.json()
  assert.equal(stopBody.ok, true)
  assert.deepEqual(stopBody.action.stopped, ['good-plugin'])

  const restoreResponse = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'restore', language: 'en' }),
  })
  const restoreBody = await restoreResponse.json()
  assert.equal(restoreBody.ok, true)
  assert.deepEqual(restoreBody.action.restored, ['good-plugin'])
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'good-plugin').enabled, true)

  const invalidNames = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'enable', names: [] }),
  })
  assert.equal(invalidNames.status, 400)

  const enableResponse = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'enable', names: ['stopped-plugin'], language: 'en' }),
  })
  assert.equal(enableResponse.status, 200)
  const enableBody = await enableResponse.json()
  assert.equal(enableBody.ok, true)
  assert.deepEqual(enableBody.action.opened, ['stopped-plugin'])
  assert.equal(h.state.bundles.find((bundle) => bundle.name === 'stopped-plugin').enabled, true)
})

test('opening a bundle re-enables rows that a stale row-level override left disabled', async (t) => {
  // Real plugin-manager setBundleEnabled only selects the bundle layer and leaves disabled rows off.
  const selectBundleOnly = (h) => {
    h.pluginManager.setBundleEnabled = async (name, enabled) => {
      const bundle = h.state.bundles.find((candidate) => candidate.name === name)
      const changed = bundle.enabled !== enabled
      bundle.enabled = enabled
      return { changed, application: 'applied', stage: 'enable', target: name, bundle: name, enabled }
    }
  }

  // Closed bundle whose row is still off: open must switch the row back on.
  const closed = await makeHarness(t)
  selectBundleOnly(closed)
  const opened = await closed.guard().enablePlugins({ names: ['stopped-plugin'], targetVersion: TARGET, language: 'en' })
  assert.deepEqual(opened.action.opened, ['stopped-plugin'])
  assert.equal(closed.state.plugins.find((plugin) => plugin.moduleName === 'stopped-plugin').enabled, true)

  // Half-open bundle (layer selected, row off): open must repair it instead of reporting it open.
  const halfOpen = await makeHarness(t)
  selectBundleOnly(halfOpen)
  const bundle = halfOpen.state.bundles.find((candidate) => candidate.name === 'stopped-plugin')
  bundle.enabled = true
  const repaired = await halfOpen.guard().enablePlugins({ targetVersion: TARGET, language: 'en' })
  assert.deepEqual(repaired.action.opened.includes('stopped-plugin'), true)
  assert.equal(halfOpen.state.plugins.find((plugin) => plugin.moduleName === 'stopped-plugin').enabled, true)
})
