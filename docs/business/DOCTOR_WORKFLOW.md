# Quy trình Bác sĩ

Ngày cập nhật: 03/12/2026.

## Phạm vi và điều hướng

Workspace Bác sĩ có đúng năm mục chính: **Tổng quan**, **Lịch làm việc**, **Lịch hẹn**, **Khám bệnh**, **Hồ sơ bệnh nhân**. Thông báo và hồ sơ tài khoản nằm trong Header. Các nghiệp vụ lịch (đề xuất, thay đổi, nghỉ phép) là tab con của Lịch làm việc; đơn thuốc, hội chẩn và yêu cầu rà soát nằm trong luồng Khám bệnh. Không có mục độc lập cho thư viện thuốc, bàn giao công việc hoặc dịch vụ.

Các URL cũ được chuẩn hóa về luồng mới. API tác vụ bàn giao cũ chỉ trả HTTP 410; bản ghi lịch sử không bị xóa. Danh mục thuốc chỉ dùng để tra cứu/chọn trong lượt khám; endpoint ghi danh mục trả HTTP 403.

## Lịch làm việc và tiếp nhận

1. Bác sĩ xem lịch cá nhân đã được công bố, chọn khoảng ngày và theo dõi trạng thái slot.
2. Bác sĩ đề xuất mở hoặc đổi khung giờ. Đề xuất ở trạng thái chờ cho tới khi Trưởng khoa quyết định; slot đang giữ chỗ không thể bị chuyển giờ hoặc giảm sức chứa trái quy tắc.
3. Bác sĩ gửi/rút/chỉnh sửa yêu cầu nghỉ theo quyền. Hệ thống kiểm tra slot, appointment và lượt chuyển bị ảnh hưởng; không tự hủy hoặc chuyển lịch.
4. Bác sĩ xem các appointment thuộc mình. Chỉ lượt đã tiếp nhận/check-in và được phân công mới mở chức năng lâm sàng.

## Khám bệnh, đơn thuốc và hồ sơ

- Ghi triệu chứng, bệnh sử, khám, chẩn đoán, chỉ định/kết quả chuyên khoa, hướng dẫn, tái khám và kết luận theo lượt khám được giao.
- Kê đơn hoặc ghi quyết định không kê thuốc ngay trong hồ sơ lượt khám; dữ liệu được lưu với revision/audit theo API hiện hành. Tra cứu thuốc là hỗ trợ nhập liệu, không thay cho quyết định của bác sĩ.
- Tiếp nhận referral theo phân công và quy tắc check-in của lượt đích. Hội chẩn gắn với encounter, có phân công người tham gia và lưu ý kiến theo đúng tài khoản bác sĩ.
- Hồ sơ bệnh nhân chỉ liệt kê hồ sơ có lượt check-in được phân công; lịch sử khám, thông tin sức khỏe và đơn thuốc chỉ trả về qua endpoint có kiểm tra assignment/owner.

## Bảo vệ dữ liệu

Backend xác minh Firebase session, role, trạng thái tài khoản, bác sĩ và assignment; route/UI không phải ranh giới bảo mật. Bộ lọc lịch không cho bác sĩ xem lịch của người khác. API lịch sử bệnh nhân giới hạn theo hồ sơ/lượt được phép. Danh mục thuốc và chuyên khoa do quản trị viên/cơ sở quản lý, không phải quyền CRUD của bác sĩ. Schema hiện chưa có bảng quan hệ dịch vụ riêng cho từng bác sĩ.

```mermaid
flowchart TD
  A[Lịch làm việc đã duyệt] --> B[Lịch hẹn được phân công]
  B --> C[Check-in và tiếp nhận]
  C --> D[Mở hồ sơ và khám]
  D --> E[Chẩn đoán và chỉ định]
  E --> F[Kê đơn hoặc ghi rõ không kê]
  F --> G[Lưu kết quả, hướng dẫn và tái khám]
  G --> H[Hoàn tất theo workflow lâm sàng]
```