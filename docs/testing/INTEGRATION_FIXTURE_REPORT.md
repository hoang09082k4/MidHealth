# Nghiệm thu dữ liệu kiểm thử tích hợp MidHealth

Lô `integration-2026-11-to-2027-01` đã được nạp vào Supabase local ngày 05/12/2026 theo giờ `Asia/Ho_Chi_Minh`. Khoảng dữ liệu từ 01/11/2026 đến 31/01/2027. Website kiểm thử chạy tại [MidHealth local](http://127.0.0.1:5178/) và dữ liệu có thể xem trong [Supabase Studio local](http://127.0.0.1:54323/).

## Đối chiếu trước và sau

| Bảng nghiệp vụ | Trước | Sau | Lô mới |
| --- | ---: | ---: | ---: |
| Tài khoản | 129 | 129 | 0 |
| Bác sĩ đang hoạt động | 14 | 14 | 0 |
| Chuyên khoa | 7 | 7 | 0 |
| Hồ sơ người khám | 113 | 133 | 20 |
| Người giám hộ | 0 | 20 | 20 |
| Khung giờ | 179 | 3.245 | 3.066 |
| Đề xuất lịch | 3 | 59 | 56 |
| Chi tiết khung đề xuất | 0 | 1.566 | 1.566 |
| Yêu cầu nghỉ phép | 1 | 19 | 18 |
| Đề nghị đổi lịch từ yêu cầu nghỉ | 0 | 4 | 4 |
| Lịch hẹn / phiếu hàng đợi | 178 mỗi bảng | 1.613 mỗi bảng | 1.435 mỗi bảng |
| Lượt khám chuyên khoa | 14 | 469 | 455 |
| Kết luận lượt khám | 5 | 433 | 428 |
| Bổ sung kết quả khám | 5 | 445 | 440 |
| Quyết định đơn thuốc | 5 | 445 | 440 |
| Dòng đơn thuốc | 0 | 98 | 98 |
| Phiên bản đơn thuốc | 0 | 428 | 428 |
| Giao dịch thanh toán | 0 | 0 | 0 |
| Thông báo trong ứng dụng | 15 | 5.055 | 5.040 |
| Nhật ký nghiệp vụ | 228 | 299 | 71 |
| Hàng đợi email | 362 | 362 | 0 |

| Tháng | Lịch hẹn mới |
| --- | ---: |
| 11/2026 | 488 |
| 12/2026 | 456 |
| 01/2027 | 491 |

Cả 14 bác sĩ đều có lịch làm việc và lịch hẹn. Có 41/42 cặp bác sĩ–tháng đạt 30–41 lịch hẹn. Cặp còn lại đã có 160 lịch hẹn trong tháng 12 trước khi nạp, nên lô mới giữ nguyên số lượng đó. Lô có lịch hẹn cho cả 112 tài khoản bệnh nhân tổng hợp, với 132 hồ sơ người khám. Trong đó, 20 hồ sơ nhi khoa gắn với người giám hộ đã có tài khoản.

| Nghiệp vụ | Trạng thái trong lô |
| --- | --- |
| Lịch hẹn | 113 chờ, 717 xác nhận, 428 hoàn tất, 135 hủy, 42 vắng mặt |
| Đề xuất | 7 nháp, 7 chờ, 21 duyệt, 7 từ chối, 7 trả sửa, 7 duyệt một phần |
| Nghỉ phép | 5 chờ, 2 duyệt, 1 từ chối, 1 yêu cầu chỉnh sửa, 9 rút |
| Đổi lịch | 1 chờ, 1 chấp nhận, 1 từ chối, 1 hủy |
| Hàng đợi | 810 chờ, 8 gọi, 12 đang phục vụ, 428 xong, 177 đóng |
| Lượt khám | 15 chờ, 5 đang khám, 435 hoàn tất từng lượt chuyên khoa |
| Thông báo | 1.550 đã đọc và 3.490 chưa đọc |

Các đề xuất thuộc 7 bác sĩ có vai trò `doctor`, mỗi người 8 đề xuất. Lịch của 7 trưởng khoa được công bố trực tiếp theo phân quyền hiện tại. Lô có 697 lịch hẹn qua RPC đặt lịch, 131 lịch tái khám gắn với hồ sơ trước và 7 lượt chuyển khoa. Bốn đề nghị đổi lịch dùng RPC nghỉ phép, đổi lịch và phản hồi của người bệnh. Nội dung khám và đơn thuốc dùng giá trị tổng hợp có nhãn QA.

## Phạm vi xác minh

- Kiểm kê từ schema, migration, API, ma trận phân quyền hiện có và thống kê PostgreSQL local. Các module hội chẩn, rà soát hồ sơ và vật tư đã được rút khỏi giao diện hiện hành và được giữ ở dạng lưu trữ trong schema.
- 17 kiểm tra SQL trả về 0 vi phạm. Bộ kiểm tra đối chiếu các khoảng ngày, tuần, tháng và toàn kỳ theo phạm vi phòng khám, chuyên khoa và bác sĩ, gồm số lịch hẹn, ca hoàn tất và doanh thu. Các kiểm tra còn lại bao gồm FK, lịch trùng, sức chứa, phạm vi người bệnh, lịch nghỉ, phê duyệt đề xuất, trình tự khám, điều phối lịch, kế toán và quyền đọc của các vai trò PostgREST.
- `npm run check:database` qua 27 kiểm tra trên PostgreSQL nhúng và build frontend thành công. Lượt Playwright đầy đủ ngày 06/12/2026 qua 25/25 ca, gồm đăng nhập, OTP, đồng thời giữ chỗ và tiếp nhận, khám và đơn thuốc, quyền giữa các vai trò, nghỉ phép, đổi lịch và duyệt đề xuất từng khung. Kết quả nằm trong `artifacts/e2e-runs/mxaoqkcp-8a0f3f/results.json`. Lượt chạy trước có ba timeout khi Docker mất kết nối. Ca chuyển màn hình bác sĩ và trưởng khoa đã được điều chỉnh thời gian chờ và chạy qua ở lượt đầy đủ.
- Phí hiệu lực là 0 đồng cho cả 14 bác sĩ, nên báo cáo doanh thu của lô là 0 đồng và bảng giao dịch giữ nguyên. Một lượt chạy riêng trên PostgreSQL nhúng với phí fixture dương đã tạo đủ năm trạng thái giao dịch và đối chiếu doanh thu, chạy lặp và rollback. Tích hợp PayPal sandbox vẫn cần một lượt nghiệm thu riêng với thông tin xác thực của môi trường sandbox.
- Tệp đính kèm và thử thách OTP được tạo khi chạy các luồng tương ứng. Ngày tạo tài khoản giữ nguyên theo dữ liệu gốc, nên báo cáo tài khoản mới trong quá khứ khác về phạm vi với báo cáo các lượt khám tổng hợp hồi cứu.

## Tài khoản đã kiểm tra trên lô

| Vai trò | Tài khoản local | Màn hình và quyền đã kiểm tra |
| --- | --- | --- |
| Khách | Không cần đăng nhập | Trang chủ và yêu cầu đăng nhập khi xem lịch hẹn |
| Quản trị | `admin@demo.midhealth.local` | 8 mục quản trị và đối chiếu báo cáo theo kỳ |
| Lễ tân | `staff@demo.midhealth.local` | 5 mục lễ tân, danh sách lịch hẹn và từ chối báo cáo quản trị |
| Trưởng khoa | `head.dalieu@midhealth.test` | 5 mục của khoa, danh sách bác sĩ cùng khoa, đối chiếu báo cáo và từ chối báo cáo khoa khác |
| Bác sĩ | `bs.giabao@midhealth.test` | 5 mục bác sĩ, hồ sơ được phân công và từ chối lịch bác sĩ khác |
| Bệnh nhân | `patient001@midhealth.test` | 5 mục bệnh nhân, lịch và hồ sơ của chính tài khoản |

Mật khẩu của bốn tài khoản quản trị, lễ tân, trưởng khoa và bác sĩ trong bảng đã được xác minh từ `artifacts/local-workflow-credentials.json` và `artifacts/local-multispecialty-credentials.json`. Quản trị đang có trong Supabase local là `admin@demo.midhealth.local`. Sau khi phục hồi Docker, 13 danh tính bác sĩ và trưởng khoa bị thiếu trong Firebase emulator được khôi phục theo UID và thông tin đăng nhập đã lưu. Cả 14 tài khoản bác sĩ và trưởng khoa có lịch hẹn trong lô và qua kiểm tra quyền API. Bảng tài khoản Supabase vẫn có 129 bản ghi.

Mật khẩu trong tệp của 112 bệnh nhân tổng hợp bị Firebase emulator từ chối. Các mật khẩu hiện có được giữ nguyên. Để trải nghiệm vai trò bệnh nhân, lệnh dưới đây mở Chromium với phiên Firebase emulator dành riêng cho hồ sơ kiểm thử được chọn. Phiên trình duyệt kết thúc khi đóng tab.

```powershell
npm.cmd run fixtures:workspaces -- --open-patient patient001@midhealth.test
```

Phiên `patient001@midhealth.test` đã mở thành công. Báo cáo `artifacts/integration-fixtures/integration-2026-11-to-2027-01-workspaces.json` ghi kết quả giao diện, API của sáu vai trò và kiểm tra riêng 14 tài khoản bác sĩ/trưởng khoa.

## Chạy lại và dọn lô

Các lệnh dưới đây dùng container Supabase local `supabase_db_MidHealth`. Để nghiệm thu giao diện, chạy `npm.cmd run demo:start` trong một terminal riêng với cổng API 4180 và cổng website 5178. Với khoảng khác, dùng khóa lô mới theo định dạng `integration-…` cùng các tham số `--from`, `--to` và `--seed`.

```powershell
npm.cmd run fixtures:integration -- dry-run
npm.cmd run fixtures:integration -- apply
npm.cmd run fixtures:integration -- verify
npm.cmd run fixtures:workspaces
npm.cmd run fixtures:integration -- rollback-dry-run
npm.cmd run fixtures:integration -- rollback
```

`apply` và `rollback` sao lưu database trước khi ghi. Khóa lô, phạm vi ngày và seed xác định một lần nạp. Chạy lại cùng cấu hình trả về lô đã tồn tại, đã xác nhận với 1.435 lịch hẹn. Diễn tập rollback trả về 0 bản ghi thuộc lô trong transaction thử và lô vẫn hiện diện sau khi hoàn tác. `rollback` dọn lô nếu chưa có tham chiếu từ ngoài lô, giữ bản ghi đánh dấu đã dọn và giữ bộ cấp số hàng đợi tăng đơn điệu. Nếu tập bệnh nhân tổng hợp còn dưới 40, dùng seed tài khoản local hiện có để bổ sung trước khi nạp.

Lịch sử trước giờ hệ thống được nạp trong transaction với kiểm tra riêng về chủ hồ sơ, khung giờ và thứ tự sự kiện. Trigger kiểm tra thời điểm đặt lịch được bật lại trước khi commit. RLS, FK và các kiểm tra còn lại hoạt động trong suốt giao dịch.

Nếu Firebase emulator khởi động từ bản lưu thiếu danh tính bác sĩ, chạy `node scripts/restore-demo-auth.mjs --clinicians` để bổ sung các danh tính đã có trong Supabase local với UID và mật khẩu gốc.

Báo cáo JSON trong `artifacts/integration-fixtures/` chứa số liệu toàn bộ bảng, phân bổ theo tháng, khoa, bác sĩ, trạng thái và kết quả kiểm tra. Kết quả lượt chạy có phí dương nằm trong `embedded-payment-check.json`. Bản sao lưu trước khi bổ sung migration kế hoạch lịch là `before-20261205-152027.dump`. Bản sao lưu ngay trước lần nạp là `integration-2026-11-to-2027-01-apply-2026-12-05T15-30-48-043Z.dump`.
