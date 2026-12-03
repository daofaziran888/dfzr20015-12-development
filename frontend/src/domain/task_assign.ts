import type { EntryRow } from '@/data/types'

export const MODULE = 'task_assign'
export const ENTITY = '巡检任务'
export const NAME = '任务派发'
export const OPERATION_TERM = "领取任务"
export const FIELDS = ["任务内容", "执行人员", "截止日期", "完成状态", "批次编号", "覆盖地块", "交接确认状态", "接班人", "关联回执", "登记编号", "负责人", "生效版本", "备注说明"]
export const REQUIRED_FIELDS = ["任务内容", "执行人员", "截止日期", "批次编号", "覆盖地块"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"领取任务": "已确认", "提交确认": "待确认", "办理收尾": "已确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  return REQUIRED_FIELDS.filter((field) => !values[field]?.trim())
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
