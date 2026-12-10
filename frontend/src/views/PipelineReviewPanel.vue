<template>
  <section class="review-workspace" data-testid="pipeline-review-panel" :data-run-no="runNo">
    <header class="rw-head">
      <div class="rw-title-block">
        <button class="btn ghost rw-back" type="button" data-testid="review-back" @click="emit('close')">
          ← 返回列表
        </button>
        <h3>
          流水线核验
          <span class="rw-run-no mono" data-testid="review-run-no">{{ runNo }}</span>
        </h3>
        <p class="rw-sub">
          依据一次流水线工作进入实际部署复查；受理后按运行编号续办，资源失败重开不另建发布记录。
        </p>
      </div>
      <div class="rw-head-actions">
        <span class="badge" :class="phaseClass" data-testid="review-phase">{{ phase }}</span>
        <button class="btn" type="button" data-testid="review-switch-run" @click="emit('switch')">
          切换运行编号
        </button>
      </div>
    </header>

    <div v-if="pipelineRow" class="rw-context">
      <span><label>触发人</label>{{ pipelineRow['触发人'] ?? '—' }}</span>
      <span><label>执行时长</label>{{ pipelineRow['执行时长'] ?? '—' }}</span>
      <span><label>流水线状态</label>{{ pipelineRow.status }}</span>
      <span><label>登记日期</label>{{ pipelineRow['登记日期'] ?? '—' }}</span>
    </div>
    <div v-else class="rw-context rw-context-miss" data-testid="review-pipeline-missing">
      未在流水线记录中找到运行编号 {{ runNo }}，仍可按该编号办理核验会话。
    </div>

    <p class="rw-continuity-note" data-testid="review-continuity-note">
      本次受理以运行编号 {{ runNo }} 为唯一续办键：刷新、资源失败后重开都继续原来那次被受理的运行；
      只有改选不同运行编号，才会产生另一条对应的部署验证记录。
    </p>

    <div v-if="notice" class="rw-notice" :class="notice.ok ? 'ok' : 'fail'" data-testid="review-message" role="status">
      {{ notice.text }}
    </div>

    <!-- 未受理：先受理，受理后才保存可续办的会话 -->
    <article v-if="!session.accepted" class="rw-card rw-accept-card" data-testid="review-accept-card">
      <div class="rw-card-head">
        <h4>受理本轮核验</h4>
        <span class="badge badge-gray">未受理</span>
      </div>
      <p>
        选定运行编号 <strong class="mono">{{ runNo }}</strong> 后复查功能已加载。受理即建立该运行的核验办理记录，
        后续复查项目进度、资源阻塞与恢复、结论退回与重新出具都会挂在同一次受理上。
      </p>
      <button class="btn primary" type="button" data-testid="review-accept" :disabled="busy" @click="onAccept">
        {{ busy ? '受理中…' : '受理核验（建立可续办记录）' }}
      </button>
    </article>

    <template v-else>
      <article class="rw-card" data-testid="review-session-card">
        <div class="rw-card-head">
          <h4>受理与资源状态</h4>
          <span class="badge badge-green" data-testid="review-accepted-at">
            核验已受理{{ session.acceptedAt ? ` · ${formatTime(session.acceptedAt)}` : '' }}
          </span>
        </div>

        <div v-if="!session.resourceAvailable" class="rw-banner rw-banner-warn" data-testid="review-resource-banner">
          <strong>后续资源迟到或暂时不可用。</strong>
          <span>{{ resourceReason || '发布更新造成环境、脚本入口或健康检查资源尚未就绪。' }}</span>
          <span class="rw-banner-hint">本次受理的运行与已完成项目均已保留，资源恢复后可从这里继续。</span>
          <button class="btn primary" type="button" data-testid="review-resource-recover" :disabled="busy" @click="onRecover">
            资源已恢复，继续核验
          </button>
        </div>
        <div v-else class="rw-banner rw-banner-ok" data-testid="review-resource-ready">
          后续资源当前可用，可继续办理依赖资源的复查项。
        </div>

        <div class="rw-resource-controls">
          <input
            v-model="resourceReason"
            class="rw-reason-input"
            type="text"
            data-testid="review-resource-reason"
            placeholder="资源迟到/不可用原因（可选，如：发布更新后健康检查端点未就绪）"
            :disabled="!session.resourceAvailable"
          />
          <button
            class="btn"
            type="button"
            data-testid="review-resource-fail"
            :disabled="busy || !session.resourceAvailable"
            @click="onResourceFail"
          >
            登记资源迟到/暂时不可用
          </button>
        </div>
      </article>

      <article class="rw-card" data-testid="review-checklist-card">
        <div class="rw-card-head">
          <h4>本轮复查项目</h4>
          <span class="rw-progress" data-testid="review-progress">
            已完成 {{ doneCount }}/{{ session.items.length }}
          </span>
          <button class="btn ghost" type="button" data-testid="review-complete-all" :disabled="busy" @click="onCompleteAll">
            可办项全部完成
          </button>
        </div>
        <ul class="rw-checklist" data-testid="review-checklist">
          <li
            v-for="item in session.items"
            :key="item.key"
            class="rw-check-item"
            :class="{ 'is-done': item.state === 'done', 'is-blocked': item.state === 'blocked' }"
            :data-testid="`review-check-item-${item.key}`"
            :data-state="item.state"
          >
            <label class="rw-check-label">
              <input
                type="checkbox"
                class="rw-checkbox"
                :data-testid="`review-item-${item.key}`"
                :checked="item.state === 'done'"
                :disabled="item.state === 'blocked'"
                @change="onToggle(item.key)"
              />
              <span class="rw-check-text">{{ item.label }}</span>
              <span v-if="item.resource" class="badge badge-blue rw-resource-tag">依赖后续资源</span>
            </label>
            <span class="badge" :class="stateBadgeClass(item.state)" :data-testid="`review-item-state-${item.key}`">
              {{ stateLabel(item.state) }}
            </span>
            <small v-if="item.detail" class="rw-item-detail">{{ item.detail }}</small>
          </li>
        </ul>
      </article>
    </template>

    <!-- 关联的部署验证结论：既有结果可查阅；被退回后在此重新出具 -->
    <article class="rw-card" data-testid="review-conclusion-card">
      <div class="rw-card-head">
        <h4>部署验证结论</h4>
        <span v-if="deployRow" class="badge" :class="deployRow.status === '已撤回' ? 'badge-red' : 'badge-green'" data-testid="review-linked-deploy-status">
          部署记录 #{{ deployRow.id }} · {{ deployRow.status }}
        </span>
        <span v-else class="badge badge-gray">尚未登记部署记录</span>
      </div>

      <div v-if="deployRow" class="rw-deploy-summary" data-testid="review-linked-deploy">
        <dl>
          <div><dt>部署环境</dt><dd>{{ deployRow['部署环境'] ?? '—' }}</dd></div>
          <div><dt>验证脚本</dt><dd class="mono">{{ deployRow['验证脚本'] ?? '—' }}</dd></div>
          <div><dt>通过标记</dt><dd>{{ deployRow['通过标记'] ?? '—' }}</dd></div>
          <div><dt>稿件标识</dt><dd class="mono">{{ deployRow['稿件标识'] ?? '—' }}</dd></div>
        </dl>
      </div>

      <div
        v-if="deployRow && deployRow.status === '已撤回'"
        class="rw-banner rw-banner-bad"
        data-testid="review-conclusion-returned"
      >
        <strong>已有部署结论已被退回。</strong>
        部署验证记录 #{{ deployRow.id }} 当前为「已撤回」；重新打开按实际可继续的状态办理，
        先前已完成的复查项目全部保留，完成剩余项目后可在下方重新出具结论（仍更新同一条记录）。
      </div>

      <form class="rw-conclusion-form" data-testid="review-conclusion-form" @submit.prevent="onIssue">
        <label class="rw-field">
          <span>部署环境</span>
          <select v-model="form.env" data-testid="review-conclusion-env">
            <option v-for="env in DEPLOY_ENVS" :key="env" :value="env">{{ env }}</option>
          </select>
        </label>
        <label class="rw-field">
          <span>验证脚本（.sh/.py/.js/.ts）</span>
          <input v-model="form.script" type="text" data-testid="review-conclusion-script" placeholder="health-check.sh" />
        </label>
        <label class="rw-field">
          <span>通过标记</span>
          <select v-model="form.mark" data-testid="review-conclusion-mark">
            <option v-for="mark in DEPLOY_MARKS" :key="mark" :value="mark">{{ mark }}</option>
          </select>
        </label>
        <label class="rw-field rw-field-wide">
          <span>结论备注</span>
          <input v-model="form.note" type="text" data-testid="review-conclusion-note" placeholder="本轮流水线核验结论备注（可选）" />
        </label>
        <div class="rw-conclusion-actions">
          <button class="btn primary" type="submit" data-testid="review-issue-conclusion" :disabled="busy">
            {{ busy ? '提交中…' : deployRow && deployRow.status === '已撤回' ? '重新出具部署结论' : '出具部署验证结论' }}
          </button>
          <span class="rw-upsert-hint" data-testid="review-upsert-hint">
            结论按运行编号 {{ runNo }} 对应同一条部署记录，不会因重开而新增
          </span>
        </div>
      </form>
    </article>

    <article v-if="session.events.length" class="rw-card" data-testid="review-events-card">
      <div class="rw-card-head"><h4>办理时间线</h4></div>
      <ol class="rw-events" data-testid="review-events">
        <li v-for="(event, index) in session.events" :key="`${event.at}-${index}`" :data-testid="`review-event-${index}`">
          <time class="mono">{{ formatTime(event.at) }}</time>
          <span>{{ event.message }}</span>
        </li>
      </ol>
    </article>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'

