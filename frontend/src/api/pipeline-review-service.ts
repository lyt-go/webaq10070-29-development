import { validate as validateDeploy } from '@/domain/deploy'
import {
  acceptSession,
  completeAvailableItems,
  createSession,
  DEPLOY_RUN_LINK_FIELD,
  derivePhase,
  incompleteItems,
  markResourceUnavailable as applyResourceBlocked,
  markResourcesRecovered as applyResourceRecovered,
  nowIso,
  PIPELINE_RUN_FIELD,
  resolveDeployForRun,
  resolveRunNoForDeploy,
  toggleItemState,
  todayText,
  type ReviewConclusionInput,
  type ReviewPhase,
  type ReviewSession,
} from '@/domain/pipeline-review'
import { listRows, saveRows } from '@/data/local-store'
import { getReviewSession, listReviewSessions, saveReviewSession } from '@/data/review-store'
import type { EntryRow } from '@/data/types'

export type ReviewActionResult = {
  ok: boolean
  message: string
  session?: ReviewSession
  deployId?: number | null
}

export type ReviewWorkspace = {
  runNo: string
  session: ReviewSession
  /** 会话是否已经受理并落盘；false 时首屏展示的是临时会话 */
  persisted: boolean
  pipelineRow: EntryRow | null
  deployRow: EntryRow | null
  phase: ReviewPhase
}

function findPipelineRow(runNo: string): EntryRow | null {
  return (
    listRows('pipeline').find(
      (row) => String(row[PIPELINE_RUN_FIELD] ?? '').trim() === runNo.trim(),
    ) ?? null
  )
}

/** 读取一次核验工作台的全部对账数据（会话进度 + 流水线行 + 实时部署结论） */
export function getReviewWorkspace(runNo: string): ReviewWorkspace {
  const target = runNo.trim()
  const pipelineRow = findPipelineRow(target)
  const persistedSession = getReviewSession(target)
  const session = persistedSession ?? createSession(target, pipelineRow)
  const deployRow = resolveDeployForRun(target, listRows('deploy'), session)
  // 若会话还没记住 deployId，但记录已能按运行编号关联上，顺手补到内存会话（不落盘）。
  if (deployRow && session.deployId == null) {
    session.deployId = Number(deployRow.id)
  }
  return {
    runNo: target,
    session,
    persisted: persistedSession !== null,
    pipelineRow,
    deployRow,
    phase: derivePhase(session, deployRow),
  }
}

/** 流水线入口的运行编号下拉选项，附带该运行当前的核验阶段提示 */
export type PipelineRunOption = {
  id: number
  runNo: string
  status: string
  trigger: string
  phase: ReviewPhase | null
  hasDeployResult: boolean
  sessionAccepted: boolean
}

export function listPipelineRunOptions(): PipelineRunOption[] {
  const sessions = listReviewSessions()
  return listRows('pipeline').map((row) => {
    const runNo = String(row[PIPELINE_RUN_FIELD] ?? '').trim()
    const session = sessions.find((item) => item.runNo === runNo) ?? null
    const deployRow = resolveDeployForRun(runNo, listRows('deploy'), session)
    return {
      id: Number(row.id),
      runNo,
      status: String(row.status ?? ''),
      trigger: String(row['触发人'] ?? ''),
      phase: session ? derivePhase(session, deployRow) : null,
      hasDeployResult: deployRow !== null,
      sessionAccepted: session?.accepted === true,
    }
  })
}

/** 部署验证列表行 -> 可继续查阅的运行编号（没有关联时返回空串，按钮不展示） */
export function runNoForDeployRow(row: EntryRow): string {
  return resolveRunNoForDeploy(row, listRows('pipeline'), listReviewSessions())
}

function requireAcceptedSession(runNo: string): ReviewSession | ReviewActionResult {
  const session = getReviewSession(runNo.trim())
  if (!session || !session.accepted) {
    return { ok: false, message: '本轮流水线核验尚未受理，请先受理后再办理复查项' }
  }
  return session
}

