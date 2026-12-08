import {z} from 'zod';
import type {Request,Response} from 'express';
import {randomUUID} from 'node:crypto';
import {Call,Lead,Contact,FollowUp,Audit,User,Event,Sync} from '../models/index.ts';
import {env} from '../config/env.ts';
import {unseal,sha} from '../security/crypto.ts';
import {categories,stages,phone,type Snapshot} from '../services/call-domain.ts';
import {range,overview} from '../services/analytics.ts';
import {log} from '../middleware/auth.ts';
import {syncHistory} from '../integrations/retell.ts';
import {broadcast,eventBus} from '../services/events-bus.ts';
import argon2 from 'argon2';
import { dbManager } from '../db/connection.ts';
import { getWorkerStatus } from '../jobs/worker.ts';
import { getSpooledCount } from '../repositories/spool.ts';

const str=z.string().trim().max(5000);
const id=z.string().regex(/^[a-f0-9]{24}$/);
const pageSchema=z.object({
  page:z.coerce.number().int().min(1).max(10000).default(1),
  q:z.string().max(100).default(''),
  date:z.string().max(20).default('all'),
  from:z.string().max(30).optional(),
  to:z.string().max(30).optional(),
  category:z.string().max(100).optional(),
  status:z.string().max(100).optional()
});
const esc=(s:string)=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

export async function dashboard(req:Request,res:Response){
  const q=pageSchema.parse(req.query);
  res.json(await overview(q.date,q.from,q.to));
}

export function eventsStream(req:Request,res:Response){
  res.writeHead(200,{
    'Content-Type':'text/event-stream',
    'Cache-Control':'no-cache, no-transform',
    'Connection':'keep-alive'
  });
  res.write('data: {"type":"connected"}\n\n');

  const onBusEvent=(evt:any)=>{
    res.write(`data: ${JSON.stringify(evt)}\n\n`);
  };

  eventBus.on('change',onBusEvent);

  const keepAlive=setInterval(()=>{
    res.write('data: {"type":"ping"}\n\n');
  },25000);

  req.on('close',()=>{
    clearInterval(keepAlive);
    eventBus.off('change',onBusEvent);
  });
}

export async function calls(req:Request,res:Response){
  const q=pageSchema.parse(req.query);
  const f:any={eligible:true,...range(q.date,q.from,q.to)};
  if(q.category)f.category=q.category;
  if(q.status)f.qualification=q.status;
  if(q.q)f.$or=['providerCallId','caller','destination','agentId'].map(k=>({[k]:{$regex:esc(q.q),$options:'i'}}));
  const [items,total]=await Promise.all([
    Call.find(f).select('-snapshot -override').sort({startAt:-1,_id:-1}).skip((q.page-1)*25).limit(25).lean(),
    Call.countDocuments(f)
  ]);
  res.json({items,total,page:q.page});
}

export async function detail(req:Request,res:Response){
  const item=await Call.findById(id.parse(req.params.id)).lean();
  if(!item||!item.eligible){
    res.sendStatus(404);
    return;
  }
  const {snapshot,...rest}=item;
  const s=unseal<Snapshot>(snapshot!,env.DATA_ENCRYPTION_KEY);
  const {transcript,recording_url,...metadata}=s.fields;
  await log(req.actor!.id,'call_read',String(item._id));
  res.json({
    ...rest,
    metadata,
    analysis:s.analysis,
    transcriptAvailable:env.TRANSCRIPT_ENABLED&&Boolean(transcript),
    recordingAvailable:env.RECORDING_ENABLED&&Boolean(recording_url)
  });
}

export async function recording(req:Request,res:Response){
  if(!env.RECORDING_ENABLED){
    res.status(404).json({error:'Recording playback is disabled by policy'});
    return;
  }
  const item=await Call.findOne({_id:id.parse(req.params.id),eligible:true}).lean();
  if(!item||!item.snapshot){
    res.sendStatus(404);
    return;
  }
  const s=unseal<Snapshot>(item.snapshot,env.DATA_ENCRYPTION_KEY);
  const rawUrl=s.fields.recording_url;
  if(!rawUrl||typeof rawUrl!=='string'){
    res.status(404).json({error:'No recording available for this call'});
    return;
  }
  await log(req.actor!.id,'recording_read',String(item._id));
  res.json({url:rawUrl});
}

