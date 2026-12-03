import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { catalogApi, type CatalogStore } from "../../api/catalogApi";
import "./CategoryFilter.css";
import "./StoreFilter.css";

type Choice = { slug: string; name: string };
const ALL: Choice = { slug: "", name: "Tất cả cửa hàng" };
const PAGE_SIZE = 36;

export default function StoreFilter({ selected, onChange }: { selected: string; onChange: (slug: string) => void }) {
  const [preview, setPreview] = useState<CatalogStore[]>([]);
  const [previewTotal, setPreviewTotal] = useState(0);
  const [previewError, setPreviewError] = useState(false);
  const [chosen, setChosen] = useState<Choice>(ALL);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Choice>(ALL);
  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<CatalogStore[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    catalogApi.list("?limit=6", controller.signal).then(result => { setPreview(result.stores); setPreviewTotal(result.total); })
      .catch(() => { if (!controller.signal.aborted) setPreviewError(true); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let active = true;
    if (!selected) { setChosen(ALL); return; }
    const visible = preview.find(store => store.slug === selected);
    if (visible) { setChosen(visible); return; }
    catalogApi.store(selected).then(result => { if (active) setChosen(result.store); })
      .catch(() => { if (active) setChosen({ slug: selected, name: selected }); });
    return () => { active = false; };
  }, [selected, preview]);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (!element) return;
    element.showModal(); search.current?.focus();
    const overflow = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { if (element.open) element.close(); document.body.style.overflow = overflow; opener.current?.focus({ preventScroll: true }); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => { setTerm(query.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    setLoading(true); setError("");
    if (page === 1) { setItems([]); setTotal(0); }
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
    if (term) params.set("search", term);
    catalogApi.list("?" + params, controller.signal).then(result => {
      if (!active) return;
      setItems(previous => page === 1 ? result.stores : [...new Map([...previous, ...result.stores].map(store => [store.id, store])).values()]);
      setTotal(result.total);
    }).catch(() => { if (active) setError("Không thể tải cửa hàng. Vui lòng thử lại."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [open, term, page, retry]);

  function showAll() {
    setDraft(selected ? chosen.slug === selected ? chosen : { slug: selected, name: selected } : ALL);
    setQuery(""); setTerm(""); setPage(1); setItems([]); setTotal(0); setError(""); setOpen(true);
  }
  const hiddenChoice = selected && chosen.slug === selected && !preview.some(store => store.slug === selected) ? chosen : null;
  const searching = loading || query.trim() !== term;

  return <section className="catalog-store-filter">
    <h3>Cửa hàng <span aria-hidden="true">⌄</span></h3>
    {preview.map(store => <label key={store.id}><input type="checkbox" checked={selected === store.slug} onChange={event => onChange(event.target.checked ? store.slug : "")} />{store.name}{store.productCount != null && <small>{store.productCount}</small>}</label>)}
    {hiddenChoice && <label className="catalog-category-selected"><input type="checkbox" checked onChange={() => onChange("")} />{hiddenChoice.name}</label>}
    {previewError && <p className="store-picker__status">Chưa tải được danh sách cửa hàng.</p>}
    {(previewTotal > preview.length || previewError) && <button ref={opener} type="button" className="catalog-category-more" aria-haspopup="dialog" aria-expanded={open} onClick={showAll}>Xem thêm {previewTotal > 0 && <span>({previewTotal})</span>}</button>}
    {open && createPortal(<dialog ref={dialog} className="category-picker store-picker" aria-labelledby="store-picker-title"
      onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div className="category-picker__panel">
        <header className="category-picker__header"><div><h2 id="store-picker-title">Chọn cửa hàng</h2><p>Tìm cửa hàng và chọn nơi bạn muốn mua sắm.</p></div>
          <button type="button" className="category-picker__close" aria-label="Đóng cửa hàng" onClick={() => setOpen(false)}><X size={20} /></button></header>
        <div className="category-picker__search"><Search size={18} aria-hidden="true" /><input ref={search} value={query} maxLength={100} onChange={event => setQuery(event.target.value)} placeholder="Tìm tên cửa hàng..." aria-label="Tìm cửa hàng" />
          {query && <button type="button" aria-label="Xóa tìm kiếm cửa hàng" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={16} /></button>}</div>
        <div className="category-picker__body" aria-busy={searching}>
          <label className={`category-picker__option category-picker__all${draft.slug === "" ? " is-selected" : ""}`}><input type="radio" name="store-dialog-choice" checked={draft.slug === ""} onChange={() => setDraft(ALL)} /><span>Tất cả cửa hàng</span></label>
          <div className="category-picker__choices store-picker__choices">{items.map(store => <label key={store.id} className={`category-picker__option store-picker__option${draft.slug === store.slug ? " is-selected" : ""}`}>
            <input type="radio" name="store-dialog-choice" value={store.slug} checked={draft.slug === store.slug} onChange={() => setDraft(store)} />
            <span><strong>{store.name}</strong>{store.category && <small>{store.category}</small>}{store.productCount != null && <small>{store.productCount} sản phẩm</small>}</span></label>)}</div>
          {searching && <p className="store-picker__status" role="status">Đang tìm cửa hàng...</p>}
          {error && <div className="store-picker__error" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Thử lại</button></div>}
          {!searching && !error && !items.length && <p className="category-picker__empty" role="status">Không tìm thấy cửa hàng. Hãy thử từ khóa khác.</p>}
          {!searching && !error && items.length < total && <button type="button" className="store-picker__load" onClick={() => setPage(value => value + 1)}>Tải thêm cửa hàng ({items.length}/{total})</button>}
        </div>
        <footer className="category-picker__footer"><span>{draft.name}</span><div><button type="button" className="category-picker__cancel" onClick={() => setOpen(false)}>Hủy</button>
          <button type="button" className="category-picker__apply" onClick={() => { setChosen(draft); onChange(draft.slug); setOpen(false); }}>Áp dụng</button></div></footer>
      </div>
    </dialog>, document.body)}
  </section>;
}
