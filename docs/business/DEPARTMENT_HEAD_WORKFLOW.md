# Quy trình Trưởng khoa

Ngày cập nhật: 03/12/2026.

## Phạm vi và điều hướng

Workspace Trưởng khoa có đúng năm mục chính: **Tổng quan khoa**, **Bác sĩ trong khoa**, **Lịch làm việc**, **Lịch hẹn của khoa**, **Báo cáo chuyên khoa**. Thông báo và hồ sơ tài khoản nằm trong Header. Lịch tuần, đề xuất và nghỉ phép nằm trong Lịch làm việc; theo dõi appointment và các luồng chuyên môn có liên quan nằm trong Lịch hẹn của khoa.

Quyền được xác định từ bác sĩ/chuyên khoa liên kết tài khoản ở backend, không từ tham số do trình duyệt tự chọn. Màn hình **Khám bệnh** chỉ được mở khi tài khoản Trưởng khoa có lượt được phân công thực sự; nó dùng cùng quy tắc lâm sàng của bác sĩ.

## Quy trình quản lý khoa

1. Dashboard hiển thị số bác sĩ, người có lịch, đề xuất chờ, appointment và lượt hoàn thành; mỗi thẻ mở danh sách nguồn. Lịch tuần lấy từ slot, proposal và nghỉ phép hiện có.
2. **Bác sĩ trong khoa** là danh sách xem/điều phối lịch, không sửa tài khoản nhân sự hoặc quyền hệ thống.
3. **Lịch làm việc** hiển thị lịch của chuyên khoa, xét đề xuất mở/đổi slot và xử lý yêu cầu nghỉ. Backend/RPC kiểm tra chuyên khoa, quyền, trạng thái, ngày, overlap, sức chứa và booking; Trưởng khoa không tự duyệt đề xuất hoặc yêu cầu nghỉ của chính mình.
4. **Lịch hẹn của khoa** phục vụ giám sát ngày, bác sĩ, trạng thái tiếp nhận và tiến độ. Các hành động clinical chỉ xuất hiện cho lượt được phân công; API không cho sửa chẩn đoán/đơn thuốc/kết quả của người lập khác.
5. Hội chẩn được phân công theo chuyên khoa và encounter; Trưởng khoa điều phối, không ghi ý kiến thay bác sĩ tham gia.
6. Rà soát hồ sơ chỉ mở theo nhiệm vụ review hợp lệ; phản hồi được ghi thành timeline bổ sung, không ghi đè bệnh án gốc.
7. Báo cáo chuyên khoa dùng số liệu aggregate theo khoảng thời gian và phạm vi khoa; không trả doanh thu, tiền cọc, hoặc dữ liệu định danh người bệnh.

## Phạm vi dữ liệu

Trưởng khoa có thể xem thông tin vận hành cần cho điều phối (bệnh nhân, lịch, trạng thái, bác sĩ). API không tải dữ liệu lâm sàng cho toàn bộ khoa. Hồ sơ bệnh nhân, số điện thoại, lịch sử khám, ghi chú/chẩn đoán, đơn thuốc và chỉ định chỉ được truy vấn cho appointment/encounter được phân công. Với lượt referral được giao, quyền giới hạn vào encounter đó; ghi chú cuối và đơn thuốc của bác sĩ khác không được trả về.

Không có menu quản lý riêng cho thuốc, dịch vụ, tài khoản nhân sự, tài chính hay bàn giao nhiệm vụ. Các bản ghi lịch sử của task cũ được giữ lại nhưng API cũ ngừng phục vụ với HTTP 410; điều phối lịch hiện hành nằm trong luồng lịch/appointment.