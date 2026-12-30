import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { AuditLog } from './audit-log.entity';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { AuditQueryDto } from './audit-query.dto';
import { Paginated } from '../common/dto/pagination.dto';

/** Used for changes made by the scheduler rather than a person. */
export const SYSTEM_ACTOR = { id: null, email: 'system' } as const;

/** Keys whose values must never reach the audit log. */
const SECRET_KEYS = /pass(word)?|token|secret|authorization|api[-_]?key|refresh/i;

export function scrubSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubSecrets);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[removed]' : scrubSecrets(v);
    }
    return out;
  }
  return value;
}

@Injectable()
export class AuditService {
  constructor(@InjectRepository(AuditLog) private readonly repo: Repository<AuditLog>) {}

  /**
   * Record a successful change. Pass the transaction's EntityManager when the
   * change runs in one, so the entry is saved only if the change commits.
   */
  async record(
    actor: AuthUser | typeof SYSTEM_ACTOR,
    action: string,
    entityType: string,
    entityId: string,
    details: Record<string, unknown> = {},
    manager?: EntityManager,
  ): Promise<AuditLog> {
    const repo = manager ? manager.getRepository(AuditLog) : this.repo;
    const entry = repo.create({
      actorId: actor.id,
      actorEmail: actor.email,
      action,
      entityType,
      entityId,
      details: scrubSecrets(details) as Record<string, unknown>,
    });
    return repo.save(entry);
  }

  async find(q: AuditQueryDto): Promise<Paginated<AuditLog>> {
    const qb = this.repo.createQueryBuilder('a').orderBy('a.createdAt', 'DESC');
    if (q.actorId) qb.andWhere('a.actor_id = :actorId', { actorId: q.actorId });
    if (q.action) qb.andWhere('a.action = :action', { action: q.action });
    if (q.entityType) qb.andWhere('a.entity_type = :entityType', { entityType: q.entityType });
    if (q.entityId) qb.andWhere('a.entity_id = :entityId', { entityId: q.entityId });
    if (q.from) qb.andWhere('a.created_at >= :from', { from: q.from });
    if (q.to) qb.andWhere('a.created_at <= :to', { to: q.to });
    if (q.search) qb.andWhere('(a.actor_email ILIKE :s OR a.action ILIKE :s)', { s: `%${q.search}%` });
    const [items, total] = await qb
      .skip((q.page - 1) * q.limit)
      .take(q.limit)
      .getManyAndCount();
    return { items, total, page: q.page, limit: q.limit };
  }
}
