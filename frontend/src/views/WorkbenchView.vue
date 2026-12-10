<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button
          v-if="meta.key === 'pipeline'"
          class="btn primary review-entry-btn"
          data-testid="pipeline-review-entry"
          type="button"
          @click="openPicker()"
        >
          打开流水线核验
        </button>
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export-csv" type="button" @click="exportRows">
          导出CSV清单
        </button>
        <button class="btn" data-testid="export-json" type="button" @click="exportJSON">
          导出JSON
        </button>
        <button class="btn" data-testid="batch-confirm" type="button" @click="batchConfirmAll" :disabled="batchPending === 0">
          批量确认({{ batchPending }})
        </button>
        <button class="btn ghost" data-testid="batch-rollback" type="button" @click="batchRollbackAll" :disabled="confirmedCount === 0">
          批量撤回({{ confirmedCount }})
        </button>
      </div>
    </header>

    <!-- 流水线核验接续工作台：选定运行编号后才动态加载该复查功能 -->
    <component
      :is="ReviewPanel"
      v-if="reviewRun"
      :key="reviewRun"
      :run-no="reviewRun"
      @close="closeReview"
      @switch="openPicker(reviewRun)"
    />

    <template v-if="!reviewRun">
    <details class="cross-module-panel" v-if="crossModuleData.length">
      <summary>跨模块关联数据</summary>
      <ul class="cross-list">
        <li v-for="item in crossModuleData" :key="item.label">
          <strong>{{ item.label }}</strong>：{{ item.value }}
        </li>
      </ul>
    </details>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
            <button
              v-if="meta.key === 'pipeline' && row['运行编号']"
              class="link review-row-link"
              type="button"
              :data-testid="`pipeline-row-review-${row.id}`"
              :data-run-no="String(row['运行编号'])"
              @click="openPicker(String(row['运行编号']))"
            >
              核验该运行
            </button>
            <button
              v-if="meta.key === 'deploy' && deployRunNo(row)"
              class="link review-row-link"
              type="button"
              :data-testid="`deploy-continue-${row.id}`"
              :data-run-no="deployRunNo(row)"
              @click="openReview(deployRunNo(row))"
            >
              继续查阅
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + 2" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>
    </template>

    <!-- 流水线运行编号选择入口：选定编号后才加载复查功能 -->
    <div v-if="showPicker" class="modal-backdrop" data-testid="review-picker">
      <form class="modal review-picker-modal" data-testid="review-picker-form" @submit.prevent="confirmPicker">
        <h3>打开流水线核验</h3>
        <p class="picker-desc">
          先选定本轮要复查的流水线运行编号；确认后浏览器才加载该运行对应的复查功能。
          已受理的运行会显示当前办理阶段，可继续原来那次受理。
        </p>
        <label class="create-field">
          <span>运行编号</span>
          <select v-model="pickerRunNo" class="picker-select" data-testid="review-run-select">
            <option value="" disabled>请选择运行编号</option>
            <option
              v-for="option in runOptions"
              :key="option.id"
              :value="option.runNo"
              :data-testid="`review-run-option-${option.id}`"
            >
              {{ option.runNo }}（{{ option.status }}<template v-if="option.phase"> · {{ option.phase }}</template><template v-else-if="option.hasDeployResult"> · 已有验证结果</template>）
            </option>
          </select>
        </label>
        <div v-if="pickerHint" class="picker-hint" data-testid="review-picker-hint">{{ pickerHint }}</div>
        <div class="page-actions">
          <button class="btn" type="button" data-testid="review-run-cancel" @click="showPicker = false">取消</button>
          <button class="btn primary" type="submit" data-testid="review-run-confirm" :disabled="!pickerRunNo">
            进入本轮核验
          </button>
        </div>
      </form>
    </div>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, h, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import {
  createEntry,
  downloadEntries,
  downloadAllJSON,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  batchConfirm,
  batchRollback,
} from '@/api/local-service'
import { listPipelineRunOptions, runNoForDeployRow, type PipelineRunOption } from '@/api/pipeline-review-service'
import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

