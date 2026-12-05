import { useEffect, useMemo, useRef, useState } from 'react';
import { EmptyState } from './clinical_workspace_components';
import { DepartmentScheduleHeading, DepartmentScheduleTabs, ScheduleAvatar, SchedulePeriodPicker, scheduleWeekRange } from './department_schedule';
import { LeaveRequestImpact, RequestDecision } from './department_request_actions';
import { ProposalSlotGroups, proposalPeriod, proposalSize, useScheduleProposalDetail } from './schedule_proposal_details';
import { planModeLabels } from '../../../../shared/schedule_proposal_plan.mjs';
import './department_requests.css';

const count = value => value == null ? '—' : value.toLocaleString('vi-VN');
const dateLabel = date => date?.split('-').reverse().join('/') || '—';
const time = value => value?.slice(0, 5) || '—';
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const submittedDate = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });
const pageSize = 7;
const statuses = { pending: 'Chờ duyệt', approved: 'Đã duyệt', partially_approved: 'Duyệt một phần', rejected: 'Từ chối', returned: 'Cần chỉnh sửa', withdrawn: 'Đã rút' };
const leaveTypes = { annual: 'Nghỉ phép năm', sick: 'Nghỉ ốm', personal: 'Việc cá nhân', emergency: 'Nghỉ đột xuất' };
const shifts = { morning: 'Ca sáng', afternoon: 'Ca chiều', full: 'Sáng và chiều' };

function proposalEntry(raw) {
  const start = time(raw.start_time);
  const end = time(raw.end_time);
  const shift = start >= '12:00' ? 'afternoon' : end > '12:00' ? 'full' : 'morning';
  const adjustment = raw.action === 'update';
  return {
    key: `proposal:${raw.id}`, raw, kind: adjustment ? 'change' : 'create', shift, doctor: raw.doctor || { full_name: 'Bác sĩ' },
    type: adjustment ? 'Thay đổi lịch' : planModeLabels[raw.mode] || 'Tạo lịch mới', date: raw.slot_date, period: proposalPeriod(raw),
    clock: raw.mode ? proposalSize(raw) : `${start} – ${end}`, created: raw.submitted_at || '', status: raw.status,
    content: adjustment ? 'Điều chỉnh khung giờ đã công bố' : 'Mở thêm khung giờ nhận khám',
  };
}

function leaveEntry(raw) {
  const duration = Math.round((Date.parse(raw.end_date) - Date.parse(raw.start_date)) / 86400000) + 1;
  return {
    key: `leave:${raw.id}`, raw, kind: 'leave', doctor: raw.doctor || { full_name: raw.doctor_name || 'Bác sĩ' },
    type: raw.leave_type === 'emergency' ? 'Nghỉ đột xuất' : 'Nghỉ phép',
    date: raw.start_date, period: raw.start_date === raw.end_date ? dateLabel(raw.start_date) : `${dateLabel(raw.start_date)} – ${dateLabel(raw.end_date)}`,
    clock: duration > 1 ? `${count(duration)} ngày` : 'Cả ngày', created: raw.created_at || '',
    status: raw.status === 'revision_required' ? 'returned' : raw.status, content: leaveTypes[raw.leave_type] || 'Yêu cầu nghỉ',
  };
}

function StatusBadge({ status }) {
  return <span className={`head-request-badge is-${status}`}>{statuses[status] || status}</span>;
}

function RequestDoctor({ doctor }) {
  return <div className="head-request-doctor"><ScheduleAvatar doctor={doctor} />
    <span><strong>{doctor.full_name}</strong><small>{doctor.title || 'Bác sĩ'}</small></span>
  </div>;
}

