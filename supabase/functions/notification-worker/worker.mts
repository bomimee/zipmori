// One pass of the S16 notification worker. Kept free of imports so Node tests can run it with a fake client
// and a fake push service. Order: fill repeating tasks (D-06) -> turn due reminders and family activity into
// inbox rows and push jobs -> lease due push jobs, send them through Expo and record the tickets -> read the
// receipts of earlier sends -> on each household's Sunday evening, queue the week's family news (S23-J-B), and each
// morning its fridge's use-by dates (S24-B-B); their pushes go with the next run. Every database step is a
// service_role function from supabase/migrations/20261211001300_notifications.sql (the news:
// 20261224000600_family_news_alerts.sql, the fridge: 20261228000300_fridge_alerts.sql); this file never sees more
// than one leased job's tokens and never logs a token, a title or a person.

type Result<T> = { data: T | null; error: { message: string; code?: string } | null };

export type WorkerClient = { rpc(name: string, args?: Record<string, unknown>): PromiseLike<Result<unknown>> };

export type NotificationKind = 'TASK' | 'CONSUMABLE' | 'DEADLINE' | 'FAMILY' | 'THANKS' | 'NEWS' | 'FRIDGE';

export type ClaimedJob = {
  job_id: number;
  lease_id: string;
  attempt: number;
  notification_id: number;
  household_id: string;
  kind: NotificationKind;
  subject_id: string | null;
  title: string | null;
  sensitive: boolean;
  due_on: string | null;
  days_before: number | null;
  due_time: string | null;
  activity_kind: string | null;
  actor_name: string | null;
  tokens: string[];
};

export type PushMessage = {
  to: string;
  title: string;
  body: string;
  data: Record<string, string>;
  sound: 'default';
  priority: 'high';
};

type PushError = { status: 'error'; message?: string; details?: { error?: string } };
export type PushTicket = { status: 'ok'; id: string } | PushError;
export type PushReceipt = { status: 'ok' } | PushError;

export type PushService = {
  // One ticket per message, in order. Throws when the request itself fails (network, HTTP error).
  send(messages: PushMessage[]): Promise<PushTicket[]>;
  receipts(ids: string[]): Promise<Record<string, PushReceipt>>;
};

export type WorkerOptions = {
  now?: () => Date;
  batchSize?: number;
  maxBatches?: number;
  leaseSeconds?: number;
};

export type WorkerSummary = {
  run_id: number | null;
  filled: { households: number; generated: number };
  reminders: { processed: number; expired: number; cancelled: number; notified: number };
  activity: { processed: number; ignored: number; expired: number; notified: number };
  pushes: { claimed: number; sent: number; retried: number; failed: number; lease_lost: number; tokens_disabled: number };
  receipts: { checked: number; errors: number; tokens_disabled: number; unavailable: boolean };
  // Households whose week or fridge was looked at, with something to tell (sent) or without (empty).
  news: HouseholdStep;
  fridge: HouseholdStep;
};
// `unavailable`: a database without the step.
type HouseholdStep = { households: number; sent: number; empty: number; notified: number; unavailable: boolean };

// Expo accepts up to 100 messages per send and 1000 ids per receipt request.
const SEND_LIMIT = 100;
const RECEIPT_LIMIT = 300;
const UNREGISTERED = 'DeviceNotRegistered';

const clock = (time: string | null) => (time ? time.slice(0, 5) : null);

