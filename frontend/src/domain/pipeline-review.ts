/**
 * 流水线核验（流水线运行 -> 部署复查）领域逻辑。
 *
 * 一次「打开流水线核验」围绕一个运行编号（运行编号，如 #1201）展开：
 * - 受理后形成唯一的核验会话，按运行编号持久化，刷新/重开都续办同一次受理；
 * - 发布更新造成后续资源迟到或暂时不可用时，资源类复查项被阻塞，已完成项目保留；
 * - 资源恢复后继续原会话；若期间已有部署结论被退回（部署记录变为「已撤回」），
 *   重新打开按实际可继续状态办理，仍保留先前已完成项目；
 * - 出具结论按运行编号 upsert 部署验证记录，资源失败重开不会产生另一次独立发布。
 */
import type { EntryRow } from '@/data/types'

export const REVIEW_STORAGE_KEY = 'build-trace-desk:pipeline-reviews'
export const PIPELINE_RUN_FIELD = '运行编号'
export const DEPLOY_RUN_LINK_FIELD = '关联运行编号'

/** 复查项状态：待办理 / 已完成 / 因资源不可用被阻塞 */
export type ReviewItemState = 'pending' | 'done' | 'blocked'

/** 会话对外呈现的实际办理阶段（由会话与部署记录实时对账得到） */
export type ReviewPhase = '未受理' | '核验中' | '资源待恢复' | '结论已退回' | '核验完成'

export interface ReviewItemDef {
  key: string
  label: string
  /** 是否依赖发布后的后续资源（环境/脚本入口/健康检查） */
  resource: boolean
}

export interface ReviewItem extends ReviewItemDef {
  state: ReviewItemState
  detail?: string
}

export interface ReviewEvent {
  at: string
  kind: 'created' | 'accepted' | 'item' | 'resource-blocked' | 'resource-recovered' | 'conclusion' | 'returned' | string
  message: string
}

export interface ReviewConclusionInput {
  env: string
  script: string
  mark: string
  note?: string
}

export interface ReviewConclusion extends ReviewConclusionInput {
  at: string
  deployId: number
}

export interface ReviewSession {
  /** 业务主键：流水线运行编号，一个运行编号至多一条受理会话 */
  runNo: string
  pipelineId: number | null
  accepted: boolean
  acceptedAt: string | null
  /** 后续资源是否可用；false 表示资源迟到/暂时不可用 */
  resourceAvailable: boolean
  items: ReviewItem[]
  /** 本轮核验对应的部署验证记录 id（既有种子记录或本轮新建） */
  deployId: number | null
  /** true 表示部署记录由本轮核验新建；false 表示接续的是已有部署记录 */
  deployOwned: boolean
  conclusion: ReviewConclusion | null
  createdAt: string
  updatedAt: string
  events: ReviewEvent[]
}

/** 本轮所需的复查项目（动态加载的复查工作台围绕这些项目办理） */
export const REVIEW_ITEM_DEFS: ReviewItemDef[] = [
  { key: 'artifact', label: '核对构建产物路径与编译版本', resource: false },
  { key: 'signature', label: '复核签名摘要与验证结果', resource: false },
  { key: 'env-ready', label: '对照部署环境与构建配置生效环境', resource: true },
  { key: 'script-ready', label: '确认验证脚本与执行入口可运行', resource: true },
  { key: 'resource-health', label: '探测后续部署资源与健康检查端点', resource: true },
]

export function nowIso(): string {
  return new Date().toISOString()
}

export function todayText(): string {
  return new Date().toISOString().slice(0, 10)
}

export function normalizeRunNo(value: unknown): string {
  return String(value ?? '').trim()
}

/** 运行编号在备注等自由文本里的兜底匹配，如 #1201 */
const RUN_NO_PATTERN = /#\d{4,}/

export function runNoFromText(text: unknown): string {
  const matched = String(text ?? '').match(RUN_NO_PATTERN)
  return matched ? matched[0] : ''
}

/** 选定运行编号后构造一个尚未受理的会话（仅用于首屏渲染，受理时才落盘） */
export function createSession(runNo: string, pipelineRow?: EntryRow | null): ReviewSession {
  const at = nowIso()
  return {
    runNo,
    pipelineId: pipelineRow ? Number(pipelineRow.id) : null,
    accepted: false,
    acceptedAt: null,
    resourceAvailable: true,
    items: REVIEW_ITEM_DEFS.map((def) => ({ ...def, state: 'pending' as ReviewItemState })),
    deployId: null,
    deployOwned: false,
    conclusion: null,
    createdAt: at,
    updatedAt: at,
    events: [
      { at, kind: 'created', message: `已选定流水线运行 ${runNo}，加载本轮复查功能，等待受理` },
    ],
  }
}

/** 受理：幂等。已受理的会话再次受理只会返回原会话，不产生新记录。 */
export function acceptSession(session: ReviewSession): ReviewSession {
  if (session.accepted) return session
  const at = nowIso()
  return {
    ...session,
    accepted: true,
    acceptedAt: at,
    updatedAt: at,
    events: [
      ...session.events,
      { at, kind: 'accepted', message: `运行 ${session.runNo} 的流水线核验已受理，按运行编号续办` },
    ],
  }
}

export function findItem(session: ReviewSession, key: string): ReviewItem | undefined {
  return session.items.find((item) => item.key === key)
}

