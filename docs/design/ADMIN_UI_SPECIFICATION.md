# Đặc tả giao diện Admin

## Khung chung

- Sidebar có logo, nhóm Tổng quan, Vận hành khám, Người dùng, Thống kê & kiểm soát, Cấu hình; chỉ hiện các route đang có xử lý.
- Desktop: sidebar sticky, có nút thu gọn; mobile: menu drawer có lớp nền đóng.
- Header: breadcrumb, tên màn, mô tả, lối tắt lịch chờ, làm mới, về website, đăng xuất.
- Bề mặt theo màu/font/token MidHealth; header nền trắng và nội dung trên nền xám xanh nhạt.

## Dashboard

KPI: tài khoản, bác sĩ, chuyên khoa, lịch hẹn, lượt hoàn tất, giao dịch đã thu, tổng khoản thu đã ghi nhận, lịch chờ xác nhận. Dữ liệu lấy từ API dashboard; khoảng thời gian áp dụng cho hai biểu đồ và báo cáo gần đây.

Biểu đồ đường hiển thị tổng lịch/đã hoàn tất theo ngày. Donut phân bố năm trạng thái được hỗ trợ trong schema (`pending`, `confirmed`, `completed`, `cancelled`, `no_show`). Bảng lịch mới hiển thị mã phiếu, người bệnh, bác sĩ, ngày giờ, trạng thái; timeline lấy `admin_events`.

Công việc: lịch chờ xác nhận, account `pending`, lịch `no_show`. “Tình trạng hệ thống” chỉ nêu API đã phản hồi và database đã truy vấn thành công trong lần tải hiện tại; thanh toán/email để chưa xác minh.

## Trạng thái giao diện

- Loading: thông báo tải riêng cho biểu đồ và nhật ký; KPI không giả số 0 khi request dashboard chưa tải.
- Empty: mô tả không có dữ liệu, biểu đồ không sinh mẫu.
- Error: lỗi API được hiển thị; chỉ phần dữ liệu lỗi bị thay bằng lỗi/empty.
- Responsive: bảng có vùng cuộn ngang, KPI 4 cột xuống 2 cột, panel biểu đồ/lịch xuống một cột.

## Không nằm trong menu hiện tại

Hoàn tiền/đối soát, khiếu nại/đánh giá, CMS nội dung, phân quyền chi tiết theo permission, sao lưu/khôi phục và hệ thống health check dịch vụ ngoài chưa có backend/database; cần triển khai nghiệp vụ trước khi thêm menu.