export async function transcript(req:Request,res:Response){
  if(!env.TRANSCRIPT_ENABLED){
    res.sendStatus(404);
    return;
  }
  const item=await Call.findOne({_id:id.parse(req.params.id),eligible:true}).lean();
  if(!item){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'transcript_read',String(item._id));
  res.json({transcript:unseal<Snapshot>(item.snapshot!,env.DATA_ENCRYPTION_KEY).fields.transcript??null});
}

export async function classification(req:Request,res:Response){
  const body=z.object({
    category:z.enum(categories),
    qualification:z.enum(['Pending Analysis','Qualified','Unqualified','Needs Review'])
  }).strict().parse(req.body);

  if(body.qualification==='Qualified'&&body.category!=='Potential Customer'){
    res.sendStatus(422);
    return;
  }

  const item=await Call.findOneAndUpdate(
    {_id:id.parse(req.params.id),eligible:true},
    {$set:{...body,override:body},$inc:{revision:1}},
    {new:true}
  ).select('-snapshot');

  if(!item){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'classification_changed',item.id);
  broadcast('call_classified',{callId:item.id});
  res.json(item);
}

const leadInput=z.object({
  name:str.optional(),
  phone:str.optional(),
  email:z.string().email().optional(),
  service:str.optional(),
  details:str.optional(),
  stage:z.enum(stages).optional(),
  notes:str.optional(),
  assignedTo:id.optional(),
  value:z.number().finite().nonnegative().optional(),
  currency:z.enum(['CAD','USD','BDT']).optional()
}).strict();

const contactInput=z.object({
  name:str.optional(),
  phone:z.string().max(30).optional(),
  email:z.string().email().optional(),
  company:str.optional(),
  notes:str.optional(),
  consent:z.boolean().optional(),
  doNotContact:z.boolean().optional()
}).strict();

const scope=(req:Request)=>req.actor?.role==='sales'?{assignedTo:req.actor.id}:{};

export async function listLeads(req:Request,res:Response){
  const q=pageSchema.parse(req.query);
  const f:any={...scope(req)};
  if(q.status)f.stage=q.status;
  if(q.q)f.$or=['name','phone','email','service'].map(k=>({[k]:{$regex:esc(q.q),$options:'i'}}));
  const [items,total]=await Promise.all([
    Lead.find(f).sort({updatedAt:-1}).skip((q.page-1)*25).limit(25).lean(),
    Lead.countDocuments(f)
  ]);
  res.json({items,total});
}

export async function createLead(req:Request,res:Response){
  const body=leadInput.parse(req.body);
  const item=await Lead.create({...body,opportunityKey:randomUUID(),source:'Manual',callIds:[]});
  await log(req.actor!.id,'lead_created',item.id);
  broadcast('lead_created',{leadId:item.id});
  res.status(201).json(item);
}

export async function updateLead(req:Request,res:Response){
  const body=leadInput.parse(req.body);
  if(req.actor!.role==='sales'&&(body.assignedTo||body.value!==undefined||body.currency||body.stage==='Won'||body.stage==='Archived')){
    res.sendStatus(403);
    return;
  }
  if(body.assignedTo&&!await User.exists({_id:body.assignedTo,active:true})){
    res.sendStatus(422);
    return;
  }
  const item=await Lead.findOneAndUpdate({_id:id.parse(req.params.id),...scope(req)},{$set:body},{new:true});
  if(!item){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'lead_updated',item.id);
  broadcast('lead_updated',{leadId:item.id});
  res.json(item);
}

export async function listContacts(req:Request,res:Response){
  const q=pageSchema.parse(req.query);
  const f:any={};
  if(q.q)f.$or=['name','phone','email','company'].map(k=>({[k]:{$regex:esc(q.q),$options:'i'}}));
  const [items,total]=await Promise.all([
    Contact.find(f).sort({updatedAt:-1}).skip((q.page-1)*25).limit(25).lean(),
    Contact.countDocuments(f)
  ]);
  await log(req.actor!.id,'contacts_read');
  res.json({items,total});
}

export async function createContact(req:Request,res:Response){
  const b=contactInput.parse(req.body);
  const normalized=phone(b.phone);
  if(!normalized){
    res.status(422).json({error:'An E.164 phone number is required'});
    return;
  }
  const item=await Contact.create({
    ...b,
    phone:normalized,
    identity:sha(normalized),
    firstSeen:new Date(),
    lastSeen:new Date()
  });
  await log(req.actor!.id,'contact_created',item.id);
  broadcast('contact_created',{contactId:item.id});
  res.status(201).json(item);
}