function ReviewSummary({ rows, loaded, isLeave, range, Icon }) {
  const metrics = [
    [isLeave ? 'Tổng yêu cầu' : 'Tổng đề xuất', rows.length, 'appointments', 'blue'],
    ['Chờ duyệt', rows.filter(row => row.status === 'pending').length, 'clock', 'amber'],
    ['Đã duyệt', rows.filter(row => ['approved', 'partially_approved'].includes(row.status)).length, 'check', 'green'],
    ['Từ chối', rows.filter(row => row.status === 'rejected').length, 'close', 'red'],
  ];
  return <section className="head-schedule-card head-request-summary" aria-labelledby="head-request-summary-title">
    <header><h2 id="head-request-summary-title"><Icon name="reports" />{isLeave ? 'Tổng quan yêu cầu' : 'Tóm tắt phê duyệt'}</h2><small>{range}</small></header>
    <div>{metrics.map(([label, value, icon, tone]) => <article className={`head-request-metric tone-${tone}`} key={label}>
      <span className={`head-schedule-metric-icon tone-${tone}`}><Icon name={icon} /></span><span>{label}</span><strong>{loaded ? count(value) : '—'}</strong>
    </article>)}</div>
  </section>;
}

function RequestRows({ rows, selectedKey, isLeave, canReview, onSelect, onDecision, Icon }) {
  return <table className="head-request-table" aria-label={isLeave ? 'Danh sách yêu cầu thay đổi và nghỉ' : 'Danh sách đề xuất lịch'}>
    <thead><tr>
      <th scope="col">Bác sĩ</th><th scope="col">{isLeave ? 'Loại yêu cầu' : 'Loại đề xuất'}</th>
      <th scope="col">{isLeave ? 'Thời gian áp dụng' : 'Ngày khám'}</th>
      {isLeave ? <th scope="col" className="request-content">Nội dung</th> : <><th scope="col">Khung giờ</th><th scope="col" className="request-capacity">Sức chứa</th></>}
      <th scope="col" className="request-reason">{isLeave ? 'Lý do' : 'Ghi chú đề xuất'}</th><th scope="col">Trạng thái</th><th scope="col" className="request-actions">Thao tác</th>
    </tr></thead>
    <tbody>{rows.map(row => <tr key={row.key} className={selectedKey === row.key ? 'is-selected' : undefined}>
      <th scope="row"><RequestDoctor doctor={row.doctor} /></th>
      <td className="request-type"><span className={`head-request-badge is-${row.kind}`}>{row.type}</span></td>
      <td className="request-date">{row.period}{isLeave && <small>{row.clock}</small>}</td>
      {isLeave ? <td className="request-content">{row.content}</td> : <><td className="request-clock">{row.clock}</td><td className="request-capacity">{row.raw.mode ? 'Theo khung' : count(row.raw.capacity)}</td></>}
      <td className="request-reason"><span title={(row.kind === 'leave' ? row.raw.reason : row.raw.request_note) || undefined}>{(row.kind === 'leave' ? row.raw.reason : row.raw.request_note) || '—'}</span></td>
      <td className="request-status"><StatusBadge status={row.status} /></td>
      <td className="request-actions"><div>
        <button type="button" className="head-request-view" aria-label={`Chi tiết · ${row.doctor.full_name} · ${row.period}`} aria-pressed={selectedKey === row.key} onClick={() => onSelect(row)}>
          <Icon name="eye" />Chi tiết
        </button>
        {canReview(row) && <>
          <button type="button" className="head-request-quick is-approve" aria-label={`Xem và duyệt · ${row.doctor.full_name} · ${row.period}`} title="Xem và duyệt" onClick={() => onDecision(row, 'approved')}><Icon name="check" /></button>
          <button type="button" className="head-request-quick is-reject" aria-label={`Từ chối · ${row.doctor.full_name} · ${row.period}`} title="Từ chối" onClick={() => onDecision(row, 'rejected')}><Icon name="close" /></button>
        </>}
      </div></td>
    </tr>)}</tbody>
  </table>;
}