import { VALID_ENVS as DEPLOY_ENVS, VALID_MARKS as DEPLOY_MARKS } from '@/domain/deploy'
import type { ReviewItemState, ReviewPhase, ReviewSession } from '@/domain/pipeline-review'
import {
  acceptReviewRun,
  completeAllReviewItems,
  getReviewWorkspace,
  issueReviewConclusion,
  markReviewResourceUnavailable,
  markReviewResourcesRecovered,
  noteConclusionReturned,
  toggleReviewItem,
  type ReviewWorkspace,
} from '@/api/pipeline-review-service'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ runNo: string }>()
const emit = defineEmits<{
  (event: 'close'): void
  (event: 'switch'): void
}>()

const session = ref<ReviewSession>(emptySession(props.runNo))
const pipelineRow = ref<EntryRow | null>(null)
const deployRow = ref<EntryRow | null>(null)
const phase = ref<ReviewPhase>('未受理')
const notice = ref<{ ok: boolean; text: string } | null>(null)
const busy = ref(false)
const resourceReason = ref('')
const form = ref({ env: '测试环境', script: 'review-check.sh', mark: '通过', note: '' })

const doneCount = computed(() => session.value.items.filter((item) => item.state === 'done').length)
const phaseClass = computed(() => {
  switch (phase.value) {
    case '核验完成': return 'badge-green'
    case '结论已退回': return 'badge-red'
    case '资源待恢复': return 'badge-yellow'
    case '核验中': return 'badge-blue'
    default: return 'badge-gray'
  }
})

