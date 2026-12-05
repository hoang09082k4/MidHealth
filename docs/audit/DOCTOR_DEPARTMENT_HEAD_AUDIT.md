# Audit phân hệ Bác sĩ và Trưởng khoa


> **Lưu ý về phiên bản:** Đây là audit lịch sử, ghi nhận workspace trước lần tinh gọn menu. Các số liệu 16 KPI, màn hình bàn giao độc lập và kết quả E2E ở dưới không phải kết quả nghiệm thu cho source hiện tại. Audit phạm vi mới và trạng thái kiểm thử hiện tại ở [DOCTOR_DEPARTMENT_HEAD_SCOPE_AUDIT.md](DOCTOR_DEPARTMENT_HEAD_SCOPE_AUDIT.md) và [DOCTOR_DEPARTMENT_HEAD_E2E_REPORT.md](../testing/DOCTOR_DEPARTMENT_HEAD_E2E_REPORT.md).

Ngày rà soát/cập nhật: 03/12/2026. Phạm vi là working tree hiện tại; không truy cập Supabase production hoặc hồ sơ bệnh nhân thật. Repository có nhiều thay đổi chưa commit từ trước lượt làm việc này, vì vậy các thay đổi đó được giữ nguyên.

## Kiến trúc liên quan

- React 18/Vite: `frontend/src/components/doctor/doctor_workspace.jsx` và CSS riêng cho workspace.
- Node.js HTTP API: `backend/src/server.js`; nghiệp vụ bác sĩ ở `doctor_service.js`, lịch ở `admin_schedule_service.js`, báo cáo ở `clinic_report_service.js`.
- PostgreSQL qua Supabase JS, không thấy ORM. Ràng buộc luồng khám và lịch dùng RPC, trigger, constraint, RLS trong `supabase/schema.sql`.
- Firebase Authentication xác thực phiên; backend đối chiếu role/status trong `app_users` và kiểm tra quyền ở API/service. Frontend không phải ranh giới bảo mật.
- Các bài kiểm thử browser hiện có ở `tests/e2e`; báo cáo và kiểm kê nền ở `docs/testing`.

## Kết quả theo mức độ

| Mức | Phát hiện | Tình trạng và vị trí |
|---|---|---|
| P0 | Backend đã có API tạo, duyệt, trả sửa và từ chối đề xuất lịch, nhưng workspace chưa có màn hình sử dụng API đó. | Đã nối màn hình đề xuất và lịch sử vào `doctor_workspace.jsx`; việc duyệt vẫn gọi backend. |
| P0 | RPC duyệt lịch xác thực vai trò và khoa, kiểm tra ngày, bác sĩ, sức chứa và chồng lấn; chưa cấm trưởng khoa xét đề xuất trên hồ sơ bác sĩ của chính mình. | Đã thêm chặn trong RPC, ánh xạ HTTP 403 và khóa điều khiển trên giao diện. |
| P1 | Dashboard Trưởng khoa chỉ hiện một nhóm KPI nhỏ, chưa có ma trận lịch tuần hoặc biểu đồ hoạt động. | Đã bổ sung KPI dẫn tới danh sách, lịch tuần và biểu đồ dùng API báo cáo/lịch của khoa. |
| P1 | Dashboard Bác sĩ chưa có KPI theo trạng thái/công việc, biểu đồ hoạt động hoặc lịch sắp tới. | Đã thêm `/api/doctor/dashboard` scoped theo phiên, 16 KPI điều hướng, activity chart 7 ngày và 5 khung giờ đã công bố gần nhất; E2E đối chiếu counts lịch hẹn/check-in/thông báo với API nguồn. |
| P1 | Báo cáo trưởng khoa đã có số liệu nhưng chưa có biểu đồ phân bố trạng thái và lượt theo ngày. | Đã thêm biểu đồ từ `appointmentStatuses` và `byDate` của báo cáo backend. |
| P1 | Quy trình khám, kết quả chuyên khoa, đơn thuốc, tái khám và chuyển khoa đã có API, lưu trữ và kiểm soát phạm vi theo kiểm kê tính năng. | Hiện trạng ghi tại `docs/testing/02-feature-inventory.md`; các nhánh chưa kiểm thử không được xem là đã nghiệm thu. |
| P1 | Chưa có workflow xin nghỉ phép, hội chẩn hoặc rà soát hồ sơ bệnh án. | Đã thêm các luồng UI/API/database riêng. Appointment thường đã thanh toán và referral đang chờ có đề xuất cùng chuyên khoa, patient owner xác nhận trước khi xử lý nghỉ. Pending payment và reservation không có hồ sơ liên kết vẫn bị chặn. Hội chẩn lưu ý kiến theo từng bác sĩ. Rà soát hồ sơ tạo yêu cầu và timeline append-only, không ghi đè hồ sơ lâm sàng. |
| P1 | Chưa có xuất file báo cáo trong workspace. | Đã thêm export CSV UTF-8 cho báo cáo bác sĩ/trưởng khoa, chỉ lấy response có scope từ API, loại dữ liệu nhận dạng bệnh nhân và xử lý ô spreadsheet có nội dung bắt đầu bằng ký tự công thức; focused E2E kiểm tra file tải và privacy. |
| P2 | Đề xuất lịch hiện dựa trên ngày, giờ và sức chứa; schema không có phòng khám, thời lượng mỗi lượt hoặc liên kết dịch vụ cụ thể. | Giao diện chỉ dùng dữ liệu mà mô hình hiện tại lưu; không hiển thị thông tin không có trong database. |

