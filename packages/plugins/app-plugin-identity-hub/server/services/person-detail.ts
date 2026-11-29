import type { MembershipService, MembershipView } from './apps.js';
import type { AuditEventView, IdentityAuditLog } from './audit.js';
import type { IdentityLinkService, IdentityView } from './identities.js';
import type { PersonService, PersonView } from './persons.js';

export interface PersonDetailView {
  readonly person: PersonView;
  readonly identities: readonly IdentityView[];
  readonly memberships: readonly MembershipView[];
  readonly auditEvents: readonly AuditEventView[];
}

const recentAuditLimit = 50;

export async function loadPersonDetail(
  services: {
    readonly persons: PersonService;
    readonly identities: IdentityLinkService;
    readonly memberships: MembershipService;
    readonly audit: IdentityAuditLog;
  },
  personId: string,
): Promise<PersonDetailView> {
  const person = await services.persons.get(personId);
  const [identities, memberships, audit] = await Promise.all([
    services.identities.listForPerson(personId),
    services.memberships.listForPerson(personId),
    services.audit.list({ personId, page: 1, pageSize: recentAuditLimit }),
  ]);
  return {
    person,
    identities,
    memberships,
    auditEvents: audit.items,
  };
}
