export const staffPatientName = row => row.patient?.full_name || row.patient_name || 'Người bệnh';

export const staffServiceLabel = row => row.follow_up_from_appointment_id ? 'Tái khám' : row.specialty_name ? `Khám ${row.specialty_name}` : 'Khám bệnh';

export function staffPageNumbers(page, count) {
  if (count < 7) return Array.from({ length: count }, (_, index) => index + 1);
  const first = Math.min(Math.max(2, page - 1), count - 3);
  const last = Math.min(count - 1, Math.max(first + 2, page + 1));
  return [1, ...(first > 2 ? ['before'] : []), ...Array.from({ length: last - first + 1 }, (_, index) => first + index), ...(last < count - 1 ? ['after'] : []), count];
}

export function staffPaymentStatus(row) {
  if (row.payment_review_required || ['pending', 'refunded'].includes(row.payment_status)
    || (row.final_amount != null && Number(row.amount_paid) > Number(row.final_amount))) {
    return { key: 'review', label: 'Cần đối soát', tone: 'amber' };
  }
  if (row.amount_due == null) return { key: 'unknown', label: 'Chưa đối chiếu', tone: 'neutral' };
  if (row.final_amount != null && Number(row.final_amount) === 0 && Number(row.amount_due) === 0)
    return { key: 'free', label: 'Không phát sinh phí', tone: 'neutral' };
  if (Number(row.amount_due) === 0) return { key: 'paid', label: 'Đã thanh toán', tone: 'green' };
  if (row.deposit_paid > 0) return { key: 'deposit', label: 'Đã đặt cọc', tone: 'blue' };
  if (row.amount_paid > 0) return { key: 'partial', label: 'Đã thu một phần', tone: 'blue' };
  return { key: 'unpaid', label: 'Chưa thanh toán', tone: 'red' };
}
