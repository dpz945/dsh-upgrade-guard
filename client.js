window.__ModuleLoader__.load({
  id: 'dsh-upgrade-guard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'dsh-upgrade-guard'
    const API_PATH = '/dsh-upgrade-guard/api'
    const SELF_NAME = 'dsh-upgrade-guard'
    const TARGET_PHASES = new Set(['available', 'downloading', 'verifying', 'ready', 'installing'])
    const ACTIVE_PHASES = new Set(['checking', 'downloading', 'verifying', 'installing'])
    const REPORT_FILTERS = ['all', 'conflict', 'pending', 'closed']
    const STOP_POLICY_OPTIONS = ['strict', 'conflicts', 'conflicts-and-undeclared']

    // Shared between the sidebar badge and the page. Both read the same last report.
    const guardStore = {
      report: null,
      official: null,
      officialKnown: false,
      listeners: new Set(),
      reset() {
        this.report = null
        this.official = null
        this.officialKnown = false
        this.emit()
      },
      subscribe(listener) {
        this.listeners.add(listener)
        return () => this.listeners.delete(listener)
      },
      emit() {
        for (const listener of Array.from(this.listeners)) {
          try {
            listener()
          } catch {
            // A stale subscriber must never break the other subscribers.
          }
        }
      },
      setReport(report) {
        if (!report || typeof report !== 'object') return
        const previous = this.report
        if (
          previous &&
          typeof previous.generatedAt === 'string' &&
          typeof report.generatedAt === 'string' &&
          report.generatedAt < previous.generatedAt
        ) return
        this.report = report
        this.emit()
      },
      setOfficial(official) {
        this.official = official
        this.officialKnown = true
        this.emit()
      },
    }

    function useGuardStore(ctx) {
      const [, refresh] = React.useReducer((value) => value + 1, 0)
      React.useEffect(() => {
        const offStore = guardStore.subscribe(refresh)
        let offLocale = null
        try {
          if (ctx && ctx.locale && typeof ctx.locale.subscribe === 'function') {
            offLocale = ctx.locale.subscribe(() => refresh())
          }
        } catch {
          offLocale = null
        }
        return () => {
          offStore()
          if (typeof offLocale === 'function') offLocale()
        }
      }, [ctx])
      return guardStore
    }

    const DICTS = {
      zh: {
        'app.title': '升级护航',
        'app.subtitle': '升级 DSH 前先核验本机插件，按停止策略与信任名单处理第三方插件，再交给官方更新器完成升级。',
        'action.refresh': '重新核验',
        'action.copyReport': '复制脱敏报告',
        'action.settings': '停止策略',
        'action.repair': '升级后修复（{count}）',
        'action.stopOnly': '仅停止插件',
        'action.stopAndUpgrade': '停止插件并升级',
        'action.openUpdater': '打开官方升级器',
        'action.restore': '恢复声明兼容插件（{count}）',
        'action.checkUpdates': '检查更新',
        'action.openUpdateDetails': '打开升级窗口',
        'action.closedPlugins': '已关闭插件（{count}）',
        'action.openAllClosed': '一键全部打开（{count}）',
        'action.openAllClosedRisk': '一键全部打开（{count}，含 {risk} 个风险项）',
        'action.workingOpenPlugins': '正在打开…',
        'action.retry': '重试',
        'action.workingScan': '核验中…',
        'action.workingStop': '正在停用…',
        'action.workingUpgrade': '正在停用并打开升级器…',
        'action.workingRestore': '正在恢复…',
        'action.workingOpen': '正在打开…',
        'console.eyebrow': '升级前体检',
        'console.current': '当前版本',
        'console.target': '目标版本',
        'console.targetUnknown': '等待官方更新器',
        'console.hintOneClick': '一键操作会按当前停止策略与信任名单停用所选第三方插件并再次核验，确认无停用失败或意外保留后才打开 DSH 官方升级器；被策略或信任保留的运行项会标注风险。升级确认与安装由官方更新器负责。如果取消升级或没有可用更新，已停用的插件会保持停用，可在本页手动恢复。',
        'console.hintNoDesktop': '当前窗口未检测到 DSH 桌面升级器。你仍可核验并停用插件；要一键升级，请在 DeepSeek Harness 桌面应用中打开此页。',
        'console.hintPendingRestore': '有 {count} 个插件此前被停用。恢复时会再次核验，只启用声明兼容当前 DSH 的插件；不兼容或无法核验的会保持停用，因此实际恢复数量可能少于 {count}。',
        'console.hintTarget': '可先点“检查更新”获取目标版本，也可以直接一键停止插件并交给官方更新器检查。',
        'console.caveat': '结论只基于插件版本声明，不等同于运行时 API 已验证兼容。',
        'console.hintPostUpgrade': '检测到 DSH 已从 v{from} 升级到 v{to}。先恢复声明兼容的插件；不兼容或无法核验的插件会保持停用。',
        'console.hintNoTarget': '尚未获取目标版本。建议先点“检查更新”；若取消升级或没有可用更新，已停用的第三方插件会保持停用，需要在本页手动恢复。',
        'console.hintRestartPending': '有 {count} 个插件的更改要等 DSH 重启后生效；重启前它们可能仍保持原状态。',
        'metric.willStop': '将停用',
        'metric.alreadyStopped': '已停用',
        'metric.currentConflicts': '当前声明冲突',
        'metric.targetConflicts': '目标声明冲突',
        'metric.pendingRestore': '待恢复',
        'metric.targetPendingHint': '等待官方更新器报告目标版本',
        'metric.stoppedBreakdown': '已停用项中，{guard} 个由升级护航停用（可恢复），{pre} 个在此前已停用。',
        'metric.stoppedBreakdownNone': '已停用的 {count} 个插件均在此前停用，不在升级护航的恢复批次中。',
        'metric.targetPendingCaption': '目标声明冲突将在官方更新器报告可用版本后计算。',
        'official.eyebrow': '官方更新通道',
        'official.phase.idle': '等待检查更新',
        'official.phase.checking': '正在检查更新…',
        'official.phase.available': '发现新版本 v{version}',
        'official.phase.downloading': '正在下载 v{version}（{percent}%）',
        'official.phase.verifying': '正在校验 v{version}',
        'official.phase.ready': 'v{version} 已就绪，等待安装',
        'official.phase.installing': '正在安装 v{version}，DSH 即将重启',
        'official.phase.error': '官方更新器报告异常',
        'official.phase.unknown': '正在与官方更新器同步',
        'official.note': '状态来自 DSH 桌面壳。点击“检查更新”会打开系统原生更新流程，仍需你在官方弹窗中确认。',
        'official.unavailableTitle': '未连接桌面升级器',
        'official.unavailableDetail': '当前页面运行在普通浏览器或精简宿主中。安装、校验和重启只能由 DSH 桌面版完成。',
        'official.failureCode': '失败类型：{failure}',
        'official.progress': '官方更新进度',
        'plugins.eyebrow': '本机插件',
        'plugins.title': '升级前核验报告',
        'plugins.subtitle': '共 {total} 个本机安装项，其中第三方插件 {third} 个。另有 {shipped} 个随 DSH 提供的组件不在停用范围内。',
        'plugins.updatedAt': '报告时间 {time}',
        'plugins.empty': '未发现本机安装的插件。',
        'plugin.plan.willStop': '将停用',
        'plugin.plan.alreadyStopped': '已停用',
        'plugin.plan.keepSelf': '保留运行',
        'plugin.plan.stopFailed': '停用失败',
        'plugin.plan.guardStopped': '由护航停用',
        'plugin.plan.preExistingStopped': '此前已停用',
        'plugin.plan.restartPending': '重启后生效',
        'plugin.plan.savedEnabled': '已保存启用',
        'plugin.current': '当前',
        'plugin.target': '目标',
        'plugin.currentLabel': '当前版本',
        'plugin.targetLabel': '目标版本',
        'plugin.state.compatible': '声明兼容',
        'plugin.state.incompatible': '声明不兼容',
        'plugin.state.unknown': '无法确认',
        'plugin.state.error': '管理错误',
        'plugin.state.notChecked': '未指定目标',
        'plugin.undeclaredNote': '未声明 DSH 版本限制，按兼容记录；是否在升级前停用由当前停止策略决定。',
        'plugin.plan.keepTrusted': '信任名单保留',
        'plugin.plan.keepPolicy': '按策略保留',
        'plugin.plan.repairFailed': '修复失败',
        'plugin.trustedNote': '你在信任名单中保留了这个插件；它不会在升级前被自动停用，升级风险需你确认。',
        'plugin.policyNote': '当前停止策略保留了它；它的声明存在冲突或无法确认，升级风险需你确认。',
        'plugin.stopOne': '仅停用',
        'plugin.stopOneAnyway': '仍要停用',
        'plugin.workingStopOne': '停用中…',
        'plugin.repairFailedNote': '修复失败：{reason}',
        'plugin.managerAcceptedNote': '当前由版本豁免或运行中的管理器放行，但插件声明并未满足当前版本。',
        'plugin.requires': '需要',
        'plugin.invalidRange': '版本范围为空或无效',
        'plugin.failures': '未满足的声明',
        'plugin.manifestMissing': '无法读取插件 package.json：{diagnostic}',
        'plugin.managerError': '插件管理器报告：{code}{diagnostic}',
        'plugin.failedRows': '运行行异常',
        'plugin.failedRow': '{rowId}：{phase}{diagnostic}',
        'plugin.recoveryNote': '自 v{fromVersion} 停用，恢复时会再次核对声明。',
        'plugin.stopFailedNote': '停用失败：{reason}',
        'plugin.restoreFailedNote': '恢复未完成：{reason}',
        'plugin.stopNotConfirmed': '插件管理器未能确认停用状态',
        'plugin.restartPendingStopNote': '插件已保存为停用，将在 DSH 重启后停止运行。',
        'plugin.restartPendingRestoreNote': '插件已保存为启用，将在 DSH 重启后加载；在此之前它可能仍保持原状态。',
        'plugin.selfNote': '升级护航始终保留运行，用于升级后恢复兼容插件。',
        'plugin.sourceInline': '来源：{source}',
        'plugin.selfBadge': '本插件',
        'plugin.unknownPair': '{label}',
        'loading.title': '正在核验本机插件',
        'loading.detail': '读取配置档案、插件清单与版本声明，并生成本地报告…',
        'error.scan': '无法完成核验：{message}',
        'error.auth': '无法访问护航服务：请确认请求来自 DSH 窗口，然后重试。',
        'error.network': '网络请求失败，请确认 DSH 仍在运行后重试。',
        'error.updater': '未能打开官方升级器：{message}',
        'error.updaterAfterStop': '插件已停用，但未能打开官方升级器：{message}。可以再次点击升级按钮重试。',
        'error.copy': '无法复制脱敏报告，请直接打开报告文件。',
        'error.stopBlocked': '有插件未能停用，或无法确认停用已经生效，因此没有打开官方升级器。请查看下方报告后重试。',
        'notice.stoppedOnly': '已停用 {count} 个插件。',
        'notice.stoppedRestart': '其中 {count} 个将在 DSH 重启后生效。',
        'notice.nothingToStop': '没有需要停用的第三方插件。',
        'notice.nothingToStopOpening': '没有需要停用的第三方插件，正在打开 DSH 官方升级器…',
        'notice.stopPartial': '已停用 {stopped} 个插件，另有 {failed} 个未能停用。请查看报告后重试。',
        'notice.openingUpdater': '正在打开 DSH 官方升级器…',
        'notice.officialOpened': '已打开 DSH 官方升级窗口，请按官方提示确认升级。',
        'notice.officialReturned': '已从官方更新窗口返回。若未完成升级，已停用的插件会保持停用，可在此页恢复声明兼容插件；当前状态以 DSH 官方更新器为准。',
        'notice.copied': '脱敏报告已复制到剪贴板（本机路径已替换）。',
        'notice.stoppedOne': '已停用 {name}。',
        'notice.stoppedOneRestart': '它将在 DSH 重启后停止运行。',
        'notice.stopOneNothing': '插件 {name} 当前无需停用。',
        'notice.stopOneFailed': '未能停用 {name}：{reason}',
        'notice.settingsSaved': '停止策略与信任名单已保存，并已重新核验。',
        'notice.repairPartial': '已更新 {updated} 个插件，另有 {failed} 个未能更新或打开。',
        'notice.repairFailed': '修复未完成：{failed} 个插件未能更新或打开。',
        'notice.repairDone': '已更新 {updated} 个插件，并打开 {opened} 个。',
        'notice.repairRestart': '其中 {count} 个将在 DSH 重启后生效。',
        'notice.repairNothing': '没有可更新的兼容版本。',
        'report.filterLabel': '筛选升级前核验报告',
        'report.filter.all': '全部',
        'report.filter.conflict': '冲突',
        'report.filter.pending': '待恢复',
        'report.filter.closed': '已关闭',
        'report.filter.empty': '没有符合当前筛选条件的插件。',
        'report.keptNote': '按策略或信任保留 {count} 个运行中的第三方插件，其中 {trusted} 个来自信任名单；它们没有在升级前被统一停用，相关风险需你确认。',
        'settings.eyebrow': '升级前停止规则',
        'settings.title': '停止策略与信任名单',
        'settings.subtitle': '决定“仅停止插件”和“停止插件并升级”会自动停用哪些本机第三方插件。升级护航自身始终保留运行。',
        'settings.close': '关闭停止策略窗口',
        'settings.policyTitle': '自动停止策略',
        'settings.policy.strict.title': '全部第三方插件（严格）',
        'settings.policy.strict.desc': '默认。升级前停用全部正在运行或已启用的第三方插件，升级后仅恢复声明兼容项。',
        'settings.policy.conflicts.title': '仅冲突与异常',
        'settings.policy.conflicts.desc': '只停用当前或目标声明不兼容、无法确认、读取错误或运行行失败的插件；声明兼容项与未声明项继续运行。',
        'settings.policy.conflicts-and-undeclared.title': '仅保留明确兼容',
        'settings.policy.conflicts-and-undeclared.desc': '停用声明冲突、运行异常以及未声明 DSH 版本限制的插件；仅保留当前和目标版本都明确声明兼容的插件。',
        'settings.trustTitle': '信任名单（覆盖策略）',
        'settings.trustDesc': '勾选的本机第三方插件不会在自动停用中被停用。你仍可在报告行中点击“仍要停用”。',
        'settings.trustEmpty': '没有可加入信任名单的本机第三方插件。',
        'settings.trustRisk': '存在冲突或无法确认',
        'settings.warn': '被策略或信任名单保留的插件会继续运行；若其声明不兼容或无法确认，升级风险不会由升级护航隔离。',
        'settings.note': '保存后立即重新核验。信任名单只影响升级前停用，不会让不兼容的插件绕过插件管理器的加载限制。',
        'settings.save': '保存并重新核验',
        'settings.saving': '正在保存停止策略并重新核验…',
        'repair.eyebrow': '升级后修复',
        'repair.title': '更新并恢复已关闭插件',
        'repair.subtitle': '为已关闭的本机第三方插件检查插件源的新版本。只选择比已安装版本更新、声明兼容当前 DSH 且未废弃的版本；更新成功后再打开。',
        'repair.close': '关闭修复窗口',
        'repair.checking': '正在查询可用版本…',
        'repair.checkingDetail': '查询插件版本需要连接插件注册源，可能需要几秒钟。',
        'repair.checkBusy': '正在查询已关闭插件的可用版本，请稍候。',
        'repair.recheck': '重新检查更新',
        'repair.workingRepair': '正在更新并打开插件…',
        'repair.workingOne': '正在处理 {name}…',
        'repair.updateAll': '更新全部可更新项（{count}）',
        'repair.updateOne': '更新至 v{version} 并打开',
        'repair.updateOneNoVersion': '更新并打开',
        'repair.summary': '已关闭 {closed} 个本机第三方插件；发现 {available} 个可更新版本。',
        'repair.note': '更新与打开由 DSH 插件管理器执行。被拒绝、已废弃或声明不兼容的版本不会成为候选；失败项保持关闭并显示原因。',
        'repair.empty': '没有已关闭的本机第三方插件需要修复。',
        'repair.status.updateAvailable': '可更新至 v{version}',
        'repair.status.upToDate': '已是最新兼容版本',
        'repair.status.blocked': '较新版本不可用',
        'repair.status.unavailable': '无法检查更新',
        'repair.status.error': '检查更新失败',
        'repair.installed': '已安装 v{version}',
        'repair.latestBlocked': '最新版本 v{latest} 声明不兼容或已废弃，未提供更新。',
        'repair.reasonUnavailable': '插件源不提供版本信息，或该插件不可通过此处更新。',
        'repair.reasonError': '查询失败：{reason}',
        'badge.label': '升级护航：{count} 项需要关注',
        'notice.restoreRestored': '已恢复 {count} 个插件。',
        'notice.restoreRestart': '其中 {count} 个将在重启后生效。',
        'notice.restoreSkipped': '{count} 个插件因声明不兼容或无法核验而保持停用。',
        'notice.restoreFailed': '{count} 个插件恢复失败。',
        'notice.restoreRemaining': '仍有 {count} 个插件待处理。',
        'notice.restoreNothing': '没有已停用的插件需要恢复。',
        'notice.openedPlugins': '已打开 {count} 个插件。',
        'notice.openedRestart': '其中 {count} 个将在 DSH 重启后生效。',
        'notice.openPartial': '已打开 {opened} 个插件，另有 {failed} 个未能打开。',
        'notice.alreadyOpen': '所选插件已经处于打开状态。',
        'notice.nothingClosed': '没有已关闭的本机第三方插件。',
        'notice.selfTargetWarning': '升级护航自身未声明支持目标版本 v{version}。升级后恢复入口可能不可用，请先在“插件”页确认它能重新加载。',
        'closed.eyebrow': '本机插件',
        'closed.title': '已关闭插件',
        'closed.subtitle': '共 {count} 个本机第三方插件当前处于关闭状态。可以逐个打开，也可以一键全部打开。',
        'closed.close': '关闭窗口',
        'closed.note': '打开会在当前配置档案中启用并尝试立即加载插件；有 HMR 时插件可能马上开始运行。',
        'closed.bulkRisk': '其中 {risk} 个插件当前声明不兼容或无法确认：一键打开会逐个尝试，可能被拒绝或加载失败；失败项会保持关闭并显示原因。',
        'closed.workingStatus': '正在打开已关闭插件，请稍候。',
        'closed.limitNote': '仅列出本机安装的第三方插件；官方内置组件的启停请到“插件”页操作。',
        'closed.emptyTitle': '没有已关闭的本机第三方插件',
        'closed.emptyDetail': '当前没有需要在这里打开的本机插件。',
        'closed.openOne': '打开',
        'closed.openAnyway': '仍要打开',
        'closed.itemRestorable': '由升级护航停用；在这里打开后会从待恢复批次中移除。',
        'closed.itemIncompatible': '当前声明不兼容；仍可尝试打开，但插件管理器可能拒绝，或加载失败。',
        'closed.itemError': '插件管理器当前报告错误；打开可能失败。',
        'closed.itemUnknown': '无法确认当前兼容性；打开后可能加载失败。',
        'footer.reportPath': '最新报告',
        'footer.methodology': '判定口径',
        'footer.method1': '兼容性按 package.json 的 engines.dsh 判定；没有该字段时，才检查所有 @deepseek-ai/dsh 与 @deepseek-ai/dsh-* 的 peerDependencies。',
        'footer.method2': '“兼容”只表示版本声明接受目标 DSH，不代表插件已适配所有运行时 API。因此默认严格策略会在升级前停用全部第三方插件，升级后也只恢复声明兼容的插件；若选择其他策略或信任名单，被保留项会标注升级风险。',
        'footer.method3': '停用插件只修改当前配置档案的选择，不卸载插件，也不删除数据；安装与最终确认由官方更新器负责。',
        'footer.generated': '生成于 {time} · 本地报告，未上传任何数据',
      },
      en: {
        'app.title': 'Upgrade Guard',
        'app.subtitle': 'Check local plugins before upgrading DSH, handle third-party plugins with your stop policy and trust list, then hand the upgrade to the official updater.',
        'action.refresh': 'Check again',
        'action.copyReport': 'Copy redacted report',
        'action.settings': 'Stop policy',
        'action.repair': 'Post-upgrade repair ({count})',
        'action.stopOnly': 'Stop plugins only',
        'action.stopAndUpgrade': 'Stop plugins and upgrade',
        'action.openUpdater': 'Open official updater',
        'action.restore': 'Restore declared-compatible ({count})',
        'action.checkUpdates': 'Check for updates',
        'action.openUpdateDetails': 'Open update window',
        'action.closedPlugins': 'Disabled plugins ({count})',
        'action.openAllClosed': 'Open all ({count})',
        'action.openAllClosedRisk': 'Open all ({count}, {risk} risky)',
        'action.workingOpenPlugins': 'Opening…',
        'action.retry': 'Retry',
        'action.workingScan': 'Checking…',
        'action.workingStop': 'Stopping…',
        'action.workingUpgrade': 'Stopping and opening updater…',
        'action.workingRestore': 'Restoring…',
        'action.workingOpen': 'Opening…',
        'console.eyebrow': 'Pre-upgrade check',
        'console.current': 'Current version',
        'console.target': 'Target version',
        'console.targetUnknown': 'Waiting for the official updater',
        'console.hintOneClick': 'The one-click action stops the third-party plugins selected by your current stop policy and trust list, then checks again. It opens the official DSH updater only when no requested stop failed and no plugin was unexpectedly left running; items deliberately kept by policy or trust remain flagged as a risk. Confirmation and installation stay with the official updater. If you cancel the upgrade or no update is available, stopped plugins stay disabled until you restore them here.',
        'console.hintNoDesktop': 'This window is not connected to the DSH Desktop updater. You can still check and stop plugins here; open this page in the DeepSeek Harness desktop app to run the one-click upgrade.',
        'console.hintPendingRestore': '{count} plugin(s) were stopped earlier. Restore checks them again and re-enables only plugins whose declarations accept the current DSH; incompatible or unverifiable plugins stay stopped, so fewer than {count} may come back.',
        'console.hintTarget': 'Use “Check for updates” to learn the target version first, or go straight to stopping plugins and letting the official updater check.',
        'console.caveat': 'Results are based only on plugin version declarations, not proof that runtime APIs are compatible.',
        'console.hintPostUpgrade': 'DSH changed from v{from} to v{to}. Restore declared-compatible plugins first; incompatible or unverifiable plugins stay stopped.',
        'console.hintNoTarget': 'No target version is known yet. “Check for updates” first is recommended; if you cancel the upgrade or no update is available, stopped third-party plugins stay disabled and must be restored here.',
        'console.hintRestartPending': '{count} plugin change(s) wait for a DSH restart; until then they may keep their previous state.',
        'metric.willStop': 'Will stop',
        'metric.alreadyStopped': 'Already stopped',
        'metric.currentConflicts': 'Current conflicts',
        'metric.targetConflicts': 'Target conflicts',
        'metric.pendingRestore': 'Pending restore',
        'metric.targetPendingHint': 'Waiting for the official updater to report a target version',
        'metric.stoppedBreakdown': 'Of the stopped items, {guard} were stopped by Upgrade Guard (restorable) and {pre} were already stopped before.',
        'metric.stoppedBreakdownNone': 'All {count} stopped plugin(s) were already stopped before; none are in Upgrade Guard’s recovery batch.',
        'metric.targetPendingCaption': 'Target declaration conflicts are calculated once the official updater reports an available version.',
        'official.eyebrow': 'Official update channel',
        'official.phase.idle': 'Waiting for an update check',
        'official.phase.checking': 'Checking for updates…',
        'official.phase.available': 'New version v{version} is available',
        'official.phase.downloading': 'Downloading v{version} ({percent}%)',
        'official.phase.verifying': 'Verifying v{version}',
        'official.phase.ready': 'v{version} is ready to install',
        'official.phase.installing': 'Installing v{version}; DSH is about to restart',
        'official.phase.error': 'The official updater reported an error',
        'official.phase.unknown': 'Syncing with the official updater',
        'official.note': 'Status comes from the DSH desktop shell. “Check for updates” opens the native update flow, and you still confirm it in the official prompt.',
        'official.unavailableTitle': 'Desktop updater not connected',
        'official.unavailableDetail': 'This page is running in a plain browser or a reduced host. Download, verification, and restart are only available in DSH Desktop.',
        'official.failureCode': 'Failure type: {failure}',
        'official.progress': 'Official update progress',
        'plugins.eyebrow': 'Local plugins',
        'plugins.title': 'Pre-upgrade verification report',
        'plugins.subtitle': '{total} locally installed item(s), including {third} third-party plugin(s). Another {shipped} component(s) shipped with DSH are outside the stop set.',
        'plugins.updatedAt': 'Report time {time}',
        'plugins.empty': 'No locally installed plugins were found.',
        'plugin.plan.willStop': 'Will stop',
        'plugin.plan.alreadyStopped': 'Already stopped',
        'plugin.plan.keepSelf': 'Keep running',
        'plugin.plan.stopFailed': 'Stop failed',
        'plugin.plan.guardStopped': 'Stopped by guard',
        'plugin.plan.preExistingStopped': 'Previously stopped',
        'plugin.plan.restartPending': 'Takes effect on restart',
        'plugin.plan.savedEnabled': 'Saved enabled',
        'plugin.current': 'Current',
        'plugin.target': 'Target',
        'plugin.currentLabel': 'Current version',
        'plugin.targetLabel': 'Target version',
        'plugin.state.compatible': 'Declared compatible',
        'plugin.state.incompatible': 'Declared incompatible',
        'plugin.state.unknown': 'Unconfirmed',
        'plugin.state.error': 'Management error',
        'plugin.state.notChecked': 'No target yet',
        'plugin.undeclaredNote': 'No DSH version restriction declared; recorded as compatible. Whether it is stopped before upgrading depends on the current stop policy.',
        'plugin.plan.keepTrusted': 'Kept by trust list',
        'plugin.plan.keepPolicy': 'Kept by policy',
        'plugin.plan.repairFailed': 'Repair failed',
        'plugin.trustedNote': 'You kept this plugin on the trust list. It will not be stopped automatically before the upgrade; confirm the upgrade risk yourself.',
        'plugin.policyNote': 'The current stop policy keeps this plugin running. Its declaration conflicts or cannot be confirmed; confirm the upgrade risk yourself.',
        'plugin.stopOne': 'Stop only',
        'plugin.stopOneAnyway': 'Stop anyway',
        'plugin.workingStopOne': 'Stopping…',
        'plugin.repairFailedNote': 'Repair failed: {reason}',
        'plugin.managerAcceptedNote': 'A version exemption or the running manager accepted this plugin, but its declaration does not meet the current version.',
        'plugin.requires': 'requires',
        'plugin.invalidRange': 'an empty or invalid version range',
        'plugin.failures': 'Unmet declarations',
        'plugin.manifestMissing': 'Could not read the plugin package.json: {diagnostic}',
        'plugin.managerError': 'Plugin manager reported: {code}{diagnostic}',
        'plugin.failedRows': 'Runtime row failures',
        'plugin.failedRow': '{rowId}: {phase}{diagnostic}',
        'plugin.recoveryNote': 'Stopped from v{fromVersion}; its declaration will be checked again on restore.',
        'plugin.stopFailedNote': 'Stop failed: {reason}',
        'plugin.restoreFailedNote': 'Restore not completed: {reason}',
        'plugin.stopNotConfirmed': 'The plugin manager could not confirm the stop',
        'plugin.restartPendingStopNote': 'The plugin is saved as disabled and will stop when DSH restarts.',
        'plugin.restartPendingRestoreNote': 'The plugin is saved as enabled and will load when DSH restarts; until then it may still keep its previous state.',
        'plugin.selfNote': 'Upgrade Guard stays running so it can offer recovery after the upgrade.',
        'plugin.sourceInline': 'Source: {source}',
        'plugin.selfBadge': 'This plugin',
        'plugin.unknownPair': '{label}',
        'loading.title': 'Checking local plugins',
        'loading.detail': 'Reading the profile, plugin inventory, and version declarations, then writing a local report…',
        'error.scan': 'The check could not finish: {message}',
        'error.auth': 'The guard service is not reachable. Make sure the request comes from the DSH window, then retry.',
        'error.network': 'The request failed. Confirm DSH is still running, then retry.',
        'error.updater': 'Could not open the official updater: {message}',
        'error.updaterAfterStop': 'Plugins were stopped, but the official updater could not be opened: {message}. Click the upgrade button again to retry.',
        'error.copy': 'Could not copy the redacted report. Open the report file directly instead.',
        'error.stopBlocked': 'Some plugins were not stopped or their stopped state could not be confirmed, so the official updater was not opened. Review the report and retry.',
        'notice.stoppedOnly': 'Stopped {count} plugin(s).',
        'notice.stoppedRestart': '{count} of them take effect after DSH restarts.',
        'notice.nothingToStop': 'No third-party plugins need stopping.',
        'notice.nothingToStopOpening': 'No third-party plugins need stopping. Opening the official DSH updater…',
        'notice.stopPartial': 'Stopped {stopped} plugin(s); {failed} could not be stopped. Review the report and retry.',
        'notice.openingUpdater': 'Opening the official DSH updater…',
        'notice.officialOpened': 'The official DSH update window is open. Follow its prompts to upgrade.',
        'notice.officialReturned': 'Returned from the official update window. If no upgrade completed, stopped plugins stay disabled and can be restored here; the official updater remains authoritative for its status.',
        'notice.copied': 'Redacted report copied to the clipboard (local paths replaced).',
        'notice.stoppedOne': 'Stopped {name}.',
        'notice.stoppedOneRestart': 'It will stop running after DSH restarts.',
        'notice.stopOneNothing': '{name} does not need to be stopped right now.',
        'notice.stopOneFailed': 'Could not stop {name}: {reason}',
        'notice.settingsSaved': 'Stop policy and trust list saved, and the report was rechecked.',
        'notice.repairPartial': 'Updated {updated} plugin(s); {failed} did not finish updating or opening.',
        'notice.repairFailed': 'Repair did not complete: {failed} plugin(s) could not be updated or opened.',
        'notice.repairDone': 'Updated {updated} plugin(s) and opened {opened}.',
        'notice.repairRestart': '{count} of them will take effect after DSH restarts.',
        'notice.repairNothing': 'No compatible updates were available.',
        'report.filterLabel': 'Filter pre-upgrade check report',
        'report.filter.all': 'All',
        'report.filter.conflict': 'Conflicts',
        'report.filter.pending': 'Pending restore',
        'report.filter.closed': 'Disabled',
        'report.filter.empty': 'No plugins match this filter.',
        'report.keptNote': '{count} running third-party plugin(s) are kept by policy or trust, including {trusted} on the trust list. They were not stopped before the upgrade; confirm the related risks yourself.',
        'settings.eyebrow': 'Pre-upgrade stop rules',
        'settings.title': 'Stop policy and trust list',
        'settings.subtitle': 'Choose which local third-party plugins “Stop only” and “Stop and upgrade” disable automatically. Upgrade Guard itself always stays running.',
        'settings.close': 'Close stop policy',
        'settings.policyTitle': 'Automatic stop policy',
        'settings.policy.strict.title': 'All third-party plugins (strict)',
        'settings.policy.strict.desc': 'Default. Disable every running or enabled third-party plugin before the upgrade, then restore only declared-compatible items afterwards.',
        'settings.policy.conflicts.title': 'Conflicts and failures only',
        'settings.policy.conflicts.desc': 'Stop only plugins whose current or target declaration conflicts, cannot be confirmed, could not be read, or has failed rows. Declared-compatible and undeclared plugins keep running.',
        'settings.policy.conflicts-and-undeclared.title': 'Only explicitly compatible stay running',
        'settings.policy.conflicts-and-undeclared.desc': 'Stop conflicts, runtime failures, and plugins with no declared DSH version restriction. Keep only plugins that explicitly declare compatibility with both the current and target version.',
        'settings.trustTitle': 'Trust list (overrides the policy)',
        'settings.trustDesc': 'Checked local third-party plugins are never disabled by automatic stops. You can still choose “Stop anyway” on a report row.',
        'settings.trustEmpty': 'There are no local third-party plugins to add to the trust list.',
        'settings.trustRisk': 'Conflict or unconfirmed',
        'settings.warn': 'Plugins kept by policy or trust continue running. If their declaration conflicts or cannot be confirmed, Upgrade Guard does not isolate that upgrade risk.',
        'settings.note': 'Saving rechecks immediately. The trust list only affects stopping before the upgrade; it does not bypass the plugin manager’s load restrictions for incompatible plugins.',
        'settings.save': 'Save and recheck',
        'settings.saving': 'Saving the stop policy and rechecking…',
        'repair.eyebrow': 'Post-upgrade repair',
        'repair.title': 'Update and restore disabled plugins',
        'repair.subtitle': 'Check the plugin registry for newer versions of disabled local third-party plugins. Only versions newer than the installed one, declared compatible with the running DSH, and not deprecated are offered; successfully updated plugins are then opened.',
        'repair.close': 'Close repair',
        'repair.checking': 'Checking available versions…',
        'repair.checkingDetail': 'Checking plugin versions contacts the plugin registry and may take a few seconds.',
        'repair.checkBusy': 'Checking available versions for disabled plugins…',
        'repair.recheck': 'Recheck updates',
        'repair.workingRepair': 'Updating and opening plugins…',
        'repair.workingOne': 'Working on {name}…',
        'repair.updateAll': 'Update all available ({count})',
        'repair.updateOne': 'Update to v{version} and open',
        'repair.updateOneNoVersion': 'Update and open',
        'repair.summary': '{closed} disabled local third-party plugin(s); {available} compatible update(s) found.',
        'repair.note': 'The DSH plugin manager performs updates and opens plugins. Refused, deprecated, or declared-incompatible versions are never candidates; failed items stay disabled and show the reason.',
        'repair.empty': 'No disabled local third-party plugins need repair.',
        'repair.status.updateAvailable': 'Update available: v{version}',
        'repair.status.upToDate': 'Already on the newest compatible version',
        'repair.status.blocked': 'Newer versions unavailable',
        'repair.status.unavailable': 'Update check unavailable',
        'repair.status.error': 'Update check failed',
        'repair.installed': 'Installed v{version}',
        'repair.latestBlocked': 'The newest version v{latest} is declared incompatible or deprecated and is not offered.',
        'repair.reasonUnavailable': 'The plugin registry offers no version information, or this plugin cannot be updated here.',
        'repair.reasonError': 'Check failed: {reason}',
        'badge.label': 'Upgrade Guard: {count} item(s) need attention',
        'notice.restoreRestored': 'Restored {count} plugin(s).',
        'notice.restoreRestart': '{count} of them take effect after a restart.',
        'notice.restoreSkipped': '{count} plugin(s) stay stopped because their declarations are incompatible or could not be verified.',
        'notice.restoreFailed': '{count} plugin(s) could not be restored.',
        'notice.restoreRemaining': '{count} plugin(s) still need attention.',
        'notice.restoreNothing': 'No stopped plugins need restoring.',
        'notice.openedPlugins': 'Opened {count} plugin(s).',
        'notice.openedRestart': '{count} of them take effect after DSH restarts.',
        'notice.openPartial': 'Opened {opened} plugin(s); {failed} could not be opened.',
        'notice.alreadyOpen': 'The selected plugin(s) are already open.',
        'notice.nothingClosed': 'No local third-party plugins are closed.',
        'notice.selfTargetWarning': 'Upgrade Guard itself does not declare support for the target version v{version}. The recovery entry may be unavailable after upgrading; check in Plugins that it loads again.',
        'closed.eyebrow': 'Local plugins',
        'closed.title': 'Disabled plugins',
        'closed.subtitle': '{count} local third-party plugin(s) are currently disabled. Open them one by one, or open all with one click.',
        'closed.close': 'Close window',
        'closed.note': 'Opening enables the plugin and attempts to load it right away; with HMR the plugin may start running immediately.',
        'closed.bulkRisk': '{risk} of these plugin(s) are currently declared incompatible or unconfirmed: “Open all” tries each one, so they may be refused or fail to load. Failed items stay closed and show the reason.',
        'closed.workingStatus': 'Opening disabled plugins, please wait.',
        'closed.limitNote': 'Only locally installed third-party plugins are listed here. Manage shipped components on the Plugins page.',
        'closed.emptyTitle': 'No disabled local third-party plugins',
        'closed.emptyDetail': 'Nothing to open here right now.',
        'closed.openOne': 'Open',
        'closed.openAnyway': 'Open anyway',
        'closed.itemRestorable': 'Stopped by Upgrade Guard; opening it here removes it from the recovery batch.',
        'closed.itemIncompatible': 'The current declaration is incompatible; you can still try, but the plugin manager may refuse it or it may fail to load.',
        'closed.itemError': 'The plugin manager currently reports an error; opening may fail.',
        'closed.itemUnknown': 'Current compatibility is unconfirmed; opening may fail to load.',
        'footer.reportPath': 'Latest report',
        'footer.methodology': 'How this is decided',
        'footer.method1': 'Compatibility uses engines.dsh from package.json; only when that field is absent does it check every @deepseek-ai/dsh and @deepseek-ai/dsh-* peerDependency.',
        'footer.method2': '“Compatible” means the declaration accepts the target DSH, not that the plugin is proven against every runtime API. The default strict policy therefore stops every third-party plugin before upgrading and restores only declared-compatible plugins afterwards; if you choose another policy or trust list, kept items are flagged as an upgrade risk.',
        'footer.method3': 'Stopping only changes selections in this profile. Nothing is uninstalled or deleted; installation and final confirmation stay with the official updater.',
        'footer.generated': 'Generated {time} · local report, no data uploaded',
      },
    }

    function interpolate(text, params) {
      if (!params) return text
      return String(text).replace(/\{(\w+)\}/g, (match, name) => (Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match))
    }

    function activeLanguage(ctx) {
      try {
        const service = ctx.locale
        const snapshot = typeof service.getLocale === 'function' ? service.getLocale() : typeof service.getSnapshot === 'function' ? service.getSnapshot() : null
        const active = snapshot && typeof snapshot.active === 'string' ? snapshot.active : snapshot && typeof snapshot.locale === 'string' ? snapshot.locale : ''
        if (active) return active.toLowerCase().startsWith('zh') ? 'zh' : 'en'
      } catch {
        // Fall through to the browser language.
      }
      try {
        const language = typeof navigator !== 'undefined' ? navigator.language : ''
        return String(language || '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
      } catch {
        return 'en'
      }
    }

    function makeTranslator(ctx, language) {
      let bound = null
      try {
        if (typeof ctx.locale.bind === 'function') bound = ctx.locale.bind(NS)
      } catch {
        bound = null
      }
      return (key, params) => {
        let text
        try {
          if (bound) text = bound(key, params)
        } catch {
          text = null
        }
        if (!text || text === key) text = DICTS[language][key] || DICTS.en[key] || key
        return interpolate(text, params)
      }
    }

    function ownErrorText(error, t) {
      if (error && typeof error.status === 'number' && (error.status === 401 || error.status === 403 || error.status === 503)) return t('error.auth')
      if (error && typeof error.message === 'string' && error.message) {
        if (error.name === 'TypeError') return t('error.network')
        return error.message
      }
      return t('error.network')
    }

    async function apiRequest(payload) {
      let response
      try {
        response = await fetch(API_PATH, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { accept: 'application/json', 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
      } catch (error) {
        const networkError = new Error(error && error.message ? error.message : 'network error')
        networkError.name = 'TypeError'
        throw networkError
      }
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || !data || data.ok !== true) {
        const requestError = new Error(data && typeof data.error === 'string' ? data.error : `HTTP ${response.status}`)
        requestError.status = response.status
        throw requestError
      }
      return data
    }

    function timeText(iso, language) {
      try {
        return new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-US', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(iso))
      } catch {
        return iso || '—'
      }
    }

    function phi(value) {
      return Math.max(0, Math.min(100, Math.round(Number(value) || 0)))
    }

    function joinClasses(...parts) {
      return parts.filter(Boolean).join(' ')
    }

    function getBridge() {
      try {
        const desktop = typeof window !== 'undefined' ? window.dshDesktop : null
        const updates = desktop && desktop.updates ? desktop.updates : null
        return updates && typeof updates.open === 'function' ? updates : null
      } catch {
        return null
      }
    }

    function officialTargetOf(official) {
      if (!official || typeof official.phase !== 'string' || !TARGET_PHASES.has(official.phase)) return null
      return typeof official.version === 'string' && official.version ? official.version : null
    }

    function monitorBridge() {
      try {
        const desktop = typeof window !== 'undefined' ? window.dshDesktop : null
        const updates = desktop && desktop.updates ? desktop.updates : null
        if (!updates || typeof updates.status !== 'function') return null
        return updates
      } catch {
        return null
      }
    }

    // Runs at plugin scope, not inside the panel: a lightweight preflight keeps the
    // sidebar count current even while another main panel is open.
    function startGuardMonitor(ctx) {
      const intervalMs = 60000
      let stopped = false
      let lastScanKey = null
      let unsubscribe = null
      let queue = Promise.resolve()

      const enqueue = (task) => {
        const next = queue.then(task, task)
        queue = next.then(() => undefined, () => undefined)
        return next
      }

      const refresh = () => enqueue(async () => {
        if (stopped) return
        const language = activeLanguage(ctx)
        const target = officialTargetOf(guardStore.official) || ''
        const key = `${target}|${language}`
        try {
          if (key !== lastScanKey) {
            // A target appeared or changed: run the same compatibility preflight
            // that opening the panel performs, then publish the shared report.
            const data = await apiRequest({
              action: 'scan',
              targetVersion: target || undefined,
              language,
              archive: false,
            })
            if (stopped || !data || !data.report) return
            guardStore.setReport(data.report)
            lastScanKey = key
            return
          }
          const data = await apiRequest({
            action: 'status',
            targetVersion: target || undefined,
            language,
          })
          if (stopped || !data || !data.report) return
          guardStore.setReport(data.report)
        } catch {
          // Background refresh is best-effort; the panel reports errors explicitly.
        }
      })

      const applyOfficial = (state) => {
        if (stopped || !state || typeof state !== 'object') return
        const previous = officialTargetOf(guardStore.official) || ''
        guardStore.setOfficial(state)
        if ((officialTargetOf(state) || '') !== previous) void refresh()
      }

      const poll = async () => {
        if (stopped) return
        const bridge = monitorBridge()
        if (bridge) {
          try {
            applyOfficial(await bridge.status())
          } catch {
            // Keep polling: the desktop preload may still be initializing.
          }
        }
        if (!stopped) void refresh()
      }

      const bridge = monitorBridge()
      if (bridge && typeof bridge.subscribe === 'function') {
        try {
          unsubscribe = bridge.subscribe(applyOfficial)
        } catch {
          unsubscribe = null
        }
      }
      void poll()
      const timer = setInterval(() => void poll(), intervalMs)
      return {
        stop() {
          stopped = true
          clearInterval(timer)
          if (typeof unsubscribe === 'function') {
            try {
              unsubscribe()
            } catch {
              unsubscribe = null
            }
          }
        },
      }
    }

    function officialTone(official) {
      if (!official || typeof official.phase !== 'string') return 'idle'
      if (official.phase === 'error') return 'error'
      if (official.phase === 'idle') return 'idle'
      if (official.phase === 'available' || official.phase === 'ready') return 'success'
      return 'busy'
    }

    function officialLabel(official, t) {
      if (!official || typeof official.phase !== 'string') return t('official.phase.unknown')
      const phase = official.phase
      const version = typeof official.version === 'string' && official.version ? official.version : '—'
      if (phase === 'downloading') return t('official.phase.downloading', { version, percent: phi(official.percent) })
      if (phase === 'verifying' || phase === 'ready' || phase === 'installing' || phase === 'available') {
        return t(`official.phase.${phase}`, { version })
      }
      if (phase === 'checking' || phase === 'error' || phase === 'idle') return t(`official.phase.${phase}`)
      return t('official.phase.unknown')
    }

    function closedPluginsOf(report) {
      if (!report || !Array.isArray(report.plugins)) return []
      return report.plugins.filter(
        (plugin) => plugin.kind === 'third-party' && plugin.plan === 'already-stopped' && !plugin.running,
      )
    }

    function hasDeclaredConflictClient(plugin) {
      if (!plugin || !plugin.compatibility) return false
      const current = plugin.compatibility.current || {}
      const target = plugin.compatibility.target || {}
      const failedRows = plugin.runtime && Array.isArray(plugin.runtime.failedRows) ? plugin.runtime.failedRows : []
      return (
        current.state === 'incompatible' ||
        current.state === 'error' ||
        current.state === 'unknown' ||
        target.state === 'incompatible' ||
        target.state === 'error' ||
        target.state === 'unknown' ||
        failedRows.length > 0
      )
    }

    function matchesReportFilter(plugin, filter) {
      if (filter === 'conflict') return hasDeclaredConflictClient(plugin)
      if (filter === 'pending') return !!(plugin.recovery && plugin.recovery.pending)
      if (filter === 'closed') {
        return plugin.kind === 'third-party' && plugin.plan === 'already-stopped' && !plugin.running
      }
      return true
    }

    function stateTone(state) {
      if (state === 'compatible') return 'success'
      if (state === 'incompatible' || state === 'error') return 'error'
      if (state === 'not-checked') return 'neutral'
      return 'warn'
    }

    function stateLabel(state, t) {
      if (state === 'compatible') return t('plugin.state.compatible')
      if (state === 'incompatible') return t('plugin.state.incompatible')
      if (state === 'error') return t('plugin.state.error')
      if (state === 'not-checked') return t('plugin.state.notChecked')
      return t('plugin.state.unknown')
    }

    function planLabel(plan, t) {
      if (plan === 'will-stop') return t('plugin.plan.willStop')
      if (plan === 'already-stopped') return t('plugin.plan.alreadyStopped')
      if (plan === 'keep-trusted') return t('plugin.plan.keepTrusted')
      if (plan === 'keep-policy') return t('plugin.plan.keepPolicy')
      if (plan === 'restart-pending') return t('plugin.plan.restartPending')
      return t('plugin.plan.keepSelf')
    }

    function pluginTone(plugin) {
      if (plugin.lastAction && (plugin.lastAction.kind === 'stop' || plugin.lastAction.kind === 'repair') && plugin.lastAction.status === 'failed') return 'error'
      if (plugin.compatibility.current.state === 'incompatible' || plugin.compatibility.current.state === 'error') return 'error'
      if (plugin.runtime.failedRows.length > 0) return 'error'
      if (plugin.plan === 'keep-trusted') return 'warn'
      if (plugin.compatibility.target.state === 'incompatible') return 'warn'
      if (plugin.kind === 'self') return 'brand'
      if (plugin.recovery && plugin.recovery.lastError) return 'warn'
      if (plugin.plan === 'already-stopped') return 'neutral'
      if (plugin.plan === 'keep-policy') return 'brand'
      return 'warn'
    }

    function ShieldGlyph(props) {
      const size = typeof props.size === 'number' ? props.size : 20
      const active = props.active === true
      return h(
        'svg',
        {
          xmlns: 'http://www.w3.org/2000/svg',
          viewBox: '0 0 20 20',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: active ? 1.8 : 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        h('path', { d: 'M10 2.4 16.2 4.7v4.1c0 3.8-2.4 6.7-6.2 8.7-3.8-2-6.2-4.9-6.2-8.7V4.7L10 2.4Z', fill: 'currentColor', fillOpacity: active ? 0.12 : 0.04 }),
        h('path', { d: 'M10 13V7.2' }),
        h('path', { d: 'm7.5 9.5 2.5-2.5 2.5 2.5' }),
      )
    }

    function SmallIcon(props) {
      const name = props && props.name
      const size = props && typeof props.size === 'number' ? props.size : 16
      const common = {
        xmlns: 'http://www.w3.org/2000/svg',
        viewBox: '0 0 20 20',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }
      if (name === 'refresh') {
        return h('svg', common, h('path', { d: 'M16 10a6 6 0 0 1-10.3 4.2' }), h('path', { d: 'M4 10a6 6 0 0 1 10.3-4.2' }), h('path', { d: 'M14.5 2.8v3h-3' }), h('path', { d: 'M5.5 17.2v-3h3' }))
      }
      if (name === 'copy') {
        return h('svg', common, h('rect', { x: 7.5, y: 7.5, width: 9, height: 9, rx: 1.8 }), h('path', { d: 'M12.5 7.5V5.8c0-1-.8-1.8-1.8-1.8H5.8c-1 0-1.8.8-1.8 1.8v4.9c0 1 .8 1.8 1.8 1.8h1.7' }))
      }
      if (name === 'arrowUp') {
        return h('svg', common, h('path', { d: 'M10 16V4.5' }), h('path', { d: 'm5.8 8.7 4.2-4.2 4.2 4.2' }))
      }
      if (name === 'arrowRight') {
        return h('svg', common, h('path', { d: 'M4 10h12' }), h('path', { d: 'm12 6 4 4-4 4' }))
      }
      if (name === 'checkCircle') {
        return h('svg', common, h('circle', { cx: 10, cy: 10, r: 7 }), h('path', { d: 'm6.8 10.1 2.1 2.1 4.3-4.5' }))
      }
      if (name === 'alert') {
        return h('svg', common, h('path', { d: 'M10 3.2 17.2 16H2.8L10 3.2Z' }), h('path', { d: 'M10 7.8v3.4' }), h('path', { d: 'M10 13.6h.01' }))
      }
      if (name === 'stop') {
        return h('svg', common, h('circle', { cx: 10, cy: 10, r: 7 }), h('path', { d: 'M7.2 7.2h5.6v5.6H7.2z' }))
      }
      if (name === 'restore') {
        return h('svg', common, h('path', { d: 'M4 10a6 6 0 1 0 1.8-4.3' }), h('path', { d: 'M4 3.8v3.3h3.3' }))
      }
      if (name === 'shield') {
        return h(ShieldGlyph, { size })
      }
      if (name === 'spark') {
        return h('svg', common, h('path', { d: 'M10 2.5 11.8 7l4.7 1.8-4.7 1.8L10 15l-1.8-4.4-4.7-1.8L8.2 7 10 2.5Z' }), h('path', { d: 'M15.4 13.6v2.6' }), h('path', { d: 'M14.1 14.9h2.6' }))
      }
      if (name === 'download') {
        return h('svg', common, h('path', { d: 'M10 3.2v9.2' }), h('path', { d: 'm6.2 8.8 3.8 3.8 3.8-3.8' }), h('path', { d: 'M4 16.5h12' }))
      }
      if (name === 'power') {
        return h('svg', common, h('path', { d: 'M10 2.8v6.4' }), h('path', { d: 'M5.3 5.9a6.3 6.3 0 1 0 9.4 0' }))
      }
      if (name === 'close') {
        return h('svg', common, h('path', { d: 'm5 5 10 10' }), h('path', { d: 'M15 5 5 15' }))
      }
      return h('svg', common, h('circle', { cx: 10, cy: 10, r: 7 }))
    }

    function Spinner(props) {
      const size = props && typeof props.size === 'number' ? props.size : 14
      return h('span', { className: 'dug-spinner', style: { width: size, height: size }, 'aria-hidden': 'true' })
    }

    function Chip(props) {
      return h(
        'span',
        { className: joinClasses('dug-chip', `dug-chip--${props.tone || 'neutral'}`), title: props.title },
        props.prefix ? h('span', { className: 'dug-chip__prefix' }, props.prefix) : null,
        props.children,
      )
    }

    function Notice(props) {
      const tone = props.tone || 'info'
      const details = Array.isArray(props.details)
        ? props.details.filter((detail) => typeof detail === 'string' && detail !== '')
        : []
      return h(
        'div',
        { className: joinClasses('dug-notice', `dug-notice--${tone}`), role: tone === 'error' ? 'alert' : 'status', 'aria-live': 'polite' },
        h('span', { className: 'dug-notice__icon', 'aria-hidden': 'true' }, h(SmallIcon, { name: tone === 'success' ? 'checkCircle' : tone === 'error' || tone === 'warn' ? 'alert' : 'spark', size: 16 })),
        h(
          'div',
          { className: 'dug-notice__body' },
          h('span', { className: 'dug-notice__text' }, props.children),
          details.length > 0
            ? h('ul', { className: 'dug-notice__list' }, details.map((detail, index) => h('li', { key: `detail-${index}` }, detail)))
            : null,
        ),
      )
    }

    function failureLine(failure, t) {
      return failure.range
        ? `${failure.key} ${t('plugin.requires')} ${failure.range}`
        : `${failure.key} ${t('plugin.invalidRange')}`
    }

    function DetailsBlock(props) {
      const { plugin, t } = props
      const lines = []
      const current = plugin.compatibility.current
      const target = plugin.compatibility.target
      if (current.failures && current.failures.length > 0) {
        lines.push(
          h('div', { className: 'dug-detail-line', key: 'current-failures' },
            h('strong', null, `${t('plugin.currentLabel')} · ${t('plugin.failures')}`),
            ' ',
            current.failures.map((failure, index) => h('span', { key: `cf-${index}` }, index > 0 ? '；' : '', h('code', null, failureLine(failure, t)))),
          ),
        )
      }
      if (current.diagnostic) {
        lines.push(h('div', { className: 'dug-detail-line', key: 'current-diagnostic' }, h('strong', null, t('plugin.currentLabel')), ' ', current.diagnostic))
      }
      if (current.code && current.state === 'error') {
        lines.push(h('div', { className: 'dug-detail-line', key: 'current-code' }, t('plugin.managerError', { code: current.code, diagnostic: current.diagnostic ? `：${current.diagnostic}` : '' })))
      }
      if (target.failures && target.failures.length > 0) {
        lines.push(
          h('div', { className: 'dug-detail-line', key: 'target-failures' },
            h('strong', null, `${t('plugin.targetLabel')} · ${t('plugin.failures')}`),
            ' ',
            target.failures.map((failure, index) => h('span', { key: `tf-${index}` }, index > 0 ? '；' : '', h('code', null, failureLine(failure, t)))),
          ),
        )
      }
      if (target.diagnostic && target.state !== 'not-checked') {
        lines.push(h('div', { className: 'dug-detail-line', key: 'target-diagnostic' }, h('strong', null, t('plugin.targetLabel')), ' ', target.diagnostic))
      }
      if (plugin.manifestError) {
        lines.push(h('div', { className: 'dug-detail-line', key: 'manifest' }, t('plugin.manifestMissing', { diagnostic: plugin.manifestError })))
      }
      if (plugin.runtime.failedRows.length > 0) {
        lines.push(
          h('div', { className: 'dug-detail-line', key: 'failed-rows' },
            h('strong', null, t('plugin.failedRows')),
            h('div', { className: 'dug-detail-rows' }, plugin.runtime.failedRows.map((row) =>
              h('div', { key: row.rowId }, t('plugin.failedRow', {
                rowId: row.rowId,
                phase: row.fiberPhase || '—',
                diagnostic: row.diagnostic ? ` · ${row.diagnostic}` : '',
              })),
            )),
          ),
        )
      }
      if (lines.length === 0) return null
      return h('div', { className: 'dug-details' }, lines)
    }

    function PluginRow(props) {
      const { plugin, t, busy, onStop } = props
      const tone = pluginTone(plugin)
      const current = plugin.compatibility.current
      const target = plugin.compatibility.target
      const isSelf = plugin.kind === 'self'
      const restartPending = plugin.restartPending || null
      const stopFailed = !!(plugin.lastAction && plugin.lastAction.kind === 'stop' && plugin.lastAction.status === 'failed')
      const repairFailed = !!(plugin.lastAction && plugin.lastAction.kind === 'repair' && plugin.lastAction.status === 'failed')
      const actionFailed = stopFailed || repairFailed
      const needsAttention = tone === 'error' || target.state === 'incompatible'
      const iconName = needsAttention ? 'alert' : isSelf ? 'shield' : plugin.plan === 'already-stopped' ? 'stop' : plugin.plan === 'will-stop' ? 'arrowUp' : 'checkCircle'
      const hints = []
      if (isSelf) hints.push(t('plugin.selfNote'))
      if (current.managerAccepted) hints.push(t('plugin.managerAcceptedNote'))
      if ((current.undeclared && current.state === 'compatible') || (target.undeclared && target.state === 'compatible')) hints.push(t('plugin.undeclaredNote'))
      if (plugin.recovery && plugin.recovery.pending) hints.push(t('plugin.recoveryNote', { fromVersion: plugin.recovery.fromVersion || '—' }))
      if (stopFailed) {
        hints.push(t('plugin.stopFailedNote', { reason: plugin.lastAction.reason || t('plugin.stopNotConfirmed') }))
      }
      if (repairFailed) {
        hints.push(t('plugin.repairFailedNote', { reason: plugin.lastAction.reason || t('plugin.stopNotConfirmed') }))
      }
      if (plugin.plan === 'keep-trusted') hints.push(t('plugin.trustedNote'))
      else if (plugin.plan === 'keep-policy' && hasDeclaredConflictClient(plugin)) hints.push(t('plugin.policyNote'))
      if (plugin.recovery && plugin.recovery.pending && plugin.recovery.lastError) {
        hints.push(t('plugin.restoreFailedNote', { reason: plugin.recovery.lastError }))
      }
      if (restartPending) {
        hints.push(t(restartPending.reason === 'restore' ? 'plugin.restartPendingRestoreNote' : 'plugin.restartPendingStopNote'))
      }
      const title = plugin.title || plugin.name
      const nameVisible = title !== plugin.name
      const source = plugin.source || ''
      const planChipLabel = repairFailed
        ? t('plugin.plan.repairFailed')
        : stopFailed
          ? t('plugin.plan.stopFailed')
        : plugin.plan === 'restart-pending'
          ? t('plugin.plan.savedEnabled')
          : plugin.plan === 'already-stopped'
            ? plugin.recovery
              ? t('plugin.plan.guardStopped')
              : t('plugin.plan.preExistingStopped')
            : planLabel(plugin.plan, t)
      const planChipTone = actionFailed
        ? 'error'
        : plugin.plan === 'restart-pending'
          ? 'brand'
            : plugin.plan === 'will-stop'
              ? 'warn'
              : plugin.plan === 'keep-self'
                ? 'brand'
                : plugin.plan === 'keep-trusted'
                  ? 'warn'
                  : plugin.plan === 'keep-policy'
                    ? (hasDeclaredConflictClient(plugin) ? 'warn' : 'brand')
                : plugin.recovery
                  ? 'brand'
                  : 'neutral'
      const canStopOne = !isSelf && ['will-stop', 'keep-trusted', 'keep-policy'].includes(plugin.plan) && typeof onStop === 'function'
      const stopOneBusy = busy === `stop-one:${plugin.name}`
      return h(
        'article',
        { className: 'dug-plugin' },
        h('div', { className: `dug-mark dug-mark--${tone}`, 'aria-hidden': 'true' }, h(SmallIcon, { name: iconName, size: 18 })),
        h(
          'div',
          { className: 'dug-plugin__main' },
          h(
            'div',
            { className: 'dug-plugin__title-row' },
            h('span', { className: 'dug-plugin__title' }, title),
            isSelf ? h('span', { className: 'dug-tag dug-tag--brand' }, t('plugin.selfBadge')) : null,
          ),
          h(
            'div',
            { className: 'dug-plugin__meta' },
            nameVisible ? h('span', { className: 'dug-plugin__name' }, plugin.name) : null,
            plugin.version ? h('span', null, `v${plugin.version}`) : null,
            source ? h('span', { className: 'dug-plugin__source', title: source }, t('plugin.sourceInline', { source })) : null,
          ),
          hints.map((hint, index) => h('p', { className: 'dug-plugin__hint', key: `hint-${index}` }, hint)),
          h(DetailsBlock, { plugin, t }),
        ),
        h(
          'div',
          { className: 'dug-plugin__chips' },
          h(Chip, { tone: planChipTone }, planChipLabel),
          restartPending ? h(Chip, { tone: 'warn' }, t('plugin.plan.restartPending')) : null,
          h(Chip, { prefix: t('plugin.current'), tone: stateTone(current.state) }, stateLabel(current.state, t)),
          h(Chip, { prefix: t('plugin.target'), tone: stateTone(target.state) }, stateLabel(target.state, t)),
          canStopOne
            ? h(
                'button',
                {
                  type: 'button',
                  className: joinClasses('dug-button dug-button--small', plugin.plan !== 'will-stop' ? 'dug-button--warn' : ''),
                  disabled: busy !== null,
                  onClick: () => onStop(plugin.name),
                  title: plugin.plan === 'will-stop' ? t('plugin.stopOne') : t('plugin.stopOneAnyway'),
                },
                stopOneBusy ? h(Spinner, { size: 12 }) : h(SmallIcon, { name: 'stop', size: 13 }),
                stopOneBusy ? t('plugin.workingStopOne') : (plugin.plan === 'will-stop' ? t('plugin.stopOne') : t('plugin.stopOneAnyway')),
              )
            : null,
        ),
      )
    }

    function ClosedPluginRow(props) {
      const { plugin, t, busy, onOpen } = props
      const title = plugin.title || plugin.name
      const current = plugin.compatibility.current
      const target = plugin.compatibility.target
      const isBusy = busy === `enable-one:${plugin.name}`
      const hints = []
      if (plugin.recovery && plugin.recovery.pending) hints.push(t('closed.itemRestorable'))
      if (current.state === 'incompatible') hints.push(t('closed.itemIncompatible'))
      else if (current.state === 'error') hints.push(t('closed.itemError'))
      else if (current.state === 'unknown') hints.push(t('closed.itemUnknown'))
      const actionLabel = current.state === 'compatible' ? t('closed.openOne') : t('closed.openAnyway')
      return h(
        'div',
        { className: 'dug-closed-row' },
        h(
          'div',
          { className: 'dug-closed-row__main' },
          h(
            'div',
            { className: 'dug-plugin__title-row' },
            h('span', { className: 'dug-plugin__title' }, title),
            plugin.recovery && plugin.recovery.pending
              ? h('span', { className: 'dug-tag dug-tag--brand' }, t('plugin.plan.guardStopped'))
              : null,
          ),
          h(
            'div',
            { className: 'dug-plugin__meta' },
            title !== plugin.name ? h('span', { className: 'dug-plugin__name' }, plugin.name) : null,
            plugin.version ? h('span', null, `v${plugin.version}`) : null,
            plugin.source
              ? h('span', { className: 'dug-plugin__source', title: plugin.source }, t('plugin.sourceInline', { source: plugin.source }))
              : null,
          ),
          hints.map((hint, index) => h('p', { className: 'dug-closed-row__hint', key: `closed-hint-${index}` }, hint)),
          h(
            'div',
            { className: 'dug-plugin__chips dug-closed-row__chips' },
            h(Chip, { prefix: t('plugin.current'), tone: stateTone(current.state) }, stateLabel(current.state, t)),
            h(Chip, { prefix: t('plugin.target'), tone: stateTone(target.state) }, stateLabel(target.state, t)),
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'dug-button',
            disabled: busy !== null,
            onClick: () => onOpen(plugin.name),
            title: actionLabel,
          },
          isBusy ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'power', size: 15 }),
          isBusy ? t('action.workingOpenPlugins') : actionLabel,
        ),
      )
    }

    function GuardDialog(props) {
      const { t, titleId, eyebrow, title, subtitle, onClose, busy, liveText } = props
      const dialogRef = React.useRef(null)
      const lastFocusRef = React.useRef(null)
      const wasBusyRef = React.useRef(false)
      const closeRef = React.useRef(onClose)
      const busyRef = React.useRef(busy === true)
      closeRef.current = onClose
      busyRef.current = busy === true

      React.useEffect(() => {
        lastFocusRef.current = document.activeElement
        const root = dialogRef.current
        const timer = setTimeout(() => {
          if (!root) return
          const target = root.querySelector('[data-autofocus]') || root.querySelector(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          )
          if (target && typeof target.focus === 'function') target.focus()
        }, 0)
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            if (busyRef.current) return
            event.preventDefault()
            event.stopPropagation()
            if (typeof closeRef.current === 'function') closeRef.current()
            return
          }
          if (event.key !== 'Tab' || !root) return
          const focusable = Array.from(root.querySelectorAll(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          )).filter((element) => element.getAttribute('aria-hidden') !== 'true')
          if (focusable.length === 0) {
            event.preventDefault()
            if (typeof root.focus === 'function') root.focus()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => {
          clearTimeout(timer)
          window.removeEventListener('keydown', onKeyDown, true)
          const previous = lastFocusRef.current
          if (previous && typeof previous.focus === 'function') {
            try {
              previous.focus()
            } catch {
              // The trigger may have been replaced by a panel navigation.
            }
          }
        }
      }, [])

      React.useEffect(() => {
        if (busy !== true) {
          if (!wasBusyRef.current) return
          wasBusyRef.current = false
          const root = dialogRef.current
          if (!root) return
          const active = document.activeElement
          if (active && active !== document.body && root.contains(active)) return
          const target = root.querySelector(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          )
          if (target && typeof target.focus === 'function') target.focus()
          return
        }
        wasBusyRef.current = true
      }, [busy])

      return h(
        'div',
        {
          className: 'dug-modal-backdrop',
          onClick: (event) => {
            if (event.target === event.currentTarget && !busy && typeof onClose === 'function') onClose()
          },
        },
        h(
          'section',
          {
            className: 'dug-modal dug-modal--wide',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': titleId,
            'aria-busy': busy === true,
            tabIndex: -1,
            ref: dialogRef,
          },
          h('div', { className: 'dug-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, busy === true ? (liveText || '') : ''),
          h(
            'header',
            { className: 'dug-modal__head' },
            h(
              'div',
              { className: 'dug-modal__headtext' },
              h('p', { className: 'dug-eyebrow' }, eyebrow),
              h('h2', { id: titleId, className: 'dug-modal__title' }, title),
              subtitle ? h('p', { className: 'dug-modal__sub' }, subtitle) : null,
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dug-modal__close',
                disabled: busy === true,
                onClick: onClose,
                'aria-label': props.closeLabel,
                title: props.closeLabel,
              },
              h(SmallIcon, { name: 'close', size: 17 }),
            ),
          ),
          props.children,
          props.footer ? h('footer', { className: 'dug-modal__foot' }, props.footer) : null,
        ),
      )
    }

    function LoadingCard(props) {
      return h(
        'section',
        { className: 'dug-card dug-loading', 'aria-busy': 'true' },
        h('div', { className: 'dug-loading__icon' }, h(Spinner, { size: 22 })),
        h('div', { className: 'dug-loading__body' },
          h('p', { className: 'dug-loading__title' }, props.t('loading.title')),
          h('p', { className: 'dug-loading__detail' }, props.t('loading.detail')),
          h('div', { className: 'dug-progress dug-progress--indeterminate', role: 'progressbar', 'aria-label': props.t('loading.title') }, h('div', { className: 'dug-progress__bar' })),
        ),
      )
    }

    function SummaryMetric(props) {
      return h(
        'div',
        { className: `dug-metric dug-metric--${props.tone || 'muted'}`, title: props.hint || undefined },
        h('span', { className: 'dug-metric__value' }, props.value),
        h('span', { className: 'dug-metric__label' }, props.label),
      )
    }

    function GuardBadge(props) {
      const { ctx, wide } = props
      const store = useGuardStore(ctx)
      const raw = store.report && store.report.summary ? Number(store.report.summary.attentionCount) : 0
      const count = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0
      if (count <= 0) return null
      const language = activeLanguage(ctx)
      const label = language === 'zh'
        ? `${count} 项插件需要关注`
        : `${count} plugin${count === 1 ? '' : 's'} need${count === 1 ? 's' : ''} attention`
      if (wide === false) {
        return h(
          React.Fragment,
          null,
          h('span', { className: 'dug-badge dug-badge--rail', 'aria-hidden': 'true' }),
          h('span', { className: 'dug-sr' }, label),
        )
      }
      return h(
        React.Fragment,
        null,
        h('span', { className: 'dug-badge', 'aria-hidden': 'true' }, count > 99 ? '99+' : String(count)),
        h('span', { className: 'dug-sr' }, label),
      )
    }

    function GuardPage(props) {
      const { ctx } = props
      const [report, setReport] = React.useState(() => guardStore.report)
      const [busy, setBusy] = React.useState(null)
      const [notice, setNotice] = React.useState(null)
      const [fatalError, setFatalError] = React.useState(null)
      const [official, setOfficial] = React.useState(null)
      const [officialReady, setOfficialReady] = React.useState(false)
      const [officialError, setOfficialError] = React.useState(null)
      const [officialOpenBusy, setOfficialOpenBusy] = React.useState(false)
      const [closedOpen, setClosedOpen] = React.useState(false)
      const [closedNotice, setClosedNotice] = React.useState(null)
      const [settingsOpen, setSettingsOpen] = React.useState(false)
      const [settingsDraft, setSettingsDraft] = React.useState({ stopPolicy: 'strict', trustedBundles: [] })
      const [settingsNotice, setSettingsNotice] = React.useState(null)
      const [repairOpen, setRepairOpen] = React.useState(false)
      const [updateChecks, setUpdateChecks] = React.useState(null)
      const [repairNotice, setRepairNotice] = React.useState(null)
      const [filter, setFilter] = React.useState('all')
      const [, bumpLocale] = React.useReducer((value) => value + 1, 0)
      const reportRef = React.useRef(null)
      const mountedRef = React.useRef(true)
      const lastScanKey = React.useRef(null)
      const busyRef = React.useRef(null)
      const closedDialogRef = React.useRef(null)
      const lastFocusRef = React.useRef(null)
      const wasBusyRef = React.useRef(false)
      reportRef.current = report
      busyRef.current = busy

      React.useEffect(() => {
        mountedRef.current = true
        return () => {
          mountedRef.current = false
        }
      }, [])

      React.useEffect(() => guardStore.subscribe(() => {
        if (!mountedRef.current) return
        const next = guardStore.report
        if (!next) return
        setReport((previous) => {
          if (
            previous &&
            typeof previous.generatedAt === 'string' &&
            typeof next.generatedAt === 'string' &&
            next.generatedAt < previous.generatedAt
          ) return previous
          return next
        })
      }), [])

      React.useEffect(() => {
        if (!closedOpen) return undefined
        lastFocusRef.current = document.activeElement
        const timer = setTimeout(() => {
          const root = closedDialogRef.current
          if (!root) return
          const first = root.querySelector(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          )
          if (first && typeof first.focus === 'function') first.focus()
          else root.focus()
        }, 0)
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            if (busyRef.current === null) {
              event.preventDefault()
              setClosedOpen(false)
            }
            return
          }
          if (event.key !== 'Tab') return
          const root = closedDialogRef.current
          if (!root) return
          const focusable = Array.from(
            root.querySelectorAll(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
          ).filter((element) => typeof element.getClientRects !== 'function' || element.getClientRects().length > 0)
          if (focusable.length === 0) {
            event.preventDefault()
            root.focus()
            return
          }
          const first = focusable[0]
          const last = focusable[focusable.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !root.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => {
          clearTimeout(timer)
          window.removeEventListener('keydown', onKeyDown, true)
          const previous = lastFocusRef.current
          if (previous && typeof previous.focus === 'function') {
            try {
              previous.focus()
            } catch {
              // The trigger may have been replaced by a panel navigation.
            }
          }
        }
      }, [closedOpen])

      React.useEffect(() => {
        if (!closedOpen) {
          wasBusyRef.current = false
          return
        }
        if (busy !== null) {
          wasBusyRef.current = true
          return
        }
        if (!wasBusyRef.current) return
        wasBusyRef.current = false
        const root = closedDialogRef.current
        if (!root) return
        const active = document.activeElement
        if (active && active !== document.body && root.contains(active)) return
        const target = root.querySelector(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        )
        if (target && typeof target.focus === 'function') target.focus()
      }, [busy, closedOpen])

      React.useEffect(() => {
        let off = null
        try {
          off = ctx.locale.subscribe(() => bumpLocale())
        } catch {
          off = null
        }
        return () => {
          if (typeof off === 'function') off()
        }
      }, [ctx])

      const language = activeLanguage(ctx)
      const t = makeTranslator(ctx, language)
      const bridge = getBridge()
      const canUpgrade = bridge !== null
      const officialTarget = officialTargetOf(official)
      const targetKey = officialTarget || ''

      const refreshOfficial = () => {
        const currentBridge = getBridge()
        if (!currentBridge || typeof currentBridge.status !== 'function') return
        Promise.resolve(currentBridge.status())
          .then((state) => {
            if (mountedRef.current && state && typeof state === 'object') {
              setOfficial(state)
              guardStore.setOfficial(state)
              setOfficialError(null)
            }
          })
          .catch((error) => {
            if (mountedRef.current) setOfficialError(ownErrorText(error, t))
          })
      }

      React.useEffect(() => {
        let cancelled = false
        const currentBridge = getBridge()
        if (!currentBridge) {
          setOfficialReady(true)
          return undefined
        }
        let unsubscribe = null
        const apply = (state) => {
          if (cancelled || !state || typeof state !== 'object') return
          setOfficial(state)
          guardStore.setOfficial(state)
          setOfficialError(null)
        }
        if (typeof currentBridge.subscribe === 'function') {
          try {
            unsubscribe = currentBridge.subscribe(apply)
          } catch {
            unsubscribe = null
          }
        }
        if (typeof currentBridge.status === 'function') {
          Promise.resolve(currentBridge.status())
            .then((state) => {
              if (cancelled) return
              apply(state)
              setOfficialReady(true)
            })
            .catch((error) => {
              if (cancelled) return
              setOfficialError(ownErrorText(error, t))
              setOfficialReady(true)
            })
        } else {
          setOfficialReady(true)
        }
        return () => {
          cancelled = true
          if (typeof unsubscribe === 'function') unsubscribe()
        }
        // The bridge is a process-level preload object; this effect is intentionally mount-only.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [])

      const beginBusy = (value) => {
        if (mountedRef.current) setBusy(value)
      }

      const applyReport = (next) => {
        if (!next) return
        guardStore.setReport(next)
        if (mountedRef.current) setReport(guardStore.report)
      }

      const runScan = async (options) => {
        const { targetVersion, archive = false, silent = false } = options || {}
        if (busy !== null) return
        const key = `${targetVersion || ''}|${language}`
        lastScanKey.current = key
        if (mountedRef.current) {
          setBusy('scan')
          if (!silent) setNotice(null)
        }
        try {
          const data = await apiRequest({
            action: 'scan',
            targetVersion: targetVersion || undefined,
            language,
            archive,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          setFatalError(null)
        } catch (error) {
          if (!mountedRef.current) return
          const message = ownErrorText(error, t)
          if (reportRef.current) setNotice({ tone: 'error', text: t('error.scan', { message }) })
          else setFatalError(t('error.scan', { message }))
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      React.useEffect(() => {
        if (!officialReady || busy !== null) return
        const key = `${targetKey}|${language}`
        if (lastScanKey.current === key) return
        void runScan({ targetVersion: officialTarget || undefined, silent: true })
        // runScan reads the current render's values; this effect intentionally fires on key/busy changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [officialReady, targetKey, language, busy])

      const openOfficialDialog = (options) => {
        const { successMessage = null, afterStop = false } = options || {}
        const currentBridge = getBridge()
        if (!currentBridge) {
          setNotice({ tone: 'warn', text: t('console.hintNoDesktop') })
          return
        }
        if (officialOpenBusy) return
        setOfficialOpenBusy(true)
        if (successMessage) setNotice({ tone: 'success', text: successMessage })
        else setNotice({ tone: 'info', text: t('notice.officialOpened') })
        try {
          const pending = currentBridge.open()
          Promise.resolve(pending)
            .then(() => {
              refreshOfficial()
              if (mountedRef.current) setNotice({ tone: 'info', text: t('notice.officialReturned') })
            })
            .catch((error) => {
              if (mountedRef.current) {
                setNotice({ tone: 'error', text: t(afterStop ? 'error.updaterAfterStop' : 'error.updater', { message: ownErrorText(error, t) }) })
              }
            })
            .finally(() => {
              if (mountedRef.current) setOfficialOpenBusy(false)
            })
        } catch (error) {
          if (mountedRef.current) {
            setOfficialOpenBusy(false)
            setNotice({ tone: 'error', text: t(afterStop ? 'error.updaterAfterStop' : 'error.updater', { message: ownErrorText(error, t) }) })
          }
        }
      }

      const handleCheckUpdates = () => {
        if (busy !== null) return
        openOfficialDialog({})
      }

      const stopFailureDetails = (action) => {
        const details = []
        const failed = Array.isArray(action && action.failed) ? action.failed : []
        for (const failure of failed) {
          if (!failure || typeof failure.name !== 'string') continue
          const reason = failure.reason ||
            (failure.error && [failure.error.code, failure.error.diagnostic].filter(Boolean).join(': ')) ||
            t('plugin.stopNotConfirmed')
          details.push(`${failure.name} — ${reason}`)
        }
        const known = new Set(failed.map((failure) => failure && failure.name))
        const unsafe = Array.isArray(action && action.unsafeRemaining) ? action.unsafeRemaining : []
        for (const name of unsafe) {
          if (typeof name === 'string' && !known.has(name)) details.push(`${name} — ${t('plugin.stopNotConfirmed')}`)
        }
        return details
      }

      const restoreIssueDetails = (action) => {
        const details = []
        for (const item of Array.isArray(action && action.skipped) ? action.skipped : []) {
          if (item && typeof item.name === 'string') details.push(`${item.name} — ${item.reason || ''}`)
        }
        for (const item of Array.isArray(action && action.failed) ? action.failed : []) {
          if (item && typeof item.name === 'string') details.push(`${item.name} — ${item.reason || ''}`)
        }
        return details
      }

      const handleStopOnly = async () => {
        if (busy !== null) return
        setBusy('stop')
        setNotice(null)
        try {
          const data = await apiRequest({
            action: 'stop',
            purpose: 'stop',
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          const action = data.action || {}
          const stopped = action.stopped ? action.stopped.length : 0
          const restart = action.restartPending ? action.restartPending.length : 0
          const failed = action.failed ? action.failed.length : 0
          if (failed > 0) {
            setNotice({
              tone: 'error',
              text: t('notice.stopPartial', { stopped: stopped + restart, failed }),
              details: stopFailureDetails(action),
            })
            return
          }
          if (stopped + restart === 0) {
            setNotice({ tone: 'info', text: t('notice.nothingToStop') })
            return
          }
          const pieces = [t('notice.stoppedOnly', { count: stopped + restart })]
          if (restart > 0) pieces.push(t('notice.stoppedRestart', { count: restart }))
          setNotice({ tone: 'success', text: pieces.join(' ') })
        } catch (error) {
          if (mountedRef.current) setNotice({ tone: 'error', text: ownErrorText(error, t) })
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const handleStopAndUpgrade = async () => {
        if (busy !== null) return
        const currentBridge = getBridge()
        if (!currentBridge) {
          setNotice({ tone: 'warn', text: t('console.hintNoDesktop') })
          return
        }
        setBusy('upgrade')
        setNotice(null)
        try {
          const data = await apiRequest({
            action: 'stop',
            purpose: 'upgrade',
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          const action = data.action || {}
          if (!action.upgradeReady) {
            setNotice({ tone: 'error', text: t('error.stopBlocked'), details: stopFailureDetails(action) })
            return
          }
          const stopped = action.stopped ? action.stopped.length : 0
          const restart = action.restartPending ? action.restartPending.length : 0
          const total = stopped + restart
          let message
          if (total === 0) {
            message = t('notice.nothingToStopOpening')
          } else {
            const pieces = [t('notice.stoppedOnly', { count: total })]
            if (restart > 0) pieces.push(t('notice.stoppedRestart', { count: restart }))
            pieces.push(t('notice.openingUpdater'))
            message = pieces.join(' ')
          }
          openOfficialDialog({ successMessage: message, afterStop: true })
        } catch (error) {
          if (mountedRef.current) setNotice({ tone: 'error', text: ownErrorText(error, t) })
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const handleRestore = async () => {
        if (busy !== null) return
        setBusy('restore')
        setNotice(null)
        try {
          const data = await apiRequest({
            action: 'restore',
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          const action = data.action || {}
          const restored = action.restored ? action.restored.length : 0
          const restart = action.restartPending ? action.restartPending.length : 0
          const skipped = action.skipped ? action.skipped.length : 0
          const failed = action.failed ? action.failed.length : 0
          const remaining = typeof action.remaining === 'number' ? action.remaining : 0
          const pieces = []
          if (restored > 0) pieces.push(t('notice.restoreRestored', { count: restored }))
          if (restart > 0) pieces.push(t('notice.restoreRestart', { count: restart }))
          if (skipped > 0) pieces.push(t('notice.restoreSkipped', { count: skipped }))
          if (failed > 0) pieces.push(t('notice.restoreFailed', { count: failed }))
          if (remaining > 0) pieces.push(t('notice.restoreRemaining', { count: remaining }))
          if (pieces.length === 0) pieces.push(t('notice.restoreNothing'))
          setNotice({
            tone: failed > 0 ? 'error' : skipped > 0 ? 'warn' : 'success',
            text: pieces.join(' '),
            details: restoreIssueDetails(action),
          })
        } catch (error) {
          if (mountedRef.current) setNotice({ tone: 'error', text: ownErrorText(error, t) })
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const openClosedDialog = () => {
        if (busy !== null) return
        setClosedNotice(null)
        setClosedOpen(true)
      }

      const closeClosedDialog = () => {
        if (busyRef.current !== null) return
        setClosedOpen(false)
      }

      const handleEnablePlugins = async (names) => {
        if (busy !== null) return
        const requested = Array.isArray(names) && names.length > 0 ? names : null
        const busyKey = requested && requested.length === 1 ? `enable-one:${requested[0]}` : 'enable-all'
        setBusy(busyKey)
        setNotice(null)
        setClosedNotice(null)
        try {
          const data = await apiRequest({
            action: 'enable',
            names: requested || undefined,
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          const action = data.action || {}
          const opened = Array.isArray(action.opened) ? action.opened : []
          const restart = Array.isArray(action.restartPending) ? action.restartPending : []
          const failed = Array.isArray(action.failed) ? action.failed : []
          const alreadyOpen = Array.isArray(action.alreadyOpen) ? action.alreadyOpen : []
          const total = opened.length + restart.length
          const details = failed
            .filter((failure) => failure && typeof failure.name === 'string')
            .map((failure) => `${failure.name} — ${failure.reason || t('plugin.stopNotConfirmed')}`)
          let text
          let tone
          if (failed.length > 0) {
            text = t('notice.openPartial', { opened: total, failed: failed.length })
            tone = 'error'
          } else if (total > 0) {
            text = t('notice.openedPlugins', { count: total })
            tone = 'success'
          } else if (alreadyOpen.length > 0) {
            text = t('notice.alreadyOpen')
            tone = 'info'
          } else {
            text = t('notice.nothingClosed')
            tone = 'info'
          }
          if (restart.length > 0 && total > 0) {
            text = `${text} ${t('notice.openedRestart', { count: restart.length })}`
          }
          const nextNotice = { tone, text, details }
          const remaining = closedPluginsOf(data.report).length
          setNotice(nextNotice)
          if (failed.length === 0 && remaining === 0) {
            setClosedOpen(false)
          } else {
            setClosedNotice(nextNotice)
          }
        } catch (error) {
          if (mountedRef.current) {
            const nextNotice = { tone: 'error', text: ownErrorText(error, t) }
            setNotice(nextNotice)
            setClosedNotice(nextNotice)
          }
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const handleStopOne = async (name) => {
        if (busy !== null || typeof name !== 'string' || name === '') return
        setBusy(`stop-one:${name}`)
        setNotice(null)
        try {
          const data = await apiRequest({
            action: 'stop',
            purpose: 'stop',
            only: [name],
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          const action = data.action || {}
          const stopped = Array.isArray(action.stopped) ? action.stopped : []
          const restart = Array.isArray(action.restartPending) ? action.restartPending : []
          const failed = Array.isArray(action.failed) ? action.failed : []
          if (failed.length > 0) {
            const failure = failed.find((item) => item && item.name === name) || failed[0]
            const reason = failure && failure.reason ? failure.reason : t('plugin.stopNotConfirmed')
            setNotice({
              tone: 'error',
              text: t('notice.stopOneFailed', { name, reason }),
              details: stopFailureDetails(action),
            })
            return
          }
          if (!stopped.includes(name) && !restart.includes(name)) {
            setNotice({ tone: 'info', text: t('notice.stopOneNothing', { name }) })
            return
          }
          const pieces = [t('notice.stoppedOne', { name })]
          if (restart.includes(name)) pieces.push(t('notice.stoppedOneRestart'))
          setNotice({ tone: 'success', text: pieces.join(' ') })
        } catch (error) {
          if (mountedRef.current) setNotice({ tone: 'error', text: ownErrorText(error, t) })
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const openSettingsDialog = () => {
        if (busy !== null) return
        const settings = report && report.settings ? report.settings : null
        setSettingsDraft({
          stopPolicy: settings && STOP_POLICY_OPTIONS.includes(settings.stopPolicy) ? settings.stopPolicy : 'strict',
          trustedBundles: settings && Array.isArray(settings.trustedBundles) ? [...settings.trustedBundles] : [],
        })
        setSettingsNotice(null)
        setSettingsOpen(true)
      }

      const closeSettingsDialog = () => {
        if (busyRef.current !== null) return
        setSettingsOpen(false)
      }

      const toggleTrustedDraft = (name) => {
        setSettingsDraft((previous) => {
          const has = previous.trustedBundles.includes(name)
          return {
            stopPolicy: previous.stopPolicy,
            trustedBundles: has
              ? previous.trustedBundles.filter((entry) => entry !== name)
              : [...previous.trustedBundles, name],
          }
        })
      }

      const handleSaveSettings = async () => {
        if (busy !== null) return
        setBusy('save-settings')
        setSettingsNotice(null)
        setNotice(null)
        try {
          const data = await apiRequest({
            action: 'settings',
            stopPolicy: settingsDraft.stopPolicy,
            trustedBundles: settingsDraft.trustedBundles,
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          if (data.settings) {
            setSettingsDraft({
              stopPolicy: data.settings.stopPolicy,
              trustedBundles: Array.isArray(data.settings.trustedBundles) ? [...data.settings.trustedBundles] : [],
            })
          }
          setSettingsOpen(false)
          setNotice({ tone: 'success', text: t('notice.settingsSaved') })
        } catch (error) {
          if (mountedRef.current) {
            const next = { tone: 'error', text: ownErrorText(error, t) }
            setSettingsNotice(next)
          }
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const fetchUpdateChecks = async () => {
        const data = await apiRequest({
          action: 'checkUpdates',
          targetVersion: officialTarget || undefined,
          language,
        })
        return {
          checks: Array.isArray(data.checks) ? data.checks : [],
          checkedAt: data.checkedAt || null,
          runtimeVersion: data.runtimeVersion || null,
        }
      }

      const performUpdateCheck = async () => {
        if (busy !== null) return
        setBusy('check-updates')
        setRepairNotice(null)
        try {
          const data = await fetchUpdateChecks()
          if (mountedRef.current) setUpdateChecks(data)
        } catch (error) {
          if (mountedRef.current) {
            setUpdateChecks(null)
            setRepairNotice({ tone: 'error', text: ownErrorText(error, t) })
          }
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const openRepairDialog = () => {
        if (busy !== null) return
        setRepairOpen(true)
        setUpdateChecks(null)
        setRepairNotice(null)
        void performUpdateCheck()
      }

      const closeRepairDialog = () => {
        if (busyRef.current !== null) return
        setRepairOpen(false)
      }

      const handleRepairPlugins = async (names) => {
        if (busy !== null) return
        const requested = Array.isArray(names) && names.length > 0 ? names : null
        const busyKey = requested && requested.length === 1 ? `repair-one:${requested[0]}` : 'repair-all'
        setBusy(busyKey)
        setNotice(null)
        setRepairNotice(null)
        try {
          const data = await apiRequest({
            action: 'repair',
            names: requested || undefined,
            targetVersion: officialTarget || undefined,
            language,
          })
          if (!mountedRef.current) return
          applyReport(data.report)
          const action = data.action || {}
          const updated = Array.isArray(action.updated) ? action.updated : []
          const opened = Array.isArray(action.opened) ? action.opened : []
          const restart = Array.isArray(action.restartPending) ? action.restartPending : []
          const failed = Array.isArray(action.failed) ? action.failed : []
          const details = failed
            .filter((failure) => failure && typeof failure.name === 'string')
            .map((failure) => `${failure.name} — ${failure.reason || t('plugin.stopNotConfirmed')}`)
          let next = { tone: 'info', text: t('notice.repairNothing'), details: [] }
          if (failed.length > 0) {
            next = {
              tone: 'error',
              text: updated.length > 0
                ? t('notice.repairPartial', { updated: updated.length, failed: failed.length })
                : t('notice.repairFailed', { failed: failed.length }),
              details,
            }
          } else if (updated.length > 0) {
            let text = t('notice.repairDone', {
              updated: updated.length,
              opened: opened.length + restart.length + (Array.isArray(action.alreadyOpen) ? action.alreadyOpen.length : 0),
            })
            if (restart.length > 0) text = `${text} ${t('notice.repairRestart', { count: restart.length })}`
            next = { tone: 'success', text, details: [] }
          }
          setNotice(next)
          setRepairNotice(next)
          try {
            const checks = await fetchUpdateChecks()
            if (mountedRef.current) setUpdateChecks(checks)
          } catch {
            // Keep the previous check list; the updated report and notice remain authoritative.
          }
        } catch (error) {
          if (mountedRef.current) {
            const next = { tone: 'error', text: ownErrorText(error, t) }
            setNotice(next)
            setRepairNotice(next)
          }
        } finally {
          if (mountedRef.current) setBusy(null)
        }
      }

      const handleCopy = async () => {
        if (!report || !report.markdown) return
        try {
          await navigator.clipboard.writeText(report.redactedMarkdown || report.markdown)
          if (mountedRef.current) setNotice({ tone: 'success', text: t('notice.copied') })
        } catch {
          if (mountedRef.current) setNotice({ tone: 'error', text: t('error.copy') })
        }
      }

      const selfPlugin = report ? report.plugins.find((plugin) => plugin.kind === 'self') : null
      const selfTargetIncompatible = !!(selfPlugin && selfPlugin.compatibility.target.state === 'incompatible')
      const phaseTone = officialTone(official)
      const phaseLabel = officialLabel(official, t)
      const phase = official && typeof official.phase === 'string' ? official.phase : 'unknown'
      const showProgress = canUpgrade && ACTIVE_PHASES.has(phase)
      const progressValue = phi(official && official.percent)
      const targetConflictValue = report && report.summary.targetChecked ? String(report.summary.targetIncompatibleThirdParty) : '—'
      const targetConflictTone = report && report.summary.targetChecked ? (report.summary.targetIncompatibleThirdParty > 0 ? 'error' : 'success') : 'muted'
      const primaryLabel = busy === 'upgrade'
        ? t('action.workingUpgrade')
        : report && report.summary.willStop > 0
          ? t('action.stopAndUpgrade')
          : t('action.openUpdater')
      const primaryDisabled = busy !== null || !report || !canUpgrade || officialOpenBusy
      const stopDisabled = busy !== null || !report || report.summary.willStop === 0 || officialOpenBusy
      const restoreDisabled = busy !== null || !report || report.summary.pendingRestore === 0 || officialOpenBusy
      const checkDisabled = busy !== null || !canUpgrade || officialOpenBusy
      const refreshDisabled = busy !== null
      const recovery = report ? report.recovery : null
      const postUpgradeRecovery = !!(
        report &&
        recovery &&
        report.summary.pendingRestore > 0 &&
        recovery.fromVersion &&
        recovery.fromVersion !== report.runtimeVersion
      )
      const closedPlugins = closedPluginsOf(report)
      const closedRiskyCount = closedPlugins.filter(
        (plugin) => plugin.compatibility.current.state !== 'compatible',
      ).length
      const selectedFilter = REPORT_FILTERS.includes(filter) ? filter : 'all'
      const filterCounts = {
        all: report ? report.plugins.length : 0,
        conflict: report ? report.plugins.filter((plugin) => matchesReportFilter(plugin, 'conflict')).length : 0,
        pending: report ? report.plugins.filter((plugin) => matchesReportFilter(plugin, 'pending')).length : 0,
        closed: closedPlugins.length,
      }
      const visiblePlugins = report ? report.plugins.filter((plugin) => matchesReportFilter(plugin, selectedFilter)) : []
      const settingsCandidates = report
        ? report.plugins.filter((plugin) => plugin.kind === 'third-party')
        : []
      const settingsBusy = busy === 'save-settings'
      const settingsLiveText = settingsBusy
        ? t('settings.saving')
        : settingsNotice ? settingsNotice.text : ''
      const checkUpdatesBusy = busy === 'check-updates'
      const repairBusy = checkUpdatesBusy ||
        busy === 'repair-all' ||
        (typeof busy === 'string' && busy.startsWith('repair-one:'))
      const repairLiveText = repairBusy
        ? (checkUpdatesBusy ? t('repair.checkBusy') : t('repair.workingRepair'))
        : repairNotice ? repairNotice.text : ''
      const updateChecksList = updateChecks && Array.isArray(updateChecks.checks) ? updateChecks.checks : []
      const updateCheckByName = new Map(updateChecksList.map((check) => [check.name, check]))
      const repairAvailableChecks = updateChecksList.filter((check) => check.status === 'update-available')
      const anyDialogOpen = closedOpen || settingsOpen || repairOpen
      const enableBusy = typeof busy === 'string' && (busy === 'enable-all' || busy.startsWith('enable-one:'))
      const closedLiveText = enableBusy ? t('closed.workingStatus') : closedNotice ? closedNotice.text : ''
      const checkLabel = officialOpenBusy
        ? t('action.workingOpen')
        : phase === 'available' || phase === 'ready'
          ? t('action.openUpdateDetails')
          : t('action.checkUpdates')
      const restoreLabel = t('action.restore', { count: report ? report.summary.pendingRestore : 0 })
      const stoppedByGuard = report && typeof report.summary.stoppedByGuard === 'number'
        ? report.summary.stoppedByGuard
        : report
          ? report.summary.pendingRestore
          : 0
      const stoppedBreakdown = !report
        ? ''
        : stoppedByGuard === 0
          ? t('metric.stoppedBreakdownNone', { count: report.summary.alreadyStopped })
          : t('metric.stoppedBreakdown', {
              guard: stoppedByGuard,
              pre: typeof report.summary.preExistingStopped === 'number' ? report.summary.preExistingStopped : 0,
            })
      const actionHints = []
      if (report) {
        if (postUpgradeRecovery) {
          actionHints.push(
            h('p', { className: 'dug-actions-hint dug-actions-hint--accent', key: 'post-upgrade-hint' },
              t('console.hintPostUpgrade', { from: recovery.fromVersion, to: report.runtimeVersion }),
            ),
          )
        } else {
          actionHints.push(
            h('p', { className: 'dug-actions-hint', key: 'primary-hint' }, canUpgrade ? t('console.hintOneClick') : t('console.hintNoDesktop')),
          )
          if (canUpgrade && !report.summary.targetChecked) {
            actionHints.push(
              h('p', { className: 'dug-actions-hint dug-actions-hint--accent', key: 'no-target-hint' }, t('console.hintNoTarget')),
            )
          }
        }
        if (report.summary.pendingRestore > 0) {
          actionHints.push(
            h('p', { className: 'dug-actions-hint dug-actions-hint--accent', key: 'pending-restore-hint' },
              t('console.hintPendingRestore', { count: report.summary.pendingRestore }),
            ),
          )
        }
        if ((report.summary.restartPending || 0) > 0) {
          actionHints.push(
            h('p', { className: 'dug-actions-hint dug-actions-hint--accent', key: 'restart-pending-hint' },
              t('console.hintRestartPending', { count: report.summary.restartPending }),
            ),
          )
        }
        if ((report.summary.keptByPolicy || 0) > 0) {
          actionHints.push(
            h('p', { className: 'dug-actions-hint dug-actions-hint--warn', key: 'kept-policy-hint' },
              t('report.keptNote', {
                count: report.summary.keptByPolicy,
                trusted: report.summary.trustedKept || 0,
              }),
            ),
          )
        }
      }
      const upgradeButton = (primary) =>
        h(
          'button',
          {
            type: 'button',
            className: joinClasses('dug-button', primary && 'dug-button--primary'),
            disabled: primaryDisabled,
            onClick: () => void handleStopAndUpgrade(),
            title: canUpgrade ? primaryLabel : t('console.hintNoDesktop'),
          },
          busy === 'upgrade' ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'arrowUp', size: 15 }),
          primaryLabel,
        )
      const stopOnlyButton = () =>
        h(
          'button',
          { type: 'button', className: 'dug-button', disabled: stopDisabled, onClick: () => void handleStopOnly() },
          busy === 'stop' ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'stop', size: 15 }),
          busy === 'stop' ? t('action.workingStop') : t('action.stopOnly'),
        )
      const restoreButton = (primary) =>
        h(
          'button',
          {
            type: 'button',
            className: joinClasses('dug-button', primary && 'dug-button--primary'),
            disabled: restoreDisabled,
            onClick: () => void handleRestore(),
          },
          busy === 'restore' ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'restore', size: 15 }),
          busy === 'restore' ? t('action.workingRestore') : restoreLabel,
        )

      return h(
        'div',
        { className: joinClasses('dug-page', anyDialogOpen && 'dug-page--modal'), 'aria-busy': busy !== null },
        h('style', null, CSS),
        h(
          'div',
          { className: 'dug-inner' },
          h(
            'header',
            { className: 'dug-header' },
            h(
              'div',
              { className: 'dug-brand' },
              h('div', { className: 'dug-emblem', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'shield', size: 27 })),
              h(
                'div',
                { className: 'dug-brand__text' },
                h('h1', { className: 'dug-title' }, t('app.title')),
                h('p', { className: 'dug-subtitle' }, t('app.subtitle')),
              ),
            ),
            h(
              'div',
              { className: 'dug-header-actions' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dug-button dug-button--quiet',
                  disabled: busy !== null || !report,
                  onClick: openSettingsDialog,
                  title: t('action.settings'),
                },
                h(SmallIcon, { name: 'shield', size: 15 }),
                t('action.settings'),
              ),
              report && closedPlugins.length > 0
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'dug-button',
                      disabled: busy !== null,
                      onClick: openRepairDialog,
                      title: t('action.repair', { count: closedPlugins.length }),
                    },
                    h(SmallIcon, { name: 'download', size: 15 }),
                    t('action.repair', { count: closedPlugins.length }),
                  )
                : null,
              report
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'dug-button',
                      disabled: busy !== null,
                      onClick: openClosedDialog,
                      title: t('action.closedPlugins', { count: closedPlugins.length }),
                    },
                    h(SmallIcon, { name: 'power', size: 15 }),
                    t('action.closedPlugins', { count: closedPlugins.length }),
                  )
                : null,
              h(
                'button',
                { type: 'button', className: 'dug-button', disabled: refreshDisabled, onClick: () => void runScan({ targetVersion: officialTarget || undefined }), title: t('action.refresh') },
                busy === 'scan' ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'refresh', size: 15 }),
                busy === 'scan' ? t('action.workingScan') : t('action.refresh'),
              ),
              h(
                'button',
                { type: 'button', className: 'dug-button dug-button--quiet', disabled: !report || !report.markdown, onClick: () => void handleCopy(), title: t('action.copyReport') },
                h(SmallIcon, { name: 'copy', size: 15 }),
                t('action.copyReport'),
              ),
            ),
          ),
          notice ? h(Notice, { tone: notice.tone, details: notice.details }, notice.text) : null,
          fatalError && !report
            ? h(
                'section',
                { className: 'dug-card dug-state-card', role: 'alert' },
                h('div', { className: 'dug-state-card__icon dug-state-card__icon--error', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'alert', size: 22 })),
                h('div', { className: 'dug-state-card__body' },
                  h('p', { className: 'dug-state-card__title' }, t('error.scan', { message: '' }).trim().replace(/：$|:$/, '')),
                  h('p', { className: 'dug-state-card__detail' }, fatalError),
                ),
                h(
                  'button',
                  { type: 'button', className: 'dug-button dug-button--primary', onClick: () => { setFatalError(null); lastScanKey.current = null; void runScan({ targetVersion: officialTarget || undefined }); } },
                  t('action.retry'),
                ),
              )
            : null,
          !report && !fatalError ? h(LoadingCard, { t }) : null,
          report
            ? h(
                React.Fragment,
                null,
                h(
                  'div',
                  { className: 'dug-grid' },
                  h(
                    'section',
                    { className: 'dug-card dug-console', 'aria-label': t('console.eyebrow') },
                    h('p', { className: 'dug-eyebrow' }, t('console.eyebrow')),
                    h(
                      'div',
                      { className: 'dug-version-lane' },
                      h('div', { className: 'dug-version-box' },
                        h('span', { className: 'dug-version-label' }, t('console.current')),
                        h('span', { className: 'dug-version-value' }, `v${report.runtimeVersion}`),
                      ),
                      h('span', { className: 'dug-version-arrow', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'arrowRight', size: 17 })),
                      report.targetVersion
                        ? h('div', { className: 'dug-version-box dug-version-box--target' },
                            h('span', { className: 'dug-version-label' }, t('console.target')),
                            h('span', { className: 'dug-version-value' }, `v${report.targetVersion}`),
                          )
                        : h('div', { className: 'dug-version-box dug-version-box--unknown' },
                            h('span', { className: 'dug-version-label' }, t('console.target')),
                            h('span', { className: 'dug-version-value' }, t('console.targetUnknown')),
                          ),
                    ),
                    h('p', { className: 'dug-verdict' }, report.verdict),
                    h(
                      'div',
                      { className: 'dug-metrics' },
                      h(SummaryMetric, { value: String(report.summary.willStop), label: t('metric.willStop'), tone: report.summary.willStop > 0 ? 'warn' : 'muted' }),
                      h(SummaryMetric, { value: String(report.summary.alreadyStopped), label: t('metric.alreadyStopped'), tone: 'muted' }),
                      h(SummaryMetric, { value: String(report.summary.currentIncompatible), label: t('metric.currentConflicts'), tone: report.summary.currentIncompatible > 0 ? 'error' : 'muted' }),
                      h(SummaryMetric, { value: targetConflictValue, label: t('metric.targetConflicts'), tone: targetConflictTone, hint: report.summary.targetChecked ? undefined : t('metric.targetPendingHint') }),
                      h(SummaryMetric, { value: String(report.summary.pendingRestore), label: t('metric.pendingRestore'), tone: report.summary.pendingRestore > 0 ? 'warn' : 'muted' }),
                    ),
                    h(
                      'div',
                      { className: 'dug-console-notes' },
                      report.summary.alreadyStopped > 0
                        ? h('p', { className: 'dug-console-note' }, stoppedBreakdown)
                        : null,
                      !report.summary.targetChecked
                        ? h('p', { className: 'dug-console-note' }, t('metric.targetPendingCaption'))
                        : null,
                      h('p', { className: 'dug-console-note dug-console-note--caveat' }, t('console.caveat')),
                    ),
                  ),
                  h(
                    'section',
                    { className: 'dug-card dug-update', 'data-tone': phaseTone, 'aria-label': t('official.eyebrow') },
                    h('p', { className: 'dug-eyebrow' }, t('official.eyebrow')),
                    canUpgrade
                      ? h(
                          React.Fragment,
                          null,
                          h(
                            'div',
                            { className: 'dug-update-state' },
                            h('span', { className: 'dug-phase-dot', 'aria-hidden': 'true' }),
                            h('div', null,
                              h('p', { className: 'dug-update-phase' }, phaseLabel),
                              phase === 'error' && official && official.failure
                                ? h('p', { className: 'dug-update-detail' }, t('official.failureCode', { failure: official.failure }))
                                : null,
                              officialError ? h('p', { className: 'dug-update-detail' }, officialError) : null,
                              phase === 'idle' ? h('p', { className: 'dug-update-detail' }, t('console.hintTarget')) : null,
                            ),
                          ),
                          showProgress
                            ? h(
                                'div',
                                { className: joinClasses('dug-progress', phase !== 'downloading' && 'dug-progress--indeterminate'), role: 'progressbar', 'aria-label': t('official.progress'), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': phase === 'downloading' ? progressValue : undefined },
                                h('div', { className: 'dug-progress__bar', style: phase === 'downloading' ? { width: `${progressValue}%` } : undefined }),
                              )
                            : null,
                        )
                      : h(
                          'div',
                          { className: 'dug-update-state' },
                          h('span', { className: 'dug-phase-dot', 'aria-hidden': 'true' }),
                          h('div', null,
                            h('p', { className: 'dug-update-phase' }, t('official.unavailableTitle')),
                            h('p', { className: 'dug-update-detail' }, t('official.unavailableDetail')),
                          ),
                        ),
                    h(
                      'div',
                      { className: 'dug-update-foot' },
                      h('p', { className: 'dug-update-note' }, canUpgrade ? t('official.note') : t('console.hintNoDesktop')),
                      h(
                        'button',
                        { type: 'button', className: 'dug-button', disabled: checkDisabled, onClick: handleCheckUpdates, title: canUpgrade ? checkLabel : t('official.unavailableTitle') },
                        officialOpenBusy ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'download', size: 15 }),
                        checkLabel,
                      ),
                    ),
                  ),
                ),
                selfTargetIncompatible
                  ? h(Notice, { tone: 'warn' }, t('notice.selfTargetWarning', { version: report.targetVersion || '—' }))
                  : null,
                h(
                  'section',
                  { className: 'dug-card dug-actions-card', 'aria-label': t('console.eyebrow') },
                  h(
                    'div',
                    { className: 'dug-actions-main' },
                    postUpgradeRecovery ? restoreButton(true) : upgradeButton(true),
                    postUpgradeRecovery ? upgradeButton(false) : stopOnlyButton(),
                    postUpgradeRecovery && report.summary.willStop > 0 ? stopOnlyButton() : null,
                    !postUpgradeRecovery && report.summary.pendingRestore > 0 ? restoreButton(false) : null,
                  ),
                  ...actionHints,
                ),
                h(
                  'section',
                  { className: 'dug-card dug-report', 'aria-label': t('plugins.title') },
                  h(
                    'div',
                    { className: 'dug-report-head' },
                    h('div', null,
                      h('p', { className: 'dug-eyebrow' }, t('plugins.eyebrow')),
                      h('h2', { className: 'dug-report-title' }, t('plugins.title')),
                      h('p', { className: 'dug-report-sub' }, t('plugins.subtitle', {
                        total: report.summary.totalLocal,
                        third: report.summary.thirdParty,
                        shipped: report.shippedCount,
                      })),
                    ),
                    h('span', { className: 'dug-report-meta' }, t('plugins.updatedAt', { time: timeText(report.generatedAt, language) })),
                  ),
                  h(
                    'div',
                    { className: 'dug-report-tools' },
                    h(
                      'div',
                      { className: 'dug-report-policy' },
                      h(SmallIcon, { name: 'shield', size: 14 }),
                      h('span', null, `${t('settings.policyTitle')} · ${t(`settings.policy.${report.settings && STOP_POLICY_OPTIONS.includes(report.settings.stopPolicy) ? report.settings.stopPolicy : 'strict'}.title`)}`),
                    ),
                    h(
                      'div',
                      { className: 'dug-report-filters', role: 'group', 'aria-label': t('report.filterLabel') },
                      REPORT_FILTERS.map((key) =>
                        h(
                          'button',
                          {
                            key,
                            type: 'button',
                            className: joinClasses('dug-filter', selectedFilter === key && 'dug-filter--active'),
                            'aria-pressed': selectedFilter === key,
                            onClick: () => setFilter(key),
                          },
                          `${t(`report.filter.${key}`)} ${filterCounts[key] || 0}`,
                        ),
                      ),
                    ),
                  ),
                  report.plugins.length > 0
                    ? visiblePlugins.length > 0
                      ? h(
                          'div',
                          { className: 'dug-plugin-list' },
                          visiblePlugins.map((plugin) =>
                            h(PluginRow, {
                              plugin,
                              t,
                              busy,
                              onStop: (name) => void handleStopOne(name),
                              key: plugin.name,
                            }),
                          ),
                        )
                      : h(
                          'div',
                          { className: 'dug-empty' },
                          h('div', { className: 'dug-state-card__icon', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'shield', size: 22 })),
                          h('p', null, t('report.filter.empty')),
                        )
                    : h('div', { className: 'dug-empty' },
                        h('div', { className: 'dug-state-card__icon', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'shield', size: 22 })),
                        h('p', null, t('plugins.empty')),
                      ),
                ),
                h(
                  'footer',
                  { className: 'dug-footer' },
                  h(
                    'div',
                    { className: 'dug-report-path' },
                    h('span', { className: 'dug-report-path__label' }, t('footer.reportPath')),
                    h('code', { title: report.files.latestMarkdown }, report.files.latestMarkdown),
                  ),
                  h(
                    'details',
                    { className: 'dug-notes' },
                    h('summary', null, t('footer.methodology')),
                    h('ul', null,
                      h('li', null, t('footer.method1')),
                      h('li', null, t('footer.method2')),
                      h('li', null, t('footer.method3')),
                    ),
                  ),
                  h('p', { className: 'dug-footline' }, t('footer.generated', { time: timeText(report.generatedAt, language) })),
                ),
              )
            : null,
        ),
        settingsOpen && report
          ? h(
              GuardDialog,
              {
                t,
                titleId: 'dug-settings-title',
                eyebrow: t('settings.eyebrow'),
                title: t('settings.title'),
                subtitle: t('settings.subtitle'),
                closeLabel: t('settings.close'),
                onClose: closeSettingsDialog,
                busy: settingsBusy,
                liveText: settingsLiveText,
                footer: h(
                  React.Fragment,
                  null,
                  h('p', { className: 'dug-modal__foot-note' }, t('settings.note')),
                  h(
                    'div',
                    { className: 'dug-dialog-actions' },
                    h(
                      'button',
                      { type: 'button', className: 'dug-button', disabled: settingsBusy, onClick: closeSettingsDialog },
                      t('closed.close'),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dug-button dug-button--primary',
                        disabled: settingsBusy,
                        onClick: () => void handleSaveSettings(),
                      },
                      settingsBusy ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'checkCircle', size: 15 }),
                      settingsBusy ? t('settings.saving') : t('settings.save'),
                    ),
                  ),
                ),
              },
              h(
                'div',
                { className: 'dug-modal__body dug-settings-body' },
                settingsNotice
                  ? h('div', { className: 'dug-settings-notice' }, h(Notice, { tone: settingsNotice.tone }, settingsNotice.text))
                  : null,
                h(
                  'fieldset',
                  { className: 'dug-policy-set' },
                  h('legend', { className: 'dug-settings-label' }, t('settings.policyTitle')),
                  STOP_POLICY_OPTIONS.map((value) => {
                    const checked = settingsDraft.stopPolicy === value
                    return h(
                      'label',
                      { key: value, className: joinClasses('dug-policy-option', checked && 'dug-policy-option--selected') },
                      h('input', {
                        type: 'radio',
                        name: 'dug-stop-policy',
                        value,
                        checked,
                        disabled: settingsBusy,
                        'data-autofocus': checked ? 'true' : undefined,
                        onChange: () => setSettingsDraft((previous) => ({
                          stopPolicy: value,
                          trustedBundles: previous.trustedBundles,
                        })),
                      }),
                      h(
                        'span',
                        { className: 'dug-policy-option__copy' },
                        h('span', { className: 'dug-policy-option__title' }, t(`settings.policy.${value}.title`)),
                        h('span', { className: 'dug-policy-option__desc' }, t(`settings.policy.${value}.desc`)),
                      ),
                    )
                  }),
                ),
                h(
                  'fieldset',
                  { className: 'dug-trust-set' },
                  h('legend', { className: 'dug-settings-label' }, t('settings.trustTitle')),
                  h('p', { className: 'dug-settings-desc' }, t('settings.trustDesc')),
                  settingsCandidates.length === 0
                    ? h('p', { className: 'dug-settings-empty' }, t('settings.trustEmpty'))
                    : h(
                        'div',
                        { className: 'dug-trust-grid' },
                        settingsCandidates.map((plugin) => {
                          const checked = settingsDraft.trustedBundles.includes(plugin.name)
                          return h(
                            'label',
                            { key: plugin.name, className: joinClasses('dug-trust-option', checked && 'dug-trust-option--selected') },
                            h('input', {
                              type: 'checkbox',
                              checked,
                              disabled: settingsBusy,
                              onChange: () => toggleTrustedDraft(plugin.name),
                            }),
                            h(
                              'span',
                              { className: 'dug-trust-option__copy' },
                              h('span', { className: 'dug-trust-option__title' }, plugin.title || plugin.name),
                              h(
                                'span',
                                { className: 'dug-trust-option__meta' },
                                `${plugin.version ? `v${plugin.version} · ` : ''}${plugin.name}`,
                              ),
                              hasDeclaredConflictClient(plugin)
                                ? h('span', { className: 'dug-trust-option__risk' }, t('settings.trustRisk'))
                                : null,
                            ),
                          )
                        }),
                      ),
                ),
                h(
                  'div',
                  { className: 'dug-modal__risk' },
                  h(SmallIcon, { name: 'alert', size: 15 }),
                  h('span', null, t('settings.warn')),
                ),
              ),
            )
          : null,
        repairOpen && report
          ? h(
              GuardDialog,
              {
                t,
                titleId: 'dug-repair-title',
                eyebrow: t('repair.eyebrow'),
                title: t('repair.title'),
                subtitle: t('repair.subtitle'),
                closeLabel: t('repair.close'),
                onClose: closeRepairDialog,
                busy: repairBusy,
                liveText: repairLiveText,
                footer: h(
                  React.Fragment,
                  null,
                  h('p', { className: 'dug-modal__foot-note' }, t('repair.note')),
                  h(
                    'div',
                    { className: 'dug-dialog-actions' },
                    h(
                      'button',
                      { type: 'button', className: 'dug-button', disabled: repairBusy, onClick: closeRepairDialog },
                      t('closed.close'),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dug-button',
                        disabled: repairBusy || closedPlugins.length === 0,
                        onClick: () => void performUpdateCheck(),
                      },
                      checkUpdatesBusy ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'refresh', size: 15 }),
                      checkUpdatesBusy ? t('repair.checking') : t('repair.recheck'),
                    ),
                  ),
                ),
              },
              h(
                'div',
                { className: 'dug-modal__body dug-repair-body' },
                repairNotice
                  ? h('div', { className: 'dug-repair-notice' }, h(Notice, { tone: repairNotice.tone, details: repairNotice.details }, repairNotice.text))
                  : null,
                closedPlugins.length === 0
                  ? h(
                      'div',
                      { className: 'dug-modal__empty' },
                      h('div', { className: 'dug-state-card__icon', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'shield', size: 22 })),
                      h('p', { className: 'dug-modal__empty-title' }, t('repair.empty')),
                    )
                  : checkUpdatesBusy && !updateChecks
                    ? h(
                        'div',
                        { className: 'dug-modal__empty dug-repair-loading', 'aria-busy': 'true' },
                        h(Spinner, { size: 22 }),
                        h('p', { className: 'dug-modal__empty-title' }, t('repair.checking')),
                        h('p', { className: 'dug-modal__empty-detail' }, t('repair.checkingDetail')),
                      )
                    : h(
                        React.Fragment,
                        null,
                        updateChecks
                          ? h(
                              'div',
                              { className: 'dug-repair-bar' },
                              h(
                                'p',
                                { className: 'dug-repair-summary' },
                                t('repair.summary', {
                                  closed: closedPlugins.length,
                                  available: repairAvailableChecks.length,
                                }),
                              ),
                              repairAvailableChecks.length > 0
                                ? h(
                                    'button',
                                    {
                                      type: 'button',
                                      className: 'dug-button dug-button--primary',
                                      disabled: repairBusy,
                                      'data-autofocus': 'true',
                                      onClick: () => void handleRepairPlugins(null),
                                    },
                                    busy === 'repair-all' ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'download', size: 15 }),
                                    busy === 'repair-all'
                                      ? t('repair.workingRepair')
                                      : t('repair.updateAll', { count: repairAvailableChecks.length }),
                                  )
                                : null,
                            )
                          : null,
                        h(
                          'div',
                          { className: 'dug-repair-list' },
                          closedPlugins.map((plugin) => {
                            const check = updateCheckByName.get(plugin.name) || null
                            const checkStatus = check ? check.status : (checkUpdatesBusy ? 'loading' : 'none')
                            let statusLabel
                            if (checkStatus === 'update-available') {
                              statusLabel = t('repair.status.updateAvailable', {
                                version: (check && (check.candidateVersion || check.latestVersion)) || '—',
                              })
                            } else if (checkStatus === 'up-to-date') {
                              statusLabel = t('repair.status.upToDate')
                            } else if (checkStatus === 'blocked') {
                              statusLabel = t('repair.status.blocked')
                            } else if (checkStatus === 'error') {
                              statusLabel = t('repair.status.error')
                            } else if (checkStatus === 'loading') {
                              statusLabel = t('repair.checking')
                            } else {
                              statusLabel = t('repair.status.unavailable')
                            }
                            const statusTone = checkStatus === 'update-available'
                              ? 'success'
                              : checkStatus === 'error'
                                ? 'error'
                                : checkStatus === 'blocked' || checkStatus === 'unavailable'
                                  ? 'warn'
                                  : 'neutral'
                            let statusDetail = ''
                            if (check) {
                              if (checkStatus === 'blocked') {
                                statusDetail = check.reason ||
                                  (check.latestVersion
                                    ? t('repair.latestBlocked', { latest: check.latestVersion })
                                    : t('repair.reasonUnavailable'))
                              } else if (checkStatus === 'unavailable') {
                                statusDetail = check.reason || t('repair.reasonUnavailable')
                              } else if (checkStatus === 'error') {
                                statusDetail = check.reason || t('repair.reasonError', { reason: '—' })
                              } else if (checkStatus === 'update-available' && check.publishedAt) {
                                statusDetail = timeText(check.publishedAt, language)
                              }
                            } else if (!checkUpdatesBusy) {
                              statusDetail = t('repair.reasonUnavailable')
                            }
                            const oneBusy = busy === `repair-one:${plugin.name}`
                            const canRepairOne = checkStatus === 'update-available' && !repairBusy
                            const repairFailed = !!(plugin.lastAction && plugin.lastAction.kind === 'repair' && plugin.lastAction.status === 'failed')
                            const title = plugin.title || plugin.name
                            return h(
                              'article',
                              { className: 'dug-repair-row', key: plugin.name },
                              h(
                                'div',
                                { className: 'dug-repair-row__main' },
                                h(
                                  'div',
                                  { className: 'dug-repair-row__title-row' },
                                  h('span', { className: 'dug-repair-row__title' }, title),
                                  h(
                                    Chip,
                                    { prefix: t('plugin.current'), tone: stateTone(plugin.compatibility.current.state) },
                                    stateLabel(plugin.compatibility.current.state, t),
                                  ),
                                ),
                                h(
                                  'div',
                                  { className: 'dug-repair-row__meta' },
                                  title !== plugin.name ? h('span', { className: 'dug-plugin__name' }, plugin.name) : null,
                                  h('span', null, t('repair.installed', {
                                    version: check && check.installedVersion
                                      ? check.installedVersion
                                      : (plugin.version || '—'),
                                  })),
                                ),
                                h(
                                  'div',
                                  { className: 'dug-repair-row__status' },
                                  h(Chip, { tone: statusTone }, statusLabel),
                                  statusDetail ? h('span', { className: 'dug-repair-row__detail' }, statusDetail) : null,
                                ),
                                repairFailed
                                  ? h('p', { className: 'dug-repair-row__hint' }, t('plugin.repairFailedNote', {
                                      reason: plugin.lastAction.reason || t('plugin.stopNotConfirmed'),
                                    }))
                                  : null,
                              ),
                              h(
                                'div',
                                { className: 'dug-repair-row__action' },
                                canRepairOne || oneBusy
                                  ? h(
                                      'button',
                                      {
                                        type: 'button',
                                        className: 'dug-button dug-button--primary',
                                        disabled: repairBusy,
                                        onClick: () => void handleRepairPlugins([plugin.name]),
                                      },
                                      oneBusy ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'download', size: 15 }),
                                      oneBusy
                                        ? t('repair.workingOne', { name: title })
                                        : check && check.candidateVersion
                                          ? t('repair.updateOne', { version: check.candidateVersion })
                                          : t('repair.updateOneNoVersion'),
                                    )
                                  : null,
                              ),
                            )
                          }),
                        ),
                      ),
              ),
            )
          : null,
        closedOpen && report
          ? h(
              'div',
              {
                className: 'dug-modal-backdrop',
                onClick: (event) => {
                  if (event.target === event.currentTarget) closeClosedDialog()
                },
              },
              h(
                'section',
                {
                  className: 'dug-modal',
                  role: 'dialog',
                  'aria-modal': 'true',
                  'aria-labelledby': 'dug-closed-title',
                  'aria-busy': busy !== null,
                  tabIndex: -1,
                  ref: closedDialogRef,
                },
                h(
                  'div',
                  { className: 'dug-sr', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
                  closedLiveText,
                ),
                h(
                  'header',
                  { className: 'dug-modal__head' },
                  h(
                    'div',
                    { className: 'dug-modal__headtext' },
                    h('p', { className: 'dug-eyebrow' }, t('closed.eyebrow')),
                    h('h2', { id: 'dug-closed-title', className: 'dug-modal__title' }, t('closed.title')),
                    h('p', { className: 'dug-modal__sub' }, t('closed.subtitle', { count: closedPlugins.length })),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dug-modal__close',
                      disabled: busy !== null,
                      onClick: closeClosedDialog,
                      'aria-label': t('closed.close'),
                      title: t('closed.close'),
                    },
                    h(SmallIcon, { name: 'close', size: 17 }),
                  ),
                ),
                h(
                  'div',
                  { className: 'dug-modal__bar' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dug-button dug-button--primary',
                      disabled: busy !== null || closedPlugins.length === 0,
                      onClick: () => void handleEnablePlugins(null),
                    },
                    busy === 'enable-all' ? h(Spinner, { size: 14 }) : h(SmallIcon, { name: 'power', size: 15 }),
                    busy === 'enable-all'
                      ? t('action.workingOpenPlugins')
                      : closedRiskyCount > 0
                        ? t('action.openAllClosedRisk', { count: closedPlugins.length, risk: closedRiskyCount })
                        : t('action.openAllClosed', { count: closedPlugins.length }),
                  ),
                  h('p', { className: 'dug-modal__note' }, t('closed.note')),
                ),
                closedRiskyCount > 0 && closedPlugins.length > 0
                  ? h(
                      'div',
                      { className: 'dug-modal__risk' },
                      h(SmallIcon, { name: 'alert', size: 15 }),
                      h('span', null, t('closed.bulkRisk', { risk: closedRiskyCount })),
                    )
                  : null,
                closedNotice
                  ? h(
                      'div',
                      { className: 'dug-modal__notice' },
                      h(Notice, { tone: closedNotice.tone, details: closedNotice.details }, closedNotice.text),
                    )
                  : null,
                h(
                  'div',
                  { className: 'dug-modal__body' },
                  closedPlugins.length === 0
                    ? h(
                        'div',
                        { className: 'dug-modal__empty' },
                        h('div', { className: 'dug-state-card__icon', 'aria-hidden': 'true' }, h(SmallIcon, { name: 'shield', size: 22 })),
                        h('p', { className: 'dug-modal__empty-title' }, t('closed.emptyTitle')),
                        h('p', { className: 'dug-modal__empty-detail' }, t('closed.emptyDetail')),
                      )
                    : h(
                        'div',
                        { className: 'dug-closed-list' },
                        closedPlugins.map((plugin) =>
                          h(ClosedPluginRow, {
                            key: plugin.name,
                            plugin,
                            t,
                            busy,
                            onOpen: (name) => void handleEnablePlugins([name]),
                          }),
                        ),
                      ),
                ),
                h(
                  'footer',
                  { className: 'dug-modal__foot' },
                  h('p', { className: 'dug-modal__foot-note' }, t('closed.limitNote')),
                  h(
                    'button',
                    { type: 'button', className: 'dug-button', disabled: busy !== null, onClick: closeClosedDialog },
                    t('closed.close'),
                  ),
                ),
              ),
            )
          : null,
      )
    }

    const CSS = `
      .dug-page { height:100%; min-height:0; overflow-y:auto; background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); font-family:inherit; font-size:13px; line-height:1.5; -webkit-font-smoothing:antialiased; }
      .dug-page, .dug-page * { box-sizing:border-box; }
      .dug-page ::selection { background:color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, transparent); }
      .dug-inner { width:100%; max-width:1120px; margin:0 auto; padding:30px 32px 52px; display:flex; flex-direction:column; gap:16px; }
      .dug-header { display:flex; align-items:flex-start; justify-content:space-between; gap:18px; flex-wrap:wrap; padding-bottom:2px; }
      .dug-brand { display:flex; align-items:flex-start; gap:14px; min-width:0; flex:1 1 460px; }
      .dug-emblem { width:46px; height:46px; flex:none; display:grid; place-items:center; border-radius:14px; color:var(--dsw-alias-brand-primary); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-layer-1)); border:1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent); }
      .dug-brand__text { min-width:0; }
      .dug-title { margin:0; font-size:24px; font-weight:650; letter-spacing:-0.015em; line-height:1.28; }
      .dug-subtitle { margin:6px 0 0; color:var(--dsw-alias-label-secondary); font-size:13.5px; line-height:1.65; max-width:700px; }
      .dug-header-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; padding-top:1px; }
      .dug-button { display:inline-flex; align-items:center; justify-content:center; gap:7px; min-height:34px; padding:0 12px; border-radius:9px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); font:inherit; font-size:12.5px; font-weight:550; line-height:1.3; cursor:pointer; white-space:nowrap; transition:background-color .15s ease, border-color .15s ease, opacity .15s ease, transform .1s ease; }
      .dug-button:hover:not(:disabled) { background:color-mix(in srgb, var(--dsw-alias-label-primary) 7%, var(--dsw-alias-bg-layer-1)); border-color:var(--dsw-alias-border-l2); }
      .dug-button:active:not(:disabled) { transform:translateY(.5px); }
      .dug-button:focus-visible, .dug-notes summary:focus-visible { outline:2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 72%, transparent); outline-offset:2px; }
      .dug-button:disabled { opacity:.45; cursor:not-allowed; }
      .dug-button--primary { background:var(--dsw-alias-brand-primary); color:var(--dsw-alias-bg-base); border-color:transparent; font-weight:620; min-height:36px; padding:0 15px; }
      .dug-button--primary:hover:not(:disabled) { background:color-mix(in srgb, var(--dsw-alias-brand-primary) 87%, var(--dsw-alias-bg-base)); border-color:transparent; }
      .dug-button--quiet { background:transparent; border-color:transparent; color:var(--dsw-alias-label-secondary); }
      .dug-button--quiet:hover:not(:disabled) { background:color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); border-color:transparent; color:var(--dsw-alias-label-primary); }
      .dug-button--small { min-height:28px; padding:0 8px; border-radius:7px; gap:5px; font-size:11px; }
      .dug-button--warn { color:var(--dsw-alias-state-warn-primary); border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 32%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 7%, var(--dsw-alias-bg-layer-1)); }
      .dug-button--warn:hover:not(:disabled) { background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 13%, var(--dsw-alias-bg-layer-1)); border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 46%, var(--dsw-alias-border-l1)); }
      .dug-card { border:1px solid var(--dsw-alias-border-l1); border-radius:16px; background:var(--dsw-alias-bg-layer-1); }
      .dug-grid { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(264px,.8fr); gap:14px; align-items:stretch; }
      .dug-console { padding:21px 22px 22px; background:linear-gradient(142deg, color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-layer-1)) 0%, var(--dsw-alias-bg-layer-1) 54%); }
      .dug-eyebrow { margin:0 0 11px; font-size:10.5px; font-weight:650; letter-spacing:.1em; text-transform:uppercase; color:var(--dsw-alias-label-secondary); line-height:1.4; }
      .dug-version-lane { display:flex; align-items:center; gap:9px; flex-wrap:wrap; margin-bottom:15px; }
      .dug-version-box { display:flex; align-items:baseline; gap:8px; min-height:38px; padding:8px 12px; border-radius:10px; border:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-base) 50%, transparent); min-width:0; }
      .dug-version-label { font-size:10.5px; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
      .dug-version-value { font-size:14.5px; font-weight:650; line-height:1.3; letter-spacing:-0.005em; white-space:nowrap; font-variant-numeric:tabular-nums; }
      .dug-version-box--target { border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, transparent); }
      .dug-version-box--unknown { border-style:dashed; }
      .dug-version-box--unknown .dug-version-value { font-size:12px; font-weight:500; color:var(--dsw-alias-label-secondary); }
      .dug-version-arrow { display:inline-flex; align-items:center; color:var(--dsw-alias-label-secondary); flex:none; opacity:.75; }
      .dug-verdict { margin:0 0 17px; font-size:18.5px; font-weight:600; line-height:1.52; letter-spacing:-0.006em; text-wrap:balance; }
      .dug-metrics { display:grid; grid-template-columns:repeat(auto-fit, minmax(92px, 1fr)); gap:8px; }
      .dug-metric { display:flex; flex-direction:column; gap:4px; min-width:0; padding:10px 11px 11px; border-radius:11px; border:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-base) 42%, transparent); }
      .dug-metric__value { font-size:23px; font-weight:650; line-height:1.1; letter-spacing:-0.02em; font-variant-numeric:tabular-nums; }
      .dug-metric__label { font-size:11px; line-height:1.35; color:var(--dsw-alias-label-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .dug-metric--warn .dug-metric__value { color:var(--dsw-alias-state-warn-primary); }
      .dug-metric--error .dug-metric__value { color:var(--dsw-alias-state-error-primary); }
      .dug-metric--success .dug-metric__value { color:var(--dsw-alias-state-success-primary); }
      .dug-metric--muted .dug-metric__value { color:var(--dsw-alias-label-secondary); }
      .dug-console-notes { display:flex; flex-direction:column; gap:4px; margin-top:11px; }
      .dug-console-note { margin:0; font-size:11px; line-height:1.6; color:var(--dsw-alias-label-secondary); }
      .dug-console-note--caveat { color:var(--dsw-alias-label-primary); opacity:.82; }
      .dug-update { padding:21px 20px 18px; display:flex; flex-direction:column; gap:12px; min-width:0; }
      .dug-update .dug-eyebrow { margin-bottom:0; }
      .dug-update-state { display:flex; align-items:flex-start; gap:10px; min-width:0; }
      .dug-phase-dot { width:8px; height:8px; border-radius:999px; flex:none; margin-top:6px; background:var(--dsw-alias-state-idle-primary); box-shadow:0 0 0 4px color-mix(in srgb, var(--dsw-alias-state-idle-primary) 14%, transparent); }
      .dug-update[data-tone="success"] .dug-phase-dot { background:var(--dsw-alias-state-success-primary); box-shadow:0 0 0 4px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent); }
      .dug-update[data-tone="busy"] .dug-phase-dot { background:var(--dsw-alias-brand-primary); box-shadow:0 0 0 4px color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
      .dug-update[data-tone="error"] .dug-phase-dot { background:var(--dsw-alias-state-error-primary); box-shadow:0 0 0 4px color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent); }
      .dug-update-phase { margin:0; font-size:15.5px; font-weight:600; line-height:1.45; letter-spacing:-0.004em; overflow-wrap:anywhere; }
      .dug-update-detail { margin:5px 0 0; font-size:12px; line-height:1.6; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dug-progress { position:relative; height:6px; border-radius:999px; overflow:hidden; background:color-mix(in srgb, var(--dsw-alias-label-primary) 9%, transparent); }
      .dug-progress__bar { height:100%; border-radius:inherit; background:var(--dsw-alias-brand-primary); transition:width .25s ease; }
      .dug-progress--indeterminate .dug-progress__bar { width:36%; animation:dug-slide 1.2s ease-in-out infinite; }
      .dug-update-foot { display:flex; align-items:flex-end; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-top:auto; padding-top:2px; }
      .dug-update-note { margin:0; flex:1 1 150px; font-size:11px; line-height:1.58; color:var(--dsw-alias-label-secondary); }
      .dug-actions-card { padding:16px 18px; display:flex; flex-direction:column; gap:9px; }
      .dug-actions-main { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .dug-actions-hint { margin:0; font-size:11.5px; line-height:1.62; color:var(--dsw-alias-label-secondary); }
      .dug-actions-hint--accent { color:var(--dsw-alias-label-primary); }
      .dug-actions-hint--warn { color:var(--dsw-alias-state-warn-primary); }
      .dug-notice { display:flex; align-items:flex-start; gap:9px; padding:11px 13px; border-radius:12px; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-layer-1); font-size:12px; line-height:1.6; color:var(--dsw-alias-label-primary); overflow-wrap:anywhere; }
      .dug-notice__icon { flex:none; display:inline-flex; margin-top:1px; color:var(--dsw-alias-label-secondary); }
      .dug-notice__body { min-width:0; display:flex; flex-direction:column; gap:6px; }
      .dug-notice__text { display:block; }
      .dug-notice__list { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:3px; color:var(--dsw-alias-label-secondary); font-size:11.5px; line-height:1.55; }
      .dug-notice--success { border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 28%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 7%, var(--dsw-alias-bg-layer-1)); }
      .dug-notice--success .dug-notice__icon { color:var(--dsw-alias-state-success-primary); }
      .dug-notice--warn { border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 28%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 7%, var(--dsw-alias-bg-layer-1)); }
      .dug-notice--warn .dug-notice__icon { color:var(--dsw-alias-state-warn-primary); }
      .dug-notice--error { border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 28%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-layer-1)); }
      .dug-notice--error .dug-notice__icon { color:var(--dsw-alias-state-error-primary); }
      .dug-notice--info .dug-notice__icon { color:var(--dsw-alias-brand-primary); }
      .dug-report { padding:19px 20px 20px; display:flex; flex-direction:column; gap:13px; }
      .dug-report-head { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; flex-wrap:wrap; }
      .dug-report-head .dug-eyebrow { margin-bottom:8px; }
      .dug-report-title { margin:0; font-size:17px; font-weight:620; letter-spacing:-0.01em; line-height:1.4; }
      .dug-report-sub { margin:5px 0 0; max-width:660px; font-size:11.5px; line-height:1.62; color:var(--dsw-alias-label-secondary); }
      .dug-report-meta { padding-top:2px; font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary); white-space:nowrap; }
      .dug-report-tools { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; }
      .dug-report-policy { display:inline-flex; align-items:center; gap:6px; min-width:0; padding:5px 9px; border-radius:8px; border:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-base) 40%, transparent); font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
      .dug-report-policy > svg { flex:none; color:var(--dsw-alias-brand-primary); }
      .dug-report-policy > span { min-width:0; overflow-wrap:anywhere; }
      .dug-report-filters { display:flex; align-items:center; gap:4px; flex-wrap:wrap; padding:3px; border-radius:10px; border:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-base) 40%, transparent); }
      .dug-filter { min-height:27px; padding:0 9px; border:1px solid transparent; border-radius:7px; background:transparent; color:var(--dsw-alias-label-secondary); font:inherit; font-size:11px; font-weight:550; line-height:1.3; cursor:pointer; white-space:nowrap; }
      .dug-filter:hover { color:var(--dsw-alias-label-primary); background:color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); }
      .dug-filter:focus-visible { outline:2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 72%, transparent); outline-offset:1px; }
      .dug-filter--active, .dug-filter--active:hover { color:var(--dsw-alias-brand-primary); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-layer-1)); border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 20%, transparent); }
      .dug-plugin-list { display:flex; flex-direction:column; gap:8px; }
      .dug-plugin { display:grid; grid-template-columns:auto minmax(0,1fr) auto; align-items:start; gap:12px; padding:13px 14px; border:1px solid var(--dsw-alias-border-l1); border-radius:13px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 26%, var(--dsw-alias-bg-layer-1)); transition:border-color .15s ease, background-color .15s ease; }
      .dug-plugin:hover { border-color:var(--dsw-alias-border-l2); }
      .dug-mark { width:34px; height:34px; flex:none; display:grid; place-items:center; border-radius:10px; border:1px solid transparent; }
      .dug-mark--brand { color:var(--dsw-alias-brand-primary); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent); }
      .dug-mark--warn { color:var(--dsw-alias-state-warn-primary); background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 18%, transparent); }
      .dug-mark--error { color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent); }
      .dug-mark--neutral { color:var(--dsw-alias-label-secondary); background:color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent); border-color:var(--dsw-alias-border-l1); }
      .dug-mark--success { color:var(--dsw-alias-state-success-primary); background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 8%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 18%, transparent); }
      .dug-plugin__main { min-width:0; display:flex; flex-direction:column; gap:4px; }
      .dug-plugin__title-row { display:flex; align-items:center; gap:7px; flex-wrap:wrap; min-width:0; }
      .dug-plugin__title { font-size:13.5px; font-weight:600; line-height:1.48; letter-spacing:-0.002em; overflow-wrap:anywhere; }
      .dug-tag { display:inline-flex; align-items:center; padding:1px 6px; border-radius:5px; font-size:10px; font-weight:550; line-height:1.5; white-space:nowrap; border:1px solid transparent; }
      .dug-tag--brand { color:var(--dsw-alias-brand-primary); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent); }
      .dug-plugin__meta { display:flex; align-items:center; gap:5px 8px; flex-wrap:wrap; min-width:0; font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
      .dug-plugin__name { max-width:100%; overflow:hidden; text-overflow:ellipsis; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:10.5px; }
      .dug-plugin__meta > span { white-space:nowrap; }
      .dug-plugin__source { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:10px; max-width:min(100%,420px); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .dug-plugin__hint { margin:1px 0 0; font-size:11px; line-height:1.58; color:var(--dsw-alias-label-secondary); }
      .dug-plugin__chips { display:flex; flex-wrap:wrap; justify-content:flex-end; align-items:center; gap:5px; max-width:336px; padding-top:1px; }
      .dug-chip { display:inline-flex; align-items:center; gap:4px; max-width:100%; padding:2px 7px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-label-primary) 3%, transparent); color:var(--dsw-alias-label-secondary); font-size:10.5px; font-weight:550; line-height:1.55; white-space:nowrap; }
      .dug-chip__prefix { opacity:.72; font-weight:500; }
      .dug-chip--success { color:var(--dsw-alias-state-success-primary); background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 7%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-success-primary) 19%, transparent); }
      .dug-chip--error { color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 19%, transparent); }
      .dug-chip--warn { color:var(--dsw-alias-state-warn-primary); background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 7%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 19%, transparent); }
      .dug-chip--brand { color:var(--dsw-alias-brand-primary); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 17%, transparent); }
      .dug-chip--neutral { color:var(--dsw-alias-label-secondary); }
      .dug-details { margin-top:5px; padding:9px 11px; display:flex; flex-direction:column; gap:5px; border-radius:9px; border:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-base) 45%, transparent); }
      .dug-detail-line { font-size:11px; line-height:1.62; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dug-detail-line strong { color:var(--dsw-alias-label-primary); font-weight:600; }
      .dug-detail-line code, .dug-detail-rows code { padding:1px 4px; border-radius:4px; background:color-mix(in srgb, var(--dsw-alias-label-primary) 5%, transparent); color:var(--dsw-alias-label-primary); font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:10px; }
      .dug-detail-rows { display:flex; flex-direction:column; gap:2px; margin-top:3px; }
      .dug-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:9px; padding:28px 16px; color:var(--dsw-alias-label-secondary); font-size:12.5px; text-align:center; }
      .dug-empty p { margin:0; }
      .dug-loading { display:flex; align-items:flex-start; gap:14px; padding:26px 24px; }
      .dug-loading__icon { display:grid; place-items:center; width:40px; height:40px; flex:none; border-radius:12px; background:color-mix(in srgb, var(--dsw-alias-brand-primary) 8%, transparent); }
      .dug-loading__body { flex:1; min-width:0; display:flex; flex-direction:column; gap:9px; padding-top:1px; }
      .dug-loading__title { margin:0; font-size:15px; font-weight:600; }
      .dug-loading__detail { margin:0; font-size:12px; line-height:1.6; color:var(--dsw-alias-label-secondary); }
      .dug-state-card { display:flex; align-items:flex-start; flex-wrap:wrap; gap:13px; padding:21px 22px; }
      .dug-state-card__icon { display:grid; place-items:center; width:38px; height:38px; flex:none; border-radius:11px; color:var(--dsw-alias-label-secondary); background:color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent); border:1px solid var(--dsw-alias-border-l1); }
      .dug-state-card__icon--error { color:var(--dsw-alias-state-error-primary); background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); border-color:color-mix(in srgb, var(--dsw-alias-state-error-primary) 18%, transparent); }
      .dug-state-card__body { flex:1 1 260px; min-width:0; }
      .dug-state-card__title { margin:0; font-size:14.5px; font-weight:600; line-height:1.5; }
      .dug-state-card__detail { margin:4px 0 0; font-size:12px; line-height:1.65; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dug-footer { display:flex; flex-direction:column; gap:9px; padding:4px 2px 0; }
      .dug-report-path { display:flex; align-items:flex-start; gap:7px; flex-wrap:wrap; font-size:11px; line-height:1.55; color:var(--dsw-alias-label-secondary); }
      .dug-report-path__label { font-weight:550; color:var(--dsw-alias-label-primary); }
      .dug-report-path code { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:10.5px; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dug-notes { border-top:1px solid var(--dsw-alias-border-l1); padding-top:9px; font-size:11.5px; line-height:1.65; color:var(--dsw-alias-label-secondary); }
      .dug-notes summary { width:max-content; max-width:100%; cursor:pointer; color:var(--dsw-alias-label-primary); font-size:11.5px; font-weight:550; outline-offset:3px; }
      .dug-notes ul { margin:9px 0 0; padding-left:18px; display:flex; flex-direction:column; gap:6px; }
      .dug-footline { margin:0; font-size:10.5px; line-height:1.55; color:var(--dsw-alias-label-secondary); }
      .dug-spinner { display:inline-block; flex:none; border-radius:999px; border:1.5px solid color-mix(in srgb, currentColor 24%, transparent); border-top-color:currentColor; animation:dug-spin .78s linear infinite; }
      .dug-badge { display:inline-flex; align-items:center; justify-content:center; min-width:19px; height:19px; padding:0 5px; border-radius:999px; border:1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 34%, transparent); background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 13%, var(--dsw-alias-bg-layer-2)); color:var(--dsw-alias-state-warn-primary); font-size:10px; font-weight:700; line-height:1; font-variant-numeric:tabular-nums; letter-spacing:0; }
      .dug-badge--rail { min-width:8px; width:8px; height:8px; padding:0; border-color:var(--dsw-alias-bg-layer-2); background:var(--dsw-alias-state-warn-primary); }
      .dug-page--modal { overflow:hidden; }
      .dug-modal-backdrop { position:fixed; inset:0; z-index:1000; display:flex; align-items:center; justify-content:center; padding:24px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 70%, transparent); backdrop-filter:blur(3px); }
      .dug-modal { width:min(780px, 100%); max-height:min(86vh, 760px); display:flex; flex-direction:column; overflow:hidden; border:1px solid var(--dsw-alias-border-l2); border-radius:18px; background:var(--dsw-alias-bg-layer-1); color:var(--dsw-alias-label-primary); box-shadow:0 24px 72px color-mix(in srgb, var(--dsw-alias-bg-base) 55%, transparent); outline:none; }
      .dug-modal--wide { width:min(860px, 100%); max-height:min(88vh, 800px); }
      .dug-modal__head { display:flex; align-items:flex-start; justify-content:space-between; gap:16px; padding:20px 22px 14px; border-bottom:1px solid var(--dsw-alias-border-l1); }
      .dug-modal__headtext { min-width:0; }
      .dug-modal__head .dug-eyebrow { margin-bottom:8px; }
      .dug-modal__title { margin:0; font-size:20px; font-weight:650; letter-spacing:-.012em; line-height:1.35; }
      .dug-modal__sub { margin:6px 0 0; font-size:12px; line-height:1.6; color:var(--dsw-alias-label-secondary); }
      .dug-modal__close { width:32px; height:32px; flex:none; display:grid; place-items:center; padding:0; border-radius:9px; border:1px solid transparent; background:transparent; color:var(--dsw-alias-label-secondary); cursor:pointer; }
      .dug-modal__close:hover:not(:disabled) { background:color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); color:var(--dsw-alias-label-primary); }
      .dug-modal__close:disabled { opacity:.45; cursor:not-allowed; }
      .dug-modal__close:focus-visible { outline:2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 72%, transparent); outline-offset:2px; }
      .dug-modal__bar { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:14px 22px 2px; }
      .dug-modal__note { margin:0; flex:1 1 260px; font-size:11px; line-height:1.58; color:var(--dsw-alias-label-secondary); }
      .dug-modal__risk { display:flex; align-items:flex-start; gap:8px; margin:10px 22px 0; padding:10px 12px; border:1px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 28%, var(--dsw-alias-border-l1)); border-radius:10px; background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1)); color:var(--dsw-alias-label-primary); font-size:11.5px; line-height:1.6; }
      .dug-modal__risk > svg { flex:none; margin-top:2px; color:var(--dsw-alias-state-warn-primary); }
      .dug-modal__notice { padding:10px 22px 0; }
      .dug-modal__body { flex:1 1 auto; min-height:0; overflow-y:auto; padding:12px 22px 8px; }
      .dug-closed-list { display:flex; flex-direction:column; gap:8px; }
      .dug-closed-row { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:12px; padding:13px 14px; border:1px solid var(--dsw-alias-border-l1); border-radius:13px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 26%, var(--dsw-alias-bg-layer-1)); }
      .dug-closed-row__main { min-width:0; display:flex; flex-direction:column; gap:4px; }
      .dug-closed-row__hint { margin:1px 0 0; font-size:11.5px; line-height:1.6; color:var(--dsw-alias-label-primary); opacity:.82; }
      .dug-closed-row__chips { justify-content:flex-start; max-width:none; padding-top:3px; }
      .dug-modal__empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; padding:34px 16px 38px; text-align:center; color:var(--dsw-alias-label-secondary); }
      .dug-modal__empty-title { margin:2px 0 0; font-size:14px; font-weight:600; color:var(--dsw-alias-label-primary); }
      .dug-modal__empty-detail { margin:0; font-size:12px; line-height:1.6; }
      .dug-modal__foot { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:12px 22px 16px; border-top:1px solid var(--dsw-alias-border-l1); background:color-mix(in srgb, var(--dsw-alias-bg-base) 24%, transparent); }
      .dug-modal__foot-note { margin:0; flex:1 1 300px; font-size:10.5px; line-height:1.55; color:var(--dsw-alias-label-secondary); }
      .dug-dialog-actions { display:flex; align-items:center; justify-content:flex-end; gap:8px; flex-wrap:wrap; flex:0 1 auto; }
      .dug-settings-body, .dug-repair-body { display:flex; flex-direction:column; gap:14px; padding-top:16px; padding-bottom:14px; }
      .dug-settings-notice, .dug-repair-notice { display:flex; flex-direction:column; }
      .dug-settings-notice > .dug-notice, .dug-repair-notice > .dug-notice { width:100%; }
      .dug-settings-label { display:block; padding:0; margin:0 0 8px; font-size:12px; font-weight:650; line-height:1.45; color:var(--dsw-alias-label-primary); }
      .dug-policy-set, .dug-trust-set { margin:0; padding:0; border:0; min-width:0; }
      .dug-policy-option { display:flex; align-items:flex-start; gap:10px; margin-top:6px; padding:10px 12px; border:1px solid var(--dsw-alias-border-l1); border-radius:11px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 26%, var(--dsw-alias-bg-layer-1)); cursor:pointer; transition:border-color .15s ease, background-color .15s ease; }
      .dug-policy-option:hover { border-color:var(--dsw-alias-border-l2); }
      .dug-policy-option--selected { border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 38%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-1)); }
      .dug-policy-option:focus-within, .dug-trust-option:focus-within { outline:2px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 60%, transparent); outline-offset:2px; }
      .dug-policy-option input, .dug-trust-option input { margin:2px 0 0; flex:none; width:15px; height:15px; accent-color:var(--dsw-alias-brand-primary); cursor:pointer; }
      .dug-policy-option input:disabled, .dug-trust-option input:disabled { cursor:not-allowed; }
      .dug-policy-option__copy { display:flex; flex-direction:column; gap:3px; min-width:0; }
      .dug-policy-option__title { font-size:12.5px; font-weight:600; line-height:1.5; }
      .dug-policy-option__desc { font-size:11.5px; line-height:1.62; color:var(--dsw-alias-label-secondary); }
      .dug-settings-desc { margin:0 0 9px; font-size:11.5px; line-height:1.62; color:var(--dsw-alias-label-secondary); }
      .dug-settings-empty { margin:0; padding:12px; border:1px dashed var(--dsw-alias-border-l1); border-radius:10px; font-size:11.5px; line-height:1.6; color:var(--dsw-alias-label-secondary); }
      .dug-trust-grid { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:8px; }
      .dug-trust-option { display:flex; align-items:flex-start; gap:9px; min-width:0; padding:10px 11px; border:1px solid var(--dsw-alias-border-l1); border-radius:11px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 26%, var(--dsw-alias-bg-layer-1)); cursor:pointer; transition:border-color .15s ease, background-color .15s ease; }
      .dug-trust-option:hover { border-color:var(--dsw-alias-border-l2); }
      .dug-trust-option--selected { border-color:color-mix(in srgb, var(--dsw-alias-brand-primary) 38%, var(--dsw-alias-border-l1)); background:color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-1)); }
      .dug-trust-option__copy { display:flex; flex-direction:column; gap:2px; min-width:0; }
      .dug-trust-option__title { font-size:12px; font-weight:600; line-height:1.45; overflow-wrap:anywhere; }
      .dug-trust-option__meta { font-size:10.5px; line-height:1.5; font-family:ui-monospace,SFMono-Regular,Consolas,monospace; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dug-trust-option__risk { display:inline-block; margin-top:2px; font-size:10.5px; font-weight:550; line-height:1.5; color:var(--dsw-alias-state-warn-primary); }
      .dug-settings-body .dug-modal__risk { margin:2px 0 0; }
      .dug-repair-bar { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:11px 12px; border:1px solid var(--dsw-alias-border-l1); border-radius:11px; background:color-mix(in srgb, var(--dsw-alias-brand-primary) 4%, var(--dsw-alias-bg-base)); }
      .dug-repair-summary { margin:0; flex:1 1 240px; font-size:11.5px; line-height:1.6; color:var(--dsw-alias-label-secondary); }
      .dug-repair-list { display:flex; flex-direction:column; gap:8px; }
      .dug-repair-row { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:12px; padding:13px 14px; border:1px solid var(--dsw-alias-border-l1); border-radius:13px; background:color-mix(in srgb, var(--dsw-alias-bg-base) 26%, var(--dsw-alias-bg-layer-1)); }
      .dug-repair-row__main { min-width:0; display:flex; flex-direction:column; gap:4px; }
      .dug-repair-row__title-row { display:flex; align-items:center; gap:7px; flex-wrap:wrap; }
      .dug-repair-row__title { font-size:13px; font-weight:600; line-height:1.48; overflow-wrap:anywhere; }
      .dug-repair-row__meta { display:flex; align-items:center; gap:4px 8px; flex-wrap:wrap; font-size:11px; line-height:1.5; color:var(--dsw-alias-label-secondary); }
      .dug-repair-row__status { display:flex; align-items:center; gap:7px; flex-wrap:wrap; margin-top:2px; }
      .dug-repair-row__status .dug-chip { white-space:normal; }
      .dug-repair-row__detail { font-size:11px; line-height:1.55; color:var(--dsw-alias-label-secondary); overflow-wrap:anywhere; }
      .dug-repair-row__hint { margin:2px 0 0; font-size:11px; line-height:1.58; color:var(--dsw-alias-state-error-primary); }
      .dug-repair-row__action { display:flex; align-items:center; justify-content:flex-end; }
      .dug-repair-row__action .dug-button { max-width:240px; padding-top:6px; padding-bottom:6px; white-space:normal; text-align:left; line-height:1.4; }
      .dug-repair-loading { gap:10px; }
      .dug-sr { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0, 0, 0, 0); white-space:nowrap; border:0; }
      @keyframes dug-spin { to { transform:rotate(360deg); } }
      @keyframes dug-slide { 0% { transform:translateX(-110%); } 50% { transform:translateX(160%); } 100% { transform:translateX(310%); } }
      @media (max-width:880px) { .dug-grid { grid-template-columns:minmax(0,1fr); } }
      @media (max-width:700px) {
        .dug-inner { padding:22px 18px 42px; gap:13px; }
        .dug-title { font-size:22px; }
        .dug-console, .dug-update, .dug-report { padding-left:16px; padding-right:16px; }
        .dug-plugin { grid-template-columns:auto minmax(0,1fr); gap:10px; }
        .dug-plugin__chips { grid-column:2 / -1; justify-content:flex-start; max-width:none; }
        .dug-modal-backdrop { padding:14px; }
        .dug-modal { max-height:90vh; border-radius:15px; }
        .dug-modal__head, .dug-modal__bar, .dug-modal__foot { padding-left:16px; padding-right:16px; }
        .dug-modal__notice { padding-left:16px; padding-right:16px; }
        .dug-modal__risk { margin-left:16px; margin-right:16px; }
        .dug-modal__body { padding-left:16px; padding-right:16px; }
        .dug-trust-grid { grid-template-columns:minmax(0,1fr); }
        .dug-repair-row { grid-template-columns:minmax(0,1fr); align-items:start; }
        .dug-repair-row__action { justify-content:flex-start; }
        .dug-repair-row__action .dug-button { max-width:none; }
        .dug-dialog-actions { width:100%; justify-content:flex-start; }
      }
      @media (max-width:480px) {
        .dug-inner { padding-left:14px; padding-right:14px; }
        .dug-brand { gap:11px; }
        .dug-emblem { width:40px; height:40px; border-radius:12px; }
        .dug-metrics { grid-template-columns:repeat(2, minmax(0,1fr)); }
        .dug-plugin { grid-template-columns:auto minmax(0,1fr); padding:12px; }
        .dug-plugin__chips { grid-column:1 / -1; padding-left:44px; }
        .dug-actions-main .dug-button { flex:1 1 auto; }
        .dug-header-actions { width:100%; }
        .dug-header-actions .dug-button { flex:1 1 auto; }
        .dug-modal__bar { align-items:stretch; }
        .dug-modal__bar .dug-button { width:100%; white-space:normal; padding-top:6px; padding-bottom:6px; text-align:center; line-height:1.4; }
        .dug-closed-row { grid-template-columns:minmax(0,1fr); align-items:start; }
        .dug-closed-row > .dug-button { justify-self:start; }
        .dug-report-filters { width:100%; }
        .dug-filter { flex:1 1 auto; }
        .dug-repair-bar { align-items:stretch; }
        .dug-repair-bar .dug-button { width:100%; white-space:normal; text-align:center; line-height:1.4; padding-top:6px; padding-bottom:6px; }
        .dug-repair-row__action .dug-button { width:100%; max-width:none; justify-content:center; }
        .dug-policy-option, .dug-trust-option { padding:10px; }
      }
      @media (prefers-reduced-motion:reduce) {
        .dug-spinner, .dug-progress--indeterminate .dug-progress__bar { animation:none; }
        .dug-button, .dug-progress__bar, .dug-policy-option, .dug-trust-option { transition:none; }
      }
    `

    function apply(ctx) {
      try {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(() => ctx.locale.register(NS, { zh: DICTS.zh, en: DICTS.en }), 'dsh-upgrade-guard: locale')
        }
      } catch {
        // The inline dictionary remains available if the locale registration fails.
      }
      try {
        ctx.effect(() => {
          const monitor = startGuardMonitor(ctx)
          return () => monitor.stop()
        }, 'dsh-upgrade-guard: background status')
      } catch {
        // The panel still scans on open if the background monitor cannot start.
      }
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: 'upgrade-guard',
            order: 18,
            label: () => (activeLanguage(ctx) === 'zh' ? '升级护航' : 'Upgrade Guard'),
          },
          ShieldGlyph,
        ),
      )
      ctx.slots.inject('sidebar.panellist.trailing', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist.trailing',
            id: 'upgrade-guard',
            order: 10,
          },
          function UpgradeGuardBadge(props) {
            return h(GuardBadge, { ctx, wide: props.wide })
          },
        ),
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: 'upgrade-guard',
            label: () => (activeLanguage(ctx) === 'zh' ? '升级护航' : 'Upgrade Guard'),
          },
          function UpgradeGuardMain() {
            return h(GuardPage, { ctx })
          },
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply,
      __test: { DICTS },
    }
  },
})
