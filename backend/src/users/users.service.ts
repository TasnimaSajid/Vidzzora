import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from './user.entity';
import { Plan } from '../plans/plan.entity';
import { isStarterPassword } from '../common/starter-accounts';
import { Role } from '../common/enums';

export const BCRYPT_ROUNDS = 12;

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly repo: Repository<User>,
    @InjectRepository(Plan) private readonly plans: Repository<Plan>,
  ) {}

  async create(name: string, email: string, password: string, role = Role.CREATOR): Promise<User> {
    const normalized = email.trim().toLowerCase();
    if (await this.repo.exist({ where: { email: normalized } })) {
      throw new ConflictException('An account with this email already exists.');
    }
    const user = this.repo.create({
      name: name.trim(),
      email: normalized,
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      role,
      planId: (await this.plans.findOne({ where: { isDefault: true } }))?.id ?? null,
    });
    const saved = await this.repo.save(user);
    return this.findById(saved.id);
  }

  /** Includes passwordHash and tokenVersion, for login only. */
  findForLogin(email: string): Promise<User | null> {
    return this.repo
      .createQueryBuilder('u')
      .addSelect(['u.passwordHash', 'u.tokenVersion'])
      .where('u.email = :email', { email: email.trim().toLowerCase() })
      .getOne();
  }

  /** Includes passwordHash and tokenVersion. Never send this to anybody. */
  findWithSecrets(id: string): Promise<User | null> {
    return this.repo.createQueryBuilder('u').addSelect(['u.passwordHash', 'u.tokenVersion']).where('u.id = :id', { id }).getOne();
  }

  async findById(id: string): Promise<User> {
    const user = await this.repo.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found.');
    return user;
  }

  async tokenVersion(id: string): Promise<{ version: number; isActive: boolean } | null> {
    const u = await this.repo
      .createQueryBuilder('u')
      .select(['u.id', 'u.isActive'])
      .addSelect('u.tokenVersion')
      .where('u.id = :id', { id })
      .getOne();
    return u ? { version: u.tokenVersion, isActive: u.isActive } : null;
  }

  /** Changes the password and ends every session, this one included. */
  async changePassword(id: string, current: string, next: string): Promise<void> {
    if (!(await this.passwordMatches(id, current))) throw new BadRequestException('Your current password is not right.');
    await this.setPassword(id, next);
  }

  async passwordMatches(id: string, password: string): Promise<boolean> {
    const u = await this.findWithSecrets(id);
    return u !== null && bcrypt.compare(password, u.passwordHash);
  }

  async setPassword(id: string, next: string, { confirmsEmail = false } = {}): Promise<void> {
    if (isStarterPassword(next)) throw new BadRequestException('That password is public: it is in the project files. Choose another one.');
    await this.repo.update({ id }, { passwordHash: await bcrypt.hash(next, BCRYPT_ROUNDS), ...(confirmsEmail ? { emailConfirmedAt: new Date() } : {}) });
    await this.bumpTokenVersion(id);
  }

  async confirmEmail(id: string): Promise<void> {
    await this.repo.update({ id }, { emailConfirmedAt: new Date() });
  }

  async bumpTokenVersion(id: string): Promise<void> {
    await this.repo.increment({ id }, 'tokenVersion', 1);
  }

  list(search?: string, role?: Role): Promise<User[]> {
    const qb = this.repo.createQueryBuilder('u').orderBy('u.createdAt', 'DESC');
    if (search) qb.andWhere('(u.name ILIKE :s OR u.email ILIKE :s)', { s: `%${search}%` });
    if (role) qb.andWhere('u.role = :role', { role });
    return qb.getMany();
  }

  async update(id: string, changes: Partial<Pick<User, 'role' | 'isActive' | 'name' | 'planId'>>): Promise<User> {
    const user = await this.findById(id);
    Object.assign(user, changes);
    await this.repo.save(user);
    if (changes.role !== undefined || changes.isActive === false) await this.bumpTokenVersion(id);
    return this.findById(id);
  }
}
