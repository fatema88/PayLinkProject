import { jest } from '@jest/globals';

jest.unstable_mockModule('dotenv/config', () => ({}));

const originalJwtSecret = process.env['JWT_SECRET'];
const originalFingerprintSecret =
  process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];

describe('AppModule fingerprint secret configuration', () => {
  afterEach(() => {
    restoreEnvironmentVariable('JWT_SECRET', originalJwtSecret);
    restoreEnvironmentVariable(
      'BILL_INQUIRY_FINGERPRINT_SECRET',
      originalFingerprintSecret,
    );
  });

  it('fails app configuration when the fingerprint secret is missing', async () => {
    process.env['JWT_SECRET'] = 'valid-test-jwt-secret-with-32-bytes';
    delete process.env['BILL_INQUIRY_FINGERPRINT_SECRET'];

    await expect(importAppModule()).rejects.toThrow(
      'BILL_INQUIRY_FINGERPRINT_SECRET must be configured with at least 32 bytes.',
    );
  });

  it('fails app configuration when the fingerprint secret is shorter than 32 UTF-8 bytes', async () => {
    process.env['JWT_SECRET'] = 'valid-test-jwt-secret-with-32-bytes';
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] = 'short';

    await expect(importAppModule()).rejects.toThrow(
      'BILL_INQUIRY_FINGERPRINT_SECRET must be configured with at least 32 bytes.',
    );
  });

  it('accepts a fingerprint secret with at least 32 UTF-8 bytes', async () => {
    process.env['JWT_SECRET'] = 'valid-test-jwt-secret-with-32-bytes';
    process.env['BILL_INQUIRY_FINGERPRINT_SECRET'] =
      'valid-test-bill-inquiry-secret-with-32-bytes';

    const appModule = await importAppModule();

    expect(appModule.AppModule).toBeDefined();
  });
});

async function importAppModule(): Promise<typeof import('../app.module')> {
  let appModule!: typeof import('../app.module');
  await jest.isolateModulesAsync(async () => {
    appModule = await import('../app.module');
  });
  return appModule;
}

function restoreEnvironmentVariable(
  name: string,
  value: string | undefined,
): void {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
