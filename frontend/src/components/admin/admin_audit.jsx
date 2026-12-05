import { useEffect, useRef, useState } from 'react';
import { AdminAvatar, AdminIcon, AdminPageHeader, AdminStatusBadge } from './admin_ui';
import { clinicToday, formatDate, formatNumber, shiftDate } from './clinic_report_data';
import { downloadReport } from './clinic_report_export';
import { auditActions, auditActor, auditDescription, auditDetails, auditEntities, auditField, auditOutcomes, auditRoles, auditTime, auditValue } from './admin_audit_data';
import './admin_audit.css';

const emptyFilters = { search: '', from: '', to: '', actorRole: '', action: '', entityType: '', outcome: '', accountId: '' };
const pageSizes = [10, 20, 50];
const entityOf = event => auditEntities[event.entity_type] || [event.entity_type ? 'Đối tượng khác' : 'Hệ thống', 'layers'];
const actionOf = event => auditActions[event.action] || auditActions.other;
const outcomeOf = event => auditOutcomes[event.outcome || event.metadata?.outcome] || auditOutcomes.success;
const roleOf = event => auditRoles[event.actor_role] || 'Chưa xác định';
const codeOf = event => event.entity_code || event.entity_id;

function AuditBadge({ item }) {
  const [label, icon, tone] = item;
  return <span className={`audit-badge tone-${tone}`}><AdminIcon name={icon} size={13} />{label}</span>;
}

function Actor({ event }) {
  const name = auditActor(event);
  return <span className="audit-person">
    <AdminAvatar name={name} image={event.actor_role === 'patient' ? undefined : event.actor_avatar} size="small" />
    <span><strong title={name}>{name}</strong><small>{roleOf(event)}</small></span>
  </span>;
}

function Entity({ event, full = false }) {
  const [label, icon] = entityOf(event);
  const code = codeOf(event);
  return <span className="audit-entity"><AdminIcon name={icon} size={16} />
    <span><strong>{label}</strong>{code && <small title={code}>{full || event.entity_code ? code : code.slice(0, 8)}</small>}</span>
  </span>;
}

function DateRange({ from, to, apply }) {
  const control = useRef(null);
  const [start, setStart] = useState(from);
  const [end, setEnd] = useState(to);
  const today = clinicToday();
  const label = from && to ? formatDate(from) + ' – ' + formatDate(to)
    : from ? 'Từ ' + formatDate(from) : to ? 'Đến ' + formatDate(to) : 'Tất cả thời gian';

  function update(first, last) {
    apply({ from: first, to: last });
    control.current.open = false;
    control.current.querySelector('summary').focus();
  }
  return <details ref={control} className="audit-popover audit-range" onToggle={event => {
    if (event.currentTarget.open) { setStart(from); setEnd(to); }
  }} onKeyDown={event => {
    if (event.key === 'Escape') { control.current.open = false; control.current.querySelector('summary').focus(); }
  }}>
    <summary className="admin-button" aria-label={'Khoảng thời gian, ' + label}>
      <AdminIcon name="calendar" size={16} />{label}<AdminIcon name="chevron" size={15} />
    </summary>
    <form className="audit-popover-panel" onSubmit={event => { event.preventDefault(); update(start, end); }}>
      <div className="audit-range-shortcuts">
        {[7, 30, 90].map(days => <button className="admin-button" type="button" key={days} onClick={() => update(shiftDate(today, 1 - days), today)}>{days} ngày</button>)}
      </div>
      <div className="audit-range-dates">
        <label>Từ ngày<input type="date" value={start} max={end || today} onChange={event => setStart(event.target.value)} /></label>
        <label>Đến ngày<input type="date" value={end} min={start || undefined} max={today} onChange={event => setEnd(event.target.value)} /></label>
      </div>
      <div className="audit-range-actions">
        <button className="admin-button" type="button" onClick={() => update('', '')}>Tất cả thời gian</button>
        <button className="admin-button admin-button-primary" type="submit" disabled={Boolean(start && end && start > end)}>Áp dụng</button>
      </div>
    </form>
  </details>;
}

