# Đối chiếu dữ liệu hành chánh (bản đầu)

Kho nghiên cứu → Đối chiếu hành chánh. Sao chép từ Excel cả hàng tiêu đề, tối đa 200 dòng, có patient_code và ngay_nhap_vien. Dùng run đã chuẩn hóa, cần quyền supervisor/admin và quyền xuất định danh được phê duyệt. Bấm đối chiếu, xem sai khác và xuất CSV riêng. Dữ liệu Excel không gửi server; ba bảng CSV của kho (patient_master, encounters, surgery_results) được đọc qua API xuất có quyền và audit, giữ trong RAM. Chỉ sử dụng trên máy được phép xử lý dữ liệu. Không commit dữ liệu bệnh nhân.

Ghép đúng mã + ngày vào, duy nhất và không có cờ cần duyệt. Nhiều ca PT/TT không tự chọn. So sánh văn bản không chứng minh tương đương lâm sàng; số ngày trước mổ tính theo ngày lịch; thời gian điều trị so theo trường EMR. Không tự điền/ghi đè. Báo cáo so với kho, không phải xác minh trực tiếp EMR. Thiếu nguồn thì dùng chức năng Tra cứu hiện có và chuẩn hóa trước khi chạy lại. Chưa hỗ trợ đọc trực tiếp XLSX, tự duyệt/sửa workbook, ánh xạ mã giới tính/nghề nghiệp/dân tộc/học vấn, xác minh kế hoạch mổ hoặc thời lượng PT. Giới hạn 32 MiB mỗi bảng và 250.000 dòng.

Không thêm API, không thay đổi DB/worker hoặc quyền. Rollback bằng revert PR và build lại frontend. Thử nghiệm dữ liệu giả trước; không dùng EMR sản xuất để test.