export async function updateContact(req:Request,res:Response){
  const b=contactInput.omit({phone:true}).parse(req.body);
  const item=await Contact.findByIdAndUpdate(id.parse(req.params.id),{$set:b},{new:true});
  if(!item){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'contact_updated',item.id);
  broadcast('contact_updated',{contactId:item.id});
  res.json(item);
}

const followInput=z.object({
  leadId:id,
  title:z.string().min(1).max(500),
  dueAt:z.string().datetime(),
  assignedTo:id.optional()
}).strict();

export async function listFollow(req:Request,res:Response){
  res.json({items:await FollowUp.find(scope(req)).sort({completed:1,dueAt:1}).limit(200).lean()});
}

export async function createFollow(req:Request,res:Response){
  const b=followInput.parse(req.body);
  if(!await Lead.exists({_id:b.leadId,...scope(req)})){
    res.sendStatus(404);
    return;
  }
  const item=await FollowUp.create({...b,assignedTo:req.actor!.role==='sales'?req.actor!.id:b.assignedTo});
  await log(req.actor!.id,'followup_created',item.id);
  broadcast('followup_created',{followupId:item.id});
  res.status(201).json(item);
}

export async function completeFollow(req:Request,res:Response){
  const b=z.object({completed:z.boolean()}).strict().parse(req.body);
  const item=await FollowUp.findOneAndUpdate({_id:id.parse(req.params.id),...scope(req)},{$set:b},{new:true});
  if(!item){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'followup_updated',item.id);
  broadcast('followup_updated',{followupId:item.id});
  res.json(item);
}

export async function notifications(req:Request,res:Response){
  const actor=req.actor!;
  const followFilter=actor.role==='sales'?{assignedTo:actor.id,completed:false}:{completed:false};
  const [followups,failedEvents,pendingCalls,recentAudits]=await Promise.all([
    FollowUp.find(followFilter).sort({dueAt:1}).limit(10).lean(),
    ['super_admin','admin'].includes(actor.role)?Event.find({state:'failed'}).limit(5).lean():[],
    actor.role!=='sales'?Call.find({eligible:true,qualification:'Needs Review'}).limit(5).lean():[],
    actor.role==='super_admin'?Audit.find({action:{$in:['login_failed','event_replay','user_updated']}}).sort({createdAt:-1}).limit(5).lean():[]
  ]);

  const items:Array<{title:string;description:string;link?:string;createdAt?:Date}>=[];

  for(const f of followups){
    items.push({
      title:`Follow-up due: ${f.title}`,
      description:`Task due ${f.dueAt?new Date(f.dueAt).toLocaleDateString():'soon'}`,
      link:'/followups',
      createdAt:(f as any).createdAt
    });
  }

  for(const ev of failedEvents){
    items.push({
      title:`Integration failure: ${ev.kind}`,
      description:`Delivery error: ${ev.error||'Check operational logs'}`,
      link:'/integrations',
      createdAt:(ev as any).createdAt
    });
  }

  for(const c of pendingCalls){
    items.push({
      title:`Call needs review: ${c.caller||c.providerCallId}`,
      description:`Category: ${c.category||'Unclassified'}`,
      link:'/calls?status=Needs%20Review',
      createdAt:(c as any).createdAt
    });
  }

  for(const a of recentAudits){
    items.push({
      title:`Security alert: ${a.action}`,
      description:`Actor: ${a.actor} · Resource: ${a.resource||'None'}`,
      link:'/audit',
      createdAt:(a as any).createdAt
    });
  }

  res.json({items});
}

