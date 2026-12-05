# 13. Báo cáo kiểm thử bảo mật

## Đã thực hiện trong lượt E2E cuối

- 7 public API trả 200 JSON; 8 endpoint private từ chối guest bằng 401 và có `Cache-Control: no-store`, gồm `/api/doctor/dashboard`.
- Các cổng bệnh nhân/tiếp tân/bác sĩ/admin mở trực tiếp đều yêu cầu đăng nhập.
- Token bác sĩ bị chặn ở API admin và staff bằng 403; bác sĩ không thể duyệt đề xuất lịch hoặc tự giao task.
- Sau khi tài khoản bác sĩ bị chuyển sang disabled trong DB E2E, request mới dùng token Firebase còn hạn bị từ chối 403.
- Patient A gọi API hủy lịch của patient B nhận 404; DB xác nhận lịch vẫn thuộc B và trạng thái không đổi.
- Patient A không thấy profile B trong danh sách; PATCH profile B trả 404 và database xác nhận owner/name/phone B không đổi.
- Appointment B có clinical note và diagnosis marker tổng hợp; response lịch sử của patient A không chứa appointment, marker hay diagnosis đó.
- Bác sĩ cùng khoa nhưng ngoài phân công nhận 403 khi gọi API clinical history của appointment đã check-in.
- Phone sai tại quầy không ghi check-in/payment; browser E2E chặn request ngoài loopback.
- `npm audit --json`: 0 vulnerability dependency được báo cáo tại thời điểm kiểm tra.

## Chưa thực hiện

Chưa kiểm tra prescription ownership trên mọi API; XSS/SQL injection diện rộng; upload; PayPal signature/webhook; secrets scan độc lập; pentest hoặc checklist OWASP WSTG/ASVS đầy đủ. Auth rate limiter có E2E xác minh request thứ 13 nhận 429; không thay cho brute-force/security assessment.

## Kết luận

Không phát hiện lỗi quyền trong các nhánh đã chạy. Bằng chứng còn hẹp, không đủ kết luận hệ thống an toàn tổng thể hoặc đạt chứng nhận OWASP/ISO.
