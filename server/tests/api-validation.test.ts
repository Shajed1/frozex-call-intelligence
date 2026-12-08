import {test} from 'node:test';
import assert from 'node:assert/strict';
import {envelope} from '../src/validators/event.ts';
import {phone} from '../src/services/call-domain.ts';

test('Event envelope Zod schema validates Retell AI webhook payload format', () => {
  const validPayload = {
    event: 'call_analyzed',
    call: {
      call_id: 'call_uuid_12345',
      agent_id: 'agent_id_test',
      agent_name: 'FROZEX Receptionist',
      call_type: 'phone_call',
      direction: 'inbound',
      from_number: '+15550109999',
      to_number: '+15550101234',
      call_status: 'ended',
      start_timestamp: 1700000000000,
      end_timestamp: 1700000060000,
      duration_ms: 60000,
      call_analysis: {
        call_summary: 'Customer called to inquire about service.',
        user_sentiment: 'Neutral',
        call_successful: true,
        in_voicemail: false,
        custom_analysis_data: {
          is_potential_customer: true,
          is_demo_test: false,
          is_sales_call: false,
          service_category: 'Commercial Cleaning',
          objections: ['Price inquiry', 'Scheduling']
        }
      }
    }
  };

  const parsed = envelope.safeParse(validPayload);
  assert.equal(parsed.success, true);

  // Invalid event name rejected
  const badEvent = envelope.safeParse({ ...validPayload, event: 'unknown_event_type' });
  assert.equal(badEvent.success, false);

  // Missing call_id rejected
  const missingId = envelope.safeParse({ event: 'call_started', call: {} });
  assert.equal(missingId.success, false);
});

test('Phone number normalization strictly enforces E.164 and strips whitespace/formatting', () => {
  assert.equal(phone('+1 (555) 010-1234'), '+15550101234');
  assert.equal(phone('+1-555-010-9999'), '+15550109999');
  assert.equal(phone('+44 20 7946 0958'), '+442079460958');
  assert.equal(phone('+880 1712 345678'), '+8801712345678');

  // Invalid phone numbers return null
  assert.equal(phone('15550101234'), null, 'Must start with +');
  assert.equal(phone('invalid'), null);
  assert.equal(phone(''), null);
  assert.equal(phone(null), null);
  assert.equal(phone(undefined), null);
});

test('CSV formula injection prevention neutralizes executable spreadsheet prefixes', () => {
  const quote = (v: unknown) =>
    '"' + String(v ?? '').replace(/^[\s]*[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';

  // Dangerous spreadsheet formula triggers
  assert.equal(quote('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(quote('+12345678'), '"\'+12345678"');
  assert.equal(quote('-2+3'), '"\'-2+3"');
  assert.equal(quote('@SUM(1,2)'), '"\'@SUM(1,2)"');
  assert.equal(quote('\tmalicious'), '"\'\tmalicious"');

  // Safe normal text
  assert.equal(quote('Normal text'), '"Normal text"');
  assert.equal(quote('Quote "embedded" test'), '"Quote ""embedded"" test"');
});

test('Regex query escape prevents ReDoS and regex character injection', () => {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  assert.equal(esc('test.*+?^'), 'test\\.\\*\\+\\?\\^');
  assert.equal(esc('user[0-9]'), 'user\\[0-9\\]');
  assert.equal(esc('(foo|bar)'), '\\(foo\\|bar\\)');
  assert.equal(esc('$100'), '\\$100');
});
