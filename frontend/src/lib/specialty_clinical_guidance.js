// Evidence-linked prompts for clinician review. They never create orders or diagnoses.
// International guidance is a reference; clinic-approved Vietnamese protocols take precedence.
const guidance = [
  {
    match: ['nội tổng quát'],
    default: {
      title: 'Nội tổng quát · đánh giá theo vấn đề và nguy cơ',
      assess: ['Làm rõ khởi phát, diễn tiến, mức độ, triệu chứng kèm, bệnh nền, thuốc và yếu tố nguy cơ.', 'Khám cơ quan liên quan và ghi sinh hiệu phù hợp; đối chiếu các kết quả sẵn có.'],
      consider: ['Chỉ cân nhắc xét nghiệm hoặc hình ảnh có thể trả lời câu hỏi lâm sàng và làm thay đổi xử trí; không dùng gói xét nghiệm mặc định.'],
      urgent: 'Nếu đau ngực đang diễn ra hoặc có biểu hiện nghi hội chứng vành cấp, kích hoạt luồng cấp cứu/chuyển viện; ECG và troponin thuộc đánh giá theo phác đồ cấp cứu, không được làm chậm chuyển viện.',
      sources: [{ label: 'NICE CG95 · đau ngực nghi do tim', href: 'https://www.nice.org.uk/guidance/cg95/chapter/recommendations' }],
    },
    cases: [{ terms: ['dau nguc', 'tuc nguc', 'kho tho', 'hut hoi', 'tim dap bat thuong'], title: 'Triệu chứng ngực / khó thở', assess: ['Xác định triệu chứng hiện còn hay đã hết; thời điểm, thời lượng, tính chất, lan đau, yếu tố gắng sức và triệu chứng kèm.', 'Rà bệnh tim mạch, thuốc và nguy cơ; đánh giá tình trạng huyết động, hô hấp và khám phù hợp.'], consider: ['Khi bác sĩ nghi hội chứng vành cấp: ECG sớm và chuyển theo phác đồ; troponin và các xét nghiệm khác do tuyến tiếp nhận quyết định theo bệnh cảnh. Không chỉ định troponin nếu không nghi ACS.'], urgent: 'Đau ngực đang diễn ra, khó thở rõ, ngất hoặc dấu hiệu không ổn định cần đánh giá cấp cứu ngay.', sources: [{ label: 'NICE CG95 · đau ngực nghi do tim', href: 'https://www.nice.org.uk/guidance/cg95/chapter/recommendations' }] }],
  },
  {
    match: ['nhi khoa'],
    default: {
      title: 'Nhi khoa · tuổi, người chăm sóc và tình trạng toàn thân',
      assess: ['Ghi tuổi chính xác, người cung cấp bệnh sử, cân nặng; hỏi ăn/bú, uống, tiểu tiện, tiêm chủng và diễn tiến.', 'Đánh giá tri giác, khả năng uống/bú, hô hấp, tuần hoàn, mất nước và khám theo tuổi.'],
      consider: ['Chỉ chọn xét nghiệm theo câu hỏi lâm sàng; tuổi, tình trạng toàn thân và kết quả khám quyết định có cần cận lâm sàng hay không.'],
      urgent: 'Không thể uống/bú, li bì/khó đánh thức, co giật hoặc khó thở là dấu hiệu cần ưu tiên đánh giá khẩn theo quy trình nhi khoa tại cơ sở.',
      sources: [{ label: 'WHO · IMCI, đánh giá trẻ bệnh', href: 'https://iris.who.int/bitstream/handle/10665/43926/1/9789241596879_eng.pdf' }],
    },
    cases: [{ terms: ['dau hong', 'viem hong', 'sot', 'nuot dau'], title: 'Trẻ sốt hoặc đau họng', assess: ['Ghi tuổi, ngày bệnh, khả năng uống/bú, ho/sổ mũi, sốt, phát ban và dấu hiệu toàn thân; khám họng, amidan và hạch cổ khi phù hợp.', 'Phân biệt dấu hiệu nhiễm siêu vi rõ với bệnh cảnh cần đánh giá liên cầu; khám lâm sàng đơn thuần không phân biệt chắc chắn GAS khi không có triệu chứng siêu vi rõ.'], consider: ['Test nhanh GAS/cấy họng chỉ khi bác sĩ thấy phù hợp bệnh cảnh. Nếu trẻ từ 3 tuổi trở lên có test nhanh âm tính, CDC khuyến nghị cấy xác nhận; trẻ dưới 3 tuổi hiếm viêm họng GAS điển hình và thường không xét nghiệm thường quy.'], urgent: 'Khó thở/nuốt, chảy dãi bất thường, mất nước, li bì hoặc trẻ dưới 3 tháng sốt từ 38°C cần đánh giá khẩn theo quy trình cơ sở.', sources: [{ label: 'CDC · hướng dẫn chẩn đoán viêm họng GAS', href: 'https://www.cdc.gov/group-a-strep/hcp/clinical-guidance/strep-throat.html' }, { label: 'WHO · IMCI, dấu hiệu nguy hiểm ở trẻ', href: 'https://iris.who.int/bitstream/handle/10665/42939/9241546441.pdf' }] }],
  },
  {
    match: ['sản phụ khoa'],
    default: {
      title: 'Sản phụ khoa · xác định nhánh khám và tuổi thai khi liên quan',
      assess: ['Trao đổi riêng tư về mục tiêu khám; hỏi kinh nguyệt, tiền sử thai/sinh, thuốc, bệnh nền và khả năng mang thai khi phù hợp.', 'Giải thích và xin đồng thuận trước khám/thủ thuật nhạy cảm; lựa chọn xét nghiệm sàng lọc cần được trao đổi với người bệnh.'],
      consider: ['Ở khám thai, xét nghiệm phụ thuộc tuổi thai, nguy cơ, hướng dẫn đang áp dụng và lựa chọn của người bệnh; không tự đặt cùng một gói cho mọi người.'],
      urgent: 'Đau bụng/chậu dữ dội, choáng/ngất hoặc ra máu nhiều khi có thể mang thai cần chuyển đánh giá khẩn; không chờ hoàn tất biểu mẫu.',
      sources: [{ label: 'ACOG · xét nghiệm thường quy trong thai kỳ', href: 'https://www.acog.org/womens-health/faqs/routine-tests-during-pregnancy' }, { label: 'ACOG · thai ngoài tử cung', href: 'https://www.acog.org/womens-health/faqs/ectopic-pregnancy' }],
    },
    cases: [{ terms: ['ra mau', 'cham kinh', 'dau bung duoi', 'dau vung chau', 'co thai', 'mang thai'], title: 'Đau bụng/chậu, ra máu hoặc có thể mang thai', assess: ['Làm rõ ngày kinh cuối, khả năng mang thai, vị trí/mức độ đau, lượng máu, choáng/ngất và tiền sử sản phụ khoa.', 'Bác sĩ đánh giá ổn định người bệnh và quyết định khám bụng/phụ khoa với giải thích, đồng thuận và riêng tư phù hợp.'], consider: ['Khi có khả năng mang thai và kết quả ảnh hưởng xử trí, bác sĩ có thể cân nhắc thử thai/hCG; siêu âm và xét nghiệm tiếp theo dựa trên khám, độ ổn định và phác đồ tại cơ sở. Một kết quả đơn lẻ có thể chưa đủ để xác định vị trí thai.'], urgent: 'Đau dữ dội, đau vai, yếu/choáng/ngất hoặc chảy máu nhiều có thể là cấp cứu; chuyển ngay theo quy trình sản phụ khoa/cấp cứu.', sources: [{ label: 'ACOG · thai ngoài tử cung', href: 'https://www.acog.org/womens-health/faqs/ectopic-pregnancy' }, { label: 'ACOG · xét nghiệm trong thai kỳ', href: 'https://www.acog.org/womens-health/faqs/routine-tests-during-pregnancy' }] }],
  },
  {
    match: ['da liễu'],
    default: {
      title: 'Da liễu · mô tả tổn thương trước khi chọn thăm dò',
      assess: ['Ghi thời điểm xuất hiện, diễn tiến, vị trí/phân bố, hình thái, kích thước, ngứa/đau, thuốc và tiếp xúc liên quan.', 'Khám trực tiếp vùng da phù hợp; ảnh chỉ khi có đồng thuận và theo quy trình bảo mật.'],
      consider: ['Soi/cạo bệnh phẩm, test áp da hoặc sinh thiết chỉ khi giúp phân biệt nguyên nhân hoặc kết quả làm thay đổi xử trí. Không xét nghiệm máu đại trà cho mọi ban da.'],
      urgent: 'Phù mặt/lưỡi/họng kèm khó thở, phát ban lan nhanh kèm dấu hiệu toàn thân, hoặc tổn thương nghiêm trọng cần đánh giá khẩn.',
      sources: [{ label: 'AAD · khi sinh thiết tổn thương da', href: 'https://www.aad.org/public/diseases/skin-cancer' }],
    },
    cases: [{ terms: ['noi ban', 'phat ban', 'man ngua', 'noi mun', 'not ruoi', 'vet loet', 'ton thuong da'], title: 'Ban da, ngứa hoặc tổn thương mới/thay đổi', assess: ['Ghi hình thái và phân bố, thời gian thay đổi, triệu chứng toàn thân, thuốc mới, dị nguyên/tiếp xúc và tiền sử da.', 'Với nốt/sang thương sắc tố, ghi thay đổi kích thước, hình dạng, màu, chảy máu và khám trực tiếp.'], consider: ['Soi/cạo/cấy bệnh phẩm khi nghi nhiễm trùng cụ thể; sinh thiết khi bác sĩ thấy dấu hiệu đáng ngờ hoặc chẩn đoán chưa rõ và mô bệnh học có thể đổi xử trí. Không phải mọi nốt ruồi hay ban đều cần sinh thiết.'], urgent: 'Phù trong miệng/họng hoặc khó thở cùng nổi mề đay cần cấp cứu. Tổn thương thay đổi nhanh/chảy máu cần được bác sĩ đánh giá sớm.', sources: [{ label: 'AAD · chẩn đoán ung thư da và chỉ định sinh thiết', href: 'https://www.aad.org/public/diseases/skin-cancer' }] }],
  },
  {
    match: ['tai - mũi - họng', 'tai mũi họng'],
    default: {
      title: 'Tai–Mũi–Họng · khám theo vùng và chức năng bị ảnh hưởng',
      assess: ['Ghi bên tai, nghe, mũi/xoang, họng, nuốt, giọng nói, thời gian bệnh và điều trị trước.', 'Khám tai, mũi, miệng-họng, cổ theo triệu chứng; nội soi/thăm dò chỉ khi có chỉ định, thiết bị, năng lực và đồng thuận.'],
      consider: ['Đo thính lực khi có than phiền nghe kém; nhĩ lượng nếu cần đánh giá tai giữa. Cận lâm sàng khác dựa trên phát hiện và câu hỏi lâm sàng.'],
      urgent: 'Khó thở/nuốt nặng hoặc giảm thính lực đột ngột cần ưu tiên đánh giá khẩn theo quy trình cơ sở.',
      sources: [{ label: 'NICE NG98 · đánh giá giảm thính lực người lớn', href: 'https://www.nice.org.uk/guidance/ng98/chapter/recommendations' }],
    },
    cases: [{ terms: ['dau hong', 'rat hong', 'viem hong', 'nuot dau', 'khan tieng'], title: 'Đau họng hoặc nuốt đau', assess: ['Hỏi thời gian/diễn tiến, sốt, ho, sổ mũi, khàn tiếng, khó nuốt/khó thở, khả năng uống và tiếp xúc bệnh.', 'Khám đường thở, miệng-họng/amidan, hạch cổ và tình trạng toàn thân; tìm dấu hiệu biến chứng.'], consider: ['Nếu có triệu chứng siêu vi rõ, CDC nêu không cần test GAS thường quy. Nếu không có dấu hiệu siêu vi rõ, khám đơn thuần không phân biệt chắc chắn GAS; bác sĩ có thể cân nhắc test nhanh hoặc cấy. Trẻ từ 3 tuổi trở lên: cấy xác nhận khi test nhanh âm tính; người lớn thường không cần cấy sau test nhanh âm tính.'], urgent: 'Khó thở, không nuốt được, chảy dãi, mất nước hoặc diễn tiến nặng nhanh cần đánh giá cấp cứu; không chờ test thường quy.', sources: [{ label: 'CDC · hướng dẫn lâm sàng GAS', href: 'https://www.cdc.gov/group-a-strep/hcp/clinical-guidance/strep-throat.html' }, { label: 'NICE NG84 · đau họng cấp', href: 'https://www.nice.org.uk/guidance/ng84/chapter/Recommendations' }] }, { terms: ['nghe kem', 'giam thinh luc', 'diec tai', 'mat thinh luc'], title: 'Nghe kém hoặc giảm thính lực', assess: ['Xác định khởi phát đột ngột hay từ từ, một hay hai bên, đau/chảy dịch/tinnitus/chóng mặt và thuốc liên quan.', 'Soi tai, loại trừ nguyên nhân tai ngoài/tai giữa có thể xác định; đánh giá thần kinh khi bệnh cảnh yêu cầu.'], consider: ['NICE khuyến nghị đánh giá thính học gồm hỏi bệnh, soi tai và đo thính lực; nhĩ lượng khi có chỉ định. Giảm thính lực đột ngột cần phân luồng khẩn, không chờ lịch thăm dò thường quy.'], urgent: 'Giảm thính lực đột ngột trong vài ngày gần đây, nhất là một bên, cần chuyển đánh giá ENT/cấp cứu khẩn theo quy trình địa phương.', sources: [{ label: 'NICE NG98 · đánh giá giảm thính lực người lớn', href: 'https://www.nice.org.uk/guidance/ng98/chapter/recommendations' }] }],
  },
  {
    match: ['dinh dưỡng'],
    default: {
      title: 'Dinh dưỡng · đo lường và sàng lọc nguy cơ trước khi tư vấn',
      assess: ['Ghi cân nặng hiện tại và trước đây, chiều cao/chiều dài, thời gian thay đổi, khẩu phần/ăn uống, nuốt, bệnh nền và thuốc.', 'Dùng công cụ sàng lọc đã được cơ sở phê duyệt; điều chỉnh theo tuổi và bệnh cảnh.'],
      consider: ['Xét nghiệm chỉ khi nghi thiếu hụt/bệnh lý cụ thể, theo dõi điều trị hoặc có thể làm đổi kế hoạch; phối hợp bác sĩ điều trị khi cần.'],
      urgent: 'Không ăn/uống được, dấu mất nước, nuốt nghẹn tiến triển hoặc sụt cân nhanh kèm suy kiệt cần đánh giá y khoa khẩn.',
      sources: [{ label: 'NICE CG32 · hỗ trợ dinh dưỡng người lớn', href: 'https://www.nice.org.uk/guidance/cg32/chapter/Recommendations' }],
    },
    cases: [{ terms: ['sut can', 'giam can', 'an khong ngon', 'chan an', 'kho nuot', 'suy dinh duong'], title: 'Sụt cân, ăn kém hoặc khó nuốt', assess: ['Định lượng mức sụt cân và khoảng thời gian; hỏi lượng ăn/uống, khó nhai/nuốt, tiêu hóa, bệnh nền và thuốc.', 'Đo cân nặng/chiều cao khi phù hợp, xem xu hướng và đánh giá nguy cơ bằng công cụ được cơ sở phê duyệt.'], consider: ['NICE đề nghị sàng lọc dựa trên BMI, phần trăm sụt cân không chủ ý và thời gian giảm ăn. Xét nghiệm điện giải/dinh dưỡng chỉ theo đánh giá bác sĩ và nguy cơ; không dùng panel xét nghiệm tự động.'], urgent: 'Khó nuốt tăng dần, không giữ được thức ăn/nước, mất nước hoặc suy kiệt cần chuyển bác sĩ đánh giá nguyên nhân và độ khẩn.', sources: [{ label: 'NICE CG32 · sàng lọc suy dinh dưỡng', href: 'https://www.nice.org.uk/guidance/cg32/chapter/Recommendations' }] }],
  },
  {
    match: ['khám tổng quát'],
    default: {
      title: 'Khám tổng quát · theo gói đã công bố và nguy cơ cá nhân',
      assess: ['Xác nhận gói bao gồm gì; hỏi mục tiêu, triệu chứng, bệnh sử, thuốc, dị ứng, lần sàng lọc trước và yếu tố nguy cơ.', 'Khám có trọng điểm; giải thích rõ phần nào là sàng lọc và phần nào cần khám chuyên khoa để chẩn đoán.'],
      consider: ['Không tự động chỉ định cùng một panel xét nghiệm, dấu ấn ung thư hoặc chụp toàn thân cho mọi người. Chọn sàng lọc theo tuổi, nguy cơ, triệu chứng, lợi ích/tác hại và hướng dẫn được cơ sở duyệt.'],
      urgent: 'Nếu khai thác thấy triệu chứng cấp tính nặng, chuyển sang luồng khám bệnh phù hợp; không tiếp tục như gói sàng lọc thường quy.',
      sources: [{ label: 'WHO · Primary Care Checklist', href: 'https://www.who.int/publications/m/item/primary-care-checklist' }, { label: 'WHO · sàng lọc cần cân nhắc lợi ích và tác hại', href: 'https://www.who.int/europe/publications/i/item/WHO-EURO-2020-1746-41495-56588' }],
    },
  },
];

