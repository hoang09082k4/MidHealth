import { hasSupabaseConfig, supabase } from '../src/supabase.js';

const REFERENCE_CODE = 'TT 28/2024/TT-BYT';
const REFERENCE_SOURCE = 'Bộ Y tế, TT 28/2024/TT-BYT, Phụ lục; đối chiếu 02/12/2026. Danh mục tham khảo, cần kiểm tra SĐK và tồn kho thực tế.';
const medicine = (name, strength, dosageForm, route) => ({
  name,
  active_ingredient: name,
  strength,
  dosage_form: dosageForm,
  route,
  reference_code: REFERENCE_CODE,
  reference_source: REFERENCE_SOURCE,
});

const SPECIALTY_MEDICINES = {
  'nhi-khoa': [
    medicine('Paracetamol', '80 mg', 'Viên đạn', 'Đặt trực tràng'),
    medicine('Paracetamol', '150 mg', 'Viên đạn', 'Đặt trực tràng'),
    medicine('Paracetamol', '250 mg', 'Bột pha dung dịch', 'Uống'),
    medicine('Amoxicilin', '125 mg', 'Bột pha hỗn dịch', 'Uống'),
    medicine('Amoxicilin', '250 mg', 'Bột pha hỗn dịch', 'Uống'),
    medicine('Azithromycin', '200 mg/5 ml', 'Bột pha hỗn dịch', 'Uống'),
    medicine('Ibuprofen', '40 mg/ml', 'Dung dịch', 'Uống'),
    medicine('Kẽm sulfat', '20 mg', 'Viên', 'Uống'),
    medicine('Mebendazol', '100 mg', 'Viên', 'Uống'),
    medicine('Acetylcystein', '100 mg', 'Viên', 'Uống'),
    medicine('Salbutamol (sulfat)', '100 mcg/lần xịt', 'Dạng hít (khí dung)', 'Đường hô hấp'),
  ],
  'noi-tong-quat': [
    medicine('Amlodipin', '2,5 mg', 'Viên', 'Uống'),
    medicine('Amlodipin', '5 mg', 'Viên', 'Uống'),
    medicine('Metformin', '500 mg', 'Viên', 'Uống'),
    medicine('Metformin', '850 mg', 'Viên', 'Uống'),
    medicine('Atorvastatin', '10 mg', 'Viên', 'Uống'),
    medicine('Atorvastatin', '20 mg', 'Viên', 'Uống'),
    medicine('Omeprazol', '20 mg', 'Viên', 'Uống'),
    medicine('Paracetamol', '500 mg', 'Viên', 'Uống'),
  ],
  'da-lieu': [
    medicine('Clotrimazol', '1%', 'Kem', 'Dùng ngoài'),
    medicine('Aciclovir', '5%', 'Kem', 'Dùng ngoài'),
    medicine('Ketoconazol', '2%', 'Kem', 'Dùng ngoài'),
    medicine('Benzoyl peroxide', '5%', 'Kem, lotion', 'Dùng ngoài'),
    medicine('Benzoyl peroxide', '10%', 'Kem, lotion', 'Dùng ngoài'),
    medicine('Permethrin', '1%', 'Lotion', 'Dùng ngoài'),
    medicine('Permethrin', '5%', 'Mỡ', 'Dùng ngoài'),
    medicine('Hydrocortison acetat', '1%', 'Kem, mỡ', 'Dùng ngoài'),
    medicine('Acid benzoic + acid salicylic', '6% + 3%', 'Kem, mỡ', 'Dùng ngoài'),
  ],
  'tai-mui-hong': [
    medicine('Xylometazolin', '0,05%', 'Dung dịch', 'Nhỏ mũi'),
    medicine('Xylometazolin', '0,1%', 'Dung dịch', 'Nhỏ mũi'),
    medicine('Budesonid', '100 mcg/lần xịt', 'Dung dịch', 'Xịt mũi'),
    medicine('Ofloxacin', '0,3%', 'Dung dịch', 'Nhỏ mắt, tai'),
    medicine('Loratadin', '10 mg', 'Viên', 'Uống'),
    medicine('Acetylcystein', '200 mg', 'Viên', 'Uống'),
    medicine('Salbutamol (sulfat)', '100 mcg/lần xịt', 'Dạng hít (khí dung)', 'Đường hô hấp'),
  ],
  'san-phu-khoa': [
    medicine('Acid folic', '1 mg', 'Viên', 'Uống'),
    medicine('Acid folic', '5 mg', 'Viên', 'Uống'),
    medicine('Sắt (sulfat hoặc oxalat)', '60 mg', 'Viên', 'Uống'),
    medicine('Sắt (sulfat) + acid folic', '60 mg + 0,25 mg', 'Viên', 'Uống'),
    medicine('Clotrimazol', '100 mg', 'Viên đặt', 'Đặt âm đạo'),
    medicine('Clotrimazol', '500 mg', 'Viên đặt', 'Đặt âm đạo'),
    medicine('Calci gluconat', '500 mg', 'Viên', 'Uống'),
  ],
  'dinh-duong': [
    medicine('Acid folic', '1 mg', 'Viên', 'Uống'),
    medicine('Acid folic', '5 mg', 'Viên', 'Uống'),
    medicine('Sắt (sulfat hoặc oxalat)', '60 mg', 'Viên', 'Uống'),
    medicine('Sắt (sulfat) + acid folic', '60 mg + 0,25 mg', 'Viên', 'Uống'),
    medicine('Kẽm sulfat', '20 mg', 'Viên', 'Uống'),
    medicine('Calci gluconat', '500 mg', 'Viên', 'Uống'),
    medicine('Calci gluconat', '1 g', 'Viên', 'Uống'),
    medicine('Vitamin A + Vitamin D', '5.000 IU + 500 IU', 'Viên', 'Uống'),
    medicine('Vitamin B2', '5 mg', 'Viên', 'Uống'),
    medicine('Vitamin B6', '25 mg', 'Viên', 'Uống'),
    medicine('Vitamin C', '50 mg', 'Viên', 'Uống'),
    medicine('Vitamin C', '100 mg', 'Viên', 'Uống'),
  ],
  'kham-tong-quat': [
    medicine('Paracetamol', '500 mg', 'Viên', 'Uống'),
    medicine('Ibuprofen', '200 mg', 'Viên', 'Uống'),
    medicine('Omeprazol', '20 mg', 'Viên', 'Uống'),
    medicine('Loratadin', '10 mg', 'Viên', 'Uống'),
    medicine('Amoxicilin', '500 mg', 'Viên', 'Uống'),
    medicine('Acetylcystein', '200 mg', 'Viên', 'Uống'),
  ],
};

