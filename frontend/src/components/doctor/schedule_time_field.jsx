import { useRef } from 'react';
import { FormField } from './clinical_workspace_components';
import { parseScheduleTime } from './schedule_input_format';

export default function ScheduleTimeField({ id, label, value, onChange }) {
  const native = useRef(null);
  const text = useRef(null);
  const clockValue = parseScheduleTime(value);
  return <FormField className="doctor-time-field" label={label} htmlFor={`${id}-input`} required>
    <div className="doctor-time-control">
      <input ref={text} id={`${id}-input`} required inputMode="numeric" placeholder="HH:mm" maxLength={5} value={value}
        onChange={event => onChange(event.target.value)} onBlur={() => { if (clockValue) onChange(clockValue); }} />
      <input ref={native} className="personal-request-native-clock" type="time" tabIndex={-1} aria-hidden="true" step={60}
        value={clockValue} onChange={event => onChange(event.target.value)} />
      <button className="doctor-time-picker-toggle" type="button" aria-label={`Mở bộ chọn giờ ${label.toLocaleLowerCase('vi')}`} onClick={() => {
        try { if (native.current?.showPicker) return native.current.showPicker(); } catch { /* Use the visible text field. */ }
        text.current?.focus();
      }}>
        <svg aria-hidden="true" viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.2" /><path d="M10 5.8v4.6l3 1.8" /></svg>
      </button>
    </div>
  </FormField>;
}