## Kiểm tra phạm vi và bảo vệ dữ liệu

- `getDoctorScheduleProposals` lọc bác sĩ theo tài khoản; với `head`, backend giới hạn danh sách theo chuyên khoa của hồ sơ trưởng khoa.
- `review_doctor_schedule_proposal` chạy trong transaction, kiểm tra trạng thái pending, chuyên khoa, ngày tương lai, vắng mặt, sức chứa và lịch chồng lấn; lịch chỉ được tạo/cập nhật sau quyết định duyệt.
- `doctorAccess` giới hạn bác sĩ thường vào lịch của mình và trưởng khoa vào lịch cùng chuyên khoa.
- Các thao tác lịch và lâm sàng quan trọng ghi `admin_events`; đề xuất/duyệt lịch, nghỉ phép, hội chẩn và rà soát có event riêng.
- Bác sĩ chỉ gửi/rút/sửa lại yêu cầu nghỉ của chính mình; trưởng khoa chỉ xem và quyết định yêu cầu thuộc chuyên khoa của mình. Tự duyệt nghỉ bị cấm.
- Khi nghỉ ảnh hưởng appointment đã thanh toán hoặc referral đang chờ, trưởng khoa có thể đề xuất slot/bác sĩ khác cùng chuyên khoa và patient owner phản hồi. Appointment accept giữ nguyên appointment ID/payment; referral accept chỉ đổi doctor/slot và giữ parent/payment/clinical result. Decline giữ state cũ. Pending payment và booked_count không gắn appointment/referral tiếp tục bị chặn để đối soát.
- Hội chẩn chỉ tạo từ encounter mà bác sĩ yêu cầu phụ trách; trưởng khoa nhận yêu cầu đến chuyên khoa mình quản lý; người tham gia chỉ ghi ý kiến bằng hồ sơ bác sĩ của mình.
- Trưởng khoa mở review trên encounter hoàn tất trong khoa, không được tự review hồ sơ mình lập; bác sĩ phụ trách phản hồi; event timeline là append-only và không sửa note/diagnosis/prescription.
- Trưởng khoa không được sửa trực tiếp kết quả chuyên khoa do bác sĩ khác lập; thao tác cập nhật kết quả yêu cầu đúng bác sĩ phụ trách.
- E2E kiểm tra owner isolation của appointment, profile và patient clinical history; doctor ngoài phân công nhận 403 khi xem clinical history. Các API khác chưa được quét exhaustive; chưa có pentest nên không kết luận privacy/security toàn diện.

## Kế hoạch và tiêu chí nghiệm thu

