/** The PostgreSQL/PostgREST error code of an RPC failure, or '' for other errors. */
export const errorCode = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';

/** The error message (server error names such as LOCATION_CYCLE), or ''. */
export const errorText = (error: unknown) =>
  typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : '';

/** What the screen shows is not, or may not be, what the server has (someone else was first, or a list is full): read it again. */
export const isStaleError = (error: unknown) => ['PT409', 'PT404'].includes(errorCode(error));

/** Messages shared by every household feature; `undefined` when the caller must decide. */
export function commonErrorMessage(error: unknown): string | undefined {
  const code = errorCode(error);
  const message = errorText(error);
  if (message === 'Supabase is not configured') return '가족 공간 서버 설정이 아직 준비되지 않았어요.';
  if (code === '28000') return '로그인이 만료됐어요. 다시 로그인해 주세요.';
  // PostgREST: the RPC does not exist yet, e.g. before a feature's migration reaches the server.
  if (code === 'PGRST202') return '서버에 이 기능이 아직 준비되지 않았어요. 서버 업데이트 후 다시 시도해 주세요.';
  if (/network|fetch/i.test(message)) return '네트워크를 확인하고 다시 시도해 주세요.';
  return undefined;
}
