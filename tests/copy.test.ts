import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, UPDATE_LINE } from '../src/update/copy';

afterEach(() => vi.unstubAllGlobals());

describe('the update line', () => {
  it('is the one line the owner gives their bot', () => {
    expect(UPDATE_LINE).toBe('Update my Office from https://github.com/kungFuDOOM/office-kit');
  });
});

describe('copying text', () => {
  it('uses the clipboard API when it works', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText(UPDATE_LINE)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(UPDATE_LINE);
  });

  it('falls back to a hidden textarea when the clipboard API is missing', async () => {
    const field = fakeField();
    const execCommand = vi.fn(() => true);
    stubFallback(field, execCommand);
    expect(await copyText(UPDATE_LINE)).toBe(true);
    expect(field.value).toBe(UPDATE_LINE);
    expect(field.select).toHaveBeenCalled();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(field.remove).toHaveBeenCalled();
  });

  it('falls back when the clipboard API refuses', async () => {
    const writeText = vi.fn(async () => {
      throw new Error('denied');
    });
    const field = fakeField();
    const execCommand = vi.fn(() => true);
    stubFallback(field, execCommand, { clipboard: { writeText } });
    expect(await copyText(UPDATE_LINE)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(UPDATE_LINE);
    expect(execCommand).toHaveBeenCalledWith('copy');
  });
});

function fakeField() {
  return {
    value: '',
    style: {} as Record<string, string>,
    tabIndex: 0,
    setAttribute: vi.fn(),
    focus: vi.fn(),
    select: vi.fn(),
    setSelectionRange: vi.fn(),
    remove: vi.fn(),
  };
}

function stubFallback(
  field: ReturnType<typeof fakeField>,
  execCommand: ReturnType<typeof vi.fn>,
  navigator: object = {},
): void {
  vi.stubGlobal('navigator', navigator);
  vi.stubGlobal('document', {
    createElement: vi.fn(() => field),
    body: { appendChild: vi.fn() },
    execCommand,
  });
}