function emptySession(runNo: string): ReviewSession {
  return {
    runNo,
    pipelineId: null,
    accepted: false,
    acceptedAt: null,
    resourceAvailable: true,
    items: [],
    deployId: null,
    deployOwned: false,
    conclusion: null,
    createdAt: '',
    updatedAt: '',
    events: [],
  }
}

function formatTime(value: string | null | undefined): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function stateLabel(state: ReviewItemState): string {
  if (state === 'done') return '已完成'
  if (state === 'blocked') return '资源阻塞'
  return '待复查'
}

function stateBadgeClass(state: ReviewItemState): string {
  if (state === 'done') return 'badge-green'
  if (state === 'blocked') return 'badge-red'
  return 'badge-gray'
}

function syncFormFromDeploy(row: EntryRow | null) {
  if (row) {
    form.value.env = String(row['部署环境'] ?? form.value.env)
    form.value.script = String(row['验证脚本'] ?? form.value.script)
    form.value.mark = String(row['通过标记'] ?? form.value.mark)
    form.value.note = String(row['备注'] ?? '')
  }
}

function applyWorkspace(workspace: ReviewWorkspace, syncForm: boolean) {
  session.value = workspace.session
  pipelineRow.value = workspace.pipelineRow
  deployRow.value = workspace.deployRow
  phase.value = workspace.phase
  if (syncForm) syncFormFromDeploy(workspace.deployRow)
}