export async function integrations(_req:Request,res:Response){
  let counts: any[] = [];
  let last: any = null;
  let failed: any[] = [];
  let sync: any[] = [];

  const dbConnected = dbManager.isConnected();
  if (dbConnected) {
    try {
      [counts, last, failed, sync] = await Promise.all([
        Event.aggregate([
          { $group: { _id: "$state", count: { $sum: 1 }, duplicates: { $sum: "$duplicates" } } },
        ]),
        Event.findOne({ source: "n8n" }).sort({ createdAt: -1 }).select("createdAt").lean(),
        Event.find({ state: "failed" }).select("kind state attempts error createdAt").limit(50).lean(),
        Sync.find().sort({ createdAt: -1 }).limit(10).lean(),
      ]);
    } catch {
      // Degraded during transient connectivity
    }
  }

  const dbStatus = dbManager.getStatus();
  const workerStatus = getWorkerStatus();
  const spooledEvents = getSpooledCount();

  res.json({
    counts,
    last,
    failed,
    sync,
    database: {
      ...dbStatus,
      spooledEvents,
    },
    queueWorker: workerStatus,
    retellConfigured: env.RETELL_SYNC_ENABLED,
    agentCount: env.RETELL_ALLOWED_AGENT_IDS.length,
    phoneCount: env.RETELL_ALLOWED_PHONE_NUMBERS.length,
    hmac: env.CRM_REQUIRE_HMAC,
  });
}

export async function replay(req:Request,res:Response){
  const result=await Event.updateOne({_id:id.parse(req.params.id),state:'failed'},{$set:{state:'pending',attempts:0,nextAt:new Date()}});
  if(!result.modifiedCount){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'event_replay',String(req.params.id));
  broadcast('event_replayed',{eventId:req.params.id});
  res.sendStatus(202);
}

export async function reconcile(req:Request,res:Response){
  const b=z.object({from:z.string().datetime(),to:z.string().datetime()}).strict().parse(req.body);
  if(!env.RETELL_SYNC_ENABLED){
    res.status(409).json({error:'Sync not configured'});
    return;
  }
  if(new Date(b.from)>=new Date(b.to)){
    res.sendStatus(422);
    return;
  }
  await log(req.actor!.id,'sync_requested');
  void syncHistory(new Date(b.from),new Date(b.to)).catch(()=>{});
  res.sendStatus(202);
}

export async function users(_req:Request,res:Response){
  res.json({items:await User.find().select('name email role active createdAt').limit(200).lean()});
}

export async function createUser(req:Request,res:Response){
  const b=z.object({
    name:z.string().min(1).max(100),
    email:z.string().email().transform(x=>x.toLowerCase()),
    role:z.enum(['admin','manager','sales','viewer']),
    password:z.string().min(16).max(256)
  }).strict().parse(req.body);

  const u=await User.create({...b,password:await argon2.hash(b.password,{type:argon2.argon2id})});
  await log(req.actor!.id,'user_created',u.id);
  res.status(201).json({id:u.id,email:u.email,role:u.role});
}

export async function updateUser(req:Request,res:Response){
  const b=z.object({
    active:z.boolean().optional(),
    role:z.enum(['admin','manager','sales','viewer']).optional()
  }).strict().parse(req.body);

  const u=await User.findOneAndUpdate(
    {_id:id.parse(req.params.id),role:{$ne:'super_admin'}},
    {$set:b,$inc:{sessionVersion:1}},
    {new:true}
  ).select('name email role active');

  if(!u){
    res.sendStatus(404);
    return;
  }
  await log(req.actor!.id,'user_updated',u.id);
  res.json(u);
}

export async function audit(_req:Request,res:Response){
  res.json({items:await Audit.find().sort({createdAt:-1}).limit(200).lean()});
}

export async function settings(_req:Request,res:Response){
  res.json({
    timezone:env.APP_TIMEZONE,
    retentionDays:env.CALL_DATA_RETENTION_DAYS,
    transcripts:env.TRANSCRIPT_ENABLED,
    recordings:env.RECORDING_ENABLED,
    hmac:env.CRM_REQUIRE_HMAC
  });
}

export async function retentionCleanup(req:Request,res:Response){
  const days=env.CALL_DATA_RETENTION_DAYS;
  const cutoff=new Date(Date.now()-(days*86400000));
  const [callResult,eventResult]=await Promise.all([
    Call.deleteMany({startAt:{$lt:cutoff}}),
    Event.deleteMany({state:'processed',createdAt:{$lt:cutoff}})
  ]);
  await log(req.actor!.id,'retention_cleanup',`Cutoff: ${cutoff.toISOString()}`);
  res.json({
    deletedCalls:callResult.deletedCount??0,
    deletedEvents:eventResult.deletedCount??0,
    retentionDays:days,
    cutoff:cutoff.toISOString()
  });
}