function FilterSelect({ label, icon, options, value, onChange }) {
  return <span className="audit-select"><AdminIcon name={icon} size={15} />
    <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
      <option value="">{label}</option>
      {Object.entries(options).map(([key, item]) => <option value={key} key={key}>{Array.isArray(item) ? item[0] : item}</option>)}
    </select>
  </span>;
}

function AuditPages({ page, pages, pageSize, onPage, onSize, busy }) {
  const visible = pages <= 6 ? Array.from({ length: pages }, (_, index) => index + 1)
    : [...new Set([1, page - 1, page, page + 1, pages])].filter(index => index >= 1 && index <= pages).sort((a, b) => a - b);
  return <footer className="audit-pagination">
    <label>Hiển thị<select aria-label="Số dòng mỗi trang" value={pageSize} onChange={event => onSize(Number(event.target.value))}>
      {pageSizes.map(size => <option value={size} key={size}>{size}</option>)}
    </select> / trang</label>
    {pages > 1 && <nav aria-label="Phân trang nhật ký">
      <button type="button" aria-label="Trang trước" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}><AdminIcon name="arrowLeft" size={14} /></button>
      {visible.map((value, index) => <span key={value}>
        {index > 0 && value - visible[index - 1] > 1 && <span aria-hidden="true">…</span>}
        <button type="button" disabled={busy} aria-label={'Trang ' + value} aria-current={value === page ? 'page' : undefined} onClick={() => onPage(value)}>{value}</button>
      </span>)}
      <button type="button" aria-label="Trang sau" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}><AdminIcon name="arrowRight" size={14} /></button>
    </nav>}
  </footer>;
}

function Expandable({ title, icon, children, initialOpen }) {
  return <details className="audit-detail-card" open={initialOpen || undefined}>
    <summary><AdminIcon name={icon} size={16} /><strong>{title}</strong><AdminIcon name="chevron" size={15} /></summary>
    <div>{children}</div>
  </details>;
}

