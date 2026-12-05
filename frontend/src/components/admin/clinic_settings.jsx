import { useEffect, useId, useRef, useState } from 'react';
import { catalogCacheKey } from '../../lib/catalog';
import { clinicTypes, defaultClinic } from '../../lib/clinic';
import { AdminIcon, AdminPageHeader, AdminStatusBadge } from './admin_ui';
import { clinicHours, clinicOpenNow, clinicScales, newHoursPeriod, openClinicDraft, validateClinicDraft, weekdays } from './clinic_settings_data';
import './clinic_settings.css';

const media = {
  logo: { label: 'Logo phòng khám', action: 'Chọn logo', max: 4, kind: 'clinic-logo', size: '512 × 512 px' },
  cover: { label: 'Ảnh bìa', action: 'Chọn ảnh bìa', max: 5, kind: 'clinic-cover', size: '1920 × 640 px' },
};
const supportedImages = ['image/jpeg', 'image/png', 'image/webp'];
const leadOptions = [[0, 'Ngay khi có lịch'], [30, '30 phút'], [60, '1 giờ'], [120, '2 giờ'], [240, '4 giờ'], [1440, '1 ngày'], [2880, '2 ngày'], [10080, '7 ngày']];
const windowOptions = [[null, 'Theo lịch đã mở'], [0, 'Trong ngày'], [7, '7 ngày'], [14, '14 ngày'], [30, '30 ngày'], [60, '60 ngày'], [90, '90 ngày'], [180, '180 ngày']];
const gapOptions = [[0, 'Theo khung giờ bác sĩ'], [5, '5 phút'], [10, '10 phút'], [15, '15 phút'], [20, '20 phút'], [30, '30 phút'], [60, '1 giờ'], [120, '2 giờ']];

function Section({ icon, title, description, children, className = '' }) {
  return <section className={'clinic-settings-panel ' + className}>
    <header><AdminIcon name={icon} size={19} /><div><h3>{title}</h3>{description && <p>{description}</p>}</div></header>
    {children}
  </section>;
}

function ProfileImage({ src, kind }) {
  const [failed, setFailed] = useState('');
  const source = src || (kind === 'logo' ? defaultClinic.logo : '');
  return source && failed !== source
    ? <img src={source} alt={kind === 'logo' ? 'Logo phòng khám' : 'Ảnh bìa phòng khám'} onError={() => setFailed(source)} />
    : <span className="clinic-media-placeholder">{kind === 'logo' ? <strong>MH</strong>
      : <><AdminIcon name="image" size={25} />{source ? 'Không tải được ảnh bìa' : 'Chưa có ảnh bìa'}</>}</span>;
}

function AssetPicker({ kind, src, file, onFile, onRemove }) {
  const input = useRef(null);
  const { label, action, max, size } = media[kind];
  return <div className={'clinic-media-field media-' + kind}>
    <strong>{label}</strong>
    <div className="clinic-media-row">
      <div className="clinic-media-thumbnail"><ProfileImage src={src} kind={kind} /></div>
      <div className="clinic-media-actions">
        <input ref={input} hidden type="file" accept={supportedImages.join(',')} aria-label={action}
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) onFile(file);
            event.target.value = '';
          }} />
        <button type="button" className="admin-button" onClick={() => input.current?.click()}>
          <AdminIcon name="upload" size={15} />{action}
        </button>
        <small>{file ? file.name : 'JPG, PNG hoặc WebP · tối đa ' + max + ' MB'}</small>
        <small>Khuyến nghị {size}</small>
      </div>
      {(file || (src && (kind !== 'logo' || src !== defaultClinic.logo))) &&
        <button type="button" className="admin-button clinic-icon-button" aria-label={file ? 'Bỏ ' + label.toLowerCase() + ' vừa chọn' : 'Gỡ ' + label.toLowerCase()}
          onClick={onRemove}><AdminIcon name="trash" size={16} /></button>}
    </div>
  </div>;
}

function ClinicSwitch({ label, checked, onChange, text = true }) {
  return <label className="clinic-switch-control">
    {text && <span>{label}</span>}
    <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={event => onChange(event.target.checked)} />
    <span className="clinic-switch-track" aria-hidden="true" />
  </label>;
}

