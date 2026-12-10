import { REVIEW_STORAGE_KEY, type ReviewSession } from '@/domain/pipeline-review'

// 流水线核验会话独立持久化：按运行编号索引，一个运行编号只有一条受理会话。
// 与 build-trace-desk:entries 的业务记录分开存放，资源失败重开只更新会话进度。
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

let cache: Record<string, ReviewSession> | null = null

function readStorage(): Record<string, ReviewSession> {
  if (cache !== null) return cache
  const empty: Record<string, ReviewSession> = {}
  if (typeof window === 'undefined' || !window.localStorage) {
    cache = empty
    return cache
  }
  const raw = window.localStorage.getItem(REVIEW_STORAGE_KEY)
  if (!raw) {
    cache = empty
    return cache
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      cache = {}
    } else {
      cache = Object.fromEntries(
        Object.entries(parsed as Record<string, unknown>).filter(
          ([, value]) => value && typeof value === 'object' && 'runNo' in (value as Record<string, unknown>),
        ),
      ) as Record<string, ReviewSession>
    }
  } catch {
    cache = {}
  }
  return cache
}

function persist(map: Record<string, ReviewSession>): void {
  cache = map
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(REVIEW_STORAGE_KEY, JSON.stringify(map))
  }
}

export function listReviewSessions(): ReviewSession[] {
  return Object.values(clone(readStorage()))
}

export function getReviewSession(runNo: string): ReviewSession | null {
  const session = readStorage()[runNo]
  return session ? clone(session) : null
}

export function saveReviewSession(session: ReviewSession): void {
  const map = readStorage()
  map[session.runNo] = clone(session)
  persist(map)
}

export function resetReviewSessions(): ReviewSession[] {
  persist({})
  return []
}

export function reviewStorageKey(): string {
  return REVIEW_STORAGE_KEY
}
