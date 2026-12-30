'use client';

import * as React from 'react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const cls = `isp-btn isp-btn-${variant}${size === 'sm' ? ' isp-btn-sm' : ''}${className ? ` ${className}` : ''}`;
  return (
    <button {...rest} disabled={disabled || loading} className={cls}>
      {loading ? 'Working…' : children}
    </button>
  );
}

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  helperText?: string;
}

export function Input({ label, error, helperText, id, className = '', ...rest }: InputProps) {
  const autoId = React.useId();
  const fieldId = id ?? autoId;
  const descId = error ? `${fieldId}-err` : helperText ? `${fieldId}-help` : undefined;
  return (
    <div className="isp-field">
      <label className="isp-label" htmlFor={fieldId}>
        {label}
      </label>
      <input
        {...rest}
        id={fieldId}
        aria-invalid={Boolean(error)}
        aria-describedby={descId}
        className={`isp-input${error ? ' isp-input-error' : ''}${className ? ` ${className}` : ''}`}
      />
      {error ? (
        <span id={`${fieldId}-err`} className="isp-field-error" role="alert">
          {error}
        </span>
      ) : helperText ? (
        <span id={`${fieldId}-help`} className="isp-field-help">
          {helperText}
        </span>
      ) : null}
    </div>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
  error?: string;
}

export function Select({ label, options, error, id, ...rest }: SelectProps) {
  const autoId = React.useId();
  const fieldId = id ?? autoId;
  return (
    <div className="isp-field">
      <label className="isp-label" htmlFor={fieldId}>
        {label}
      </label>
      <select {...rest} id={fieldId} aria-invalid={Boolean(error)} className="isp-select">
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      {error ? (
        <span className="isp-field-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info';
  children: React.ReactNode;
}) {
  return <span className={`isp-badge isp-badge-${tone}`}>{children}</span>;
}

export function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`isp-card${className ? ` ${className}` : ''}`}>{children}</div>;
}

export interface TabItem {
  id: string;
  label: string;
}

export function Tabs({
  items,
  activeId,
  onChange,
}: {
  items: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="isp-tabs" role="tablist">
      {items.map((tab) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`isp-tab${active ? ' isp-tab-active' : ''}`}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  title,
  wide = false,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="isp-modal-backdrop" onClick={onClose}>
      <div
        className={`isp-modal${wide ? ' isp-modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 17 }}>{title}</h2>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            ✕
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export interface TableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
}

export function Table<T extends { id?: string; membershipId?: string | null }>({
  columns,
  rows,
  loading = false,
  emptyText = 'No records found.',
  hasMore = false,
  onLoadMore,
}: {
  columns: TableColumn<T>[];
  rows: T[];
  loading?: boolean;
  emptyText?: string;
  hasMore?: boolean;
  onLoadMore?: () => void;
}) {
  if (loading && rows.length === 0) return <LoadingState />;
  if (!loading && rows.length === 0) return <EmptyState message={emptyText} />;

  return (
    <div>
      <div className="isp-table-wrap">
        <table className="isp-table">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key}>{col.header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={row.id ?? row.membershipId ?? String(idx)}>
                {columns.map((col) => (
                  <td key={col.key}>{col.render(row)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {hasMore && onLoadMore ? (
        <div style={{ marginTop: 12, textAlign: 'center' }}>
          <Button type="button" variant="secondary" size="sm" loading={loading} onClick={onLoadMore}>
            Load more
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function EmptyState({ message }: { message: string }) {
  return <div className="isp-state">{message}</div>;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="isp-state" role="alert">
      <p style={{ color: 'var(--isp-danger)', marginTop: 0 }}>{message}</p>
      {onRetry ? (
        <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function LoadingState({ message = 'Loading…' }: { message?: string }) {
  return (
    <div className="isp-state" role="status">
      {message}
    </div>
  );
}

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

const ToastContext = React.createContext<{
  push: (message: string, tone?: 'info' | 'success' | 'error') => void;
} | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const nextId = React.useRef(1);

  const push = React.useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = nextId.current++;
    setToasts((prev) => [...prev, { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="isp-toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} role="status" className={`isp-toast isp-toast-${t.tone}`}>
            <span>{t.message}</span>
            <button
              type="button"
              style={{ background: 'transparent', border: 'none', color: '#fff', cursor: 'pointer' }}
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              aria-label="Dismiss"
            >
              ✕
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
