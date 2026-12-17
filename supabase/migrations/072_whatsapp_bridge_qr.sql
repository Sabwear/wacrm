-- ============================================================
-- 072_whatsapp_bridge_qr.sql
--
-- Stores live QR pairing string and connection state reported
-- by the WhatsApp Bridge process so Settings -> WhatsApp can
-- render the scannable QR code directly in the browser UI.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS bridge_qr TEXT,
  ADD COLUMN IF NOT EXISTS bridge_qr_updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS bridge_state TEXT NOT NULL DEFAULT 'disconnected';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'whatsapp_config_bridge_state_check'
      AND conrelid = 'whatsapp_config'::regclass
  ) THEN
    ALTER TABLE whatsapp_config
      ADD CONSTRAINT whatsapp_config_bridge_state_check
      CHECK (bridge_state IN ('disconnected', 'qr', 'connecting', 'open', 'closed'));
  END IF;
END $$;