export default function DepartmentRequests({ tab, api, headId, today, clinicTime, onNavigate, onCreate, onChanged, initialProposalId, initialDate, Icon }) {
  const isLeave = tab === 'leave';
  const [anchor, setAnchor] = useState(initialDate || '');
  const [doctorId, setDoctorId] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [order, setOrder] = useState('recent');
  const [page, setPage] = useState(null);
  const [selection, setSelection] = useState(initialProposalId ? `proposal:${initialProposalId}` : '');
  const [review, setReview] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [detail, setDetail] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [impactRevision, setImpactRevision] = useState(0);
  const [notice, setNotice] = useState('');
  const panel = useRef(null);
  const week = anchor ? scheduleWeekRange(anchor) : null;
  const query = week ? new URLSearchParams({ from: week.from, to: week.to }).toString() : '';
  const key = `${tab}/${query}/${refresh}`;
  const current = snapshot?.key === key ? snapshot : null;
  const data = snapshot?.query === query ? snapshot : null;

  useEffect(() => {
    let active = true;
    const leaveQuery = new URLSearchParams(query);
    if (isLeave) leaveQuery.set('impact', '0'); else leaveQuery.set('summary', '1');
    const proposalQuery = new URLSearchParams(query);
    proposalQuery.set('action', isLeave ? 'update' : 'create');
    Promise.allSettled([
      api(`/api/doctor/schedule-proposals?${proposalQuery}`),
      api(`/api/doctor/leave-requests?${leaveQuery}`),
    ]).then(([proposals, leaves]) => {
      if (active) setSnapshot({
        key, query, proposals: proposals.value, leaves: leaves.value,
        errors: [proposals, leaves].filter(result => result.status === 'rejected').map(result => result.reason.message),
      });
    });
    return () => { active = false; };
  }, [api, isLeave, key, query]);

  const entries = useMemo(() => {
    const proposals = (data?.proposals?.proposals || []).filter(raw => !isLeave || raw.action === 'update').map(proposalEntry);
    return isLeave ? [...proposals, ...(data?.leaves?.requests || []).map(leaveEntry)] : proposals;
  }, [data, isLeave]);
  const doctors = [...new Map(entries.map(entry => [entry.raw.doctor_id, entry.doctor])).entries()]
    .sort((left, right) => left[1].full_name.localeCompare(right[1].full_name, 'vi'));
  const scoped = entries.filter(row => (!doctorId || doctorId === row.raw.doctor_id)
    && (!category || category === (isLeave ? row.kind : row.raw.mode || 'legacy')));
  const rows = scoped.filter(row => !status || row.status === status)
    .sort((left, right) => (order === 'doctor' ? left.doctor.full_name.localeCompare(right.doctor.full_name, 'vi') : 0)
      || Number(right.status === 'pending') - Number(left.status === 'pending') || right.created.localeCompare(left.created) || left.key.localeCompare(right.key));
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const selectedIndex = rows.findIndex(row => row.key === selection);
  const currentPage = Math.min(page ?? Math.max(1, Math.floor(selectedIndex / pageSize) + 1), pageCount);
  const start = (currentPage - 1) * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  const selected = rows.find(row => row.key === selection) || pageRows[0];
  const detailId = selected?.kind === 'leave' && selected.status === 'pending' ? selected.raw.id : '';
  const impactKey = `${detailId}/${impactRevision}`;
  const impact = detail?.key === impactKey ? detail : null;
  const planRecord = useScheduleProposalDetail(api, selected?.raw.mode ? selected.raw.id : '', refresh);
  const plan = planRecord?.data;
  const conflicts = Object.keys(plan?.conflicts || {}).length;

  useEffect(() => {
    if (!detailId) return undefined;
    let active = true;
    api(`/api/doctor/leave-requests?${new URLSearchParams({ requestId: detailId })}`).then(
      result => { if (active) setDetail({ key: impactKey, data: result.requests?.[0]?.impact ?? null }); },
      cause => { if (active) setDetail({ key: impactKey, error: cause.message }); },
    );
    return () => { active = false; };
  }, [api, detailId, impactKey]);

  const retry = () => { setRefresh(value => value + 1); setImpactRevision(value => value + 1); };
  const canReview = row => row.status === 'pending' && row.raw.doctor_id !== headId;
  const elapsed = row => row.kind !== 'leave' && !row.raw.mode && (row.date < today || (row.date === today && time(row.raw.start_time) <= clinicTime()));
  const canApprove = row => canReview(row) && !elapsed(row)
    && (!row.raw.mode || (plan?.id === row.raw.id && !conflicts))
    && (row.kind !== 'leave' || (detailId === row.raw.id && impact?.data?.total === 0));
  const select = row => {
    setSelection(row.key);
    setPage(currentPage);
    if (panel.current) {
      panel.current.focus({ preventScroll: true });
      if (window.innerWidth < 1200) panel.current.scrollIntoView({ block: 'nearest' });
    }
  };
  const decide = (row, decision) => {
    select(row);
    if (!canReview(row) || (decision === 'approved' && !canApprove(row))) return;
    setReview({ entry: row, decision, proposal: row.raw.mode ? plan : null });
  };
  const save = (entry, updated, decision) => {
    const name = entry.kind === 'leave' ? 'leaves' : 'proposals';
    const field = entry.kind === 'leave' ? 'requests' : 'proposals';
    setSnapshot(previous => previous?.[name] ? ({
      ...previous,
      [name]: { ...previous[name], [field]: previous[name][field].map(row => row.id === entry.raw.id ? { ...row, ...updated } : row) },
    }) : previous);
    setReview(null);
    if (decision === 'approved') {
      setNotice(entry.kind === 'leave' ? 'Đã duyệt nghỉ phép và khóa các khung giờ chưa có lượt đặt.' : 'Đã duyệt và công bố khung giờ.');
    } else if (decision === 'partially_approved') {
      setNotice(`Đã công bố ${updated.approved_slot_count}/${updated.slot_count} khung giờ được đề xuất.`);
    } else {
      setNotice(decision === 'rejected' ? 'Đã gửi quyết định từ chối.' : 'Đã gửi yêu cầu chỉnh sửa cho bác sĩ.');
    }
    retry();
    onChanged();
  };
  const changeDate = value => {
    setAnchor(value);
    setDoctorId(''); setPage(1);
  };
  const filter = setter => event => { setter(event.target.value); setPage(1); };
  const changePage = next => { setSelection(''); setPage(next); };
  const resetFilters = () => { setDoctorId(''); setCategory(''); setStatus(''); setPage(1); };
  const pendingProposals = data?.proposals?.pending ?? entries.filter(row => row.kind !== 'leave' && canReview(row)).length;
  const pendingChanges = data?.proposals?.pendingChanges ?? entries.filter(row => row.kind === 'change' && canReview(row)).length;
  const pendingLeaves = data?.leaves?.pending ?? entries.filter(row => row.kind === 'leave' && canReview(row)).length;
  const range = week?.label || 'Gần đây';
  const limited = (data?.proposals?.total || 0) > (data?.proposals?.proposals?.length || 0)
    || (isLeave && (data?.leaves?.total || 0) > (data?.leaves?.requests?.length || 0));

  return <section className="department-requests" aria-labelledby="head-schedule-title">
    <DepartmentScheduleHeading Icon={Icon} onRefresh={retry} loading={!current} />
    <DepartmentScheduleTabs active={tab} pendingProposals={pendingProposals} pendingLeaves={pendingLeaves + pendingChanges} onNavigate={onNavigate} Icon={Icon} />
    <div className="head-request-toolbar">
      <div className="head-request-date-controls">
        <button type="button" className="head-schedule-icon" aria-label="Tuần trước" onClick={() => changeDate(addDays(anchor || today, -7))}><Icon name="chevron-left" /></button>
        <SchedulePeriodPicker label={range} value={anchor} ariaLabel="Chọn tuần theo ngày áp dụng" onChange={changeDate} Icon={Icon} />
        <button type="button" className="head-schedule-icon" aria-label="Tuần sau" onClick={() => changeDate(addDays(anchor || today, 7))}><Icon name="chevron-right" /></button>
        {anchor && <button type="button" className="head-schedule-link" onClick={() => changeDate('')}>Gần đây</button>}
      </div>
      <div className="head-request-filters">
        <label className="head-schedule-select"><select aria-label="Lọc theo bác sĩ" value={doctorId} onChange={filter(setDoctorId)}>
          <option value="">Tất cả bác sĩ</option>{doctors.map(([id, doctor]) => <option key={id} value={id}>{doctor.full_name}</option>)}
        </select><Icon name="chevron-down" /></label>
        <label className="head-schedule-select"><select aria-label={isLeave ? 'Loại yêu cầu' : 'Hình thức đề xuất'} value={category} onChange={filter(setCategory)}>
          <option value="">{isLeave ? 'Tất cả loại yêu cầu' : 'Tất cả hình thức'}</option>
          {Object.entries(isLeave ? { change: 'Thay đổi lịch', leave: 'Nghỉ phép' } : { ...planModeLabels, legacy: 'Khung giờ lẻ' }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select><Icon name="chevron-down" /></label>
        <label className="head-schedule-select"><select aria-label="Trạng thái" value={status} onChange={filter(setStatus)}>
          <option value="">Tất cả trạng thái</option>{Object.entries(statuses).filter(([value]) => isLeave ? value !== 'partially_approved' : value !== 'withdrawn').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select><Icon name="chevron-down" /></label>
      </div>
      {isLeave ? <label className="head-schedule-select head-request-order"><select aria-label="Sắp xếp yêu cầu" value={order} onChange={filter(setOrder)}>
        <option value="recent">Ưu tiên chờ duyệt</option><option value="doctor">Sắp xếp theo bác sĩ</option>
      </select><Icon name="chevron-down" /></label>
        : <button type="button" className="doctor-primary-action head-schedule-create" onClick={() => onCreate(anchor || today)}><Icon name="plus" />Tạo khung giờ</button>}
    </div>

    {notice && <p role="status" className="doctor-notice">{notice}</p>}
    {data?.errors.length > 0 && <div className="head-schedule-error" role="alert"><span>{data.errors.join(' ')}</span><button type="button" onClick={retry}>Thử lại</button></div>}
    <div className="head-request-layout">
      <section className="head-schedule-card head-request-list" aria-labelledby="head-request-list-title" aria-busy={!current}>
        <header><h2 id="head-request-list-title"><Icon name={isLeave ? 'clinical' : 'schedule'} />{isLeave ? 'Danh sách yêu cầu thay đổi & nghỉ' : 'Danh sách đề xuất lịch'}</h2>
          {(doctorId || category || status) && <button type="button" className="head-schedule-link" onClick={resetFilters}>Đặt lại</button>}
        </header>
        {limited && <p className="head-request-limit">Đang hiển thị các mục gần đây. Chọn tuần để xem một khoảng ngày cụ thể.</p>}
        {rows.length ? <RequestRows rows={pageRows} selectedKey={selected?.key} isLeave={isLeave} canReview={canReview} onSelect={select} onDecision={decide} Icon={Icon} />
          : <EmptyState title={!current ? 'Đang tải danh sách…' : current.errors.length ? 'Chưa tải được danh sách' : isLeave ? 'Không có yêu cầu phù hợp' : 'Không có đề xuất phù hợp'}
            action={current && (doctorId || category || status) ? <button type="button" className="head-schedule-link" onClick={resetFilters}>Xóa bộ lọc</button> : undefined} />}
        {rows.length > 0 && <footer className="head-request-pagination">
          <span role="status">Hiển thị {count(start + 1)} – {count(Math.min(start + pageSize, rows.length))} trên {count(rows.length)} mục</span>
          {pageCount > 1 && <nav aria-label="Phân trang yêu cầu">
            <button type="button" className="head-schedule-icon" aria-label="Trang trước" disabled={currentPage <= 1} onClick={() => changePage(currentPage - 1)}><Icon name="chevron-left" /></button>
            <span>Trang {count(currentPage)} / {count(pageCount)}</span>
            <button type="button" className="head-schedule-icon" aria-label="Trang sau" disabled={currentPage >= pageCount} onClick={() => changePage(currentPage + 1)}><Icon name="chevron-right" /></button>
          </nav>}
        </footer>}
      </section>

      <aside className="head-request-sidebar">
        <ReviewSummary rows={scoped} loaded={Boolean(data?.proposals && (!isLeave || data?.leaves))} isLeave={isLeave} range={range} Icon={Icon} />
        <section ref={panel} tabIndex={-1} className="head-schedule-card head-request-detail" aria-labelledby="head-request-detail-title">
          <header><h2 id="head-request-detail-title"><Icon name="clinical" />{isLeave ? 'Chi tiết yêu cầu được chọn' : 'Chi tiết đề xuất được chọn'}</h2></header>
          {selected ? <>
            <div className="head-request-detail-identity"><RequestDoctor doctor={selected.doctor} /><StatusBadge status={selected.status} /></div>
            <dl>
              <div><dt>{selected.kind === 'leave' ? 'Thời gian nghỉ' : 'Ngày áp dụng'}</dt><dd>{selected.period}</dd></div>
              {selected.created && <div><dt>Ngày gửi</dt><dd>{submittedDate.format(new Date(selected.created))}</dd></div>}
              <div><dt>{selected.kind === 'leave' ? 'Nội dung yêu cầu' : 'Khung giờ'}</dt><dd>{selected.kind === 'leave' ? `${selected.content} · ${selected.clock}` : selected.clock}</dd></div>
              {selected.kind === 'leave' ? <div><dt>Lý do</dt><dd>{selected.raw.reason}</dd></div> : <>
                {!selected.raw.mode && <>
                  <div><dt>Ca làm việc</dt><dd><span className={`head-schedule-chip is-${selected.shift}`}>{shifts[selected.shift]}</span></dd></div>
                  <div><dt>Sức chứa</dt><dd>{count(selected.raw.capacity)} bệnh nhân</dd></div>
                </>}
                {selected.raw.approved_slot_count > 0 && <div><dt>Đã công bố</dt><dd>{selected.raw.approved_slot_count}/{selected.raw.slot_count} khung giờ</dd></div>}
                <div><dt>Loại đề xuất</dt><dd>{selected.content}</dd></div>
                {selected.raw.request_note && <div><dt>Ghi chú đề xuất</dt><dd>{selected.raw.request_note}</dd></div>}
              </>}
              {selected.raw.decision_note && <div><dt>Phản hồi xử lý</dt><dd>{selected.raw.decision_note}</dd></div>}
            </dl>
            {selected.raw.mode && (plan ? <ProposalSlotGroups proposal={plan} /> : <p role={planRecord?.error ? 'alert' : 'status'}>
              {planRecord?.error || 'Đang tải chi tiết khung giờ…'} {planRecord?.error && <button type="button" className="head-schedule-link" onClick={retry}>Thử lại</button>}
            </p>)}
            {selected.status === 'pending' && selected.raw.doctor_id === headId && <p className="head-impact-warning">Trưởng khoa không có quyền tự duyệt yêu cầu của mình.</p>}
            {selected.status === 'pending' && elapsed(selected) && <p className="head-impact-warning">Khung giờ đề xuất đã bắt đầu. Có thể từ chối hoặc yêu cầu bác sĩ chỉnh sửa.</p>}
            {detailId && <LeaveRequestImpact key={detailId} row={selected.raw} impact={impact?.data} loading={!impact} error={impact?.error} api={api}
              onRetry={() => setImpactRevision(value => value + 1)} canCoordinate={canReview(selected)}
              onChanged={() => { setNotice('Đã gửi đề xuất đổi lịch để bệnh nhân xác nhận. Lịch hiện tại vẫn được giữ.'); setImpactRevision(value => value + 1); }} />}
            {canReview(selected) && <footer className="head-request-review-actions">
              <button type="button" className="doctor-primary-action" disabled={!canApprove(selected)} onClick={() => decide(selected, 'approved')}>
                <Icon name="check" />{selected.kind === 'leave' ? 'Phê duyệt yêu cầu' : 'Duyệt đề xuất'}
              </button>
              {plan?.slot_count > 1 && <button type="button" className="secondary" disabled={conflicts === plan.slot_count}
                onClick={() => decide(selected, 'partially_approved')}>Duyệt một phần</button>}
              <button type="button" className="head-request-reject" onClick={() => decide(selected, 'rejected')}><Icon name="close" />Từ chối</button>
              <button type="button" className="head-schedule-link" onClick={() => decide(selected, selected.kind === 'leave' ? 'revision_required' : 'returned')}>Yêu cầu chỉnh sửa</button>
            </footer>}
          </> : <p className="head-schedule-message">Chọn một mục để xem nội dung và thao tác xét duyệt.</p>}
        </section>
      </aside>
    </div>
    {review && <RequestDecision entry={review.entry} decision={review.decision} proposal={review.proposal} api={api} onClose={() => setReview(null)} onSaved={save} Icon={Icon} />}
  </section>;
}
