import type { EntryRow } from '@/data/types'
import { RECEIPT_VALID, SIGN_RECEIPT_MODULE } from './signing'

export const MODULE = SIGN_RECEIPT_MODULE
export const ENTITY = '签发回执'
export const NAME = '签发回执'
export const OPERATION_TERM = '登记回执'
export const FIELDS = [
  '回执编号',
  '批次编号',
  '关联任务',
  '关联报告',
  '覆盖地块',
  '正式签发人',
  '来源申请',
  '签发设备',
  '签发时间',
  '登记编号',
  '负责人',
  '生效版本',
  '备注说明',
]
export const REQUIRED_FIELDS = ['回执编号', '批次编号', '关联任务', '关联报告', '正式签发人']
export const STATUS_ORDER = ['有效', '已作废']
export const ACTION_RULES: Record<string, string> = { 登记回执: '有效', 作废回执: '已作废' }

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
    valid: rows.filter((row) => row.status === RECEIPT_VALID).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
