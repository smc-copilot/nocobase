import type { EnterpriseIdentityClientResource } from './en-US.js';

const zhCN: EnterpriseIdentityClientResource = {
  login: {
    title: '登录',
    description: '使用企业身份提供方继续。',
    action: '登录',
  },
  identity: {
    title: '企业身份',
    description: '此账号绑定的人员。',
    person: '人员',
    deployment: '部署',
    app: '应用',
    status: '状态',
    personRevision: '人员版本',
    membershipRevision: '成员版本',
    unbound: '此账号尚未绑定企业人员。',
    loadError: '无法加载绑定状态。',
    loading: '正在加载绑定状态。',
  },
};

export default zhCN;
