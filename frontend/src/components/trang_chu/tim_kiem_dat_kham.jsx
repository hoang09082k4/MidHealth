import { useMemo, useRef, useState } from 'react';
import { analyzeSymptoms } from '../../lib/booking_recommendations';
import { MidHealthIcon } from '../dung_chung/midhealth_icon';
import TheBacSi from '../the_hien_thi/the_bac_si';

const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();
const searchModes = [['directory', 'Bác sĩ / Chuyên khoa'], ['symptoms', 'Theo triệu chứng']];

function GoiYTheoTrieuChung({ query, specialties, doctors, clinic, onBookDoctor }) {
  const availableSpecialties = specialties.filter(specialty => !/ti[eê]m\s*ch[uủ]ng/i.test(specialty.name || ''));
  const { groups, urgent } = analyzeSymptoms(query, availableSpecialties);
  const isUrgent = urgent.length > 0;
  const isEmergency = urgent.some(item => item.level === 'emergency');
  const hasUnaccentedHongAmbiguity = normalize(query).includes('dau hong') && !/đau\s+(?:họng|hông)/iu.test(query);
  const specialtyNames = new Map(availableSpecialties.map(specialty => [specialty.id, specialty.name]));
  const doctorsFor = name => doctors.filter(doctor =>
    normalize(doctor.specialty || specialtyNames.get(doctor.specialtyId) || '') === normalize(name),
  );
  const doctorCards = matches => (
    <div className="specialty-suggested-doctors">
      {matches.map(doctor => (
        <TheBacSi key={doctor.id} doctor={doctor} onBook={item => onBookDoctor(item, query)} compact />
      ))}
    </div>
  );

  return <>
    {hasUnaccentedHongAmbiguity && <small className="specialty-ambiguity-note">“dau hong” có thể là đau họng hoặc đau hông; ghi rõ vị trí để gợi ý sát hơn.</small>}
    {urgent.map(item => <p className={item.level === 'emergency' ? 'booking-emergency-note' : 'booking-urgent-note'} role="alert" key={item.id}>{item.message}</p>)}
    {groups.map(group => {
      const matches = group.specialty ? doctorsFor(group.specialty) : [];
      return (
        <div className="specialty-symptom-result" key={group.id}>
          <strong>{group.specialty || group.area}</strong>
          {group.unavailableSpecialty && <p className="specialty-no-doctor">Chưa có khoa {group.unavailableSpecialty}.</p>}
          {group.specialty && group.isFallback && <small>Bác sĩ {group.specialty} có thể đánh giá ban đầu.</small>}
          {matches.length > 0 && !isUrgent && doctorCards(matches)}
          {matches.length > 0 && isEmergency && <small className="specialty-emergency-block">Đến cơ sở cấp cứu; không đặt lịch thường.</small>}
          {matches.length > 0 && !isEmergency && isUrgent && <small className="specialty-emergency-block">Liên hệ phòng khám để được hướng dẫn khám trong ngày.</small>}
          {group.specialty && !matches.length && !isUrgent && <small className="specialty-no-doctor">Chưa có bác sĩ đang nhận khám ở chuyên khoa này.</small>}
          {!group.specialty && !isUrgent && (
            <a className="specialty-contact-link" href={clinic?.phone ? `tel:${clinic.phone}` : '#lien-he'}>
              {clinic?.phone ? `Liên hệ ${clinic.phone}` : 'Liên hệ phòng khám'}
            </a>
          )}
        </div>
      );
    })}
    {!groups.length && !isUrgent && (
      <div className="specialty-symptom-result">
        <strong>Nội tổng quát</strong>
        <small>Chọn bác sĩ Nội tổng quát để được đánh giá ban đầu.</small>
        {doctorCards(doctorsFor('Nội tổng quát'))}
      </div>
    )}
  </>;
}

