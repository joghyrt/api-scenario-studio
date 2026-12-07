import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function exerciseSaveRecovery(page, unexpected, origin, launchUrl, directory) {
  const catalog = join(directory, 'services/catalog.json');
  try { await page.goto(launchUrl); }
  catch { assert.fail('Unable to open Studio for save recovery'); }
  await page.getByRole('navigation').getByRole('button', { name: 'Catalog' }).click();
  await page.getByRole('button', { name: 'Edit definition' }).click();
  await page.getByRole('button', { name: 'Activate editing' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Activate editing' }).click();
  const display = page.getByLabel('Display name');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const review = page.getByRole('button', { name: 'Refresh and review' });
  const reopen = page.getByRole('button', { name: 'Reopen with draft' });
  const currentText = page.locator('.review-grid').locator('section').first().locator('pre');
  const original = await readFile(catalog, 'utf8');
  await display.fill('Local display name');
  const api = origin + '/api/v1';
  await page.route(api + '/services/catalog/definition', async (route) => {
    const request = route.request();
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const headers = await request.allHeaders();
    const closed = await fetch(api + '/editors/' + headers['x-studio-editor'], {
      method: 'DELETE',
      signal: AbortSignal.timeout(3_000),
      headers: { authorization: headers.authorization, origin: origin, 'x-studio-csrf': headers['x-studio-csrf'] },
    });
    assert.equal(closed.status, 204);
    await route.abort();
  }, { times: 1 });
  await save.click();
  await page.getByText(/Save outcome unknown/u).waitFor();
  await page.getByRole('button', { name: 'Check save receipt' }).click();
  await page.getByText(/receipt is unavailable/u).waitFor();
  const firstExternal = original.replace('1299', '1399');
  await writeFile(catalog, firstExternal);
  await review.click();
  await currentText.getByText(/1399/u).waitFor();

  // Interrupt one real reopen request before it reaches Control.
  await page.route(api + '/services/catalog/editors', (route) => route.abort(), { times: 1 });
  await reopen.click();
  await page.getByText('Disconnected from the local Control Server.', { exact: true }).waitFor();
  assert.equal(await display.inputValue(), 'Local display name');
  assert.equal(await save.isDisabled(), true);
  await review.click();
  await currentText.getByText(/1399/u).waitFor();
  const actualExternal = firstExternal.replace('1399', '1599').replace('"Catalog"', '"External name"');
  await writeFile(catalog, actualExternal);
  await reopen.click();
  await page.getByText(/Exact opening revision/u).waitFor();
  assert.equal(await currentText.textContent(), actualExternal);
  assert.equal(await display.inputValue(), 'Local display name');
  assert.equal(await save.isDisabled(), true);
  await page.getByRole('button', { name: 'Edit from Current' }).click();
  assert.equal(await display.inputValue(), 'External name');
  await page.getByText('Previous draft', { exact: true }).click();
  assert.match(await page.locator('details[open] pre').textContent(), /Local display name/u);
  await display.fill('Local display name');
  await save.click();
  await page.getByText('Save verified.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await readFile(catalog, 'utf8')), { ...JSON.parse(actualExternal), name: 'Local display name' });
  assert.deepEqual(unexpected, []);
}
