import { useState } from 'react';
import { supportApi } from '../../api/supportApi';
import { date } from './AdminUi';
import { Region } from './PlatformOverview';
import { useDashboardRegion } from './dashboardState';

export default function PlatformSupport() {
  const [status, setStatus] = useState<'open' | 'handled'>('open');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useDashboardRegion(`${status}:${page}`, true, () => supportApi.list(status, page));

  async function markHandled(id: string) {
    setError('');
    setBusy(true);
    try {
      await supportApi.markHandled(id);
      list.retry();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể cập nhật yêu cầu.');
    } finally {
      setBusy(false);
    }
  }

  return <div className="pa-page">
    <div className="pa-page-heading"><h1>Yêu cầu hỗ trợ</h1></div>
    <div className="pa-filters"><label htmlFor="support-status">Trạng thái</label>
      <select id="support-status" value={status} disabled={busy} onChange={event => {
        setStatus(event.target.value === 'handled' ? 'handled' : 'open');
        setPage(1);
        setError('');
      }}>
        <option value="open">Chờ xử lý</option>
        <option value="handled">Đã xử lý</option>
      </select>
    </div>
    {error && <p role="alert" className="pa-error">{error}</p>}
    <Region title="Hộp thư hỗ trợ" loading={list.loading} error={list.error} retry={list.retry}>
      {!list.loading && !list.error && !list.data?.requests.length && <p>Không có yêu cầu ở trạng thái này.</p>}
      {list.data?.requests.map(item => <article className="pa-panel pa-detail mb-4 p-4" key={item.id}>
        <h3 className="break-words">{item.subject}</h3>
        <p className="break-words">{item.fullName} · {item.email}</p>
        <p className="break-words text-sm">{date(item.createdAt, true)} · Mã {item.id}</p>
        <p className="my-3 whitespace-pre-wrap break-words">{item.message}</p>
        <div className="flex flex-wrap items-center gap-4">
          <a className="pa-text-link" href={`mailto:${encodeURIComponent(item.email).replace('%40', '@')}?subject=${encodeURIComponent(`MDUC247 · ${item.id} · ${item.subject}`)}`}>Trả lời qua email</a>
          {item.handledAt ? <span>Đã xử lý {date(item.handledAt, true)}</span> :
            <button className="pa-button pa-button-light" disabled={busy} onClick={() => void markHandled(item.id)}>Đánh dấu đã xử lý</button>}
        </div>
      </article>)}
      <div className="pa-pagination"><span>Trang {page}</span><div>
        <button disabled={busy || list.loading || page <= 1} onClick={() => setPage(value => value - 1)}>Trước</button>
        <button disabled={busy || list.loading || !list.data?.hasNext} onClick={() => setPage(value => value + 1)}>Sau</button>
      </div></div>
    </Region>
  </div>;
}
