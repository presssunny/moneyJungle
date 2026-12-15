import { useState } from "react";
import { apiErrorMessage } from "../../services/api";
import { createCategory, updateCategory } from "../../services/planning.service";
import type { Category } from "../../types/models";
import { Button } from "./Button";
import { Input } from "./Input";
import { Select } from "./Select";

const NEW = "__new";

/**
 * The canonical category select for incomes or expenses, with "+ קטגוריה חדשה" in place and renaming of her own
 * category (P0/M6). Everything lives in the one categories table; every page reloads its lookups from the
 * `categories` change event. A system category is shared by all users, so it is never renamed here.
 */
export function CategoryPicker({ categories, value, onChange, type = "expense", label = "קטגוריה", placeholder = "ללא קטגוריה" }:
  { categories: Category[]; value: number | null; onChange: (id: number | null) => void; type?: "expense" | "income"; label?: string; placeholder?: string }) {
  const [mode, setMode] = useState<"" | "create" | "rename">("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [local, setLocal] = useState<Category[]>([]);
  const all = [...categories.map((c) => local.find((l) => l.id === c.id) ?? c), ...local.filter((l) => !categories.some((c) => c.id === l.id))];
  const current = all.find((c) => c.id === value);
  const own = current && current.userId !== null;

  async function save() {
    if (!name.trim()) return;
    setBusy(true);setError("");
    try {
      const saved = mode === "rename" && current ? await updateCategory(current.id, { name: name.trim() }) : await createCategory({ name: name.trim(), type });
      setLocal((list) => [...list.filter((c) => c.id !== saved.id), saved]);
      onChange(saved.id);setMode("");setName("");
    } catch (err) { setError(apiErrorMessage(err)); }
    finally { setBusy(false); }
  }

  return <div className="category-picker">
    <Select label={label} placeholder={placeholder} value={value ?? ""} options={[...all.map((c) => ({ value: c.id, label: c.name })), { value: NEW, label: "+ קטגוריה חדשה…" }]}
      onChange={(e) => { if (e.target.value === NEW) { setMode("create");setName("");return; } onChange(e.target.value ? Number(e.target.value) : null); }} />
    {own && !mode && <Button type="button" size="sm" variant="ghost" onClick={() => { setMode("rename");setName(current.name); }}>שינוי שם הקטגוריה</Button>}
    {mode && <div className="category-picker-new">
      <Input label={mode === "rename" ? "שם חדש לקטגוריה" : "שם הקטגוריה החדשה"} value={name} maxLength={120} autoFocus onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault();void save(); } }} />
      <Button type="button" size="sm" disabled={busy || !name.trim()} onClick={() => void save()}>{mode === "rename" ? "שמירה" : "יצירה"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={() => { setMode("");setError(""); }}>ביטול</Button>
      {error && <p role="alert" className="error-message">{error}</p>}
    </div>}
  </div>;
}
