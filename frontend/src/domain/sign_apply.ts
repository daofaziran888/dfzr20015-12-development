import type { EntryRow } from '@/data/types'
import {
  APPLY_CONFLICT,
  APPLY_ESTABLISHED,
  APPLY_FAILED,
  APPLY_REPLAY_PENDING,
  SIGN_APPLY_MODULE,
} from './signing'

export const MODULE = SIGN_APPLY_MODULE
export const ENTITY = '签发申请'
export const NAME = '签发申请'
export const OPERATION_TERM = '提交申请'
export const FIELDS = [
  '申请编号',
  '批次编号',
  '关联任务',
  '关联报告',
  '覆盖地块',
  '发起人',
  '设备标识',
  '正式签发人',
  '交接接手人',
  '登记编号',
  '负责人',
  '生效版本',
  '备注说明',
]
export const REQUIRED_FIELDS = ['申请编号', '批次编号', '关联任务', '关联报告', '发起人', '设备标识']
export const STATUS_ORDER = [APPLY_REPLAY_PENDING, APPLY_ESTABLISHED, APPLY_CONFLICT, APPLY_FAILED]
export const ACTION_RULES: Record<string, string> = {
  提交申请: APPLY_REPLAY_PENDING,
  重放签发: APPLY_ESTABLISHED,
  标记冲突: APPLY_CONFLICT,
  标记未生效: APPLY_FAILED,
}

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
    pendingReplay: rows.filter((row) => row.status === APPLY_REPLAY_PENDING).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}
