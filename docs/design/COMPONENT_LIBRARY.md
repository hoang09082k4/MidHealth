# Component Library: Clinical Workspaces

Ngày cập nhật: 03/12/2026.

## Thành phần nền tảng

| Component | File | API/Trạng thái | Dùng ở |
|---|---|---|---|
| `WorkspacePageHeader` | `frontend/src/components/doctor/clinical_workspace_components.jsx` | `eyebrow`, `title`, `description`, `actions`, `className` | Dashboard, appointments, patients, lịch, proposal, leave, profile, report, notification, clinical pages |
| `FormField` | cùng file | `label`, `htmlFor`, `required`, `hint`, `error`, `rootRef`, `children` hoặc render child nhận `aria-describedby`/`aria-invalid` | TimeField, proposal date/capacity, schedule slot fields và hỗ trợ focus form |
| `DataTable` | cùng file | `columns` (`key/label/render`), `rows`, `getRowKey`, `emptyState`, `className` | Appointment list và proposal history |
| `EmptyState` | cùng file | `title`, `description`, `action`, `className` | Bảng/hồ sơ không có dữ liệu |
| `ConfirmDialog` | cùng file | `title`, `description`, labels/callbacks; Escape, focus trap, focus restore | Xác nhận bỏ bản nháp |
| `PatientRecordTabs` | `doctor_workspace.jsx` | Tab tổng quan/tiền sử/lịch sử/kết quả, ARIA, Arrow/Home/End | Hồ sơ bệnh nhân |
| `TimeField` | `doctor_workspace.jsx` | Native `input type=time`, HH:mm, `showPicker()` nếu hỗ trợ, icon trong control, FormField wrapper | Tạo/chỉnh sửa lịch và đề xuất |
| `AppointmentStatusChart`, `AppointmentVolumeChart`, `DepartmentScheduleMatrix`, `ReportBreakdown` | `doctor_workspace.jsx` | Component chuyên biệt nhận dữ liệu API | Dashboard/report |

## Lớp style

- `frontend/src/components/doctor/clinical_workspace_system.css` chứa token trong phạm vi `.doctor-page`, shell, page heading, control, table, modal, chart support, record tabs và responsive.
- Style system import sau `doctor_workspace.css` để chuẩn hóa các rule legacy kế tiếp. Không dùng `!important` làm chiến lược chung.
- Global token đến từ `frontend/src/styles.css`; không thay đổi brand colors ở task này.
- CSS cũ chưa được loại bỏ hết vì còn chứa workflow/các kiểu đặc thù đang được sử dụng. Tránh gỡ một block cho đến khi xác định được dependency và chạy regression role khác.

## Độ phủ hiện tại

- **Đã dùng shared primitive:** PageHeader ở trang nghiệp vụ chính; DataTable ở appointment/proposal; EmptyState ở danh sách cần; FormField ở TimeField/proposal/slot; shared clinical tokens và controls ở toàn root.
- **Semantic legacy được style chung:** đa số form lâm sàng, hồ sơ, nghỉ, hội chẩn, rà soát vẫn khai báo `<label>`/`input` trực tiếp và CSS từ selector form chuyên biệt; chưa được thay bằng `FormField` tại từng trường.
- **Component chưa có abstraction mới:** sidebar/header, status badge, calendar matrix, KPI, appointment/clinical workflow, report/chart. Các thành phần chuyên biệt hiện vẫn nằm trong `doctor_workspace.jsx`.
- **Không xác nhận dùng:** external icon library, date range component, Drawer, Tooltip. Không thêm dependency thư viện trong lượt này.

## Quy ước mở rộng

1. Giữ component presentation-only; không đưa logic quyền/phân công vào style.
2. Dùng key ổn định và nhãn ngày giờ hiển thị; không hiển thị enum backend nếu có label.
3. Input luôn có label rõ, dùng native date/time khi cần picker thật; helper/error gắn bằng `aria-describedby`.
4. Mỗi trang có loading/error/empty phù hợp API và không dùng số 0 giả để che lỗi.
5. Mọi component mới phải xuất hiện trong design spec và được kiểm tra cả role Doctor lẫn Department Head.

