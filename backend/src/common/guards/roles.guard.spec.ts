import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from './roles.guard';
import { Role } from '../enums';

const ctx = (role?: Role) =>
  ({
    getHandler: () => null,
    getClass: () => null,
    switchToHttp: () => ({ getRequest: () => ({ user: role ? { id: 'u', email: 'e', role } : undefined }) }),
  }) as unknown as ExecutionContext;

describe('RolesGuard', () => {
  const reflector = new Reflector();

  it('lets anyone through a route without @Roles', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    expect(new RolesGuard(reflector).canActivate(ctx(Role.CREATOR))).toBe(true);
  });

  it('blocks a creator from an admin route', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.ADMIN]);
    expect(() => new RolesGuard(reflector).canActivate(ctx(Role.CREATOR))).toThrow(ForbiddenException);
  });

  it('allows an admin', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue([Role.ADMIN]);
    expect(new RolesGuard(reflector).canActivate(ctx(Role.ADMIN))).toBe(true);
  });
});
