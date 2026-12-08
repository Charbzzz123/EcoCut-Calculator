const { createHash } = require('node:crypto');
const Database = require('better-sqlite3');
const {
  readBackupManifest,
  verifyBackupStore,
} = require('./sqlite-archive.cjs');

class CommunicationsImportError extends Error {}

const chatTables = [
  ['chat_conversations', 'conversation', 'conversation_id'],
  ['chat_messages', 'message', 'message_id'],
  ['chat_client_links', 'client_link', 'client_id'],
  ['chat_sync_cursors', 'cursor', 'cursor_key'],
  ['chat_webhook_events', 'webhook_event', 'provider_event_id'],
  ['chat_conversation_reads', 'read_marker', 'conversation_id'],
  ['chat_quo_contacts', 'contact', 'contact_id'],
  ['chat_quo_contact_phones', 'phone_lookup', 'phone'],
  ['chat_quo_api_monthly_usage', 'monthly_usage', 'month'],
];
const hash = (value) => createHash('sha256').update(value).digest('hex');
const validId = (value) => typeof value === 'string' && value.trim().length > 0;
const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const requireValid = (condition, message) => {
  if (!condition) throw new CommunicationsImportError(message);
};

function readChats(db) {
  const groups = new Map(
    chatTables.map(([table, kind, key]) => [
      kind,
      db
        .prepare('SELECT * FROM ' + table + ' ORDER BY ' + key)
        .all()
        .map((row) => {
          requireValid(validId(row[key]), 'Invalid ' + kind + ' key.');
          if (Object.hasOwn(row, 'payload')) {
            row.payload = JSON.parse(row.payload);
            requireValid(
              isObject(row.payload),
              'Invalid ' + kind + ' payload.',
            );
          }
          return {
            kind,
            legacy_key: row[key],
            client_key: kind === 'client_link' ? row.client_id : null,
            payload: row,
          };
        }),
    ]),
  );
  for (const [child, field, parent] of [
    ['message', 'conversation_id', 'conversation'],
    ['read_marker', 'conversation_id', 'conversation'],
    ['client_link', 'quo_contact_id', 'contact'],
    ['phone_lookup', 'contact_id', 'contact'],
  ]) {
    const keys = new Set(
      groups.get(parent).map(({ legacy_key }) => legacy_key),
    );
    requireValid(
      groups.get(child).every(({ payload }) => keys.has(payload[field])),
      'Unresolved ' + child + ' reference.',
    );
  }
  for (const { payload } of groups.get('monthly_usage')) {
    requireValid(
      /^\d{4}-(0[1-9]|1[0-2])$/.test(payload.month) &&
        ['requests', 'successes', 'failures', 'rate_limited'].every(
          (key) => Number.isSafeInteger(payload[key]) && payload[key] >= 0,
        ),
      'Invalid monthly usage record.',
    );
  }
  return [...groups.values()].flat();
}

function readBroadcast(db) {
  const records = [];
  const held = [];
  const providers = new Set();
  const stored = db
    .prepare(
      'SELECT payload, updated_at FROM communications_state WHERE id = 1',
    )
    .get();
  if (!stored) return { records, held, providers };
  const state = JSON.parse(stored.payload);
  const fields = [
    'campaigns',
    'pendingDispatches',
    'campaignAudit',
    'campaignEvents',
    'suppressions',
  ];
  requireValid(
    isObject(state) &&
      fields.every(
        (field) => Array.isArray(state[field]) && state[field].every(isObject),
      ),
    'Invalid Broadcast state.',
  );
  function add(kind, key, record) {
    requireValid(validId(key), 'Invalid ' + kind + ' key.');
    records.push({
      kind,
      legacy_key: key,
      client_key: null,
      payload: { record, updated_at: stored.updated_at },
    });
  }
  function useChannel(channel) {
    requireValid(
      ['email', 'sms', 'both'].includes(channel),
      'Invalid Broadcast channel.',
    );
    if (channel !== 'sms') providers.add('hostinger');
    if (channel !== 'email') providers.add('quo');
  }
  const campaigns = new Set();
  for (const campaign of state.campaigns) {
    requireValid(
      !campaigns.has(campaign.campaignId),
      'Duplicate campaign key.',
    );
    add('campaign', campaign.campaignId, campaign);
    campaigns.add(campaign.campaignId);
    useChannel(campaign.channel);
  }
  const heldKeys = new Set();
  for (const dispatch of state.pendingDispatches) {
    requireValid(
      campaigns.has(dispatch.campaignId) &&
        !heldKeys.has(dispatch.campaignId) &&
        isObject(dispatch.payload) &&
        Array.isArray(dispatch.payload.recipients) &&
        dispatch.payload.recipients.every(isObject),
      'Invalid pending dispatch.',
    );
    useChannel(dispatch.payload.channel);
    heldKeys.add(dispatch.campaignId);
    held.push({ campaign_id: dispatch.campaignId, payload: dispatch.payload });
  }
  for (const [kind, items] of [
    ['campaign_audit', state.campaignAudit],
    ['campaign_event', state.campaignEvents],
  ]) {
    for (const [index, item] of items.entries()) {
      requireValid(
        campaigns.has(item.campaignId),
        'Unresolved ' + kind + ' reference.',
      );
      // The source has no unique event ID here. Retain repeated events and their order.
      add(kind, String(index + 1), item);
    }
  }
  const suppressionKeys = new Set();
  for (const item of state.suppressions) {
    requireValid(
      ['email', 'sms'].includes(item.channel) && validId(item.value),
      'Invalid suppression.',
    );
    const key = JSON.stringify([item.channel, item.value]);
    requireValid(!suppressionKeys.has(key), 'Duplicate suppression key.');
    suppressionKeys.add(key);
    add('suppression', key, item);
  }
  return { records, held, providers };
}

function readCommunicationsSnapshot(path) {
  try {
    const manifest = readBackupManifest(path);
    const stores = new Map(
      manifest.databases.map(({ name }) => [
        name,
        verifyBackupStore(path, manifest, name),
      ]),
    );
    const source = stores.get('communications');
    const db = new Database(source.filePath, {
      readonly: true,
      fileMustExist: true,
    });
    try {
      for (const namespace of [
        'communications-state',
        'communications-chats',
      ]) {
        const versions = db
          .prepare(
            'SELECT version FROM ecocut_schema_migrations WHERE namespace = ? ORDER BY version',
          )
          .pluck()
          .all(namespace);
        requireValid(
          versions.length === 1 && versions[0] === 1,
          'Unsupported snapshot schema: ' + namespace,
        );
      }
      const chats = readChats(db);
      const { records, held, providers } = readBroadcast(db);
      if (chats.length) providers.add('quo');
      return {
        snapshotHash: source.sha256,
        entriesHash: hash(
          stores.get('entries').sha256 + ':' + stores.get('employees').sha256,
        ),
        records: [...chats, ...records],
        held,
        providers: [...providers].sort(),
      };
    } finally {
      db.close();
    }
  } catch (error) {
    if (error instanceof CommunicationsImportError) throw error;
    throw new CommunicationsImportError(
      'Could not verify or read the SQLite backup.',
    );
  }
}

module.exports = { CommunicationsImportError, readCommunicationsSnapshot };
