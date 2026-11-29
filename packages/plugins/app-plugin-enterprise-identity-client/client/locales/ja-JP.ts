import type { EnterpriseIdentityClientResource } from './en-US.js';

const jaJP: EnterpriseIdentityClientResource = {
  login: {
    title: 'サインイン',
    description: '企業の ID プロバイダーで続行します。',
    action: 'サインイン',
  },
  identity: {
    title: '企業 ID',
    description: 'このアカウントに紐づく人物です。',
    person: '人物',
    deployment: 'デプロイ',
    app: 'アプリケーション',
    status: '状態',
    personRevision: '人物リビジョン',
    membershipRevision: 'メンバーシップリビジョン',
    unbound: 'このアカウントは企業の人物に紐づいていません。',
    loadError: '紐づけ状態を読み込めませんでした。',
    loading: '紐づけ状態を読み込んでいます。',
  },
};

export default jaJP;
