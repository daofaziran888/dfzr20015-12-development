/**
 * 移动签发页与主工作台共用同一份 localStorage（field-patrol:entries），
 * 这层只负责读写四个签发相关模块的行集合，所有业务判断都在 domain/signing.ts。
 */
import {
  SIGN_APPLY_MODULE,
  SIGN_RECEIPT_MODULE,
  TASK_MODULE,
  REPORT_MODULE,
  type SigningCollection,
} from '@/domain/signing'
import { STORAGE_KEY } from './storage-key'
import type { EntryRow } from './types'

function readAll(): Record<string, EntryRow[]> {
  if (typeof window === 'undefined' || !window.localStorage) return {}
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) return {}
  try {
    return JSON.parse(raw) as Record<string, EntryRow[]>
  } catch {
    return {}
  }
}

function writeAll(all: Record<string, EntryRow[]>): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
}

export function loadCollection(): SigningCollection {
  const all = readAll()
  return {
    task_assign: all[TASK_MODULE] ?? [],
    report: all[REPORT_MODULE] ?? [],
    sign_apply: all[SIGN_APPLY_MODULE] ?? [],
    sign_receipt: all[SIGN_RECEIPT_MODULE] ?? [],
  }
}

/** 把引擎返回的新集合整体落盘；未涉及的模块原样保留。 */
export function persistCollection(collection: SigningCollection): void {
  const all = readAll()
  all[TASK_MODULE] = collection.task_assign
  all[REPORT_MODULE] = collection.report
  all[SIGN_APPLY_MODULE] = collection.sign_apply
  all[SIGN_RECEIPT_MODULE] = collection.sign_receipt
  writeAll(all)
}
