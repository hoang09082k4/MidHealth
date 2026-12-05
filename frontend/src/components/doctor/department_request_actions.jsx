import { useEffect, useRef, useState } from 'react';
import { FormField } from './clinical_workspace_components';
import { ProposalSlotGroups } from './schedule_proposal_details';

const dateLabel = date => date?.split('-').reverse().join('/') || '—';
const labels = {
  appointment: 'Lịch hẹn', referral: 'Lượt chuyển khoa', reserved_slot: 'Lượt giữ chỗ chưa xác định',
};

export function RequestDecision({ entry, decision, proposal, api, onClose, onSaved, Icon }) {
  const ref = useRef(null);
  const initialFocus = useRef(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState(() => new Set());
  const [latestConflicts, setLatestConflicts] = useState(null);
  const leave = entry.kind === 'leave';
  const approved = decision === 'approved';
  const partial = decision === 'partially_approved';
  const conflicts = latestConflicts || proposal?.conflicts || {};
  const selected = [...selection].filter(id => proposal.slots.some(slot => slot.id === id && !conflicts[slot.slot_key]));
  const invalid = (!approved && note.trim().length < 5) || (partial && (selected.length === 0 || selected.length === proposal.slots.length));
  const toggle = (ids, checked) => setSelection(current => {
    const next = new Set(current);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    return next;
  });
  const action = approved ? (leave ? 'Phê duyệt yêu cầu' : 'Duyệt đề xuất') : partial ? 'Duyệt một phần' : decision === 'rejected' ? 'Từ chối' : 'Yêu cầu chỉnh sửa';
  const description = approved
    ? leave
      ? 'Các khung giờ chưa có lượt đặt trong thời gian nghỉ sẽ được khóa.'
      : `${proposal?.slot_count || 1} khung giờ sẽ được công bố sau khi duyệt.`
    : partial ? 'Chọn các khung giờ sẽ công bố và ghi lý do cho phần chưa duyệt.'
    : 'Bác sĩ sẽ nhận được nội dung phản hồi bạn nhập bên dưới.';

  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog.showModal();
    initialFocus.current.focus();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  const submit = async event => {
    event.preventDefault();
    if (busy || invalid) return;
    setBusy(true);
    setError('');
    try {
      const path = leave ? 'leave-requests' : 'schedule-proposals';
      const updated = await api(`/api/doctor/${path}/${entry.raw.id}`, { method: 'PATCH',
        body: JSON.stringify({ decision, note: note.trim(), ...(partial ? { slotIds: selected } : {}) }) });
      onSaved(entry, updated, decision);
    } catch (cause) {
      setError(cause.message);
      if (cause.conflicts) setLatestConflicts(cause.conflicts);
    } finally {
      setBusy(false);
    }
  };
  return <dialog className="head-request-dialog" ref={ref} aria-labelledby="head-request-decision-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={submit}>
      <header><h2 id="head-request-decision-title">{action}</h2>
        <button type="button" className="head-schedule-icon" aria-label="Đóng xác nhận" onClick={onClose} disabled={busy}><Icon name="close" /></button></header>
      <div className="head-request-dialog-body">
        <strong>{entry.doctor.full_name} · {entry.period}</strong><p>{description}</p>
        {error && <p className="doctor-error" role="alert">{error}</p>}
        {partial && <>
          <ProposalSlotGroups proposal={proposal} selection={new Set(selected)} onToggle={toggle} disabled={busy} conflicts={conflicts} />
          <p role="status">Đã chọn {selected.length}/{proposal.slots.length} khung giờ</p>
        </>}
        {!approved && <FormField label="Lý do xử lý" required htmlFor="head-request-decision-note" hint="Từ 5 đến 1.000 ký tự.">
          <textarea id="head-request-decision-note" ref={initialFocus} required minLength={5} maxLength={1000} value={note}
            disabled={busy} onChange={event => setNote(event.target.value)} placeholder="Nhập lý do để bác sĩ có thể phản hồi…" />
        </FormField>}
      </div>
      <footer>
        <button type="button" ref={approved ? initialFocus : undefined} className="secondary" disabled={busy} onClick={onClose}>Quay lại</button>
        <button type="submit" className={decision === 'rejected' ? 'head-request-reject' : 'doctor-primary-action'}
          disabled={busy || invalid}>{busy ? 'Đang lưu…' : 'Xác nhận quyết định'}</button>
      </footer>
    </form>
  </dialog>;
}

function ImpactItem({ row, item, api, onChanged, canCoordinate }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const referral = item.kind === 'referral';
  const onHold = item.kind === 'reserved_slot';
  const base = `/api/doctor/leave-requests/${row.id}`;
  const idKey = referral ? 'encounterId' : 'appointmentId';
  const id = referral ? item.encounterId : item.id;
  const note = referral ? 'Đề xuất đổi khung giờ chuyển khoa do bác sĩ xin nghỉ; vui lòng chọn phương án phù hợp.'
    : 'Đề xuất đổi khung giờ do bác sĩ xin nghỉ phép; vui lòng chọn phương án phù hợp.';
  const open = async () => {
    setBusy('loading'); setError('');
    try {
      const data = await api(`${base}/${referral ? 'referral-alternatives' : 'alternatives'}?${new URLSearchParams({ [idKey]: id })}`);
      const alternatives = data.alternatives || [];
      setDraft({ alternatives, slotId: alternatives[0]?.id || '', reason: note });
    } catch (cause) { setError(cause.message); }
    finally { setBusy(''); }
  };
  const send = async event => {
    event.preventDefault();
    if (!draft?.slotId || draft.reason.trim().length < 10 || busy) return;
    setBusy('saving'); setError('');
    try {
      await api(`${base}/${referral ? 'referral-reschedule-proposals' : 'reschedule-proposals'}`, {
        method: 'POST', body: JSON.stringify({ [idKey]: id, slotId: draft.slotId, reason: draft.reason.trim() }),
      });
      setDraft(null);
      onChanged();
    } catch (cause) { setError(cause.message); }
    finally { setBusy(''); }
  };
  return <li>
    <div className="head-impact-item-title"><strong>{labels[item.kind]}</strong><span>{dateLabel(item.date)} · {item.time || 'Chưa có giờ'}</span></div>
    {onHold && <small>Chưa có hồ sơ người bệnh để gửi phương án đổi lịch cho lượt này.</small>}
    {item.coordinationProposal && <small className="head-impact-waiting">Đã gửi đề xuất · đang chờ bệnh nhân xác nhận</small>}
    {error && <p className="doctor-error" role="alert">{error}</p>}
    {!draft && !onHold && !item.coordinationProposal && canCoordinate &&
      <button type="button" className="head-schedule-link" disabled={Boolean(busy)} onClick={open}>
        {busy ? 'Đang tải khung giờ…' : referral ? 'Đề xuất đổi lịch chuyển khoa' : 'Đề xuất đổi lịch'}
      </button>}
    {draft && <form className="head-impact-form" onSubmit={send}>
      <FormField label="Khung giờ thay thế" htmlFor={`replacement-${item.kind}-${item.id}`}>
        <select id={`replacement-${item.kind}-${item.id}`} value={draft.slotId} disabled={Boolean(busy)} onChange={event => setDraft(current => ({ ...current, slotId: event.target.value }))}>
          <option value="">Chọn khung giờ</option>{draft.alternatives.map(slot => <option key={slot.id} value={slot.id}>
            {dateLabel(slot.date)} · {slot.startTime}–{slot.endTime} · {slot.doctorName} · còn {slot.remaining} chỗ
          </option>)}
        </select>
      </FormField>
      {!draft.alternatives.length && <small>Chưa có khung giờ phù hợp. Liên hệ bệnh nhân để thống nhất phương án khác.</small>}
      <FormField label="Lý do đề xuất" htmlFor={`reason-${item.kind}-${item.id}`} required>
        <textarea id={`reason-${item.kind}-${item.id}`} maxLength={500} minLength={10} required disabled={Boolean(busy)} value={draft.reason}
          onChange={event => setDraft(current => ({ ...current, reason: event.target.value }))} />
      </FormField>
      <div className="head-impact-actions"><button type="button" className="secondary" disabled={Boolean(busy)} onClick={() => setDraft(null)}>Đóng</button>
        <button type="submit" className="doctor-primary-action" disabled={Boolean(busy) || !draft.slotId || draft.reason.trim().length < 10}>
          {busy ? 'Đang gửi…' : 'Gửi bệnh nhân xác nhận'}
        </button></div>
    </form>}
  </li>;
}

export function LeaveRequestImpact({ row, impact, loading, error, api, onRetry, onChanged, canCoordinate }) {
  if (loading) return <p role="status" className="head-impact-status">Đang kiểm tra lịch hẹn bị ảnh hưởng…</p>;
  if (error) return <div role="alert" className="head-impact-warning">{error} <button type="button" className="head-schedule-link" onClick={onRetry}>Thử lại</button></div>;
  if (impact?.total === 0) return <p className="head-impact-status">Không có lịch hẹn hoặc lượt giữ chỗ bị ảnh hưởng.</p>;
  if (!impact) return <p className="head-impact-warning">Chưa xác minh được lịch hẹn bị ảnh hưởng.</p>;
  const items = [
    ...impact.appointments.map(item => ({ ...item, kind: 'appointment' })),
    ...impact.referrals,
  ];
  return <section className="head-impact" aria-labelledby="head-impact-title">
    <div className="head-impact-warning" role="note"><strong id="head-impact-title">{impact.total} lịch hẹn/lượt giữ chỗ bị ảnh hưởng</strong>
      <span>Cần xử lý các lượt này trước khi phê duyệt yêu cầu nghỉ.</span></div>
    <ul>{items.map(item => <ImpactItem key={`${item.kind}:${item.id}`} row={row} item={item} api={api} onChanged={onChanged} canCoordinate={canCoordinate} />)}</ul>
  </section>;
}
