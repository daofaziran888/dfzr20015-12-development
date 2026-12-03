import type { EntryRow } from '@/data/types'

export const MODULE = 'report'
export const ENTITY = '巡检报告'
export const NAME = '总结报告'
export const OPERATION_TERM = "生成报告"
export const FIELDS = ["报告周期", "覆盖地块", "问题汇总", "建议措施", "批次编号", "关联任务", "草稿修改人", "正式签发人", "登记编号", "负责人", "生效版本", "备注说明"]
export const REQUIRED_FIELDS = ["报告周期", "覆盖地块", "问题汇总", "批次编号", "关联任务"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"生成报告": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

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
