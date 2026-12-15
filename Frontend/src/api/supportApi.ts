import { authorizedRequest } from './identityApi';

const base = `${import.meta.env.VITE_ORDER_API_URL || 'http://localhost:5103'}/api/v2`;

type SupportInput = { fullName: string; email: string; subject: string; message: string; requestKey: string };
export type SupportRequest = Omit<SupportInput, 'requestKey'> & { id: string; createdAt: string; handledAt: string | null };

export const supportApi = {
  async submit(input: SupportInput) {
    const response = await fetch(`${base}/support/requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(12_000),
    }).catch(() => { throw new Error('Không kết nối được. Vui lòng thử gửi lại.'); });
    const data = await response.json().catch(() => null);
    if (!response.ok || typeof data?.id !== 'string') {
      throw new Error(data?.message || 'Chưa gửi được yêu cầu. Vui lòng thử lại.');
    }
    return data as { id: string };
  },
  list: (status: 'open' | 'handled', page: number) =>
    authorizedRequest<{ requests: SupportRequest[]; hasNext: boolean }>(`${base}/admin/support/requests?status=${status}&page=${page}`),
  markHandled: (id: string) => authorizedRequest<{ handled: boolean }>(`${base}/admin/support/requests/${encodeURIComponent(id)}/handled`, { method: 'PATCH' }),
};