const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLocaleLowerCase('vi');

export function getSpecialtyClinicalGuidance(specialtyName = '', symptomText = '') {
  const specialty = normalize(specialtyName);
  const config = specialty
    ? guidance.find(item => item.match.some(name => specialty.includes(normalize(name))))
    : null;
  if (!config) {
    return {
      title: 'Đánh giá ban đầu · cần xác nhận chuyên khoa',
      assess: ['Làm rõ lý do khám, diễn tiến, bệnh sử, thuốc, dị ứng và dấu hiệu sinh tồn phù hợp.', 'Khám trực tiếp theo chuyên khoa được phân công; ghi nhận kết quả và kế hoạch theo quy trình cơ sở.'],
      consider: ['Chỉ cân nhắc xét nghiệm hoặc thăm dò sau khi bác sĩ xác định câu hỏi lâm sàng và lợi ích cho xử trí.'],
      urgent: 'Nếu có dấu hiệu cấp cứu hoặc tình trạng không ổn định, ưu tiên quy trình cấp cứu/chuyển viện của cơ sở.',
      sources: [{ label: 'WHO · Primary Care Checklist', href: 'https://www.who.int/publications/m/item/primary-care-checklist' }],
      matched: false,
      disclaimer: 'Chưa nhận diện được chuyên khoa; đây là nhắc việc chung, không thay thế phác đồ Bộ Y tế hoặc SOP đã được cơ sở phê duyệt.',
    };
  }
  const symptoms = normalize(symptomText);
  const matched = config.cases?.find(item => item.terms.some(term => symptoms.includes(normalize(term))));
  return {
    ...(matched || config.default),
    matched: Boolean(matched),
    disclaimer: 'Gợi ý tham khảo cho bác sĩ; không phải chẩn đoán, chỉ định xét nghiệm hay y lệnh tự động. Bác sĩ quyết định theo khám trực tiếp, phác đồ Bộ Y tế và SOP đã được cơ sở phê duyệt.',
  };
}
