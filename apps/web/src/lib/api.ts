export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code);
  }
}

export async function api<T = void>(path: string, o: { method?: string; body?: unknown; key?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: o.method ?? (o.body === undefined ? 'GET' : 'POST'),
      headers: {
        'x-requested-with': 'salon-web',
        ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(o.key ? { 'idempotency-key': o.key } : {}),
      },
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK');
  }
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    throw new ApiError(res.status, 'INTERNAL');
  }
  if (res.ok) return data as T;
  const e = (data as { error?: { code: string; details?: unknown } } | undefined)?.error;
  throw new ApiError(res.status, e?.code ?? 'INTERNAL', e?.details);
}
