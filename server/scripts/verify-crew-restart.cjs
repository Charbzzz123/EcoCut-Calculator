const assert = require('node:assert/strict');
const request = require('supertest');
const { verifyBrowserCrew } = require('./verify-browser-crew.cjs');

async function verifyCrewRestart({
  page,
  jobId,
  scope,
  ownerToken,
  otherCompanyId,
  restart,
  admin,
}) {
  const call = (
    method,
    path,
    company = scope.companyId,
    resource = 'employees',
  ) =>
    request(new URL(page.url()).origin)
      [method](
        '/api/' + resource + '/postgres/companies/' + company + '/' + path,
      )
      .auth(ownerToken, { type: 'bearer' });
  const profile = async (firstName, lastName, phone) =>
    (
      await call('post', 'roster')
        .send({
          firstName,
          lastName,
          phone,
          email: firstName + '@example.test',
          role: 'Crew',
          hourlyRate: 25,
        })
        .expect(201)
    ).body;
  const ada = await profile('Ada', 'Pine', '(514) 555-0121');
  const ben = await profile('Ben', 'Elm', '(514) 555-0122');
  const snapshot = async () => {
    const job = (
      await call('get', jobId, scope.companyId, 'entries').expect(200)
    ).body;
    const list = async (collection) => {
      const rows = [];
      let after;
      do {
        const { body } = await call('get', collection)
          .query({ limit: 5, after })
          .expect(200);
        rows.push(...body.records.filter((row) => row.jobEntryId === jobId));
        after = body.nextCursor;
      } while (after);
      return rows;
    };
    return {
      execution: job.execution,
      history: await list('history'),
      hours: await list('hours'),
    };
  };
  let started;
  let reconciled = false;
  await page.setViewportSize({ width: 1280, height: 900 });
  await verifyBrowserCrew({
    page,
    jobId,
    onStarted: async (result, payload) => {
      assert.ok(result.runStartedAt);
      assert.equal(payload.jobEntryId, jobId);
      assert.equal(payload.startImmediately, true);
      started = await snapshot();
      assert.equal(started.execution.status, 'running');
      assert.equal(started.history.length, 2);
      assert.equal(started.hours.length, 2);
      const overlap = {
        ...payload,
        jobEntryId: undefined,
        startImmediately: false,
        employeeIds: [ada.id],
      };
      await call('post', 'assignments/start-next-job')
        .send(overlap)
        .expect(409);
      await call('get', 'history', otherCompanyId).expect(403);
      assert.deepEqual(await snapshot(), started);
    },
    restart: async () => {
      const completed = await snapshot();
      const { execution, history, hours } = completed;
      assert.equal(execution.status, 'completed');
      assert.equal(execution.completionNote, 'Finished');
      assert.equal(history.length, 2);
      assert.equal(hours.length, 2);
      for (const employee of [ada, ben]) {
        const row = history.find((h) => h.employeeId === employee.id);
        const time = hours.find((t) => t.id === row.linkedHoursEntryId);
        assert.equal(
          row.id,
          started.history.find((h) => h.employeeId === employee.id).id,
        );
        assert.equal(row.status, 'completed');
        assert.equal(time.employeeId, employee.id);
        assert.equal(time.historyEntryId, row.id);
        assert.equal(time.clockInAt, execution.startedAt);
        assert.equal(time.clockOutAt, row.runEndedAt);
        assert.equal(time.hours, row.hoursWorked);
        if (employee === ada) {
          assert.equal(row.runClockOutReason, 'Leaving early');
          assert.ok(row.runEndedAt < execution.endedAt);
        } else assert.equal(row.runEndedAt, execution.endedAt);
      }
      assert.equal(hours[0].hours + hours[1].hours, execution.totalHours);
      const end =
        'history/' + history.find((h) => h.employeeId === ben.id).id + '/end';
      const retry = async () => {
        await call('post', end)
          .send({ completionNote: 'Finished' })
          .expect(409);
        assert.deepEqual(await snapshot(), completed);
      };
      await retry();
      page = await restart();
      await retry();
      for (const table of ['history', 'hours']) {
        const rows = await admin.query(
          'SELECT company_id,id FROM crm_crew.' +
            table +
            ' WHERE job_id=$1 ORDER BY id',
          [jobId],
        );
        assert.deepEqual(
          rows.rows.map((r) => r.id),
          completed[table].map((r) => r.id).sort(),
        );
        assert.ok(rows.rows.every((r) => r.company_id === scope.companyId));
      }
      reconciled = true;
      return page;
    },
  });
  assert.ok(reconciled);
}
module.exports = { verifyCrewRestart };
