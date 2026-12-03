ALTER TABLE public.booking_messages
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
  ADD COLUMN IF NOT EXISTS attachment_path text,
  ADD COLUMN IF NOT EXISTS attachment_mime text;

ALTER TABLE public.booking_messages DROP CONSTRAINT IF EXISTS booking_messages_attachment_pair;
ALTER TABLE public.booking_messages
  ADD CONSTRAINT booking_messages_attachment_pair
  CHECK ((attachment_path IS NULL) = (attachment_mime IS NULL));

-- The participant SELECT policy continues to protect history and Realtime.
-- The API verifies the booking, sender, and recipient before every write.
REVOKE INSERT, UPDATE, DELETE ON public.booking_messages FROM anon, authenticated, PUBLIC;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'booking-chat', 'booking-chat', false, 26214400,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;
