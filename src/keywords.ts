/**
 * 懒注入的关键词打分（方案 4.3，对齐 meow-memory 的思路）：
 *   关键词交集 × 覆盖率 × 新鲜度 × 置顶加权
 * 中文按词/字切分：英文/数字按连续串，中文按 2-gram（关键词也按同样口径切）。
 */
import type { Category, Item } from './types.js'
import { isTerminal } from './types.js'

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
    // 中文连续段：整段 + 2-gram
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
  /** 只取这些条目（保留排序）；用于测试注入 */
  maxEntries?: number
}

/**
 * 对候选条目打分并取 topK。
 * 规则：消息关键词与条目 tags（强）及 title（弱）匹配；未命中则不得分（置顶不加分到“未命中”）。
 */
export function rankLazyCandidates(userText: string, items: readonly Item[], opts: LazyRankOptions): LazyCandidate[] {
  const msgTokens = extractTokens(userText)
  if (msgTokens.size === 0) return []
  const now = opts.now ?? Date.now()
  const pool = items.filter((it) => it.archivedAt === null && (opts.includeTerminal || !isTerminal(it.category, it.status)))
  const scored: LazyCandidate[] = []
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
    // 强命中：消息里的词直接包含在 tags 中（tags 原词，不切）
    let strong = 0
    for (const tag of item.tags) {
      const tl = tag.toLowerCase()
      if (tl.length >= 2 && userText.toLowerCase().includes(tl)) strong++
    }
    const hits = tagHits + titleHits + strong
    if (hits === 0) continue
    const tagCount = Math.max(1, item.tags.length)
    const coverage = Math.min(1, strong / tagCount + tagHits / Math.max(1, tagGrams.size))
    const ageDays = Math.max(0, (now - item.updatedAt) / 86_400_000)
    const freshness = 1 / (1 + ageDays / 30)
    const pinnedWeight = item.pinnedAt !== null ? opts.pinnedBoost : 1
    const score = (hits + strong * 2) * (0.5 + coverage) * freshness * pinnedWeight
    scored.push({ item, score })
  }
  scored.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
  return scored.slice(0, Math.max(0, opts.topK))
}

/** 生成懒注入摘要文本（每条含 id/类别状态/标题/置顶标记/tags/正文首行）。 */
export function formatLazySummary(item: Item, maxChars: number): string {
  const firstLine = item.body.split(/\r?\n/).map((s) => s.trim()).find((s) => s.length > 0) ?? ''
  const clipped = firstLine.length > maxChars ? firstLine.slice(0, maxChars) + '…' : firstLine
  const pin = item.pinnedAt !== null ? ' 📌' : ''
  const tags = item.tags.length > 0 ? `\n  标签: ${item.tags.join('、')}` : ''
  return `#${item.id}${pin} [${item.category}/${item.status}] ${item.title}${tags}${clipped ? `\n  ${clipped}` : ''}`
}

export { isTerminal }
export type { Category }
