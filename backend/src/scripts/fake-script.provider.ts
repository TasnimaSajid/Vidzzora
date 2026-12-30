import { Injectable } from '@nestjs/common';
import { SceneVisual, VideoFormat } from '../common/enums';
import { RewrittenScene, SceneRewriteRequest } from './scene-rewrite';
import { basicDetails, DetailsRequest, VideoDetails } from './video-details';
import {
  GeneratedScene,
  GeneratedScript,
  motionFor,
  sceneCountFor,
  ScriptProvider,
  ScriptRequest,
  STRUCTURES,
} from './script-provider';

/**
 * Offline stand-in for the LLM: writes a correctly shaped placeholder script
 * so the whole app can be demoed and tested without any API key.
 */
@Injectable()
export class FakeScriptProvider implements ScriptProvider {
  readonly name = 'fake';

  async rewriteScenes(req: SceneRewriteRequest): Promise<RewrittenScene[]> {
    return req.broken.map((s) => ({
      index: s.index,
      narration: `Scene ${s.index} about ${req.topic.split(/\s+/).slice(0, 6).join(' ')}, written again as placeholder narration that is now long enough for the demo.`,
      imagePrompt: `a simple scene that shows part ${s.index}, any papers or screens blank and unmarked`,
    }));
  }

  async writeDetails(req: DetailsRequest): Promise<VideoDetails> {
    return basicDetails(req);
  }

  async generate(req: ScriptRequest): Promise<GeneratedScript> {
    const count = sceneCountFor(req.targetMinutes);
    const sections = ['hook', 'hook', 'setup', 'turn', 'turn', 'payoff'];
    const scenes: GeneratedScene[] = [];
    for (let i = 0; i < count; i++) {
      const section = i === count - 1 ? 'payoff' : sections[Math.min(i, sections.length - 2)];
      const scene: GeneratedScene = {
        section,
        narration: `Part ${i + 1} of the story about ${req.topic}. This sentence is placeholder narration of about twenty words for the demo.`,
        imagePrompt: `a simple scene that shows part ${i + 1} of ${req.topic}, any papers or screens blank and unmarked`,
        motion: motionFor(i),
        visual: SceneVisual.AI_IMAGE,
      };
      if (req.format === VideoFormat.TIMELINE) {
        scene.timelineDate = String(1900 + i * 10);
        scene.timelineLabel = `Moment ${i + 1}`;
      }
      if (req.format === VideoFormat.EXPLAINER && i === 2) {
        scene.visual = SceneVisual.CODE;
        scene.visualSource = 'function add(a, b) {\n  return a + b;\n}';
      }
      if (req.format === VideoFormat.BOOK_REVIEW && i === 0) {
        scene.visual = SceneVisual.COVER;
        scene.visualSource = null; // ISBN goes here
      }
      scenes.push(scene);
    }
    return {
      title: req.topic.length > 90 ? req.topic.slice(0, 90) : req.topic,
      structure: STRUCTURES[req.format][0],
      centralQuestion: `What is really going on with ${req.topic}?`,
      description: `A video about ${req.topic}.`,
      tags: req.topic.toLowerCase().split(/\W+/).filter((w) => w.length > 3).slice(0, 8),
      scenes,
    };
  }
}