function refresh(syncForm = false) {
  let workspace = getReviewWorkspace(props.runNo)
  // 若部署结论已被外部退回，把退回事实同步进会话时间线（幂等），再取一次对账结果。
  if (workspace.persisted && workspace.deployRow && String(workspace.deployRow.status) === '已撤回') {
    noteConclusionReturned(props.runNo)
    workspace = getReviewWorkspace(props.runNo)
  }
  applyWorkspace(workspace, syncForm)
}

function showResult(result: { ok: boolean; message: string; session?: ReviewSession }) {
  notice.value = { ok: result.ok, text: result.message }
  if (result.session) {
    // 以服务端返回的会话为准，避免多一次存储读取的时序差异
    session.value = result.session
    phase.value = derivePhaseFromSession(result.session, deployRow.value)
  }
  refresh(false)
  // refresh 会用最新存储覆盖；上面的即时反馈先保证响应感
}

function derivePhaseFromSession(s: ReviewSession, row: EntryRow | null): ReviewPhase {
  if (!s.accepted) return '未受理'
  if (row && String(row.status) === '已撤回') return '结论已退回'
  if (!s.resourceAvailable) return '资源待恢复'
  if (s.conclusion && row && String(row.status) === '已确认' && s.items.every((i) => i.state === 'done')) {
    return '核验完成'
  }
  return '核验中'
}

async function runAction(action: () => { ok: boolean; message: string; session?: ReviewSession }) {
  busy.value = true
  notice.value = null
  try {
    const result = action()
    showResult(result)
  } catch (error) {
    notice.value = { ok: false, text: error instanceof Error ? error.message : '操作失败' }
  } finally {
    busy.value = false
  }
}

function onAccept() {
  void runAction(() => acceptReviewRun(props.runNo))
}

function onToggle(itemKey: string) {
  void runAction(() => toggleReviewItem(props.runNo, itemKey))
}

function onCompleteAll() {
  void runAction(() => completeAllReviewItems(props.runNo))
}

function onResourceFail() {
  const reason = resourceReason.value.trim()
  void runAction(() => markReviewResourceUnavailable(props.runNo, reason || undefined))
}

function onRecover() {
  resourceReason.value = ''
  void runAction(() => markReviewResourcesRecovered(props.runNo))
}

function onIssue() {
  void runAction(() =>
    issueReviewConclusion(props.runNo, {
      env: form.value.env,
      script: form.value.script,
      mark: form.value.mark,
      note: form.value.note.trim(),
    }),
  )
}

watch(
  () => props.runNo,
  () => {
    notice.value = null
    resourceReason.value = ''
    refresh(true)
  },
)

onMounted(() => refresh(true))
</script>

