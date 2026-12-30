import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { CreatePlanDto, UpdatePlanDto } from './plan.dto';
import { Plan } from './plan.entity';

export type PlanWithUsers = Plan & { userCount: number };

@Injectable()
export class PlansService {
  constructor(
    @InjectRepository(Plan) private readonly repo: Repository<Plan>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  /** Cheapest first, the default plan on top, each with how many creators are on it. */
  async list(): Promise<PlanWithUsers[]> {
    const plans = await this.repo.find({ order: { isDefault: 'DESC', priceCents: 'ASC', name: 'ASC' } });
    const rows: { plan_id: string; n: number }[] = await this.users.query(
      `SELECT plan_id, COUNT(*)::int AS n FROM users WHERE role = 'CREATOR' AND plan_id IS NOT NULL GROUP BY plan_id`,
    );
    const counts = new Map(rows.map((r) => [r.plan_id, r.n]));
    return plans.map((p) => ({ ...p, userCount: counts.get(p.id) ?? 0 }));
  }

  async get(id: string): Promise<Plan> {
    const p = await this.repo.findOne({ where: { id } });
    if (!p) throw new NotFoundException('Plan not found.');
    return p;
  }

  create(dto: CreatePlanDto): Promise<Plan> {
    return this.repo.save(this.repo.create({ ...dto, isDefault: false }));
  }

  async update(id: string, dto: UpdatePlanDto): Promise<Plan> {
    const p = await this.get(id);
    if (p.isDefault && dto.isActive === false) throw new BadRequestException('New users start on this plan, so it cannot be turned off.');
    if (p.isDefault && dto.priceCents) throw new BadRequestException('New users start on this plan, so it has to stay free.');
    const changes = Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined));
    return this.repo.save(Object.assign(p, changes));
  }

  async remove(id: string): Promise<Plan> {
    const p = await this.get(id);
    if (p.isDefault) throw new BadRequestException('New users start on this plan, so it cannot be deleted.');
    if (await this.users.exist({ where: { planId: id } })) throw new ConflictException('People are on this plan. Move them to another plan first, or turn it off.');
    await this.repo.delete({ id });
    return p;
  }
}
