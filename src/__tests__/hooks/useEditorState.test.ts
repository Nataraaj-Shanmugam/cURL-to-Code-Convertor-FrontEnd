import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { parseBodyData, useEditorState } from '@/lib/hooks/useEditorState';
import { useParsedCurlEditor } from '@/lib/hooks/useParsedCurlEditor';
import { mockBodyObject, mockParsedCurl, mockParsedCurlStringBody } from '../fixtures/parsedCurl';
import type { ParsedCurl } from '@/types/curl';

describe('parseBodyData (normalisation)', () => {
  it('parses a JSON-object string body into an object', () => {
    expect(parseBodyData(mockParsedCurlStringBody as unknown as ParsedCurl).data).toEqual(mockBodyObject);
  });

  it('keeps a non-JSON string body as a string', () => {
    const form = { ...mockParsedCurl, data: 'a=1&b=2' } as unknown as ParsedCurl;
    expect(parseBodyData(form).data).toBe('a=1&b=2');
  });

  it('keeps a JSON body as text when a number would lose digits as a JavaScript number', () => {
    for (const body of [
      '{"id":12345678901234567890,"ratio":0.1}',
      '{"ids":[1,-9007199254740993]}',
      '{"amount":0.12345678901234567890}',
      '{"amount":10.0}',
      '{"n":1e2}',
      '{"b":1,"2":2}',
      '{"b":1,"\\u0032":2}',
    ]) {
      const parsed = { ...mockParsedCurl, data: body } as unknown as ParsedCurl;
      expect(parseBodyData(parsed).data).toBe(body);
    }
  });

  it('still parses a JSON body whose numbers fit a JavaScript number', () => {
    const parsed = { ...mockParsedCurl, data: '{"1":"a","id":9007199254740991,"ratio":0.1,"n":-2.5,"b":2}' } as unknown as ParsedCurl;
    expect(parseBodyData(parsed).data).toEqual({ id: 9007199254740991, ratio: 0.1, n: -2.5, 1: 'a', b: 2 });
  });

  it('keeps a JSON scalar string (not an object) as a string', () => {
    const scalar = { ...mockParsedCurl, data: '42' } as unknown as ParsedCurl;
    expect(parseBodyData(scalar).data).toBe('42');
  });

  it('is idempotent and does not mutate its input', () => {
    const input = structuredClone(mockParsedCurlStringBody) as unknown as ParsedCurl;
    const once = parseBodyData(input);
    expect(input.data).toBe(mockParsedCurlStringBody.data);
    expect(parseBodyData(once)).toEqual(once);
  });

  it('returns an empty object for undefined', () => {
    expect(parseBodyData(undefined)).toEqual({});
  });
});

describe('useEditorState original vs working copy', () => {
  it('normalises the original the same way as the working copy for a JSON-string body', () => {
    const { result } = renderHook(() => useEditorState(mockParsedCurlStringBody as unknown as ParsedCurl));
    expect(result.current.originalParsed.data).toEqual(mockBodyObject);
    expect(result.current.parsed).toEqual(result.current.originalParsed);
    expect(result.current.parsed).not.toBe(result.current.originalParsed);
    expect(result.current.isDirty).toBe(false);
  });

  it('is dirty after a change and clean again after undo', () => {
    const { result } = renderHook(() => useEditorState(mockParsedCurlStringBody as unknown as ParsedCurl));
    act(() => result.current.setParsed({ ...result.current.parsed, method: 'PUT' }));
    expect(result.current.isDirty).toBe(true);
    act(() => result.current.undo());
    expect(result.current.isDirty).toBe(false);
  });
});

describe('useParsedCurlEditor change tracking with a JSON-string body', () => {
  const setup = () => renderHook(() => useParsedCurlEditor(mockParsedCurlStringBody as unknown as ParsedCurl));

  it('is not dirty when nothing was edited', () => {
    const { result } = setup();
    expect(result.current.isDirty).toBe(false);
  });

  it('becomes dirty when a body field is deleted, and clean when it is restored via undo', () => {
    const { result } = setup();
    act(() => result.current.deleteSingle('data.name'));
    expect(result.current.isDirty).toBe(true);
    expect((result.current.parsed.data as Record<string, unknown>).name).toBeUndefined();
    act(() => result.current.undo());
    expect(result.current.isDirty).toBe(false);
  });

  it('becomes dirty when a body field is edited to a different value, not when set to the same value', () => {
    const { result } = setup();
    act(() => { void result.current.toggleEdit('data.name', 'John Doe'); });
    act(() => { void result.current.toggleEdit('data.name', 'John Doe'); });
    expect(result.current.isDirty).toBe(false);

    act(() => { void result.current.toggleEdit('data.name', 'John Doe'); });
    act(() => result.current.handleEditChange('data.name', 'Jane'));
    act(() => { void result.current.toggleEdit('data.name', 'John Doe'); });
    expect(result.current.isDirty).toBe(true);
    expect((result.current.parsed.data as Record<string, unknown>).name).toBe('Jane');
  });

  it('Reset restores the normalised body object (not the raw string) and clears dirty', () => {
    const { result } = setup();
    act(() => result.current.deleteSingle('data.email'));
    act(() => result.current.deleteSingle('data.address'));
    expect(result.current.isDirty).toBe(true);

    act(() => result.current.handleReset());
    expect(result.current.parsed.data).toEqual(mockBodyObject);
    expect(typeof result.current.parsed.data).toBe('object');
    expect(result.current.isDirty).toBe(false);
    expect(result.current.canUndo).toBe(false);
  });

  it('revertField restores a body field from the normalised original', () => {
    const { result } = setup();
    act(() => result.current.deleteSingle('data.name'));
    act(() => result.current.revertField('data.name'));
    expect(result.current.parsed.data).toEqual(mockBodyObject);
    expect(result.current.isDirty).toBe(false);
  });
});

describe('hidden data_raw (E2E-03, E2E-07)', () => {
  const withRaw = { ...mockParsedCurl, data: { user: 'a', password: '[REDACTED]' }, data_raw: '{"user":"a","password":"[REDACTED]"}' } as unknown as ParsedCurl;

  it('is kept in sync with the edited body and not counted as a redaction', async () => {
    const { countVisibleRedactions } = await import('@/lib/utils/redaction');
    const { result } = renderHook(() => useEditorState(withRaw));
    expect(countVisibleRedactions(result.current.parsed)).toBe(1);
    act(() => result.current.setParsed({ ...result.current.parsed, data: { user: 'a', password: 'new' } }));
    const record = result.current.parsed as unknown as Record<string, unknown>;
    expect(record.data_raw).toBe('{"user":"a","password":"new"}');
    expect(countVisibleRedactions(result.current.parsed)).toBe(0);
    expect(JSON.stringify(result.current.parsed)).not.toContain('[REDACTED]');
  });

  it('ignores a stale redacted data_raw when counting', async () => {
    const { countVisibleRedactions, countRedactions } = await import('@/lib/utils/redaction');
    const stale = { ...mockParsedCurl, data: { a: 1 }, data_raw: '[REDACTED]' } as unknown as ParsedCurl;
    expect(countRedactions(stale)).toBe(1);
    expect(countVisibleRedactions(stale)).toBe(0);
  });
});
