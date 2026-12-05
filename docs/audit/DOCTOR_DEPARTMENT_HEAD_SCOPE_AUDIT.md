# Audit phạm vi Bác sĩ và Trưởng khoa

Ngày: 03/12/2026. Phạm vi: source trong working tree hiện tại, cụ thể workspace React, doctor API/service, báo cáo chuyên khoa và E2E liên quan. Workspace có nhiều thay đổi chưa commit từ các lượt trước; audit này không quy các thay đổi ngoài phạm vi cho refactor hiện tại và không hoàn nguyên dữ liệu/công việc cũ.

> Tài liệu này tập trung vào scope nghiệp vụ/RBAC. Audit giao diện route-by-route và trạng thái QA sau UI refactor nằm trong [CLINICAL_WORKSPACE_UI_AUDIT.md](CLINICAL_WORKSPACE_UI_AUDIT.md), [CLINICAL_VISUAL_QA.md](../testing/CLINICAL_VISUAL_QA.md) và [CLINICAL_E2E_REPORT.md](../testing/CLINICAL_E2E_REPORT.md).

## Kết quả so với thiết kế yêu cầu

| Khu vực | Kết quả |
|---|---|
| Sidebar Bác sĩ | Năm mục: Tổng quan, Lịch làm việc, Lịch hẹn, Khám bệnh, Hồ sơ bệnh nhân. |
| Sidebar Trưởng khoa | Năm mục: Tổng quan khoa, Bác sĩ trong khoa, Lịch làm việc, Lịch hẹn của khoa, Báo cáo chuyên khoa. |
| Nghiệp vụ lịch | Đề xuất, lịch toàn khoa/cá nhân và yêu cầu nghỉ là tab con của Lịch làm việc. Quyết định tiếp tục dùng API/RPC hiện tại. |
| Khám lâm sàng | Đơn thuốc nằm trong lượt khám. Thư viện thuốc không còn menu độc lập; API đọc phục vụ tra cứu, API ghi trả 403. |
| Bàn giao độc lập | Route frontend chuẩn hóa; API `/api/doctor/department/tasks` trả 410. Không xóa các bảng hoặc bản ghi task cũ. Điều phối nghỉ/đổi lịch vẫn thực hiện tại lịch hẹn liên quan. |
| Nhân sự khoa | Endpoint riêng cung cấp danh sách bác sĩ trong chuyên khoa để xem và điều phối lịch, không cấp quyền sửa tài khoản. |
| Hồ sơ bệnh nhân | Bác sĩ thấy hồ sơ/lịch sử theo lượt check-in được phân công. Trưởng khoa chỉ nhận trường vận hành cho appointment toàn khoa; clinical query bổ sung riêng cho appointment/encounter giao cho tài khoản đó. |
| Lịch hẹn khoa | Có lọc bác sĩ; backend kiểm tra bác sĩ thuộc chuyên khoa Trưởng khoa quản lý. |
| Báo cáo khoa | Chỉ aggregate hoạt động theo phạm vi khoa. `revenue` bị loại khỏi response Trưởng khoa và khỏi màn hình/export. |
| Tài khoản và thông báo | Đưa lên Header; không tính vào 5 mục điều hướng chính. |
| Giao diện | Dùng nền sáng, xanh MidHealth, card viền nhẹ, header/sidebar desktop và nav mobile; bổ sung focus-visible, reduced-motion và breakpoint. |

## Bảo vệ dữ liệu và nghiệp vụ

- API truy vấn appointment vận hành của Trưởng khoa không chọn phone, hồ sơ bệnh nhân, clinical notes, encounters hoặc prescriptions. Với danh sách các appointment/encounter được phân công, service mới thực hiện clinical query giới hạn ID; không tải clinical relations cho cả chuyên khoa rồi chỉ ẩn ở client.
- Referral clinical detail được lọc theo `doctor_id` của tài khoản. Nếu Trưởng khoa chỉ được giao một encounter referral, final note và prescription thuộc lượt gốc không được trả về.
- Lọc `doctorId` trong lịch appointment: bác sĩ thường chỉ chọn chính mình; Trưởng khoa phải chọn bác sĩ trong cùng specialty. Mọi trường hợp ngoài phạm vi trả 403.
- Danh mục thuốc: GET để tra cứu, các phương thức ghi bị từ chối. Frontend không dùng danh mục làm nguồn quyết định liều/chỉ định.
- Bàn giao cũ: chỉ route/API ngừng phục vụ; không có thao tác xóa dữ liệu/migration trong thay đổi này.
- Report Trưởng khoa: loại doanh thu; CSV theo response aggregate, không xuất tên hoặc dữ liệu định danh bệnh nhân.
- Danh mục hiện lưu specialty/consultation fee, chưa có quan hệ dịch vụ riêng theo bác sĩ; UI hiển thị chức danh và chuyên khoa hiện có, không tự tạo phân công dịch vụ giả.

## Ánh xạ module cũ

| Chức năng/menu cũ | Hành vi mới |
|---|---|
| Tổng quan, thông báo | Tổng quan là mục chính; thông báo ở Header. |
| Lịch hẹn, khám bệnh | Lịch hẹn theo vai trò; clinical chỉ trong lượt được phân công. |
| Đơn thuốc, thư viện thuốc | Kê đơn trong encounter; thuốc chỉ tra cứu ngay trong workflow. |
| Khung giờ, đề xuất lịch, nghỉ phép | Gom vào Lịch làm việc theo tab cá nhân/toàn khoa. |
| Hội chẩn, rà soát hồ sơ | Nằm dưới công việc lâm sàng/lịch hẹn; có assignment hoặc nhiệm vụ review hợp lệ. |
| Bàn giao công việc | Bỏ menu/UI/API tác nghiệp độc lập; lưu trữ lịch sử, route cũ trả 410. |
| Dịch vụ, profile, báo cáo | Profile và thông tin công khai ở Header; báo cáo cá nhân/khoa theo vai trò. |

## Xác minh

Các kiểm tra đã được thêm/cập nhật trong `tests/e2e/role-workspaces.spec.js`, `tests/e2e/department-handoff.spec.js`, `tests/e2e/schedule-proposals.spec.js`, `tests/e2e/doctor-leave-workflow.spec.js` và `tests/e2e/doctor-leave-coordination.spec.js`: năm nav items, dashboard, scope filter, redaction của lịch không được phân công, chặn ghi danh mục thuốc, API task legacy 410 và điều hướng các tab lịch mới.

Kết quả chạy build, kiểm tra database, route và browser E2E được ghi ở `docs/testing/DOCTOR_DEPARTMENT_HEAD_E2E_REPORT.md`. Chưa tuyên bố nghiệm thu 10/10 trước khi các bước đó hoàn tất và có bằng chứng trình duyệt.

## Giới hạn còn lại

Giao diện và truy vấn đã được sửa trong source, nhưng browser visual QA cần chạy trên instance local có API và database tương thích. Test tích hợp cần tài khoản synthetic doctor/head/patient như các E2E hiện hữu. Không có thay đổi nào được triển khai lên production hoặc chạy migration trên Supabase cloud trong phạm vi này.
