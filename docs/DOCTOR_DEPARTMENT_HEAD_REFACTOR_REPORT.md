# Báo cáo refactor Bác sĩ và Trưởng khoa

Ngày: 03/12/2026.

## Đã hoàn thành trong source

- Đưa điều hướng của mỗi role về đúng năm mục chính, theo wireframe MidHealth sáng, xanh dương/xanh lá; thông báo và tài khoản nằm ở Header.
- Gom proposal/leave vào Lịch làm việc; đưa hội chẩn/rà soát và đơn thuốc vào luồng khám có liên kết lượt; thêm danh sách Bác sĩ trong khoa và lọc lịch hẹn theo bác sĩ.
- Đưa hồ sơ bệnh nhân bác sĩ về các lượt check-in được phân công; đổi head appointment query thành trường vận hành và chỉ truy vấn hồ sơ lâm sàng của assignment có thật.
- Giữ API lịch, đề xuất, nghỉ, clinical và dữ liệu lịch sử. Chặn CRUD danh mục thuốc từ role bác sĩ/trưởng khoa và ngừng API bàn giao độc lập bằng 410, không xóa task cũ.
- Loại metric tài chính khỏi dashboard/report/export Trưởng khoa.
- Cập nhật E2E selectors và thêm regression assertions cho navigation, role scope, task route legacy và report privacy.
- Cập nhật workflow/RBAC docs; audit chi tiết ở [DOCTOR_DEPARTMENT_HEAD_SCOPE_AUDIT.md](audit/DOCTOR_DEPARTMENT_HEAD_SCOPE_AUDIT.md).

## Kết quả xác minh

Trạng thái kiểm tra được cập nhật sau khi chạy lệnh ở `docs/testing/DOCTOR_DEPARTMENT_HEAD_E2E_REPORT.md`. Build thành công không thay thế E2E/API/database validation. Visual QA được ghi riêng, không ghi PASS nếu chưa có ảnh chụp thực tế.

Không có deploy, production migration hoặc xóa dữ liệu trong thay đổi này. E2E có thể cần Docker/Supabase local và tài khoản test; mọi giới hạn môi trường phải được nêu trong báo cáo kiểm thử.