import { blankPrompt, checkScript, markBlank, namesTheBook, reviewTopic } from './script-rules';
import { Motion, SceneVisual, VideoFormat } from '../common/enums';

const scene = (index: number, over: Partial<Parameters<typeof checkScript>[0][number]> = {}) => ({
  index,
  narration: 'Two friends start saving on the same day and one ends up with far more money.',
  imagePrompt: 'two friends on a park bench at sunset',
  motion: [Motion.ZOOM_IN, Motion.PAN_LEFT, Motion.ZOOM_OUT][index % 3],
  visual: SceneVisual.AI_IMAGE,
  ...over,
});

describe('checkScript', () => {
  it('passes a clean script', () => {
    expect(checkScript([scene(1), scene(2), scene(3)])).toEqual([]);
  });

  it('needs at least 3 scenes', () => {
    expect(checkScript([scene(1)]).map((p) => p.rule)).toContain('scene-count');
  });

  it('flags narration that is too short', () => {
    const problems = checkScript([scene(1, { narration: 'Too short.' }), scene(2), scene(3)]);
    expect(problems).toEqual([expect.objectContaining({ scene: 1, rule: 'scene-size' })]);
  });

  it('asks for blank papers and screens in image prompts', () => {
    const problems = checkScript([scene(1, { imagePrompt: 'a man holding a cheque' }), scene(2), scene(3)]);
    expect(problems.map((p) => p.rule)).toEqual(['blank-objects']);
    expect(checkScript([scene(1, { imagePrompt: 'a man holding a blank, unmarked cheque' }), scene(2), scene(3)])).toEqual([]);
  });

  it('names the word that needs "blank and unmarked", using the engine word list', () => {
    const [p] = checkScript([scene(1, { imagePrompt: 'a man reading a thick book in an armchair' }), scene(2), scene(3)]);
    expect(p).toEqual(expect.objectContaining({ scene: 1, rule: 'blank-objects' }));
    expect(p.message).toContain('"book"');
    expect(p.fix).toBe('a man reading a thick blank, unmarked book in an armchair');
    expect(blankPrompt('a man opening an envelope beside a laptop', ['envelope', 'laptop'])).toBe(
      'a man opening a blank, unmarked envelope beside a blank, unmarked laptop',
    );
    expect(markBlank('a man reading a book')).toBe('a man reading a blank, unmarked book');
    expect(markBlank('a blank, unmarked book')).toBe('a blank, unmarked book');
    expect(markBlank('two friends on a bench')).toBe('two friends on a bench');
    // "blank" alone is not enough for the engine, so it is not enough here either.
    expect(checkScript([scene(1, { imagePrompt: 'a man reading a blank book' }), scene(2), scene(3)])).toHaveLength(1);
    expect(checkScript([scene(1, { imagePrompt: 'a man looking at a wall calendar' }), scene(2), scene(3)])).toHaveLength(1);
  });

  it('keeps scenes between 12 and 30 words, as the engine does', () => {
    const long = Array(31).fill('word').join(' ');
    expect(checkScript([scene(1, { narration: long }), scene(2), scene(3)]).map((p) => p.rule)).toEqual(['scene-size']);
  });

  it('flags a book review whose narration never names the requested book', () => {
    const frankl = [
      scene(1, { narration: "Viktor Frankl's Man's Search for Meaning begins in a camp where everything is taken from him except one thing." }),
      scene(2),
      scene(3),
    ];
    const review = { topic: 'tuesdays with morrrie', format: VideoFormat.BOOK_REVIEW };
    expect(checkScript(frankl, review).map((p) => p.rule)).toEqual(['right-book']);
    const morrie = [
      scene(1, { narration: 'Tuesdays with Morrie by Mitch Albom follows a sportswriter who visits his dying old teacher every single week.' }),
      scene(2),
      scene(3),
    ];
    expect(checkScript(morrie, review)).toEqual([]);
    // Only book reviews are checked.
    expect(checkScript(frankl, { topic: 'tuesdays with morrrie', format: VideoFormat.STORY })).toEqual([]);
    // The book named in the title wins over a vague topic.
    const vague = { topic: 'main theme of the book', title: 'tuesdays with morrrie', format: VideoFormat.BOOK_REVIEW };
    expect(checkScript(frankl, vague).map((p) => p.rule)).toEqual(['right-book']);
    expect(checkScript(morrie, vague)).toEqual([]);
    expect(reviewTopic(VideoFormat.BOOK_REVIEW, 'tuesdays with morrrie', 'main theme of the book')).toBe('The book "tuesdays with morrrie": main theme of the book');
    expect(reviewTopic(VideoFormat.BOOK_REVIEW, 'Atomic Habits', 'Atomic Habits in five ideas')).toBe('Atomic Habits in five ideas');
    expect(reviewTopic(VideoFormat.STORY, 'tuesdays with morrrie', 'main theme of the book')).toBe('main theme of the book');
    expect(namesTheBook('Atomic Habits summary', [{ narration: 'James Clear wrote Atomic Habits about tiny changes.' }])).toBe(true);
  });

  it('does not apply image rules to code slides', () => {
    expect(checkScript([scene(1, { visual: SceneVisual.CODE, imagePrompt: 'code on a screen' }), scene(2), scene(3)])).toEqual([]);
  });

  it('flags the same motion three times in a row', () => {
    const same = { motion: Motion.ZOOM_IN };
    const problems = checkScript([scene(1, same), scene(2, same), scene(3, same)]);
    expect(problems).toEqual([expect.objectContaining({ scene: 3, rule: 'motion-repeat' })]);
  });
});
