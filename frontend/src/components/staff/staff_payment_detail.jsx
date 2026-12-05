import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { staffPatientName, staffPaymentStatus, staffServiceLabel } from './staff_visit';

export const paymentMethods = { cash: 'Tiền mặt', paypal: 'PayPal', transfer: 'Chuyển khoản', other: 'Khác' };

const dateTime = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });
const transactionStates = {
  paid: ['Thành công', 'green'], pending: ['Đang chờ', 'amber'], failed: ['Thất bại', 'red'], refunded: ['Đã hoàn tiền', 'amber'], unpaid: ['Chưa thanh toán', 'neutral'],
};
const formatTransactionTime = value => value ? dateTime.format(new Date(value)) : '—';
const transactionTime = row => row.paid_at || row.created_at;
const amountText = (row, money) => row.currency && row.currency !== 'VND'
  ? `${new Intl.NumberFormat('vi-VN').format(Number(row.amount))} ${row.currency}` : money(row.amount);

export function hasCollectibleBalance(row) {
  return ['pending', 'confirmed'].includes(row.status) && Number(row.amount_due) > 0;
}

export function StaffPaymentBadge({ row }) {
  const status = staffPaymentStatus(row);
  return <span className={`staff-day-badge tone-${status.tone}`}><i />{status.label}</span>;
}

function Receipt({ row, receipt, money }) {
  return createPortal(<article className="staff-payment-print" aria-hidden="true">
    <header><strong>MidHealth</strong><h1>Xác nhận thu phí tại quầy</h1></header>
    <dl>
      <div><dt>Số phiếu</dt><dd>{receipt.receipt_number}</dd></div>
      <div><dt>Mã lịch</dt><dd>{row.code}</dd></div>
      <div><dt>Người bệnh</dt><dd>{staffPatientName(row)}</dd></div>
      <div><dt>Dịch vụ</dt><dd>{staffServiceLabel(row)}</dd></div>
      {transactionTime(receipt) && <div><dt>Thời gian thu</dt><dd>{formatTransactionTime(transactionTime(receipt))}</dd></div>}
      <div><dt>Phương thức</dt><dd>Tiền mặt tại quầy</dd></div>
      <div className="staff-payment-print-total"><dt>Số tiền đã thu</dt><dd>{amountText(receipt, money)}</dd></div>
    </dl>
  </article>, document.body);
}