/** 受理核验：同一运行编号重复受理始终回到原会话 */
export function acceptReviewRun(runNo: string): ReviewActionResult {
  const target = runNo.trim()
  const existing = getReviewSession(target)
  if (existing?.accepted) {
    return { ok: true, message: `运行 ${target} 的核验此前已受理，继续原来那次被受理的运行`, session: existing }
  }
  const session = acceptSession(existing ?? createSession(target, findPipelineRow(target)))
  const deployRow = resolveDeployForRun(target, listRows('deploy'), session)
  if (deployRow && session.deployId == null) {
    session.deployId = Number(deployRow.id)
    session.deployOwned = false
  }
  saveReviewSession(session)
  return {
    ok: true,
    message: `运行 ${target} 的流水线核验已受理，复查进度按运行编号续办`,
    session,
    deployId: session.deployId,
  }
}

export function toggleReviewItem(runNo: string, itemKey: string): ReviewActionResult {
  const current = requireAcceptedSession(runNo)
  if ('ok' in current) return current
  try {
    const session = toggleItemState(current, itemKey)
    saveReviewSession(session)
    return { ok: true, message: '复查项状态已更新', session }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : '复查项更新失败', session: current }
  }
}

export function completeAllReviewItems(runNo: string): ReviewActionResult {
  const current = requireAcceptedSession(runNo)
  if ('ok' in current) return current
  const session = completeAvailableItems(current)
  saveReviewSession(session)
  return { ok: true, message: '已完成当前资源条件下可办理的全部复查项', session }
}

/** 登记一次「发布更新导致资源迟到/暂时不可用」的资源失败 */
export function markReviewResourceUnavailable(runNo: string, reason?: string): ReviewActionResult {
  const current = requireAcceptedSession(runNo)
  if ('ok' in current) return current
  const session = applyResourceBlocked(current, reason)
  saveReviewSession(session)
  return {
    ok: true,
    message: '已登记后续资源暂时不可用：本次受理运行保留进度，资源恢复后可继续',
    session,
  }
}

/** 资源恢复：继续原来那次被受理的运行 */
export function markReviewResourcesRecovered(runNo: string): ReviewActionResult {
  const current = requireAcceptedSession(runNo)
  if ('ok' in current) return current
  const session = applyResourceRecovered(current)
  saveReviewSession(session)
  return { ok: true, message: '资源已恢复，继续原受理运行的复查', session }
}

/**
 * 出具（或退回后重新出具）部署验证结论。
 * 关键约束：按运行编号 upsert 同一条部署验证记录；资源失败重开绝不新建发布记录，
 * 只有换一个运行编号才会对应到另一条记录。
 */
