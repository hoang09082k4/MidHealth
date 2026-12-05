# Audit phân hệ Admin MidHealth

**Ngày:** 03-12-2026  
**Phạm vi:** mã nguồn hiện có trong repository; không truy cập Supabase cloud hay dữ liệu production.

## Kiến trúc quan sát được

- Frontend dùng React 18 và Vite; `/admin` được định tuyến trong `frontend/src/App.jsx` và tải `admin_dashboard.jsx` theo lazy import.
- Backend là Node.js API trong `backend/src/server.js`; nghiệp vụ Admin nằm ở `admin_service.js`, `admin_schedule_service.js`, `clinic_catalog_service.js`, `clinic_report_service.js` và `admin_audit_service.js`.
- Firebase ID token xác thực phiên; `authorization_service.js` ánh xạ Firebase UID sang `app_users` và kiểm tra role/status. API server sử dụng Supabase service role; browser không được cấp quyền đọc trực tiếp bảng riêng.
- `supabase/schema.sql` là snapshot schema; thay đổi cho database đang dùng phải áp dụng migration riêng. Storage ảnh danh mục đi qua API quản trị.

## Tính năng Admin hiện có

| Khu vực | Hiện trạng trong mã nguồn | Nhận định |
|---|---|---|
| Dashboard | KPI database, lịch gần đây, report RPC, trạng thái lịch, audit feed | Đã nối API; biểu đồ không dùng dữ liệu mẫu |
| Tài khoản | Tạo account nhân viên/bác sĩ, đổi role trong nhóm được hỗ trợ, khóa/mở, cấp lại mật khẩu Firebase | Đổi role/status yêu cầu lý do; RPC ghi audit nguyên tử và khóa thay đổi cuối cùng quản trị viên active |
| Lịch hẹn | Tìm/lọc, chuyển trạng thái, check-in có đối soát, ghi nhận bác sĩ trễ/vắng, chuyển lịch | Đã thêm API list server-side pagination, safe detail, phone masking và RPC status/disruption có reason/audit; browser E2E chưa chạy được |
| Lịch làm việc | Quản lý slot, vắng mặt và đề xuất lịch | Dùng API Admin thật; quy tắc đặt chỗ được kiểm tra lại ở backend/database |
| Bác sĩ/chuyên khoa | Hồ sơ catalog, phí, hiển thị trang chủ, ảnh | Có API lưu dữ liệu và upload ảnh |
| Cấu hình phòng khám | Thông tin, giờ hoạt động, logo/ảnh | Lưu qua API; kiểm tra payload ở service |
| Báo cáo | Lịch theo ngày/khoa, trạng thái, số bệnh nhân, khoản thu và hoạt động chuyên môn | RPC PostgreSQL; bộ lọc kỳ/khoa/bác sĩ/nguồn; CSV |
| Nhật ký | Lọc và phân trang sự kiện đã ghi | Nguồn `admin_events`; không phải mọi bảng dữ liệu đều có audit event |

## Vấn đề và mức độ

- **Cao, đã xử lý trong nhánh mã này:** đổi role/status không yêu cầu lý do, có thể không audit; bảo vệ Admin cuối cùng cần tính đến cập nhật đồng thời. Đã chuyển cập nhật qua RPC transaction, bắt buộc lý do và khóa các Admin active theo thứ tự ổn định.
- **Cao, còn giới hạn nghiệp vụ:** repository chưa có quy trình hoàn tiền, đối soát cổng thanh toán, quản lý khiếu nại/đánh giá, CMS/banner, backup job/restore hoặc kiểm tra kết nối các dịch vụ ngoài. Không tạo menu giả cho những quy trình này.
- **Đã xử lý ở lượt refactor:** màn lịch hẹn không còn lọc trên 500 kết quả dashboard; list endpoint query/filter/sort/count/range phía server. Cần xác nhận bằng Playwright/PostgREST thật khi Docker local khả dụng.
- **Trung bình:** đếm `unpaidPayments` bao gồm mọi trạng thái khác `paid`; chỉ số không tương đương số yêu cầu hoàn tiền hay số giao dịch cần đối soát.
- **Trung bình:** `/api/health` báo cấu hình dịch vụ, không phải health check end-to-end. Dashboard chỉ xác nhận API và database qua lần tải thành công; thanh toán/email được ghi “Chưa xác minh”.
- **Thấp:** CSS Admin đã tích lũy nhiều lớp ghi đè. Bản cập nhật này đặt bộ quy tắc Admin ở cuối stylesheet để thu hẹp ảnh hưởng; chưa tách toàn bộ CSS thành module.

## Kế hoạch và tiêu chí nghiệm thu

1. Đồng bộ layout Admin với logo, font và token MidHealth; sidebar phải hoạt động trên desktop/mobile.
2. Dashboard chỉ hiển thị dữ liệu từ API; lỗi/empty/loading không được thay bằng số minh họa.
3. Thao tác nhạy cảm phải được kiểm tra backend/database, lưu lý do và audit.
4. Giữ nguyên quyền server và RLS; không chỉnh sửa dữ liệu thật trong lượt này.
5. Chạy build, kiểm tra PostgreSQL và E2E cô lập nếu Docker khả dụng; không tuyên bố production đã xác minh nếu chưa kết nối môi trường.

## File chính

`frontend/src/components/admin/admin_dashboard.jsx`, `frontend/src/styles.css`, `backend/src/admin_service.js`, `backend/src/clinic_report_service.js`, `backend/src/authorization_service.js`, `backend/src/server.js`, `supabase/schema.sql`.
