# MidHealth Design System cho Workspace

**Nguồn chuẩn:** token và component trong repository, không lấy màu từ wireframe.  
**Cập nhật:** 03-12-2026

## Nhận diện và tokens

| Vai trò | Token / giá trị đang dùng |
|---|---|
| Xanh thương hiệu | `--blue: #176bdd` |
| Xanh lá thương hiệu | `--green: #16b978` |
| Chữ chính | `#071832` ở website; `#142b48` trong Admin |
| Chữ phụ | `#5e6b7d` website; `#637890` Admin |
| Nền Admin | `#f5f8fc` |
| Surface | `#ffffff` |
| Viền | `#dce6f2` |
| Nền chọn nhẹ | `#eef6ff` |
| Font | Inter, “Segoe UI”, Roboto, Helvetica, Arial, system-ui |
| Cạnh control | thường 7px; card Admin 8–10px |
| Focus | outline xanh có alpha, luôn nhìn thấy bằng bàn phím |

Semantic status dùng xanh lá cho hoàn tất/hoạt động, xanh dương cho trạng thái thông tin, vàng cho đang chờ, đỏ cho lỗi/nguy cơ, tím cho vai trò đặc biệt và xám cho trạng thái trung tính. Không dùng màu làm tín hiệu duy nhất; status luôn có nhãn.

## Kích thước và layout

- Sidebar desktop: 224px; trên màn nhỏ chuyển thành drawer, tối đa 278px và rộng theo viewport.
- Header: một hàng breadcrumb và thao tác; PageHeader đặt trong nội dung trang.
- Page title: 26px desktop, giảm cỡ theo viewport; section title 16px; body 13–14px; helper 11–12px.
- Control form: cao tối thiểu 40px trong catalog/schedule; button theo variant dùng chung.
- Khoảng cách theo nhịp 4/8/12/16/20/24/32px; form nhóm bằng grid thay vì kéo dài ngang.
- Bảng dùng header nền nhẹ, hàng có viền phân cách, vùng cuộn ngang khi số cột vượt viewport.
- Responsive breakpoints hiện thấy trong Admin: 900px, 800px và 520px. Đây là các điểm bố cục đang dùng, không phải cam kết đạt QA nếu chưa đo trên browser.

## Component chung

- `AdminPageHeader`: eyebrow, title, mô tả, action và optional title id.
- `AdminSectionHeader`: tiêu đề nhóm, mô tả, action/aside.
- `AdminStatusBadge`: nhãn trạng thái kèm tone.
- `AdminAvatar`: ảnh nếu có; nếu không thì initials.
- `AdminIcon`: SVG nội bộ dùng chung nét.
- `AdminEmptyState`: nội dung rỗng và CTA tùy chọn.
- `admin-button`: primary, secondary, danger, quiet.
- Bảng và form nghiệp vụ vẫn giữ component theo từng miền để không ép lịch, báo cáo và hồ sơ dùng cùng một cấu trúc sai ngữ cảnh.

## Quy tắc sử dụng

1. Dùng đúng logo MidHealth hiện có; không dựng lại wordmark.
2. Tên trang trong breadcrumb không thay cho heading trong nội dung; chỉ có một tiêu đề trang chính.
3. Mỗi trang có trạng thái loading, error và empty phù hợp với nguồn dữ liệu.
4. KPI chỉ xuất hiện khi có chỉ số có ý nghĩa nghiệp vụ và nguồn số liệu thực.
5. Ngày UI dùng ngữ cảnh Việt Nam; biểu mẫu bác sĩ nhập ngày sinh theo DD/MM/YYYY.
6. Status hiển thị label dễ đọc, không để lộ enum backend nếu có nhãn tương ứng.
7. Không tạo button/menu/API giả để lấp giao diện.
8. Thay đổi token toàn cục phải được kiểm tra trên Website, Bệnh nhân, Bác sĩ, Trưởng khoa và Lễ tân.

## Tình trạng áp dụng

Các PageHeader và status badge đã được hợp nhất trên Dashboard/shared Admin, appointments, catalog, schedule, accounts, reports, audit và cấu hình. Lịch hẹn, catalog, biểu đồ báo cáo và biểu mẫu cấu hình tiếp tục dùng component chuyên biệt. CSS Admin có các block lịch sử chồng lớp; cần gỡ bỏ từng nhóm sau khi có regression/browser evidence để tránh tác động role khác.

## Quy ước Doctor và Department Head Workspace

`frontend/src/components/doctor/clinical_workspace_system.css` là lớp token cấp Workspace, ánh xạ màu thương hiệu về token toàn site và bổ sung token trạng thái. File này được import sau `doctor_workspace.css` để các quy tắc mới thắng các khai báo giao diện cũ có cùng độ ưu tiên.

| Nhóm | Token Workspace | Nguồn/giá trị |
|---|---|---|
| Primary | `--mh-primary`, `--mh-primary-hover`, `--mh-primary-active`, `--mh-primary-subtle` | `--blue: #176bdd`; hover/active là cấp tương tác cục bộ |
| Secondary | `--mh-secondary` | `--green: #16b978` |
| Surface | `--mh-background`, `--mh-surface`, `--mh-surface-muted` | Nền công việc `#f4f7fb`; surface kế thừa `--surface`; surface muted `#f7f9fc` |
| Border | `--mh-border`, `--mh-border-strong` | Kế thừa `--line: #dce6f2`; viền control `#c7d4e3` |
| Text | `--mh-text`, `--mh-text-secondary`, `--mh-text-muted` | Kế thừa `--ink: #071832`, `--muted: #5e6b7d`; muted cục bộ `#788699` |
| Semantic | success, warning, error, info + background | Token trạng thái trong stylesheet Workspace; chỉ dành cho trạng thái tương ứng |
| Focus/disabled | `--mh-focus`, `--mh-disabled` | `#8dbaff`, `#eef1f4` |
| Radius | `--mh-radius-sm/md/lg` | 6/9/14px |
| Spacing | `--mh-space-1…10` | 4/8/12/16/20/24/32/40px |
| Typography | caption/helper/body/title | 12/13/14/28px; family kế thừa `--font-main` |
| Controls | `--mh-control-height` | 42px |

### Quy tắc áp dụng

- Hai vai trò dùng cùng CSS, PageHeader, FormField, DataTable, EmptyState, xác nhận và component nền tảng; nội dung/điều khiển vẫn theo role và quyền backend.
- Shell mở rộng theo viewport; sidebar desktop 248px, tablet 208px, dưới 700px chuyển thành vùng điều hướng cuộn ngang. Main padding 28px desktop, 20px tablet và 15px mobile.
- Bảng giữ cấu trúc semantic trên desktop; dưới 700px từng hàng hiển thị thành nhóm nhãn/giá trị để tránh ép bảng tràn ngang.
- Date input giữ native picker và lưu giá trị ISO; nhãn hiển thị ngày dùng `DD/MM/YYYY`. Giờ nghiệp vụ dùng `HH:mm`, helper ngày/giờ lấy `Asia/Ho_Chi_Minh`.
- Không dùng các giá trị token này làm xác nhận thương hiệu bên ngoài repository. Chưa xác nhận tương phản WCAG AA bằng công cụ đo.

