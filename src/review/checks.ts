import type { Issue, ReviewState } from '../types.js'
import { latestRound, sortedRounds } from './state.js'

/**
 * 审稿趋势检查（纯函数）：
 * - REVIEW_SCORE_DROP：最新一轮评分低于上一轮，修改可能改坏了。
 * - REVIEW_STALE：论文源文件在最后一轮审稿后被改动，审稿结论过期。
 * paperModifiedAt 由总装层提供（论文源文件最新 mtime，毫秒）；无论文时为 null。
 */
export function runReviewChecks(review: ReviewState | null, paperModifiedAt: number | null): Issue[] {
  const rounds = sortedRounds(review)
  const latest = rounds[rounds.length - 1]
  if (latest === undefined) return []
  const issues: Issue[] = []
  const previous = rounds[rounds.length - 2]
  if (previous !== undefined && latest.score < previous.score) {
    issues.push({
      code: 'REVIEW_SCORE_DROP',
      severity: 'warn',
      message: `第 ${latest.round} 轮评分 ${latest.score} 低于第 ${previous.round} 轮的 ${previous.score}`,
      hint: '对照两轮 issues 找出改坏的部分；修改应逐条回应审稿意见，不要顺手重写无关内容',
    })
  }
  if (paperModifiedAt !== null && paperModifiedAt > Date.parse(latest.reviewedAt)) {
    issues.push({
      code: 'REVIEW_STALE',
      severity: 'warn',
      message: `论文在第 ${latest.round} 轮审稿（${latest.reviewedAt}）之后被改动`,
      hint: '审稿结论已过期：再发起一轮跨模型审稿并 mma_review(action="record") 登记',
    })
  }
  return issues
}

/** 最新一轮是否达标（评分口径；审后改动由 runReviewChecks 另行报告）。 */
export function reviewPassed(review: ReviewState | null, passScore: number): boolean {
  const latest = latestRound(review)
  return latest !== undefined && latest.score >= passScore
}