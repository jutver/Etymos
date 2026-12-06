// Storage management screen & dialogs (014-admin-storage).
export const storage: Record<string, string> = {
  Storage: "Lưu trữ",
  "Inspect uploaded files across all platform buckets and reclaim unused space. Document contents remain private.":
    "Xem tất cả tệp đã tải lên trên hệ thống và giải phóng dung lượng. Nội dung tài liệu người dùng luôn được bảo mật.",
  "Only admins signed in with an authenticator code can access storage management.":
    "Chỉ quản trị viên đăng nhập bằng mã xác thực mới có thể truy cập quản lý lưu trữ.",
  "Storage management database migration has not been applied yet.":
    "Bản migration cơ sở dữ liệu cho quản lý lưu trữ chưa được áp dụng.",
  "Total storage": "Tổng dung lượng",
  "Total files": "Tổng số tệp",
  "{{count}} uploaded file": "{{count}} tệp đã tải lên",
  "{{count}} uploaded files": "{{count}} tệp đã tải lên",
  "Across 5 storage buckets": "Trên 5 nhóm lưu trữ",
  "Orphaned files": "Tệp mồ côi",
  "{{count}} file without a parent record": "{{count}} tệp không có bản ghi gốc",
  "{{count}} files without a parent record": "{{count}} tệp không có bản ghi gốc",
  "Reclaimable files": "Tệp có thể dọn dẹp",
  "{{count}} trashed, closed, or inactive file": "{{count}} tệp đã xóa tạm, đã đóng hoặc ngừng hoạt động",
  "{{count}} trashed, closed, or inactive files": "{{count}} tệp đã xóa tạm, đã đóng hoặc ngừng hoạt động",
  "Storage by category": "Dung lượng theo danh mục",
  "Verification images": "Ảnh xác minh",
  "Support files": "Tệp hỗ trợ",
  "Feedback uploads": "Tệp góp ý",
  "Announcement images": "Ảnh thông báo",
  "{{count}} file": "{{count}} tệp",
  "{{count}} files": "{{count}} tệp",
  "Uploaded files": "Danh sách tệp đã tải lên",
  "No uploaded files in storage yet.": "Chưa có tệp nào được tải lên trong bộ nhớ.",
  Format: "Định dạng",
  Size: "Dung lượng",
  Owner: "Chủ sở hữu",
  "Linked record": "Bản ghi liên kết",
  "Raw email": "Email gốc",
  Attachment: "Tệp đính kèm",
  "Temp upload": "Tệp tải tạm",
  Guest: "Khách",
  "Deleted user": "Người dùng đã xóa",
  "Unknown owner": "Không rõ chủ sở hữu",
  Retry: "Thử lại",
  Orphaned: "Mồ côi",
  Submitted: "Đã gửi",
  Inactive: "Ngừng hoạt động",
  "Document contents are private and cannot be viewed.":
    "Nội dung tài liệu là riêng tư và không thể xem.",
  "Private — content hidden": "Riêng tư — ẩn nội dung",
  "Couldn't open file": "Không thể mở tệp",
  "Open in new tab": "Mở trong tab mới",
  "Loading preview…": "Đang tải bản xem trước…",
  "Couldn't load preview": "Không thể tải bản xem trước",
  "Inline preview is not available for this file format.":
    "Không hỗ trợ xem trước trực tiếp cho định dạng tệp này.",
  Preview: "Xem trước",
  Open: "Mở",
  "Delete file": "Xóa tệp",
  "Delete selected": "Xóa mục đã chọn",
  "{{count}} selected ({{size}})": "Đã chọn {{count}} ({{size}})",
  "Delete stored file?": "Xóa tệp lưu trữ này?",
  "Delete {{count}} stored file?": "Xóa {{count}} tệp lưu trữ?",
  "Delete {{count}} stored files?": "Xóa {{count}} tệp lưu trữ?",
  "Files to delete": "Số tệp sẽ xóa",
  "Space to reclaim": "Dung lượng giải phóng",
  "+{{count}} more files": "+{{count}} tệp nữa",
  "Only the stored binary files will be removed:":
    "Chỉ xóa tệp nhị phân trong bộ nhớ:",
  "Document reports, scores, passages, and history remain accessible with a missing-file notice.":
    "Báo cáo tài liệu, điểm số, đoạn văn và lịch sử vẫn giữ nguyên kèm thông báo tệp gốc đã xóa.",
  "Verification requests, review history, and student verified status stay intact with a file-deleted marker.":
    "Yêu cầu xác minh, lịch sử duyệt và trạng thái sinh viên đã xác minh vẫn giữ nguyên kèm dấu hiệu tệp đã xóa.",
  "Support tickets and conversation threads stay intact with a removed-file indicator.":
    "Yêu cầu hỗ trợ và luồng trao đổi vẫn giữ nguyên kèm dấu hiệu tệp đã xóa.",
  "Feedback submissions stay intact and immutable with a removed-file indicator.":
    "Phản hồi đã gửi vẫn được giữ nguyên vẹn kèm dấu hiệu tệp đã xóa.",
  "Announcement records stay intact; any active image-only pop-up will be automatically deactivated.":
    "Bản ghi thông báo vẫn giữ nguyên; pop-up chỉ có ảnh đang hoạt động sẽ tự động tắt.",
  "Orphaned files with no parent record will simply be removed.":
    "Các tệp mồ côi không có bản ghi gốc sẽ được xóa trực tiếp.",
  "Permanent file deletion cannot be undone. This action is recorded in Admin actions.":
    "Hành động xóa tệp vĩnh viễn không thể hoàn tác và sẽ được ghi lại trong Thao tác quản trị.",
  "Deleted {{deleted}} of {{total}} files ({{failed}} failed)":
    "Đã xóa {{deleted}}/{{total}} tệp ({{failed}} lỗi)",
  "Reclaimed {{size}}. Failed files remain selected so you can retry.":
    "Đã giải phóng {{size}}. Các tệp lỗi vẫn được chọn để bạn thử lại.",
  "{{count}} file was already removed": "{{count}} tệp đã bị xóa trước đó",
  "{{count}} files were already removed": "{{count}} tệp đã bị xóa trước đó",
  "Storage totals and linked records have been synced.":
    "Tổng dung lượng và bản ghi liên kết đã được đồng bộ.",
  "Deleted {{count}} file ({{size}} reclaimed)":
    "Đã xóa {{count}} tệp (giải phóng {{size}})",
  "Deleted {{count}} files ({{size}} reclaimed)":
    "Đã xóa {{count}} tệp (giải phóng {{size}})",
  "{{count}} other file was already missing.": "{{count}} tệp khác đã không còn tồn tại.",
  "{{count}} other files were already missing.": "{{count}} tệp khác đã không còn tồn tại.",
  "All categories": "Tất cả danh mục",
  "All statuses": "Tất cả trạng thái",
  Reclaimable: "Có thể dọn dẹp",
  "Oldest first": "Cũ nhất trước",
  "Largest first": "Lớn nhất trước",
  "Smallest first": "Nhỏ nhất trước",
  "Top storage consumers": "Người dùng chiếm nhiều dung lượng nhất",
  "Click an owner to filter their files": "Nhấn vào chủ sở hữu để lọc tệp của họ",
  "Search file name, owner email, or #ticket…": "Tìm tên tệp, email chủ sở hữu hoặc #mã yêu cầu…",
  "Search storage files": "Tìm kiếm tệp lưu trữ",
  "Clear search": "Xóa tìm kiếm",
  "Filter by status": "Lọc theo trạng thái",
  "Sort storage files": "Sắp xếp tệp lưu trữ",
  "Clear owner filter": "Bỏ lọc chủ sở hữu",
  "Reset filters": "Đặt lại bộ lọc",
  "No files match your current search or filters.":
    "Không có tệp nào khớp với từ khóa hoặc bộ lọc hiện tại.",
  "Open queue": "Mở hàng đợi",
  "View record": "Xem bản ghi",
};
