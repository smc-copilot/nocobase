import type { EnterpriseIdentityClientResource } from './en-US.js';

const frFR: EnterpriseIdentityClientResource = {
  login: {
    title: 'Se connecter',
    description: 'Continuer avec le fournisseur d’identité de l’entreprise.',
    action: 'Se connecter',
  },
  identity: {
    title: 'Identité d’entreprise',
    description: 'La personne liée à ce compte.',
    person: 'Personne',
    deployment: 'Déploiement',
    app: 'Application',
    status: 'Statut',
    personRevision: 'Révision de la personne',
    membershipRevision: 'Révision de l’appartenance',
    unbound: 'Ce compte n’est pas lié à une personne de l’entreprise.',
    loadError: 'Impossible de charger l’état du lien.',
    loading: 'Chargement de l’état du lien.',
  },
};

export default frFR;
