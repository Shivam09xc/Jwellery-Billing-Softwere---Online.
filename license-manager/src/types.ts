export type LicenseStatus = 'GENERATED' | 'UNACTIVATED' | 'ACTIVE' | 'EXPIRED' | 'SUSPENDED' | 'REVOKED';

export interface AdminStats {
  total_generated: number;
  active: number;
  registered: number;
  expired: number;
  suspended: number;
  revoked: number;
  total_activated_devices: number;
}

export interface ManagedLicense {
  license_id: string;
  license_key: string;
  customer_id: string;
  customer_name: string;
  customer_mobile: string;
  customer_email: string;
  plan_days: 1 | 7 | 30 | 180 | 365;
  plan_label: string;
  start_date: string | null;
  activation_policy: 'ON_FIRST_ACTIVATION' | 'FIXED_START_DATE';
  admin_notes: string;
  created_at: string;
  activated_at: string | null;
  expires_at: string | null;
  status: LicenseStatus;
  max_devices: number;
  active_device_count: number;
}

export interface LicenseActivation {
  activation_id: string;
  license_id: string;
  license_key?: string;
  plan_label?: string;
  machine_hash: string;
  device_name: string;
  platform: string;
  activated_at: string;
  last_seen_at: string;
  status: 'ACTIVE' | 'DEACTIVATED';
}

export interface LicenseAuditLog {
  log_id: string;
  license_id: string | null;
  license_key: string | null;
  action: string;
  actor_type: string;
  actor_id: string;
  machine_hash: string | null;
  details: string;
  created_at: string;
}
