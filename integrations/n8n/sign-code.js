// n8n Code node: Run Once for All Items. ONLY in an isolated trusted runner.
// Signs payloads with HMAC-SHA256 for FROZEX Call Intelligence CRM Webhook Ingress
const crypto = require('crypto');
const secret = $env.CRM_WEBHOOK_SECRET;
if (!secret || secret.length < 32) throw new Error('CRM_WEBHOOK_SECRET not configured or too short');

return $input.all().map(({ json }) => {
  const { event, call } = json.body ?? json.payload ?? json;
  if (!['call_started', 'call_ended', 'call_analyzed'].includes(event) || !call?.call_id) {
    throw new Error('Invalid CRM event structure: must include valid event and call.call_id');
  }
  const body = JSON.stringify({ event, call });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomUUID();
  const signature = 'sha256=' + crypto.createHmac('sha256', secret)
    .update(`${timestamp}.${nonce}.${body}`)
    .digest('hex');
  return { json: { body, timestamp, nonce, signature, apiKey: secret } };
});
