-- Add 'auditor' role: view-only access to audit logs. No payment/settings permissions.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'auditor';
