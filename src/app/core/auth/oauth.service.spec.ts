import { confirmationCode } from './oauth.service';

describe('confirmationCode', () => {
  it('gives the code that the site computes', async () => {
    // The same example as on the site: SignInTest.php.
    expect(await confirmationCode('c'.repeat(43))).toBe('166162');
  });
});
