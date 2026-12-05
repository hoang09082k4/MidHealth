# Design system Admin MidHealth

## Mục tiêu

Admin dùng cùng nhận diện xanh dương/xanh lá và kiểu bề mặt sáng của website MidHealth. Sidebar, thanh điều hướng, tiêu đề trang, thẻ số liệu, bảng, trạng thái và hộp xác nhận dùng chung một nhịp màu và khoảng cách. Trang lịch hẹn bám bố cục trong ảnh tham chiếu: tiêu đề, KPI, tabs, bộ lọc, bảng gọn, phân trang và Drawer.

## Token hiện dùng

| Token | Giá trị | Dùng cho |
|---|---|---|
| MidHealth blue | `#176bdd` | Liên kết, tab đang chọn, hành động chính |
| MidHealth green | `#16b978` | Wordmark và trạng thái thành công |
| Ink | `#142b48` | Tiêu đề và nội dung chính |
| Muted | `#637890` | Mô tả, nhãn, thông tin phụ |
| Border | `#dce6f2` | Viền thẻ, bảng, trường nhập |
| Surface | `#ffffff` | Sidebar, thẻ, Drawer, hộp thoại |
| Canvas | `#f5f8fc` | Nền vùng làm việc |

## Kiểu chữ và mật độ

- Tiêu đề trang 24–28 px; tiêu đề khu vực 16–20 px; nội dung bảng và biểu mẫu 12–14 px.
- Dùng weight 400–700 theo vai trò; trạng thái không phụ thuộc riêng vào màu.
- Bảng lịch giữ hàng khoảng 68 px, có tiêu đề cột dính khi cuộn và vùng cuộn ngang trên màn hẹp.
- Trường tìm kiếm và bộ lọc dùng chiều cao gọn để giữ bảng trong tầm nhìn; hộp thoại và biểu mẫu dùng trường cao hơn.
- Cards dùng nền trắng, viền nhẹ và bo góc 8–10 px; tránh bóng đậm.

## Component và hành vi

- `AdminLayout`: sidebar theo nhóm dữ liệu hiện có, breadcrumb, trạng thái phiên và điều hướng responsive.
- `AdminAppointments`: KPI, tabs, chips bộ lọc, trạng thái tải/lỗi/rỗng, bảng có server pagination, Drawer, timeline và hộp lý do.
- Các trang tài khoản, lịch làm việc, danh mục, cấu hình, báo cáo và audit giữ component nghiệp vụ đang hoạt động; dùng chung shell, màu, trường biểu mẫu, card và table Admin hiện có.
- Button chính, cảnh báo, trạng thái và lỗi cần nội dung mô tả; thao tác quan trọng xác nhận lý do trước khi gửi backend.
- Danh sách chỉ hiển thị điện thoại đã che; Drawer Admin có phân quyền mới hiển thị số đầy đủ.

## Responsive

- Sidebar chuyển thành drawer ở màn hình dưới 900 px.
- KPI thành hai cột trên màn nhỏ; bảng cuộn ngang bên trong card.
- Bộ lọc và thao tác chuyển thành các hàng ngắn; Drawer chiếm toàn chiều rộng trên điện thoại.
- Các điểm gãy đã khai báo trong CSS là 900, 800 và 520 px; browser QA ở các kích thước này vẫn đang chờ chạy.

## Giới hạn hiện tại

Đây là bộ token và quy ước áp dụng lên các component Admin có thật, chưa phải thư viện component đóng gói độc lập. Trang quản lý lịch hẹn đã được tái cấu trúc sâu nhất; các trang khác chưa được browser QA và chưa có component chuyên biệt cho các module không tồn tại trong backend.
