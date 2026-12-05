# Dữ liệu tích hợp trên midhealth.clinic

Lô `integration-hosted-2026-11-to-2027-01` đã được ghi vào Supabase **MidHealthDB** (`rjlllkjcnjipzcvdsqpr`) ngày 06/12/2026 theo giờ Việt Nam. Đây là cơ sở dữ liệu của bản Docker đang phục vụ tại [midhealth.clinic](http://midhealth.clinic/). Phạm vi lịch hẹn từ 01/11/2026 đến 31/01/2027.

## Dữ liệu đã nạp

| Hạng mục | Kết quả |
| --- | ---: |
| Tài khoản trước và sau | 36 |
| Bệnh nhân hiện có được sử dụng | 20 |
| Bác sĩ và trưởng khoa có lịch hẹn | 11 |
| Chuyên khoa | 7 |
| Lịch hẹn tháng 11/2026 | 304 |
| Lịch hẹn tháng 12/2026 | 308 |
| Lịch hẹn tháng 01/2027 | 316 |
| Lịch hẹn của lô | 928 |
| Lịch hẹn hoàn tất có ghi khám | 277 |
| Lịch tái khám có liên kết | 135 |
| Lượt chuyển chuyên khoa | 6 |
| Đề xuất lịch | 12 |
| Yêu cầu nghỉ phép | 17 |
| Đề nghị đổi lịch | 4 |
| Bản ghi thanh toán mô phỏng | 1.229 |
| Thông báo trong ứng dụng | 3.160 |

Lô dùng 928 khung giờ đã có và công bố thêm 6 khung qua quy trình duyệt. Khoản phí hiệu lực lấy từ cấu hình đang dùng là 180.000 đồng. Năm trạng thái thanh toán được lưu dưới dạng fixture và không phát sinh giao dịch với cổng thanh toán. Hàng đợi gửi email của lô có 0 bản ghi sau khi commit.

Tất cả lịch hẹn mới liên kết tới 20 tài khoản bệnh nhân đã được xác nhận. Mười hồ sơ người thân dùng cho Nhi khoa nằm trong các tài khoản đó. Vai trò, UID, mật khẩu và dữ liệu hồ sơ hiện có được giữ nguyên. Dấu nguồn nằm trong metadata để lọc báo cáo và dọn lô. Các nội dung mới đã kiểm tra trên lịch hẹn, kết quả khám và thông báo không chứa chữ “demo”.

Chỉ khoa Nội tổng quát có trưởng khoa đang hoạt động. Hai bác sĩ thuộc khoa này có đủ sáu trạng thái đề xuất lịch. Các khoa còn lại dùng lịch phòng khám đã công bố và giữ nguyên cơ cấu tài khoản.

## Xác minh và rollback

19 kiểm tra SQL trả về 0 vi phạm sau khi commit, gồm phạm vi bệnh nhân, lịch trùng, sức chứa, trình tự khám, nghỉ phép, thanh toán, quyền đọc và đối chiếu báo cáo. Chạy lại cùng khóa lô xác nhận 928 lịch hẹn. Diễn tập rollback dọn toàn bộ bản ghi của lô trong giao dịch thử, trả lại sức chứa đã dùng trên các khung giờ cũ và hoàn tác để giữ lô đang hoạt động.

Trình duyệt đã mở sáu trang tại `midhealth.clinic`. API danh mục trả 11 bác sĩ và 7 khoa. Hai tài khoản bệnh nhân lấy được lần lượt 63 và 28 lịch hẹn thuộc chính mình, đồng thời bị từ chối ở API quản trị. Kết quả nằm trong `artifacts/integration-fixtures/integration-hosted-2026-11-to-2027-01-website.json`. Phần giao dịch PayPal với nhà cung cấp vẫn cần kiểm thử sandbox riêng.

Bản sao lưu trước khi ghi nằm tại `artifacts/connected-database/public-backup-2026-12-05T17-48-31-232Z.json`. Báo cáo chi tiết theo bảng, tháng, khoa, bác sĩ và trạng thái nằm trong `artifacts/integration-fixtures/`.

```powershell
npm.cmd run fixtures:integration -- verify --hosted
node scripts/verify-hosted-fixtures.mjs
npm.cmd run fixtures:integration -- rollback-dry-run --hosted
npm.cmd run fixtures:integration -- rollback --hosted
```
