// Announcements screen: top bars, pop-ups and maintenance mode.
export const announcements: Record<string, string> = {
  "A bar across the top of every page": "Thanh ngang ở đầu mọi trang",
  "A dialog shown once to each visitor": "Hộp thoại hiện một lần cho mỗi khách",
  "Locks the site until you end it": "Khóa trang web cho đến khi bạn kết thúc",
  "Pick a start time.": "Chọn thời điểm bắt đầu.",
  "The start time is in the past.": "Thời điểm bắt đầu đã qua.",
  "Write the message for the top bar.": "Nhập nội dung cho thanh thông báo.",
  "Add a title, text or an image.": "Thêm tiêu đề, nội dung hoặc hình ảnh.",
  "Pick when the countdown ends.": "Chọn thời điểm kết thúc đếm ngược.",
  "The countdown has to end in the future.": "Đếm ngược phải kết thúc trong tương lai.",
  "Pick an end time.": "Chọn thời điểm kết thúc.",
  "The end time has to be after the start.": "Thời điểm kết thúc phải sau thời điểm bắt đầu.",
  "Use a PNG, JPG, WebP or GIF image.": "Hãy dùng ảnh PNG, JPG, WebP hoặc GIF.",
  "Images can be up to 5 MB.": "Ảnh tối đa 5 MB.",
  "Start maintenance": "Bắt đầu bảo trì",
  "Schedule maintenance": "Lên lịch bảo trì",
  "Schedule": "Lên lịch",
  "Edit announcement": "Sửa thông báo",
  "Title": "Tiêu đề",
  "Message": "Nội dung",
  "Colour": "Màu",
  "Icon": "Biểu tượng",
  "No icon": "Không có biểu tượng",
  "Countdown": "Đếm ngược",
  "Shown next to the message. The bar disappears when it reaches zero.": "Hiện cạnh nội dung. Thanh thông báo tự ẩn khi về 0.",
  "None": "Không",
  "Count down to": "Đếm ngược đến",
  "Image": "Hình ảnh",
  "PNG, JPG, WebP or GIF, up to 5 MB. Shown above the text, full width.": "PNG, JPG, WebP hoặc GIF, tối đa 5 MB. Hiện phía trên nội dung, tràn chiều ngang.",
  "Replace": "Thay ảnh",
  "Choose an image or drop it here": "Chọn ảnh hoặc thả ảnh vào đây",
  "Takes effect": "Có hiệu lực",
  "Starts": "Bắt đầu",
  "Immediately": "Ngay lập tức",
  "Right away": "Ngay bây giờ",
  "At a set time": "Vào thời điểm định sẵn",
  "Ends": "Kết thúc",
  "When you end it. Visitors see the maintenance page until then; admins can still use the site.":
    "Khi bạn kết thúc. Đến lúc đó khách sẽ thấy trang bảo trì; quản trị viên vẫn dùng được trang web.",
  "When you end it. Visitors see the maintenance page until then; admins and the people below can still use the site.":
    "Khi bạn kết thúc. Đến lúc đó khách sẽ thấy trang bảo trì; quản trị viên và những người bên dưới vẫn dùng được trang web.",
  "Who can still use the site": "Ai vẫn dùng được trang web",
  "Admins only": "Chỉ quản trị viên",
  "Admins and chosen people": "Quản trị viên và người được chọn",
  "They sign in as usual and use the site normally. Emails without an account yet work once that account is made.":
    "Họ đăng nhập như thường và dùng trang web bình thường. Email chưa có tài khoản sẽ có hiệu lực khi tài khoản được tạo.",
  "Add at least one email, or let only admins through.": "Thêm ít nhất một email, hoặc chỉ cho quản trị viên vào.",
  "This locks the site for everyone except admins and the people you chose as soon as you confirm. Visitors in the middle of something lose their place.":
    "Trang web sẽ bị khóa với mọi người trừ quản trị viên và những người bạn đã chọn ngay khi bạn xác nhận. Khách đang thao tác dở sẽ bị gián đoạn.",
  "{{count}} other(s) let through": "cho thêm {{count}} người vào",
  "Visitors see the maintenance page. Admins and {{count}} other(s) you let through can still use the site.":
    "Khách thấy trang bảo trì. Quản trị viên và {{count}} người bạn cho vào vẫn dùng được trang web.",
  "When switched off": "Khi tắt",
  "Signed-in users": "Người dùng đã đăng nhập",
  "Chosen people": "Người được chọn",
  "Who sees it": "Ai thấy thông báo này",
  "Everyone on the site, signed in or not.": "Mọi người trên trang web, dù đã đăng nhập hay chưa.",
  "Only people signed in to an account.": "Chỉ những người đã đăng nhập tài khoản.",
  "Signed-in people on the plans you pick. A paid plan that has run out counts as Free.":
    "Người đã đăng nhập thuộc các gói bạn chọn. Gói trả phí đã hết hạn được tính là gói Miễn phí.",
  "Signed-in people with one of these emails. Emails without an account yet work once that account is made.":
    "Người đã đăng nhập bằng một trong các email này. Email chưa có tài khoản sẽ có hiệu lực khi tài khoản được tạo.",
  "Pick at least one plan.": "Chọn ít nhất một gói.",
  "signed-in users only": "chỉ người đã đăng nhập",
  "only {{plans}}": "chỉ gói {{plans}}",
  "only {{count}} chosen person(s)": "chỉ {{count}} người được chọn",
  "This locks the site for everyone except admins as soon as you confirm. Visitors in the middle of something lose their place.":
    "Trang web sẽ bị khóa với mọi người trừ quản trị viên ngay khi bạn xác nhận. Khách đang thao tác dở sẽ bị gián đoạn.",
  "Lock the site now": "Khóa trang web ngay",
  "Preview": "Xem trước",
  "Your message": "Nội dung của bạn",
  "Starts {{time}}": "Bắt đầu {{time}}",
  "Starts when switched on": "Bắt đầu khi bật",
  "until ended by an admin": "đến khi quản trị viên kết thúc",
  "ends {{time}}": "kết thúc {{time}}",
  "countdown to {{time}}": "đếm ngược đến {{time}}",
  "Image only": "Chỉ có hình ảnh",
  "Maintenance is on: the site is locked": "Đang bảo trì: trang web đã bị khóa",
  "Maintenance scheduled": "Đã lên lịch bảo trì",
  "Visitors see the maintenance page. Admins can still use the site.": "Khách thấy trang bảo trì. Quản trị viên vẫn dùng được trang web.",
  "The site locks at {{time}}. Visitors see a countdown bar until then.": "Trang web sẽ khóa lúc {{time}}. Trước đó khách sẽ thấy thanh đếm ngược.",
  "End maintenance": "Kết thúc bảo trì",
  "Cancel maintenance": "Hủy bảo trì",
  "Top bars, pop-ups and maintenance mode for the Etymos site.": "Thanh thông báo, cửa sổ bật lên và chế độ bảo trì cho trang Etymos.",
  "All announcements": "Tất cả thông báo",
  "Has a countdown": "Có đếm ngược",
  "Has an image": "Có hình ảnh",
  "Edit": "Sửa",
  "Top bar": "Thanh trên cùng",
  "Pop-up": "Cửa sổ bật lên",
  "Maintenance": "Bảo trì",
  "Info": "Thông tin",
  "Success": "Thành công",
  "Warning": "Cảnh báo",
  "Critical": "Khẩn cấp",
  "Live": "Đang hiển thị",
  "Scheduled": "Đã lên lịch",
  "Ended": "Đã kết thúc",
  "Off": "Tắt",
  "d": "ngày",
  "h": "giờ",
  "m": "phút",
  "s": "giây",
  "Feature flags and system health.": "Cờ tính năng và tình trạng hệ thống.",
  "Some boxes have no Vietnamese: visitors using Vietnamese see the English there.":
    "Một số ô chưa có tiếng Việt: người xem bằng tiếng Việt sẽ thấy tiếng Anh ở đó.",
  "Some boxes have no English: visitors using English see the Vietnamese there.":
    "Một số ô chưa có tiếng Anh: người xem bằng tiếng Anh sẽ thấy tiếng Việt ở đó.",
  "Some boxes are filled in one language only: visitors see the other language there.":
    "Một số ô chỉ có một ngôn ngữ: ở đó người xem sẽ thấy ngôn ngữ còn lại.",
  "Visitors see the text in their language. Leave both blank for the standard “come back later” text.":
    "Người xem thấy nội dung theo ngôn ngữ của họ. Để trống cả hai để dùng nội dung mặc định “quay lại sau”.",
  "Visitors see the text in their language. A blank box falls back to the other language.":
    "Người xem thấy nội dung theo ngôn ngữ của họ. Ô nào để trống sẽ dùng ngôn ngữ còn lại.",
  "Home page":
    "Trang chủ",
  "Landing page":
    "Trang giới thiệu",
  "Both":
    "Cả hai",
  "Only signed-out visitors see the landing page. Pick Everyone, or show it on the home page.":
    "Chỉ khách chưa đăng nhập mới thấy trang giới thiệu. Hãy chọn Mọi người, hoặc hiển thị ở trang chủ.",
  "Add the link the button opens.":
    "Thêm liên kết mà nút sẽ mở.",
  "Use a page on the site starting with / (like /pricing) or a full address starting with https://.":
    "Dùng một trang trên web bắt đầu bằng / (như /pricing) hoặc địa chỉ đầy đủ bắt đầu bằng https://.",
  "Button text":
    "Chữ trên nút",
  "Where it shows":
    "Hiển thị ở đâu",
  "On the home page, right after signing in.":
    "Ở trang chủ, ngay sau khi đăng nhập.",
  "On the landing page, to visitors who aren't signed in.":
    "Ở trang giới thiệu, cho khách chưa đăng nhập.",
  "On the landing page for visitors, and on the home page for signed-in users.":
    "Ở trang giới thiệu cho khách, và ở trang chủ cho người đã đăng nhập.",
  "Button":
    "Nút",
  "A page on the site (/pricing) opens in place; a full address (https://…) takes the visitor there. The pop-up won't show again either way.":
    "Trang trên web (/pricing) mở ngay tại chỗ; địa chỉ đầy đủ (https://…) đưa người xem đến đó. Dù thế nào cửa sổ cũng sẽ không hiện lại.",
  "Closes the pop-up. It won't show again in that browser.":
    "Đóng cửa sổ. Cửa sổ sẽ không hiện lại trên trình duyệt đó.",
  "Closes the pop-up":
    "Đóng cửa sổ",
  "Opens a link":
    "Mở liên kết",
  "on the home page": "ở trang chủ",
  "on the landing page": "ở trang giới thiệu",
  "on the home and landing pages": "ở trang chủ và trang giới thiệu",
  "button opens {{link}}": "nút mở {{link}}",
  "Copy ID": "Sao chép ID",
  "Copied ID": "Đã sao chép ID",
  "Copy announcement ID {{id}}": "Sao chép ID thông báo {{id}}",
  "Image removed": "Ảnh đã xóa",
};
