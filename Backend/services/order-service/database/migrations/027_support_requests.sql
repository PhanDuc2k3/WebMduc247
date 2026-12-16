CREATE TABLE order_service.support_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_key uuid UNIQUE NOT NULL,
  source_key text NOT NULL,
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  subject text NOT NULL CHECK (char_length(subject) BETWEEN 3 AND 160),
  message text NOT NULL CHECK (char_length(message) BETWEEN 10 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz,
  handled_by uuid,
  CHECK ((handled_at IS NULL) = (handled_by IS NULL))
);

CREATE INDEX support_requests_email_created ON order_service.support_requests(email, created_at);
CREATE INDEX support_requests_source_created ON order_service.support_requests(source_key, created_at);
CREATE INDEX support_requests_open_created ON order_service.support_requests(created_at DESC, id DESC) WHERE handled_at IS NULL;
