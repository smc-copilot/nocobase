import type { EnterpriseIdentityClientResource } from './en-US.js';

const ptBR: EnterpriseIdentityClientResource = {
  login: {
    title: 'Entrar',
    description: 'Continue com o provedor de identidade da empresa.',
    action: 'Entrar',
  },
  identity: {
    title: 'Identidade empresarial',
    description: 'A pessoa vinculada a esta conta.',
    person: 'Pessoa',
    deployment: 'Implantação',
    app: 'Aplicação',
    status: 'Status',
    personRevision: 'Revisão da pessoa',
    membershipRevision: 'Revisão da associação',
    unbound: 'Esta conta não está vinculada a uma pessoa da empresa.',
    loadError: 'Não foi possível carregar o status do vínculo.',
    loading: 'Carregando o status do vínculo.',
  },
};

export default ptBR;