function Periods({ periods, day, onChange }) {
  function update(index, patch) {
    onChange(periods.map((period, position) => position === index ? { ...period, ...patch } : period));
  }
  return <div className="clinic-time-periods">
    {periods.map((period, index) => <div className="clinic-time-range" key={index}>
      <AdminIcon name="clock" size={14} />
      <input type="text" maxLength={5} aria-label={'Giờ mở ' + day + ', ca ' + (index + 1)}
        value={period.start} placeholder="08:00" onChange={event => update(index, { start: event.target.value })} />
      <span aria-hidden="true">–</span>
      <input type="text" maxLength={5} aria-label={'Giờ đóng ' + day + ', ca ' + (index + 1)}
        value={period.end} placeholder="17:00" onChange={event => update(index, { end: event.target.value })} />
      {periods.length > 1 && <button type="button" className="clinic-remove-period" aria-label={'Bỏ ca ' + (index + 1) + ' ' + day}
        onClick={() => onChange(periods.filter((_, position) => position !== index))}><AdminIcon name="close" size={13} /></button>}
    </div>)}
    {periods.length < 4 && <button type="button" className="clinic-add-period" aria-label={'Thêm ca ' + day}
      onClick={() => onChange([...periods, { start: '', end: '' }])}><AdminIcon name="plus" size={13} />Thêm ca</button>}
  </div>;
}

function HoursEditor({ week, onChange }) {
  return <div className="clinic-week-list">
    {weekdays.map((day, index) => <div className="clinic-day-row" key={day}>
      <strong>{day}</strong>
      <ClinicSwitch text={false} label={'Mở cửa ' + day} checked={Boolean(week[index]?.open)}
        onChange={open => onChange(index, { open, periods: week[index]?.periods || [newHoursPeriod()] })} />
      {week[index]?.open ? <Periods periods={week[index].periods} day={day}
        onChange={periods => onChange(index, { open: true, periods })} /> : <span className="clinic-day-off">{week[index] ? 'Đóng cửa' : 'Chưa khai báo'}</span>}
    </div>)}
  </div>;
}

function EditableRows({ rows, onChange, title, columns, limit, emptyRow }) {
  return <details className="clinic-other-fields">
    <summary>{title} <span>{rows.length || ''}</span></summary>
    <div>
      {rows.map((row, index) => <div className="clinic-editable-row" key={index}>
        {columns.map(({ key, label, type = 'text', placeholder, maxLength }) => <label key={key}>{label}
          <input type={type} maxLength={maxLength} placeholder={placeholder} value={row[key]}
            onChange={event => onChange(rows.map((item, position) => position === index ? { ...item, [key]: event.target.value } : item))} />
        </label>)}
        <button className="admin-button clinic-icon-button" type="button" aria-label={'Xóa dòng ' + (index + 1)}
          onClick={() => onChange(rows.filter((_, position) => position !== index))}><AdminIcon name="trash" size={15} /></button>
      </div>)}
      <button type="button" className="admin-button" disabled={rows.length >= limit} onClick={() => onChange([...rows, emptyRow])}>
        <AdminIcon name="plus" size={14} />Thêm dòng
      </button>
    </div>
  </details>;
}

function SelectNumber({ label, value, options, onChange, unit, title }) {
  const values = options.some(([number]) => number === value) ? options : [...options, [value, String(value) + ' ' + unit]];
  return <label title={title}>{label}<select value={value ?? ''} onChange={event => onChange(event.target.value === '' ? null : Number(event.target.value))}>
    {values.map(([number, label]) => <option value={number ?? ''} key={label}>{label}</option>)}
  </select></label>;
}

