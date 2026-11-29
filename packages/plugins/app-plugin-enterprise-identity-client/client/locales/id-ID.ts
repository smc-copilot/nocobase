import type { EnterpriseIdentityClientResource } from './en-US.js';

const idID: EnterpriseIdentityClientResource = {
  login: {
    title: 'Masuk',
    description: 'Lanjutkan dengan penyedia identitas perusahaan.',
    action: 'Masuk',
  },
  identity: {
    title: 'Identitas perusahaan',
    description: 'Orang yang terikat pada akun ini.',
    person: 'Orang',
    deployment: 'Penerapan',
    app: 'Aplikasi',
    status: 'Status',
    personRevision: 'Revisi orang',
    membershipRevision: 'Revisi keanggotaan',
    unbound: 'Akun ini belum terikat ke orang perusahaan.',
    loadError: 'Status ikatan tidak dapat dimuat.',
    loading: 'Memuat status ikatan.',
  },
};

export default idID;
