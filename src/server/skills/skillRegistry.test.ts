import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BUILTIN_SKILLS,
  MAX_SKILL_TOKENS,
  MAX_SKILLS_PER_TURN,
  MIN_SKILL_TOKENS,
  estimateSkillTokens,
  formatSelectedSkillsForPrompt,
  selectSkillsForRequest
} from './skillRegistry.ts';

test('built-in skills stay within the compact token budget', () => {
  assert.equal(BUILTIN_SKILLS.length, 6);
  for (const skill of BUILTIN_SKILLS) {
    const tokens = estimateSkillTokens(skill.instructions);
    assert.ok(
      tokens >= MIN_SKILL_TOKENS && tokens <= MAX_SKILL_TOKENS,
      `${skill.id} estimated ${tokens} tokens`
    );
    assert.ok(skill.license.length > 0);
    assert.ok(skill.triggers.length > 0);
  }
});

test('selectSkillsForRequest returns the top 1-2 skills for each intent', () => {
  const ui = selectSkillsForRequest({
    domain: 'ui_design_frontend',
    prompt: 'design a dashboard navbar with accessible contrast',
    needsImageGen: false,
    hasCode: false
  });
  assert.deepEqual(
    ui.map((skill) => skill.id).sort(),
    ['react-best-practices', 'web-design-guidelines']
  );

  const backend = selectSkillsForRequest({
    domain: 'coding_backend',
    prompt: 'fix API auth validation on the Express endpoint',
    needsImageGen: false,
    hasCode: true
  });
  assert.equal(backend.length <= MAX_SKILLS_PER_TURN, true);
  assert.equal(backend.some((skill) => skill.id === 'backend-security' || skill.id === 'systematic-debugging'), true);

  const debug = selectSkillsForRequest({
    domain: 'coding_backend',
    prompt: 'debug this stack trace and failing unit test',
    needsImageGen: false,
    hasCode: true
  });
  assert.equal(debug[0]?.id, 'systematic-debugging');

  const image = selectSkillsForRequest({
    domain: 'fast_chat',
    prompt: 'generate an image of the Dhaka skyline at sunset',
    needsImageGen: true,
    hasCode: false
  });
  assert.equal(image[0]?.id, 'image-prompt-craft');
  assert.equal(image.length <= MAX_SKILLS_PER_TURN, true);

  const assistant = selectSkillsForRequest({
    domain: 'fast_chat',
    prompt: 'Hi, good morning!',
    needsImageGen: false,
    hasCode: false
  });
  assert.deepEqual(
    assistant.map((skill) => skill.id),
    ['assistant-execution']
  );
});

test('selectSkillsForRequest never injects more than two skills', () => {
  const selected = selectSkillsForRequest({
    domain: 'ui_design_frontend',
    prompt: 'debug the React dashboard UI, fix the API error, and generate an image of Dhaka',
    needsImageGen: true,
    hasCode: true
  });
  assert.equal(selected.length <= MAX_SKILLS_PER_TURN, true);
  const prompt = formatSelectedSkillsForPrompt(selected);
  for (const skill of BUILTIN_SKILLS) {
    if (!selected.some((item) => item.id === skill.id)) {
      assert.equal(prompt.includes(`Loaded skill ${skill.id}`), false);
    }
  }
});
