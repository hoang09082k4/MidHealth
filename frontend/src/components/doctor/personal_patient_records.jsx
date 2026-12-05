import { Fragment, useEffect, useState } from 'react';
import { clinicalAllergy } from './personal_clinical';
import './personal_patient_records.css';

const statuses = { complete: ['Hoàn chỉnh', 'green'], updating: ['Đang cập nhật', 'blue'], incomplete: ['Chưa hoàn chỉnh', 'amber'] };
const genders = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const tabs = [['overview', 'Tổng quan', 'patients'], ['history', 'Lịch sử khám', 'schedule'], ['prescriptions', 'Đơn thuốc', 'list'], ['results', 'Kết quả', 'clinical']];
const one = value => Array.isArray(value) ? value[0] : value;
const dateText = value => value?.split('-').reverse().join('/') || '—';
const clock = value => value?.slice(0, 5) || '';
const number = new Intl.NumberFormat('vi-VN');
const emptyFilters = { search: '', gender: '', age: '', status: '', page: 1 };

function RecordBadge({ state }) {
  const [label, tone] = statuses[state] || statuses.incomplete;
  return <span className="personal-badge" data-tone={tone}>{label}</span>;
}

function RecordPagination({ total, pageSize, page, onChange, Icon }) {
  const last = Math.ceil(total / pageSize);
  const pages = last <= 6 ? Array.from({ length: last }, (_, index) => index + 1)
    : [...new Set([1, page - 1, page, page + 1, last].filter(value => value >= 1 && value <= last))].sort((a, b) => a - b);
  return <footer className="personal-pagination personal-record-pagination">
    <span>Hiển thị {number.format((page - 1) * pageSize + 1)}–{number.format(Math.min(page * pageSize, total))} trên {number.format(total)} bệnh nhân</span>
    {last > 1 && <nav aria-label="Phân trang hồ sơ bệnh nhân">
      <button type="button" aria-label="Trang trước" disabled={page <= 1} onClick={() => onChange(page - 1)}><Icon name="chevron-left" /></button>
      {pages.map((value, index) => <Fragment key={value}>
        {index > 0 && value - pages[index - 1] > 1 && <span aria-hidden="true">…</span>}
        <button type="button" aria-label={`Trang ${value}`} aria-current={page === value ? 'page' : undefined}
          className={page === value ? 'personal-primary' : undefined} onClick={() => onChange(value)}>{value}</button>
      </Fragment>)}
      <button type="button" aria-label="Trang sau" disabled={page >= last} onClick={() => onChange(page + 1)}><Icon name="chevron-right" /></button>
    </nav>}
  </footer>;
}

function RecordSection({ title, icon, Icon, action, children }) {
  return <section className="personal-record-section"><header><h3><Icon name={icon} />{title}</h3>{action}</header>{children}</section>;
}

function VisitRow({ date, time, doctor, diagnosis, status, Icon }) {
  const complete = status === 'completed';
  return <div className="personal-record-visit">
    <span className="personal-record-date"><Icon name="schedule" />{dateText(date)}</span>
    <div><strong>{diagnosis || 'Lượt khám'}</strong><small>{[doctor, time].filter(Boolean).join(' · ') || '—'}</small></div>
    <span className="personal-badge" data-tone={complete ? 'green' : 'blue'}>{complete ? 'Hoàn thành' : 'Đã tiếp nhận'}</span>
  </div>;
}

function visitSummary(visit) {
  const note = one(visit.appointment_clinical_notes);
  const encounter = (visit.clinical_encounters || []).find(entry => entry.status === 'completed') || visit.clinical_encounters?.[0];
  const details = encounter?.specialtyResult?.details || encounter?.specialty_result;
  return {
    diagnosis: note?.diagnosis || details?.diagnosticDetails?.diagnosisText || encounter?.provisional_diagnosis,
    summary: note?.summary || details?.assessment || details?.examination,
    plan: note?.care_plan || details?.carePlan,
    followUp: note?.follow_up || details?.followUp,
    doctor: note?.clinician_name || encounter?.doctor_name,
  };
}

