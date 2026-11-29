import type { EnterpriseIdentityClientResource } from './en-US.js';

const deDE: EnterpriseIdentityClientResource = {
  login: {
    title: 'Anmelden',
    description: 'Mit dem Identitätsanbieter des Unternehmens fortfahren.',
    action: 'Anmelden',
  },
  identity: {
    title: 'Unternehmensidentität',
    description: 'Die Person, an die dieses Konto gebunden ist.',
    person: 'Person',
    deployment: 'Bereitstellung',
    app: 'Anwendung',
    status: 'Status',
    personRevision: 'Personenrevision',
    membershipRevision: 'Mitgliedschaftsrevision',
    unbound: 'Dieses Konto ist an keine Unternehmensperson gebunden.',
    loadError: 'Der Bindungsstatus konnte nicht geladen werden.',
    loading: 'Bindungsstatus wird geladen.',
  },
};

export default deDE;
