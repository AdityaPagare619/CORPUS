import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

export type ToastTone = 'neutral' | 'success' | 'warning';
export interface ToastItem { id: number; title: string; message?: string; tone: ToastTone; }

interface ToastCtx { toast: (title: string, message?: string, tone?: ToastTone) => void; }

const Ctx = createContext<ToastCtx | null>(null);
export function useToast(): ToastCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useToast outside provider');
  return c;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const toast = useCallback((title: string, message?: string, tone: ToastTone = 'neutral') => {
    const id = ++seq.current;
    setItems((prev) => [...prev, { id, title, message, tone }]);
    window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 5200);
  }, []);
  const value = useMemo(() => ({ toast }), [toast]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone} visible`}>
            <span className="toast-mark">{t.tone === 'success' ? '✓' : t.tone === 'warning' ? '!' : '·'}</span>
            <span><b>{t.title}</b><small>{t.message}</small></span>
            <button aria-label="Dismiss" onClick={() => setItems((prev) => prev.filter((x) => x.id !== t.id))}>×</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