function RecordDetails({ row, detail, onRetry, onOpenVisit, api, Icon }) {
  const [tab, setTab] = useState('overview');
  const [expanded, setExpanded] = useState(false);
  const [history, setHistory] = useState({ extra: [], hasMore: null, loading: false, error: '' });
  const item = detail?.item;
  const profile = one(item?.patient_medical_profiles) || {};
  const previous = item?.previousClinicalVisits || [];
  const older = [...new Map([...previous, ...history.extra].map(visit => [visit.id, visit])).values()];
  const latest = item ? visitSummary(item) : {};
  const allergy = item && clinicalAllergy(item);
  const visits = item ? [item, ...older] : [];
  const loadHistory = async () => {
    setHistory(current => ({ ...current, loading: true, error: '' }));
    try {
      const result = await api(`/api/doctor/appointments/${item.id}/history?offset=${older.length}`);
      setHistory(current => ({ extra: [...current.extra, ...result.visits], hasMore: result.hasMore, loading: false, error: '' }));
    } catch (error) { setHistory(current => ({ ...current, loading: false, error: error.message })); }
  };
  const renderVisit = visit => {
    const current = visit.id === item?.id;
    const info = current ? latest : visitSummary(visit);
    return <VisitRow key={visit.id} date={current ? row.visit_date : visit.appointment_date}
      time={current ? clock(row.visit_time) || visit.appointment_time_text : visit.appointment_time_text}
      doctor={current ? row.doctor_name : info.doctor} diagnosis={info.diagnosis || (current ? row.diagnosis : '')}
      status={current ? item?.status : 'completed'} Icon={Icon} />;
  };
  const treatmentVisits = visits.filter(visit => visit.prescription_items?.length || one(visit.doctor_prescription_orders)?.prescription_status === 'not_indicated');
  const resultVisits = visits.filter(visit => visitSummary(visit).diagnosis || visitSummary(visit).summary
    || visit.clinical_encounters?.some(encounter => (encounter.specialtyResult?.details || encounter.specialty_result)?.investigations?.length));
  return <aside className="personal-panel personal-record-detail" aria-label="Hồ sơ bệnh nhân đang chọn">
    <header className="personal-record-profile">
      <div className="personal-identity"><span className="personal-avatar"><Icon name="profile" /></span>
        <div><h2>{row.patient_name}</h2><small>{row.patient_code ? `Mã bệnh nhân · ${row.patient_code}` : 'Chưa có mã bệnh nhân'}</small></div></div>
      <div className="personal-record-actions">
        {item && <button type="button" aria-expanded={expanded} aria-controls="personal-record-profile-data" onClick={() => setExpanded(value => !value)}>
          <Icon name="clinical" />{expanded ? 'Thu gọn hồ sơ' : 'Xem hồ sơ chi tiết'}
        </button>}
        <button type="button" className="personal-primary" disabled={!item} onClick={() => onOpenVisit({ date: row.visit_date, appointmentId: row.appointment_id })}>
          <Icon name="stethoscope" />Mở lần khám gần nhất
        </button>
      </div>
    </header>
    {!detail ? <p className="personal-empty" role="status">Đang tải hồ sơ…</p>
      : detail.error ? <p className="personal-empty" role="alert">{detail.error} <button type="button" onClick={onRetry}>Thử lại</button></p> : <>
        <dl className="personal-record-demographics">
          {[['Ngày sinh', `${dateText(row.date_of_birth)}${row.patient_age != null ? ` (${row.patient_age} tuổi)` : ''}`],
            ['Số điện thoại', profile.phone || item.patient_phone], ['Giới tính', genders[row.gender]], ['Email', profile.email],
            ['Nhóm máu', profile.blood_group], ['Địa chỉ', [profile.address, profile.ward, profile.district, profile.province].filter(Boolean).join(', ')]]
            .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Chưa ghi nhận'}</dd></div>)}
        </dl>
        <dl className="personal-record-demographics" id="personal-record-profile-data" hidden={!expanded}>
          <div><dt>BHYT</dt><dd>{profile.health_insurance_number || 'Chưa ghi nhận'}</dd></div>
          <div><dt>Dị ứng</dt><dd><span className="personal-badge" data-tone={allergy.tone}>{allergy.text}</span></dd></div>
          <div><dt>Tiền sử</dt><dd>{profile.medical_history || 'Chưa ghi nhận'}</dd></div>
        </dl>
        <div className="personal-record-tabs" role="tablist" aria-label="Nội dung hồ sơ bệnh nhân">
          {tabs.map(([key, label, icon], index) => <button type="button" role="tab" key={key} id={`patient-record-tab-${key}`}
            aria-selected={key === tab} aria-controls="patient-record-panel" tabIndex={key === tab ? 0 : -1} onClick={() => setTab(key)}
            onKeyDown={event => {
              const last = tabs.length - 1;
              const next = { ArrowLeft: index === 0 ? last : index - 1, ArrowRight: index === last ? 0 : index + 1, Home: 0, End: last }[event.key];
              if (next === undefined) return;
              event.preventDefault();
              setTab(tabs[next][0]);
              event.currentTarget.parentElement.children[next]?.focus();
            }}><Icon name={icon} />{label}</button>)}
        </div>
        <div className="personal-record-tab-content" id="patient-record-panel" role="tabpanel" aria-labelledby={`patient-record-tab-${tab}`}>
          {tab === 'overview' && <>
            <RecordSection title="Lần khám gần nhất" icon="schedule" Icon={Icon} action={<button type="button" onClick={() => setTab('history')}>Xem lịch sử khám <Icon name="chevron-right" /></button>}>
              {renderVisit(item)}
            </RecordSection>
            <RecordSection title="Tóm tắt lâm sàng" icon="clinical" Icon={Icon}>
              {latest.diagnosis || latest.summary || latest.plan || latest.followUp ? <dl className="personal-record-summary">
                {Object.entries({ 'Chẩn đoán': latest.diagnosis, 'Nhận định': latest.summary, 'Hướng xử trí': latest.plan, 'Theo dõi / tái khám': latest.followUp }).map(([label, value]) => value && <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl> : <p className="personal-empty">Chưa có tóm tắt lâm sàng đã lưu.</p>}
            </RecordSection>
            <RecordSection title="Lịch sử khám gần đây" icon="clock" Icon={Icon} action={older.length > 0 && <button type="button" onClick={() => setTab('history')}>Xem tất cả <Icon name="chevron-right" /></button>}>
              {older.length ? older.slice(0, 3).map(renderVisit) : <p className="personal-empty">Chưa có lượt khám trước trong hồ sơ.</p>}
            </RecordSection>
          </>}
          {tab === 'history' && <RecordSection title="Lịch sử khám" icon="clock" Icon={Icon}>
            {visits.map(renderVisit)}
          </RecordSection>}
          {tab === 'prescriptions' && <RecordSection title="Đơn thuốc trong hồ sơ" icon="list" Icon={Icon}>
            {treatmentVisits.length ? treatmentVisits.map(visit => <article key={visit.id} className="personal-record-result">
              <h4>{dateText(visit.appointment_date)}</h4>
              {visit.prescription_items?.length ? <ul>{visit.prescription_items.map((medicine, index) => <li key={medicine.id || index}>
                <strong>{medicine.medicine_name}</strong> · {[medicine.strength, medicine.dosage, medicine.frequency, medicine.route, medicine.duration].filter(Boolean).join(' · ')}
              </li>)}</ul> : <p>Đã ghi nhận quyết định không kê thuốc.</p>}
            </article>) : <p className="personal-empty">Chưa có đơn thuốc trong các lượt đang hiển thị.</p>}
          </RecordSection>}
          {tab === 'results' && <RecordSection title="Kết quả khám và cận lâm sàng" icon="clinical" Icon={Icon}>
            {resultVisits.length ? resultVisits.map(visit => {
              const result = visitSummary(visit);
              const tests = (visit.clinical_encounters || []).flatMap(encounter => (encounter.specialtyResult?.details || encounter.specialty_result)?.investigations || []);
              return <article key={visit.id} className="personal-record-result"><h4>{dateText(visit.appointment_date)}</h4>
                {result.diagnosis && <p><strong>{result.diagnosis}</strong></p>}{result.summary && <p>{result.summary}</p>}
                {tests.length > 0 && <ul>{tests.map((test, index) => <li key={index}><strong>{test.name}</strong> · {test.status === 'result_reviewed' ? test.result || 'Đã xem kết quả' : test.status === 'cancelled' ? 'Đã hủy / không thực hiện' : 'Chờ kết quả'}</li>)}</ul>}
              </article>;
            }) : <p className="personal-empty">Chưa có kết quả đã lưu trong các lượt đang hiển thị.</p>}
          </RecordSection>}
          {tab !== 'overview' && (history.hasMore ?? item.previousClinicalVisitsHasMore) && <div className="personal-record-more">
            {history.error && <p role="alert">{history.error}</p>}
            <button type="button" disabled={history.loading} onClick={loadHistory}>{history.loading ? 'Đang tải lượt cũ hơn…' : 'Tải thêm lượt khám'}</button>
          </div>}
        </div>
      </>}
  </aside>;
}

export default function PersonalPatientRecords({ api, focusedAppointmentId, onOpenVisit, Icon }) {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState(emptyFilters);
  const [revision, setRevision] = useState(0);
  const [detailRevision, setDetailRevision] = useState(0);
  const [listing, setListing] = useState(null);
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState(null);
  const query = new URLSearchParams({ ...filters, ...(focusedAppointmentId ? { focus: focusedAppointmentId } : {}) }).toString();
  const listKey = `${query}/${revision}`;
  useEffect(() => {
    const timer = window.setTimeout(() => setFilters(current => current.search === search.trim() ? current : { ...current, search: search.trim(), page: 1 }), 250);
    return () => window.clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    let active = true;
    api(`/api/doctor/patient-records?${query}`).then(data => {
      if (!active) return;
      const last = Math.max(1, Math.ceil(data.total / data.pageSize));
      if (filters.page > last) { setFilters(current => ({ ...current, page: last })); return; }
      setListing({ key: listKey, data });
    }).catch(error => { if (active) setListing({ key: listKey, error: error.message }); });
    return () => { active = false; };
  }, [api, filters.page, listKey, query]);
  const current = listing?.key === listKey ? listing : null;
  const rows = current?.data?.rows || [];
  const selected = rows.find(row => row.patient_id === selectedId) || rows[0];
  const selectedDate = selected?.visit_date;
  const selectedAppointment = selected?.appointment_id;
  const patientId = selected?.patient_id;
  const detailKey = `${patientId}/${selectedAppointment}/${selectedDate}/${revision}/${detailRevision}`;
  useEffect(() => {
    if (!selectedAppointment) return;
    let active = true;
    const params = new URLSearchParams({ date: selectedDate, appointmentId: selectedAppointment });
    api(`/api/doctor/workspace?${params}`).then(data => {
      const item = data.appointments?.find(visit => visit.id === selectedAppointment && visit.patient_medical_profile_id === patientId
        && visit.checked_in_at && ['confirmed', 'completed'].includes(visit.status));
      if (!item) throw new Error('Hồ sơ không còn trong phạm vi lượt khám được phân công.');
      if (active) setDetail({ key: detailKey, item });
    }).catch(error => { if (active) setDetail({ key: detailKey, error: error.message }); });
    return () => { active = false; };
  }, [api, detailKey, patientId, selectedAppointment, selectedDate]);
  const update = (key, value) => { setSelectedId(''); setFilters(current => ({ ...current, [key]: value, page: key === 'page' ? value : 1 })); };
  const selectRecord = (event, id) => {
    const list = event.currentTarget.closest('.personal-record-list');
    setSelectedId(id);
    window.requestAnimationFrame(() => {
      const panel = list?.parentElement.querySelector('.personal-record-detail');
      if (panel && panel.getBoundingClientRect().top >= list.getBoundingClientRect().bottom) {
        panel.scrollIntoView({ block: 'start' });
      }
    });
  };
  return <section className="personal-screen personal-records">
    <header className="personal-heading"><div className="head-page-heading"><div>
      <h1>Hồ sơ bệnh nhân</h1><p>Tra cứu hồ sơ và lịch sử khám của người bệnh đã được tiếp nhận trong các lượt khám được phân công.</p>
    </div></div></header>
    <div className="personal-record-filters" role="group" aria-label="Lọc hồ sơ bệnh nhân">
      <label className="personal-search"><Icon name="search" /><input type="search" value={search} maxLength={80} onChange={event => { setSearch(event.target.value); setSelectedId(''); }} aria-label="Tìm hồ sơ bệnh nhân" placeholder="Tìm mã BN, họ tên hoặc số điện thoại…" /></label>
      <label><span>Giới tính</span><select aria-label="Giới tính" value={filters.gender} onChange={event => update('gender', event.target.value)}><option value="">Tất cả</option>{Object.entries(genders).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <label><span>Nhóm tuổi</span><select aria-label="Nhóm tuổi" value={filters.age} onChange={event => update('age', event.target.value)}><option value="">Tất cả</option><option value="child">Dưới 18</option><option value="young">18–39</option><option value="adult">40–59</option><option value="senior">Từ 60</option></select></label>
      <label><span>Trạng thái hồ sơ</span><select aria-label="Trạng thái hồ sơ" value={filters.status} onChange={event => update('status', event.target.value)}><option value="">Tất cả</option>{Object.entries(statuses).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}</select></label>
      <button type="button" onClick={() => setRevision(value => value + 1)} disabled={!current}><Icon name="refresh" />Làm mới</button>
    </div>
    <div className={`personal-record-layout${selected ? ' has-record' : ''}`}>
      <section className="personal-panel personal-record-list">
        <header><h2><Icon name="patients" />Danh sách bệnh nhân {current?.data && <span>({number.format(current.data.total)})</span>}</h2></header>
        {rows.length ? <>
          <div className="personal-table-scroll" tabIndex={0} aria-label="Bảng bệnh nhân"><table aria-label="Danh sách bệnh nhân">
            <thead><tr>{['Mã BN', 'Bệnh nhân', 'Lần khám gần nhất', 'Bác sĩ phụ trách', 'Chẩn đoán gần nhất', 'Trạng thái hồ sơ', 'Thao tác'].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.patient_id} className={selected?.patient_id === row.patient_id ? 'is-selected' : undefined}>
              <td>{row.patient_code || '—'}</td><td><div className="personal-identity"><span className="personal-avatar"><Icon name="profile" /></span><span><strong>{row.patient_name}</strong><small>{[genders[row.gender], row.patient_age != null ? `${row.patient_age} tuổi` : ''].filter(Boolean).join(', ')}</small></span></div></td>
              <td>{dateText(row.visit_date)}<small>{clock(row.visit_time)}</small></td><td>{row.doctor_name || '—'}</td>
              <td><span className="personal-record-diagnosis" title={row.diagnosis || undefined}>{row.diagnosis || '—'}</span></td>
              <td><RecordBadge state={row.record_status} /></td>
              <td><button type="button" aria-label={`Xem hồ sơ ${row.patient_name}`} aria-pressed={selected?.patient_id === row.patient_id} onClick={event => selectRecord(event, row.patient_id)}>Xem</button></td>
            </tr>)}</tbody>
          </table></div>
          <RecordPagination {...current.data} page={filters.page} onChange={page => update('page', page)} Icon={Icon} />
        </> : current?.error ? <p className="personal-empty" role="alert">{current.error}</p>
          : <p className="personal-empty" role="status">{current ? 'Chưa có hồ sơ bệnh nhân phù hợp.' : 'Đang tải danh sách bệnh nhân…'}</p>}
      </section>
      {selected && <RecordDetails key={`${selected.patient_id}/${selectedAppointment}/${revision}`} row={selected} detail={detail?.key === detailKey ? detail : null}
        api={api} Icon={Icon} onOpenVisit={onOpenVisit} onRetry={() => setDetailRevision(value => value + 1)} />}
    </div>
  </section>;
}
