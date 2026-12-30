/**
 * Sample data for the demo and the viva.
 *   npm run seed            fills an empty database
 *   npm run seed -- --reset empties every table first
 *
 * Demo accounts (with NODE_ENV=production this file refuses to run, and these passwords do not sign in):
 *   admin@vidzzora.local    / Admin@12345   (ADMIN)
 *   sara@vidzzora.local     / Creator@12345 (CREATOR)
 *   omar@vidzzora.local     / Creator@12345 (CREATOR)
 */
import 'reflect-metadata';
import * as bcrypt from 'bcrypt';
import { readFileSync } from 'fs';
import { join } from 'path';
import dataSource from './data-source';
import { User } from '../users/user.entity';
import { Plan } from '../plans/plan.entity';
import { StylePreset } from '../presets/style-preset.entity';
import { VideoProject } from '../projects/video-project.entity';
import { Scene } from '../projects/scene.entity';
import { Channel } from '../channels/channel.entity';
import { Schedule } from '../schedules/schedule.entity';
import { AuditLog } from '../audit/audit-log.entity';
import { AspectRatio, Motion, ProjectStatus, Role, SceneVisual } from '../common/enums';
import { STARTER_PASSWORDS } from '../common/starter-accounts';
import { BCRYPT_ROUNDS } from '../users/users.service';
import { BUILT_IN_PRESETS } from '../presets/built-in-presets';
import { STARTER_PRESETS } from '../presets/starter-presets';

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Sample accounts do not belong on a live site. Use deploy/admin.sh for the admin account.');
  const reset = process.argv.includes('--reset');
  await dataSource.initialize();
  const m = dataSource.manager;

  if (reset) {
    await m.query(
      'TRUNCATE audit_logs, publications, render_jobs, scenes, schedules, video_projects, channels, style_presets, users CASCADE',
    );
  } else if ((await m.count(User)) > 0) {
    console.log('The database already has users. Run "npm run seed -- --reset" to start over.');
    await dataSource.destroy();
    return;
  }

  const planId = (await m.findOneByOrFail(Plan, { isDefault: true })).id;
  const hash = (p: string) => bcrypt.hash(p, BCRYPT_ROUNDS);
  const [admin, sara, omar] = await m.save(User, [
    m.create(User, { name: 'Admin', email: 'admin@vidzzora.local', passwordHash: await hash(STARTER_PASSWORDS.admin), role: Role.ADMIN, planId, emailConfirmedAt: new Date() }),
    m.create(User, { name: 'Sara Khan', email: 'sara@vidzzora.local', passwordHash: await hash(STARTER_PASSWORDS.creator), planId, emailConfirmedAt: new Date() }),
    m.create(User, { name: 'Omar Ali', email: 'omar@vidzzora.local', passwordHash: await hash(STARTER_PASSWORDS.creator), planId, emailConfirmedAt: new Date() }),
  ]);

  const presets = await m.save(StylePreset, [...STARTER_PRESETS, ...BUILT_IN_PRESETS].map((p) => m.create(StylePreset, p)));
  const byName = (n: string) => presets.find((p) => p.name === n)!;

  // Sara: a finished-script money story built from vidforge's own 8-scene sample.
  const fixture = JSON.parse(
    readFileSync(join(__dirname, '../../../engine/tests/fixtures/sample_8_scenes/script.json'), 'utf8'),
  ) as { topic: string; structure: string; central_question: { text: string }; scenes: { section: string; narration: string; image_prompt: string; motion: Motion }[]; youtube: { description: string; tags: string[] } };

  const money = await m.save(
    VideoProject,
    m.create(VideoProject, {
      title: 'Why small savings grow faster than you expect',
      topic: fixture.topic,
      presetId: byName('Money Stories').id,
      ownerId: sara.id,
      targetMinutes: 1,
      structure: fixture.structure,
      centralQuestion: fixture.central_question.text,
      description: fixture.youtube.description,
      tags: fixture.youtube.tags,
      status: ProjectStatus.SCRIPTED,
    }),
  );
  await m.save(
    Scene,
    fixture.scenes.map((s, i) =>
      m.create(Scene, { index: i + 1, section: s.section, narration: s.narration, imagePrompt: s.image_prompt, motion: s.motion, projectId: money.id }),
    ),
  );

  // Sara: a stickman short, still a draft.
  await m.save(
    VideoProject,
    m.create(VideoProject, {
      title: 'What if you never slept again?',
      topic: 'What would happen to your body if you never slept again',
      presetId: byName('Stickman Shorts').id,
      aspect: AspectRatio.PORTRAIT,
      targetMinutes: 0.75,
      ownerId: sara.id,
    }),
  );

  // Omar: a code explainer with a code slide.
  const code = await m.save(
    VideoProject,
    m.create(VideoProject, {
      title: 'Recursion explained with one tiny function',
      topic: 'How recursion works, explained with a factorial function',
      presetId: byName('Code Explainer').id,
      ownerId: omar.id,
      targetMinutes: 1,
      structure: 'how-it-works',
      centralQuestion: 'How can a function call itself without running forever?',
      status: ProjectStatus.SCRIPTED,
    }),
  );
  await m.save(Scene, [
    m.create(Scene, { projectId: code.id, index: 1, section: 'hook', motion: Motion.ZOOM_IN, narration: 'Every time you open a folder inside a folder, your computer is quietly using the same trick we are about to learn.', imagePrompt: 'a cartoon laptop opening a folder that contains a smaller folder, which contains an even smaller folder' }),
    m.create(Scene, { projectId: code.id, index: 2, section: 'setup', motion: Motion.PAN_RIGHT, narration: 'The trick is called recursion: a function that solves a big problem by calling itself on a smaller one.', imagePrompt: 'a friendly robot handing a smaller copy of itself a smaller box' }),
    m.create(Scene, { projectId: code.id, index: 3, section: 'turn', motion: Motion.ZOOM_OUT, visual: SceneVisual.CODE, visualSource: 'function factorial(n) {\n  if (n <= 1) return 1;\n  return n * factorial(n - 1);\n}', narration: 'Here is factorial. If n is one or less, it stops. Otherwise it multiplies n by the factorial of n minus one.', imagePrompt: 'code slide' }),
    m.create(Scene, { projectId: code.id, index: 4, section: 'payoff', motion: Motion.PAN_LEFT, narration: 'That first line is the base case. Without it, the function would call itself forever, and that is the whole secret.', imagePrompt: 'a staircase of boxes ending at a single small glowing box at the bottom' }),
  ]);

  // Omar: a connected demo channel and a daily schedule.
  const channel = await m.save(
    Channel,
    m.create(Channel, { ownerId: omar.id, externalId: 'UCdemoOmar0001', title: 'Omar Codes (demo)', encryptedRefreshToken: null }),
  );
  await m.save(
    Schedule,
    m.create(Schedule, {
      name: 'Daily code tip',
      ownerId: omar.id,
      channelId: channel.id,
      presetId: byName('Code Explainer').id,
      timeOfDay: '18:00',
      timezone: 'Asia/Karachi',
      topics: ['How a for loop really works', 'What a hash map is, with a library analogy', 'Why Git branches are cheap'],
      isActive: false,
    }),
  );

  await m.save(AuditLog, [
    m.create(AuditLog, { actorId: admin.id, actorEmail: admin.email, action: 'SEED_LOADED', entityType: 'System', entityId: '-', details: { presets: presets.length } }),
  ]);

  console.log(`Seeded 3 users, ${presets.length} presets, 3 projects, 1 channel, 1 schedule.`);
  await dataSource.destroy();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
