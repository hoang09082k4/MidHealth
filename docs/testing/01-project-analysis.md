# 01. Phân tích dự án

## Phạm vi và nguồn khảo sát

Đọc repository MidHealth gồm frontend, backend, `supabase/schema.sql`, `supabase/seed.sql`, cấu hình Docker/CI và testing. Chốt mã được kiểm thử là working tree tại ngày 03/12/2026, không phải bản deploy cloud. Chức năng được phân tích theo code và route; chưa thay thế xác nhận nghiệp vụ của chủ sản phẩm.

## Kiến trúc quan sát được

- **Frontend:** React 18 + Vite SPA. Điều hướng và route matching chính ở `frontend/src/App.jsx`; các workspace theo module nằm trong `frontend/src/components/{doctor,staff,admin,...}`. Không thấy package ORM/client database trực tiếp ở browser.
- **Backend:** Node.js custom HTTP server tại `backend/src/server.js`, route handlers gọi service riêng (`doctor_service`, `staff_service`, `appointment_service`, `admin_service`, `paypal_service`,...). CORS/body/input/error handling và auth được thực hiện trong server/service.
- **Database:** PostgreSQL qua Supabase/PostgREST và `@supabase/supabase-js`. Không thấy ORM. Nhiều invariant được xử lý bằng PostgreSQL function/RPC, trigger, constraint và RLS.
- **Schema lifecycle:** `supabase/schema.sql` là snapshot schema hiện dùng; `supabase/seed.sql` là seed. E2E tạo database riêng và nạp hai file này; không chạy migration cũ.
- **Authentication:** Firebase Authentication tạo phiên/token; backend xác minh Firebase ID token rồi tra `app_users` và kiểm tra role/status. OTP email được hash/state quản lý trong `email_otp_challenges`; E2E nhận OTP từ Mailpit local.
- **Authorization:** Role và owner checks được thực thi trong backend/service và một số RPC/RLS. UI ẩn/hiện menu không phải ranh giới bảo mật.
- **External services:** Firebase Auth, SMTP/email, PayPal deposit/webhook; có cấu hình tích hợp phụ trợ khác trong repo. E2E tắt credential PayPal và chặn browser request ra ngoài, nên không kiểm chứng provider thật.
- **Realtime:** Không tìm thấy WebSocket, Socket.IO hoặc EventSource trong source được rà soát; các màn hình tải/làm mới qua HTTP API.
- **Deployment/CI:** Docker Compose cho local services; GitHub Actions cài dependency, Chromium và chạy `npm run verify`.
- **Testing sau yêu cầu:** 18 file suite test cũ đã xóa theo yêu cầu; suite mới dùng Playwright Test, Chromium, không retry, JSON/HTML reporter. Kiểm tra schema bổ sung dùng PGlite.

## Cấu trúc code liên quan

| Thành phần | Thư mục/file | Trách nhiệm |
|---|---|---|
| SPA và điều hướng | `frontend/src/App.jsx` | Route, session, chuyển workspace |
| Giao diện theo vai trò | `frontend/src/components/doctor`, `staff`, `admin`, `xac_thuc`, `phieu_kham`, `dat_lich_kham` | Form, danh sách, hành động người dùng |
| Backend routes | `backend/src/server.js` | HTTP endpoints, auth guard, gọi service |
| Nghiệp vụ | `backend/src/*_service.js` | Booking, clinical, staff, admin, payment, notifications |
| Database chuẩn | `supabase/schema.sql` | Tables, indexes, RPC, trigger, grants/RLS |
| Seed | `supabase/seed.sql` | Danh mục và dữ liệu khởi tạo |
| E2E | `tests/e2e/`, `scripts/run-e2e-local.mjs` | Stack test riêng, fixtures synthetic, browser assertions |
| CI | `.github/workflows/ci.yml` | Cài browser và chạy verify |

Danh sách 22 feature và route/API/entity chính nằm ở `02-feature-inventory.md`. Vai trò tìm thấy: Guest, Patient, Staff/Receptionist (`staff`), Doctor (`doctor`), Department Head (`head`), Admin (`admin`). Không thêm role giả cho tester.

## Quy trình nghiệp vụ được mã nguồn thể hiện

Khách xem danh mục → người bệnh xác minh email và tạo hồ sơ → chọn lịch → thanh toán cọc qua PayPal khi provider hoạt động → tiếp tân đối chiếu hồ sơ, thu đủ phí và check-in → bác sĩ/trưởng khoa tiếp nhận, ghi đánh giá và kết quả → có thể chuyển khoa → đơn thuốc được lưu riêng hoặc ghi nhận không kê → trưởng khoa kết luận khi các điều kiện khám và thời điểm cho phép → người bệnh xem lịch sử/follow-up.

## Sai khác và giới hạn đã thấy khi chạy

- Booking UI được chạy nhưng thiếu PayPal sandbox nên trả trạng thái không khả dụng; không thể kết luận giao dịch booking thành công.
- Luồng tiếp tân/phòng khám tiếp tục bằng ticket synthetic được tạo qua RPC PostgreSQL thật; đây là fixture cho phần sau, không phải bằng chứng full patient booking.
- E2E phát hiện route lưu chi tiết `result-details` gọi helper chưa định nghĩa và trả 503; đã sửa route và lượt regression cuối PASS.
- `npm run check:database` dùng PGlite để kiểm tra schema/business assertions; không thay thế race test PostgreSQL nhiều kết nối.
- Không đọc Supabase production hoặc dữ liệu bệnh nhân thật; không có căn cứ chứng nhận OWASP/ISO hoặc khẳng định toàn hệ thống hết lỗi.
