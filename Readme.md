# MDUC247

MDUC247 là sàn thương mại điện tử đa cửa hàng với giao diện tiếng Việt. Người mua có thể đặt hàng từ nhiều cửa hàng trong một lần thanh toán. Hệ thống tạo một nhóm đơn cho người mua và tách thành từng đơn để mỗi cửa hàng xử lý độc lập.

**[Chạy trên máy local](#chạy-trên-máy-local)** · **[Kiến trúc](#kiến-trúc)** · **[Swagger API](#swagger-api-documentation)** · **[Kiểm thử](#kiểm-thử)** · **[Triển khai VPS](#triển-khai-vps-ubuntu)** · **[Tài liệu](#tài-liệu)**

## Tính năng

| Đối tượng | Chức năng chính | Đường dẫn |
| --- | --- | --- |
| Người mua | Tìm và lọc sản phẩm, áp voucher, đặt hàng, theo dõi giao hàng, đánh giá và yêu cầu trả hàng. Có ví mua hàng, lịch sử thanh toán, tin nhắn với cửa hàng và trợ lý mua sắm AI. | `/products`, `/checkout`, `/orders`, `/wallet`, `/messages` |
| Người bán | Quản lý cửa hàng, nhân viên, sản phẩm và tồn kho theo SKU. Tạo ưu đãi, xử lý đơn và trả hàng, theo dõi số dư cửa hàng. | `/mystore` |
| Quản trị sàn | Quản lý người dùng và cửa hàng, kiểm duyệt sản phẩm, quản lý danh mục và trang chủ, xử lý hồ sơ hậu mãi và đối soát. Quyền truy cập theo vai trò và phạm vi, có xác thực đa yếu tố và nhật ký thao tác. | `/admin/login`, `/admin` |

Thanh toán hỗ trợ COD, Ví MDUC247, VNPay và VietQR theo cấu hình môi trường. Backend xác định số tiền từ đơn hàng và xác nhận kết quả từ nhà cung cấp hoặc qua đối soát. Với Docker development đang chạy, thực thi `npm run vnpay:demo:start` từ `Backend` để thử thanh toán đơn bằng tiền mô phỏng. Chọn **VNPay · Demo thanh toán** ở checkout. Demo dùng cơ sở dữ liệu riêng cho Order và Payment. [Script khởi động VNPay demo](Backend/scripts/start-vnpay-demo.mjs)

## Kiến trúc

Frontend dùng **React, TypeScript và Vite**. Backend V2 dùng **Node.js** theo mô hình npm workspaces. Frontend gọi REST API `/api/v2` của từng dịch vụ. Chat và thông báo dùng Socket.IO cho cập nhật thời gian thực. Kafka là tùy chọn vận chuyển sự kiện thông báo tới Engagement.

### Sơ đồ Microservices

```mermaid
flowchart TB
    Web["Trình duyệt · React SPA"]
    Entry["REST /api/v2 và Socket.IO<br/>Local gọi từng dịch vụ · VPS qua Caddy"]
    Web --> Entry
    Web -->|Swagger /api-docs| Gateway["API Gateway · 5100"]

    subgraph Backend["Backend V2 · Node.js"]
        Identity["Identity · 5101"]
        Catalog["Catalog · 5102"]
        Order["Order · 5103"]
        Payment["Payment · 5104"]
        Engagement["Engagement · 5105"]
        Chat["Chat · 5106"]
        Order -->|Giá và giữ tồn| Catalog
        Order -->|Voucher và Flash Sale| Engagement
        Order <-->|Nhóm đơn và kết quả thanh toán| Payment
    end

    Entry --> Identity & Catalog & Order & Payment & Engagement & Chat
    Gateway -->|Đọc /openapi.json của từng dịch vụ| Backend

    Postgres[("PostgreSQL<br/>Schema theo dịch vụ")]
    Mongo[("MongoDB<br/>Hội thoại và phiên chatbot")]
    Storage[("S3 hoặc MinIO<br/>Ảnh và tệp đính kèm")]
    Identity & Catalog & Order & Payment & Engagement --> Postgres
    Chat --> Mongo
    Identity & Catalog & Chat --> Storage

    Events["Sự kiện thông báo<br/>Webhook hoặc Kafka"]
    Identity & Order & Payment & Chat -.-> Events
    Events -.->|Tiếp nhận và khử trùng lặp| Engagement
```

Đường nét đứt biểu thị luồng sự kiện thông báo. Các dịch vụ xác thực người dùng qua Identity và kiểm tra quyền trên tài nguyên do mình quản lý. Trong môi trường local, ảnh và tệp đính kèm có thể lưu vào thư mục phát triển nếu MinIO chưa chạy.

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
  apps/api-gateway/        Tổng hợp OpenAPI và phục vụ Swagger UI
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
docker compose -p backend-v2-dev --env-file .env.development.local -f docker-compose.yml -f docker-compose.dev.yml -f compose.dev.yaml --profile dev up --build --wait --wait-timeout 180 api-gateway identity-service catalog-service order-service payment-service engagement-service chat-service identity-scanner identity-mail
```

Các dịch vụ dùng PostgreSQL chờ kết nối thành công rồi mới chạy migration. Docker kiểm tra cổng của từng dịch vụ Node và tự khởi động lại container nếu tiến trình bị thoát. Sau khi áp dụng cấu hình bằng lệnh trên, có thể dừng và bật lại nhóm `backend-v2-dev` trong Docker Desktop. Sau khi thêm migration, chạy migration hoặc khởi động lại dịch vụ liên quan. Để dùng Kafka cho thông báo, thêm `-f compose.kafka.yaml` ngay sau `-f compose.dev.yaml`. [Compose development](Backend/compose.dev.yaml) · [Overlay Kafka](Backend/compose.kafka.yaml)

## Swagger API Documentation

Mỗi dịch vụ công bố OpenAPI riêng tại `GET /openapi.json` trên cổng `5101`–`5106`. **API Gateway** đọc các đặc tả đó và hiển thị sáu nhóm **Identity, Catalog, Order, Payment, Engagement và Chat** tại [localhost:5100/api-docs](http://localhost:5100/api-docs). `npm run dev` trong `Backend` khởi động Gateway cùng các dịch vụ local. [Mã API Gateway](Backend/apps/api-gateway/src/server.js) · [Đặc tả OpenAPI nguồn](Backend/docs/api)

| Method | Đường dẫn API | Dịch vụ và chức năng |
| --- | --- | --- |
| `POST` | `/api/v2/auth/login` | Identity cấp access token và đặt refresh cookie |
| `GET` | `/api/v2/products` | Catalog trả sản phẩm công khai theo bộ lọc và phân trang |
| `POST` | `/api/v2/checkout/place-order` | Order chốt đơn từ báo giá đã tạo ở bước checkout |
| `PATCH` | `/api/v2/seller/products/{id}` | Catalog cập nhật thông tin sản phẩm của cửa hàng |
| `DELETE` | `/api/v2/cart/items/{id}` | Order xóa một dòng trong giỏ của người mua |

1. Để dùng **Try it out** ở local, chạy Vite và mở [localhost:5173/api-docs](http://localhost:5173/api-docs). Vite chuyển tiếp trang Swagger từ Gateway để trình duyệt dùng đúng `FRONTEND_ORIGIN`. Chọn **Catalog → GET /products → Try it out → Execute** để thử API công khai.
2. Với API yêu cầu xác thực, gọi `POST /auth/login` trong nhóm **Identity** bằng tài khoản kiểm thử. Lấy `accessToken` từ phản hồi, chọn đúng nhóm API, rồi dán token vào **Authorize**. Các đường dẫn thực tế có tiền tố `/api/v2` từ URL máy chủ khai báo trong OpenAPI.
3. Khi triển khai VPS theo cấu hình bên dưới, Caddy chuyển tiếp `https://mduc247.site/api-docs` tới API Gateway. Swagger dùng các subdomain HTTPS của từng dịch vụ theo `PUBLIC_DOMAIN`. Gateway lọc các đường dẫn nội bộ mà Caddy chặn. [Caddyfile](deploy/vps/Caddyfile) · [Compose VPS](deploy/vps/compose.vps.yaml)

Khi cập nhật hợp đồng API, sửa YAML tương ứng trong `Backend/docs/api` và khởi động lại dịch vụ sở hữu API. Khi triển khai VPS, build lại image backend để đóng gói đặc tả mới. [Cấu hình Swagger UI](https://swagger.io/docs/open-source-tools/swagger-ui/usage/configuration/)

## Kiểm thử

| Thư mục | Lệnh | Phạm vi |
| --- | --- | --- |
| `Frontend` | `npm run build` | Kiểm tra kiểu TypeScript và tạo bản build Vite |
| `Backend` | `npm test --workspaces --if-present` | Chạy các bộ kiểm thử của từng dịch vụ |
| `Backend` | `npm run agent:test` | Chatbot, tìm kiếm sản phẩm và Socket.IO chat |
| `Backend` | `npm run gateway:test` | OpenAPI riêng của sáu dịch vụ và Swagger UI tại API Gateway |
| `Backend` | `npm run kafka:test` | Gửi, nhận, thử lại và xử lý lỗi sự kiện Kafka |
| `Backend` | `npm run identity:test:e2e` | Toàn bộ bộ kiểm thử HTTP trong `tests/e2e/` |

Các bài tích hợp cần API, cơ sở dữ liệu kiểm thử và biến môi trường tương ứng. Kiểm thử trình duyệt dùng Edge và dữ liệu API mô phỏng. Xem các lệnh trong [Frontend/package.json](Frontend/package.json) và [Backend/package.json](Backend/package.json).

### GitHub Actions

CI chạy khi push lên nhánh hoặc cập nhật pull request. [Workflow CI](.github/workflows/ci.yml)

| Kiểm tra | Nội dung |
| --- | --- |
| Lint và type check | ESLint và TypeScript trên frontend. Baseline ghi nhận lỗi lint tồn đọng theo file và quy tắc để CI chặn lỗi phát sinh. [Baseline ESLint](Frontend/eslint-suppressions.json) |
| Unit test | Các workspace backend, Kafka event bus, test frontend, kế hoạch chuyển dữ liệu và rollback VPS |
| Integration test | PostgreSQL 17 và MongoDB 7 tạm trong runner. Chạy migration và kiểm thử dữ liệu, HTTP thông báo, thanh toán, tìm kiếm và bộ nhớ chat |
| Docker build | Sau khi các bước kiểm tra đạt, build image Backend, API Gateway và Web rồi kiểm tra Caddyfile trong image Web |

Khi sửa lỗi lint cũ, có thể chạy `npm run lint -- --prune-suppressions` từ `Frontend` để cập nhật baseline.

### Quy ước mã nguồn

- Khai báo kiểu cho dữ liệu API và trạng thái giao diện ngay tại nơi chúng được đọc. Dùng `unknown` cho dữ liệu chưa có hợp đồng rõ ràng và kiểm tra kiểu trước khi truy cập trường.
- Giữ logic nghiệp vụ trong dịch vụ sở hữu dữ liệu. Route xác thực yêu cầu và chuyển xử lý cho lớp nghiệp vụ. Các hợp đồng dùng chung nằm trong `Backend/packages/contracts`.
- Với module frontend có cả bản TypeScript và JavaScript, kiểm tra hai bản đồng hành khi sửa logic. Vite và một số bài kiểm thử tải trực tiếp bản JavaScript.

### CD lên VPS

Sau khi CI của một lần push lên `main` đạt, workflow triển khai đúng commit đã kiểm tra qua SSH. VPS build image riêng cho bản phát hành, cập nhật các container ứng dụng và kiểm tra trang chủ cùng Swagger. Khi cập nhật hoặc kiểm tra thất bại, script thử khôi phục các image ứng dụng đang chạy trước đó. Migration đã áp dụng vào cơ sở dữ liệu được giữ nguyên khi rollback image. [Workflow CD](.github/workflows/deploy.yml) · [Script phát hành](deploy/vps/deploy-release.sh)

**Thiết lập lần đầu** sau khi stack VPS bên dưới đã chạy ổn.

1. Trong GitHub, tạo environment `production`. Đặt `VPS_HOST` và `VPS_USER` trong Variables. Có thể đặt `VPS_PORT` và `VPS_PROJECT_ROOT` nếu khác mặc định `22` và `/opt/webmduc247`.
2. Thêm hai Secrets vào environment `production`. `VPS_SSH_PRIVATE_KEY` chứa private key của tài khoản triển khai có quyền Docker và quyền ghi vào thư mục dự án. `VPS_SSH_KNOWN_HOSTS` chứa dòng host key đã xác minh của VPS, tương ứng đúng host và cổng SSH.
3. Sau khi cấu hình xong, đặt **repository variable** `VPS_DEPLOY_ENABLED=true`. Lượt CI thành công tiếp theo từ một lần push trên `main` sẽ kích hoạt CD.

CD dùng lại `deploy/vps/.env` và các volume Compose đang có trên VPS. Bản đang chạy được trỏ bởi `.deploy/current`. Sau lần triển khai tự động đầu tiên, dùng lệnh bên dưới trên VPS để xem trạng thái của bản đang chạy. Khi khôi phục dữ liệu, tạm tắt CD và đợi lượt triển khai đang chạy kết thúc.

```bash
bash /opt/webmduc247/.deploy/current/deploy/vps/vps.sh ps
```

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
| Backend, cấu hình và hợp đồng API | [Biến môi trường mẫu](Backend/.env.example) · [Swagger API](#swagger-api-documentation) · [Đặc tả OpenAPI](Backend/docs/api) |
| Thanh toán và ví | [API Payment](Backend/docs/api/payment.openapi.yaml) · [Compose demo ví](Backend/compose.wallet-demo.yaml) · [Compose VNPay sandbox](Backend/compose.wallet-vnpay-sandbox.yaml) |
| Quản trị sàn | [Vai trò và quyền](Backend/packages/contracts/admin-rbac.js) · [Trang quản trị](Frontend/src/pages/Admin) |
| Chatbot và sự kiện | [API Chat](Backend/docs/api/chat.openapi.yaml) · [API Notification](Backend/docs/api/notification.openapi.yaml) · [Overlay Kafka](Backend/compose.kafka.yaml) |
| Triển khai | [Compose VPS](deploy/vps/compose.vps.yaml) · [Chuyển dữ liệu local lên VPS](#chuyển-dữ-liệu-local-lên-vps) |
