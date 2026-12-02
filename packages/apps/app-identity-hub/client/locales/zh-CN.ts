import fileUi from '../extensions/nocobase-file-component-ui/locales/zh-CN.js';
import type { AppResource } from './en-US.js';
import systemZhCN from './system/zh-CN.js';

const zhCN: AppResource = {
  ...systemZhCN,
  ...fileUi,
  navigation: {
    ...systemZhCN.navigation,
  },
  settings: {
    ...systemZhCN.settings,
    usernameHint:
      '用于登录。3–30 个字符，可使用中文、字母、数字、下划线、点或连字符。',
    invalidUsername:
      '用户名须为 3–30 个字符，只能包含中文、字母、数字、下划线、点或连字符。',
    staleAttempt: '上一次提交没有完成，表单被锁住了。现已解除，请再提交一次。',
  },
  home: {
    ...systemZhCN.home,
    platform: 'Identity Hub',
    title: '企业身份',
    description: '管理人员、组织、身份源、应用成员关系、角色与授权。',
  },
};

export default zhCN;
