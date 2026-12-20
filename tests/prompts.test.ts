import { describe, expect, it } from 'vitest';
import {
  PromptParseError,
  buildBatchPrompt,
  buildRefinePrompt,
  extractJson,
  parseBatchOutput,
  parseRefineOutput,
} from '@/shared/prompts';

describe('prompts', () => {
  it('builds a batch prompt with rules, context and JSON items', () => {
    const prompt = buildBatchPrompt(
      [
        { id: 'a', text: 'hola ⟦1⟧' },
        { id: 'b', text: 'adios' },
      ],
      ['hey there'],
    );
    expect(prompt.system).toContain('JSON');
    expect(prompt.system).toContain('⟦1⟧');
    expect(prompt.system.toLowerCase()).toContain('idiomatic');
    expect(prompt.user).toContain('hey there');
    expect(prompt.user).toContain('"id":"a"');
    expect(prompt.user).toContain('"text":"adios"');
  });

  it('limits context to six lines and drops blanks', () => {
    const prompt = buildBatchPrompt([{ id: 'a', text: 'hola' }], ['one', '', 'two', 'three', 'four', 'five', 'six', 'seven']);
    expect(prompt.user).toContain('five');
    expect(prompt.user).not.toContain('seven');
  });

  it('builds a refine prompt for a single message', () => {
    const prompt = buildRefinePrompt('hola amigos', ['context line']);
    expect(prompt.system).toContain('JSON');
    expect(prompt.user).toContain('hola amigos');
    expect(prompt.user).toContain('context line');
    expect(prompt.system).toContain('"en"');
  });

  it('parses a fenced batch response and keeps only valid items', () => {
    const raw =
      '```json\n{"items":[{"id":"a","en":"hello","lang":"ES","note":" casual "},{"id":"b","en":""},{"id":"zzz","en":"unknown"}]}\n```';
    const parsed = parseBatchOutput(raw, [
      { id: 'a', text: 'hola' },
      { id: 'b', text: 'adios' },
    ]);
    expect(parsed.ok).toEqual([{ id: 'a', en: 'hello', lang: 'es', note: 'casual' }]);
    expect(parsed.failedIds).toEqual(['b']);
    expect(parsed.error).toBeUndefined();
  });

  it('accepts a bare JSON array and numeric ids', () => {
    const parsed = parseBatchOutput('[{"id":1,"en":"hello","translation":"ignored"}]', [{ id: '1', text: 'hola' }]);
    expect(parsed.ok).toEqual([{ id: '1', en: 'hello' }]);
    expect(parsed.failedIds).toEqual([]);
  });

  it('drops duplicate ids and text outside JSON fences', () => {
    const raw = 'Sure! {"items":[{"id":"a","en":"first"},{"id":"a","en":"second"}]} Hope that helps.';
    const parsed = parseBatchOutput(raw, [{ id: 'a', text: 'hola' }]);
    expect(parsed.ok.map((item) => item.en)).toEqual(['first']);
  });

  it('reports invalid JSON and invalid shapes without throwing', () => {
    expect(parseBatchOutput('not json at all', [{ id: 'a', text: 'x' }])).toEqual({
      ok: [],
      failedIds: ['a'],
      error: 'invalid-json',
    });
    expect(parseBatchOutput('{"nope":true}', [{ id: 'a', text: 'x' }])).toEqual({
      ok: [],
      failedIds: ['a'],
      error: 'invalid-shape',
    });
  });

  it('extracts JSON from prose with arrays and objects', () => {
    expect(extractJson('here you go: [{"id":"a"}] thanks')).toEqual([{ id: 'a' }]);
    expect(extractJson('result: {"en":"hi"} done')).toEqual({ en: 'hi' });
  });

  it('parses a refine response, with a translation alias', () => {
    expect(parseRefineOutput('{"en":"Hello friend","lang":"es","note":" informal "}')).toEqual({
      en: 'Hello friend',
      lang: 'es',
      note: 'informal',
    });
    expect(parseRefineOutput('```json\n{"translation":"Hello"}\n```')).toEqual({ en: 'Hello' });
  });

  it('throws PromptParseError on garbage refine output', () => {
    expect(() => parseRefineOutput('no json here')).toThrow(PromptParseError);
    expect(() => parseRefineOutput('{"en":""}')).toThrow(PromptParseError);
    expect(() => parseRefineOutput('{"foo":"bar"}')).toThrow(PromptParseError);
  });
});
