import {
  defineAppRoutes,
  type AppClientRouteAuthz,
  type AppClientRouteContribution,
} from '@nocobase/app-client/plugins';
import {
  AppWindow,
  Building2,
  KeyRound,
  ScrollText,
  ShieldCheck,
  Shield,
  TriangleAlert,
  UserRound,
  Users,
} from 'lucide-react';

export const PERSONS_ROUTE_ID = '@nocobase/app-plugin-identity-hub:persons';
export const PERSON_DETAIL_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:personDetail';
export const PERSON_BASICS_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:personBasics';
export const PERSON_IDENTITIES_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:personIdentities';
export const PERSON_MEMBERSHIPS_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:personMemberships';
export const PERSON_AUDIT_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:personAudit';
export const PROVIDERS_ROUTE_ID = '@nocobase/app-plugin-identity-hub:providers';
export const PROVIDER_DETAIL_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:providerDetail';
export const ORGANIZATIONS_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:organizations';
export const APPS_ROUTE_ID = '@nocobase/app-plugin-identity-hub:apps';
export const APP_DETAIL_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:appDetail';
export const MEMBERSHIPS_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:memberships';
export const ADMISSION_DECISIONS_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:admissionDecisions';
export const AUDIT_ROUTE_ID = '@nocobase/app-plugin-identity-hub:audit';
export const CONFLICTS_ROUTE_ID = '@nocobase/app-plugin-identity-hub:conflicts';
export const ROLES_ROUTE_ID = '@nocobase/app-plugin-identity-hub:roles';
export const ASSIGNMENTS_ROUTE_ID =
  '@nocobase/app-plugin-identity-hub:assignments';
export const POLICIES_ROUTE_ID = '@nocobase/app-plugin-identity-hub:policies';

const settings = (
  id:
    | 'identityHub.persons'
    | 'identityHub.providers'
    | 'identityHub.identities'
    | 'identityHub.apps'
    | 'identityHub.memberships'
    | 'identityHub.audit'
    | 'identityHub.conflicts'
    | 'identityHub.admission'
    | 'identityHub.organizations'
    | 'identityHub.roles'
    | 'identityHub.assignments'
    | 'identityHub.policies',
  action: 'read' | 'manage' = 'read',
): AppClientRouteAuthz => ({
  resource: { type: 'settings', id },
  action,
});

const persons = settings('identityHub.persons');
const providers = settings('identityHub.providers');
const apps = settings('identityHub.apps');
const memberships = settings('identityHub.memberships');
const organizations = settings('identityHub.organizations');
const audit = settings('identityHub.audit');
const admission = settings('identityHub.admission');
const conflicts = settings('identityHub.conflicts');
const roles = settings('identityHub.roles');
const assignments = settings('identityHub.assignments');
const policies = settings('identityHub.policies');

/**
 * Primary navigation for the Identity Hub console. Each page checks a settings grant;
 * the server repeats that check on `/api/identityHub/*`.
 */
