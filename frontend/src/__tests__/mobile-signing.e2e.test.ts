/**
 * 移动签发端到端场景测试：
 * 在同一台手机上让原负责人的签发页锁屏丢失回执，再从任务派发切到接班人办理签发和收尾，
 * 最后恢复原申请；断言全流程只有一个有效签发回执，且发起人、正式签发人、未生效接手人均可回查。
 * 数据经过与移动页相同的 localStorage 适配层（mobile-store）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { STORAGE_KEY } from '@/data/storage-key'
import { SEED_ROWS } from '@/data/seed'
import { loadCollection, persistCollection } from '@/data/mobile-store'
import {
  APPLY_CONFLICT,
  APPLY_ESTABLISHED,
  RECEIPT_VALID,
  closeTask,
  confirmHandover,
  replaySign,
  resumeApplication,
  submitSign,
  traceBatch,
} from '@/domain/signing'

const PHONE = 'DEVICE-MOBILE-01'
const TASK_ID = 1 // TASK-0001 / BATCH-2026Q3
const REPORT_ID = 4 // REPO-0004，同一批次的草稿报告

function seed() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(structuredClone(SEED_ROWS)))
}

describe('移动签发完整交接场景', () => {
  beforeEach(seed)

  it('锁屏丢回执→接班人接手签发收尾→恢复原申请，最终只有一个有效回执且链路可追溯', () => {
    // 0. 初始：原负责人李四已有一条锁屏遗留的待重放申请（种子数据 SIGN-A-0002），尚无回执
    let c = loadCollection()
    const seedApply = c.sign_apply.find((a) => a['申请编号'] === 'SIGN-A-0002')
    expect(seedApply?.status).toBe('待重放')
    expect(c.sign_receipt.filter((r) => r.status === RECEIPT_VALID && r['批次编号'] === 'BATCH-2026Q3')).toHaveLength(0)

    // 1. 原负责人在手机上再次现场离线签发（幂等：同设备同批次复用待重放申请）
    const again = submitSign(c, { user: '李四', deviceId: PHONE, reportId: REPORT_ID, taskId: TASK_ID, offline: true })
    expect(again.outcome.ok).toBe(true)
    c = again.collection
    persistCollection(c)
    expect(loadCollection().sign_apply.filter((a) => a['批次编号'] === 'BATCH-2026Q3' && a.status === '待重放')).toHaveLength(1)

    // 2. 模拟「旧签发其实已经成立」：另一设备在线签发先一步生成回执（重开补发时两人签发冲突的根因）
    c = loadCollection()
    const online = submitSign(c, { user: '李四', deviceId: 'DEVICE-MOBILE-02', reportId: REPORT_ID, taskId: TASK_ID, offline: false })
    expect(online.outcome.ok).toBe(true)
    c = online.collection
    persistCollection(c)

    // 3. 从任务派发切到接班人：接班人凭接手信息确认归属
    c = loadCollection()
    const handover = confirmHandover(c, TASK_ID, '王五')
    expect(handover.outcome.ok).toBe(true)
    c = handover.collection
    persistCollection(c)

    // 4. 接班人重放原负责人锁屏遗留的申请：检测到旧回执已成立，判冲突，不产生第二个回执
    c = loadCollection()
    const replay = replaySign(c, Number(seedApply!.id), '王五')
    expect(replay.outcome.ok).toBe(false)
    expect(replay.outcome.message).toContain('冲突')
    c = replay.collection
    persistCollection(c)
    expect(c.sign_apply.find((a) => Number(a.id) === Number(seedApply!.id))?.status).toBe(APPLY_CONFLICT)
    expect(c.sign_receipt.filter((r) => r.status === RECEIPT_VALID && r['批次编号'] === 'BATCH-2026Q3')).toHaveLength(1)

    // 5. 任务派发凭既有有效回执办理该批收尾
    c = loadCollection()
    const closed = closeTask(c, TASK_ID)
    expect(closed.outcome.ok).toBe(true)
    c = closed.collection
    persistCollection(c)
    const task = loadCollection().task_assign.find((t) => Number(t.id) === TASK_ID)!
    expect(task['完成状态']).toBe('已收尾')
    expect(task['关联回执']).toBe('SIGN-R-0002')

    // 6. 恢复原申请：冲突申请重新打开为待重放，再由接班人重放，仍因回执存在而再次冲突
    c = loadCollection()
    const resumed = resumeApplication(c, Number(seedApply!.id))
    expect(resumed.outcome.ok).toBe(true)
    c = resumed.collection
    persistCollection(c)
    const replayAgain = replaySign(loadCollection(), Number(seedApply!.id), '王五')
    expect(replayAgain.outcome.ok).toBe(false)
    persistCollection(replayAgain.collection)

    // 7. 最终断言：同一份报告（同批次）只有一个有效回执
    const finalC = loadCollection()
    expect(finalC.sign_receipt.filter((r) => r.status === RECEIPT_VALID && r['批次编号'] === 'BATCH-2026Q3')).toHaveLength(1)
    const receipt = finalC.sign_receipt.find((r) => r.status === RECEIPT_VALID && r['批次编号'] === 'BATCH-2026Q3')!
    expect(receipt['正式签发人']).toBe('李四')

    // 8. 全链路追溯：发起人、正式签发人、没生效申请的接手人分别可查
    const trace = traceBatch(finalC, 'BATCH-2026Q3')
    expect(trace.发起人).toContain('李四')
    expect(trace.正式签发人).toEqual(['李四'])
    expect(trace.未生效申请的接手人).toContain('王五')
    expect(trace.有效回执?.['回执编号']).toBe(receipt['回执编号'])

    // 9. 草稿修改人与正式签发人分别留痕
    const report = finalC.report.find((r) => Number(r.id) === REPORT_ID)!
    expect(report['草稿修改人']).toBeTruthy()
    expect(report['正式签发人']).toBe('李四')
  })

  it('旧签发未成立时，接班人可直接重放待重放申请并完成收尾', () => {
    // 种子里只有待重放申请、没有同批次回执的情形
    let c = loadCollection()
    const handover = confirmHandover(c, TASK_ID, '王五')
    c = handover.collection
    persistCollection(c)

    c = loadCollection()
    const applyId = Number(c.sign_apply.find((a) => a['申请编号'] === 'SIGN-A-0002')!.id)
    const replay = replaySign(c, applyId, '王五')
    expect(replay.outcome.ok).toBe(true)
    expect(replay.collection.sign_apply[0].status).toBe(APPLY_ESTABLISHED)
    c = replay.collection
    persistCollection(c)

    const closed = closeTask(loadCollection(), TASK_ID)
    expect(closed.outcome.ok).toBe(true)
    persistCollection(closed.collection)

    const finalC = loadCollection()
    expect(finalC.sign_receipt.filter((r) => r.status === RECEIPT_VALID)).toHaveLength(2) // 种子 Q2 回执 + 本批新回执
    const batchReceipt = finalC.sign_receipt.find((r) => r['批次编号'] === 'BATCH-2026Q3' && r.status === RECEIPT_VALID)!
    expect(batchReceipt['正式签发人']).toBe('王五')
    const trace = traceBatch(finalC, 'BATCH-2026Q3')
    expect(trace.发起人).toEqual(['李四'])
    expect(trace.正式签发人).toEqual(['王五'])
  })
})
