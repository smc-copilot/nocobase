import fileUi from '../extensions/nocobase-file-component-ui/locales/en-US.js';
import type { LocaleResource } from '@nocobase/i18n';

import systemEnUS from './system/en-US.js';

const enUS = {
  ...systemEnUS,
  ...fileUi,
  navigation: {
    ...systemEnUS.navigation,
  },
  settings: {
    ...systemEnUS.settings,
    usernameHint:
      'Used to sign in. 3–30 characters: letters in any language, digits, underscores, dots, or hyphens.',
    invalidUsername:
      'Username must be 3–30 characters: letters, digits, underscores, dots, or hyphens.',
    staleAttempt:
      'The previous attempt did not finish, so this form was locked. It is released now. Submit again.',
  },
  home: {
    ...systemEnUS.home,
    platform: 'Identity Center',
    title: 'Enterprise identity',
    description:
      'Manage persons, organizations, identity providers, and application memberships.',
  },
};

/**
 * The shape every locale of this application follows, derived from the English wording above.
 *
 * Anything a plugin does not translate falls back to this namespace, so a term defined here is reused everywhere
 * without each plugin repeating it.
 */
export type AppResource = LocaleResource<typeof enUS>;

export default enUS;
