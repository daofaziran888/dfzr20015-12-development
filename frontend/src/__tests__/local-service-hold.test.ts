/**
 * 本地数据服务动作挂起（hold）规则测试：
 * 任务派发「办理收尾」必须在签发回执模块存在同批次「有效」回执时才放行。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { STORAGE_KEY } from '@/data/storage-key'
import { SEED_ROWS } from '@/data/seed'
import { listEntries, resetModule, runAction } from '@/api/local-service'

function seed() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(structuredClone(SEED_ROWS)))
}

describe('任务派发收尾 hold 规则', () => {
  beforeEach(seed)

  it('没有同批次有效回执时，办理收尾被挂起', () => {
    // TASK-0001 批次 BATCH-2026Q3 在种子数据中没有有效回执
    const result = runAction('task_assign', 1, '办理收尾')
    expect(result.ok).toBe(false)
    expect(result.message).toContain('签发回执')
    const task = listEntries('task_assign').items.find((row) => Number(row.id) === 1)!
    expect(task['完成状态']).toBe('进行中')
    expect(task['关联回执']).toBe('')
  })

  it('存在同批次有效回执时放行办理收尾', () => {
    // TASK-0002 批次 BATCH-2026Q2 在种子数据中已有有效回执 SIGN-R-0001
    const result = runAction('task_assign', 2, '办理收尾')
    expect(result.ok).toBe(true)
    const task = listEntries('task_assign').items.find((row) => Number(row.id) === 2)!
    expect(task.status).toBe('已确认')
  })

  it('未知动作仍按原规则拒绝，resetModule 可恢复种子数据', () => {
    const bad = runAction('task_assign', 1, '不存在的动作')
    expect(bad.ok).toBe(false)
    const reset = resetModule('task_assign')
    expect(reset.items).toHaveLength(SEED_ROWS.task_assign.length)
  })
})