function ClinicPreview({ form, hours, week, images }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  const open = clinicOpenNow(week, now);
  const contact = [['pin', form.address], ['phone', form.phone], ['mail', form.email], ['globe', form.website]].filter(([, value]) => value?.trim());
  return <aside className="clinic-settings-panel clinic-settings-preview" aria-label="Xem trước hồ sơ phòng khám">
    <header><AdminIcon name="eye" size={20} /><div><h3>Xem trước</h3><p>Thông tin hiển thị cho người bệnh.</p></div></header>
    <div className="clinic-preview-body">
      <div className="clinic-preview-cover"><ProfileImage src={images.cover} kind="cover" /></div>
      <div className="clinic-preview-logo"><ProfileImage src={images.logo} kind="logo" /></div>
      <div className="clinic-preview-content">
        <h4>{form.name.trim() || 'Tên phòng khám'}</h4>
        {form.type && clinicTypes[form.type] && <AdminStatusBadge tone="success" label={clinicTypes[form.type]} />}
        {(form.shortDescription || form.intro) && <p className="clinic-preview-intro">{form.shortDescription || form.intro}</p>}
        {contact.length > 0 && <ul className="clinic-preview-contact">{contact.map(([icon, value]) => <li key={icon}>
          <AdminIcon name={icon} size={16} />{value}
        </li>)}</ul>}
        <div className="clinic-preview-hours">
          <div><h5><AdminIcon name="clock" size={16} />Giờ hoạt động</h5>
            {open !== null && <AdminStatusBadge status={open ? 'active' : 'disabled'} label={open ? 'Đang mở cửa' : 'Đang đóng cửa'} />}
          </div>
          {hours.length ? <dl>{hours.map((hour, index) => <div key={hour.label + index}><dt>{hour.label}</dt><dd>{hour.time}</dd></div>)}</dl>
            : <p>Chưa khai báo giờ hoạt động.</p>}
        </div>
        <div className={'clinic-preview-booking' + (form.onlineBooking.enabled ? '' : ' is-paused')}>
          <AdminIcon name="calendar" size={18} />{form.onlineBooking.enabled ? 'Đặt lịch khám' : 'Tạm dừng đặt lịch trực tuyến'}
        </div>
      </div>
    </div>
  </aside>;
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Không thể đọc tệp ảnh.'));
    reader.readAsDataURL(file);
  });
}

