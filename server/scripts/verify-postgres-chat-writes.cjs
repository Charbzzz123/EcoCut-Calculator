const assert = require('node:assert/strict');
const request = require('supertest');
const { createHmac } = require('node:crypto');
const {
  applyChatEvent,
  reserveChatRequest,
  advanceChatCheckpoint,
  syncChatPage,
} = require('../src/communications/postgres-chat-writes.ts');
const {
  readHeldCampaignHistory,
} = require('../src/communications/postgres-held-history.ts');
const {
  listPostgresChatMessages,
} = require('../src/communications/postgres-chat-reads.ts');

async function verifyChatWrites({
  pool,
  admin,
  scope,
  otherCompanyId,
  app,
  ownerToken,
}) {
  const secret = 'disposable-chat-signing-fixture';
  const event = {
    id: 'rehearsal-event',
    type: 'message.received',
    data: {
      conversationId: 'rehearsal-thread',
      messageId: 'rehearsal-message',
      timestamp: '2099-01-01T12:00:00Z',
      content: 'Synthetic replay',
    },
  };
  const sign = (e) =>
    createHmac('sha256', secret).update(JSON.stringify(e)).digest('hex');
  const count = async () =>
    (
      await admin.query(
        'SELECT count(*)::int AS n FROM crm_communications.runtime_chat_records WHERE company_id=$1',
        [scope.companyId],
      )
    ).rows[0].n;
  try {
    assert.equal(await count(), 0);
    assert.throws(() => applyChatEvent(pool, scope, event, 'bad', secret), {
      status: 403,
    });
    assert.equal(await count(), 0);
    const results = await Promise.all(
      [1, 2].map(() => applyChatEvent(pool, scope, event, sign(event), secret)),
    );
    assert.deepEqual(results.map((x) => x.duplicate).sort(), [false, true]);
    const messages = await listPostgresChatMessages(
      pool,
      scope,
      'rehearsal-thread',
      { limit: 30, offset: 0 },
    );
    assert.equal(messages.items.length, 1);
    assert.equal(messages.items[0].messageId, 'rehearsal-message');
    await advanceChatCheckpoint(
      pool,
      scope,
      'messages',
      '2098-01-01T00:00:00Z',
    );
    const cursor = await admin.query(
      "SELECT payload FROM crm_communications.runtime_chat_records WHERE company_id=$1 AND kind='cursor' AND legacy_key='messages'",
      [scope.companyId],
    );
    assert.equal(
      cursor.rows[0].payload.cursor_value,
      '2099-01-01T12:00:00.000Z',
    );
    const page = [
      {
        conversationId: 'sync-thread',
        messageId: 'sync-message',
        timestamp: '2099-01-02T00:00:00Z',
        content: 'Synthetic sync',
        direction: 'inbound',
      },
    ];
    assert.deepEqual(await syncChatPage(pool, scope, page), { processed: 1 });
    assert.deepEqual(await syncChatPage(pool, scope, page), { processed: 1 });
    const synced = await listPostgresChatMessages(pool, scope, 'sync-thread', {
      limit: 30,
      offset: 0,
    });
    assert.equal(synced.items.length, 1);
    const reservations = await Promise.all(
      [1, 2, 3].map(() => reserveChatRequest(pool, scope, '2099-01', 2)),
    );
    assert.equal(reservations.filter((x) => x.allowed).length, 2);
    assert.equal(reservations.filter((x) => !x.allowed).length, 1);
    await assert.rejects(
      reserveChatRequest(
        pool,
        { ...scope, companyId: otherCompanyId },
        '2099-01',
        2,
      ),
      { status: 403 },
    );
    const conflict = {
      ...event,
      id: 'rehearsal-conflict',
      data: { ...event.data, conversationId: 'different-thread' },
    };
    const before = await count();
    await assert.rejects(
      applyChatEvent(pool, scope, conflict, sign(conflict), secret),
      { status: 409 },
    );
    assert.equal(await count(), before);
    const oldKey = process.env.ECOGRAND_SYNTHETIC_CHAT_SIGNING_KEY;
    const oldCompany = process.env.ECOGRAND_SYNTHETIC_CHAT_COMPANY;
    process.env.ECOGRAND_SYNTHETIC_CHAT_SIGNING_KEY = secret;
    process.env.ECOGRAND_SYNTHETIC_CHAT_COMPANY = scope.companyId;
    try {
      const endpoint =
        '/communications/postgres/companies/' +
        scope.companyId +
        '/chat-rehearsal/events';
      const call = () => request(app.getHttpServer()).post(endpoint);
      const next = {
        ...event,
        id: 'http-event',
        data: { ...event.data, messageId: 'http-message' },
      };
      await call().send(next).expect(401);
      await call()
        .auth(ownerToken, { type: 'bearer' })
        .set('x-webhook-signature', 'bad')
        .send(next)
        .expect(403);
      await call()
        .auth(ownerToken, { type: 'bearer' })
        .set('x-webhook-signature', sign(next))
        .send(next)
        .expect(201, { duplicate: false });
      await call()
        .auth(ownerToken, { type: 'bearer' })
        .set('x-webhook-signature', sign(next))
        .send(next)
        .expect(201, { duplicate: true });
    } finally {
      if (oldKey === undefined)
        delete process.env.ECOGRAND_SYNTHETIC_CHAT_SIGNING_KEY;
      else process.env.ECOGRAND_SYNTHETIC_CHAT_SIGNING_KEY = oldKey;
      if (oldCompany === undefined)
        delete process.env.ECOGRAND_SYNTHETIC_CHAT_COMPANY;
      else process.env.ECOGRAND_SYNTHETIC_CHAT_COMPANY = oldCompany;
    }
    const history = await readHeldCampaignHistory(pool, scope, 'campaign');
    assert.equal(history.history.length, 2);
    await assert.rejects(readHeldCampaignHistory(pool, scope, 'foreign-only'), {
      status: 404,
    });
  } finally {
    await admin.query(
      'DELETE FROM crm_communications.runtime_chat_records WHERE company_id=$1',
      [scope.companyId],
    );
  }
}
module.exports = { verifyChatWrites };
