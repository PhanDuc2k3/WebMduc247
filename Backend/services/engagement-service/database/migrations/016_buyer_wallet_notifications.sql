INSERT INTO engagement.notification_templates(key,channel,locale,version,title_template,body_template) VALUES
 ('buyer.wallet_updated','IN_APP','vi-VN',1,'Ví có cập nhật mới','Giao dịch ví #{shortId} có cập nhật. Mở ví để xem số dư và trạng thái.')
ON CONFLICT DO NOTHING;