const keyOf = row => `${row.specialty_id}|${row.item_type}|${row.name.trim().toLocaleLowerCase('vi')}|${String(row.strength || '').trim().toLocaleLowerCase('vi')}`;

if (!hasSupabaseConfig || !supabase) {
  console.error('Thiếu cấu hình Supabase.');
  process.exitCode = 1;
} else {
  const [{ data: specialties, error: specialtiesError }, { data: doctors, error: doctorsError }, { data: accounts, error: accountsError }, { data: existing, error: existingError }] = await Promise.all([
    supabase.from('clinic_specialties').select('id,slug').eq('clinic_owned', true).eq('is_active', true),
    supabase.from('doctors').select('id,specialty_id').eq('clinic_owned', true).eq('is_active', true),
    supabase.from('app_users').select('id,doctor_id,role').in('role', ['doctor', 'head']).eq('status', 'active').not('doctor_id', 'is', null),
    supabase.from('doctor_clinical_catalog').select('specialty_id,item_type,name,strength').eq('item_type', 'medicine'),
  ]);

  const queryErrors = [specialtiesError, doctorsError, accountsError, existingError].filter(Boolean);
  if (queryErrors.length) {
    console.error(`Không thể kiểm tra danh mục hiện tại: ${queryErrors[0].code || 'SUPABASE_ERROR'}`);
    process.exitCode = 1;
  } else {
    const specialtyBySlug = new Map((specialties || []).map(row => [row.slug, row]));
    const doctorSpecialtyById = new Map((doctors || []).map(row => [row.id, row.specialty_id]));
    const accountBySpecialty = new Map();
    for (const account of accounts || []) {
      const specialtyId = doctorSpecialtyById.get(account.doctor_id);
      if (!specialtyId) continue;
      const previous = accountBySpecialty.get(specialtyId);
      if (!previous || (account.role === 'head' && previous.role !== 'head')) accountBySpecialty.set(specialtyId, account);
    }

    const existingKeys = new Set((existing || []).map(row => keyOf({ ...row, item_type: row.item_type })));
    const rows = [];
    const skippedSpecialties = [];
    const perSpecialty = [];
    for (const [slug, medicines] of Object.entries(SPECIALTY_MEDICINES)) {
      const specialty = specialtyBySlug.get(slug);
      if (!specialty) {
        skippedSpecialties.push(`${slug}: chuyên khoa không hoạt động hoặc không tồn tại`);
        continue;
      }
      const creator = accountBySpecialty.get(specialty.id);
      if (!creator) {
        skippedSpecialties.push(`${slug}: chưa có tài khoản bác sĩ hoạt động`);
        continue;
      }
      let added = 0;
      for (const item of medicines) {
        const row = {
          item_type: 'medicine',
          scope_type: 'specialty',
          doctor_id: null,
          specialty_id: specialty.id,
          created_by: creator.id,
          is_active: true,
          ...item,
        };
        const key = keyOf(row);
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        rows.push(row);
        added += 1;
      }
      perSpecialty.push({ slug, count: added });
    }

    if (skippedSpecialties.length) {
      console.error(`Chưa ghi dữ liệu vì thiếu điều kiện: ${skippedSpecialties.join('; ')}`);
      process.exitCode = 1;
    } else if (process.argv.includes('--dry-run')) {
      console.log(`Chế độ xem trước: ${rows.length} mục thuốc mới.`);
      for (const row of perSpecialty) console.log(`${row.slug}: ${row.count}`);
    } else {
      if (rows.length) {
        const { error } = await supabase.from('doctor_clinical_catalog').insert(rows);
        if (error) {
          console.error(`Không thể thêm danh mục thuốc: ${error.code || 'SUPABASE_ERROR'}`);
          process.exitCode = 1;
        }
      }
      if (!process.exitCode) {
        console.log(`Đã thêm ${rows.length} thuốc tham khảo vào ${perSpecialty.length} chuyên khoa.`);
        for (const row of perSpecialty) console.log(`${row.slug}: ${row.count}`);
      }
    }
  }
}
