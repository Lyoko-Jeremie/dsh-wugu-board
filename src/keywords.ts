/**
 * 懒注入的关键词打分（v0.5 树模型）：
 *   关键词交集 × 覆盖率 × 新鲜度 × 置顶加权（子树内可见置顶节点加权）
 * 打分对象是「可见节点」；topK 按打分取候选，但同一棵主题（rootId）下命中多个节点时：
 *   - 若命中集合里有主题根（parent_id === null），只把主题根作为一条注入（命中主题 → 标题/类型/条目数 + 正文）；
 *   - 否则只注入得分最高的一个子条目（同主题多命中不重复占 topK）。
 * 中文按词/字切分：英文/数字按连续串，中文按 2-gram（关键词也按同样口径切）。
 */
import type { Category, Item, ProgressInfo } from './types.js'

const STOP_WORDS = new Set([
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '我们', '你们', '他们', '这', '那', '这个', '那个',
  '就', '都', '也', '和', '与', '及', '或', '但', '而', '并', '且', '如果', '那么', '因为', '所以',
  '一个', '一些', '什么', '怎么', '怎样', '如何', '可以', '能', '会', '要', '想把', '想要', '需要',
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'to', 'of', 'and', 'or', 'in', 'on', 'at', 'for', 'with', 'that', 'this', 'it', 'be', 'as', 'by', 'from', 'we', 'you', 'i',
])