const routes: AppClientRouteContribution = defineAppRoutes([
  {
    name: 'persons',
    path: '/persons',
    auth: 'required',
    authz: persons,
    navigation: {
      order: 10,
      title: 'navigation.persons',
      description: 'navigation.personsDescription',
      icon: Users,
    },
    breadcrumb: { title: 'navigation.persons' },
    componentLoader: () => import('./pages/persons/list.js'),
    children: [
      {
        name: 'personDetail',
        path: ':personId',
        authz: persons,
        breadcrumb: { title: 'persons.detail' },
        presentation: { kind: 'child-page' },
        componentLoader: () => import('./pages/persons/detail.js'),
        children: [
          {
            name: 'personBasics',
            path: 'basics',
            authz: persons,
            breadcrumb: { title: 'persons.tabs.basics' },
            componentLoader: () => import('./pages/persons/basics.js'),
          },
          {
            name: 'personIdentities',
            path: 'identities',
            authz: persons,
            breadcrumb: { title: 'persons.tabs.identities' },
            componentLoader: () => import('./pages/persons/identities.js'),
          },
          {
            name: 'personMemberships',
            path: 'memberships',
            authz: persons,
            breadcrumb: { title: 'persons.tabs.memberships' },
            componentLoader: () => import('./pages/persons/memberships.js'),
          },
          {
            name: 'personAudit',
            path: 'audit',
            authz: persons,
            breadcrumb: { title: 'persons.tabs.audit' },
            componentLoader: () => import('./pages/persons/audit.js'),
          },
        ],
      },
    ],
  },
  {
    name: 'providers',
    path: '/providers',
    auth: 'required',
    authz: providers,
    navigation: {
      order: 20,
      title: 'navigation.providers',
      description: 'navigation.providersDescription',
      icon: KeyRound,
    },
    breadcrumb: { title: 'navigation.providers' },
    componentLoader: () => import('./pages/providers/list.js'),
    children: [
      {
        name: 'providerDetail',
        path: ':providerId',
        authz: providers,
        breadcrumb: { title: 'providers.detail' },
        presentation: { kind: 'child-page' },
        componentLoader: () => import('./pages/providers/detail.js'),
      },
    ],
  },
  {
    name: 'organizations',
    path: '/organizations',
    auth: 'required',
    authz: organizations,
    navigation: {
      order: 30,
      title: 'navigation.organizations',
      description: 'navigation.organizationsDescription',
      icon: Building2,
    },
    breadcrumb: { title: 'navigation.organizations' },
    componentLoader: () => import('./pages/organizations/page.js'),
  },
  {
    name: 'apps',
    path: '/apps',
    auth: 'required',
    authz: apps,
    navigation: {
      order: 40,
      title: 'navigation.apps',
      description: 'navigation.appsDescription',
      icon: AppWindow,
    },
    breadcrumb: { title: 'navigation.apps' },
    componentLoader: () => import('./pages/apps/list.js'),
    children: [
      {
        name: 'appDetail',
        path: ':appId',
        authz: apps,
        breadcrumb: { title: 'apps.detail' },
        presentation: { kind: 'child-page' },
        componentLoader: () => import('./pages/apps/detail.js'),
      },
    ],
  },
  {
    name: 'memberships',
    path: '/memberships',
    auth: 'required',
    authz: memberships,
    navigation: {
      order: 50,
      title: 'navigation.memberships',
      description: 'navigation.membershipsDescription',
      icon: UserRound,
    },
    breadcrumb: { title: 'navigation.memberships' },
    componentLoader: () => import('./pages/memberships/page.js'),
  },
  {
    name: 'roles',
    path: '/roles',
    auth: 'required',
    authz: roles,
    navigation: {
      order: 51,
      title: 'navigation.roles',
      description: 'navigation.rolesDescription',
      icon: Shield,
    },
    breadcrumb: { title: 'navigation.roles' },
    componentLoader: () => import('./pages/roles/page.js'),
  },
  {
    name: 'assignments',
    path: '/assignments',
    auth: 'required',
    authz: assignments,
    navigation: {
      order: 52,
      title: 'navigation.assignments',
      description: 'navigation.assignmentsDescription',
      icon: KeyRound,
    },
    breadcrumb: { title: 'navigation.assignments' },
    componentLoader: () => import('./pages/assignments/page.js'),
  },
  {
    name: 'policies',
    path: '/policies',
    auth: 'required',
    authz: policies,
    navigation: {
      order: 53,
      title: 'navigation.policies',
      description: 'navigation.policiesDescription',
      icon: ScrollText,
    },
    breadcrumb: { title: 'navigation.policies' },
    componentLoader: () => import('./pages/policies/page.js'),
  },
  {
    name: 'admissionDecisions',
    path: '/admission-decisions',
    auth: 'required',
    authz: admission,
    navigation: {
      order: 55,
      title: 'navigation.admission',
      description: 'navigation.admissionDescription',
      icon: ShieldCheck,
    },
    breadcrumb: { title: 'navigation.admission' },
    componentLoader: () => import('./pages/admission/page.js'),
  },
  {
    name: 'audit',
    path: '/audit',
    auth: 'required',
    authz: audit,
    navigation: {
      order: 60,
      title: 'navigation.audit',
      description: 'navigation.auditDescription',
      icon: ScrollText,
    },
    breadcrumb: { title: 'navigation.audit' },
    componentLoader: () => import('./pages/audit/page.js'),
  },
  {
    name: 'conflicts',
    path: '/conflicts',
    auth: 'required',
    authz: conflicts,
    navigation: {
      order: 70,
      title: 'navigation.conflicts',
      description: 'navigation.conflictsDescription',
      icon: TriangleAlert,
    },
    breadcrumb: { title: 'navigation.conflicts' },
    componentLoader: () => import('./pages/conflicts/page.js'),
  },
]);

export default routes;
