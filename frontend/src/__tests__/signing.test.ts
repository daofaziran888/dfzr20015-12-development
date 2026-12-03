/**
 * 移动签发引擎单元测试
 * 覆盖：交接确认资格、签发范围核对、离线签发重放、冲突幂等、唯一回执、
 * 草稿/签发分别留痕、任务收尾挂起与批次全链路追溯。
 */
import { describe, it, expect } from 'vitest'
import type { EntryRow } from '@/data/types'
import {
  APPLY_CONFLICT,
  APPLY_ESTABLISHED,
  APPLY_FAILED,
  APPLY_REPLAY_PENDING,
  HANDOVER_CONFIRMED,
  RECEIPT_VALID,
  closeTask,
  confirmHandover,
  markDraftEditor,
  normalizePlots,
  replaySign,
  reportAccess,
  resumeApplication,
  scopeMatches,
  signingEligibility,
  submitSign,
  traceBatch,
  type SigningCollection,
} from '@/domain/signing'

function row(id: number, status: string, fields: Record<string, string>): EntryRow {
  return { id, status, pending: false, abnormal: false, ...fields }
}

function makeCollection(overrides: Partial<SigningCollection> = {}): SigningCollection {
  const task = row(1, '已确认', {
    登记编号: 'TASK-0001',
    批次编号: 'BATCH-1',
    覆盖地块: 'A01、A02',
    负责人: '李四',
    接班人: '',
    交接确认状态: '待交接',
    完成状态: '进行中',
    关联回执: '',
    备注说明: '',
  })
  const report = row(10, '草稿', {
    登记编号: 'REPO-0001',
    批次编号: 'BATCH-1',
    覆盖地块: 'A01、A02',
    负责人: '李四',
    草稿修改人: '',
    正式签发人: '',
    备注说明: '',
  })
  return {
    task_assign: [task],
    report: [report],
    sign_apply: [],
    sign_receipt: [],
    ...overrides,
  }
}

const TASK_ID = 1
const REPORT_ID = 10
const DEVICE = 'DEVICE-MOBILE-01'

describe('交接确认与签发资格', () => {
  it('未交接时原负责人有资格，无关人员只能查看草稿', () => {
    const c = makeCollection()
    expect(signingEligibility(c.task_assign[0], '李四').eligible).toBe(true)
    const outsider = signingEligibility(c.task_assign[0], '王五')
    expect(outsider.eligible).toBe(false)
    const access = reportAccess(c, c.task_assign[0], '王五')
    expect(access.canSign).toBe(false)
    expect(access.canViewDraft).toBe(true)
  })

  it('接班人确认接手后取得唯一签发资格，原负责人失去资格', () => {
    const c0 = makeCollection()
    const r = confirmHandover(c0, TASK_ID, '王五')
    expect(r.outcome.ok).toBe(true)
    const c1 = r.collection
    expect(c1.task_assign[0]['交接确认状态']).toBe(HANDOVER_CONFIRMED)
    expect(c1.task_assign[0]['接班人']).toBe('王五')
    expect(signingEligibility(c1.task_assign[0], '王五').eligible).toBe(true)
    expect(signingEligibility(c1.task_assign[0], '李四').eligible).toBe(false)
  })

  it('交接确认不可重复办理', () => {
    const c0 = makeCollection()
    const c1 = confirmHandover(c0, TASK_ID, '王五').collection
    const again = confirmHandover(c1, TASK_ID, '赵六')
    expect(again.outcome.ok).toBe(false)
    expect(again.collection.task_assign[0]['接班人']).toBe('王五')
  })
})

describe('签发范围核对', () => {
  it('批次与地块集合一致才放行，分隔符差异不影响判定', () => {
    const c = makeCollection()
    const report = { ...c.report[0], 覆盖地块: 'A02,A01' } as EntryRow
    expect(scopeMatches(c.task_assign[0], report).matches).toBe(true)
    expect(normalizePlots('A01、A02')).toEqual(normalizePlots('A02, A01'))
  })

  it('批次编号不一致时拦截', () => {
    const c = makeCollection()
    const report = { ...c.report[0], 批次编号: 'OTHER' } as EntryRow
    const r = scopeMatches(c.task_assign[0], report)
    expect(r.matches).toBe(false)
    expect(r.reason).toContain('批次编号')
  })

  it('覆盖地块与实际地块不符时拦截', () => {
    const c = makeCollection()
    const report = { ...c.report[0], 覆盖地块: 'A01、A03' } as EntryRow
    const r = scopeMatches(c.task_assign[0], report)
    expect(r.matches).toBe(false)
    expect(r.reason).toContain('覆盖地块')
  })
})

