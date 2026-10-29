export type CoreErrorCode =
  | 'invalid-input'
  | 'not-found'
  | 'conflict'
  | 'plan-expired'
  | 'plan-stale'
  | 'plan-invalid'
  | 'store-busy'
  | 'operational-error'

export class CoreError extends Error {
  constructor(
    readonly code: CoreErrorCode,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = 'CoreError'
  }
}

export function isCoreError(error: unknown): error is CoreError {
  return error instanceof CoreError
}
