# MidHealth Workspace UI specification

**Cập nhật:** 03/12/2026 (Asia/Bangkok)  
**Phạm vi:** Admin, Trưởng khoa, Bác sĩ và Lễ tân.

## Design tokens

Dùng token đã trích từ frontend MidHealth; chi tiết đầy đủ trong [MIDHEALTH_DESIGN_SYSTEM.md](MIDHEALTH_DESIGN_SYSTEM.md).

| Token | Giá trị hiện dùng | Áp dụng |
|---|---|---|
| Primary | `--blue: #176bdd` | Điều hướng đang chọn, nút chính, liên kết hành động. |
| Secondary | `--green: #16b978` | Nhấn nhẹ trong nhận diện MidHealth và trạng thái thành công. |
| Text | `--ink: #071832`; muted `#5e6b7d` | Tiêu đề/body và trợ giúp. |
| Surface/background | `#ffffff` / `#f3f6fb`–`#f4f7fb` | Card, shell và vùng nội dung workspace. |
| Border | `--line: #dce6f2` | Card, control, phân chia nội dung. |
| Font | `Inter, Segoe UI, Roboto, Helvetica, Arial, system-ui` | Dùng chung theo `--font-main`. |
| Control | 40–44 px | Input/select/button, nhãn ở trên control. |
| Radius | 6–14 px | Small control, panel và shell. |
| Spacing | Bội số 4/8 px | Grid, padding và nhịp dọc. |

Không dùng logo/brand của sản phẩm tham khảo. Admin dùng logo MidHealth; Lễ tân nay cũng dùng `BieuTuongLogo` chung thay cho chữ “MH” tự chế.

## Shell và responsive

- Desktop: sidebar khoảng 232–256 px, header 60–68 px, main padding 24–32 px; nội dung chiếm phần còn lại thay vì bị bó trong container nhỏ.
- Tablet: sidebar thu gọn và grid chuyển ít cột; các bảng có vùng cuộn riêng, không kéo tràn cả trang.
- Mobile: điều hướng chuyển thành thanh ngang cuộn được; header và page heading xếp lại; form chuyển một cột; card/table không che main.
- Breakpoint phải theo stylesheet từng workspace hiện có; không tuyên bố mọi màn đã đạt nếu chưa chụp và đo.

## Thứ bậc thông tin và hành vi

- Danh sách là màn hình mặc định; chỉ mở form khi người dùng yêu cầu thêm/sửa.
- PageHeader có một tiêu đề, mô tả ngắn và hành động cấp trang. SectionHeader phân nhóm dữ liệu/action.
- Table dùng cột cần cho quyết định; thao tác mỗi dòng gọn, chi tiết dài chuyển sang màn/Drawer.
- Form dùng nhãn phía trên, helper/error sát trường, control cùng chiều cao, nhóm theo ngữ cảnh và không mở form dài trên Dashboard.
- Ngày lưu dạng ISO; giao diện hiển thị `DD/MM/YYYY`; thời gian nghiệp vụ `HH:mm` và timezone phòng khám `Asia/Ho_Chi_Minh`.
- Trạng thái có nhãn văn bản và màu; màu không là tín hiệu duy nhất. API lỗi có ErrorState; dữ liệu rỗng hợp lệ có EmptyState. Không biến API fail thành KPI zero.
- Tab và dialog cần tên truy cập, focus-visible, keyboard path, Escape/return-focus phù hợp; đây là tiêu chuẩn thiết kế, không phải tuyên bố WCAG đã đạt.

## Điều hướng theo vai trò

| Workspace | Cấu trúc chính |
|---|---|
| Admin | `/admin`; tám mục A01–A08 trong shell quản trị. A04 có tab bác sĩ/chuyên khoa và form/detail state. |
| Trưởng khoa | `/danh-cho-bac-si`; 5 mục: tổng quan khoa, bác sĩ khoa, lịch, lịch hẹn khoa, báo cáo. |
| Bác sĩ | `/danh-cho-bac-si`; 5 mục: tổng quan, lịch, lịch hẹn, khám, hồ sơ bệnh nhân. |
| Lễ tân | `/nhan-vien`; `/lich-hen`, `/tiep-nhan`, `/benh-nhan`, `/thanh-toan` là path con. R05 mở queue số dư; settlement tiếp tục qua workflow R03 do API hiện gắn tiền và check-in. |

Doctor/Head dùng shared workspace component và CSS; nhánh role chỉ quyết định tab/dữ liệu/actions. Lễ tân dùng shell mới trong `staff_workspace.jsx` cùng token/component/logo hiện có. Chưa có một thư viện component React duy nhất cho mọi control ở cả ba nhóm; các primitive được chia sẻ theo implementation hiện tại và cần tiếp tục audit form legacy.

## Dữ liệu và trạng thái

- Dashboard chỉ dùng API/report thực; mọi metric phải ghi rõ phạm vi và định nghĩa.
- Lễ tân `/api/staff/appointments` trả tối đa 100 lịch gần đây; KPI trên R01 không đại diện tổng cơ sở.
- Report tài chính tách tiền đã thu, tiền hoàn, tiền còn thiếu và khoản dự kiến.
- R05 không cho chuyển trạng thái giao dịch online; khi payment `pending`/`refunded`, UI yêu cầu đối soát và backend từ chối cash settlement.
- Không thêm fixture, demo count hoặc profile giả cho production.

## Những điểm chưa được nghiệm thu

Chưa có screenshot mới cho 23 màn hình đã đăng nhập; chưa đo computed styles, bounding boxes và overflow trên tất cả 1920/1440/1366/1280/1024/768/390. Chưa chạy axe/WCAG 2.2 AA, keyboard matrix hoặc visual regression. Kết quả smoke route trong [FULL_WORKSPACE_VISUAL_QA.md](../testing/FULL_WORKSPACE_VISUAL_QA.md) chỉ xác minh navigation/runtime/overflow ở các viewport được liệt kê.
