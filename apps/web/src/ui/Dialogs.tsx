"use client";
// Command palette and keyboard help (native <dialog> for focus trapping and Escape).
import { useEffect, useMemo, useRef, useState } from "react";
import { VARIABLES } from "@terra/domain";
import { exportSummary, selectCity, set, toggleAnomaly, useApp } from "../store.ts";
import { LAYER_LABEL } from "./fmt.ts";

function useDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
    const c = () => onClose();
    d.addEventListener("close", c);
    return () => d.removeEventListener("close", c);
  }, [open, onClose]);
  return ref;
}

export function Palette() {
  const open = useApp((s) => s.palette);
  const close = useMemo(() => () => set({ palette: false }), []);
  const ref = useDialog(open, close);
  const [q, setQ] = useState(""), [k, setK] = useState(0);
  const fx = useApp((s) => s.fx);
  const items = useMemo(() => {
    const t = q.trim().toLowerCase();
    const cities = (fx?.cities ?? []).filter((c) => t.length > 0 && c.name.toLowerCase().includes(t)).slice(0, 8).map((c) => ({ label: `${c.name}, ${c.country}`, run: () => selectCity(c.id) }));
    const layers = VARIABLES.filter((v) => !t || LAYER_LABEL[v].toLowerCase().includes(t)).map((v) => ({ label: `Layer: ${LAYER_LABEL[v]}`, run: () => set({ layer: v }) }));
    const acts = [
      { label: "Go to 2024", run: () => set({ year: 2024 }) }, { label: "Go to 2090", run: () => set({ year: 2090 }) },
      { label: "Toggle compare", run: () => set((s) => ({ compare: { ...s.compare, on: !s.compare.on } })) },
      { label: "Unusual for its year", run: () => toggleAnomaly(true) },
      { label: "Toggle list view", run: () => set((s) => ({ listView: !s.listView })) },
      { label: "Toggle reduced motion", run: () => set((s) => ({ reduced: !s.reduced })) },
      { label: "Export risk summary", run: () => exportSummary() },
    ].filter((a) => !t || a.label.toLowerCase().includes(t));
    return [...cities, ...layers, ...acts];
  }, [q, fx]);
  const run = (i: number) => { items[i]?.run(); set({ palette: false }); setQ(""); };
  return (
    <dialog ref={ref} className="dialog palette" aria-label="Command palette">
      <input autoFocus placeholder="Search cities, layers, actions…" value={q} role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={`pi-${k}`}
        onChange={(e) => { setQ(e.target.value); setK(0); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setK(Math.min(items.length - 1, k + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setK(Math.max(0, k - 1)); } if (e.key === "Enter") { e.preventDefault(); run(k); } }} />
      <ul id="palette-list" role="listbox">{items.map((it, i) => <li key={i} id={`pi-${i}`} role="option" aria-selected={i === k}><button onClick={() => run(i)}>{it.label}</button></li>)}</ul>
    </dialog>
  );
}

export function Help() {
  const open = useApp((s) => s.help);
  const close = useMemo(() => () => set({ help: false }), []);
  const ref = useDialog(open, close);
  const keys = [["⌘K / Ctrl K / /", "search and commands"], ["Space", "play / pause years"], ["← →", "one year (Shift: ten)"], ["1 – 6", "layers"], ["C", "compare with 2024"], ["A", "unusual for its year"], ["L", "list view"], ["M", "reduced motion"], ["P", "pause all motion"], ["Esc", "back"]];
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="help-title">
      <h2 id="help-title">Keyboard</h2>
      <table><tbody>{keys.map(([a, b]) => <tr key={a}><th scope="row"><kbd>{a}</kbd></th><td>{b}</td></tr>)}</tbody></table>
      <button onClick={close}>Close</button>
    </dialog>
  );
}