export default function ClinicSettings({ profile, request, uploadImage, onSaved, onCancel }) {
  const formId = useId();
  const [base, setBase] = useState(() => openClinicDraft(profile));
  const [draft, setDraft] = useState(base);
  const [files, setFiles] = useState({});
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const staged = useRef({});
  const { form, week, extraHours } = draft;
  const hoursChanged = JSON.stringify([week, extraHours]) !== JSON.stringify([base.week, base.extraHours]);
  const hours = hoursChanged ? clinicHours(week, extraHours) : form.hours;
  const changed = JSON.stringify(draft) !== JSON.stringify(base) || Object.keys(files).length > 0;
  const images = { logo: files.logo?.preview || form.logo, cover: files.cover?.preview || form.cover };

  useEffect(() => {
    if (!changed && !pending.current) {
      const next = openClinicDraft(profile);
      setBase(next);
      setDraft(next);
    }
  }, [profile]);
  useEffect(() => () => { Object.values(staged.current).forEach(asset => URL.revokeObjectURL(asset.preview)); }, []);

  function edit(change) {
    setStatus(null);
    setDraft(change);
  }
  const updateForm = (key, value) => edit(current => ({ ...current, form: { ...current.form, [key]: value } }));
  const updatePolicy = (key, value) => edit(current => ({
    ...current, form: { ...current.form, onlineBooking: { ...current.form.onlineBooking, [key]: value } },
  }));
  const updateDay = (index, day) => edit(current => ({ ...current, week: current.week.map((item, position) => index === position ? day : item) }));

  function stageImage(kind, asset) {
    if (staged.current[kind]?.preview && staged.current[kind].preview !== asset?.preview) URL.revokeObjectURL(staged.current[kind].preview);
    const next = { ...staged.current };
    if (asset) next[kind] = asset;
    else delete next[kind];
    staged.current = next;
    setFiles(next);
  }

  function selectFile(kind, file) {
    if (!supportedImages.includes(file.type)) { setStatus({ error: true, text: 'Chọn ảnh JPG, PNG hoặc WebP.' }); return; }
    if (!file.size || file.size > media[kind].max * 1024 * 1024) {
      setStatus({ error: true, text: `${media[kind].label} phải có dung lượng tối đa ${media[kind].max} MB.` }); return;
    }
    setStatus(null);
    stageImage(kind, { file, preview: URL.createObjectURL(file) });
  }

  function clearStaged() {
    for (const kind of Object.keys(staged.current)) stageImage(kind, null);
  }

  function reset() {
    clearStaged();
    setDraft(base);
    setStatus(null);
  }

  async function save(event) {
    event.preventDefault();
    if (pending.current || !changed) return;
    const validation = validateClinicDraft(draft, hours);
    if (validation) { setStatus({ error: true, text: validation }); return; }
    pending.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const payload = { ...form, hours };
      for (const kind of Object.keys(media)) {
        const asset = staged.current[kind];
        if (!asset) continue;
        let url = asset.uploaded;
        if (!url) {
          const uploaded = await uploadImage({ kind: media[kind].kind, dataUrl: await readAsDataUrl(asset.file) });
          if (!uploaded?.url) throw new Error('Kho ảnh chưa trả về đường dẫn hợp lệ.');
          url = uploaded.url;
          stageImage(kind, { ...asset, uploaded: url });
        }
        payload[kind] = url;
      }
      const result = await request(payload);
      const saved = result?.data || result || payload;
      const next = openClinicDraft(saved);
      setBase(next);
      setDraft(next);
      clearStaged();
      try { sessionStorage.removeItem(catalogCacheKey); } catch {}
      window.dispatchEvent(new CustomEvent('midhealth:clinic-updated', { detail: saved }));
      window.dispatchEvent(new Event('midhealth:catalog-updated'));
      setStatus({ text: 'Đã lưu thông tin phòng khám.' });
      if (onSaved && await Promise.resolve().then(onSaved).catch(() => false) === false) {
        setStatus({ text: 'Đã lưu thông tin. Chưa tải lại được dữ liệu quản trị.' });
      }
    } catch (error) {
      setStatus({ error: true, text: error.message || 'Không thể lưu thông tin phòng khám.' });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  return <section className="clinic-settings-workspace" aria-labelledby="clinic-settings-title">
    <AdminPageHeader className="clinic-settings-heading" titleId="clinic-settings-title"
      title={<><span><AdminIcon name="settings" size={24} /></span>Thông tin phòng khám</>}
      description="Cập nhật hồ sơ công khai, giờ hoạt động và cấu hình đặt lịch của phòng khám." />
    <div className="clinic-settings-layout">
      <form id={formId} onSubmit={save} aria-busy={busy} onInvalidCapture={event => {
        const details = event.target.closest('details');
        if (details) details.open = true;
      }}>
        <fieldset className="clinic-settings-fields" disabled={busy}>
          <Section icon="info" title="Thông tin chung">
            <div className="clinic-general-fields">
              <div>
                <label><span>Tên phòng khám <span aria-hidden="true" className="clinic-required">*</span></span><input required maxLength={160} value={form.name} onChange={event => updateForm('name', event.target.value)} /></label>
                <label>Mô tả ngắn<textarea maxLength={200} rows={3} value={form.shortDescription} placeholder="Giới thiệu ngắn về phòng khám"
                  onChange={event => updateForm('shortDescription', event.target.value)} /><small className="clinic-character-count">{form.shortDescription.length} / 200</small></label>
                <div className="clinic-inline-fields">
                  <label>Loại hình<select aria-label="Loại hình" value={form.type} onChange={event => updateForm('type', event.target.value)}>
                    <option value="">Chọn loại hình</option>{Object.entries(clinicTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select></label>
                  <label>Quy mô<select aria-label="Quy mô" value={form.scale} onChange={event => updateForm('scale', event.target.value)}>
                    <option value="">Chọn quy mô</option>{Object.entries(clinicScales).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select></label>
                </div>
                <details className="clinic-other-fields">
                  <summary>Giới thiệu chi tiết</summary>
                  <label>Nội dung giới thiệu<textarea rows={4} maxLength={5000} value={form.intro} onChange={event => updateForm('intro', event.target.value)} /></label>
                </details>
              </div>
              <div className="clinic-media-fields">{Object.keys(media).map(kind => <AssetPicker key={kind}
                kind={kind} src={images[kind]} file={files[kind]?.file} onFile={file => selectFile(kind, file)} onRemove={() => {
                  if (files[kind]) stageImage(kind, null);
                  else updateForm(kind, kind === 'logo' ? defaultClinic.logo : '');
                }} />)}</div>
            </div>
          </Section>
          <div className="clinic-contact-hours">
            <Section icon="phone" title="Thông tin liên hệ">
              <div className="clinic-contact-fields">
                {[['phone', 'Số điện thoại', 'tel', 'phone', 20], ['email', 'Email', 'email', 'mail', 254], ['website', 'Website', 'url', 'globe', 500]]
                  .map(([key, label, type, icon, max]) => <label key={key}><span>{label}</span><span className="clinic-contact-input">
                    <AdminIcon name={icon} size={15} /><input type={type} maxLength={max} value={form[key]} onChange={event => updateForm(key, event.target.value)} />
                  </span></label>)}
                <label><span>Địa chỉ</span><span className="clinic-contact-input">
                  <AdminIcon name="pin" size={15} /><textarea maxLength={500} rows={2} value={form.address} onChange={event => updateForm('address', event.target.value)} />
                </span></label>
              </div>
              <EditableRows title="Liên kết mạng xã hội" rows={form.socialLinks} limit={8} emptyRow={{ label: '', url: '' }}
                onChange={links => updateForm('socialLinks', links)} columns={[
                  { key: 'label', label: 'Tên kênh', maxLength: 100 }, { key: 'url', label: 'Đường dẫn HTTPS', type: 'url', maxLength: 500 },
                ]} />
            </Section>
            <Section icon="clock" title="Giờ hoạt động" description="Giờ mở cửa công khai theo giờ Việt Nam.">
              <HoursEditor week={week} onChange={updateDay} />
              <EditableRows title="Giờ hoạt động bổ sung" rows={extraHours} limit={14} emptyRow={{ label: '', time: '' }}
                onChange={rows => edit(current => ({ ...current, extraHours: rows }))} columns={[
                  { key: 'label', label: 'Ngày hoặc dịp', maxLength: 100 }, { key: 'time', label: 'Khung giờ', maxLength: 100, placeholder: '08:00 – 12:00 hoặc Nghỉ' },
                ]} />
            </Section>
          </div>
          <Section icon="calendar" title="Cấu hình đặt lịch" description="Áp dụng cho lịch người bệnh tự đặt hoặc tự đổi trên website.">
            <div className="clinic-booking-fields">
              <div className="clinic-booking-switch">
                <ClinicSwitch label="Cho phép đặt lịch trực tuyến" checked={form.onlineBooking.enabled} onChange={value => updatePolicy('enabled', value)} />
                <small>{form.onlineBooking.enabled ? 'Người bệnh có thể đặt lịch trên website.' : 'Người bệnh cần liên hệ phòng khám.'}</small>
              </div>
              <SelectNumber label="Đặt trước tối thiểu" value={form.onlineBooking.minLeadMinutes} options={leadOptions} unit="phút"
                onChange={value => updatePolicy('minLeadMinutes', value)} />
              <SelectNumber label="Đặt trước tối đa" value={form.onlineBooking.maxAdvanceDays} options={windowOptions} unit="ngày"
                onChange={value => updatePolicy('maxAdvanceDays', value)} />
              <SelectNumber label="Giãn cách khung giờ" value={form.onlineBooking.gapMinutes} options={gapOptions} unit="phút"
                title="Khoảng cách tối thiểu giữa giờ bắt đầu của hai khung đặt lịch khác nhau của cùng bác sĩ."
                onChange={value => updatePolicy('gapMinutes', value)} />
              <label>Giới hạn lịch/ngày<input type="number" min={1} max={10000} step={1} placeholder="Không giới hạn" value={form.onlineBooking.dailyLimit ?? ''}
                onChange={event => updatePolicy('dailyLimit', event.target.value === '' ? null : Number(event.target.value))} /></label>
            </div>
            <details className="clinic-other-fields">
              <summary>Tỷ lệ tiền cọc <span>{form.depositPercent}%</span></summary>
              <div className="clinic-deposit-inline">
                <label>Tỷ lệ tiền cọc (%)<input type="number" required min={1} max={100} step={1} value={form.depositPercent ?? ''}
                  onChange={event => updateForm('depositPercent', event.target.value === '' ? '' : Number(event.target.value))} /></label>
                <small>Tỷ lệ mới áp dụng cho những lịch khám được tạo sau khi lưu.</small>
              </div>
            </details>
          </Section>
        </fieldset>
      </form>
      <ClinicPreview form={form} hours={hours} week={week} images={images} />
    </div>
    <footer className="clinic-settings-actions">
      {status && <p className={status.error ? 'has-error' : 'has-success'} role={status.error ? 'alert' : 'status'}>{status.text}</p>}
      <div>
        <button className="admin-button" type="button" disabled={busy} onClick={onCancel || reset}>Hủy</button>
        <button className="admin-button" type="button" disabled={!changed || busy} onClick={reset}><AdminIcon name="refresh" size={16} />Đặt lại</button>
        <button className="admin-button admin-button-primary" form={formId} type="submit" disabled={!changed || busy}>
          <AdminIcon name="save" size={16} />{busy ? 'Đang lưu…' : 'Lưu thay đổi'}
        </button>
      </div>
    </footer>
  </section>;
}