export default function StaffPaymentDetail({ row, compact, request, createRequestKey, listRevision, onRefreshList, onClose, onSavingChange, focusOnOpen, money, Icon }) {
  const [bill, setBill] = useState(null);
  const [tender, setTender] = useState('');
  const [confirmedVersion, setConfirmedVersion] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [receiptResult, setReceiptResult] = useState(null);
  const [printing, setPrinting] = useState(null);
  const submission = useRef({ key: '', active: false });
  const dialog = useRef(null);
  const closeButton = useRef(null);
  const endpoint = `/api/staff/appointments/${row.id}/counter-payment`;
  const billVersion = String(listRevision);

  useEffect(() => {
    if (!compact) return;
    const element = dialog.current;
    element.showModal();
    return () => { if (element.open) element.close(); };
  }, [compact]);

  useEffect(() => {
    if (focusOnOpen) closeButton.current?.focus({ preventScroll: true });
  }, [compact, focusOnOpen]);

  useEffect(() => {
    const controller = new AbortController();
    request(endpoint, { signal: controller.signal }).then(
      data => { if (!controller.signal.aborted) setBill({ version: billVersion, data }); },
      error => { if (!controller.signal.aborted) setBill({ version: billVersion, error: error.message }); },
    );
    return () => controller.abort();
  }, [endpoint, request, billVersion]);

  useEffect(() => {
    if (!printing) return;
    const cleanup = () => setPrinting(null);
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    return () => window.removeEventListener('afterprint', cleanup);
  }, [printing]);

  const fresh = bill?.version === billVersion ? bill.data : null;
  const loading = bill?.version !== billVersion;
  const summary = { ...row, ...bill?.data, ...receiptResult?.appointment,
    ...(receiptResult && { amount_due: receiptResult.amount_due, amount_paid: receiptResult.amount_paid }), ...fresh };
  const status = staffPaymentStatus(summary);
  const transactions = bill?.data?.transactions || [];
  const receipt = fresh?.transactions?.find(item => item.method === 'cash' && item.status === 'paid' && item.receipt_number
    && (!receiptResult || item.id === receiptResult.payment_id))
    || (!fresh && receiptResult?.receipt_number ? { receipt_number: receiptResult.receipt_number, amount: receiptResult.amount_collected, currency: 'VND' } : null);
  const due = Number(summary.amount_due);
  const received = Number(tender);
  const canCollect = Boolean(fresh && !receiptResult && hasCollectibleBalance(summary) && status.key !== 'review' && Number.isFinite(due));
  const sufficient = tender !== '' && Number.isSafeInteger(received) && received >= due;
  const confirmed = confirmedVersion === billVersion;
  const canSubmit = canCollect && sufficient && confirmed && !saving;

  function reconcile() {
    if (saving) return;
    setConfirmedVersion('');
    onRefreshList();
  }

  async function submit(event) {
    event.preventDefault();
    if (!canSubmit || submission.current.active) return;
    const key = submission.current.key || createRequestKey();
    submission.current = { key, active: true };
    setFeedback('');
    setSaving(true);
    onSavingChange(true);
    try {
      const result = await request(endpoint, {
        method: 'POST', body: JSON.stringify({ cashReceived: received, confirmFullPayment: true, idempotencyKey: key }),
      });
      setReceiptResult(result);
      setTender('');
      setConfirmedVersion('');
      onRefreshList();
    } catch (error) {
      setFeedback(error.message);
      if (error.status === 409) {
        setConfirmedVersion('');
        onRefreshList();
      }
    } finally {
      submission.current.active = false;
      setSaving(false);
      onSavingChange(false);
    }
  }

  function close() { if (!saving) onClose(); }

  const content = <section className="staff-fee-detail-body" aria-label={`Chi tiết thu phí ${row.code}`}>
    <header className="staff-fee-detail-heading"><h2 id="staff-fee-detail-title"><Icon name="layers" />Chi tiết thu phí</h2>
      <button type="button" className="staff-fee-icon-button" aria-label="Đóng chi tiết thu phí" ref={closeButton} disabled={saving} onClick={close}><Icon name="close" size={17} /></button>
    </header>
    <form onSubmit={submit} aria-busy={saving}>
      <div className="staff-fee-detail-scroll">
        <div className="staff-fee-patient"><span><Icon name="patients" size={25} /></span><div><h3>{staffPatientName(row)}</h3>
          {row.patient_code && <small>Mã BN {row.patient_code}</small>}
        </div><div className="staff-fee-visit-id"><b><Icon name="appointments" size={14} />{row.code}</b><small>{row.doctors?.full_name || 'Chưa phân công bác sĩ'}</small></div></div>
        <table className="staff-day-table staff-fee-cost"><thead><tr><th scope="col">Dịch vụ</th><th scope="col">Thành tiền</th></tr></thead>
          <tbody><tr><th scope="row">{staffServiceLabel(row)}</th><td>{money(summary.final_amount)}</td></tr>
            <tr><th scope="row">Tổng phí</th><td><strong>{money(summary.final_amount)}</strong></td></tr>
            <tr><th scope="row">Đã đặt cọc</th><td>{money(summary.deposit_paid)}</td></tr>
            <tr><th scope="row">Đã thanh toán</th><td>{money(summary.amount_paid)}</td></tr>
            <tr className={due > 0 ? 'staff-fee-due' : 'staff-fee-clear'}><th scope="row">Còn thiếu</th><td>{summary.amount_due != null ? money(due) : '—'}</td></tr>
          </tbody>
        </table>
        {loading && <p className="staff-fee-note" role="status">Đang đối chiếu số dư và giao dịch…</p>}
        {bill?.version === billVersion && bill.error && <p className="staff-fee-note is-error" role="alert">{bill.error}</p>}
        {canCollect && <div className="staff-fee-cash-form">
          <div><span>Phương thức thanh toán</span><strong><Icon name="payments" size={16} />Tiền mặt tại quầy</strong></div>
          <label><span>Tiền mặt nhận</span><input type="number" aria-label="Tiền mặt nhận tại quầy" inputMode="numeric" min={due} step="1" required
            disabled={saving} placeholder={String(due)} value={tender} onChange={event => { setTender(event.target.value); setConfirmedVersion(''); }} /></label>
          <div><span>Tiền thừa trả lại</span><output>{money(sufficient ? received - due : 0)}</output></div>
          <label className="staff-fee-confirm"><input type="checkbox" checked={confirmed} disabled={saving || !sufficient}
            onChange={event => setConfirmedVersion(event.target.checked ? billVersion : '')} /><span>Đã nhận tiền mặt và đối chiếu đúng lịch hẹn</span></label>
        </div>}
        {feedback && <p className="staff-fee-note is-error" role="alert">{feedback}</p>}
        {receiptResult && <div className="staff-fee-result" role="status"><strong>Đã ghi nhận {money(receiptResult.amount_collected)}</strong>
          <span>Tiền thừa {money(receiptResult.change_due)}{receiptResult.receipt_number && ` · Phiếu ${receiptResult.receipt_number}`}</span></div>}
        <section aria-labelledby="staff-fee-history-title" className="staff-fee-history">
          <h3 id="staff-fee-history-title"><Icon name="clock" size={17} />Lịch sử giao dịch gần đây</h3>
          <div className="staff-table-scroll"><table className="staff-day-table"><thead><tr><th scope="col">Thời gian</th><th scope="col">Phương thức</th><th scope="col">Số tiền</th><th scope="col">Trạng thái</th></tr></thead>
            <tbody>{transactions.map(item => {
              const [label, tone] = transactionStates[item.status] || ['Chưa cập nhật', 'neutral'];
              return <tr key={item.id}><td>{formatTransactionTime(transactionTime(item))}</td><td>{paymentMethods[item.method] || 'Khác'}</td><td>{amountText(item, money)}</td>
                <td><span className={`staff-day-badge tone-${tone}`}><i />{label}</span></td></tr>;
            })}</tbody>
          </table></div>
          {!loading && !transactions.length && !bill?.error && <p className="staff-fee-note">Chưa có giao dịch được ghi nhận.</p>}
        </section>
        {status.key === 'review' ? <p className="staff-fee-guidance" role="status"><Icon name="alert" size={17} /><span>Cần quản trị viên xác minh giao dịch trước khi thu thêm.</span></p>
          : fresh && due > 0 && !hasCollectibleBalance(summary) ? <p className="staff-fee-guidance"><Icon name="alert" size={17} /><span>Lịch đã kết thúc. Nhờ quản trị viên kiểm tra khoản còn thiếu.</span></p>
            : canCollect && <p className="staff-fee-guidance"><Icon name="alert" size={17} /><span>Khoản cần ghi nhận là <strong>{money(due)}</strong>. Hệ thống đã trừ các khoản thu hợp lệ.</span></p>}
      </div>
      <footer className="staff-fee-detail-actions">
        {!receiptResult && hasCollectibleBalance(summary) && <button type="submit" className="staff-button staff-fee-collect" disabled={!canSubmit}><Icon name="check" size={16} />{saving ? 'Đang ghi nhận…' : 'Xác nhận thu phí'}</button>}
        <button type="button" className="staff-button staff-button-secondary" disabled={!receipt || saving} onClick={() => setPrinting(receipt)}><Icon name="print" size={16} />In xác nhận</button>
        <button type="button" className="staff-button staff-button-secondary" disabled={loading || saving} onClick={reconcile}><Icon name="refresh" size={16} />Đối soát giao dịch</button>
      </footer>
    </form>
    {printing && <Receipt row={row} receipt={printing} money={money} />}
  </section>;

  return compact ? <dialog className="staff-fee-panel staff-fee-dialog" ref={dialog} aria-labelledby="staff-fee-detail-title" onCancel={event => { event.preventDefault(); close(); }}>{content}</dialog>
    : <div className="staff-fee-panel">{content}</div>;
}
