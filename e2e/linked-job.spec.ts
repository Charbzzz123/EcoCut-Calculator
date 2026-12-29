import { expect, test } from '@playwright/test';
import { backendUrl, seedEntry } from './support';

function futureIsoWindow() {
  const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
  start.setMinutes(0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

test('on a phone a saved client job autofills and links a new crew assignment', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { client, entry } = await seedEntry(request);
  const accepted = await request.patch(`${backendUrl}/entries/${entry.id}/sales-status`, {
    data: { salesStatus: 'accepted', calendar: futureIsoWindow() },
  });
  expect(accepted.ok()).toBe(true);
  const suffix = Math.floor(1000 + Math.random() * 9000).toString();
  const employeeName = `Playwright Linked${suffix}`;
  const employee = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Linked${suffix}`,
      phone: `(514) 555-${suffix}`,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(employee.ok()).toBe(true);
  const employeeId = ((await employee.json()) as { id: string }).id;

  await page.goto('/home');
  await page.getByRole('button', { name: /^Start Next Job/ }).click();
  await page.getByRole('button', { name: 'Schedule later' }).click();
  await page.getByLabel('Linked client job mode *').selectOption(entry.id);
  await expect(page.getByText(`Accepted job: ${client.fullName}`, { exact: false })).toBeVisible();
  await expect(page.getByLabel('Job label *')).toHaveAttribute('readonly', '');
  await expect(page.locator('#start-next-draft app-address-autocomplete-field input')).toHaveValue(
    client.address,
  );
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  await expect(page.getByText('No conflicts detected. Assignment is ready to save.')).toBeVisible();
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Assignment saved');

  const history = await request.get(`${backendUrl}/employees/history`);
  expect(history.ok()).toBe(true);
  const records = (await history.json()) as {
    employeeId: string;
    jobEntryId: string | null;
    status: string;
  }[];
  expect(records).toContainEqual(
    expect.objectContaining({
      employeeId,
      jobEntryId: entry.id,
      status: 'scheduled',
    }),
  );
});

test('an accepted calendar job can start with a crew chosen on the job day', async ({
  page,
  request,
}) => {
  const { entry } = await seedEntry(request);
  const scheduled = futureIsoWindow();
  const accepted = await request.patch(`${backendUrl}/entries/${entry.id}/sales-status`, {
    data: { salesStatus: 'accepted', calendar: scheduled },
  });
  expect(accepted.ok()).toBe(true);

  const suffix = Math.floor(1000 + Math.random() * 9000).toString();
  const employeeName = `Playwright Dispatch${suffix}`;
  const employee = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Playwright',
      lastName: `Dispatch${suffix}`,
      phone: `(514) 555-${suffix}`,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(employee.ok()).toBe(true);
  const employeeId = ((await employee.json()) as { id: string }).id;

  const beforeHistory = await request.get(`${backendUrl}/employees/history`);
  expect(beforeHistory.ok()).toBe(true);
  expect(
    ((await beforeHistory.json()) as { jobEntryId?: string | null }[]).some(
      (record) => record.jobEntryId === entry.id,
    ),
  ).toBe(false);
  const linkedJobs = await request.get(`${backendUrl}/employees/job-options`);
  expect(linkedJobs.ok()).toBe(true);
  expect(
    ((await linkedJobs.json()) as { entryId: string }[]).some(
      (option) => option.entryId === entry.id,
    ),
  ).toBe(true);

  await page.goto('/jobs/start');
  await page.getByLabel('Linked client job mode *').selectOption(entry.id);
  await expect(page.getByText('Crew is not reserved in advance.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Continue to Step 2' }).click();
  await page.getByRole('searchbox', { name: 'Search crew' }).fill(employeeName);
  await page
    .locator('.crew-card')
    .filter({ hasText: employeeName })
    .getByRole('button', { name: 'Select', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toContainText('Job started with 1 crew member');

  const history = await request.get(`${backendUrl}/employees/history`);
  expect(history.ok()).toBe(true);
  const records = (await history.json()) as {
    employeeId: string;
    jobEntryId: string | null;
    runStartedAt?: string | null;
    assignmentId?: string | null;
  }[];
  const started = records.find(
    (record) => record.employeeId === employeeId && record.jobEntryId === entry.id,
  );
  expect(started?.runStartedAt).toBeTruthy();
  expect(started?.assignmentId).toBeTruthy();

  const clientEntry = await request.get(`${backendUrl}/entries`);
  expect(clientEntry.ok()).toBe(true);
  const savedEntry = (
    (await clientEntry.json()) as {
      id: string;
      execution?: { status: string; crew: { employeeId: string }[] };
    }[]
  ).find((record) => record.id === entry.id);
  expect(savedEntry?.execution?.status).toBe('running');
  expect(savedEntry?.execution?.crew).toEqual([expect.objectContaining({ employeeId })]);
});

test('stale development dispatch requires reviewing the changed booking before clock-in', async ({
  page,
  request,
}) => {
  const { client, entry } = await seedEntry(request);
  const first = futureIsoWindow();
  const move = (hours: number) => ({
    start: new Date(Date.parse(first.start) + hours * 3600000).toISOString(),
    end: new Date(Date.parse(first.end) + hours * 3600000).toISOString(),
  });
  const book = async (calendar: typeof first) => {
    const response = await request.patch(`${backendUrl}/entries/${entry.id}/sales-status`, {
      data: { salesStatus: 'accepted', calendar },
    });
    expect(response.ok()).toBe(true);
  };
  await book(first);
  const worker = await request.post(`${backendUrl}/employees/roster`, {
    data: {
      firstName: 'Crew',
      lastName: client.lastName,
      phone: client.phone,
      role: 'Crew',
      hourlyRate: 25,
    },
  });
  expect(worker.ok()).toBe(true);
  const { id: employeeId } = await worker.json();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/home');
  await page.getByRole('button', { name: /^Start Next Job/ }).click();
  const picker = page.getByLabel('Linked client job mode *');
  const save = page.getByRole('button', { name: 'Save assignment' });
  async function review() {
    await picker.selectOption(entry.id);
    await expect(
      page.getByText(`Accepted job: ${client.fullName}`, { exact: false }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Continue to Step 2' }).click();
    await page.getByRole('searchbox', { name: 'Search crew' }).fill(client.lastName);
    await page
      .locator('.crew-card')
      .filter({ hasText: 'Crew ' + client.lastName })
      .getByRole('button', { name: 'Select', exact: true })
      .click();
    await page.getByRole('button', { name: 'Continue to Step 3' }).click();
  }
  const writes: Record<string, unknown>[] = [];
  page.on('request', (outgoing) => {
    if (outgoing.method() === 'POST' && outgoing.url().endsWith('/assignments/start-next-job')) {
      writes.push(outgoing.postDataJSON());
    }
  });
  const clocks = async () => {
    const result = await request.get(`${backendUrl}/employees/history`);
    expect(result.ok()).toBe(true);
    return ((await result.json()) as { jobEntryId?: string; employeeId: string }[]).filter(
      (row) => row.jobEntryId === entry.id,
    );
  };
  const rejected = async () => {
    await expect(page.getByRole('status')).toContainText('The linked booking changed');
    await expect(picker).toHaveValue('');
    await expect(picker).toBeFocused();
    expect(await clocks()).toEqual([]);
    const result = await request.get(`${backendUrl}/employees/hours`);
    expect(result.ok()).toBe(true);
    expect(
      (await result.json()).filter((row: { employeeId: string }) => row.employeeId === employeeId),
    ).toEqual([]);
  };

  await review();
  await book(move(1));
  await save.click();
  await rejected();
  expect(writes).toHaveLength(0);

  await review();
  const cancel = await request.patch(`${backendUrl}/entries/${entry.id}/sales-status`, {
    data: { salesStatus: 'accepted', calendar: null },
  });
  expect(cancel.ok()).toBe(true);
  await save.click();
  await rejected();
  expect(writes).toHaveLength(0);
  const cancelledStart = await request.post(`${backendUrl}/employees/assignments/start-next-job`, {
    data: {
      jobEntryId: entry.id,
      jobLabel: 'Hedge Trimming',
      address: client.address,
      scheduledStart: move(1).start,
      scheduledEnd: move(1).end,
      reviewedBookingStart: move(1).start,
      reviewedBookingEnd: move(1).end,
      employeeIds: [employeeId],
      startImmediately: true,
    },
  });
  expect(cancelledStart.status()).toBe(409);
  expect((await cancelledStart.json()).message).toContain('The linked booking changed');
  expect(await clocks()).toEqual([]);

  await book(move(1));
  await page.reload();
  await review();
  await page.route(
    '**/api/employees/assignments/start-next-job',
    async (route) => {
      // A second editor moves the job after the review refresh, before the write.
      await book(move(2));
      await route.continue();
    },
    { times: 1 },
  );
  const conflict = page.waitForResponse((response) =>
    response.url().endsWith('/assignments/start-next-job'),
  );
  await save.click();
  expect((await conflict).status()).toBe(409);
  await rejected();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    reviewedBookingStart: move(1).start,
    reviewedBookingEnd: move(1).end,
  });

  await review();
  await save.click();
  await expect(page.getByRole('status')).toContainText('Job started with 1 crew member');
  expect(await clocks()).toEqual([
    expect.objectContaining({ employeeId, runStartedAt: expect.any(String) }),
  ]);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toMatchObject({
    reviewedBookingStart: move(2).start,
    reviewedBookingEnd: move(2).end,
  });
});
