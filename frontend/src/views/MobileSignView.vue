<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { loadCollection, persistCollection } from '@/data/mobile-store'
import type { EntryRow } from '@/data/types'
import {
  APPLY_CONFLICT,
  APPLY_ESTABLISHED,
  APPLY_FAILED,
  APPLY_REPLAY_PENDING,
  HANDOVER_CONFIRMED,
  closeTask,
  confirmHandover,
  findValidReceipt,
  markDraftEditor,
  replaySign,
  reportAccess,
  resumeApplication,
  scopeMatches,
  signingEligibility,
  submitSign,
  traceBatch,
  type SigningCollection,
} from '@/domain/signing'

const deviceId = ref('DEVICE-MOBILE-01')
const currentUser = ref('李四')
const users = ['李四', '王五', '赵六', '张三']
const selectedTaskId = ref<number | null>(null)
const locked = ref(false)
const notice = ref('')
const noticeKind = ref<'ok' | 'err'>('ok')
const offline = ref(true)
const collection = ref<SigningCollection>({ task_assign: [], report: [], sign_apply: [], sign_receipt: [] })
const traceBatchNo = ref('')
const traceResult = ref<ReturnType<typeof traceBatch> | null>(null)

onMounted(refresh)

function refresh() {
  collection.value = loadCollection()
  if (selectedTaskId.value === null && collection.value.task_assign.length) {
    selectedTaskId.value = Number(collection.value.task_assign[0].id)
  }
}

function persist(next: SigningCollection) {
  persistCollection(next)
  refresh()
}

function flash(message: string, ok = true) {
  notice.value = message
  noticeKind.value = ok ? 'ok' : 'err'
}

const currentTask = computed<EntryRow | undefined>(() =>
  collection.value.task_assign.find((row) => Number(row.id) === selectedTaskId.value),
)

const currentReport = computed<EntryRow | undefined>(() =>
  collection.value.report.find((row) => String(row['关联任务']) === String(currentTask.value?.['登记编号'] ?? '')),
)

const eligibility = computed(() =>
  currentTask.value ? signingEligibility(currentTask.value, currentUser.value) : { eligible: false, reason: '请选择巡检任务' },
)

const access = computed(() => reportAccess(collection.value, currentTask.value, currentUser.value))

const scope = computed(() =>
  currentTask.value && currentReport.value
    ? scopeMatches(currentTask.value, currentReport.value)
    : { matches: false, reason: '缺少任务或报告' },
)

const validReceipt = computed(() =>
  currentTask.value ? findValidReceipt(collection.value, String(currentTask.value['批次编号'] ?? '')) : null,
)

const batchApplies = computed(() =>
  currentTask.value
    ? collection.value.sign_apply.filter((row) => row['批次编号'] === currentTask.value!['批次编号'])
    : [],
)

function switchUser(name: string) {
  currentUser.value = name
  traceResult.value = null
  flash(`已切换为 ${name}（同一台手机：${deviceId.value}）`)
}

/** 模拟手机锁屏：当前页面上的回执提示丢失，但本地数据未被清除。 */
function lockScreen() {
  locked.value = true
  notice.value = ''
}

function unlockScreen() {
  locked.value = false
  flash('手机已解锁：待重放申请与已成立回执仍保存在本机，可继续办理')
}

function doHandover() {
  if (!currentTask.value) return
  const { outcome, collection: next } = confirmHandover(collection.value, Number(currentTask.value.id), currentUser.value)
  persist(next)
  flash(outcome.message, outcome.ok)
}

function doOfflineSign() {
  if (!currentTask.value || !currentReport.value) return
  const { outcome, collection: next } = submitSign(collection.value, {
    user: currentUser.value,
    deviceId: deviceId.value,
    reportId: Number(currentReport.value.id),
    taskId: Number(currentTask.value.id),
    offline: offline.value,
  })
  persist(next)
  flash(outcome.message, outcome.ok)
}

function doReplay(applyId: number) {
  const { outcome, collection: next } = replaySign(collection.value, applyId, currentUser.value)
  persist(next)
  flash(outcome.message, outcome.ok)
}

function doResume(applyId: number) {
  const { outcome, collection: next } = resumeApplication(collection.value, applyId)
  persist(next)
  flash(outcome.message, outcome.ok)
}

