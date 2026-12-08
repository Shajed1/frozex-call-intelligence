import {test} from 'node:test';
import assert from 'node:assert/strict';
import {range} from '../src/services/analytics.ts';
import {classify,merge,type Envelope} from '../src/services/call-domain.ts';

const agents = ['agent_approved_001'];
const numbers = ['+15550101234'];

test('Date range helper calculates valid intervals across periods and daylight saving time', () => {
  const periods = ['today', 'yesterday', 'week', 'lastweek', 'month', 'lastmonth', '7d', '30d', '90d', 'year', 'all'];
  for (const p of periods) {
    const r = range(p, undefined, undefined, 'America/Winnipeg');
    assert.equal(r.startAt.$gte instanceof Date, true);
    assert.equal(r.startAt.$lt instanceof Date, true);
    assert.equal(r.startAt.$gte < r.startAt.$lt, true, `${p} interval start must be before end`);
  }

  // Custom range
  const custom = range('custom', '2026-03-01', '2026-03-15', 'America/Winnipeg');
  assert.equal(custom.startAt.$gte < custom.startAt.$lt, true);

  // Invalid custom range throws 400
  assert.throws(() => range('custom', '2026-03-15', '2026-03-01'), (err: any) => err.status === 400);
  assert.throws(() => range('custom', 'invalid-date', '2026-03-01'), (err: any) => err.status === 400);
});

test('Primary analytics exclusion rules: outbound, web calls, unconnected calls, unapproved agents', () => {
  const baseCall = {
    call_id: 'call_test_exclusions',
    call_type: 'phone_call',
    direction: 'inbound',
    agent_id: agents[0],
    to_number: numbers[0],
    from_number: '+15550108888',
    call_status: 'ended',
    start_timestamp: 1700000000000,
    end_timestamp: 1700000060000,
    duration_ms: 60000
  };

  // Valid inbound call is eligible
  const validSnapshot = merge(undefined, { event: 'call_ended', call: baseCall });
  assert.equal(classify(validSnapshot, agents, numbers).eligible, true);

  // Outbound call is excluded
  const outboundSnapshot = merge(undefined, { event: 'call_ended', call: { ...baseCall, direction: 'outbound' } });
  assert.equal(classify(outboundSnapshot, agents, numbers).eligible, false);

  // Web call is excluded
  const webSnapshot = merge(undefined, { event: 'call_ended', call: { ...baseCall, call_type: 'web_call' } });
  assert.equal(classify(webSnapshot, agents, numbers).eligible, false);

  // Unapproved agent is excluded
  const wrongAgentSnapshot = merge(undefined, { event: 'call_ended', call: { ...baseCall, agent_id: 'unauthorized_agent' } });
  assert.equal(classify(wrongAgentSnapshot, agents, numbers).eligible, false);

  // Unapproved destination phone is excluded
  const wrongNumberSnapshot = merge(undefined, { event: 'call_ended', call: { ...baseCall, to_number: '+15550100000' } });
  assert.equal(classify(wrongNumberSnapshot, agents, numbers).eligible, false);

  // Unconnected calls (dial busy, no answer, voicemail) are excluded
  for (const reason of ['dial_no_answer', 'dial_busy', 'dial_failed', 'voicemail_reached', 'registered_call_timeout']) {
    const failedSnapshot = merge(undefined, {
      event: 'call_ended',
      call: { ...baseCall, disconnection_reason: reason, call_status: 'not_connected' }
    });
    assert.equal(classify(failedSnapshot, agents, numbers).eligible, false, `${reason} must be ineligible`);
  }
});

test('Connected telephone demo call counts as inbound call but is NEVER qualified as a lead', () => {
  const demoCall: Envelope = {
    event: 'call_analyzed',
    call: {
      call_id: 'demo_call_001',
      call_type: 'phone_call',
      direction: 'inbound',
      agent_id: agents[0],
      to_number: numbers[0],
      from_number: '+15550109999',
      call_status: 'ended',
      start_timestamp: 1700000000000,
      end_timestamp: 1700000030000,
      duration_ms: 30000,
      call_analysis: {
        call_summary: 'Test simulation of receptionist capabilities',
        user_sentiment: 'Positive',
        custom_analysis_data: {
          is_demo_test: true,
          is_potential_customer: true,
          is_sales_call: false,
          call_category: 'Demo / Test Call',
          customer_intent: 'Testing receptionist AI flow'
        }
      }
    }
  };

  const s = merge(undefined, demoCall);
  const d = classify(s, agents, numbers);

  assert.equal(d.eligible, true, 'Connected telephone demo call counts toward total inbound activity');
  assert.equal(d.simulation, true, 'Must be identified as a simulation');
  assert.equal(d.category, 'Demo / Test Call');
  assert.equal(d.qualification, 'Unqualified', 'Demo calls must NEVER be Qualified leads');
});

test('Unanalyzed call displays Pending Analysis and is not lost', () => {
  const ongoingCall: Envelope = {
    event: 'call_started',
    call: {
      call_id: 'ongoing_call_001',
      call_type: 'phone_call',
      direction: 'inbound',
      agent_id: agents[0],
      to_number: numbers[0],
      from_number: '+15550107777',
      call_status: 'ongoing',
      start_timestamp: 1700000000000
    }
  };

  const s = merge(undefined, ongoingCall);
  const d = classify(s, agents, numbers);

  assert.equal(d.eligible, true);
  assert.equal(d.analyzed, false);
  assert.equal(d.qualification, 'Pending Analysis');
  assert.equal(d.category, 'Unclassified');
});
