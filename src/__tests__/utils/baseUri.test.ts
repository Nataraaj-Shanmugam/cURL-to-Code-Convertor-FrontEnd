import { describe, it, expect } from 'vitest';
import { withBaseUri } from '@/lib/utils/baseUri';

const method = `@Test
public void testGet_x() {
    RequestSpecification request = RestAssured.given();
    Response response = request.get("/posts/1");
}`;

describe('withBaseUri', () => {
  it('sets the base URI on the request itself', () => {
    const out = withBaseUri(method, 'https://jsonplaceholder.typicode.com');
    expect(out).toContain('RestAssured.given().baseUri("https://jsonplaceholder.typicode.com");');
    expect(out.match(/baseUri/g)).toHaveLength(1);
  });

  it('leaves the method alone when there is no base URL', () => {
    expect(withBaseUri(method, '')).toBe(method);
    expect(withBaseUri(method, '   ')).toBe(method);
    expect(withBaseUri(method, undefined)).toBe(method);
    expect(withBaseUri(method, null)).toBe(method);
  });

  it('does not set it twice', () => {
    const scoped = method.replace('given()', 'given().baseUri("https://a.com")');
    expect(withBaseUri(scoped, 'https://b.com')).toBe(scoped);
    const global = `RestAssured.baseURI = "https://a.com";\n${method}`;
    expect(withBaseUri(global, 'https://b.com')).toBe(global);
  });

  it('escapes the URL for a Java string', () => {
    const out = withBaseUri(method, 'https://a.com/"x"\\y');
    expect(out).toContain('baseUri("https://a.com/\\"x\\"\\\\y")');
  });

  it('leaves a note when there is no given() call to attach it to', () => {
    const out = withBaseUri('@Test\npublic void t() {}', 'https://a.com');
    expect(out).toContain('// NOTE: set the base URI for this request: https://a.com');
    expect(out).toContain('@Test');
  });
});