function doClose() {
  if (!currentTask.value) return
  const { outcome, collection: next } = closeTask(collection.value, Number(currentTask.value.id))
  persist(next)
  flash(outcome.message, outcome.ok)
}

function doEditDraft() {
  if (!currentReport.value) return
  const { outcome, collection: next } = markDraftEditor(collection.value, Number(currentReport.value.id), currentUser.value)
  persist(next)
  flash(outcome.message, outcome.ok)
}

function doTrace() {
  if (!currentTask.value) return
  traceBatchNo.value = String(currentTask.value['批次编号'])
  traceResult.value = traceBatch(collection.value, traceBatchNo.value)
}

const statusClass = (status: string) => ({
  [APPLY_REPLAY_PENDING]: 'tag tag-pending',
  [APPLY_ESTABLISHED]: 'tag tag-ok',
  [APPLY_CONFLICT]: 'tag tag-conflict',
  [APPLY_FAILED]: 'tag tag-dead',
}[status] ?? 'tag')
</script>

<template>
  <section class="phone" data-testid="mobile-sign">
    <header class="phone-head">
      <div>
        <h1>巡检报告移动签发</h1>
        <p>同一台手机切换原负责人与接班人，凭任务派发的交接确认办理本批签发与收尾。</p>
      </div>
      <button v-if="!locked" class="btn ghost" type="button" data-testid="lock-screen" @click="lockScreen">模拟手机锁屏</button>
      <button v-else class="btn warn" type="button" data-testid="unlock-screen" @click="unlockScreen">解锁手机（回执提示曾丢失）</button>
    </header>

    <div v-if="locked" class="lock-mask" data-testid="lock-mask">
      <strong>手机已锁屏</strong>
      <p>原负责人签发页上的回执提示随锁屏丢失；解锁后可重开补发申请或由接班人继续办理。</p>
      <button class="btn" type="button" @click="unlockScreen">解锁继续</button>
    </div>

    <div class="card">
      <h2>1. 身份与设备</h2>
      <p class="hint">设备：{{ deviceId }}（模拟同一台手机）</p>
      <div class="user-row">
        <button
          v-for="name in users"
          :key="name"
          type="button"
          class="chip"
          :class="{ active: currentUser === name }"
          :data-testid="`user-${name}`"
          @click="switchUser(name)"
        >
          {{ name }}
        </button>
      </div>
      <p class="hint" :class="eligibility.eligible ? 'ok-text' : 'err-text'">{{ access.reason }}</p>
    </div>

    <div class="card">
      <h2>2. 选择本批巡检任务</h2>
      <select v-model.number="selectedTaskId" data-testid="task-select">
        <option v-for="task in collection.task_assign" :key="task.id" :value="Number(task.id)">
          {{ task['登记编号'] }} · {{ task['批次编号'] }} · {{ task['任务内容'] }}
        </option>
      </select>
      <dl v-if="currentTask" class="meta">
        <div><dt>批次编号</dt><dd>{{ currentTask['批次编号'] }}</dd></div>
        <div><dt>实际地块</dt><dd>{{ currentTask['覆盖地块'] }}</dd></div>
        <div><dt>原负责人</dt><dd>{{ currentTask['负责人'] }}</dd></div>
        <div><dt>交接状态</dt><dd>{{ currentTask['交接确认状态'] || '待交接' }}</dd></div>
        <div><dt>接班人</dt><dd>{{ currentTask['接班人'] || '—' }}</dd></div>
        <div><dt>完成状态</dt><dd>{{ currentTask['完成状态'] }}</dd></div>
      </dl>
    </div>

    <div class="card" v-if="currentReport">
      <h2>3. 核对签发范围与草稿</h2>
      <dl class="meta">
        <div><dt>报告编号</dt><dd>{{ currentReport['登记编号'] }}（{{ currentReport.status }}）</dd></div>
        <div><dt>报告批次</dt><dd>{{ currentReport['批次编号'] }}</dd></div>
        <div><dt>覆盖地块</dt><dd>{{ currentReport['覆盖地块'] }}</dd></div>
        <div><dt>草稿修改人</dt><dd>{{ currentReport['草稿修改人'] || '—' }}</dd></div>
        <div><dt>正式签发人</dt><dd>{{ currentReport['正式签发人'] || '—' }}</dd></div>
      </dl>
      <p class="hint" :class="scope.matches ? 'ok-text' : 'err-text'">
        范围核对：{{ scope.reason }}
      </p>
      <div class="actions">
        <button class="btn ghost" type="button" data-testid="edit-draft" :disabled="!eligibility.eligible && currentReport.status === '草稿'" @click="doEditDraft">
          记录草稿修改人
        </button>
        <button class="btn ghost" type="button" data-testid="handover" :disabled="currentTask?.['交接确认状态'] === HANDOVER_CONFIRMED" @click="doHandover">
          交接确认（接班人接手）
        </button>
      </div>
    </div>

    <div class="card">
      <h2>4. 手机签发本批报告</h2>
      <label class="switch-line">
        <input v-model="offline" type="checkbox" data-testid="offline-flag" />
        现场离线签发（先落待重放申请，联网后重放成立回执）
      </label>
      <div class="actions">
        <button class="btn primary" type="button" data-testid="submit-sign" :disabled="!eligibility.eligible" @click="doOfflineSign">
          {{ offline ? '现场离线签发' : '在线签发' }}
        </button>
        <button class="btn" type="button" data-testid="close-task" @click="doClose">办理批次收尾</button>
      </div>
      <p v-if="validReceipt" class="hint ok-text" data-testid="valid-receipt-hint">
        本批有效回执：{{ validReceipt['回执编号'] }} · 正式签发人 {{ validReceipt['正式签发人'] }} · 设备 {{ validReceipt['签发设备'] }}
      </p>
      <p v-else class="hint err-text">本批尚无有效正式签发回执，任务派发不能收尾。</p>
    </div>

    <div class="card">
      <h2>5. 本批签发申请与重放</h2>
      <p class="hint">同一份报告无论重放多少次，只保留一个有效回执；冲突/未生效申请可恢复为待重放后由有资格的接班人继续办理。</p>
      <ul class="apply-list">
        <li v-for="apply in batchApplies" :key="apply.id" :data-testid="`apply-${apply.id}`">
          <div class="apply-head">
            <strong>{{ apply['申请编号'] }}</strong>
            <span :class="statusClass(apply.status)">{{ apply.status }}</span>
          </div>
          <p class="hint">
            发起人 {{ apply['发起人'] }} · 设备 {{ apply['设备标识'] }} · 正式签发人 {{ apply['正式签发人'] || '—' }} · 交接接手人 {{ apply['交接接手人'] || '—' }}
          </p>
          <div class="actions">
            <button
              v-if="apply.status === APPLY_REPLAY_PENDING"
              class="btn small"
              type="button"
              :data-testid="`replay-${apply.id}`"
              @click="doReplay(Number(apply.id))"
            >
              重放签发
            </button>
            <button
              v-if="apply.status === APPLY_CONFLICT || apply.status === APPLY_FAILED"
              class="btn small ghost"
              type="button"
              :data-testid="`resume-${apply.id}`"
              @click="doResume(Number(apply.id))"
            >
              恢复补发申请
            </button>
          </div>
        </li>
        <li v-if="!batchApplies.length" class="hint">本批暂无签发申请。</li>
      </ul>
    </div>

    <div class="card">
      <h2>6. 批次全链路追溯</h2>
      <button class="btn ghost" type="button" data-testid="trace" @click="doTrace">回查发起人 / 正式签发人 / 未生效接手人</button>
      <dl v-if="traceResult" class="meta trace" data-testid="trace-result">
        <div><dt>批次编号</dt><dd>{{ traceResult.批次编号 }}</dd></div>
        <div><dt>发起人</dt><dd>{{ traceResult.发起人.join('、') || '—' }}</dd></div>
        <div><dt>正式签发人</dt><dd>{{ traceResult.正式签发人.join('、') || '—' }}</dd></div>
        <div><dt>没生效申请的接手人</dt><dd>{{ traceResult.未生效申请的接手人.join('、') || '—' }}</dd></div>
        <div><dt>有效回执</dt><dd>{{ traceResult.有效回执 ? traceResult.有效回执['回执编号'] : '无' }}</dd></div>
      </dl>
    </div>

    <p v-if="notice" class="notice" :class="noticeKind === 'err' ? 'err-text' : 'ok-text'" data-testid="mobile-notice">
      {{ notice }}
    </p>
  </section>
</template>
