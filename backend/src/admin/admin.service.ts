import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Role } from '../common/enums';
import { User } from '../users/user.entity';
import { UsersService } from '../users/users.service';

export interface Overview {
  creators: number;
  newThisWeek: number;
  activeThisMonth: number;
  videosMade: number;
  videosMadeThisMonth: number;
  videosPosted: number;
  /** Videos that are stopped right now. */
  failed: number;
  signupsByDay: { day: string; count: number }[];
  recentFailures: { at: Date; ownerEmail: string; style: string; reason: string }[];
  /** Work the admin account still holds from before it became the owner's account. */
  mine: { videos: number; channels: number; schedules: number };
}

/** What the product's owner sees and does across every account. Never opens a creator's video. */
@Injectable()
export class AdminService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  async overview(user: AuthUser): Promise<Overview> {
    const [[counts], signupsByDay, recentFailures, mine] = await Promise.all([
      this.db.query(`
        SELECT
          (SELECT COUNT(*)::int FROM users WHERE role = 'CREATOR') AS "creators",
          (SELECT COUNT(*)::int FROM users WHERE role = 'CREATOR' AND created_at > now() - interval '7 days') AS "newThisWeek",
          (SELECT COUNT(DISTINCT owner_id)::int FROM video_projects WHERE NOT is_test AND created_at >= date_trunc('month', now())) AS "activeThisMonth",
          (SELECT COUNT(*)::int FROM video_projects WHERE NOT is_test AND status IN ('READY', 'PUBLISHED')) AS "videosMade",
          (SELECT COUNT(DISTINCT j.project_id)::int FROM render_jobs j JOIN video_projects p ON p.id = j.project_id
             WHERE NOT p.is_test AND j.state = 'done' AND j.finished_at >= date_trunc('month', now())) AS "videosMadeThisMonth",
          (SELECT COUNT(*)::int FROM publications WHERE status = 'PUBLISHED') AS "videosPosted",
          (SELECT COUNT(*)::int FROM video_projects WHERE NOT is_test AND status = 'FAILED') AS "failed"`),
      this.db.query(`
        SELECT to_char(d, 'YYYY-MM-DD') AS "day", COUNT(u.id)::int AS "count"
        FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') d
        LEFT JOIN users u ON u.role = 'CREATOR' AND u.created_at >= d AND u.created_at < d + interval '1 day'
        GROUP BY d ORDER BY d`),
      this.db.query(`
        SELECT COALESCE(j.finished_at, j.created_at) AS "at", u.email AS "ownerEmail", s.name AS "style", COALESCE(j.error, 'No reason was saved.') AS "reason"
        FROM render_jobs j
        JOIN video_projects p ON p.id = j.project_id
        JOIN users u ON u.id = p.owner_id
        JOIN style_presets s ON s.id = p.preset_id
        WHERE j.state = 'failed' AND NOT p.is_test
        ORDER BY 1 DESC LIMIT 5`),
      this.holdings(user.id),
    ]);
    return { ...counts, signupsByDay, recentFailures, mine };
  }

  /** Every account with its plan and how much it has made. */
  async listUsers(search?: string, role?: Role) {
    const users = await this.users.list(search, role);
    const rows: { owner_id: string; month: number; total: number }[] = await this.db.query(
      `SELECT owner_id, COUNT(*) FILTER (WHERE created_at >= date_trunc('month', now()))::int AS month, COUNT(*)::int AS total
       FROM video_projects WHERE NOT is_test GROUP BY owner_id`,
    );
    const by = new Map(rows.map((r) => [r.owner_id, r]));
    return users.map((u) => ({ ...u, videosThisMonth: by.get(u.id)?.month ?? 0, videosTotal: by.get(u.id)?.total ?? 0 }));
  }

  private async holdings(userId: string): Promise<Overview['mine']> {
    const [row] = await this.db.query(
      `SELECT (SELECT COUNT(*)::int FROM video_projects WHERE owner_id = $1 AND NOT is_test) AS "videos",
              (SELECT COUNT(*)::int FROM channels WHERE owner_id = $1) AS "channels",
              (SELECT COUNT(*)::int FROM schedules WHERE owner_id = $1) AS "schedules"`,
      [userId],
    );
    return row;
  }

  /**
   * Hands the admin's own videos, channels and schedules to a creator account, all or nothing. The
   * Cloudflare account goes along too, unless that creator has connected their own. A cloned voice
   * stays: its owner agreed to it for themselves only.
   */
  async handOver(actor: AuthUser, toUserId: string): Promise<Overview['mine']> {
    const to = await this.db.getRepository(User).findOne({ where: { id: toUserId } });
    if (!to) throw new NotFoundException('User not found.');
    if (to.role !== Role.CREATOR || !to.isActive) throw new BadRequestException('Pick a creator account that can sign in.');
    const moved = await this.holdings(actor.id);
    await this.db.transaction(async (m) => {
      await m.query(`UPDATE channels SET owner_id = $2 WHERE owner_id = $1`, [actor.id, to.id]);
      await m.query(`UPDATE schedules SET owner_id = $2 WHERE owner_id = $1`, [actor.id, to.id]);
      await m.query(`UPDATE video_projects SET owner_id = $2 WHERE owner_id = $1 AND NOT is_test`, [actor.id, to.id]);
      await m.query(`UPDATE image_accounts SET user_id = $2 WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM image_accounts WHERE user_id = $2)`, [actor.id, to.id]);
      await this.audit.record(actor, 'WORK_HANDED_OVER', 'User', to.id, { to: to.email, ...moved }, m);
    });
    return moved;
  }
}