export async function report(req:Request,res:Response){
  const q=pageSchema.parse(req.query);
  await log(req.actor!.id,'report_export');
  const quote=(v:unknown)=>'"'+String(v??'').replace(/^[\s]*[=+\-@\t\r]/,"'$&").replace(/"/g,'""')+'"';
  res.set({
    'Content-Type':'text/csv; charset=utf-8',
    'Content-Disposition':'attachment; filename="frozex-calls.csv"'
  });
  res.write('Call ID,Start UTC,Category,Qualification,Duration ms\n');
  for await(const c of Call.find({eligible:true,...range(q.date,q.from,q.to)}).select('providerCallId startAt category qualification durationMs').cursor()){
    if(res.destroyed)break;
    const line=[c.providerCallId,c.startAt?.toISOString(),c.category,c.qualification,c.durationMs].map(quote).join(',')+'\n';
    if(!res.write(line))await new Promise<void>(r=>{res.once('drain',r);res.once('close',r);});
  }
  res.end();
}

export async function pdfReport(req:Request,res:Response){
  const q=pageSchema.parse(req.query);
  await log(req.actor!.id,'report_pdf_export');
  const data=await overview(q.date,q.from,q.to);
  const callsList=await Call.find({eligible:true,...range(q.date,q.from,q.to)})
    .select('providerCallId startAt category qualification durationMs caller')
    .sort({startAt:-1})
    .limit(100)
    .lean();

  const m=data.metrics;
  const html=`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>FROZEX Call Intelligence Report - ${new Date().toLocaleDateString()}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 40px; color: #0f172a; line-height: 1.5; }
    h1 { font-size: 24px; margin-bottom: 4px; color: #0284c7; }
    .header { border-bottom: 2px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-end; }
    .kpigrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 32px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; background: #f8fafc; }
    .kpi span { font-size: 12px; color: #64748b; display: block; margin-bottom: 4px; }
    .kpi b { font-size: 20px; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-top: 16px; font-size: 13px; }
    th, td { border: 1px solid #e2e8f0; padding: 8px 12px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    .badge { padding: 2px 6px; border-radius: 4px; font-size: 11px; font-weight: 600; }
    .qualified { background: #dcfce7; color: #15803d; }
    .pending { background: #fef3c7; color: #b45309; }
    @media print { body { margin: 20px; } button { display: none; } }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <h1>FROZEX Call Intelligence — Executive Report</h1>
      <small>Period: ${q.date.toUpperCase()} · Generated: ${new Date().toLocaleString()} · Timezone: ${data.timezone}</small>
    </div>
    <button onclick="window.print()" style="padding: 8px 16px; background: #0284c7; color: white; border: none; border-radius: 6px; cursor: pointer; font-weight: 600;">Print to PDF</button>
  </div>
  <div class="kpigrid">
    <div class="kpi"><span>Total Inbound Calls</span><b>${m.total}</b></div>
    <div class="kpi"><span>Potential Customer Calls</span><b>${m.potential}</b></div>
    <div class="kpi"><span>Qualified Calls</span><b>${m.qualifiedCalls}</b></div>
    <div class="kpi"><span>Pending Analysis</span><b>${m.pending}</b></div>
  </div>
  <h2>Recent Inbound Activity (${callsList.length} records)</h2>
  <table>
    <thead>
      <tr>
        <th>Call ID</th>
        <th>Date / Time</th>
        <th>Caller</th>
        <th>Category</th>
        <th>Qualification</th>
        <th>Duration</th>
      </tr>
    </thead>
    <tbody>
      ${callsList.map(c=>`<tr>
        <td><code>${c.providerCallId}</code></td>
        <td>${c.startAt?new Date(c.startAt).toLocaleString():'—'}</td>
        <td>${c.caller||'Private'}</td>
        <td>${c.category||'Unclassified'}</td>
        <td><span class="badge ${c.qualification==='Qualified'?'qualified':'pending'}">${c.qualification||'Pending'}</span></td>
        <td>${typeof c.durationMs==='number'?Math.round(c.durationMs/1000)+'s':'—'}</td>
      </tr>`).join('')}
    </tbody>
  </table>
</body>
</html>`;

  res.set({
    'Content-Type':'text/html; charset=utf-8',
    'Cache-Control':'no-cache'
  });
  res.send(html);
}
