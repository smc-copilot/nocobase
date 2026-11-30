import EnterpriseDeploymentAccessProvider from './enterprise-deployment-access.js';
import EnterpriseDeploymentGateProvider from './enterprise-deployment-gate.js';
import EnterpriseDeploymentReleasesProvider from './enterprise-deployment-releases.js';
import NotificationManagementProvider from './notification-management.js';
import ReleasesAccessProvider from './releases-access.js';
import SubmissionProvider from './submission.js';
import type { ApplicationServiceProviderConstructor } from '@nocobase/app-server/application';

const serviceProviders: readonly ApplicationServiceProviderConstructor[] = [
  SubmissionProvider,
  NotificationManagementProvider,
  // Bind Releases into enterprise-deployment before that plugin's provider runs.
  EnterpriseDeploymentReleasesProvider,
  EnterpriseDeploymentGateProvider,
  ReleasesAccessProvider,
  EnterpriseDeploymentAccessProvider,
];

export default serviceProviders;
