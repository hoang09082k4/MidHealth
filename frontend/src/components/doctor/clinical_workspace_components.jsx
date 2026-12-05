import { useEffect, useRef } from 'react';

export function WorkspacePageHeader({ eyebrow, title, description, actions, className = '' }) {
  return <header className={`mh-page-header ${className}`.trim()}>
    {eyebrow && <p className="mh-page-eyebrow">{eyebrow}</p>}
    <div className="mh-page-header-row">
      <div className="mh-page-heading-copy">
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="mh-page-actions">{actions}</div>}
    </div>
  </header>;
}

export function FormField({ label, htmlFor, required = false, hint, error, children, className = '', rootRef }) {
  const errorId = htmlFor ? `${htmlFor}-error` : undefined;
  const hintId = htmlFor ? `${htmlFor}-hint` : undefined;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(' ') || undefined;
  return <div ref={rootRef} className={`mh-field ${className}`.trim()}>
    {label && <label className="mh-field-label" htmlFor={htmlFor}>
      {label}{required && <span className="mh-field-required" aria-hidden="true"> *</span>}
      {required && <span className="mh-visually-hidden"> · bắt buộc</span>}
    </label>}
    {typeof children === 'function' ? children({ 'aria-describedby': describedBy, 'aria-invalid': Boolean(error) }) : children}
    {hint && <small id={hintId} className="mh-field-hint">{hint}</small>}
    {error && <small id={errorId} className="mh-field-error" role="alert">{error}</small>}
  </div>;
}

export function ContentCard({ title, description, actions, className = '', children, ...props }) {
  return <section className={`mh-content-card ${className}`.trim()} {...props}>
    {(title || description || actions) && <header className="mh-content-card-header">
      <div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>
      {actions && <div className="mh-content-card-actions">{actions}</div>}
    </header>}
    {children}
  </section>;
}

export function EmptyState({ title, description, action, className = '' }) {
  return <div className={`mh-empty-state ${className}`.trim()} role="status">
    <span className="mh-empty-state-mark" aria-hidden="true">—</span>
    <strong>{title}</strong>
    {description && <p>{description}</p>}
    {action && <div className="mh-empty-state-action">{action}</div>}
  </div>;
}

export function ConfirmDialog({ title, description, confirmLabel = 'Xác nhận', cancelLabel = 'Quay lại', onConfirm, onCancel }) {
  const cancelRef = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return <div className="mh-confirm-backdrop" role="presentation" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); onCancel(); return; }
    if (event.key !== 'Tab') return;
    const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')];
    if (!controls.length) return;
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !event.currentTarget.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !event.currentTarget.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  }}>
    <section className="mh-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="mh-confirm-title" aria-describedby="mh-confirm-description" tabIndex={-1}>
      <h2 id="mh-confirm-title">{title}</h2>
      <p id="mh-confirm-description">{description}</p>
      <div className="mh-confirm-actions">
        <button ref={cancelRef} type="button" className="secondary" onClick={onCancel}>{cancelLabel}</button>
        <button type="button" className="mh-confirm-destructive" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </section>
  </div>;
}

export function DataTable({ columns, rows, getRowKey, emptyState, className = '' }) {
  return <div className={`mh-data-table-wrap ${className}`.trim()}>
    {rows?.length ? <table className="mh-data-table">
      <thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, rowIndex) => <tr key={getRowKey ? getRowKey(row) : row.id || rowIndex}>
        {columns.map(column => <td key={column.key} data-label={column.label}>
          {column.render ? column.render(row, rowIndex) : row[column.key]}
        </td>)}
      </tr>)}</tbody>
    </table> : emptyState}
  </div>;
}