export function issueReviewConclusion(runNo: string, input: ReviewConclusionInput): ReviewActionResult {
  const target = runNo.trim()
  const current = requireAcceptedSession(target)
  if ('ok' in current) return current
  const session = current

  const errors = validateDeploy({
    '部署环境': input.env,
    '验证脚本': input.script,
    '通过标记': input.mark,
  })
  if (errors.length) {
    return { ok: false, message: `部署结论校验未通过：${errors.join('、')}`, session }
  }
  if (!session.resourceAvailable) {
    return { ok: false, message: '后续资源尚未恢复，暂时不能出具部署结论；请先登记资源恢复', session }
  }
  const pending = incompleteItems(session)
  if (pending.length) {
    return {
      ok: false,
      message: `还有 ${pending.length} 个复查项未完成：${pending.map((item) => item.label).join('、')}`,
      session,
    }
  }

  const deployRows = listRows('deploy')
  const existing = resolveDeployForRun(target, deployRows, session)
  const at = nowIso()

  if (existing) {
    const index = deployRows.findIndex((row) => Number(row.id) === Number(existing.id))
    const updated: EntryRow = {
      ...existing,
      [DEPLOY_RUN_LINK_FIELD]: target,
      '部署环境': input.env.trim(),
      '验证脚本': input.script.trim(),
      '通过标记': input.mark.trim(),
      '备注': input.note?.trim() ? input.note.trim() : String(existing['备注'] ?? ''),
      // 重新出具结论意味着退回态被新结论取代：恢复确认状态与异常标记。
      status: '已确认',
      pending: false,
      abnormal: false,
    }
    deployRows[index] = updated
    saveRows('deploy', deployRows)

    const nextSession: ReviewSession = {
      ...session,
      deployId: Number(updated.id),
      deployOwned: false,
      conclusion: { ...input, env: input.env.trim(), script: input.script.trim(), mark: input.mark.trim(), at, deployId: Number(updated.id) },
      updatedAt: at,
      events: [
        ...session.events,
        {
          at,
          kind: 'conclusion',
          message: `重新出具部署验证结论（更新部署记录 #${updated.id}，运行 ${target} 不另建发布记录）：${input.env} / ${input.mark}`,
        },
      ],
    }
    saveReviewSession(nextSession)
    return { ok: true, message: `部署验证结论已登记到既有记录 #${updated.id}（${target}）`, session: nextSession, deployId: Number(updated.id) }
  }

  const id = Math.max(0, ...deployRows.map((row) => Number(row.id) || 0)) + 1
  const pipelineRow = findPipelineRow(target)
  const created: EntryRow = {
    id,
    [DEPLOY_RUN_LINK_FIELD]: target,
    '部署环境': input.env.trim(),
    '验证脚本': input.script.trim(),
    '通过标记': input.mark.trim(),
    '稿件标识': `DEPL-${String(id).padStart(4, '0')}`,
    '经手编辑': String(pipelineRow?.['经手编辑'] ?? pipelineRow?.['触发人'] ?? '核验员'),
    '登记日期': todayText(),
    '备注': input.note?.trim() || `流水线运行 ${target} 核验完成后登记的部署验证`,
    status: '已确认',
    pending: false,
    abnormal: false,
  }
  saveRows('deploy', [...deployRows, created])

  const nextSession: ReviewSession = {
    ...session,
    deployId: id,
    deployOwned: true,
    conclusion: { ...input, env: input.env.trim(), script: input.script.trim(), mark: input.mark.trim(), at, deployId: id },
    updatedAt: at,
    events: [
      ...session.events,
      {
        at,
        kind: 'conclusion',
        message: `为运行 ${target} 新建部署验证记录 #${id}：${input.env} / ${input.mark}`,
      },
    ],
  }
  saveReviewSession(nextSession)
  return { ok: true, message: `已为运行 ${target} 新建部署验证记录 #${id}`, session: nextSession, deployId: id }
}

/** 供界面在外部动作（如部署列表撤回）后感知结论被退回，记录一条对账事件（幂等提示用） */
export function noteConclusionReturned(runNo: string): ReviewActionResult {
  const session = getReviewSession(runNo.trim())
  if (!session) return { ok: false, message: '没有找到该运行的核验会话' }
  const deployRow = resolveDeployForRun(runNo, listRows('deploy'), session)
  if (deployRow && String(deployRow.status) === '已撤回') {
    const already = session.events.some((event) => event.kind === 'returned')
    if (already) return { ok: true, message: '结论退回状态已记录', session }
    const at = nowIso()
    const next: ReviewSession = {
      ...session,
      updatedAt: at,
      events: [
        ...session.events,
        { at, kind: 'returned', message: `部署结论记录 #${deployRow.id} 已被退回（状态：已撤回），保留已完成复查项目，可继续办理` },
      ],
    }
    saveReviewSession(next)
    return { ok: true, message: '已同步部署结论退回状态', session: next }
  }
  return { ok: true, message: '关联部署结论当前不是退回状态', session }
}