// The words of a push. A sensitive source (D-12) gets a general wording without its title or date.
export function composePush(job: ClaimedJob): { title: string; body: string } {
  const days = job.days_before ?? 0;
  const name = job.title?.trim() || null;
  switch (job.kind) {
    case 'TASK': {
      if (job.sensitive || !name) return { title: '집안일 알림', body: '확인할 집안일이 있어요.' };
      const time = clock(job.due_time);
      if (days > 0) return { title: '집안일 알림', body: `${days}일 뒤 집안일: ${name}` };
      return { title: '집안일 알림', body: time ? `오늘 ${time}까지 집안일: ${name}` : `오늘 집안일: ${name}` };
    }
    case 'CONSUMABLE':
      if (!name) return { title: '교체 알림', body: '교체할 소모품이 있어요.' };
      return { title: '교체 알림', body: days > 0 ? `${name} 교체일이 ${days}일 남았어요.` : `오늘 ${name} 교체일이에요.` };
    case 'DEADLINE':
      // A withheld one may be a family birthday (S23-F), so it is not called an expiry.
      if (job.sensitive || !name) return { title: '일정 알림', body: '확인할 일정이 있어요.' };
      return { title: '만료 알림', body: days > 0 ? `${name} 만료일이 ${days}일 남았어요.` : `오늘 ${name} 만료일이에요.` };
    case 'FAMILY': {
      const actor = job.actor_name?.trim() || null;
      if (job.activity_kind === 'ADMIN_TRANSFERRED') return { title: '가족 활동', body: '가족 관리자가 바뀌었어요.' };
      return { title: '가족 활동', body: actor ? `${actor}님이 가족에 참여했어요.` : '새 구성원이 가족에 참여했어요.' };
    }
    // S23-D: who thanked, and for which task unless its title is withheld.
    case 'THANKS': {
      const actor = job.actor_name?.trim() || null;
      const words = `${actor ? `${actor}님이` : '가족이'} 고마워요를 보냈어요`;
      return { title: '고마워요', body: job.sensitive || !name ? `${words}.` : `${words}: ${name}` };
    }
    // S23-J-B: about the household's week, so nothing of a task or a person.
    case 'NEWS':
      return { title: '주간 가족 소식', body: '한 주 동안 가족이 함께 한 일을 모아 봤어요.' };
    // S24-B-B: what the fridge has with that date when the push goes, such as "우유 외 1개". S24-J-A: the date can be a
    // printed one or a recommended one, so it is not called a use-by date.
    case 'FRIDGE':
      if (!name) return { title: '냉장고 알림', body: '냉장고에 확인할 음식이 있어요.' };
      return { title: '냉장고 알림', body: days > 0 ? `${days}일 안에 먹는 게 좋아요: ${name}` : `오늘까지 먹는 게 좋아요: ${name}` };
  }
}

// What the app needs to open the notification (S17); never the title.
export function pushData(job: ClaimedJob): Record<string, string> {
  const data: Record<string, string> = {
    notificationId: String(job.notification_id),
    householdId: job.household_id,
    kind: job.kind,
  };
  if (job.subject_id) data.subjectId = job.subject_id;
  return data;
}

type Finish = { outcome: 'SENT' | 'RETRY' | 'FAILED'; tickets: unknown[] | null; error: string | null; invalid: string[] };

// SENT when any device accepted it; RETRY on a rate limit; FAILED when every device refused it.
export function judgeTickets(tokens: string[], tickets: PushTicket[]): Finish {
  const recorded = tokens.map((token, index) => {
    const ticket = tickets[index];
    if (ticket?.status === 'ok') return { token, status: 'ok', id: ticket.id };
    return { token, status: 'error', error: ticket?.details?.error ?? 'Unknown' };
  });
  const invalid = recorded.filter((row) => row.status === 'error' && row.error === UNREGISTERED).map((row) => row.token);
  if (recorded.some((row) => row.status === 'ok')) return { outcome: 'SENT', tickets: recorded, error: null, invalid };
  const errors = [...new Set(recorded.map((row) => ('error' in row ? row.error : 'Unknown')))].sort();
  const outcome = errors.includes('MessageRateExceeded') ? 'RETRY' : 'FAILED';
  return { outcome, tickets: recorded, error: errors.join(','), invalid };
}

async function call<T>(client: WorkerClient, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.rpc(name, args);
  if (result.error) throw new Error(`${name}: ${result.error.message}`);
  return result.data as T;
}

const safeError = (error: unknown) => (error instanceof Error ? error.message : 'unknown error').slice(0, 300);

