/**
 * 巡检报告移动签发引擎
 *
 * 规则来源（业务口径）：
 * - 巡田负责人凭任务派发的「交接确认」接手信息确认归属，仅取得签发资格的人能在手机上签发本批报告；
 *   未获签发资格的人只能查看草稿。
 * - 签发范围必须对得上同一批巡检任务（批次编号一致）和实际地块（覆盖地块集合一致）。
 * - 同一份报告（同一批次）只能留下一个正式签发回执：离线重放、重复补发、两人先后签发都按幂等/冲突处理。
 * - 手机锁屏丢失回执时：旧签发已成立的，按既有回执收尾；尚未成立的，由有资格的接班人继续办理。
 * - 草稿修改者与最终正式签发者分别留痕、可分别追溯。
 * - 任务派发只有关联到巡检报告签发回执后，才能办理该批巡检收尾。
 *
 * 本模块为纯函数集合：入参为各模块的行集合快照，返回结果与需要落盘的新版本集合，
 * 由调用方（手机页 / 本地数据服务）统一持久化，便于离线重放与单元测试。
 */
import type { EntryRow } from '@/data/types'

export const SIGN_RECEIPT_MODULE = 'sign_receipt'
export const SIGN_APPLY_MODULE = 'sign_apply'
export const TASK_MODULE = 'task_assign'
export const REPORT_MODULE = 'report'

/** 交接确认状态：任务派发中记录归属是否已从原负责人交接给接班人。 */
export const HANDOVER_PENDING = '待交接'
export const HANDOVER_CONFIRMED = '已交接'

/** 签发申请的生命周期（申请落在 sign_apply 模块的 status 上）。 */
export const APPLY_REPLAY_PENDING = '待重放'
export const APPLY_ESTABLISHED = '已成立'
export const APPLY_CONFLICT = '冲突'
export const APPLY_FAILED = '未生效'

/** 正式签发回执只存在一个有效状态；撤回属于作废，不会再被收尾引用。 */
export const RECEIPT_VALID = '有效'
export const RECEIPT_REVOKED = '已作废'

export type SigningCollection = {
  task_assign: EntryRow[]
  report: EntryRow[]
  sign_apply: EntryRow[]
  sign_receipt: EntryRow[]
}

export type ActionOutcome = {
  ok: boolean
  message: string
}

export type SignOutcome = ActionOutcome & {
  applyId?: number
  receiptId?: number
}

export type TraceResult = {
  批次编号: string
  发起人: string[]
  正式签发人: string[]
  未生效申请的接手人: string[]
  有效回执: EntryRow | null
}

function nextId(rows: EntryRow[]): number {
  return Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
}

function text(row: EntryRow | undefined, field: string): string {
  return row ? String(row[field] ?? '').trim() : ''
}