function AuditDetail({ event, onClose }) {
  const dialogRef = useRef(null);
  const [copied, setCopied] = useState('');
  const { before, after, changes, supplemental } = auditDetails(event.metadata || {});
  useEffect(() => {
    const dialog = dialogRef.current;
    const wide = window.matchMedia('(min-width: 1450px)');
    const show = () => {
      if (dialog.open) dialog.close();
      if (wide.matches) dialog.show();
      else dialog.showModal();
    };
    show();
    wide.addEventListener('change', show);
    return () => { wide.removeEventListener('change', show); dialog.close(); };
  }, []);

  async function copy(value) {
    try { await navigator.clipboard.writeText(value); setCopied('Đã sao chép mã.'); }
    catch { setCopied('Chưa sao chép được mã.'); }
  }

  return <dialog className="audit-inspector" ref={dialogRef} aria-labelledby="audit-inspector-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onKeyDown={event => { if (event.key === 'Escape' && !event.currentTarget.matches(':modal')) onClose(); }}>
    <header><h3 id="audit-inspector-title">Chi tiết nhật ký hoạt động</h3>
      <button type="button" className="admin-button admin-button-quiet" aria-label="Đóng chi tiết nhật ký" onClick={onClose}><AdminIcon name="close" size={18} /></button>
    </header>
    <div className="audit-inspector-body">
      <section className="audit-detail-card audit-detail-overview" aria-label="Thông tin sự kiện">
        <dl>
          <div><dt>Người thực hiện</dt><dd><Actor event={event} /></dd></div>
          <div><dt>Hành động</dt><dd><AuditBadge item={actionOf(event)} /></dd></div>
          <div><dt>Đối tượng</dt><dd><Entity event={event} full /></dd></div>
          <div><dt>Thời gian</dt><dd><time dateTime={event.created_at}>{auditTime(event.created_at)}</time></dd></div>
          <div><dt>Kết quả</dt><dd><AuditBadge item={outcomeOf(event)} /></dd></div>
        </dl>
        <p>{auditDescription(event)}</p>
      </section>
      <Expandable title="Thông tin bổ sung" icon="info" initialOpen>
        <dl>
          <div><dt>Mã nhật ký</dt><dd className="audit-copy"><span>{event.id}</span>
            <button type="button" className="admin-button admin-button-quiet" aria-label="Sao chép mã nhật ký" onClick={() => copy(event.id)}><AdminIcon name="copy" size={14} /></button>
          </dd></div>
          {codeOf(event) && <div><dt>Mã đối tượng</dt><dd className="audit-copy"><span>{codeOf(event)}</span>
            <button type="button" className="admin-button admin-button-quiet" aria-label="Sao chép mã đối tượng" onClick={() => copy(codeOf(event))}><AdminIcon name="copy" size={14} /></button>
          </dd></div>}
          {supplemental.map(([key, value]) => <div key={key}><dt>{auditField(key)}</dt><dd>{auditValue(key, value)}</dd></div>)}
        </dl>
        {copied && <p className="audit-copy-status" role="status">{copied}</p>}
      </Expandable>
      <Expandable title="Chi tiết thay đổi" icon="edit" initialOpen>
        {changes.length ? <div className="audit-compare">
          <table><thead><tr><th scope="col">Trường</th><th scope="col">Giá trị trước</th><th scope="col">Giá trị sau</th></tr></thead>
            <tbody>{changes.map(key => <tr key={key}><th scope="row">{auditField(key)}</th>
              <td><span>{auditValue(key, before[key])}</span></td><td><span>{auditValue(key, after[key])}</span></td>
            </tr>)}</tbody>
          </table>
        </div> : <p>Sự kiện này chưa có thay đổi được ghi nhận.</p>}
      </Expandable>
      {Object.keys(before).length > 0 && <Expandable title="Dữ liệu trước thay đổi (JSON)" icon="file"><pre>{JSON.stringify(before, null, 2)}</pre></Expandable>}
      {Object.keys(after).length > 0 && <Expandable title="Dữ liệu sau thay đổi (JSON)" icon="file"><pre>{JSON.stringify(after, null, 2)}</pre></Expandable>}
    </div>
  </dialog>;
}

function auditQuery(filters, page, size, sort, snapshot) {
  const query = new URLSearchParams({ page: String(page), pageSize: String(size), sort });
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  if (snapshot) query.set('snapshot', snapshot);
  return '/api/admin/audit-events?' + query;
}