export async function runNotificationWorker(
  client: WorkerClient, push: PushService,
  { now = () => new Date(), batchSize = 100, maxBatches = 10, leaseSeconds = 120 }: WorkerOptions = {},
): Promise<WorkerSummary> {
  const at = () => now().toISOString();
  const summary: WorkerSummary = {
    run_id: null,
    filled: { households: 0, generated: 0 },
    reminders: { processed: 0, expired: 0, cancelled: 0, notified: 0 },
    activity: { processed: 0, ignored: 0, expired: 0, notified: 0 },
    pushes: { claimed: 0, sent: 0, retried: 0, failed: 0, lease_lost: 0, tokens_disabled: 0 },
    receipts: { checked: 0, errors: 0, tokens_disabled: 0, unavailable: false },
    news: { households: 0, sent: 0, empty: 0, notified: 0, unavailable: false },
    fridge: { households: 0, sent: 0, empty: 0, notified: 0, unavailable: false },
  };
  summary.run_id = await call<number>(client, 'start_notification_run', { p_now: at() });
  const stats = () => {
    const { run_id: _run, ...counts } = summary;
    return counts;
  };
  try {
    summary.filled = await call<WorkerSummary['filled']>(client, 'fill_all_task_occurrences', { p_limit: 50 });

    for (let batch = 0; batch < maxBatches; batch += 1) {
      const rows = await call<{ outcome: string; recipients: string[] }[]>(client, 'claim_due_reminders',
        { p_now: at(), p_limit: batchSize }) ?? [];
      for (const row of rows) {
        if (row.outcome === 'PROCESSED') summary.reminders.processed += 1;
        else if (row.outcome === 'EXPIRED') summary.reminders.expired += 1;
        else summary.reminders.cancelled += 1;
        summary.reminders.notified += row.recipients?.length ?? 0;
      }
      if (rows.length < batchSize) break;
    }

    for (let batch = 0; batch < maxBatches; batch += 1) {
      const rows = await call<{ outcome: string; recipients: string[] }[]>(client, 'process_activity_outbox',
        { p_now: at(), p_limit: batchSize }) ?? [];
      for (const row of rows) {
        if (row.outcome === 'PROCESSED') summary.activity.processed += 1;
        else if (row.outcome === 'EXPIRED') summary.activity.expired += 1;
        else summary.activity.ignored += 1;
        summary.activity.notified += row.recipients?.length ?? 0;
      }
      if (rows.length < batchSize) break;
    }

    for (let batch = 0; batch < maxBatches; batch += 1) {
      const jobs = await call<ClaimedJob[]>(client, 'claim_push_jobs',
        { p_now: at(), p_limit: batchSize, p_lease_seconds: leaseSeconds }) ?? [];
      summary.pushes.claimed += jobs.length;
      await sendJobs(client, push, jobs, at, summary);
      if (jobs.length < batchSize) break;
    }

    await readReceipts(client, push, at, summary, batchSize);
    await queueByHousehold(client, 'queue_family_news', at, summary.news, batchSize, maxBatches);
    await queueByHousehold(client, 'queue_fridge_alerts', at, summary.fridge, batchSize, maxBatches);
    await call(client, 'finish_notification_run', { p_run_id: summary.run_id, p_stats: stats(), p_error: null, p_now: at() });
    return summary;
  } catch (error) {
    await client.rpc('finish_notification_run', { p_run_id: summary.run_id, p_stats: stats(), p_error: safeError(error), p_now: at() });
    throw error;
  }
}

// Whole jobs per request, at most SEND_LIMIT messages each. A failed request retries every job in it.
async function sendJobs(client: WorkerClient, push: PushService, jobs: ClaimedJob[], at: () => string, summary: WorkerSummary) {
  const groups: ClaimedJob[][] = [];
  for (const job of jobs) {
    const last = groups[groups.length - 1];
    const size = last?.reduce((total, item) => total + item.tokens.length, 0) ?? SEND_LIMIT;
    if (!last || size + job.tokens.length > SEND_LIMIT) groups.push([job]);
    else last.push(job);
  }
  for (const group of groups) {
    const messages = group.flatMap((job) => {
      const words = composePush(job);
      const data = pushData(job);
      return job.tokens.map((to): PushMessage => ({ to, ...words, data, sound: 'default', priority: 'high' }));
    });
    let tickets: PushTicket[] | null = null;
    let failure: string | null = null;
    try {
      tickets = await push.send(messages);
      if (!Array.isArray(tickets) || tickets.length !== messages.length) {
        tickets = null;
        failure = 'unexpected ticket count';
      }
    } catch (error) {
      failure = safeError(error);
    }
    let offset = 0;
    for (const job of group) {
      const finish: Finish = tickets
        ? judgeTickets(job.tokens, tickets.slice(offset, offset + job.tokens.length))
        : { outcome: 'RETRY', tickets: null, error: failure, invalid: [] };
      offset += job.tokens.length;
      const result = await call<{ accepted: boolean; status: string; tokens_disabled: number }>(client, 'finish_push_job', {
        p_job_id: job.job_id, p_lease_id: job.lease_id, p_outcome: finish.outcome, p_tickets: finish.tickets,
        p_error: finish.error, p_invalid_tokens: finish.invalid, p_now: at(),
      });
      summary.pushes.tokens_disabled += result.tokens_disabled;
      if (!result.accepted) summary.pushes.lease_lost += 1;
      else if (result.status === 'SENT') summary.pushes.sent += 1;
      else if (result.status === 'PENDING') summary.pushes.retried += 1;
      else summary.pushes.failed += 1;
    }
  }
}

