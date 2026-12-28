import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthUser } from '../decorators/current-user.decorator';

/** Everyone, admins included, may touch only their own records. */
export function assertOwner<T extends { ownerId: string }>(record: T | null, user: AuthUser, what: string): T {
  if (!record) throw new NotFoundException(`${what} not found.`);
  if (record.ownerId !== user.id) {
    throw new ForbiddenException(`You can only change your own ${what.toLowerCase()}s.`);
  }
  return record;
}
