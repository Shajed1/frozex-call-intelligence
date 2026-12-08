import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sign,verifyForward} from '../src/security/crypto.ts';
import {merge,classify,type Envelope} from '../src/services/call-domain.ts';

const numbers=['+15550101234'];
const agents=['agent_fixture'];

test('Webhook HMAC verifies with primary key and handles rotated key seamlessly', () => {
  const primary = 'key_primary_123456789012345678901234567890';
  const previous = 'key_previous_098765432109876543210987654321';
  const raw = Buffer.from('{"event":"call_started","call":{"call_id":"test_1"}}');
  const now = 1700000000000;
  const ts = '1700000000';
  const nonce = '1234567890abcdef12345678';

  // Primary key signature
  const sigPrimary = 'sha256=' + sign(primary, ts, nonce, raw);
  const hPrimary = { key: primary, ts, nonce, sig: sigPrimary };
  assert.equal(verifyForward(raw, hPrimary, [primary, previous], true, now), true);

  // Previous key signature (rotation support)
  const sigPrev = 'sha256=' + sign(previous, ts, nonce, raw);
  const hPrev = { key: previous, ts, nonce, sig: sigPrev };
  assert.equal(verifyForward(raw, hPrev, [primary, previous], true, now), true);

  // Unknown key rejected
  const hUnknown = { key: 'unknown_key_000000000000000000000000', ts, nonce, sig: sigPrimary };
  assert.equal(verifyForward(raw, hUnknown, [primary, previous], true, now), false);
});

test('Webhook rejects expired timestamp, excessive future drift, and malformed headers', () => {
  const key = 'secure_webhook_secret_key_12345678901234567890';
  const raw = Buffer.from('{"event":"call_ended"}');
  const now = 1700000000000; // ts = 1700000000
  const nonce = 'abcdef1234567890';

  // Stale timestamp (301 seconds ago)
  const staleTs = String(1700000000 - 301);
  const hStale = { key, ts: staleTs, nonce, sig: 'sha256=' + sign(key, staleTs, nonce, raw) };
  assert.equal(verifyForward(raw, hStale, [key], true, now), false);

  // Future timestamp (301 seconds into future)
  const futureTs = String(1700000000 + 301);
  const hFuture = { key, ts: futureTs, nonce, sig: 'sha256=' + sign(key, futureTs, nonce, raw) };
  assert.equal(verifyForward(raw, hFuture, [key], true, now), false);

  // Non-numeric timestamp
  const hBadTs = { key, ts: 'not_a_number', nonce, sig: 'sha256=' + sign(key, 'not_a_number', nonce, raw) };
  assert.equal(verifyForward(raw, hBadTs, [key], true, now), false);

  // Non-hex nonce
  const hBadNonce = { key, ts: '1700000000', nonce: 'short', sig: 'sha256=' + sign(key, '1700000000', 'short', raw) };
  assert.equal(verifyForward(raw, hBadNonce, [key], true, now), false);
});

test('Out-of-order lifecycle event delivery enriches data without regression', () => {
  const callId = 'call_lifecycle_test';
  const startEvent: Envelope = {
    event: 'call_started',
    call: {
      call_id: callId,
      call_type: 'phone_call',
      direction: 'inbound',
      agent_id: agents[0],
      to_number: numbers[0],
      from_number: '+15550109999',
      start_timestamp: 1700000000000,
      call_status: 'ongoing'
    }
  };

  const endEvent: Envelope = {
    event: 'call_ended',
    call: {
      ...startEvent.call,
      call_status: 'ended',
      end_timestamp: 1700000180000,
      duration_ms: 180000
    }
  };

  const analyzedEvent: Envelope = {
    event: 'call_analyzed',
    call: {
      ...endEvent.call,
      call_analysis: {
        call_summary: 'Customer called for residential flooring quote.',
        user_sentiment: 'Positive',
        custom_analysis_data: {
          is_potential_customer: true,
          is_demo_test: false,
          is_sales_call: false,
          customer_intent: 'Flooring renovation project',
          service_category: 'Hardwood Installation',
          customer_name: 'John Doe',
          project_details: 'Living room 500 sq ft'
        }
      }
    }
  };

  // Scenario 1: Normal order (started -> ended -> analyzed)
  const sNormal = merge(merge(merge(undefined, startEvent), endEvent), analyzedEvent);
  const cNormal = classify(sNormal, agents, numbers);
  assert.equal(cNormal.eligible, true);
  assert.equal(cNormal.qualification, 'Qualified');
  assert.equal(cNormal.category, 'Potential Customer');

  // Scenario 2: Reverse order (analyzed -> ended -> started)
  const sReverse = merge(merge(merge(undefined, analyzedEvent), endEvent), startEvent);
  const cReverse = classify(sReverse, agents, numbers);
  assert.equal(cReverse.eligible, true);
  assert.equal(cReverse.qualification, 'Qualified');
  assert.equal(cReverse.category, 'Potential Customer');
  assert.equal(sReverse.fields.call_status, 'ended', 'Status must remain ended, not revert to ongoing');
  assert.equal(sReverse.fields.duration_ms, 180000);

  // Scenario 3: Missing start event (ended -> analyzed directly)
  const sNoStart = merge(merge(undefined, endEvent), analyzedEvent);
  const cNoStart = classify(sNoStart, agents, numbers);
  assert.equal(cNoStart.eligible, true, 'Ended with duration establishes connection');
  assert.equal(cNoStart.qualification, 'Qualified');
});
