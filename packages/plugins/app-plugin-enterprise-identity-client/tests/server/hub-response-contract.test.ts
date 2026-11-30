import { describe, expect, it } from 'vitest';

import {
  fetchMembershipStatus,
  resolvePerson,
} from '../../server/hub/resolve-client.js';

const hub = 'https://hub.example/main';
const deploymentKey = 'deployment-key';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Identity Hub resolve response contract', () => {
  it('keeps personId, revisions, deploymentId, and appId from the Hub payload', async () => {
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const person = await resolvePerson(
      {
        identityHubUrl: hub,
        deploymentKey,
        issuer: 'https://idp.example',
        subject: 'subject-1',
      },
      async (url, init) => {
        calls.push({ url: String(url), init });
        return json({
          data: {
            personId: 'person-1',
            personRevision: 3,
            version: 3,
            membershipRevision: 4,
            deploymentId: 'meeting-dev',
            appId: 'meeting',
            displayName: 'Ada Lovelace',
            email: 'ada@example.com',
            username: 'ada',
            employeeNo: 'E-1',
            mobile: null,
            organizationId: 'org-1',
            departmentId: 'dept-1',
            status: 'active',
          },
        });
      },
    );

    expect(person).toEqual({
      personId: 'person-1',
      personRevision: 3,
      membershipRevision: 4,
      deploymentId: 'meeting-dev',
      appId: 'meeting',
      displayName: 'Ada Lovelace',
      email: 'ada@example.com',
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(`${hub}/api/identityHub/resolve`);
    expect(
      new Headers(calls[0]?.init?.headers).get('x-identity-hub-deployment-key'),
    ).toBe(deploymentKey);
    expect(calls[0]?.init?.method).toBe('POST');
  });

  it('accepts version when personRevision is absent and ignores personVersion', async () => {
    const person = await resolvePerson(
      {
        identityHubUrl: hub,
        deploymentKey,
        issuer: 'https://idp.example',
        subject: 'subject-1',
      },
      async () =>
        json({
          data: {
            personId: 'person-1',
            version: 7,
            personVersion: 1,
            membershipRevision: 2,
            deploymentId: 'portal-prod',
            appId: 'enterprise-portal',
          },
        }),
    );

    expect(person).toMatchObject({
      personId: 'person-1',
      personRevision: 7,
      membershipRevision: 2,
      deploymentId: 'portal-prod',
      appId: 'enterprise-portal',
      displayName: 'person-1',
      email: null,
    });
  });

  it('prefers personRevision when version disagrees', async () => {
    const person = await resolvePerson(
      {
        identityHubUrl: `${hub}/api`,
        deploymentKey,
        issuer: 'https://idp.example',
        subject: 'subject-1',
      },
      async (url) => {
        expect(String(url)).toBe(`${hub}/api/identityHub/resolve`);
        return json({
          data: {
            personId: 'person-1',
            personRevision: 9,
            version: 1,
            membershipRevision: 2,
            deploymentId: 'meeting-dev',
            appId: 'meeting',
          },
        });
      },
    );

    expect(person.personRevision).toBe(9);
  });

  it('refuses a resolve body that omits the person or either revision', async () => {
    const bodies = [
      { data: { membershipRevision: 1, version: 1 } },
      { data: { personId: '', version: 1, membershipRevision: 1 } },
      { data: { personId: 'person-1', membershipRevision: 1 } },
      { data: { personId: 'person-1', version: 1 } },
      { personId: 'person-1', personRevision: 1, membershipRevision: 1 },
    ];
    for (const body of bodies) {
      await expect(
        resolvePerson(
          {
            identityHubUrl: hub,
            deploymentKey,
            issuer: 'https://idp.example',
            subject: 'subject-1',
          },
          async () => json(body),
        ),
      ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_HUB_RESPONSE' });
    }
  });
});

describe('Identity Hub membership-status response contract', () => {
  it('keeps personId, statuses, personVersion, and membershipRevision', async () => {
    const calls: { url: string; body: string }[] = [];
    const rows = await fetchMembershipStatus(
      {
        identityHubUrl: hub,
        deploymentKey,
        personIds: ['person-1', 'person-2'],
      },
      async (url, init) => {
        calls.push({ url: String(url), body: String(init?.body ?? '') });
        return json({
          data: [
            {
              personId: 'person-1',
              personStatus: 'active',
              membershipStatus: 'active',
              personVersion: 3,
              membershipRevision: 4,
              personRevision: 99,
              deploymentId: 'meeting-dev',
              appId: 'meeting',
            },
            {
              personId: 'person-2',
              personStatus: 'disabled',
              membershipStatus: 'revoked',
              personVersion: 8,
              membershipRevision: 1,
            },
          ],
        });
      },
    );

    expect(rows).toEqual([
      {
        personId: 'person-1',
        personStatus: 'active',
        membershipStatus: 'active',
        personVersion: 3,
        membershipRevision: 4,
      },
      {
        personId: 'person-2',
        personStatus: 'disabled',
        membershipStatus: 'revoked',
        personVersion: 8,
        membershipRevision: 1,
      },
    ]);
    expect(calls[0]?.url).toBe(`${hub}/api/identityHub/membership-status`);
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({
      personIds: ['person-1', 'person-2'],
    });
  });

  it('sends the deployment key and defaults missing status fields', async () => {
    const rows = await fetchMembershipStatus(
      {
        identityHubUrl: hub,
        deploymentKey,
        personIds: ['person-1'],
      },
      async (_url, init) => {
        expect(
          new Headers(init?.headers).get('x-identity-hub-deployment-key'),
        ).toBe(deploymentKey);
        expect(init?.method).toBe('POST');
        return json({
          data: [{ personId: 'person-1' }],
        });
      },
    );

    expect(rows).toEqual([
      {
        personId: 'person-1',
        personStatus: 'unknown',
        membershipStatus: 'none',
        personVersion: 0,
        membershipRevision: 0,
      },
    ]);
  });

  it('refuses a membership-status body that is not a data array', async () => {
    await expect(
      fetchMembershipStatus(
        {
          identityHubUrl: hub,
          deploymentKey,
          personIds: ['person-1'],
        },
        async () =>
          json({
            personId: 'person-1',
            personStatus: 'active',
            membershipStatus: 'active',
            personVersion: 1,
            membershipRevision: 1,
          }),
      ),
    ).rejects.toMatchObject({ reason: 'IDENTITY_CLIENT_HUB_RESPONSE' });
  });
});