const props = defineProps<{ moduleKey: string }>()
const route = useRoute()
const router = useRouter()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})

// ===== 流水线核验接续：选定运行编号后才动态加载复查工作台组件 =====
const showPicker = ref(false)
const pickerRunNo = ref('')
const runOptions = ref<PipelineRunOption[]>([])
const reviewRun = ref('')

// 异步组件：loader 只在首次渲染（即用户选定运行编号、打开核验）时执行，
// 因此 PipelineReviewPanel 会被拆成独立 chunk，未选运行前浏览器不加载复查功能。
const ReviewPanel = defineAsyncComponent({
  loader: () => import('@/views/PipelineReviewPanel.vue'),
  delay: 0,
  timeout: 30000,
  loadingComponent: {
    name: 'PipelineReviewLoading',
    render() {
      return h(
        'div',
        {
          class: 'review-loading-card',
          'data-testid': 'review-loading',
          style: 'border:1px dashed #cfdbd5;border-radius:12px;background:#fff;padding:48px 16px;text-align:center;color:#50665e;font-size:14px;margin:14px 0 24px;',
        },
        '正在加载本轮流水线复查功能…',
      )
    },
  },
  errorComponent: {
    name: 'PipelineReviewLoadError',
    render() {
      return h(
        'div',
        {
          class: 'review-loading-card error-text',
          'data-testid': 'review-load-error',
          style: 'border:1px dashed #fca5a5;border-radius:12px;background:#fff;padding:48px 16px;text-align:center;color:#b42318;font-size:14px;margin:14px 0 24px;',
        },
        '流水线复查功能加载失败，请重试打开核验。',
      )
    },
  },
})

const pickerHint = computed(() => {
  const option = runOptions.value.find((item) => item.runNo === pickerRunNo.value)
  if (!option) return ''
  if (option.phase) return `该运行当前阶段：${option.phase}。进入后将续办同一次受理，已完成项目保留。`
  if (option.hasDeployResult) return '该运行已有部署验证结果，进入后可继续查阅与接续复查。'
  return '该运行尚无核验受理记录，进入后可受理本轮核验。'
})

function deployRunNo(row: EntryRow): string {
  return runNoForDeployRow(row)
}

function openPicker(preselect = '') {
  runOptions.value = listPipelineRunOptions()
  pickerRunNo.value = preselect
  errorMessage.value = ''
  showPicker.value = true
}

async function openReview(runNo: string) {
  const target = runNo.trim()
  if (!target) return
  reviewRun.value = target
  if (route.query.review !== target) {
    await router.replace({ query: { ...route.query, review: target } })
  }
}

async function confirmPicker() {
  if (!pickerRunNo.value) {
    errorMessage.value = '请先选择流水线运行编号'
    return
  }
  showPicker.value = false
  await openReview(pickerRunNo.value)
}

function closeReview() {
  reviewRun.value = ''
  void router.replace({ query: { ...route.query, review: undefined } })
  // 核验过程可能经服务层更新了当前模块记录（如部署结论退回后重新出具），返回列表时刷新。
  void reload()
}

// 侧边导航等外部跳转清掉 review 查询时，同步收起复查工作台。
watch(
  () => route.query.review,
  (value) => {
    if (typeof value === 'string' && value) {
      if (value !== reviewRun.value) void openReview(value)
    } else if (reviewRun.value) {
      reviewRun.value = ''
    }
  },
)
const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: rows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: rows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: rows.value.filter((row) => String(row.status) === status).length,
  })),
)
const confirmedCount = computed(() => rows.value.filter(r => r.status === '已确认').length)
const batchPending = computed(() => rows.value.filter(r => r.status === '待确认').length)

