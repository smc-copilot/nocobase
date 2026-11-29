import type { EnterpriseIdentityClientResource } from './en-US.js';

const esES: EnterpriseIdentityClientResource = {
  login: {
    title: 'Iniciar sesión',
    description: 'Continúa con el proveedor de identidad de la empresa.',
    action: 'Iniciar sesión',
  },
  identity: {
    title: 'Identidad empresarial',
    description: 'La persona vinculada a esta cuenta.',
    person: 'Persona',
    deployment: 'Despliegue',
    app: 'Aplicación',
    status: 'Estado',
    personRevision: 'Revisión de la persona',
    membershipRevision: 'Revisión de la membresía',
    unbound: 'Esta cuenta no está vinculada a una persona de la empresa.',
    loadError: 'No se pudo cargar el estado del vínculo.',
    loading: 'Cargando el estado del vínculo.',
  },
};

export default esES;