/** 把「A01、A02」这类地块描述拆成可比较的地块编号集合。 */
export function normalizePlots(value: string): Set<string> {
  return new Set(
    value
      .split(/[、,，;；\s/]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  )
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((item) => b.has(item))
}

/**
 * 交接确认：原负责人发起的任务，由接班人凭接手信息在手机上确认归属。
 * 确认后任务进入「已交接」，接班人成为唯一具备签发资格的人。
 */
export function confirmHandover(
  collection: SigningCollection,
  taskId: number,
  successor: string,
): { outcome: ActionOutcome; collection: SigningCollection } {
  const index = collection.task_assign.findIndex((row) => Number(row.id) === taskId)
  if (index < 0) {
    return { outcome: { ok: false, message: '没有找到对应的巡检任务' }, collection }
  }
  const task = collection.task_assign[index]
  if (text(task, '交接确认状态') === HANDOVER_CONFIRMED) {
    return {
      outcome: { ok: false, message: `任务批次 ${text(task, '批次编号')} 已完成交接，不能重复确认` },
      collection,
    }
  }
  const updated: EntryRow = {
    ...task,
    交接确认状态: HANDOVER_CONFIRMED,
    接班人: successor.trim(),
    备注说明: `${text(task, '备注说明')} 交接确认人：${successor.trim()}（${formatNow()}）`.trim(),
  }
  const task_assign = [...collection.task_assign]
  task_assign[index] = updated
  return {
    outcome: { ok: true, message: `已确认接手批次 ${text(updated, '批次编号')}，${successor.trim()} 取得本批签发资格` },
    collection: { ...collection, task_assign },
  }
}

/**
 * 签发资格判定：
 * - 已交接：仅任务派发记录的接班人有资格；
 * - 未交接：仅任务原负责人有资格；
 * - 人员与任务无接手关系：无资格（只能查看草稿）。
 */
export function signingEligibility(task: EntryRow | undefined, user: string): {
  eligible: boolean
  reason: string
} {
  if (!task) {
    return { eligible: false, reason: '没有匹配的巡检任务，无法确认签发归属' }
  }
  const owner = text(task, '负责人')
  const successor = text(task, '接班人')
  const handed = text(task, '交接确认状态') === HANDOVER_CONFIRMED
  if (handed) {
    if (successor && successor === user.trim()) {
      return { eligible: true, reason: '交接已确认，接班人具备签发资格' }
    }
    return {
      eligible: false,
      reason: `批次已交接给 ${successor || '（未登记接班人）'}，当前人员只能查看草稿`,
    }
  }
  if (owner === user.trim()) {
    return { eligible: true, reason: '交接尚未发生，任务原负责人具备签发资格' }
  }
  return { eligible: false, reason: '当前人员与该任务无接手关系，只能查看草稿' }
}

/** 签发范围核对：批次编号一致，且报告覆盖地块与任务实际地块集合完全一致。 */
export function scopeMatches(task: EntryRow | undefined, report: EntryRow | undefined): {
  matches: boolean
  reason: string
} {
  if (!task || !report) {
    return { matches: false, reason: '任务或报告不存在，无法核对签发范围' }
  }
  const taskBatch = text(task, '批次编号')
  const reportBatch = text(report, '批次编号')
  if (!taskBatch || taskBatch !== reportBatch) {
    return { matches: false, reason: `批次编号对不上：任务 ${taskBatch || '—'} / 报告 ${reportBatch || '—'}` }
  }
  const taskPlots = normalizePlots(text(task, '覆盖地块'))
  const reportPlots = normalizePlots(text(report, '覆盖地块'))
  if (!sameSet(taskPlots, reportPlots)) {
    return {
      matches: false,
      reason: `覆盖地块对不上：任务 ${[...taskPlots].join('、') || '—'} / 报告 ${[...reportPlots].join('、') || '—'}`,
    }
  }
  return { matches: true, reason: '批次编号与覆盖地块均与巡检任务一致' }
}

/** 同一批次当前唯一有效的正式签发回执；作废回执不算数。 */
export function findValidReceipt(collection: SigningCollection, batchNo: string): EntryRow | null {
  return (
    collection.sign_receipt.find(
      (row) => text(row, '批次编号') === batchNo.trim() && row.status === RECEIPT_VALID,
    ) ?? null
  )
}

function findOpenApply(collection: SigningCollection, batchNo: string, deviceId: string): EntryRow | undefined {
  return collection.sign_apply.find(
    (row) =>
      text(row, '批次编号') === batchNo.trim() &&
      text(row, '设备标识') === deviceId.trim() &&
      row.status === APPLY_REPLAY_PENDING,
  )
}

export type SignInput = {
  user: string
  deviceId: string
  reportId: number
  taskId: number
  /** 离线现场签发时先落「待重放」申请；在线提交直接落回执。 */
  offline: boolean
}

/**
 * 手机端提交一次签发。
 * 离线：只登记待重放申请（同设备同批次已有待重放申请则幂等复用，不产生第二条）。
 * 在线：先做资格与范围校验，已有有效回执则幂等返回；否则成立申请并生成唯一正式回执。
 */
export function submitSign(collection: SigningCollection, input: SignInput): {
  outcome: SignOutcome
  collection: SigningCollection
} {
  const task = collection.task_assign.find((row) => Number(row.id) === input.taskId)
  const report = collection.report.find((row) => Number(row.id) === input.reportId)
  if (!task) return fail(collection, '没有找到对应的巡检任务')
  if (!report) return fail(collection, '没有找到待签发的巡检报告')

  const eligibility = signingEligibility(task, input.user)
  if (!eligibility.eligible) {
    return fail(collection, eligibility.reason)
  }
  const scope = scopeMatches(task, report)
  if (!scope.matches) {
    return fail(collection, `签发被拦截：${scope.reason}`)
  }

  const batchNo = text(report, '批次编号')
  const existing = findValidReceipt(collection, batchNo)
  if (existing) {
    return {
      outcome: {
        ok: true,
        message: `本批报告已存在正式签发回执（${text(existing, '回执编号')}，签发人 ${text(existing, '正式签发人')}），重复签发按幂等处理`,
        receiptId: Number(existing.id),
      },
      collection,
    }
  }

  if (input.offline) {
    const queued = findOpenApply(collection, batchNo, input.deviceId)
    if (queued) {
      return {
        outcome: {
          ok: true,
          message: `本机该批次已有待重放签发申请（${text(queued, '申请编号')}），离线重放不会重复登记`,
          applyId: Number(queued.id),
        },
        collection,
      }
    }
    const apply = buildApply(collection, { task, report, input, status: APPLY_REPLAY_PENDING })
    const sign_apply = [...collection.sign_apply, apply]
    return {
      outcome: {
        ok: true,
        message: `现场离线签发已登记为待重放申请（${text(apply, '申请编号')}），联网后由本机重放成立回执`,
        applyId: Number(apply.id),
      },
      collection: { ...collection, sign_apply },
    }
  }

  // 在线提交：申请成立并立刻生成唯一正式回执。
  const apply = buildApply(collection, { task, report, input, status: APPLY_ESTABLISHED })
  const receipt = buildReceipt(collection, { task, report, apply, signer: input.user.trim() })
  const reportUpdated: EntryRow = {
    ...report,
    正式签发人: input.user.trim(),
    备注说明: appendNote(report, `在线签发成立，回执 ${text(receipt, '回执编号')}`),
  }
  return {
    outcome: {
      ok: true,
      message: `签发成功，已保存正式签发回执 ${text(receipt, '回执编号')}`,
      applyId: Number(apply.id),
      receiptId: Number(receipt.id),
    },
    collection: {
      ...collection,
      sign_apply: [...collection.sign_apply, apply],
      sign_receipt: [...collection.sign_receipt, receipt],
      report: collection.report.map((row) => (Number(row.id) === Number(report.id) ? reportUpdated : row)),
    },
  }
}

function fail(collection: SigningCollection, message: string): {
  outcome: SignOutcome
  collection: SigningCollection
} {
  return { outcome: { ok: false, message }, collection }
}

function buildApply(
  collection: SigningCollection,
  parts: {
    task: EntryRow
    report: EntryRow
    input: SignInput
    status: string
  },
): EntryRow {
  const { task, report, input, status } = parts
  const id = nextId(collection.sign_apply)
  const handed = text(task, '交接确认状态') === HANDOVER_CONFIRMED
  return {
    id,
    status,
    pending: status === APPLY_REPLAY_PENDING,
    abnormal: status === APPLY_CONFLICT || status === APPLY_FAILED,
    申请编号: `SIGN-A-${String(id).padStart(4, '0')}`,
    批次编号: text(report, '批次编号'),
    关联任务: text(task, '登记编号'),
    关联报告: text(report, '登记编号'),
    覆盖地块: text(report, '覆盖地块'),
    发起人: input.user.trim(),
    设备标识: input.deviceId.trim(),
    正式签发人: status === APPLY_ESTABLISHED ? input.user.trim() : '',
    交接接手人: handed ? text(task, '接班人') : '',
    登记编号: `SIGN-A-${String(id).padStart(4, '0')}`,
    负责人: input.user.trim(),
    生效版本: 'v1.0',
    备注说明:
      status === APPLY_REPLAY_PENDING
        ? `${input.offline ? '现场离线签发' : '在线补发'}，等待重放成立回执（${formatNow()}）`
        : `签发申请成立（${formatNow()}）`,
  }
}

function buildReceipt(
  collection: SigningCollection,
  parts: { task: EntryRow; report: EntryRow; apply: EntryRow; signer: string },
): EntryRow {
  const { task, report, apply, signer } = parts
  const id = nextId(collection.sign_receipt)
  return {
    id,
    status: RECEIPT_VALID,
    pending: false,
    abnormal: false,
    回执编号: `SIGN-R-${String(id).padStart(4, '0')}`,
    批次编号: text(report, '批次编号'),
    关联任务: text(task, '登记编号'),
    关联报告: text(report, '登记编号'),
    覆盖地块: text(report, '覆盖地块'),
    正式签发人: signer,
    来源申请: text(apply, '申请编号'),
    签发设备: text(apply, '设备标识'),
    签发时间: formatNow(),
    登记编号: `SIGN-R-${String(id).padStart(4, '0')}`,
    负责人: signer,
    生效版本: 'v1.0',
    备注说明: '本批次唯一正式签发回执',
  }
}

/**
 * 离线签发重放：把待重放申请在联网后重新提交。
 * - 已有有效回执（原负责人的旧签发其实已成立）：本申请判冲突，不新增回执，收尾按旧回执办理；
 * - 无有效回执且重放人仍具备资格、范围仍匹配：申请成立并生成唯一回执；
 * - 资格/范围已不满足：申请置「未生效」，由有资格的接班人继续办理。
 * 同一份报告无论重放多少次，最多留下一个有效回执。
 */
export function replaySign(
  collection: SigningCollection,
  applyId: number,
  replayer: string,
): { outcome: SignOutcome; collection: SigningCollection } {
  const index = collection.sign_apply.findIndex((row) => Number(row.id) === applyId)
  if (index < 0) {
    return fail(collection, '没有找到对应的签发申请')
  }
  const apply = collection.sign_apply[index]
  if (apply.status !== APPLY_REPLAY_PENDING) {
    return fail(collection, `申请当前为「${apply.status}」，只有待重放申请可以重放`)
  }

  const task = collection.task_assign.find((row) => text(row, '登记编号') === text(apply, '关联任务'))
  const report = collection.report.find((row) => text(row, '登记编号') === text(apply, '关联报告'))
  if (!task || !report) {
    return settleApply(collection, index, APPLY_FAILED, '关联的任务或报告已不存在，申请无法生效')
  }

  const existing = findValidReceipt(collection, text(apply, '批次编号'))
  if (existing) {
    return settleApply(
      collection,
      index,
      APPLY_CONFLICT,
      `检测到同批次正式回执 ${text(existing, '回执编号')}（签发人 ${text(existing, '正式签发人')}）已成立，本次重放判冲突，不重复签发`,
    )
  }

  const eligibility = signingEligibility(task, replayer)
  if (!eligibility.eligible) {
    return settleApply(collection, index, APPLY_FAILED, `重放未生效：${eligibility.reason}`)
  }
  const scope = scopeMatches(task, report)
  if (!scope.matches) {
    return settleApply(collection, index, APPLY_FAILED, `重放未生效：${scope.reason}`)
  }

  const established: EntryRow = {
    ...apply,
    status: APPLY_ESTABLISHED,
    pending: false,
    abnormal: false,
    正式签发人: replayer.trim(),
    交接接手人: text(task, '交接确认状态') === HANDOVER_CONFIRMED ? text(task, '接班人') : '',
    备注说明: `${text(apply, '备注说明')}；重放成立，正式签发人 ${replayer.trim()}（${formatNow()}）`,
  }
  const receipt = buildReceipt(collection, { task, report, apply: established, signer: replayer.trim() })
  const reportUpdated: EntryRow = {
    ...report,
    正式签发人: replayer.trim(),
    备注说明: appendNote(report, `离线重放签发成立，回执 ${text(receipt, '回执编号')}`),
  }
  const sign_apply = [...collection.sign_apply]
  sign_apply[index] = established
  return {
    outcome: {
      ok: true,
      message: `重放成功，申请 ${text(established, '申请编号')} 成立并保存唯一正式回执 ${text(receipt, '回执编号')}`,
      applyId: Number(established.id),
      receiptId: Number(receipt.id),
    },
    collection: {
      ...collection,
      sign_apply,
      sign_receipt: [...collection.sign_receipt, receipt],
      report: collection.report.map((row) => (Number(row.id) === Number(report.id) ? reportUpdated : row)),
    },
  }
}

function settleApply(
  collection: SigningCollection,
  index: number,
  status: string,
  message: string,
): { outcome: SignOutcome; collection: SigningCollection } {
  const current = collection.sign_apply[index]
  const task = collection.task_assign.find((row) => text(row, '登记编号') === text(current, '关联任务'))
  const updated: EntryRow = {
    ...current,
    status,
    pending: false,
    abnormal: true,
    // 没生效的申请也要留下当时的交接接手人，保证「未生效申请的接手人」可追溯。
    交接接手人: task && text(task, '交接确认状态') === HANDOVER_CONFIRMED ? text(task, '接班人') : text(current, '交接接手人'),
    备注说明: `${text(current, '备注说明')}；${message}`,
  }
  const sign_apply = [...collection.sign_apply]
  sign_apply[index] = updated
  return { outcome: { ok: false, message, applyId: Number(updated.id) }, collection: { ...collection, sign_apply } }
}

/**
 * 恢复补发申请：冲突或未生效的申请重新打开为待重放，保留原发起人与设备留痕，
 * 之后可由具备资格的人再次重放；已成立/待重放的申请不允许恢复。
 */
export function resumeApplication(
  collection: SigningCollection,
  applyId: number,
): { outcome: ActionOutcome; collection: SigningCollection } {
  const index = collection.sign_apply.findIndex((row) => Number(row.id) === applyId)
  if (index < 0) {
    return { outcome: { ok: false, message: '没有找到对应的签发申请' }, collection }
  }
  const current = collection.sign_apply[index]
  if (current.status !== APPLY_CONFLICT && current.status !== APPLY_FAILED) {
    return {
      outcome: { ok: false, message: `只有冲突或未生效的申请可以恢复，当前状态「${current.status}」` },
      collection,
    }
  }
  const updated: EntryRow = {
    ...current,
    status: APPLY_REPLAY_PENDING,
    pending: true,
    abnormal: false,
    备注说明: `${text(current, '备注说明')}；重新打开发起人的补发申请（${formatNow()}）`,
  }
  const sign_apply = [...collection.sign_apply]
  sign_apply[index] = updated
  return {
    outcome: { ok: true, message: `申请 ${text(updated, '申请编号')} 已恢复为待重放，可由有资格的接班人继续办理` },
    collection: { ...collection, sign_apply },
  }
}

/**
 * 任务收尾：必须存在同批次有效签发回执，且回执/报告的覆盖地块与任务实际地块一致，
 * 才允许把巡检任务办结，并把回执关联回任务派发。
 */
export function closeTask(
  collection: SigningCollection,
  taskId: number,
): { outcome: ActionOutcome; collection: SigningCollection } {
  const index = collection.task_assign.findIndex((row) => Number(row.id) === taskId)
  if (index < 0) {
    return { outcome: { ok: false, message: '没有找到对应的巡检任务' }, collection }
  }
  const task = collection.task_assign[index]
  const batchNo = text(task, '批次编号')
  const receipt = findValidReceipt(collection, batchNo)
  if (!receipt) {
    return {
      outcome: { ok: false, message: `批次 ${batchNo || '—'} 还没有有效巡检报告签发回执，任务派发不能收尾` },
      collection,
    }
  }
  const report = collection.report.find((row) => text(row, '登记编号') === text(receipt, '关联报告'))
  const scope = scopeMatches(task, report)
  if (!scope.matches) {
    return { outcome: { ok: false, message: `收尾被拦截：${scope.reason}` }, collection }
  }
  const updated: EntryRow = {
    ...task,
    完成状态: '已收尾',
    关联回执: text(receipt, '回执编号'),
    备注说明: appendNote(task, `凭回执 ${text(receipt, '回执编号')} 办理批次收尾（${formatNow()}）`),
  }
  const task_assign = [...collection.task_assign]
  task_assign[index] = updated
  return {
    outcome: { ok: true, message: `批次 ${batchNo} 已关联回执 ${text(receipt, '回执编号')} 并完成收尾` },
    collection: { ...collection, task_assign },
  }
}

/**
 * 批次全链路追溯：发起人（全部申请的发起人）、正式签发人（有效回执）、
 * 没生效申请（冲突/未生效）的接手人，分别可查。
 */
export function traceBatch(collection: SigningCollection, batchNo: string): TraceResult {
  const applies = collection.sign_apply.filter((row) => text(row, '批次编号') === batchNo.trim())
  const receipt = findValidReceipt(collection, batchNo)
  const initiators = [...new Set(applies.map((row) => text(row, '发起人')).filter(Boolean))]
  const signers = receipt ? [text(receipt, '正式签发人')].filter(Boolean) : []
  const deadHandovers = [
    ...new Set(
      applies
        .filter((row) => row.status === APPLY_CONFLICT || row.status === APPLY_FAILED)
        .map((row) => text(row, '交接接手人'))
        .filter(Boolean),
    ),
  ]
  return {
    批次编号: batchNo.trim(),
    发起人: initiators,
    正式签发人: signers,
    未生效申请的接手人: deadHandovers,
    有效回执: receipt,
  }
}

/** 报告可见性：有签发资格可办理；无资格人员对草稿只读，对正式报告可查不可签。 */
export function reportAccess(
  collection: SigningCollection,
  task: EntryRow | undefined,
  user: string,
): { canSign: boolean; canViewDraft: boolean; reason: string } {
  const eligibility = signingEligibility(task, user)
  return {
    canSign: eligibility.eligible,
    canViewDraft: true,
    reason: eligibility.eligible
      ? eligibility.reason
      : `${eligibility.reason}；草稿可查看但不可签发`,
  }
}

/** 草稿修改留痕：与正式签发人分开记录，保证修改者、签发者分别可追溯。 */
export function markDraftEditor(
  collection: SigningCollection,
  reportId: number,
  editor: string,
): { outcome: ActionOutcome; collection: SigningCollection } {
  const index = collection.report.findIndex((row) => Number(row.id) === reportId)
  if (index < 0) {
    return { outcome: { ok: false, message: '没有找到对应的巡检报告' }, collection }
  }
  const report = collection.report[index]
  if (report.status !== '草稿') {
    return { outcome: { ok: false, message: '只有草稿状态的报告允许修改留痕' }, collection }
  }
  const updated: EntryRow = {
    ...report,
    草稿修改人: editor.trim(),
    备注说明: appendNote(report, `草稿由 ${editor.trim()} 修改（${formatNow()}）`),
  }
  const reportRows = [...collection.report]
  reportRows[index] = updated
  return {
    outcome: { ok: true, message: `草稿修改已记录，修改人 ${editor.trim()}（与正式签发人分开留痕）` },
    collection: { ...collection, report: reportRows },
  }
}

function appendNote(row: EntryRow, note: string): string {
  const old = text(row, '备注说明')
  return old ? `${old}；${note}` : note
}

function formatNow(): string {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
}