// 跨模块关联数据展示
const crossModuleData = computed(() => {
  const items: { label: string; value: string }[] = []
  try {
    if (meta.key === 'dep') {
      const vulnRows = listRows('vuln')
      const relatedCount = rows.value.filter(r => vulnRows.some(v => String(v['受影响包'] ?? '') === String(r['包名'] ?? ''))).length
      items.push({ label: '关联漏洞包数', value: String(relatedCount) })
      items.push({ label: '漏洞记录总数', value: String(vulnRows.length) })
    }
    if (meta.key === 'vuln') {
      const depRows = listRows('dep')
      items.push({ label: '依赖清单数', value: String(depRows.length) })
    }
    if (meta.key === 'artifact') {
      const signRows = listRows('sign')
      const relatedSigns = rows.value.filter(r => signRows.some(s => String(s['签名对象'] ?? '') === String(r['产物路径'] ?? ''))).length
      items.push({ label: '关联签名验证数', value: String(relatedSigns) })
    }
    if (meta.key === 'sign') {
      const artifactRows = listRows('artifact')
      items.push({ label: '构建产物数', value: String(artifactRows.length) })
    }
    if (meta.key === 'config') {
      const envRows = listRows('env_var')
      items.push({ label: '环境变量数', value: String(envRows.length) })
    }
    if (meta.key === 'license') {
      const depRows = listRows('dep')
      items.push({ label: '依赖清单数', value: String(depRows.length) })
    }
    if (meta.key === 'monitor') {
      const alertCount = rows.value.filter(r => (Number(r['当前值']) || 0) > (Number(r['阈值']) || Infinity)).length
      items.push({ label: '告警项数', value: String(alertCount) })
    }
  } catch { /* ignore */ }
  return items
})

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function exportJSON() {
  errorMessage.value = ''
  try { downloadAllJSON() } catch (error) { errorMessage.value = error instanceof Error ? error.message : 'JSON导出失败' }
}

async function batchConfirmAll() {
  errorMessage.value = ''
  try {
    const result = batchConfirm(meta.key)
    errorMessage.value = result.errors.length ? `批量确认：成功${result.processed}条，失败${result.failed}条` : `批量确认完成：处理${result.processed}条`
    await reload()
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : '批量确认失败' }
}

async function batchRollbackAll() {
  errorMessage.value = ''
  try {
    const result = batchRollback(meta.key)
    errorMessage.value = result.errors.length ? `批量撤回：成功${result.processed}条，失败${result.failed}条` : `批量撤回完成：处理${result.processed}条`
    await reload()
  } catch (error) { errorMessage.value = error instanceof Error ? error.message : '批量撤回失败' }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(() => {
  const reviewQuery = route.query.review
  if (typeof reviewQuery === 'string' && reviewQuery) {
    void openReview(reviewQuery)
  }
  void reload()
})
</script>

<style scoped>
.review-entry-btn {
  box-shadow: 0 2px 8px rgb(23 88 73 / 22%);
}
.review-row-link {
  font-weight: 600;
  white-space: nowrap;
}
.review-loading-card {
  border: 1px dashed var(--border);
  border-radius: 12px;
  background: #fff;
  padding: 48px 16px;
  text-align: center;
  color: var(--muted);
  font-size: 14px;
  margin: 14px 0 24px;
}
.review-picker-modal {
  width: min(560px, 100%);
}
.picker-desc {
  margin: 0 0 14px;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.7;
}
.picker-select {
  width: 100%;
  font: inherit;
  border: 1px solid #9eafa4;
  border-radius: 6px;
  padding: 9px 10px;
  background: #fff;
  color: #192e27;
}
.picker-hint {
  margin: 4px 0 12px;
  padding: 9px 12px;
  border-radius: 8px;
  background: #e6ede7;
  border-left: 4px solid #4d7a5f;
  font-size: 12.5px;
  line-height: 1.6;
  color: #344e40;
}
</style>