export default function TimKiemDatKham({ catalog, clinic, onBookDoctor, onSelectSpecialty, onOpenBookingOverview }) {
  const [mode, setMode] = useState('directory');
  const [keyword, setKeyword] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const inputRef = useRef(null);
  const suggestionsRef = useRef(null);
  const bySymptoms = mode === 'symptoms';
  const query = keyword.trim();
  const showSymptomResults = bySymptoms && query.length >= 2 && suggestionsOpen;
  const results = useMemo(() => {
    if (bySymptoms || !query) return [];
    const normalizedQuery = normalize(query);
    return [
      ...catalog.doctors.map(item => ({ item, kind: 'doctor', label: 'Bác sĩ', detail: item.specialty })),
      ...catalog.specialties.map(item => ({ item, kind: 'specialty', label: 'Chuyên khoa', detail: '' })),
    ].filter(({ item, detail }) => normalize(`${item.name} ${detail || ''}`).includes(normalizedQuery)).slice(0, 6);
  }, [bySymptoms, catalog.doctors, catalog.specialties, query]);

  const openResult = result => {
    setKeyword('');
    if (result.kind === 'doctor') onBookDoctor(result.item);
    else onSelectSpecialty(result.item);
  };

  const submitSearch = event => {
    event.preventDefault();
    if (bySymptoms) {
      setSuggestionsOpen(true);
      requestAnimationFrame(() => suggestionsRef.current?.focus({ preventScroll: true }));
    } else if (results[0]) {
      openResult(results[0]);
    } else if (!query) {
      onOpenBookingOverview('doctor');
    }
  };

  return (
    <div
      className="hero-booking-search"
      id="specialty-search"
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setSuggestionsOpen(false);
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        if (bySymptoms) {
          event.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
          setSuggestionsOpen(false);
        } else {
          setKeyword('');
        }
      }}
    >
      <div className="hero-search-modes" role="group" aria-label="Cách tìm bác sĩ">
        {searchModes.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={mode === id}
            onClick={() => {
              setMode(id);
              setSuggestionsOpen(id === 'symptoms');
              inputRef.current?.focus({ preventScroll: true });
            }}
          >{label}</button>
        ))}
      </div>
      <form className="hero-search" role="search" onSubmit={submitSearch}>
        <span aria-hidden="true"><MidHealthIcon name="search" size={20} /></span>
        <input
          ref={inputRef}
          type="search"
          aria-label={bySymptoms ? 'Nhập triệu chứng' : 'Tìm bác sĩ hoặc chuyên khoa'}
          placeholder={bySymptoms ? 'Ví dụ: ho khan, ngứa da...' : 'Tìm bác sĩ, chuyên khoa...'}
          autoComplete="off"
          spellCheck={false}
          value={keyword}
          onFocus={() => { if (bySymptoms) setSuggestionsOpen(true); }}
          onChange={event => {
            setKeyword(event.target.value);
            if (bySymptoms) setSuggestionsOpen(true);
          }}
        />
        <button
          type="submit"
          disabled={bySymptoms && query.length < 2}
          aria-controls={showSymptomResults ? 'hero-symptom-results' : undefined}
          aria-expanded={bySymptoms ? showSymptomResults : undefined}
        >
          <MidHealthIcon name={bySymptoms || query ? 'search' : 'calendar'} size={20} />
          {bySymptoms ? 'Xem gợi ý' : query ? 'Tìm kiếm' : 'Đặt khám ngay'}
        </button>
        {!bySymptoms && query && (
          <div className="hero-search-results">
            {results.length ? results.map(result => (
              <button className="hero-search-result" type="button" key={result.kind + result.item.id} onClick={() => openResult(result)}>
                <span>{result.label}</span><strong>{result.item.name}</strong>{result.detail && <p>{result.detail}</p>}
              </button>
            )) : <p className="hero-search-empty">Không tìm thấy bác sĩ hoặc chuyên khoa phù hợp.</p>}
          </div>
        )}
      </form>
      {showSymptomResults && (
        <section ref={suggestionsRef} className="hero-symptom-results" id="hero-symptom-results" tabIndex={-1} aria-label="Gợi ý bác sĩ theo triệu chứng">
          <GoiYTheoTrieuChung query={query} specialties={catalog.specialties} doctors={catalog.doctors} clinic={clinic} onBookDoctor={onBookDoctor} />
        </section>
      )}
    </div>
  );
}
