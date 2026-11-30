const normalize = value => String(value || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();

const specialtyContent = [
  { keys: ['noi tong quat', 'noi khoa'], interests: [
    'Khám và đánh giá các vấn đề sức khỏe nội khoa thường gặp',
    'Theo dõi sức khỏe định kỳ và các bệnh lý mạn tính ổn định',
    'Tư vấn hướng khám tiếp theo khi cần đánh giá chuyên khoa',
  ] },
  { keys: ['nhi khoa'], interests: [
    'Khám và đánh giá các vấn đề sức khỏe thường gặp ở trẻ em',
    'Theo dõi sức khỏe, tăng trưởng và phát triển của trẻ',
    'Tư vấn chăm sóc sức khỏe trẻ theo độ tuổi',
  ] },
  { keys: ['san phu khoa'], interests: [
    'Tư vấn và thăm khám sức khỏe phụ nữ',
    'Theo dõi các vấn đề sản phụ khoa',
    'Tư vấn chăm sóc sức khỏe sinh sản',
  ] },
  { keys: ['da lieu'], interests: [
    'Đánh giá các biểu hiện và vấn đề thường gặp ở da',
    'Thăm khám các vấn đề liên quan đến tóc và móng',
    'Tư vấn chăm sóc và theo dõi sức khỏe da',
  ] },
  { keys: ['tai mui hong'], interests: [
    'Thăm khám các vấn đề ở tai, mũi và họng',
    'Đánh giá triệu chứng liên quan đến nghe, thở và giọng nói',
    'Tư vấn theo dõi và chăm sóc sức khỏe tai mũi họng',
  ] },
  { keys: ['dinh duong'], interests: [
    'Đánh giá tình trạng và nhu cầu dinh dưỡng',
    'Tư vấn chế độ ăn phù hợp với mục tiêu sức khỏe',
    'Theo dõi và điều chỉnh kế hoạch dinh dưỡng',
  ] },
  { keys: ['kham tong quat'], interests: [
    'Khám và đánh giá sức khỏe tổng quát',
    'Trao đổi các triệu chứng và nhu cầu khám hiện tại',
    'Tư vấn theo dõi sức khỏe và hướng khám tiếp theo khi cần',
  ] },
];

function specialtyInterests(specialty) {
  const key = normalize(specialty);
  return specialtyContent.find(item => item.keys.some(alias => key === alias || key.includes(alias)))?.interests
    || ['Trao đổi triệu chứng và nhu cầu khám hiện tại', 'Đánh giá sức khỏe theo chuyên khoa', 'Tư vấn hướng theo dõi phù hợp'];
}

export function getDoctorProfileContent(doctor = {}) {
  const specialty = String(doctor.specialty || 'chuyên khoa').trim();
  const enteredIntro = String(doctor.intro || '').trim();
  const hasGenericIntro = /^bac si tai midhealth\.?$/i.test(enteredIntro.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  const intro = enteredIntro && !hasGenericIntro
    ? enteredIntro
    : `${doctor.name || 'Bác sĩ'} tiếp nhận thăm khám tại chuyên khoa ${specialty} của MidHealth. Trong buổi khám, bác sĩ sẽ trao đổi về triệu chứng, tiền sử và nhu cầu hiện tại để thống nhất hướng đánh giá phù hợp.`;
  const enteredExpertise = String(doctor.expertise || '').trim();
  const interests = enteredExpertise
    ? enteredExpertise.split(/\n|[;•]+/).map(item => item.trim()).filter(Boolean)
    : specialtyInterests(specialty);
  const experience = doctor.yearsExperience != null
    ? `Hồ sơ phòng khám ghi nhận ${doctor.yearsExperience} năm kinh nghiệm${doctor.workplace ? ` tại ${doctor.workplace}` : ''}.`
    : 'Thông tin số năm kinh nghiệm và quá trình công tác cụ thể chưa được phòng khám cập nhật.';

  return {
    intro,
    interests,
    education: String(doctor.education || '').trim()
      || 'Thông tin đào tạo, văn bằng và chứng chỉ của bác sĩ chưa được phòng khám công bố trên hồ sơ trực tuyến.',
    experience,
  };
}
