# Ma trận quyền theo role

| Nghiệp vụ | Admin | Trưởng khoa | Bác sĩ | Lễ tân | Bệnh nhân |
|---|---|---|---|---|---|
| Dashboard và lịch hẹn vận hành | Toàn cơ sở | Chuyên khoa liên kết | Lịch được phân công | Phạm vi tiếp nhận | Lịch của mình |
| Danh sách bác sĩ và lịch làm việc | Toàn cơ sở | Xem/điều phối trong khoa | Lịch cá nhân | Không | Slot công bố |
| Tạo đề xuất lịch | Theo policy Admin | Có thể theo lịch cá nhân nếu được phép | Lịch của mình | Không | Không |
| Duyệt lịch bác sĩ khác | Theo policy Admin | Cùng chuyên khoa; cấm tự duyệt | Không | Không | Không |
| Yêu cầu nghỉ và quyết định | Theo policy Admin | Xem/quyết định trong khoa; cấm tự duyệt | Tạo/rút yêu cầu của mình | Không | Không |
| Khám, chẩn đoán, chỉ định, kê đơn | Không qua quản trị | Chỉ lượt được phân công và đúng workflow | Lượt được phân công | Không | Không |
| Hồ sơ và lịch sử khám | Theo endpoint tác nghiệp có scope | Chỉ appointment/encounter được phân công | Chỉ hồ sơ/lượt được phân công | Thông tin tối thiểu để tiếp nhận | Chính mình/người phụ thuộc được phép |
| Hoàn tất lượt khám và ghi nhận không kê thuốc | Không | Trong khoa, khi đủ kết quả và điều kiện của lượt khám | Lịch hẹn do mình phụ trách, có kết quả đã hoàn tất và đủ các điều kiện của lượt khám | Không | Không |
| Báo cáo hoạt động | Toàn cơ sở theo policy | Aggregate chuyên khoa, không có tài chính | Aggregate cá nhân | Không | Không |
| CRUD danh mục thuốc/dịch vụ | Có | Không | Không; chỉ tra cứu thuốc trong lượt khám | Không | Không |
| Quản lý tài khoản/role hệ thống | Có | Không | Không | Không | Không |
| Bàn giao nhiệm vụ độc lập | Không thuộc workspace này | Module đã ngừng; lịch sử được giữ | Module đã ngừng; lịch sử được giữ | Không | Không |

Backend xác thực danh tính, vai trò, trạng thái tài khoản, chuyên khoa và phân công. API và RPC đều kiểm tra quyền. Endpoint cũ `/api/doctor/department/tasks` trả `410 Gone`. Các API hội chẩn và rà soát hồ sơ trả `404`. Migration `202612040003` giữ dữ liệu lịch sử và thu hồi quyền thực thi các RPC của hai module.

## Giới hạn

Role là tập cố định, chưa có bảng capability tùy chỉnh. Ma trận này mô tả quyền đã triển khai trong các workflow nêu trên; không thay thế pentest hoặc rà soát mọi endpoint. Các hành động Admin vẫn theo policy riêng của endpoint quản trị.
