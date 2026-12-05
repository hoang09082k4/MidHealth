import { FormField } from './clinical_workspace_components';
import ScheduleTimeField from './schedule_time_field';

export const shiftPresets = {
  morning: { name: 'Ca sáng', startTime: '07:30', endTime: '11:30' },
  afternoon: { name: 'Ca chiều', startTime: '13:00', endTime: '17:00' },
  custom: { name: 'Ca tùy chỉnh', startTime: '', endTime: '' },
};

export function ProposalShiftFields({ id, values, onChange, editName = false, slot = false }) {
  return <div className={`proposal-shift-fields${slot ? ' is-slot' : ''}`}>
    {editName && <FormField label="Tên ca" htmlFor={`${id}-name`}>
      <input id={`${id}-name`} maxLength={50} value={values.name} onChange={event => onChange('name', event.target.value)} />
    </FormField>}
    <ScheduleTimeField id={`${id}-start`} label="Bắt đầu" value={values.startTime} onChange={value => onChange('startTime', value)} />
    <ScheduleTimeField id={`${id}-end`} label="Kết thúc" value={values.endTime} onChange={value => onChange('endTime', value)} />
    {!slot && <FormField label="Thời lượng (phút)" htmlFor={`${id}-duration`} required>
      <input id={`${id}-duration`} required type="number" min="5" max="1439" value={values.duration} onChange={event => onChange('duration', event.target.value)} />
    </FormField>}
    <FormField label={slot ? 'Sức chứa khung giờ' : 'Chỗ mỗi khung'} htmlFor={`${id}-capacity`} required>
      <input id={`${id}-capacity`} required type="number" min="1" max="100" value={Number.isNaN(values.capacity) ? '' : values.capacity}
        onChange={event => onChange('capacity', event.target.value)} />
    </FormField>
  </div>;
}

export function ProposalShiftTemplates({ shifts, onChange, onAdd, onRemove, limit, Icon }) {
  return <div className="personal-request-full proposal-templates">
    {shifts.map((shift, index) => {
      const name = shift.name.trim() || `Ca ${index + 1}`;
      const defined = shift.startTime && shift.endTime;
      return <details className="proposal-template" key={shift.id}>
        <summary aria-label={`Cấu hình ${name}`}>
          <strong>{name}</strong>
          <span>{defined ? `${shift.startTime} – ${shift.endTime}` : 'Chưa chọn giờ'}</span>
          <span>{shift.duration} phút · {shift.capacity} chỗ/khung</span>
          <Icon name="chevron-down" />
        </summary>
        <fieldset className="proposal-template-fields">
          <legend className="mh-visually-hidden">Cấu hình {name}</legend>
          <ProposalShiftFields id={`template-${shift.id}`} values={shift} editName onChange={(key, value) => onChange(shift.id, key, value)} />
          {shifts.length > 1 && <button className="personal-request-link" type="button" onClick={() => onRemove(shift.id)}>Bỏ ca khỏi mẫu</button>}
        </fieldset>
      </details>;
    })}
    <select aria-label="Thêm ca khám" value="" disabled={shifts.length >= limit} onChange={event => onAdd(event.target.value)}>
      <option value="" disabled>+ Thêm ca khám</option>
      {Object.entries(shiftPresets).map(([key, shift]) => <option key={key} value={key}>{shift.name}</option>)}
    </select>
  </div>;
}
