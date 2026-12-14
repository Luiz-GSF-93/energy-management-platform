import {
  BadRequestException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { UsersService } from './users.service';

describe('UsersService organization-scoped reads', () => {
  const organizationId = 'org-a';
  const targetUserId = 'target-user';

  let responses: Record<string, Array<{ data: any; error: any }>>;
  let calls: Array<{
    table: string;
    select?: string;
    filters: Array<[string, any]>;
    inFilters: Array<[string, any[]]>;
  }>;
  let service: UsersService;

  function makeBuilder(table: string) {
    const call = {
      table,
      select: undefined as string | undefined,
      filters: [] as Array<[string, any]>,
      inFilters: [] as Array<[string, any[]]>,
    };

    const builder: any = {
      select: jest.fn((value: string) => {
        call.select = value;
        return builder;
      }),
      eq: jest.fn((field: string, value: any) => {
        call.filters.push([field, value]);
        return builder;
      }),
      in: jest.fn((field: string, value: any[]) => {
        call.inFilters.push([field, value]);
        return builder;
      }),
      then: (resolve: any, reject: any) => {
        calls.push(call);
        const result = responses[table]?.shift() ?? {
          data: null,
          error: null,
        };
        return Promise.resolve(result).then(resolve, reject);
      },
    };

    return builder;
  }

  beforeEach(() => {
    responses = {};
    calls = [];

    const client = {
      from: jest.fn((table: string) => makeBuilder(table)),
    };

    service = new UsersService(
      { getClient: () => client } as any,
      { logUserAffiliationChange: jest.fn() } as any,
    );
  });

  function validMembership(userId = targetUserId) {
    return {
      user_id: userId,
      organization_id: organizationId,
      role_id: 'role-a',
      affiliation_type: 'internal',
      status: 'active',
      invited_at: null,
      accepted_at: '2026-09-20T10:00:00.000Z',
      roles: {
        id: 'role-a',
        name: 'gestor',
        organization_id: organizationId,
        scope: 'organization',
      },
    };
  }

  function validProfile(userId = targetUserId) {
    return {
      user_id: userId,
      email: 'user@example.test',
      name: 'Example User',
      affiliation_type: 'internal',
    };
  }

  it('excludes legacy global administrators from tenant management without loading their profiles', async () => {
    const global = validMembership('platform-user');
    global.roles.name = 'admin_platform'; global.roles.scope = 'global';
    responses.organization_members = [{data: [global, validMembership()], error: null}];
    responses.user_profiles = [{data: [validProfile()], error: null}];
    const users = await service.findAll(organizationId);
    expect(users.map(user => user.userId)).toEqual([targetUserId]);
    expect(calls[1].inFilters).toEqual([['user_id', [targetUserId]]]);
  });

  it.each(['foreign-tenant', 'unknown-global-role', 'mismatched-id'])('still rejects malformed global membership: %s', async (kind) => {
    const global = validMembership('platform-user');
    global.roles.name = 'admin_platform'; global.roles.scope = 'global';
    if (kind === 'foreign-tenant') global.roles.organization_id = 'another-org';
    if (kind === 'unknown-global-role') global.roles.name = 'unexpected';
    if (kind === 'mismatched-id') global.roles.id = 'other-role';
    responses.organization_members = [{data: [global], error: null}];
    await expect(service.findAll(organizationId)).rejects.toThrow(InternalServerErrorException);
  });

  it('A — list starts from organization_members and scopes organization', async () => {
    responses.organization_members = [{ data: [], error: null }];

    await expect(service.findAll(organizationId)).resolves.toEqual([]);

    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe('organization_members');
    expect(calls[0].filters).toContainEqual([
      'organization_id',
      organizationId,
    ]);
  });

  it('B — empty list does not query profiles', async () => {
    responses.organization_members = [{ data: [], error: null }];

    await service.findAll(organizationId);

    expect(calls.map((call) => call.table)).toEqual([
      'organization_members',
    ]);
  });

  it('C — list bounds profile query to authorized IDs', async () => {
    responses.organization_members = [
      {
        data: [
          validMembership('user-a'),
          validMembership('user-b'),
        ],
        error: null,
      },
    ];
    responses.user_profiles = [
      {
        data: [validProfile('user-a'), validProfile('user-b')],
        error: null,
      },
    ];

    await service.findAll(organizationId);

    expect(calls[0].table).toBe('organization_members');
    expect(calls[1].table).toBe('user_profiles');
    expect(calls[1].inFilters).toEqual([
      ['user_id', ['user-a', 'user-b']],
    ]);
  });

  it('D — list composes safe response', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      { data: [validProfile()], error: null },
    ];

    await expect(service.findAll(organizationId)).resolves.toEqual([
      {
        userId: targetUserId,
        email: 'user@example.test',
        name: 'Example User',
        affiliationType: 'internal',
        membershipStatus: 'active',
        role: {
          id: 'role-a',
          name: 'gestor',
        },
        invitedAt: null,
        acceptedAt: '2026-09-20T10:00:00.000Z',
      },
    ]);
  });

  it('E — list fails closed on membership query error', async () => {
    responses.organization_members = [
      { data: null, error: { message: 'db error' } },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('F — list fails closed on profile query error', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      { data: null, error: { message: 'db error' } },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('G — list fails closed on missing profile', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [{ data: [], error: null }];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('user profile missing');
  });

  it('H — list fails closed on duplicate profile', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      {
        data: [validProfile(), validProfile()],
        error: null,
      },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('multiple user profiles');
  });

  it('I — list rejects unauthorized profile returned by data layer', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      {
        data: [validProfile(), validProfile('other-user')],
        error: null,
      },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('unauthorized user profile');
  });

  it('J — list fails closed on missing role', async () => {
    const membership = validMembership();
    membership.roles = null as any;

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('invalid organization role');

    expect(calls.map((call) => call.table)).toEqual([
      'organization_members',
    ]);
  });

  it('K — list fails closed on null role_id', async () => {
    const membership = validMembership();
    membership.role_id = null as any;

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('invalid organization membership');
  });

  it('L — list fails closed on role id mismatch', async () => {
    const membership = validMembership();
    membership.role_id = 'role-other';

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('invalid organization role');
  });

  it('M — list fails closed on role organization mismatch', async () => {
    const membership = validMembership();
    membership.roles.organization_id = 'org-b';

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('invalid organization role');
  });

  it('N — list fails closed on global role', async () => {
    const membership = validMembership();
    membership.roles.scope = 'global';

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('invalid organization role');
  });

  it('O — list fails closed on invalid affiliation', async () => {
    const profile = validProfile();
    const invalidMembership = {...validMembership(),affiliation_type:'invalid'};

    responses.organization_members = [
      { data: [invalidMembership], error: null },
    ];
    responses.user_profiles = [
      { data: [profile], error: null },
    ];

    await expect(
      service.findAll(organizationId),
    ).rejects.toThrow('Invalid organization affiliation');
  });

  it('P — read one queries membership before profile and scopes target + organization', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      { data: [validProfile()], error: null },
    ];

    await service.findOne(targetUserId, organizationId);

    expect(calls[0].table).toBe('organization_members');
    expect(calls[0].filters).toContainEqual([
      'user_id',
      targetUserId,
    ]);
    expect(calls[0].filters).toContainEqual([
      'organization_id',
      organizationId,
    ]);
    expect(calls[1].table).toBe('user_profiles');
  });

  it('Q — read one missing membership returns NotFound and performs no profile query', async () => {
    responses.organization_members = [{ data: [], error: null }];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(calls.map((call) => call.table)).toEqual([
      'organization_members',
    ]);
  });

  it('R — read one duplicate membership fails closed', async () => {
    responses.organization_members = [
      {
        data: [validMembership(), validMembership()],
        error: null,
      },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('multiple target memberships');
  });

  it('S — read one returns safe response', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      { data: [validProfile()], error: null },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).resolves.toEqual({
      userId: targetUserId,
      email: 'user@example.test',
      name: 'Example User',
      affiliationType: 'internal',
      membershipStatus: 'active',
      role: {
        id: 'role-a',
        name: 'gestor',
      },
      invitedAt: null,
      acceptedAt: '2026-09-20T10:00:00.000Z',
    });
  });

  it('T — read one fails closed on membership query error', async () => {
    responses.organization_members = [
      { data: null, error: { message: 'db error' } },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('U — read one fails closed on profile query error', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      { data: null, error: { message: 'db error' } },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('V — read one missing profile is integrity failure', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [{ data: [], error: null }];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('user profile missing');
  });

  it('W — read one duplicate profile is integrity failure', async () => {
    responses.organization_members = [
      { data: [validMembership()], error: null },
    ];
    responses.user_profiles = [
      {
        data: [validProfile(), validProfile()],
        error: null,
      },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('multiple user profiles');
  });

  it('X — read one malformed role fails closed', async () => {
    const membership = validMembership();
    membership.roles = null as any;

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('invalid organization role');
  });

  it('Y — read one role organization mismatch fails closed', async () => {
    const membership = validMembership();
    membership.roles.organization_id = 'org-b';

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('invalid organization role');
  });

  it('Z — read one global role fails closed', async () => {
    const membership = validMembership();
    membership.roles.scope = 'global';

    responses.organization_members = [
      { data: [membership], error: null },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('invalid organization role');
  });

  it('AA — read one invalid affiliation fails closed', async () => {
    const profile = validProfile();
    const invalidMembership = {...validMembership(),affiliation_type:'invalid'};

    responses.organization_members = [
      { data: [invalidMembership], error: null },
    ];
    responses.user_profiles = [
      { data: [profile], error: null },
    ];

    await expect(
      service.findOne(targetUserId, organizationId),
    ).rejects.toThrow('Invalid organization affiliation');
  });
});

describe('Organization invite resend', () => {
  const userId = 'a13ab026-da75-44ab-bde2-2116c0558fb0';
  const tenant = { organizationId: 'org', userId: 'admin', permissions: [] } as any;
  function fixture(identity: Record<string, unknown> = {}) {
    const invite = jest.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null });
    const lookup = jest.fn().mockResolvedValue({ data: { user: {
      id: userId, email: 'invite@example.test', invited_at: '2025-01-01T00:00:00Z', ...identity,
    } }, error: null });
    const service = new UsersService({ createAuthClient: () => ({
      auth: { admin: { getUserById: lookup, inviteUserByEmail: invite } },
    }) } as any, {} as any);
    const member = jest.spyOn(service, 'findOne').mockResolvedValue({
      email: 'invite@example.test', membershipStatus: 'active', role: { id: 'role' },
    } as any);
    const role = jest.spyOn(service, 'assertAssignable').mockResolvedValue(undefined as never);
    return { service, lookup, invite, member, role };
  }

  it('uses the saved organization identity and the existing first-access flow', async () => {
    const { service, invite, member, role } = fixture();
    await expect(service.resendInvite(userId, tenant)).resolves.toHaveProperty('message');
    expect(member).toHaveBeenCalledWith(userId, 'org');
    expect(role).toHaveBeenCalledWith('role', 'org', [], false);
    expect(invite).toHaveBeenCalledWith('invite@example.test', { redirectTo: expect.stringMatching(/\/auth\/accept-invite$/) });
  });

  it.each([{ email_confirmed_at: '2025-01-02T00:00:00Z' }, { invited_at: null }, { email: 'another@example.test' }])(
    'blocks an invalid or accepted invitation', async identity => {
      const { service, invite } = fixture(identity);
      await expect(service.resendInvite(userId, tenant)).rejects.toThrow();
      expect(invite).not.toHaveBeenCalled();
    },
  );

  it('blocks sending when the membership is inactive or outside the administrator role', async () => {
    const { service, invite, lookup, member, role } = fixture();
    member.mockResolvedValueOnce({ membershipStatus: 'inactive' } as any);
    await expect(service.resendInvite(userId, tenant)).rejects.toThrow();
    role.mockRejectedValueOnce(new Error('Role unavailable'));
    await expect(service.resendInvite(userId, tenant)).rejects.toThrow();
    expect(lookup).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
  });
});
