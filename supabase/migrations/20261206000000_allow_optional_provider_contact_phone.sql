-- Provider contact numbers are optional. The existing phone_format check
-- validates every contact number that a provider chooses to supply.
ALTER TABLE public.service_providers ALTER COLUMN phone DROP NOT NULL;