export default function AdminAudit({ request, account, revision }) {
  const requestRef = useRef(request);
  requestRef.current = request;
  const [filters, setFilters] = useState(() => ({ ...emptyFilters, accountId: account?.id || '' }));
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(pageSizes[0]);
  const [sort, setSort] = useState('desc');
  const [response, setResponse] = useState(null);
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const opener = useRef(null);
  const exportRef = useRef(null);
  const exportMenu = useRef(null);
  const url = auditQuery(filters, page, pageSize, sort);
  const key = [url, revision, retry].join(':');
  const current = response?.key === key ? response : null;
  const loading = !current;
  const result = current?.data;
  const events = result?.events || [];
  const active = events.find(event => event.id === selected);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await requestRef.current(url, { signal: controller.signal });
        if (!controller.signal.aborted) {
          if (page > data.totalPages) setPage(data.totalPages);
          else setResponse({ key, data });
        }
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ key, error: error.message || 'Không thể tải nhật ký.' });
      }
    }, filters.search ? 240 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, key, filters.search, page]);
  useEffect(() => () => exportRef.current?.abort(), []);

  function update(patch) {
    setFilters(current => ({ ...current, ...patch }));
    setPage(1);
    setSelected(null);
    setExportError('');
  }

  function open(event, element) {
    opener.current = element;
    setSelected(event.id);
  }

  function close() {
    setSelected(null);
    requestAnimationFrame(() => opener.current?.focus());
  }

  async function exportExcel(all) {
    if (!result?.total || exportRef.current) return;
    exportMenu.current.open = false;
    const controller = new AbortController();
    exportRef.current = controller;
    setExporting(true);
    setExportError('');
    try {
      const rows = all ? [] : [...events];
      if (all) {
        const size = 100;
        let pages = Math.ceil(result.total / size);
        for (let index = 1; index <= pages; index++) {
          const data = await requestRef.current(auditQuery(filters, index, size, sort, result.snapshot), { signal: controller.signal });
          rows.push(...data.events);
          pages = data.totalPages;
        }
      }
      if (controller.signal.aborted) return;
      downloadReport([
        ['Nhật ký hoạt động MidHealth'], ['Phạm vi', all ? 'Kết quả đã lọc' : 'Trang đang xem'],
        ['Khoảng thời gian', filters.from ? formatDate(filters.from) : 'Tất cả', filters.to ? formatDate(filters.to) : 'Đến hiện tại'],
        ['Vai trò', auditRoles[filters.actorRole] || 'Tất cả'], ['Hành động', auditActions[filters.action]?.[0] || 'Tất cả'],
        ['Đối tượng', auditEntities[filters.entityType]?.[0] || 'Tất cả'], ['Kết quả', auditOutcomes[filters.outcome]?.[0] || 'Tất cả'],
        ...(filters.search ? [['Từ khóa', filters.search]] : []),
        ...(filters.accountId ? [['Mã tài khoản', filters.accountId]] : []),
        [], ['Thời gian', 'Người thực hiện', 'Vai trò', 'Hành động', 'Đối tượng', 'Mã đối tượng', 'Chi tiết', 'Kết quả', 'Mã nhật ký'],
        ...rows.map(event => [auditTime(event.created_at), auditActor(event), roleOf(event), actionOf(event)[0], entityOf(event)[0],
          codeOf(event), auditDescription(event), outcomeOf(event)[0], event.id]),
      ], 'midhealth-nhat-ky-' + clinicToday(), 'xlsx');
    } catch (error) {
      if (!controller.signal.aborted) setExportError(error.message || 'Không thể xuất nhật ký.');
    } finally {
      exportRef.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  }

  return <section className={`admin-audit-workspace${active ? ' has-inspector' : ''}`} aria-labelledby="admin-audit-title">
    <div className="audit-browser">
      <AdminPageHeader titleId="admin-audit-title" className="audit-title"
        title={<><span><AdminIcon name="history" size={24} /></span>Nhật ký hoạt động</>}
        description="Tra cứu thao tác đã ghi nhận, người thực hiện và thay đổi trên hệ thống."
        actions={<details className="audit-popover audit-export" ref={exportMenu}>
          <summary className="admin-button"><AdminIcon name="download" size={16} />{exporting ? 'Đang xuất…' : 'Xuất Excel'}<AdminIcon name="chevron" size={15} /></summary>
          <div className="audit-popover-panel">
            <button type="button" className="admin-button" disabled={loading || !events.length || exporting} onClick={() => exportExcel(false)}>Trang đang xem</button>
            <button type="button" className="admin-button" disabled={loading || !result?.total || exporting} onClick={() => exportExcel(true)}>Toàn bộ kết quả lọc</button>
          </div>
        </details>} />
      <div className="audit-filters">
        <div className="audit-filter-top">
          <label className="audit-search-field"><AdminIcon name="search" size={17} />
            <input aria-label="Tìm nhật ký" type="search" maxLength={100} placeholder="Tìm người thực hiện, hành động hoặc mã lịch hẹn…" value={filters.search}
              onChange={event => update({ search: event.target.value })} />
          </label>
          <DateRange from={filters.from} to={filters.to} apply={update} />
        </div>
        <div className="audit-filter-bottom">
          <FilterSelect label="Tất cả vai trò" icon="user" options={auditRoles} value={filters.actorRole} onChange={value => update({ actorRole: value })} />
          <FilterSelect label="Tất cả hành động" icon="edit" options={auditActions} value={filters.action} onChange={value => update({ action: value })} />
          <FilterSelect label="Tất cả đối tượng" icon="layers" options={auditEntities} value={filters.entityType} onChange={value => update({ entityType: value })} />
          <FilterSelect label="Tất cả kết quả" icon="check" options={auditOutcomes} value={filters.outcome} onChange={value => update({ outcome: value })} />
          <button className="admin-button admin-button-quiet" type="button" disabled={!Object.values(filters).some(Boolean)}
            onClick={() => update(emptyFilters)}>Xóa lọc</button>
        </div>
        {filters.accountId && <div className="audit-account-scope">
          <span>Tài khoản <strong>{account?.full_name || account?.email}</strong></span>
          <button className="admin-button" type="button" onClick={() => update({ accountId: '' })}>Xem mọi tài khoản</button>
        </div>}
      </div>
      <div className="audit-summary"><span role="status">{loading ? 'Đang tải nhật ký…' : result ? <>Tổng <strong>{formatNumber(result.total)}</strong> hoạt động</> : 'Không tải được nhật ký'}</span>
        <button type="button" className="admin-button admin-button-quiet" title="Làm mới nhật ký" aria-label="Làm mới nhật ký" disabled={loading}
          onClick={() => { setSelected(null); setRetry(value => value + 1); }}><AdminIcon name="refresh" size={16} /></button>
      </div>
      {exportError && <p className="audit-message" role="alert">{exportError}</p>}
      {current?.error && <div className="audit-message" role="alert"><p>{current.error}</p>
        <button type="button" className="admin-button" onClick={() => setRetry(value => value + 1)}>Thử lại</button>
      </div>}
      {!current?.error && <div className="audit-table-wrap">
        <table className="audit-table" aria-label="Danh sách hoạt động"><thead><tr>
          <th scope="col" aria-sort={sort === 'asc' ? 'ascending' : 'descending'}><button type="button" onClick={() => {
            setSort(value => value === 'desc' ? 'asc' : 'desc'); setPage(1); setSelected(null);
          }}>Thời gian <AdminIcon name={sort === 'asc' ? 'arrowUp' : 'arrowDown'} size={14} /></button></th>
          <th scope="col">Người thực hiện</th><th scope="col">Hành động</th>
          <th scope="col" className="audit-entity-column">Đối tượng</th><th scope="col">Chi tiết</th>
          <th scope="col" className="audit-outcome-column">Kết quả</th><th scope="col" aria-label="Mở chi tiết" />
        </tr></thead><tbody>
          {events.map(event => <tr key={event.id} className={selected === event.id ? 'is-selected' : undefined}
            onClick={click => {
              if (!click.target.closest('button')) open(event, click.currentTarget.querySelector('button'));
            }}>
            <td><time dateTime={event.created_at}>{auditTime(event.created_at)}</time></td>
            <td><Actor event={event} /></td><td><AuditBadge item={actionOf(event)} /></td>
            <td className="audit-entity-column"><Entity event={event} /></td>
            <td className="audit-description">{auditDescription(event)}</td>
            <td className="audit-outcome-column"><AuditBadge item={outcomeOf(event)} /></td>
            <td><button type="button" className="audit-open" aria-label={'Xem chi tiết ' + auditDescription(event)}
              aria-haspopup="dialog" aria-expanded={selected === event.id} onClick={click => open(event, click.currentTarget)}><AdminIcon name="more" size={18} /></button></td>
          </tr>)}
          {!events.length && <tr className="audit-table-empty"><td colSpan={7}>{loading ? 'Đang đọc dữ liệu…' : 'Không có hoạt động phù hợp với bộ lọc.'}</td></tr>}
        </tbody></table>
      </div>}
      <AuditPages page={page} pages={result?.totalPages || 1} pageSize={pageSize} busy={loading}
        onPage={value => { setPage(value); setSelected(null); }} onSize={value => { setPageSize(value); setPage(1); setSelected(null); }} />
    </div>
    {active && <AuditDetail key={active.id} event={active} onClose={close} />}
  </section>;
}
