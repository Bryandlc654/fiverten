import { emptyToNull, isOwnMediaUrl, isWebsiteUrl } from './url-rules';

describe('url-rules', () => {
  const previous = process.env.R2_PUBLIC_BASE_URL;
  beforeAll(() => {
    process.env.R2_PUBLIC_BASE_URL = 'https://media.example.net/';
  });
  afterAll(() => {
    process.env.R2_PUBLIC_BASE_URL = previous;
  });

  it.each([
    ['https://alkoreformas.com', true],
    ['alkoreformas.com', true],
    ['http://x.es/a?b=1', true],
    ['javascript:alert(1)', false],
    ['JavaScript:alert(1)', false],
    ['data:text/html,x', false],
    ['ftp://x.com', false],
    ['https://localhost', false],
    ['x y.com', false],
  ])('isWebsiteUrl(%s) = %s', (value, expected) => {
    expect(isWebsiteUrl(value)).toBe(expected);
  });

  it.each([
    ['https://media.example.net/organizations/a/logo/b.png', true],
    ['https://media.example.net.evil.com/x.png', false],
    ['https://evil.example/x.png', false],
    ['/api/media/files/3f8db511-7791-4e0d', true],
    ['/api/media/files/../../x', false],
    ['javascript:alert(1)', false],
  ])('isOwnMediaUrl(%s) = %s', (value, expected) => {
    expect(isOwnMediaUrl(value)).toBe(expected);
  });

  it('emptyToNull vacía solo las claves indicadas', () => {
    expect(emptyToNull({ phone: '  ', website: '', name: '' }, ['phone', 'website'])).toEqual({
      phone: null,
      website: null,
      name: '',
    });
  });
});
