/**
 * 移动签发页组件挂载与交互冒烟测试：
 * 验证 localStorage 播种后页面正确渲染，锁屏、身份切换、离线签发、重放、追溯等交互可工作。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import MobileSignView from '@/views/MobileSignView.vue'
import { STORAGE_KEY } from '@/data/storage-key'
import { SEED_ROWS } from '@/data/seed'
import { APPLY_REPLAY_PENDING } from '@/domain/signing'

function seed() {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(structuredClone(SEED_ROWS)))
}

/** 挂载并等待 onMounted 中的本地数据读取完成。 */
async function mountPage() {
  const wrapper = mount(MobileSignView)
  await wrapper.vm.$nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await wrapper.vm.$nextTick()
  return wrapper
}

describe('MobileSignView 组件', () => {
  beforeEach(seed)

  it('挂载后渲染任务、待重放申请与无回执提示', async () => {
    const wrapper = await mountPage()
    expect(wrapper.find('[data-testid="mobile-sign"]').exists()).toBe(true)
    // 种子中的待重放申请被渲染
    expect(wrapper.text()).toContain('SIGN-A-0002')
    expect(wrapper.text()).toContain(APPLY_REPLAY_PENDING)
    // 当前批次 BATCH-2026Q3 初始没有有效回执
    expect(wrapper.find('[data-testid="valid-receipt-hint"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('本批尚无有效正式签发回执')
  })

  it('模拟锁屏后显示锁屏遮罩，解锁后恢复', async () => {
    const wrapper = await mountPage()
    expect(wrapper.find('[data-testid="lock-mask"]').exists()).toBe(false)
    await wrapper.get('[data-testid="lock-screen"]').trigger('click')
    expect(wrapper.find('[data-testid="lock-mask"]').exists()).toBe(true)
    await wrapper.get('[data-testid="unlock-screen"]').trigger('click')
    expect(wrapper.find('[data-testid="lock-mask"]').exists()).toBe(false)
  })

  it('无资格人员签发按钮禁用，切到原负责人后可离线签发且不产生回执', async () => {
    const wrapper = await mountPage()
    const disabled = () => wrapper.get('[data-testid="submit-sign"]').attributes('disabled')
    // 默认当前用户李四（任务 TASK-0001 原负责人），有资格
    expect(disabled()).toBeUndefined()
    // 切到无关人员赵六：无资格，按钮禁用
    await wrapper.get('[data-testid="user-赵六"]').trigger('click')
    expect(disabled()).toBeDefined()
    expect(wrapper.text()).toContain('只能查看草稿')
    // 切回李四，离线签发（种子已有同设备待重放申请，幂等复用，不新增）
    await wrapper.get('[data-testid="user-李四"]').trigger('click')
    await wrapper.get('[data-testid="submit-sign"]').trigger('click')
    expect(wrapper.get('[data-testid="mobile-notice"]').text()).toContain('不会重复登记')
  })

  it('接班人交接确认后重放成立回执并可办理收尾，追溯信息完整', async () => {
    const wrapper = await mountPage()
    // 切换到接班人王五并确认接手
    await wrapper.get('[data-testid="user-王五"]').trigger('click')
    await wrapper.get('[data-testid="handover"]').trigger('click')
    expect(wrapper.get('[data-testid="mobile-notice"]').text()).toContain('取得本批签发资格')
    // 重放种子里的待重放申请 SIGN-A-0002（id=2）
    await wrapper.get('[data-testid="replay-2"]').trigger('click')
    expect(wrapper.get('[data-testid="mobile-notice"]').text()).toContain('重放成功')
    expect(wrapper.get('[data-testid="valid-receipt-hint"]').text()).toContain('王五')
    // 办理收尾
    await wrapper.get('[data-testid="close-task"]').trigger('click')
    expect(wrapper.get('[data-testid="mobile-notice"]').text()).toContain('完成收尾')
    // 追溯
    await wrapper.get('[data-testid="trace"]').trigger('click')
    const trace = wrapper.get('[data-testid="trace-result"]').text()
    expect(trace).toContain('李四') // 发起人
    expect(trace).toContain('王五') // 正式签发人
  })
})