// S23-J-B and S24-B-B: a step that looks at each household once, for the week's news or the morning's fridge. Last,
// so a failure here never holds back the reminders; the pushes it queues go with the next run. A database without the
// step yet (PostgREST: no such function) is passed by, so this worker can be deployed first.
async function queueByHousehold(client: WorkerClient, step: string, at: () => string, counts: HouseholdStep, limit: number, maxBatches: number) {
  for (let batch = 0; batch < maxBatches; batch += 1) {
    const result = await client.rpc(step, { p_now: at(), p_limit: limit });
    if (result.error?.code === 'PGRST202') {
      counts.unavailable = true;
      return;
    }
    if (result.error) throw new Error(`${step}: ${result.error.message}`);
    const rows = (result.data ?? []) as { outcome: string; recipients: string[] | null }[];
    for (const row of rows) {
      counts.households += 1;
      if (row.outcome === 'SENT') counts.sent += 1;
      else counts.empty += 1;
      counts.notified += row.recipients?.length ?? 0;
    }
    if (rows.length < limit) return;
  }
}

type TicketRow = { token: string; status: string; id?: string };

async function readReceipts(client: WorkerClient, push: PushService, at: () => string, summary: WorkerSummary, limit: number) {
  const jobs = await call<{ job_id: number; tickets: TicketRow[] }[]>(client, 'claim_push_receipts', { p_now: at(), p_limit: limit }) ?? [];
  const ids = jobs.flatMap((job) => job.tickets.filter((row) => row.status === 'ok' && row.id).map((row) => row.id as string));
  const receipts: Record<string, PushReceipt> = {};
  try {
    for (let start = 0; start < ids.length; start += RECEIPT_LIMIT) {
      Object.assign(receipts, await push.receipts(ids.slice(start, start + RECEIPT_LIMIT)));
    }
  } catch {
    // Receipts stay unread and are asked for again on the next run, within Expo's day.
    summary.receipts.unavailable = true;
    return;
  }
  for (const job of jobs) {
    const own: Record<string, PushReceipt> = {};
    const invalid: string[] = [];
    for (const row of job.tickets) {
      const receipt = row.id ? receipts[row.id] : undefined;
      if (!row.id || !receipt) continue;
      own[row.id] = receipt;
      if (receipt.status === 'error') {
        summary.receipts.errors += 1;
        if (receipt.details?.error === UNREGISTERED) invalid.push(row.token);
      }
    }
    // A receipt Expo has not made yet is asked for on a later run.
    if (job.tickets.some((row) => row.status === 'ok' && row.id && !receipts[row.id])) continue;
    const result = await call<{ accepted: boolean; tokens_disabled: number }>(client, 'record_push_receipts', {
      p_job_id: job.job_id, p_receipts: own, p_invalid_tokens: invalid, p_now: at(),
    });
    if (result.accepted) summary.receipts.checked += 1;
    summary.receipts.tokens_disabled += result.tokens_disabled;
  }
}

// The Expo push service over fetch. The access token is optional (Expo enhanced security).
export function expoPushService(fetcher: typeof fetch, accessToken?: string): PushService {
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  const post = async (url: string, body: unknown) => {
    const response = await fetcher(url, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Expo push HTTP ${response.status}`);
    const json = await response.json() as { data?: unknown; errors?: { code?: string }[] };
    if (json.errors?.length) throw new Error(`Expo push error ${json.errors.map((error) => error.code ?? 'UNKNOWN').join(',')}`);
    return json.data;
  };
  return {
    send: async (messages) => (await post('https://exp.host/--/api/v2/push/send', messages)) as PushTicket[],
    receipts: async (ids) => ((await post('https://exp.host/--/api/v2/push/getReceipts', { ids })) ?? {}) as Record<string, PushReceipt>,
  };
}