<style scoped>
.review-workspace {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 18px;
  margin: 14px 0 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.rw-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  flex-wrap: wrap;
  border-bottom: 1px solid var(--border);
  padding-bottom: 14px;
}
.rw-back { min-height: auto; padding: 4px 10px; margin-bottom: 8px; }
.rw-title-block h3 { margin: 0; font-size: 22px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rw-run-no { color: var(--brand); font-size: 20px; }
.rw-sub { margin: 6px 0 0; color: var(--muted); font-size: 13px; max-width: 760px; line-height: 1.7; }
.rw-head-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.rw-context {
  display: flex; flex-wrap: wrap; gap: 18px;
  background: #f4f7f3; border: 1px solid var(--border); border-radius: 8px; padding: 10px 14px;
  font-size: 13px;
}
.rw-context label { display: block; font-size: 11px; color: var(--muted); margin-bottom: 2px; }
.rw-context-miss { background: #fef3c7; border-color: #e7c979; color: #7c5a10; }
.rw-continuity-note {
  margin: 0; font-size: 12.5px; color: #344e40; background: #e6ede7;
  border-left: 4px solid #4d7a5f; border-radius: 6px; padding: 8px 12px; line-height: 1.7;
}
.rw-notice { border-radius: 8px; padding: 10px 14px; font-size: 13px; line-height: 1.6; }
.rw-notice.ok { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
.rw-notice.fail { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
.rw-card { border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
.rw-card-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.rw-card-head h4 { margin: 0; font-size: 15px; color: #244034; }
.rw-card-head .btn { margin-left: auto; min-height: auto; padding: 5px 12px; font-size: 12.5px; }
.rw-accept-card { background: linear-gradient(135deg, #f8fafc, #eef4ef); }
.rw-accept-card p { margin: 0; font-size: 13px; line-height: 1.8; color: #3f4f47; }
.rw-accept-card .btn { align-self: flex-start; }
.rw-banner { border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 1.7; display: flex; flex-direction: column; gap: 6px; }
.rw-banner span { color: inherit; }
.rw-banner-warn { background: #fef3c7; border: 1px solid #e7c979; color: #7c5a10; }
.rw-banner-bad { background: #fee2e2; border: 1px solid #fca5a5; color: #991b1b; }
.rw-banner-ok { background: #dcfce7; border: 1px solid #86efac; color: #166534; }
.rw-banner .btn { align-self: flex-start; margin-top: 4px; }
.rw-banner-hint { font-size: 12px; opacity: 0.85; }
.rw-resource-controls { display: flex; gap: 10px; flex-wrap: wrap; }
.rw-reason-input { flex: 1; min-width: 240px; font: inherit; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; }
.rw-progress { font-size: 12.5px; color: var(--muted); }
.rw-checklist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.rw-check-item {
  border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px;
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: #fff;
}
.rw-check-item.is-done { background: #f0f8f2; border-color: #bfe3c9; }
.rw-check-item.is-blocked { background: #fdf2f2; border-color: #f3c2c2; }
.rw-check-label { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 260px; cursor: pointer; font-size: 13.5px; }
.rw-checkbox { width: 18px; height: 18px; accent-color: #175849; flex-shrink: 0; }
.rw-check-item.is-blocked .rw-checkbox { cursor: not-allowed; }
.rw-check-text { font-weight: 500; }
.rw-resource-tag { font-weight: 500; }
.rw-item-detail { flex-basis: 100%; color: var(--muted); font-size: 12px; padding-left: 28px; }
.rw-deploy-summary dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 8px 18px; margin: 0; }
.rw-deploy-summary dt { font-size: 11.5px; color: var(--muted); }
.rw-deploy-summary dd { margin: 2px 0 0; font-size: 13.5px; font-weight: 600; }
.rw-conclusion-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
.rw-field { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--muted); }
.rw-field input, .rw-field select { font: inherit; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; color: #192e27; background: #fff; }
.rw-field-wide { grid-column: 1 / -1; }
.rw-conclusion-actions { grid-column: 1 / -1; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.rw-upsert-hint { font-size: 12px; color: var(--muted); }
.rw-events { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.rw-events li { display: flex; gap: 12px; font-size: 12.5px; line-height: 1.6; border-bottom: 1px dashed var(--border); padding-bottom: 6px; }
.rw-events time { color: var(--muted); flex-shrink: 0; width: 150px; }
@media (max-width: 720px) {
  .review-workspace { padding: 12px; }
  .rw-events time { width: auto; }
}
</style>
