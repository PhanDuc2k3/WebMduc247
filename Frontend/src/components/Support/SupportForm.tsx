import { useRef, useState, type FormEvent } from 'react';
import { supportApi } from '../../api/supportApi';

const fieldClass = 'w-full rounded-xl border border-[#dce2ec] px-4 py-3 font-medium focus:outline-none focus:ring-2 focus:ring-[#476de4]/30';

export default function SupportForm() {
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [error, setError] = useState('');
  const pending = useRef(false);
  const attempt = useRef<{ signature: string; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const input = {
      fullName: String(values.get('fullName')).trim(),
      email: String(values.get('email')).trim().toLowerCase(),
      subject: String(values.get('subject')).trim(),
      message: String(values.get('message')).trim(),
    };
    setError('');
    setReceipt('');
    pending.current = true;
    setBusy(true);
    try {
      const signature = JSON.stringify(input);
      if (attempt.current?.signature !== signature) attempt.current = { signature, key: crypto.randomUUID() };
      const { id } = await supportApi.submit({ ...input, requestKey: attempt.current.key });
      setReceipt(id);
      attempt.current = null;
      form.reset();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chưa gửi được yêu cầu. Vui lòng thử lại.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section className="mx-auto max-w-4xl space-y-6 rounded-2xl border border-[#e8edf5] bg-white p-5 text-gray-800 md:p-8">
    <div>
      <h3 className="mb-2 text-2xl font-black text-gray-900">Biểu mẫu liên hệ</h3>
      <p className="text-gray-600">Đội ngũ hỗ trợ sẽ phản hồi qua email bạn cung cấp.</p>
    </div>
    <form onSubmit={submit} aria-busy={busy}>
      <fieldset disabled={busy} className="space-y-6">
        <div className="grid gap-5 md:grid-cols-2">
          <label className="block text-sm font-bold">Họ và tên
            <input name="fullName" autoComplete="name" placeholder="Nguyễn Văn A" className={fieldClass} required minLength={2} maxLength={120} />
          </label>
          <label className="block text-sm font-bold">Email
            <input name="email" type="email" autoComplete="email" placeholder="email@example.com" className={fieldClass} required maxLength={254} />
          </label>
        </div>
        <label className="block text-sm font-bold">Chủ đề
          <input name="subject" placeholder="Nhập chủ đề" className={fieldClass} required minLength={3} maxLength={160} />
        </label>
        <label className="block text-sm font-bold">Nội dung
          <textarea name="message" rows={5} placeholder="Nhập nội dung yêu cầu" className={fieldClass} required minLength={10} maxLength={4000} />
        </label>
        <button type="submit" className="w-full rounded-xl bg-[#476de4] px-8 py-4 text-lg font-bold text-white hover:bg-[#375ac9] disabled:opacity-60">
          {busy ? 'Đang gửi…' : 'Gửi yêu cầu'}
        </button>
      </fieldset>
    </form>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error}</p>}
    {receipt && <p role="status" className="break-words rounded-lg bg-green-50 p-3 text-green-800">
      Đã gửi yêu cầu hỗ trợ. Mã yêu cầu <strong>{receipt}</strong>. Hãy lưu mã để trao đổi khi cần.
    </p>}
  </section>;
}
