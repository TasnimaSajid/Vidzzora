import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Role } from '../enums';

/** What the JWT strategy puts on request.user. */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});
