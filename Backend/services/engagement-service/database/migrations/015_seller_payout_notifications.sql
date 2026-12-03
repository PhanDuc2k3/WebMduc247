INSERT INTO engagement.notification_templates(key,channel,locale,version,title_template,body_template) VALUES
 ('seller.payout_updated','IN_APP','vi-VN',1,'Cập nhật thanh toán cửa hàng','Yêu cầu thanh toán #{shortId} có cập nhật mới. Mở số dư người bán để xem chi tiết.')
ON CONFLICT DO NOTHING;
