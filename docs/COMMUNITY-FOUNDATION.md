# XNC Community Foundation

## Phạm vi cập nhật
- Bổ sung Community thành khu vực công khai giữa Experience và Creation.
- Guest và mọi vai trò đã đăng nhập đều có thể mở Community để xem nội dung.
- Chuyển nguyên member-join-card hiện có vào Community bằng DOM khi khởi tạo; giữ nguyên ID và event handlers của luồng đăng ký Member hiện tại.
- Bổ sung các khu vực giới thiệu: XNC Cinema, Showcase, Hall of Fame, Leaderboard, Events & News, Join XNC, Contributor upgrade information và Guidelines.

## Trạng thái chức năng
- Đăng ký Member: tái sử dụng luồng Firebase callable hiện có (`checkMemberStatus`, `submitMemberRequest`) và Admin review hiện có.
- Đề xuất Contributor: hiện mới có trang giới thiệu quy trình; chưa có callable/backend riêng để ghi nhận, duyệt hoặc từ chối đề xuất Contributor. UI nêu rõ chưa mở gửi yêu cầu, không giả lập thành công.
- Cinema, Showcase, Hall of Fame, Leaderboard, Events/News: khu vực hiển thị nền tảng; chưa kết nối CMS hoặc dữ liệu sản phẩm thật. Trạng thái được ghi rõ trên giao diện.
- Guidelines: nội dung khởi tạo, cần Founder/Admin duyệt và hoàn thiện trước khi coi là quy chế chính thức.

## Bảo toàn
- Không thay đổi schema Firestore, Firebase Functions, IDM, XP, Coin, Level, CP hoặc quyền tài khoản.
- Không tạo collection hoặc tài khoản mới.
- Không triển khai/deploy Firebase hoặc Netlify trong bản cập nhật này.

## Kiểm tra
- `node --check src/main.js`: PASS
- `node --check functions/index.js`: PASS (không chỉnh sửa Functions)
- HTML parser: PASS
- Cần kiểm thử thực tế trên Netlify/Firebase: điều hướng Guest/Member, đăng ký Member, phân quyền Creation/Admin và responsive.
