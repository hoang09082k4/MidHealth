# 16. Báo cáo hiệu năng

Không thực hiện load/throughput/soak test trong staging. Thời lượng Playwright không phải latency/SLA của hệ thống.

Đã chạy local API handler smoke: 2.000/2.000 request trả HTTP 200 ở concurrency 50; lượt mới nhất p50 13 ms, p95 32 ms, p99 142 ms và 2.596 req/s (`artifacts/check-load-local.json`). Phép đo chạy loopback với external services tắt; không đại diện database hay production.

Thêm controlled local E2E trên Supabase/PostgreSQL disposable: 10 booking RPC đồng thời và 10 check-in API đồng thời trên slot capacity 10. Kết quả **10/10 booking, 10/10 check-in HTTP 200**, booked_count bằng capacity; database có đúng 10 payment counter, 10 queue ticket và 10 encounter. Artifact: `artifacts/e2e-booking-checkin-concurrency-20261203.json`.

Số đo ở lượt full run: booking p50 133.1 ms, p95 271.4 ms, 36.83 req/s; check-in p50 464.1 ms, p95 529.3 ms, 18.54 req/s. Đây chỉ là một batch nhỏ trên máy local, không có lấy mẫu CPU/RAM, không có profile tải hoặc so sánh nhiều mức concurrency và không phải kết quả staging/SLA. Case `E2E-PERF-001` cho performance/staging đầy đủ vẫn **NOT RUN**; subcase local concurrency được ghi riêng là PASS.

Chưa đo error rate/SLA, CPU/RAM, soak, paging trên dataset lớn hoặc profile tải nhiều mức concurrency. Chưa có staging và ngưỡng được thống nhất. Production build thành công; Vite cảnh báo chunk `vietnam_admin_units_2026` khoảng 1.27 MB sau minify, không phải phép đo runtime.

Đề xuất bước tiếp: dùng staging tách dữ liệu, thống nhất workload và ngưỡng SLA; sau đó đo latency/error rate/throughput và tải booking/check-in với dữ liệu tổng hợp. Không dùng production.