/** 勾选/取消一个复查项；被资源阻塞的项目不允许在恢复前办理。 */
export function toggleItemState(session: ReviewSession, key: string): ReviewSession {
  const item = findItem(session, key)
  if (!item) throw new Error(`没有名为 ${key} 的复查项目`)
  if (item.state === 'blocked') {
    throw new Error('该复查项依赖的后续资源暂时不可用，资源恢复后才能继续办理')
  }
  const at = nowIso()
  const nextState: ReviewItemState = item.state === 'done' ? 'pending' : 'done'
  return {
    ...session,
    updatedAt: at,
    items: session.items.map((current) =>
      current.key === key
        ? { ...current, state: nextState, detail: nextState === 'done' ? current.detail ?? '复查完成' : undefined }
        : current,
    ),
    events: [
      ...session.events,
      {
        at,
        kind: 'item',
        message: `复查项「${item.label}」${nextState === 'done' ? '已完成' : '重新打开待办'}`,
      },
    ],
  }
}

/** 一键完成所有未被资源阻塞的项目；阻塞项保持阻塞、已完成项保持完成。 */
export function completeAvailableItems(session: ReviewSession): ReviewSession {
  const at = nowIso()
  let changed = false
  const items = session.items.map((item) => {
    if (item.state === 'pending') {
      changed = true
      return { ...item, state: 'done' as ReviewItemState, detail: item.detail ?? '复查完成' }
    }
    return item
  })
  if (!changed) return session
  return {
    ...session,
    items,
    updatedAt: at,
    events: [...session.events, { at, kind: 'item', message: '已完成当前资源条件下可办理的全部复查项' }],
  }
}

/**
 * 发布更新导致后续资源迟到/暂时不可用：
 * 仅把仍待办的资源依赖项置为 blocked；已经完成的项目原样保留。
 */
export function markResourceUnavailable(session: ReviewSession, reason?: string): ReviewSession {
  if (!session.resourceAvailable) return session
  const at = nowIso()
  const detail = reason?.trim() || '发布更新造成后续资源迟到或暂时不可用'
  return {
    ...session,
    resourceAvailable: false,
    updatedAt: at,
    items: session.items.map((item) =>
      item.resource && item.state === 'pending'
        ? { ...item, state: 'blocked' as ReviewItemState, detail }
        : item,
    ),
    events: [...session.events, { at, kind: 'resource-blocked', message: `后续资源不可用：${detail}；已完成项目保留，受理运行继续挂起` }],
  }
}

/** 资源恢复：阻塞项回到待办，随后可继续原受理运行。 */
export function markResourcesRecovered(session: ReviewSession): ReviewSession {
  if (session.resourceAvailable) return session
  const at = nowIso()
  return {
    ...session,
    resourceAvailable: true,
    updatedAt: at,
    items: session.items.map((item) =>
      item.state === 'blocked' ? { ...item, state: 'pending' as ReviewItemState, detail: undefined } : item,
    ),
    events: [...session.events, { at, kind: 'resource-recovered', message: `后续资源已恢复，继续原受理运行 ${session.runNo}` }],
  }
}

export function incompleteItems(session: ReviewSession): ReviewItem[] {
  return session.items.filter((item) => item.state !== 'done')
}

export function allItemsDone(session: ReviewSession): boolean {
  return session.items.every((item) => item.state === 'done')
}

/** 按运行编号在部署验证记录中找对应结论：优先显式关联字段，其次会话记录的 deployId。 */
export function resolveDeployForRun(
  runNo: string,
  deployRows: EntryRow[],
  session?: ReviewSession | null,
): EntryRow | null {
  const target = normalizeRunNo(runNo)
  if (!target) return null
  const linked = deployRows.find((row) => normalizeRunNo(row[DEPLOY_RUN_LINK_FIELD]) === target)
  if (linked) return linked
  if (session?.deployId != null) {
    const byId = deployRows.find((row) => Number(row.id) === Number(session.deployId))
    if (byId) return byId
  }
  const inText = deployRows.find((row) =>
    runNoFromText(`${String(row['备注'] ?? '')} ${String(row['稿件标识'] ?? '')}`) === target,
  )
  return inText ?? null
}

/** 从一条部署验证记录反查流水线运行编号，供部署列表「继续查阅」使用。 */
export function resolveRunNoForDeploy(row: EntryRow, pipelineRows: EntryRow[], sessions: ReviewSession[]): string {
  const linked = normalizeRunNo(row[DEPLOY_RUN_LINK_FIELD])
  if (linked) return linked
  const bySession = sessions.find((session) => session.deployId != null && Number(session.deployId) === Number(row.id))
  if (bySession) return bySession.runNo
  const textRun = runNoFromText(`${String(row['备注'] ?? '')} ${String(row['稿件标识'] ?? '')}`)
  if (textRun && pipelineRows.some((pipeline) => normalizeRunNo(pipeline[PIPELINE_RUN_FIELD]) === textRun)) {
    return textRun
  }
  return textRun
}

/**
 * 实时对账会话与部署结论，得到重新打开时「实际可继续的状态」。
 * 退回结论优先于资源等待展示，但两类事实都会由界面分别提示。
 */
export function derivePhase(session: ReviewSession, deployRow?: EntryRow | null): ReviewPhase {
  if (!session.accepted) return '未受理'
  if (deployRow && String(deployRow.status) === '已撤回') return '结论已退回'
  if (!session.resourceAvailable) return '资源待恢复'
  if (session.conclusion && deployRow && String(deployRow.status) === '已确认' && allItemsDone(session)) {
    return '核验完成'
  }
  return '核验中'
}

export const PHASE_HINT: Record<ReviewPhase, string> = {
  未受理: '选定运行编号后加载复查功能，受理后形成可续办记录',
  核验中: '核验已受理，可继续办理剩余复查项目',
  资源待恢复: '后续资源迟到或暂时不可用，恢复后继续原受理运行',
  结论已退回: '已有部署结论被退回，按实际可继续状态办理并保留已完成项目',
  核验完成: '本轮复查已完成并登记部署验证结论，可继续查阅',
}
