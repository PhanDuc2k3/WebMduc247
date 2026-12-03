# MDUC247

MDUC247 là sàn thương mại điện tử đa cửa hàng với giao diện tiếng Việt. Người mua có thể đặt hàng từ nhiều cửa hàng trong một lần thanh toán. Hệ thống tạo một nhóm đơn cho người mua và tách thành từng đơn để mỗi cửa hàng xử lý độc lập.

**[Chạy trên máy local](#chạy-trên-máy-local)** · **[Kiến trúc](#kiến-trúc)** · **[Kiểm thử](#kiểm-thử)** · **[Triển khai VPS](#triển-khai-vps-ubuntu)** · **[Tài liệu](#tài-liệu)**

## Tính năng

| Đối tượng | Chức năng chính | Đường dẫn |
| --- | --- | --- |
| Người mua | Tìm và lọc sản phẩm, áp voucher, đặt hàng, theo dõi giao hàng, đánh giá và yêu cầu trả hàng. Có ví mua hàng, lịch sử thanh toán, tin nhắn với cửa hàng và trợ lý mua sắm AI. | `/products`, `/checkout`, `/orders`, `/wallet`, `/messages` |
| Người bán | Quản lý cửa hàng, nhân viên, sản phẩm và tồn kho theo SKU. Tạo ưu đãi, xử lý đơn và trả hàng, theo dõi số dư cửa hàng. | `/mystore` |
| Quản trị sàn | Quản lý người dùng và cửa hàng, kiểm duyệt sản phẩm, quản lý danh mục và trang chủ, xử lý hồ sơ hậu mãi và đối soát. Quyền truy cập theo vai trò và phạm vi, có xác thực đa yếu tố và nhật ký thao tác. | `/admin/login`, `/admin` |

Thanh toán hỗ trợ COD, Ví MDUC247, VNPay và VietQR theo cấu hình môi trường. Backend xác định số tiền từ đơn hàng và xác nhận kết quả từ nhà cung cấp hoặc qua đối soát. Với Docker development đang chạy, thực thi `npm run vnpay:demo:start` từ `Backend` để thử thanh toán đơn bằng tiền mô phỏng. Chọn **VNPay · Demo thanh toán** ở checkout. Demo dùng cơ sở dữ liệu riêng cho Order và Payment. [Script khởi động VNPay demo](Backend/scripts/start-vnpay-demo.mjs)

## Kiến trúc

Frontend dùng **React, TypeScript và Vite**. Backend V2 dùng **Node.js** theo mô hình npm workspaces. Frontend gọi REST API `/api/v2` của từng dịch vụ. Chat và thông báo dùng Socket.IO cho cập nhật thời gian thực. Kafka là tùy chọn vận chuyển sự kiện thông báo tới Engagement.

| Dịch vụ | Cổng local | Dữ liệu | Trách nhiệm |
| --- | ---: | --- | --- |
| [Identity](Backend/services/identity-service) | `5101` | PostgreSQL | Xác thực, phiên, hồ sơ, địa chỉ và quyền quản trị |
| [Catalog](Backend/services/catalog-service) | `5102` | PostgreSQL | Cửa hàng, danh mục, sản phẩm, tìm kiếm và tồn kho |
| [Order](Backend/services/order-service) | `5103` | PostgreSQL | Giỏ hàng, báo giá, đơn hàng, trả hàng và hồ sơ hậu mãi |
| [Payment](Backend/services/payment-service) | `5104` | PostgreSQL | Thanh toán, hoàn tiền, đối soát, ví và số dư người bán |
| [Engagement](Backend/services/engagement-service) | `5105` | PostgreSQL | Voucher, Flash Sale, đánh giá và thông báo |
| [Chat](Backend/services/chat-service) | `5106` | MongoDB | Hội thoại, tệp đính kèm và trợ lý mua sắm AI |

```text
Frontend/                  Giao diện người mua, người bán và quản trị
Backend/
  services/                Sáu dịch vụ API V2
  packages/                Hợp đồng dùng chung và vận chuyển sự kiện
  docs/api/                Đặc tả OpenAPI
  tests/e2e/               Kiểm thử HTTP liên dịch vụ
deploy/vps/                Docker Compose và Caddy cho VPS Ubuntu
Chatbot/ và websocket/     Dịch vụ thuộc kiến trúc cũ
```

## Chạy trên máy local

Cần **Node.js 22.12 trở lên**, **npm** và **Docker với Compose v2**. Trên Windows, bật Docker Desktop ở chế độ Linux containers. Có thể dùng `npm.cmd` trong PowerShell nếu lệnh `npm` bị chặn.

**1. Khởi động backend** trong terminal thứ nhất, từ thư mục gốc repository.

```sh
cd Backend
npm install
npm run dev
```

Lệnh tạo `Backend/.env.development.local` nếu chưa có, khởi động hạ tầng Docker và chạy migration. Chat V2 khởi động khi MongoDB sẵn sàng. Cấu hình bổ sung có trong [mẫu biến môi trường backend](Backend/.env.example).

**2. Khởi động frontend** trong terminal thứ hai, từ thư mục gốc repository.

```sh
cd Frontend
npm install
npm run dev
```

Mở [MDUC247 tại localhost:5173](http://localhost:5173). Khi backend dùng Mailpit, mở [hộp thư local](http://localhost:8025) để lấy email xác minh. Nếu chạy frontend hoặc API ở địa chỉ khác, cập nhật `VITE_*_API_URL` và `FRONTEND_ORIGIN` cho khớp. [Mẫu biến môi trường frontend](Frontend/.env.example) · [Mẫu biến môi trường backend](Backend/.env.example)

**3. Nạp dữ liệu mẫu** nếu muốn duyệt sản phẩm ngay trên môi trường local. Sau khi backend chạy, thực thi `npm run catalog:seed` từ `Backend`. Với bộ 1.000 sản phẩm, xem trước bằng `node scripts/seed-catalog-1000.mjs --dry-run`, bỏ `--dry-run` để nạp và dùng `node scripts/verify-catalog-1000.mjs` để kiểm tra. [Dữ liệu và ảnh mẫu](Backend/assets/catalog-1000)

Dùng `npm run dev:stop` từ `Backend` để dừng hạ tầng local và giữ dữ liệu trong Docker volumes.

### Chạy backend trong Docker

Từ `Backend`, chuẩn bị cấu hình local và chạy các dịch vụ bằng Compose. Dùng cùng `backend-v2-dev` và `.env.development.local` khi xem log, khởi động lại hoặc dừng container.

```sh
npm run dev -- --check
docker compose -p backend-v2-dev --env-file .env.development.local -f docker-compose.yml -f docker-compose.dev.yml -f compose.dev.yaml --profile dev up -d --build identity-service catalog-service order-service payment-service engagement-service chat-service identity-scanner identity-mail
```

Container chạy migration khi khởi động và dùng Nodemon theo dõi mã nguồn. Sau khi thêm migration, chạy migration hoặc khởi động lại dịch vụ liên quan. Để dùng Kafka cho thông báo, thêm `-f compose.kafka.yaml` ngay sau `-f compose.dev.yaml`. [Compose development](Backend/compose.dev.yaml) · [Overlay Kafka](Backend/compose.kafka.yaml)

## Kiểm thử

| Thư mục | Lệnh | Phạm vi |
| --- | --- | --- |
| `Frontend` | `npm run build` | Kiểm tra kiểu TypeScript và tạo bản build Vite |
| `Backend` | `npm test --workspaces --if-present` | Chạy các bộ kiểm thử của từng dịch vụ |
| `Backend` | `npm run agent:test` | Chatbot, tìm kiếm sản phẩm và Socket.IO chat |
| `Backend` | `npm run kafka:test` | Gửi, nhận, thử lại và xử lý lỗi sự kiện Kafka |
| `Backend` | `npm run identity:test:e2e` | Toàn bộ bộ kiểm thử HTTP trong `tests/e2e/` |

Các bài tích hợp cần API, cơ sở dữ liệu kiểm thử và biến môi trường tương ứng. Kiểm thử trình duyệt dùng Edge và dữ liệu API mô phỏng. Xem các lệnh trong [Frontend/package.json](Frontend/package.json) và [Backend/package.json](Backend/package.json).

## Triển khai VPS Ubuntu

Stack VPS dùng Docker Compose **v2.24 trở lên** và Caddy. Trỏ DNS của domain và các subdomain `identity`, `catalog`, `order`, `payment`, `engagement`, `chat`, `files` tới VPS. Caddy cấp HTTPS khi DNS đúng và cổng TCP `80`/`443` truy cập được. Database, Kafka và Redis chạy trong mạng Docker. [Caddyfile](deploy/vps/Caddyfile) · [Compose VPS](deploy/vps/compose.vps.yaml)

**1. Đóng gói source** từ thư mục gốc trên Windows, rồi tải `.tmp/webmduc247-vps-source.tar.gz` lên thư mục home của tài khoản triển khai. Dữ liệu local và thông tin cấu hình bí mật được quản lý riêng. [Script đóng gói](deploy/vps/package-source.ps1)

```powershell
powershell -ExecutionPolicy Bypass -File deploy/vps/package-source.ps1
```

**2. Cấu hình và khởi động** trên VPS bằng tài khoản có quyền quản trị. Thay `mduc247.site` nếu dùng domain khác. Trình khởi tạo tạo `deploy/vps/.env` ở lần triển khai đầu tiên. Giữ file cấu hình này và các Docker volumes khi cập nhật source.

```bash
mkdir -p /opt/webmduc247
cd /opt/webmduc247
tar -xzf "$HOME/webmduc247-vps-source.tar.gz"
bash deploy/vps/install-docker-ubuntu.sh
docker run --rm -v "$PWD:/workspace" -w /workspace node:22-bookworm-slim node deploy/vps/init-env.mjs mduc247.site
bash deploy/vps/vps.sh config --quiet
bash deploy/vps/vps.sh build identity-service identity-objects web
bash deploy/vps/vps.sh up -d --no-build --wait --wait-timeout 900
bash deploy/vps/vps.sh ps
```

**3. Kiểm tra** trang chủ và API công khai. Sau đó thử đăng ký, xác minh email, tải ảnh, đặt đơn COD và chat. Mặc định thư gửi vào Mailpit trên loopback. Gửi thư thật cần cấu hình SMTP cho domain đã xác minh.

```bash
curl -I https://mduc247.site
curl -fsS 'https://catalog.mduc247.site/api/v2/products?limit=1'
curl -fsS https://chat.mduc247.site/api/v2/health
```

### Chuyển dữ liệu local lên VPS

Khi stack Docker local đang chạy, dùng `node deploy/vps/export-local-data.mjs` từ thư mục gốc để tạo `.tmp/webmduc247-data.tar.gz`. Gói này chứa dữ liệu riêng và khóa giải mã cần thiết. Tải lên VPS qua SSH, giải nén vào một thư mục riêng rồi chạy `bash <thư-mục-giải-nén>/restore-vps.sh /opt/webmduc247`. Script sao lưu stack hiện tại, khôi phục vào cơ sở dữ liệu mới, kiểm tra dữ liệu và mới chuyển cấu hình các dịch vụ. [Script xuất dữ liệu](deploy/vps/export-local-data.mjs) · [Script khôi phục](deploy/vps/restore-vps.sh)

## Tài liệu

| Chủ đề | Tài liệu |
| --- | --- |
| Backend, cấu hình và hợp đồng API | [Biến môi trường mẫu](Backend/.env.example) · [Đặc tả OpenAPI](Backend/docs/api) |
| Thanh toán và ví | [API Payment](Backend/docs/api/payment.openapi.yaml) · [Compose demo ví](Backend/compose.wallet-demo.yaml) · [Compose VNPay sandbox](Backend/compose.wallet-vnpay-sandbox.yaml) |
| Quản trị sàn | [Vai trò và quyền](Backend/packages/contracts/admin-rbac.js) · [Trang quản trị](Frontend/src/pages/Admin) |
| Chatbot và sự kiện | [API Chat](Backend/docs/api/chat.openapi.yaml) · [API Notification](Backend/docs/api/notification.openapi.yaml) · [Overlay Kafka](Backend/compose.kafka.yaml) |
| Triển khai | [Compose VPS](deploy/vps/compose.vps.yaml) · [Chuyển dữ liệu local lên VPS](#chuyển-dữ-liệu-local-lên-vps) |
