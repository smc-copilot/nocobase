import { ApiError, type ApiErrorStatus } from '@nocobase/app-server/router';

export const ERROR_DOMAIN = 'identityClient';

export function clientError(
  status: ApiErrorStatus,
  reason: string,
  message: string,
): ApiError {
  return new ApiError({ status, reason, domain: ERROR_DOMAIN, message });
}
