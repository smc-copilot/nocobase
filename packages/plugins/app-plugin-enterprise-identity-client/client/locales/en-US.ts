import type { LocaleResource } from '@nocobase/i18n';

const enUS = {
  login: {
    title: 'Sign in',
    description: 'Continue with your enterprise identity provider.',
    action: 'Sign in',
  },
  identity: {
    title: 'Enterprise identity',
    description: 'The person this account is bound to.',
    person: 'Person',
    deployment: 'Deployment',
    app: 'Application',
    status: 'Status',
    personRevision: 'Person revision',
    membershipRevision: 'Membership revision',
    unbound: 'This account is not bound to an enterprise person.',
    loadError: 'The binding status could not be loaded.',
    loading: 'Loading binding status.',
  },
};

/**
 * English is the source of truth for this plugin's locale shape.
 */
export type EnterpriseIdentityClientResource = LocaleResource<typeof enUS>;

export default enUS;
