import type { CasdoorUserView } from '../casdoor-management-client.js';

const EMPLOYEE_NO = /^[A-Za-z0-9_-][A-Za-z0-9._-]{1,49}$/u;

/** Trim and validate a gateway employee number, keeping the original case. */
export function normalizeGatewayEmployeeNo(
  value: string | null | undefined,
): string | null {
  const normalized = value?.trim() ?? '';
  if (!EMPLOYEE_NO.test(normalized)) return null;
  return normalized;
}

export function gatewayEmployeeNoOf(user: CasdoorUserView): string | null {
  const claimed = user.employeeNo?.trim() || user.name.trim();
  return normalizeGatewayEmployeeNo(claimed);
}

export function gatewayEmailOf(email: string | undefined): string | null {
  const trimmed = email?.trim() ?? '';
  if (!trimmed || !trimmed.includes('@') || /\s/u.test(trimmed)) return null;
  return trimmed;
}

export function gatewayScopeOf(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/u, '').toLowerCase();
}
