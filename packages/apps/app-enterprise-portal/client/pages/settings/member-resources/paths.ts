export function memberUsersPath(): string {
  return 'enterpriseAppPortal/memberResources/users';
}

export function memberUserPath(casdoorUserId: string, suffix: string): string {
  const slash = casdoorUserId.indexOf('/');
  const owner = encodeURIComponent(casdoorUserId.slice(0, slash));
  const name = encodeURIComponent(casdoorUserId.slice(slash + 1));
  return `enterpriseAppPortal/memberResources/users/${owner}/${name}/${suffix}`;
}

export function memberNewApiIssuePath(casdoorUserId: string): string {
  return memberUserPath(casdoorUserId, 'newApi/issue');
}
