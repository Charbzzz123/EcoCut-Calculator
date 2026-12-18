const assert = require('node:assert/strict');
const { expect } = require('@playwright/test');
const {
  AddressesController,
} = require('../src/addresses/addresses.controller.ts');
const { AddressesService } = require('../src/addresses/addresses.service.ts');
const {
  AddressesUsageRepository,
} = require('../src/addresses/addresses.repository.ts');
const {
  PostgresAddressesUsageRepository,
} = require('../src/addresses/postgres-addresses.repository.ts');
const accountKey = 'browser-quota';

// The legacy address controller uses one fixed synthetic scope, never SQLite.
const addressModule = {
  controller: AddressesController,
  providers: ({ databaseUrl, scope }) => [
    AddressesService,
    {
      provide: AddressesUsageRepository,
      useFactory: () =>
        new PostgresAddressesUsageRepository(databaseUrl.href, {
          ...scope,
          accountKey,
        }),
    },
  ],
};
async function setupAddressFixture({ test, admin, scope }) {
  await admin.query(
    "INSERT INTO crm_usage.address_accounts (company_id,provider,account_key) VALUES ($1,'google',$2)",
    [scope.companyId, accountKey],
  );
  for (const [name, value] of Object.entries({
    ADDRESS_PROVIDER: 'google',
    GOOGLE_MAPS_API_KEY: 'synthetic-only',
    ADDRESS_AUTOCOMPLETE_CAP_MONTHLY: '1',
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    test.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  return test.mock.method(global, 'fetch', async () => {
    throw new DOMException('Synthetic timeout', 'TimeoutError');
  });
}
async function verifyQuota(page, dialog, provider) {
  const input = dialog.locator('app-address-autocomplete-field input');
  const search = async (query) => {
    const response = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/addresses/suggest' &&
        new URL(r.url()).searchParams.get('q') === query,
    );
    await input.fill(query);
    const result = await (await response).json();
    assert.equal(result.usage.counts.autocompleteRequests, 1);
    return result.status;
  };
  assert.equal(await search('12 Synthetic'), 'provider_error');
  assert.equal(await search('12 Synthetic Road'), 'quota_reached');
  await expect(
    dialog.getByText(/Monthly address search cap reached/),
  ).toBeVisible();
  assert.equal(provider.mock.callCount(), 1);
  assert.equal(
    provider.mock.calls[0].arguments[0],
    'https://places.googleapis.com/v1/places:autocomplete',
  );
}
module.exports = { setupAddressFixture, addressModule, verifyQuota };
