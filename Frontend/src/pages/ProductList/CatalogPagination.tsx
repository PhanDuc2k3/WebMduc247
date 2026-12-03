import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import "./CategoryFilter.css";
import "./CatalogPagination.css";

export function pageTokens(page: number, count: number): Array<number | string> {
  if (count <= 7) return Array.from({ length: count }, (_, index) => index + 1);
  const current = Math.max(1, Math.min(page, count));
  const wanted = new Set([1, count, current - 1, current, current + 1]);
  if (current <= 3) { wanted.add(2); wanted.add(3); }
  if (current >= count - 2) { wanted.add(count - 2); wanted.add(count - 1); }
  const numbers = [...wanted].filter(number => number >= 1 && number <= count).sort((a, b) => a - b);
  const tokens: Array<number | string> = [];
  numbers.forEach((number, index) => {
    const previous = numbers[index - 1];
    if (index && number - previous === 2) tokens.push(previous + 1);
    else if (index && number - previous > 2) tokens.push(`gap-${previous}-${number}`);
    tokens.push(number);
  });
  return tokens;
}

export default function CatalogPagination({ page, count, onChange }: { page: number; count: number; onChange: (page: number) => void }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(String(page));
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const element = dialog.current;
    element.showModal(); input.current?.focus(); input.current?.select();
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { if (element.open) element.close(); document.body.style.overflow = overflow; opener.current?.focus({ preventScroll: true }); };
  }, [open]);
  function submit(event: FormEvent) {
    event.preventDefault();
    const target = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(target) || target < 1 || target > count) {
      setError(`Nhập số trang từ 1 đến ${count}.`); input.current?.focus(); return;
    }
    onChange(target); setOpen(false);
  }
  return <nav className="catalog-page-numbers" aria-label="Phân trang sản phẩm">
    {page > 1 && <button type="button" onClick={() => onChange(page - 1)} aria-label="Trang trước">← Trước</button>}
    {pageTokens(page, count).map(token => typeof token === "number"
      ? <button type="button" key={token} className={token === page ? "is-active" : ""} aria-current={token === page ? "page" : undefined}
        aria-label={token === count ? `Trang cuối, ${token}` : `Trang ${token}`} onClick={() => onChange(token)}>{token}</button>
      : <button type="button" key={token} className="catalog-page-gap" aria-label="Chọn số trang" aria-haspopup="dialog" onClick={event => {
        opener.current = event.currentTarget; setValue(String(page)); setError(""); setOpen(true);
      }}>…</button>)}
    <button type="button" disabled={page >= count} onClick={() => onChange(page + 1)} aria-label="Trang tiếp theo">Tiếp theo →</button>
    {open && createPortal(<dialog ref={dialog} className="category-picker catalog-page-picker" aria-labelledby="catalog-page-picker-title"
      onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <form onSubmit={submit} noValidate>
        <header className="category-picker__header"><div><h2 id="catalog-page-picker-title">Chuyển đến trang</h2><p>Chọn số trang từ 1 đến {count}.</p></div>
          <button className="category-picker__close" type="button" aria-label="Đóng chọn trang" onClick={() => setOpen(false)}><X size={20} /></button></header>
        <div className="catalog-page-picker__body"><label htmlFor="catalog-target-page">Số trang</label>
          <input ref={input} id="catalog-target-page" type="number" inputMode="numeric" min={1} max={count} step={1} value={value}
            onChange={event => { setValue(event.target.value); setError(""); }} aria-invalid={Boolean(error)} aria-describedby={error ? "catalog-page-error" : undefined} />
          {error && <p id="catalog-page-error" role="alert">{error}</p>}</div>
        <footer className="category-picker__footer"><span>Đang ở trang {page}/{count}</span><div><button type="button" className="category-picker__cancel" onClick={() => setOpen(false)}>Hủy</button>
          <button type="submit" className="category-picker__apply">Chuyển trang</button></div></footer>
      </form>
    </dialog>, document.body)}
  </nav>;
}
