import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import type { CategoryNode } from "../../api/catalogApi";
import "./CategoryFilter.css";

const flatten = (items: CategoryNode[]): CategoryNode[] => items.flatMap(item => [item, ...flatten(item.children)]);
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();

export default function CategoryFilter({ categories, selected, onChange }: {
  categories: CategoryNode[]; selected: string; onChange: (slug: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(selected);
  const [query, setQuery] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const all = flatten(categories);
  const preview = categories.slice(0, 6);
  const chosen = all.find(category => category.slug === selected);
  const hiddenChoice = chosen && !preview.some(category => category.id === chosen.id) ? chosen : null;
  const term = normalize(query.trim());
  const groups = categories.map(root => ({ root, children: flatten(root.children) }))
    .map(group => ({ ...group, children: !term || normalize(group.root.name).includes(term)
      ? group.children : group.children.filter(category => normalize(category.name).includes(term)) }))
    .filter(group => !term || normalize(group.root.name).includes(term) || group.children.length);

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    search.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { if (element.open) element.close(); document.body.style.overflow = overflow; opener.current?.focus({ preventScroll: true }); };
  }, [open]);

  function showAll() { setDraft(selected); setQuery(""); setOpen(true); }
  function option(category: CategoryNode, root = false) {
    return <label key={category.id} className={`category-picker__option${draft === category.slug ? " is-selected" : ""}${root ? " is-root" : ""}`}>
      <input type="radio" name="category-dialog-choice" value={category.slug} checked={draft === category.slug} onChange={() => setDraft(category.slug)} />
      <span>{root ? `Tất cả ${category.name.toLowerCase()}` : category.name}</span>
    </label>;
  }

  return <section className="catalog-category-filter">
    <h3>Danh mục <span aria-hidden="true">⌄</span></h3>
    {preview.map(category => <label key={category.id}><input type="checkbox" checked={selected === category.slug}
      onChange={event => onChange(event.target.checked ? category.slug : "")} />{category.name}</label>)}
    {hiddenChoice && <label className="catalog-category-selected"><input type="checkbox" checked onChange={() => onChange("")} />{hiddenChoice.name}</label>}
    {all.length > preview.length && <button ref={opener} type="button" className="catalog-category-more" aria-haspopup="dialog" aria-expanded={open} onClick={showAll}>Xem thêm <span>({all.length})</span></button>}
    {open && createPortal(<dialog ref={dialog} className="category-picker" aria-labelledby="category-picker-title"
      onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={event => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div className="category-picker__panel">
        <header className="category-picker__header"><div><h2 id="category-picker-title">Chọn danh mục</h2><p>Tìm và chọn danh mục bạn muốn khám phá.</p></div>
          <button type="button" className="category-picker__close" aria-label="Đóng danh mục" onClick={() => setOpen(false)}><X size={20} /></button></header>
        <div className="category-picker__search"><Search size={18} aria-hidden="true" /><input ref={search} value={query} onChange={event => setQuery(event.target.value)} placeholder="Tìm danh mục..." aria-label="Tìm danh mục" />
          {query && <button type="button" aria-label="Xóa tìm kiếm danh mục" onClick={() => { setQuery(""); search.current?.focus(); }}><X size={16} /></button>}</div>
        <div className="category-picker__body">
          <label className={`category-picker__option category-picker__all${draft === "" ? " is-selected" : ""}`}><input type="radio" name="category-dialog-choice" value="" checked={draft === ""} onChange={() => setDraft("")} /><span>Tất cả danh mục</span></label>
          {groups.map(group => <section key={group.root.id} className="category-picker__group"><h3>{group.root.name}</h3>
            <div className="category-picker__choices">{option(group.root, true)}{group.children.map(category => option(category))}</div></section>)}
          {!groups.length && <p className="category-picker__empty" role="status">Không tìm thấy danh mục. Hãy thử từ khóa khác.</p>}
        </div>
        <footer className="category-picker__footer"><span>{all.find(category => category.slug === draft)?.name || "Tất cả danh mục"}</span><div>
          <button type="button" className="category-picker__cancel" onClick={() => setOpen(false)}>Hủy</button>
          <button type="button" className="category-picker__apply" onClick={() => { onChange(draft); setOpen(false); }}>Áp dụng</button></div></footer>
      </div>
    </dialog>, document.body)}
  </section>;
}
