import { describe, it, expect } from 'vitest';
import { detectDataFormat, getDataFormatLabel, getDataFormatDescription } from '@/lib/utils/dataFormatDetector';
import type { ParsedCurl } from '@/types/curl';

const pc = (o: Record<string, unknown>) => o as unknown as ParsedCurl;

describe('detectDataFormat (table)', () => {
  it.each([
    ['json content type', { headers: { 'Content-Type': 'application/json; charset=utf-8' } }, 'json'],
    ['vendor +json', { headers: { 'content-type': 'application/vnd.api+json' } }, 'json'],
    ['ld+json', { headers: { 'content-type': 'application/ld+json' } }, 'json'],
    ['text/json', { headers: { 'CONTENT-TYPE': 'text/json' } }, 'json'],
    ['xml content type', { headers: { 'content-type': 'application/xml' } }, 'xml'],
    ['text/xml', { headers: { 'content-type': 'text/xml' } }, 'xml'],
    ['soap+xml', { headers: { 'content-type': 'application/soap+xml' } }, 'xml'],
    ['xhtml+xml', { headers: { 'content-type': 'application/xhtml+xml' } }, 'xml'],
    ['rss', { headers: { 'content-type': 'application/rss+xml' } }, 'xml'],
    ['atom', { headers: { 'content-type': 'application/atom+xml' } }, 'xml'],
    ['xml declaration body', { data: '<?xml version="1.0"?><a/>' }, 'xml'],
    ['tag body with closing tag', { data: '<a>x</a>' }, 'xml'],
    ['self-closing body', { data: '<a/>' }, 'xml'],
    ['bare tag is not xml', { data: '<a>' }, 'json'],
    ['html doctype is not xml', { data: '<!DOCTYPE html><html></html>' }, 'json'],
    ['html element is not xml', { data: '<html><body></body></html>' }, 'json'],
    ['json object body', { data: '  {"a":1}  ' }, 'json'],
    ['json array body', { data: '[1]' }, 'json'],
    ['templated json (does not parse)', { data: '{{body}}' }, 'json'],
    ['object body', { data: { a: 1 } }, 'json'],
    ['raw_data xml', { raw_data: '<a></a>' }, 'xml'],
    ['raw_data json', { raw_data: '{"a":1}' }, 'json'],
    ['object body with raw_data present does not count by itself', { data: { a: 1 }, raw_data: 'plain', url: 'https://x/soap' }, 'xml'],
    ['json header + xml body', { headers: { 'content-type': 'application/json' }, data: '<a/>' }, 'both'],
    ['xml header + json body', { headers: { 'content-type': 'text/xml' }, data: '{}' }, 'both'],
    ['accept json adds json', { headers: { accept: 'application/json' } }, 'json'],
    ['accept xml adds xml', { headers: { Accept: 'application/xml' } }, 'xml'],
    ['accept xml + json body', { headers: { accept: 'text/xml' }, data: '{"a":1}' }, 'both'],
    ['accept json + xml body', { headers: { accept: 'application/json' }, data: '<a/>' }, 'both'],
    ['url .xml', { url: 'https://x/feed.xml' }, 'xml'],
    ['url /xml', { url: 'https://x/xml/get' }, 'xml'],
    ['url .json', { url: 'https://x/a.json' }, 'json'],
    ['url /api/', { url: 'https://x/api/users' }, 'json'],
    ['url soap', { url: 'https://x/SOAPService' }, 'xml'],
    ['url wsdl', { url: 'https://x/svc?wsdl' }, 'xml'],
    ['url /rest/', { url: 'https://x/rest/users' }, 'json'],
    ['soapaction header', { url: 'https://x/z', headers: { SOAPAction: 'urn:x' } }, 'xml'],
    ['nothing at all', {}, 'json'],
    ['empty soapaction header does not count', { headers: { soapaction: '' } }, 'json'],
    ['empty body string', { data: '' }, 'json'],
    ['whitespace body', { data: '   ' }, 'json'],
  ])('%s -> %s', (_n, parsed, expected) => {
    expect(detectDataFormat(pc(parsed))).toBe(expected);
  });
  it('labels and descriptions exist for every format', () => {
    expect([getDataFormatLabel('json'), getDataFormatLabel('xml'), getDataFormatLabel('both')]).toEqual(['JSON', 'XML', 'JSON + XML']);
    expect(getDataFormatDescription('json')).toContain('Jackson');
    expect(getDataFormatDescription('xml')).toContain('JAXB');
    expect(getDataFormatDescription('both')).toContain('Jackson');
    expect(getDataFormatDescription('both')).toContain('JAXB');
  });
});