describe('在线签发与唯一回执', () => {
  it('有资格在线签发：申请成立并生成唯一正式回执，报告记录正式签发人', () => {
    const c = makeCollection()
    const { outcome, collection } = submitSign(c, {
      user: '李四',
      deviceId: DEVICE,
      reportId: REPORT_ID,
      taskId: TASK_ID,
      offline: false,
    })
    expect(outcome.ok).toBe(true)
    expect(collection.sign_apply).toHaveLength(1)
    expect(collection.sign_apply[0].status).toBe(APPLY_ESTABLISHED)
    expect(collection.sign_receipt).toHaveLength(1)
    expect(collection.sign_receipt[0].status).toBe(RECEIPT_VALID)
    expect(collection.sign_receipt[0]['正式签发人']).toBe('李四')
    expect(collection.report[0]['正式签发人']).toBe('李四')
  })

  it('无资格人员在线签发被拒绝，且不产生申请或回执', () => {
    const c = makeCollection()
    const { outcome, collection } = submitSign(c, {
      user: '王五',
      deviceId: DEVICE,
      reportId: REPORT_ID,
      taskId: TASK_ID,
      offline: false,
    })
    expect(outcome.ok).toBe(false)
    expect(collection.sign_apply).toHaveLength(0)
    expect(collection.sign_receipt).toHaveLength(0)
  })

  it('同一批次重复在线签发按幂等处理，仍只有一个有效回执', () => {
    const c = makeCollection()
    const first = submitSign(c, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: false })
    expect(first.outcome.ok).toBe(true)
    const second = submitSign(first.collection, {
      user: '李四',
      deviceId: 'DEVICE-OTHER',
      reportId: REPORT_ID,
      taskId: TASK_ID,
      offline: false,
    })
    expect(second.outcome.ok).toBe(true)
    expect(second.outcome.message).toContain('幂等')
    expect(second.collection.sign_receipt.filter((r) => r.status === RECEIPT_VALID)).toHaveLength(1)
  })
})