/** 把文本切成关键词集合：英文/数字串（小写，长度≥2）与中文连续段（长度≥2，2-gram）。 */
export function extractTokens(text: string): Set<string> {
  const out = new Set<string>()
  if (!text) return out
  const lower = text.toLowerCase()
  const runs = lower.match(/[a-z0-9_+#\-.]+|[\u4e00-\u9fff]+/g) ?? []
  for (const run of runs) {
    if (/^[a-z0-9]/.test(run)) {
      if (run.length >= 2 && !STOP_WORDS.has(run)) out.add(run)
      continue
    }
    if (run.length >= 2 && !STOP_WORDS.has(run)) out.add(run)
    for (let i = 0; i + 1 < run.length; i++) {
      const gram = run.slice(i, i + 2)
      if (!STOP_WORDS.has(gram)) out.add(gram)
    }
  }
  return out
}

export interface LazyCandidate {
  item: Item
  score: number
}

export interface LazyRankOptions {
  topK: number
  pinnedBoost: number
  includeTerminal: boolean
  /** 已投递（懒注入过）的 id，命中这些则跳过 */
  delivered: ReadonlySet<string>
  now?: number
  /** 只取前 N 个候选（调试用） */
  maxEntries?: number
}

/** 节点自身或某未归档祖先是否置顶（置顶子树加权）。 */
function inPinnedSubtree(item: Item): boolean {
  if (item.pinnedAt !== null) return true
  return item.path.some((p) => p.id !== item.id)
    ? false // 祖先置顶状态未在 path 里给出；由 item 的 fieldVersions? 无法得知，改由调用方传入的 pinAncestorIds
    : false
}

/**
 * 对候选节点打分并取 topK（每个主题至多一条）。
 *  - 命中规则：消息关键词与节点 tags（强）、title（弱）匹配；未命中不得分（置顶不加分到“未命中”）；
 *  - 只考虑未归档节点（父调用方已过滤可见性）；includeTerminal 控制是否包含 done 任务；
 *  - 主题（parentId===null）：命中即注入主题标题/类型/数量 + 正文（≤maxChars）；
 *  - 主题内子条目命中：注入子条目路径 + 正文。
 * opts.pinSubtreeIds 可选：子树内含置顶节点的 item.id 集合（由服务层提供，用于置顶加权）。
 */
export function rankLazyCandidates(userText: string, items: readonly Item[], opts: LazyRankOptions & { pinSubtreeIds?: ReadonlySet<string> }): LazyCandidate[] {
  const msgTokens = extractTokens(userText)
  if (msgTokens.size === 0) return []
  const now = opts.now ?? Date.now()
  const input = opts.maxEntries !== undefined && opts.maxEntries > 0 ? items.slice(0, opts.maxEntries) : items
  const pool = input.filter((it) => it.archivedAt === null && (opts.includeTerminal || !(it.kind === 'task' && it.status === 'done')))
  const scored: LazyCandidate[] = []
  const textLower = userText.toLowerCase()
  for (const item of pool) {
    if (opts.delivered.has(item.id)) continue
    const tagText = item.tags.join(' ')
    const tagGrams = extractTokens(tagText)
    const titleGrams = extractTokens(item.title)
    let tagHits = 0
    let titleHits = 0
    for (const t of msgTokens) {
      if (tagGrams.has(t)) tagHits++
      else if (titleGrams.has(t)) titleHits++
    }
    let strong = 0
    for (const tag of item.tags) {
      const tl = tag.toLowerCase()
      if (tl.length >= 2 && textLower.includes(tl)) strong++
    }
    const hits = tagHits + titleHits + strong
    if (hits === 0) continue
    const tagCount = Math.max(1, item.tags.length)
    const coverage = Math.min(1, strong / tagCount + tagHits / Math.max(1, tagGrams.size))
    const ageDays = Math.max(0, (now - item.updatedAt) / 86_400_000)
    const freshness = 1 / (1 + ageDays / 30)
    const pinnedWeight = (item.pinnedAt !== null || (opts.pinSubtreeIds?.has(item.id) ?? false)) ? opts.pinnedBoost : 1
    const score = (hits + strong * 2) * (0.5 + coverage) * freshness * pinnedWeight
    scored.push({ item, score })
  }
  scored.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
  // 每个主题至多注入一条：主题根优先（同主题根命中时吞掉其子节点的命中）
  const chosen: LazyCandidate[] = []
  const rootChosen = new Set<string>()
  const rootHit = new Set<string>(scored.filter((s) => s.item.parentId === null).map((s) => s.item.id))
  for (const s of scored) {
    const rid = s.item.rootId
    if (s.item.parentId === null) {
      if (chosen.length >= Math.max(0, opts.topK)) break
      if (chosen.some((c) => c.item.id === rid)) continue
      rootChosen.add(rid)
      chosen.push(s)
    } else {
      if (rootHit.has(rid) || rootChosen.has(rid)) continue
      if (chosen.length >= Math.max(0, opts.topK)) break
      if (chosen.some((c) => c.item.rootId === rid)) continue
      chosen.push(s)
    }
  }
  return chosen
}

/** 正文首行/截断（懒注入摘要用）。 */
export function clipBodyFirstLine(body: string, maxChars: number): string {
  const firstLine = (body.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) ?? '').trim()
  if (firstLine.length <= maxChars) return firstLine
  return firstLine.slice(0, maxChars) + '…'
}

/** 主题条目数（可见子树节点数，由服务层在 item 上以 progress/childrenCount 提供；此处只展示 totalNodes 若存在）。 */
export interface LazySummaryOptions {
  maxChars: number
  /** 命中主题时：该主题的可见节点总数（含自身，树模型统计口径） */
  totalNodes?: number
  /** 命中主题时子任务进度（仅统计 done 与 total；无任务不显示） */
  progress?: ProgressInfo
}

/**
 * 懒注入摘要文本（v0.5）：
 *  - 命中主题（parentId === null）：`[主题/类型] 标题 · 条目数 N`；有任务时附进度；正文（≤maxChars）；
 *  - 命中子条目：`[子条目/类型] 路径 › 标题`（标注置顶）；有任务状态；正文（≤maxChars）。
 */
export function formatLazySummary(item: Item, maxChars: number, opts: LazySummaryOptions = { maxChars }): string {
  const pin = item.pinnedAt !== null ? ' 📌' : ''
  const tags = item.tags.length > 0 ? `\n  标签: ${item.tags.join('、')}` : ''
  const body = item.body.trim()
  const preview = body.length > 0 ? `\n  ${clipBodyFirstLine(body, maxChars)}` : ''
  const progress = opts.progress ?? item.progress
  const progressText = progress && progress.total > 0
    ? ` · 进度 ${progress.done}/${progress.total}${progress.pending > 0 && progress.done > 0 ? '（有未完成）' : ''}`
    : ''
  if (item.parentId === null) {
    const kindLabel = item.kind === 'task' ? '任务' : '信息'
    const count = opts.totalNodes !== undefined ? ` · 条目 ${opts.totalNodes}` : ''
    const statusText = item.kind === 'task' && item.status ? `/${item.status}` : ''
    return `#${item.id}${pin} [主题/${kindLabel}${statusText}] ${item.title}${count}${progressText}${tags}${preview}`
  }
  const pathTitles = item.path.map((p) => p.title)
  const pathText = pathTitles.length > 1 ? pathTitles.slice(0, -1).join(' › ') : ''
  const kindLabel = item.kind === 'task' ? `任务/${item.status ?? 'todo'}` : '信息'
  const selfPart = `${pathText ? `${pathText} › ` : ''}${item.title}`
  return `#${item.id}${pin} [子条目/${kindLabel}] ${selfPart}${tags}${preview}`
}

export type { Category }
