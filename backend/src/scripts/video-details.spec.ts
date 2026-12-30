import { VideoFormat } from '../common/enums';
import { basicDetails, chapterLines, composeDescription, DetailsRequest, parseDetails } from './video-details';

const req: DetailsRequest = {
  title: 'How the pyramids were built',
  topic: 'pyramids',
  format: VideoFormat.TIMELINE,
  isShort: false,
  description: 'A quick look at the pyramids.',
  tags: ['egypt'],
  scenes: [1, 2, 3, 4, 5].map((index) => ({ index, startSeconds: (index - 1) * 9.5, narration: 'n', label: index % 2 ? `PART ${index}` : null })),
};
const long = (words: number) => Array.from({ length: words }, (_, i) => `word${i}`).join(' ');
const starts = new Map(req.scenes.map((s) => [s.index, s.startSeconds]));

describe('chapterLines', () => {
  const chapters = (scenes: number[]) => scenes.map((scene) => ({ scene, title: `Part ${scene}` }));

  it('starts at 0:00 and keeps chapters at least 10 seconds apart', () => {
    expect(chapterLines(chapters([5, 1, 2, 3]), starts, 60)).toEqual(['0:00 Part 1', '0:19 Part 3', '0:38 Part 5']);
    expect(chapterLines(chapters([2, 3, 5]), starts, 60)[0]).toBe('0:00 Part 2');
  });

  it('gives none when YouTube would ignore them', () => {
    expect(chapterLines(chapters([1, 3]), starts, 60)).toEqual([]);
    expect(chapterLines(chapters([1, 3, 5]), starts, 45)).toEqual([]); // the last would be under 10 seconds
    expect(chapterLines(chapters([1, 3, 5]), new Map(), 0)).toEqual([]);
  });

  it('writes hours for long videos', () => {
    expect(chapterLines(chapters([1, 2, 3]), new Map([[1, 0], [2, 65], [3, 3725]]), 4000)).toEqual(['0:00 Part 1', '1:05 Part 2', '1:02:05 Part 3']);
  });
});

describe('parseDetails', () => {
  const good = {
    title: '"How Egypt moved two-ton blocks"',
    description: 'See how it was done without machines.\n\n0:00 Fake chapter\n#pyramids\nThe crews used <b>sledges</b> and water. ' + long(90),
    points: ['- How sledges worked', ''],
    callToAction: 'Which part surprised you? Subscribe for more on ancient Egypt.',
    chapters: [{ scene: 1, title: 'Start' }, { scene: 99, title: 'Not a scene' }],
    tags: ['#pyramids', 'ancient, egypt', 'x'.repeat(80)],
    hashtags: ['#ancient egypt', 'history!'],
    thumbnailText: 'NO MACHINES?',
  };

  it('cleans what the writer sends', () => {
    const d = parseDetails(good, req);
    expect(d.title).toBe('How Egypt moved two-ton blocks');
    expect(d.description).not.toMatch(/0:00|#|[<>]/);
    expect(d.chapters).toEqual([{ scene: 1, title: 'Start' }]);
    expect(d.tags[1]).toBe('ancient egypt');
    expect(d.tags[2]).toHaveLength(40);
    expect(d.points).toEqual(['How sledges worked']);
    expect(d.hashtags).toEqual(['ancientegypt', 'history']);
  });

  it('asks again when the description is short', () => {
    const brief = { ...good, description: long(50) };
    expect(() => parseDetails(brief, req)).toThrow('only 50 words');
    expect(parseDetails(brief, { ...req, isShort: true }).description).toBe(long(50));
  });

  it('keeps different tags within the limit of YouTube', () => {
    const tags = ['Egypt', 'egypt', ...Array.from({ length: 40 }, (_, i) => `ancient egypt pyramid building ${i}`)];
    const kept = parseDetails({ ...good, tags }, req).tags;
    expect(kept.filter((t) => t.toLowerCase() === 'egypt')).toEqual(['Egypt']);
    expect(kept.map((t) => `"${t}"`).join(',').length).toBeLessThanOrEqual(500);
    expect(kept.length).toBeGreaterThan(10);
  });

  it('refuses an empty answer, so the next writer gets a go', () => {
    expect(() => parseDetails({ title: 'x' }, req)).toThrow();
    expect(() => parseDetails(null, req)).toThrow();
  });
});

it('puts the description together in order', () => {
  const d = { ...parseDetails({
    title: 'How Egypt moved blocks', description: long(90), points: ['How sledges worked'], callToAction: 'Which part? Subscribe.', hashtags: ['egypt', 'history'],
  }, req) };
  expect(composeDescription(d, ['0:00 Start'], 'Music: X, CC BY 4.0')).toBe(
    `${long(90)}\n\nWhat you'll learn\n\u2022 How sledges worked\n\nTimeline\n0:00 Start\n\nWhich part? Subscribe.\n\nMusic: X, CC BY 4.0\n\n#egypt #history`,
  );
});

it('still gives a full description when no writer answers', () => {
  const scenes = req.scenes.map((s) => ({ ...s, narration: `Scene ${s.index} ${long(24)}.` }));
  const d = basicDetails({ ...req, scenes });
  const text = composeDescription(d, chapterLines(d.chapters, starts, 60), null);
  expect(text.split(/\s+/).length).toBeGreaterThan(120);
  expect(text).toContain('Timeline\n0:00 Part 1\n0:19 Part 3\n0:38 Part 5');
  expect(text).toMatch(/subscribe[^]*#egypt$/);
});