describe('现场离线签发与重放', () => {
  it('离线只登记待重放申请，不生成回执；同设备重复离线签发幂等复用', () => {
    const c = makeCollection()
    const first = submitSign(c, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    expect(first.outcome.ok).toBe(true)
    expect(first.collection.sign_apply[0].status).toBe(APPLY_REPLAY_PENDING)
    expect(first.collection.sign_receipt).toHaveLength(0)
    const second = submitSign(first.collection, {
      user: '李四',
      deviceId: DEVICE,
      reportId: REPORT_ID,
      taskId: TASK_ID,
      offline: true,
    })
    expect(second.collection.sign_apply).toHaveLength(1)
    expect(second.outcome.message).toContain('不会重复登记')
  })

  it('待重放申请由有资格的接班人重放成立，且只产生一个回执', () => {
    const c0 = makeCollection()
    const offline = submitSign(c0, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    const handed = confirmHandover(offline.collection, TASK_ID, '王五').collection
    const replayed = replaySign(handed, offline.outcome.applyId as number, '王五')
    expect(replayed.outcome.ok).toBe(true)
    expect(replayed.collection.sign_apply[0].status).toBe(APPLY_ESTABLISHED)
    expect(replayed.collection.sign_receipt).toHaveLength(1)
    expect(replayed.collection.sign_receipt[0]['正式签发人']).toBe('王五')
    // 发起人与正式签发人分别留痕
    expect(replayed.collection.sign_apply[0]['发起人']).toBe('李四')
    expect(replayed.collection.sign_apply[0]['正式签发人']).toBe('王五')
  })

  it('重放时旧签发已成立（已有回执）：新申请判冲突，不新增回执，可按旧回执收尾', () => {
    const c0 = makeCollection()
    // 锁屏遗留的待重放申请在旧回执成立之前就已落在手机上
    const offline = submitSign(c0, {
      user: '李四',
      deviceId: 'DEVICE-LOCKED',
      reportId: REPORT_ID,
      taskId: TASK_ID,
      offline: true,
    })
    // 旧负责人的另一条在线签发其实已经成立（同批次回执已存在）
    const online = submitSign(offline.collection, {
      user: '李四',
      deviceId: 'DEVICE-MOBILE-01',
      reportId: REPORT_ID,
      taskId: TASK_ID,
      offline: false,
    })
    const handed = confirmHandover(online.collection, TASK_ID, '王五').collection
    const result = replaySign(handed, offline.outcome.applyId as number, '王五')
    expect(result.outcome.ok).toBe(false)
    expect(result.collection.sign_apply.find((a) => Number(a.id) === offline.outcome.applyId)?.status).toBe(APPLY_CONFLICT)
    expect(result.collection.sign_receipt.filter((r) => r.status === RECEIPT_VALID)).toHaveLength(1)
    // 旧回执有效，任务可直接按它收尾
    const closed = closeTask(result.collection, TASK_ID)
    expect(closed.outcome.ok).toBe(true)
    expect(closed.collection.task_assign[0]['关联回执']).toBe('SIGN-R-0001')
  })

  it('重放时接班人已无资格（交接给他人）：申请置未生效，不产生回执', () => {
    const c0 = makeCollection()
    const offline = submitSign(c0, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    const handed = confirmHandover(offline.collection, TASK_ID, '赵六').collection
    const result = replaySign(handed, offline.outcome.applyId as number, '王五')
    expect(result.outcome.ok).toBe(false)
    expect(result.collection.sign_apply[0].status).toBe(APPLY_FAILED)
    expect(result.collection.sign_receipt).toHaveLength(0)
  })

  it('恢复补发申请后可由有资格的接班人再次重放成立', () => {
    const c0 = makeCollection()
    const offline = submitSign(c0, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    const handed = confirmHandover(offline.collection, TASK_ID, '赵六').collection
    const failed = replaySign(handed, offline.outcome.applyId as number, '王五')
    expect(failed.collection.sign_apply[0].status).toBe(APPLY_FAILED)
    const resumed = resumeApplication(failed.collection, offline.outcome.applyId as number)
    expect(resumed.outcome.ok).toBe(true)
    expect(resumed.collection.sign_apply[0].status).toBe(APPLY_REPLAY_PENDING)
    // 真正的接班人赵六继续办理
    const replayed = replaySign(resumed.collection, offline.outcome.applyId as number, '赵六')
    expect(replayed.outcome.ok).toBe(true)
    expect(replayed.collection.sign_receipt).toHaveLength(1)
  })

  it('已成立或待重放的申请不能恢复', () => {
    const c0 = makeCollection()
    const offline = submitSign(c0, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    const r = resumeApplication(offline.collection, offline.outcome.applyId as number)
    expect(r.outcome.ok).toBe(false)
  })

  it('离线重放多次，同一份报告只留下一个正式签发回执', () => {
    const c0 = makeCollection()
    const a1 = submitSign(c0, { user: '李四', deviceId: 'D1', reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    const a2 = submitSign(a1.collection, { user: '李四', deviceId: 'D2', reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    expect(a2.collection.sign_apply).toHaveLength(2)
    const handed = confirmHandover(a2.collection, TASK_ID, '王五').collection
    const r1 = replaySign(handed, 1, '王五')
    const r2 = replaySign(r1.collection, 2, '王五')
    expect(r1.outcome.ok).toBe(true)
    expect(r2.collection.sign_apply[1].status).toBe(APPLY_CONFLICT)
    expect(r2.collection.sign_receipt.filter((x) => x.status === RECEIPT_VALID)).toHaveLength(1)
  })
})

describe('任务派发收尾挂起', () => {
  it('没有有效回执时收尾被挂起', () => {
    const c = makeCollection()
    const r = closeTask(c, TASK_ID)
    expect(r.outcome.ok).toBe(false)
    expect(r.outcome.message).toContain('签发回执')
    expect(r.collection.task_assign[0]['完成状态']).toBe('进行中')
  })

  it('回执关联且范围匹配后才允许收尾，并回写关联回执', () => {
    const c0 = makeCollection()
    const signed = submitSign(c0, { user: '李四', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: false })
    const closed = closeTask(signed.collection, TASK_ID)
    expect(closed.outcome.ok).toBe(true)
    expect(closed.collection.task_assign[0]['完成状态']).toBe('已收尾')
    expect(closed.collection.task_assign[0]['关联回执']).toContain('SIGN-R')
  })

  it('回执地块与任务实际地块不一致时收尾被拦截', () => {
    const c0 = makeCollection({
      report: [row(10, '草稿', {
        登记编号: 'REPO-0001',
        批次编号: 'BATCH-1',
        覆盖地块: 'A01、A03',
        负责人: '李四',
        备注说明: '',
      })],
    })
    // 手工放一个地块不匹配的回执
    const badReceipt = row(1, RECEIPT_VALID, {
      回执编号: 'SIGN-R-0001',
      批次编号: 'BATCH-1',
      关联任务: 'TASK-0001',
      关联报告: 'REPO-0001',
      覆盖地块: 'A01、A03',
      正式签发人: '李四',
    })
    const c1 = { ...c0, sign_receipt: [badReceipt] }
    const r = closeTask(c1, TASK_ID)
    expect(r.outcome.ok).toBe(false)
    expect(r.outcome.message).toContain('覆盖地块')
  })
})

describe('草稿修改者与正式签发者分别可追溯', () => {
  it('草稿修改留痕修改人，不影响后续由另一人正式签发', () => {
    const c0 = makeCollection()
    const edited = markDraftEditor(c0, REPORT_ID, '张三')
    expect(edited.outcome.ok).toBe(true)
    expect(edited.collection.report[0]['草稿修改人']).toBe('张三')
    const handed = confirmHandover(edited.collection, TASK_ID, '王五').collection
    const signed = submitSign(handed, { user: '王五', deviceId: DEVICE, reportId: REPORT_ID, taskId: TASK_ID, offline: false })
    expect(signed.collection.report[0]['草稿修改人']).toBe('张三')
    expect(signed.collection.report[0]['正式签发人']).toBe('王五')
    expect(signed.collection.report[0]['草稿修改人']).not.toBe(signed.collection.report[0]['正式签发人'])
  })

  it('非草稿状态不允许修改留痕', () => {
    const c = makeCollection({ report: [{ ...makeCollection().report[0], status: '已确认' }] })
    expect(markDraftEditor(c, REPORT_ID, '张三').outcome.ok).toBe(false)
  })
})

describe('批次全链路追溯', () => {
  it('能回查发起人、正式签发人和没生效申请的接手人', () => {
    const c0 = makeCollection()
    // 李四在两台设备离线发起
    const a1 = submitSign(c0, { user: '李四', deviceId: 'D1', reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    const a2 = submitSign(a1.collection, { user: '李四', deviceId: 'D2', reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    // 交接给王五
    const handed = confirmHandover(a2.collection, TASK_ID, '王五').collection
    // 第一条重放成立
    const r1 = replaySign(handed, 1, '王五')
    // 第二条冲突（同批次已有回执）
    const r2 = replaySign(r1.collection, 2, '王五')
    const trace = traceBatch(r2.collection, 'BATCH-1')
    expect(trace.发起人).toEqual(['李四'])
    expect(trace.正式签发人).toEqual(['王五'])
    expect(trace.未生效申请的接手人).toEqual(['王五'])
    expect(trace.有效回执).not.toBeNull()
    expect(trace.有效回执?.['回执编号']).toContain('SIGN-R')
  })

  it('没有有效回执时追溯结果明确为空', () => {
    const trace = traceBatch(makeCollection(), 'BATCH-1')
    expect(trace.有效回执).toBeNull()
    expect(trace.正式签发人).toEqual([])
  })
})
