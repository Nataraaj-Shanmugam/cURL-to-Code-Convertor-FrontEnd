import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { pruneEmptySections, useParsedCurlEditor } from '@/lib/hooks/useParsedCurlEditor';
import type { ParsedCurl } from '@/types/curl';

const request = (): ParsedCurl => ({
  method: 'POST',
  base_url: 'https://api.example.com',
  endpoint: '/users',
  headers: { Accept: 'application/json' },
  query_params: { page: '1', size: '10' },
  data: { name: 'Ann' },
});

const record = (parsed: ParsedCurl) => parsed as unknown as Record<string, unknown>;

describe('a section emptied by a delete is removed', () => {
  it('removes Headers when its only header is deleted, and closes it', () => {
    const { result } = renderHook(() => useParsedCurlEditor(request()));
    expect(result.current.openSections).toContain('headers');

    act(() => result.current.deleteSingle('headers.Accept'));

    expect('headers' in record(result.current.parsed)).toBe(false);
    expect(result.current.openSections).not.toContain('headers');
  });

  it('keeps a section that still has entries', () => {
    const { result } = renderHook(() => useParsedCurlEditor(request()));
    act(() => result.current.deleteSingle('query_params.page'));
    expect(result.current.parsed.query_params).toEqual({ size: '10' });
    expect(result.current.openSections).toContain('query_params');
  });

  it('removes a section emptied by deleting the selected entries', () => {
    const { result } = renderHook(() => useParsedCurlEditor(request()));
    act(() => {
      result.current.toggleSelect('query_params.page');
      result.current.toggleSelect('query_params.size');
    });
    act(() => result.current.deleteSelected());
    expect('query_params' in record(result.current.parsed)).toBe(false);
    expect(result.current.openSections).not.toContain('query_params');
    expect(result.current.parsed.headers).toEqual({ Accept: 'application/json' });
  });

  it('keeps an emptied JSON body, which can be the body to send', () => {
    const { result } = renderHook(() => useParsedCurlEditor(request()));
    act(() => result.current.deleteSingle('data.name'));
    expect(result.current.parsed.data).toEqual({});
  });

  it('brings the header back with its section on undo', () => {
    const { result } = renderHook(() => useParsedCurlEditor(request()));
    act(() => result.current.deleteSingle('headers.Accept'));
    act(() => result.current.undo());
    expect(result.current.parsed.headers).toEqual({ Accept: 'application/json' });
  });
});

describe('pruneEmptySections', () => {
  it('removes only empty known sections', () => {
    const root = {
      method: 'GET',
      headers: {},
      cookies: [],
      query_params: { a: '1' },
      data: {},
      custom: {},
    } as unknown as ParsedCurl;
    expect(pruneEmptySections(root, ['headers', 'cookies', 'query_params', 'data', 'custom', 'method'])).toEqual([
      'headers',
      'cookies',
    ]);
    expect(Object.keys(root)).toEqual(['method', 'query_params', 'data', 'custom']);
  });
});
