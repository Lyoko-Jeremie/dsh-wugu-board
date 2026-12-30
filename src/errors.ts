/** 业务错误码：全部经统一通道返回给工具（throw message）/ UI（Result.error）。 */

export type ErrorCode =
  | 'bad-request'
  | 'not-found'
  | 'not-visible'
  | 'archived'
  | 'conflict'
  | 'busy'
  | 'not-connected'
  | 'cannot-manage'
  | 'not-supported'
  | 'cycle'
  | 'internal'

export class WuguError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message)
    this.code = code
    this.name = 'WuguError'
  }
}

export function toErrorInfo(e: unknown): { code: string; message: string; [k: string]: unknown } {
  if (e instanceof WuguError) return { code: e.code, message: e.message, ...e.extra }
  if (e instanceof Error) return { code: 'internal', message: e.message }
  return { code: 'internal', message: String(e) }
}