- [x] Kết nối UI đề xuất, duyệt, trả sửa, từ chối và gửi lại bằng API thật.
- [x] Ngăn tự xét đề xuất ở backend database và frontend.
- [x] Hiển thị dashboard khoa và lịch tuần từ các endpoint có kiểm soát phạm vi.
- [x] Dùng biểu đồ SVG/CSS từ số liệu báo cáo thật, không seed số liệu trong giao diện.
- [x] Triển khai luồng xin nghỉ, hội chẩn và rà soát hồ sơ ở UI/API/database; kiểm tra ràng buộc trên PostgreSQL WASM.
- [x] Focused E2E sau IP isolation: bác sĩ xin nghỉ → trưởng khoa duyệt → notification/audit/DB state PASS; đề xuất/duyệt lịch cũng PASS.
- [x] Focused E2E luồng khám → hội chẩn → rà soát hồ sơ PASS sau khi sửa lỗi khởi tạo quyết định phân công và selector.
- [x] PostgreSQL WASM kiểm tra trưởng khoa duyệt sửa slot trống, từ chối cập nhật tạo giờ chồng lấn và không thay đổi slot đã có lượt đặt.
- [x] Export báo cáo CSV PASS focused E2E; kiểm tra file có bảng aggregate và không có tên patient fixture.
- [x] Doctor dashboard: endpoint tổng hợp scoped theo doctor, 16 KPI điều hướng, chart 7 ngày và lịch 30 ngày; focused E2E so sánh report/notification, doctor ID và điều hướng.
- [x] Full `npm run verify` hoàn tất trước khi thêm guest endpoint assertion: **18/18 Playwright PASS, 16/16 PostgreSQL WASM assertions PASS, production build PASS**; reporter `artifacts/e2e-results-full-p1-verified-20261203.json`.
- [x] Guest dashboard privacy check: focused 1/1 PASS; guest nhận 401 và `Cache-Control: no-store`.
- [!] Full replay sau auth check đạt 16/18; cancellation list rendering và medical-review correction transition chưa ổn định. Retry sau đó bị kẹt Docker/Supabase startup; evidence `artifacts/e2e-results-full-after-dashboard-auth-20261203.json`.
- [x] E2E bàn giao khoa qua UI/API: trưởng khoa tạo task bằng form; open → in_progress → blocked → in_progress → done → reopen; filter/search/reset, assignment scope, history, audit, assignment/status notifications và read-all PASS.
- [x] Điều phối appointment nghỉ phép: head chọn bác sĩ/slot cùng khoa; bệnh nhân xác nhận hoặc từ chối; E2E và database xác nhận giữ nguyên khoản thanh toán, mã appointment và không đổi lịch khi từ chối.
- [x] Patient owner không đọc clinical note/diagnosis của appointment thuộc tài khoản khác; test có fixture note riêng và đối chiếu response API.
- [x] Cận lâm sàng `pending` chặn kê đơn; result `result_reviewed` cho phép tiến hành; quantity ngoài giới hạn bị API từ chối.
- [x] Sửa đơn thuốc lưu revision và thu hồi giữ revision cũ/mới; không có chức năng archive riêng ngoài quyết định thu hồi `not_indicated`.
- [x] Cô lập trạng thái test account: `account-state.spec.js` khôi phục tài khoản bác sĩ trong `finally`; full suite 18/18.
- [x] Điều phối referral đang chờ bằng xác nhận bệnh nhân; E2E và PostgreSQL kiểm tra owner, duplicate, capacity revalidation, decline/accept, giữ nguyên parent/payment/clinical content và chỉ duyệt nghỉ sau khi impact được xử lý.
- [ ] Giao dịch appointment pending payment và booked_count giữ chỗ không có appointment/referral owner chưa được điều phối; performance/load staging; PayPal/provider success; pentest; owner isolation exhaustive. Fault-injection/retry chi tiết khám đã kiểm tra local, nhưng recovery đa dịch vụ chưa bao phủ. Acceptance hiện NOT READY.
- [x] Các migration `202612020003`–`202612020006` và `202612030001`–`202612030002` chưa áp dụng lên Supabase cloud; chỉ chạy trong PostgreSQL WASM và project test tách biệt.

Kết quả thực tế lần này được ghi trong `docs/IMPLEMENTATION_REPORT.md`; không dùng trạng thái build để thay cho kết quả E2E.
