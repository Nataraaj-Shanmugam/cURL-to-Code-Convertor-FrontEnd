import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useParsedCurlEditor } from '@/lib/hooks/useParsedCurlEditor';
import { mockParsedCurl } from '../fixtures/parsedCurl';
import type { ParsedCurl } from '@/types/curl';

// There is no back end: body edits and deletes change the parsed request in the page only.
describe('body edits are local', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  afterEach(() => {
    fetchSpy.mockClear();
  });

  it('applies a body edit locally, with no network call', async () => {
    const { result } = renderHook(() => useParsedCurlEditor(mockParsedCurl as unknown as ParsedCurl));

    await act(async () => { await result.current.toggleEdit('data.name', 'John Doe'); });
    act(() => result.current.handleEditChange('data.name', 'Jane'));
    await act(async () => { await result.current.toggleEdit('data.name', 'John Doe'); });

    expect((result.current.parsed.data as Record<string, unknown>).name).toBe('Jane');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('applies a body delete locally, with no network call', () => {
    const { result } = renderHook(() => useParsedCurlEditor(mockParsedCurl as unknown as ParsedCurl));

    act(() => result.current.deleteSingle('data.address.zip'));

    expect((result.current.parsed.data as { address: Record<string, unknown> }).address.zip).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
